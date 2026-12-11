import express from "express";
import { z } from "zod";
import { audit } from "../lib/audit.js";
import { findOwned, listOwned } from "../lib/ownership.js";
import { resolvePatient } from "../middlewares/patient.middleware.js";
import { validateBody } from "../middlewares/validate.js";
import PredictionHistory from "../models/predictionHistory.model.js";

const router = express.Router();

const saveSchema = z.object({
  inputType: z.enum(["text", "image"]),
  inputValue: z.string().trim().min(1, "inputType and inputValue are required"),
  detectedMedicine: z.string().optional(),
  genericName: z.string().optional(),
  result: z.record(z.any()).optional(),
  confidence: z.number().optional(),
});

router.post("/save", resolvePatient, validateBody(saveSchema), async (req, res, next) => {
  try {
    const record = await PredictionHistory.create({
      ...req.body,
      ownerUserId: req.user._id,
      patientId: req.patient._id,
    });
    res.status(201).json({ success: true, data: record });
  } catch (err) {
    next(err);
  }
});

router.get("/history", resolvePatient, async (req, res, next) => {
  try {
    const data = await listOwned(PredictionHistory, req.user._id, {
      patientId: req.patient._id,
      sort: { timestamp: -1 },
    });
    await audit(req, "list", "PredictionHistory", `count:${data.length}`);
    res.status(200).json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

router.get("/history/:id", async (req, res, next) => {
  try {
    const record = await findOwned(PredictionHistory, req.params.id, req.user._id);
    await audit(req, "read", "PredictionHistory", record._id);
    res.status(200).json({ success: true, data: record });
  } catch (err) {
    next(err);
  }
});

router.delete("/history/:id", async (req, res, next) => {
  try {
    const record = await findOwned(PredictionHistory, req.params.id, req.user._id);
    await record.deleteOne();
    await audit(req, "delete", "PredictionHistory", record._id);
    res.status(200).json({ success: true });
  } catch (err) {
    next(err);
  }
});

export default router;
