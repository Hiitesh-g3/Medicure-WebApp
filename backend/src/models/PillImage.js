import mongoose from "mongoose";
const { Schema } = mongoose;

const LabelSchema = new Schema(
  {
    label: String,
    generic_name: String,
    dose_mg: Number,
    labeled_by: { type: Schema.Types.ObjectId },
    labeled_at: Date,
  },
  { _id: false }
);

const PillImageSchema = new Schema({
  ownerUserId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
  patientId: { type: Schema.Types.ObjectId, ref: "PatientProfile", required: true, index: true },
  // random file name inside the private upload directory (never served statically)
  filename: String,
  original_name: String,
  storage_key: String,
  content_type: String,
  size: Number,
  uploaded_at: { type: Date, default: Date.now },
  consent_to_store: { type: Boolean, default: false },
  status: {
    type: String,
    enum: ["pending", "labeled", "confirmed", "deleted"],
    default: "pending",
  },
  ocr_text: String,
  vision_candidates: [{ label: String, score: Number }],
  confirmed_label: LabelSchema,
});

export default mongoose.models.PillImage || mongoose.model("PillImage", PillImageSchema);
