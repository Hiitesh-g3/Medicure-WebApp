import express from "express";
import multer from "multer";
import { z } from "zod";
import { env } from "../config/env.js";
import { audit } from "../lib/audit.js";
import { readFile, removeFile, saveFile } from "../lib/fileStore.js";
import { sniffImage } from "../lib/fileSniff.js";
import { findOwned } from "../lib/ownership.js";
import { resolvePatient } from "../middlewares/patient.middleware.js";
import { requireAdmin } from "../middlewares/auth.middleware.js";
import { validateBody } from "../middlewares/validate.js";
import PillImage from "../models/PillImage.js";
import PredictionHistory from "../models/predictionHistory.model.js";
import { searchDrugs } from "../services/drugSearch.js";

const router = express.Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: env.maxImageBytes, files: 1 },
});

const confirmSchema = z.object({
  imageId: z.string().min(1, "imageId and label are required"),
  label: z.string().trim().min(1, "imageId and label are required"),
  generic_name: z.string().optional(),
  dose_mg: z.coerce.number().optional(),
});

const manualSchema = z.object({
  name: z.string().trim().min(1, "Medicine name is required").max(100),
});

router.post("/upload", resolvePatient, upload.single("file"), async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ error: "No file uploaded" });
    const type = sniffImage(req.file.buffer);
    if (!type) return res.status(400).json({ error: "Unsupported file type" });

    const key = await saveFile(req.file.buffer, { folder: "pills", ext: type.ext });
    const consent = req.body.consent === "true" || req.body.consent === true;

    const image = await PillImage.create({
      ownerUserId: req.user._id,
      patientId: req.patient._id,
      filename: key.split("/").pop(),
      storage_key: key,
      original_name: req.file.originalname,
      content_type: type.mime,
      size: req.file.size,
      consent_to_store: consent,
      status: "pending",
    });

    res.json({
      success: true,
      message: "File uploaded and saved successfully!",
      imageId: image._id,
    });
  } catch (err) {
    next(err);
  }
});

router.post("/confirm", validateBody(confirmSchema), async (req, res, next) => {
  try {
    const { imageId, label, generic_name, dose_mg } = req.body;
    const image = await findOwned(PillImage, imageId, req.user._id);

    image.confirmed_label = {
      label,
      generic_name,
      dose_mg,
      labeled_by: req.user._id,
      labeled_at: new Date(),
    };
    image.status = "labeled";
    await image.save();

    res.json({
      success: true,
      message: "Medicine label saved successfully!",
      imageId: image._id,
      confirmed_label: image.confirmed_label,
    });
  } catch (err) {
    next(err);
  }
});

router.post("/manual", resolvePatient, validateBody(manualSchema), async (req, res, next) => {
  try {
    const results = await searchDrugs(req.body.name);
    if (results.length === 0) {
      return res.status(404).json({ message: "No matching medicine found" });
    }

    const top = results[0];
    await PredictionHistory.create({
      ownerUserId: req.user._id,
      patientId: req.patient._id,
      inputType: "text",
      inputValue: req.body.name,
      detectedMedicine: top.brand_name,
      genericName: top.generic_name,
      result: top,
    });

    res.json({ count: results.length, results });
  } catch (err) {
    next(err);
  }
});

router.get("/status/:id", async (req, res, next) => {
  try {
    const image = await findOwned(PillImage, req.params.id, req.user._id);
    res.json({
      status: image.status,
      confirmed_label: image.confirmed_label || null,
      ocr_text: image.ocr_text || null,
      uploaded_at: image.uploaded_at,
      filename: image.filename,
    });
  } catch (err) {
    next(err);
  }
});

// Files are only reachable through this authenticated, ownership-checked route.
router.get("/:id/file", async (req, res, next) => {
  try {
    const image = await findOwned(PillImage, req.params.id, req.user._id);
    await audit(req, "read_file", "PillImage", image._id);
    const data = await readFile(image.storage_key);
    res.set("Content-Type", image.content_type || "application/octet-stream");
    res.set("Cache-Control", "private, no-store");
    res.set("X-Content-Type-Options", "nosniff");
    res.send(data);
  } catch (err) {
    if (err.code === "ENOENT") return res.status(404).json({ message: "Not found" });
    next(err);
  }
});

router.delete("/delete/:id", async (req, res, next) => {
  try {
    const image = await findOwned(PillImage, req.params.id, req.user._id);
    await removeFile(image.storage_key);
    await image.deleteOne();
    await audit(req, "delete", "PillImage", image._id);
    res.json({ success: true, message: "Image deleted successfully!" });
  } catch (err) {
    next(err);
  }
});

// Admin-only dataset export (consented, labelled images across users).
router.get("/export", requireAdmin, async (req, res, next) => {
  try {
    const labeled = await PillImage.find({
      consent_to_store: true,
      status: { $in: ["labeled", "confirmed"] },
    }).select("-__v");

    if (!labeled.length) return res.status(404).json({ message: "No labeled data available" });
    await audit(req, "export", "PillImage", `count:${labeled.length}`);

    const data = labeled.map((item) => ({
      id: item._id,
      filename: item.filename,
      label: item.confirmed_label?.label,
      generic_name: item.confirmed_label?.generic_name,
      dose_mg: item.confirmed_label?.dose_mg,
      consent_to_store: item.consent_to_store,
    }));
    res.json({ count: data.length, data });
  } catch (err) {
    next(err);
  }
});

export default router;
