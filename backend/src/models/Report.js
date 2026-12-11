import mongoose from "mongoose";

const { Schema } = mongoose;

const ReportSchema = new Schema(
  {
    ownerUserId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    patientId: { type: Schema.Types.ObjectId, ref: "PatientProfile", required: true, index: true },
    originalName: { type: String, required: true },
    mimeType: String,
    size: Number,
    // encrypted at rest (AES-256-GCM), random name, outside any static route
    storageKey: String,
    status: { type: String, enum: ["PROCESSING", "READY", "FAILED"], default: "PROCESSING" },
    reportDate: Date,
    pages: Number,
    ocrPages: Number,
    chunks: Number,
    jobId: { type: Schema.Types.ObjectId, ref: "Job" },
    error: String,
  },
  { timestamps: true }
);

export default mongoose.models.Report || mongoose.model("Report", ReportSchema);
