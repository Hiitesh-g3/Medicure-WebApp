import express from "express";
import { z } from "zod";
import { audit } from "../lib/audit.js";
import { findOwned, listOwned } from "../lib/ownership.js";
import { validateBody } from "../middlewares/validate.js";
import PatientProfile from "../models/PatientProfile.js";

const router = express.Router();

const profileSchema = z.object({
  displayName: z.string().trim().min(1, "displayName is required").max(80),
  relation: z.string().trim().max(40).optional(),
  dateOfBirth: z.coerce.date().optional(),
});

router.get("/", async (req, res, next) => {
  try {
    const data = await listOwned(PatientProfile, req.user._id, { sort: { createdAt: 1 } });
    res.json({ data });
  } catch (err) {
    next(err);
  }
});

router.post("/", validateBody(profileSchema), async (req, res, next) => {
  try {
    const profile = await PatientProfile.create({ ...req.body, ownerUserId: req.user._id });
    res.status(201).json({ data: profile });
  } catch (err) {
    next(err);
  }
});

router.get("/:id", async (req, res, next) => {
  try {
    const profile = await findOwned(PatientProfile, req.params.id, req.user._id);
    await audit(req, "read", "PatientProfile", profile._id);
    res.json({ data: profile });
  } catch (err) {
    next(err);
  }
});

router.patch("/:id", validateBody(profileSchema.partial()), async (req, res, next) => {
  try {
    const profile = await findOwned(PatientProfile, req.params.id, req.user._id);
    Object.assign(profile, req.body);
    await profile.save();
    res.json({ data: profile });
  } catch (err) {
    next(err);
  }
});

router.delete("/:id", async (req, res, next) => {
  try {
    const profile = await findOwned(PatientProfile, req.params.id, req.user._id);
    if (profile.isDefault) {
      return res.status(400).json({ message: "The default profile cannot be deleted" });
    }
    await profile.deleteOne();
    await audit(req, "delete", "PatientProfile", profile._id);
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

export default router;
