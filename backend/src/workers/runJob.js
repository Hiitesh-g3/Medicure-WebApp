import { UnrecoverableError } from "bullmq";
import { env } from "../config/env.js";
import Job from "../models/Job.js";

export class ValidationFailure extends Error {
  constructor(message) {
    super(message);
    this.name = "ValidationFailure";
  }
}

/** Network errors, timeouts, 5xx, 408 and 429 are worth retrying; other 4xx and validation errors are not. */
export function isTransient(err) {
  if (err instanceof ValidationFailure) return false;
  if (err.name === "JobTimeout") return true;
  if (err.code === "ENOENT") return false; // the stored upload is gone: retrying cannot help
  const status = err.response?.status;
  if (status) return status >= 500 || status === 408 || status === 429;
  return true; // no response at all: connection refused, reset, DNS, axios timeout
}

const withTimeout = (promise, ms) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      const err = new Error(`Job exceeded ${ms} ms`);
      err.name = "JobTimeout";
      reject(err);
    }, ms);
    promise.then(
      (v) => (clearTimeout(timer), resolve(v)),
      (e) => (clearTimeout(timer), reject(e))
    );
  });

const describe = (err) =>
  err.response?.data?.detail
    ? `${err.message}: ${JSON.stringify(err.response.data.detail).slice(0, 200)}`
    : err.message;

/**
 * Wraps a processor so the Job document always reflects PROCESSING / RETRYING / COMPLETED / FAILED.
 * Validation errors fail fast through UnrecoverableError; transient ones are retried with backoff.
 */
export function runJob(handler, { onFinalFailure } = {}) {
  return async (bullJob) => {
    const doc = await Job.findById(bullJob.data.jobDocId);
    if (!doc) throw new UnrecoverableError("Job document no longer exists");

    const attempt = bullJob.attemptsMade + 1;
    const max = bullJob.opts.attempts || 1;
    doc.set({ status: "PROCESSING", attemptsMade: attempt, startedAt: new Date(), error: undefined });
    await doc.save();
    const started = Date.now();

    try {
      const result = await withTimeout(handler(doc, bullJob), env.queue.jobTimeoutMs);
      doc.set({
        status: "COMPLETED",
        result,
        completedAt: new Date(),
        processingMs: Date.now() - started,
      });
      await doc.save();
      return { ok: true };
    } catch (err) {
      const transient = isTransient(err);
      const finalFailure = !transient || attempt >= max;
      doc.set({
        status: finalFailure ? "FAILED" : "RETRYING",
        error: describe(err).slice(0, 500),
        processingMs: Date.now() - started,
        completedAt: finalFailure ? new Date() : undefined,
      });
      await doc.save();
      if (finalFailure && onFinalFailure) {
        await onFinalFailure(doc, err).catch((e) => console.error("onFinalFailure:", e.message));
      }
      if (!transient) throw new UnrecoverableError(describe(err));
      throw err;
    }
  };
}
