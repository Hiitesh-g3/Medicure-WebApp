import PatientProfile from "../models/PatientProfile.js";
import { findOwned } from "../lib/ownership.js";

/**
 * Resolves the patient profile the request acts on. Uses the X-Patient-Id header,
 * falls back to the user's default profile, and always checks ownership.
 */
export async function resolvePatient(req, res, next) {
  try {
    const requested = req.headers["x-patient-id"];
    if (requested) {
      req.patient = await findOwned(PatientProfile, String(requested), req.user._id);
    } else {
      req.patient = await PatientProfile.findOne({
        ownerUserId: req.user._id,
        isDefault: true,
      });
      if (!req.patient) {
        req.patient = await PatientProfile.create({
          ownerUserId: req.user._id,
          displayName: "Self",
          relation: "self",
          isDefault: true,
        });
      }
    }
    next();
  } catch (err) {
    next(err);
  }
}
