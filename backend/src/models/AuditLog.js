import mongoose from "mongoose";

const { Schema } = mongoose;

const AuditLogSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, index: true },
    action: { type: String, required: true },
    resourceType: { type: String, required: true },
    resourceId: { type: String },
    outcome: { type: String, enum: ["allowed", "denied"], default: "allowed" },
    ip: { type: String },
    at: { type: Date, default: Date.now, index: true },
  },
  { versionKey: false }
);

export default mongoose.models.AuditLog || mongoose.model("AuditLog", AuditLogSchema);
