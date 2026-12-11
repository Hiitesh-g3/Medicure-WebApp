import crypto from "crypto";
import { env } from "../config/env.js";
import { saveFile } from "../lib/fileStore.js";
import { getQueue, jobOptions } from "../lib/queue.js";
import Job from "../models/Job.js";

const sha256 = (data) => crypto.createHash("sha256").update(data).digest("hex");

export const dedupeKeyFor = (userId, fileSha, type) => sha256(`${userId}:${fileSha}:${type}`);

/**
 * Stores the upload, records a Job and enqueues it. Idempotent per (user, file, type):
 * an identical retried upload returns the existing job instead of processing again.
 * A FAILED job is allowed to run again.
 */
export async function findJobByContent(userId, buffer, type) {
  return Job.findOne({ ownerUserId: userId, dedupeKey: dedupeKeyFor(userId, sha256(buffer), type) });
}

export async function submitJob({
  userId,
  patientId,
  type,
  buffer,
  originalName,
  mimeType,
  folder,
  ext,
  encrypt = false,
  payload = {},
}) {
  const fileSha256 = sha256(buffer);
  const dedupeKey = dedupeKeyFor(userId, fileSha256, type);
  const queue = getQueue(type);

  let job = await Job.findOne({ ownerUserId: userId, dedupeKey });
  if (job && job.status !== "FAILED") return { job, duplicate: true };

  if (!job) {
    const fileKey = await saveFile(buffer, { folder, ext, encrypt });
    try {
      job = await Job.create({
        ownerUserId: userId,
        patientId,
        type,
        dedupeKey,
        fileKey,
        fileEncrypted: encrypt,
        fileSha256,
        originalName,
        mimeType,
        size: buffer.length,
        payload,
        maxAttempts: env.queue.attempts,
      });
    } catch (err) {
      if (err.code === 11000) {
        // a concurrent identical request won the race
        return { job: await Job.findOne({ ownerUserId: userId, dedupeKey }), duplicate: true };
      }
      throw err;
    }
  } else {
    job.set({ status: "QUEUED", error: undefined, result: undefined, attemptsMade: 0, payload });
    await job.save();
  }

  const stale = await queue.getJob(dedupeKey);
  if (stale) await stale.remove().catch(() => {});
  await queue.add(type, { jobDocId: String(job._id) }, { ...jobOptions(), jobId: dedupeKey });
  return { job, duplicate: false };
}

/** Re-queues a job document (admin recovery of permanently failed jobs). */
export async function requeueJob(job) {
  const queue = getQueue(job.type);
  const stale = await queue.getJob(job.dedupeKey);
  if (stale) await stale.remove().catch(() => {});
  job.set({ status: "QUEUED", error: undefined, attemptsMade: 0 });
  await job.save();
  await queue.add(job.type, { jobDocId: String(job._id) }, { ...jobOptions(), jobId: job.dedupeKey });
  return job;
}

export const serializeJob = (job) => ({
  id: job._id,
  type: job.type,
  status: job.status,
  attemptsMade: job.attemptsMade,
  maxAttempts: job.maxAttempts,
  result: job.status === "COMPLETED" ? job.result : undefined,
  error: job.status === "FAILED" ? job.error : undefined,
  originalName: job.originalName,
  createdAt: job.createdAt,
  completedAt: job.completedAt,
  processingMs: job.processingMs,
});

/**
 * Queues a job that has no uploaded file (for example memory extraction).
 * Idempotent per (user, type, key); `force` re-runs a finished or failed one.
 */
export async function enqueueTask({ userId, patientId, type, key, payload = {}, force = false }) {
  const dedupeKey = sha256(`${userId}:${type}:${key}`);
  const queue = getQueue(type);
  let job = await Job.findOne({ ownerUserId: userId, dedupeKey });
  if (job && !(force && ["COMPLETED", "FAILED"].includes(job.status))) return { job, duplicate: true };
  if (!job) {
    try {
      job = await Job.create({ ownerUserId: userId, patientId, type, dedupeKey, payload, maxAttempts: env.queue.attempts });
    } catch (err) {
      if (err.code === 11000) return { job: await Job.findOne({ ownerUserId: userId, dedupeKey }), duplicate: true };
      throw err;
    }
  } else {
    job.set({ status: "QUEUED", error: undefined, result: undefined, attemptsMade: 0, payload });
    await job.save();
  }
  const stale = await queue.getJob(dedupeKey);
  if (stale) await stale.remove().catch(() => {});
  await queue.add(type, { jobDocId: String(job._id) }, { ...jobOptions(), jobId: dedupeKey });
  return { job, duplicate: false };
}
