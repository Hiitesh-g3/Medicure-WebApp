import mongoose from "mongoose";

const { Schema } = mongoose;

export const MEMORY_TYPES = ["lab_value", "allergy", "condition", "medication", "event", "concern"];
export const MEMORY_STATUS = ["candidate", "confirmed", "superseded", "deleted"];

const PatientMemorySchema = new Schema(
  {
    ownerUserId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    patientId: { type: Schema.Types.ObjectId, ref: "PatientProfile", required: true, index: true },
    type: { type: String, enum: MEMORY_TYPES, required: true },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    value: { type: String, trim: true, maxlength: 200 },
    unit: { type: String, trim: true, maxlength: 30 },
    referenceRange: { type: String, trim: true, maxlength: 60 }, // only ever copied from the report itself
    observedAt: Date,
    source: {
      kind: { type: String, enum: ["report", "chat", "user_confirmed"], required: true },
      reportId: { type: Schema.Types.ObjectId, ref: "Report" },
      page: Number,
      messageId: { type: Schema.Types.ObjectId, ref: "Message" },
      evidence: { type: String, maxlength: 300 }, // the exact line the value was read from
    },
    origin: { type: String, enum: ["report_derived", "patient_reported"], required: true },
    confidence: { type: Number, min: 0, max: 1, default: 0.5 },
    status: { type: String, enum: MEMORY_STATUS, default: "candidate", index: true },
    supersedes: { type: Schema.Types.ObjectId, ref: "PatientMemory" },
    deletedAt: Date,
  },
  { timestamps: true }
);

export default mongoose.models.PatientMemory || mongoose.model("PatientMemory", PatientMemorySchema);
