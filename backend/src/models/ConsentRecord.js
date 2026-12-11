import mongoose from "mongoose";

const { Schema } = mongoose;

// Append-only: the latest record per user and patient is the current consent state.
const ConsentRecordSchema = new Schema(
  {
    ownerUserId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    patientId: { type: Schema.Types.ObjectId, ref: "PatientProfile", required: true, index: true },
    scope: { type: String, enum: ["long_term_memory"], default: "long_term_memory" },
    granted: { type: Boolean, required: true },
    policyVersion: { type: String, default: "1" },
    at: { type: Date, default: Date.now },
  },
  { versionKey: false }
);

export default mongoose.models.ConsentRecord || mongoose.model("ConsentRecord", ConsentRecordSchema);
