import express from "express";
import multer from "multer";
import { env } from "../config/env.js";
import { audit } from "../lib/audit.js";
import { sniffImage } from "../lib/fileSniff.js";
import { QUEUES } from "../lib/queue.js";
import { resolvePatient } from "../middlewares/patient.middleware.js";
import { submitJob } from "../services/jobService.js";

const router = express.Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: env.maxImageBytes, files: 1 },
});

// Validates and stores the image, queues the analysis and returns right away with a job id.
router.post("/analyze", resolvePatient, upload.single("image"), async (req, res, next) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, message: "No image uploaded" });
    }
    const type = sniffImage(req.file.buffer);
    if (!type || type.mime === "image/webp") {
      return res.status(400).json({ success: false, message: "Unsupported file type. Use JPG or PNG." });
    }

    const { job, duplicate } = await submitJob({
      userId: req.user._id,
      patientId: req.patient._id,
      type: QUEUES.MEDICINE_SCAN,
      buffer: req.file.buffer,
      originalName: req.file.originalname,
      mimeType: type.mime,
      folder: "scans",
      ext: type.ext,
    });
    await audit(req, duplicate ? "enqueue_duplicate" : "enqueue", "Job", job._id);

    return res.status(202).json({ success: true, jobId: job._id, status: job.status, duplicate });
  } catch (error) {
    next(error);
  }
});

export default router;
