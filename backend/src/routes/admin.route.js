import express from "express";
import { audit } from "../lib/audit.js";
import { getQueue, QUEUES } from "../lib/queue.js";
import Job from "../models/Job.js";
import { requeueJob, serializeJob } from "../services/jobService.js";
import { isObjectId, NotFoundError } from "../lib/ownership.js";

const router = express.Router();

export async function queueMetrics() {
  const queues = {};
  for (const name of Object.values(QUEUES)) {
    queues[name] = await getQueue(name).getJobCounts("waiting", "active", "delayed", "completed", "failed");
  }
  const recent = await Job.find({ status: "COMPLETED", processingMs: { $exists: true } })
    .sort({ completedAt: -1 })
    .limit(200)
    .select("type processingMs")
    .lean();
  const byType = {};
  for (const j of recent) (byType[j.type] ??= []).push(j.processingMs);
  const processing = Object.fromEntries(
    Object.entries(byType).map(([type, xs]) => [
      type,
      { samples: xs.length, avgMs: Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) },
    ])
  );
  const statusCounts = Object.fromEntries(
    (await Job.aggregate([{ $group: { _id: "$status", n: { $sum: 1 } } }])).map((r) => [r._id, r.n])
  );
  return { queues, statusCounts, processing };
}

router.get("/queues", async (req, res, next) => {
  try {
    res.json(await queueMetrics());
  } catch (err) {
    next(err);
  }
});

router.get("/jobs/failed", async (req, res, next) => {
  try {
    const jobs = await Job.find({ status: "FAILED" }).sort({ updatedAt: -1 }).limit(100);
    await audit(req, "list_failed", "Job", `count:${jobs.length}`);
    res.json({ data: jobs.map((j) => ({ ...serializeJob(j), ownerUserId: j.ownerUserId })) });
  } catch (err) {
    next(err);
  }
});

router.post("/jobs/:id/retry", async (req, res, next) => {
  try {
    if (!isObjectId(req.params.id)) throw new NotFoundError();
    const job = await Job.findOne({ _id: req.params.id, status: "FAILED" });
    if (!job) throw new NotFoundError();
    await requeueJob(job);
    await audit(req, "retry", "Job", job._id);
    res.json({ data: serializeJob(job) });
  } catch (err) {
    next(err);
  }
});

export default router;
