import express from "express";
import multer from "multer";
import { env } from "../config/env.js";
import { analyzeImage } from "../lib/mlClient.js";
import { sniffImage } from "../lib/fileSniff.js";
import { resolvePatient } from "../middlewares/patient.middleware.js";
import PredictionHistory from "../models/predictionHistory.model.js";

const router = express.Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: env.maxImageBytes, files: 1 },
});

const NOT_DETECTED = {
  medicine_name: "Not clearly detected",
  brand_name: "",
  generic_name: "",
  composition: "",
  uses: "Not enough information to determine uses.",
  side_effects: "",
  precautions: "",
  drug_interactions: "",
  notes: "The system could not confidently identify the medicine. Try a clearer image.",
  alternatives: [],
};

const toAlternative = (alt) =>
  typeof alt === "string"
    ? {
        name: alt,
        availability: "Available at most pharmacies",
        price_comparison: "Cheaper alternative",
        notes: "",
      }
    : alt;

router.post("/analyze", resolvePatient, upload.single("image"), async (req, res, next) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, message: "No image uploaded" });
    }
    const type = sniffImage(req.file.buffer);
    if (!type || type.mime === "image/webp") {
      return res.status(400).json({ success: false, message: "Unsupported file type. Use JPG or PNG." });
    }

    let ml;
    try {
      ml = await analyzeImage({
        buffer: req.file.buffer,
        filename: req.file.originalname,
        mimetype: type.mime,
        userId: req.user._id,
        patientId: req.patient._id,
      });
    } catch (error) {
      console.error("Error calling ML service:", error.message);
      return res.status(502).json({ success: false, message: "Failed to process medicine image" });
    }

    const fullData = ml.data;
    const med = fullData?.ai_parsed?.medicines?.[0] || null;
    const result = med
      ? {
          medicine_name: med.brand_name,
          brand_name: med.brand_name,
          generic_name: med.generic_name,
          composition: med.composition,
          uses: med.uses,
          side_effects: med.side_effects,
          precautions: med.precautions,
          drug_interactions: med.interactions,
          notes: med.notes,
          alternatives: (med.cheaper_alternatives || []).map(toAlternative),
        }
      : NOT_DETECTED;

    const history = await PredictionHistory.create({
      ownerUserId: req.user._id,
      patientId: req.patient._id,
      inputType: "image",
      inputValue: req.file.originalname,
      detectedMedicine: med?.brand_name || med?.generic_name,
      genericName: med?.generic_name,
      result,
      confidence: fullData?.ai_confidence,
      mlScanId: ml.scan_id,
    });

    return res.status(200).json({
      success: true,
      historyId: history._id,
      result,
      raw: fullData,
    });
  } catch (error) {
    next(error);
  }
});

export default router;
