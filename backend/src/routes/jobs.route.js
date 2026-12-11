import express from "express";
import { findOwned, listOwned } from "../lib/ownership.js";
import Job from "../models/Job.js";
import { serializeJob } from "../services/jobService.js";

const router = express.Router();

router.get("/", async (req, res, next) => {
  try {
    const jobs = await listOwned(Job, req.user._id, { limit: 50 });
    res.json({ data: jobs.map(serializeJob) });
  } catch (err) {
    next(err);
  }
});

router.get("/:id", async (req, res, next) => {
  try {
    const job = await findOwned(Job, req.params.id, req.user._id);
    res.json({ data: serializeJob(job) });
  } catch (err) {
    next(err);
  }
});

export default router;
