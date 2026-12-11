import mongoose from "mongoose";

const { Schema } = mongoose;

// One document per login. The refresh token is stored only as a hash.
const SessionSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    refreshHash: { type: String, required: true, index: true },
    userAgent: { type: String, default: "" },
    expiresAt: { type: Date, required: true },
    revokedAt: { type: Date },
  },
  { timestamps: true }
);

// MongoDB removes expired sessions automatically
SessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export default mongoose.models.Session || mongoose.model("Session", SessionSchema);
