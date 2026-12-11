import mongoose from "mongoose";

const predictionHistorySchema = new mongoose.Schema({
  ownerUserId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  patientId: { type: mongoose.Schema.Types.ObjectId, ref: "PatientProfile", required: true, index: true },
  inputType: { type: String, enum: ["text", "image"], required: true },
  inputValue: { type: String, required: true },
  detectedMedicine: String,
  genericName: String,
  result: Object,
  confidence: Number,
  // id of the scan inside the ML service, kept for traceability only
  mlScanId: String,
  timestamp: { type: Date, default: Date.now },
});

export default mongoose.models.PredictionHistory ||
  mongoose.model("PredictionHistory", predictionHistorySchema);
