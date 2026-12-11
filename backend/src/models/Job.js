import mongoose from "mongoose";

const { Schema } = mongoose;

export const JOB_STATUS = ["QUEUED", "PROCESSING", "RETRYING", "COMPLETED", "FAILED"];
export const JOB_TYPES = ["medicine-scan", "report-ingest", "memory-extract"];

const JobSchema = new Schema(
  {
    ownerUserId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    patientId: { type: Schema.Types.ObjectId, ref: "PatientProfile", required: true, index: true },
    type: { type: String, enum: JOB_TYPES, required: true },
    status: { type: String, enum: JOB_STATUS, default: "QUEUED", index: true },
    // hash(userId + file sha256 + type): the same upload by the same user maps to one job
    dedupeKey: { type: String, required: true },
    fileKey: String,
    fileEncrypted: { type: Boolean, default: false },
    fileSha256: String,
    originalName: String,
    mimeType: String,
    size: Number,
    payload: { type: Schema.Types.Mixed, default: {} },
    result: Schema.Types.Mixed,
    error: String,
    attemptsMade: { type: Number, default: 0 },
    maxAttempts: { type: Number, default: 3 },
    startedAt: Date,
    completedAt: Date,
    processingMs: Number,
  },
  { timestamps: true }
);

JobSchema.index({ ownerUserId: 1, dedupeKey: 1 }, { unique: true });

export default mongoose.models.Job || mongoose.model("Job", JobSchema);
