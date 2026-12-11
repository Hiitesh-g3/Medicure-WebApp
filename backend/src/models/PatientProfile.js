import mongoose from "mongoose";

const { Schema } = mongoose;

const PatientProfileSchema = new Schema(
  {
    ownerUserId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    displayName: { type: String, required: true, trim: true },
    relation: { type: String, default: "self", trim: true },
    dateOfBirth: { type: Date },
    isDefault: { type: Boolean, default: false },
  },
  { timestamps: true }
);

export default mongoose.models.PatientProfile ||
  mongoose.model("PatientProfile", PatientProfileSchema);
