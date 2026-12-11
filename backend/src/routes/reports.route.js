import express from "express";
import multer from "multer";
import { z } from "zod";
import { env } from "../config/env.js";
import { audit } from "../lib/audit.js";
import { readFile, removeFile } from "../lib/fileStore.js";
import { sniffReport } from "../lib/fileSniff.js";
import { deleteReportChunks } from "../lib/mlClient.js";
import { findOwned, listOwned } from "../lib/ownership.js";
import { QUEUES } from "../lib/queue.js";
import { resolvePatient } from "../middlewares/patient.middleware.js";
import Conversation from "../models/Conversation.js";
import Job from "../models/Job.js";
import Report from "../models/Report.js";
import { findJobByContent, requeueJob, submitJob } from "../services/jobService.js";
import { onReportDeleted } from "../services/memoryService.js";

const router = express.Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: env.maxReportBytes, files: 1 },
});

const dateField = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "reportDate must be YYYY-MM-DD").optional();

const view = async (report) => {
  const job = report.jobId ? await Job.findById(report.jobId).select("status attemptsMade maxAttempts error") : null;
  return {
    id: report._id,
    patientId: report.patientId,
    name: report.originalName,
    status: report.status,
    reportDate: report.reportDate,
    pages: report.pages,
    chunks: report.chunks,
    ocrPages: report.ocrPages,
    size: report.size,
    createdAt: report.createdAt,
    error: report.status === "FAILED" ? report.error : undefined,
    job: job && { id: job._id, status: job.status, attemptsMade: job.attemptsMade, maxAttempts: job.maxAttempts },
  };
};

// Upload: validate, encrypt, store, queue ingestion, answer 202 with the job id.
router.post("/", resolvePatient, upload.single("file"), async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ message: "No file uploaded" });
    const type = sniffReport(req.file.buffer);
    if (!type) return res.status(400).json({ message: "Unsupported file type. Use PDF, JPG or PNG." });
    const date = dateField.safeParse(req.body.reportDate || undefined);
    if (!date.success) return res.status(400).json({ message: date.error.issues[0].message });

    // an identical upload by the same user reuses the existing report and job
    let existing = await findJobByContent(req.user._id, req.file.buffer, QUEUES.REPORT_INGEST);
    let report = existing && (await Report.findOne({ _id: existing.payload.reportId, ownerUserId: req.user._id }));

    if (existing && report && existing.status !== "FAILED") {
      return res.status(202).json({ jobId: existing._id, report: await view(report), duplicate: true });
    }

    if (!report) {
      report = await Report.create({
        ownerUserId: req.user._id,
        patientId: req.patient._id,
        originalName: req.file.originalname,
        mimeType: type.mime,
        size: req.file.size,
        reportDate: date.data,
      });
    }

    const { job, duplicate } = await submitJob({
      userId: req.user._id,
      patientId: req.patient._id,
      type: QUEUES.REPORT_INGEST,
      buffer: req.file.buffer,
      originalName: req.file.originalname,
      mimeType: type.mime,
      folder: "reports",
      ext: type.ext,
      encrypt: true,
      payload: { reportId: String(report._id) },
    });
    report.set({ jobId: job._id, storageKey: job.fileKey, status: "PROCESSING", error: undefined });
    await report.save();
    await audit(req, "upload", "Report", report._id);
    res.status(202).json({ jobId: job._id, report: await view(report), duplicate });
  } catch (err) {
    next(err);
  }
});

router.get("/", resolvePatient, async (req, res, next) => {
  try {
    const reports = await listOwned(Report, req.user._id, { patientId: req.patient._id, sort: { createdAt: -1 } });
    res.json({ data: await Promise.all(reports.map((r) => view(r))) });
  } catch (err) {
    next(err);
  }
});

router.get("/:id", async (req, res, next) => {
  try {
    const report = await findOwned(Report, req.params.id, req.user._id);
    await audit(req, "read", "Report", report._id);
    res.json({ data: await view(report) });
  } catch (err) {
    next(err);
  }
});

router.post("/:id/retry", async (req, res, next) => {
  try {
    const report = await findOwned(Report, req.params.id, req.user._id, { filter: { status: "FAILED" } });
    const job = await findOwned(Job, String(report.jobId), req.user._id);
    report.status = "PROCESSING";
    await report.save();
    await requeueJob(job);
    res.status(202).json({ jobId: job._id });
  } catch (err) {
    next(err);
  }
});

// Decrypts on the fly; only reachable by the owner.
router.get("/:id/file", async (req, res, next) => {
  try {
    const report = await findOwned(Report, req.params.id, req.user._id);
    await audit(req, "read_file", "Report", report._id);
    const data = await readFile(report.storageKey, { encrypted: true });
    res.set("Content-Type", report.mimeType);
    res.set("Content-Disposition", `inline; filename="report${report.mimeType === "application/pdf" ? ".pdf" : ""}"`);
    res.set("Cache-Control", "private, no-store");
    res.set("X-Content-Type-Options", "nosniff");
    res.send(data);
  } catch (err) {
    if (err.code === "ENOENT") return res.status(404).json({ message: "Not found" });
    next(err);
  }
});

// Deleting a report removes the file, its vector chunks, memories derived from it and its jobs.
router.delete("/:id", async (req, res, next) => {
  try {
    const report = await findOwned(Report, req.params.id, req.user._id);
    await deleteReportChunks({ userId: report.ownerUserId, patientId: report.patientId, reportId: report._id });
    await removeFile(report.storageKey);
    await onReportDeleted(report);
    await Conversation.updateMany({ ownerUserId: req.user._id }, { $pull: { reportIds: report._id } });
    await Job.deleteMany({ ownerUserId: req.user._id, "payload.reportId": String(report._id) });
    await report.deleteOne();
    await audit(req, "delete", "Report", report._id);
    res.json({ success: true });
  } catch (err) {
    if (err.name !== "NotFoundError" && err.isAxiosError) {
      return res.status(502).json({ message: "Could not remove the report data. Nothing was deleted; please retry." });
    }
    next(err);
  }
});

export default router;
