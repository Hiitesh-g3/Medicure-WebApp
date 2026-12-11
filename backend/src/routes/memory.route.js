import express from "express";
import { z } from "zod";
import { audit } from "../lib/audit.js";
import { findOwned } from "../lib/ownership.js";
import { QUEUES } from "../lib/queue.js";
import { resolvePatient } from "../middlewares/patient.middleware.js";
import { validateBody } from "../middlewares/validate.js";
import ConsentRecord from "../models/ConsentRecord.js";
import PatientMemory, { MEMORY_TYPES } from "../models/PatientMemory.js";
import Report from "../models/Report.js";
import { enqueueTask } from "../services/jobService.js";
import {
  deleteMemoryChain,
  hasConsent,
  recordConsent,
  scrubMemories,
  supersedeMemory,
} from "../services/memoryService.js";

const router = express.Router();

const view = (m) => ({
  id: m._id,
  type: m.type,
  name: m.name,
  value: m.value,
  unit: m.unit,
  referenceRange: m.referenceRange,
  observedAt: m.observedAt,
  source: m.source && {
    kind: m.source.kind,
    reportId: m.source.reportId,
    page: m.source.page,
    evidence: m.source.evidence,
  },
  origin: m.origin,
  confidence: m.confidence,
  status: m.status,
  supersedes: m.supersedes,
  createdAt: m.createdAt,
});

const consentSchema = z.object({
  granted: z.boolean(),
  // when withdrawing consent the user can also erase what was already stored
  deleteExisting: z.boolean().optional(),
});
const createSchema = z.object({
  type: z.enum(MEMORY_TYPES),
  name: z.string().trim().min(1).max(120),
  value: z.string().trim().max(200).optional(),
  unit: z.string().trim().max(30).optional(),
  observedAt: z.coerce.date().optional(),
});
const patchSchema = createSchema.partial().omit({ type: true });

// All memory routes act on one patient profile (X-Patient-Id or the default "Self").
router.use(resolvePatient);

const scope = (req) => ({ ownerUserId: req.user._id, patientId: req.patient._id });
const requireConsent = async (req, res, next) => {
  if (await hasConsent(req.user._id, req.patient._id)) return next();
  res.status(403).json({ message: "Enable long-term memory first" });
};

router.get("/consent", async (req, res) => {
  const latest = await ConsentRecord.findOne(scope(req)).sort({ at: -1, _id: -1 });
  res.json({ granted: Boolean(latest?.granted), at: latest?.at, policyVersion: latest?.policyVersion });
});

router.put("/consent", validateBody(consentSchema), async (req, res, next) => {
  try {
    const { granted, deleteExisting } = req.body;
    await recordConsent(req.user._id, req.patient._id, granted);
    await audit(req, granted ? "consent_granted" : "consent_withdrawn", "PatientProfile", req.patient._id);
    if (!granted && deleteExisting) {
      await scrubMemories({ ...scope(req), status: { $ne: "deleted" } });
    }
    if (granted) {
      // read facts from reports that were uploaded before consent was given
      const reports = await Report.find({ ...scope(req), status: "READY" });
      for (const r of reports) {
        await enqueueTask({
          userId: req.user._id,
          patientId: req.patient._id,
          type: QUEUES.MEMORY_EXTRACT,
          key: `report:${r._id}`,
          payload: { reportId: String(r._id) },
          force: true,
        });
      }
    }
    res.json({ granted });
  } catch (err) {
    next(err);
  }
});

router.get("/", async (req, res, next) => {
  try {
    const filter = { ...scope(req), status: { $ne: "deleted" } };
    if (req.query.status) filter.status = String(req.query.status);
    if (req.query.type) filter.type = String(req.query.type);
    const memories = await PatientMemory.find(filter).sort({ createdAt: -1 }).limit(500);
    await audit(req, "list", "PatientMemory", `count:${memories.length}`);
    res.json({ data: memories.map(view) });
  } catch (err) {
    next(err);
  }
});

// Facts the patient types in themselves: confirmed immediately because the patient is the source.
router.post("/", requireConsent, validateBody(createSchema), async (req, res, next) => {
  try {
    const memory = await PatientMemory.create({
      ...scope(req),
      ...req.body,
      source: { kind: "user_confirmed" },
      origin: "patient_reported",
      confidence: 1,
      status: "confirmed",
    });
    res.status(201).json({ data: view(memory) });
  } catch (err) {
    next(err);
  }
});

router.get("/labs/:name/timeline", async (req, res, next) => {
  try {
    const values = await PatientMemory.find({
      ...scope(req),
      type: "lab_value",
      status: "confirmed",
      name: new RegExp(`^${req.params.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i"),
    }).sort({ observedAt: 1, createdAt: 1 });
    const points = values.map(view);
    const changes = points.slice(1).map((p, i) => {
      const prev = points[i];
      const delta = Number.parseFloat(p.value) - Number.parseFloat(prev.value);
      return {
        from: prev.observedAt,
        to: p.observedAt,
        previous: prev.value,
        current: p.value,
        unit: p.unit,
        difference: Number.isNaN(delta) ? null : Math.round(delta * 1000) / 1000,
      };
    });
    res.json({ data: points, changes, note: "Observed numeric differences only; not a clinical interpretation." });
  } catch (err) {
    next(err);
  }
});

router.post("/:id/confirm", async (req, res, next) => {
  try {
    const memory = await findOwned(PatientMemory, req.params.id, req.user._id, {
      patientId: req.patient._id,
      filter: { status: "candidate" },
    });
    memory.status = "confirmed";
    memory.source = { ...memory.source.toObject(), kind: "user_confirmed" };
    await memory.save();
    res.json({ data: view(memory) });
  } catch (err) {
    next(err);
  }
});

// Correcting never overwrites: the old record stays as "superseded" and the new one points back to it.
router.patch("/:id", validateBody(patchSchema), async (req, res, next) => {
  try {
    const memory = await findOwned(PatientMemory, req.params.id, req.user._id, {
      patientId: req.patient._id,
      filter: { status: { $in: ["confirmed", "candidate"] } },
    });
    const next_ = await supersedeMemory(memory, req.body);
    await audit(req, "correct", "PatientMemory", memory._id);
    res.json({ data: view(next_) });
  } catch (err) {
    next(err);
  }
});

router.delete("/:id", async (req, res, next) => {
  try {
    const memory = await findOwned(PatientMemory, req.params.id, req.user._id, {
      patientId: req.patient._id,
      filter: { status: { $ne: "deleted" } },
    });
    await deleteMemoryChain(memory);
    await audit(req, "delete", "PatientMemory", memory._id);
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

router.delete("/", async (req, res, next) => {
  try {
    const result = await scrubMemories({ ...scope(req), status: { $ne: "deleted" } });
    await audit(req, "delete_all", "PatientMemory", `count:${result.modifiedCount}`);
    res.json({ deleted: result.modifiedCount });
  } catch (err) {
    next(err);
  }
});

export default router;
