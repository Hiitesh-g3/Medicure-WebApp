import AuditLog from "../models/AuditLog.js";

/** Records access to a sensitive resource. Never throws into the request. */
export async function audit(req, action, resourceType, resourceId, outcome = "allowed") {
  try {
    await AuditLog.create({
      userId: req.user?._id,
      action,
      resourceType,
      resourceId: resourceId ? String(resourceId) : undefined,
      outcome,
      ip: req.ip,
    });
  } catch (err) {
    console.error("audit log write failed:", err.message);
  }
}
