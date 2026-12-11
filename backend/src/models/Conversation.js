import mongoose from "mongoose";

const { Schema } = mongoose;

const ConversationSchema = new Schema(
  {
    ownerUserId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    patientId: { type: Schema.Types.ObjectId, ref: "PatientProfile", required: true, index: true },
    title: { type: String, default: "New conversation", maxlength: 120 },
    // limits retrieval to these reports; empty means all of this patient's reports
    reportIds: [{ type: Schema.Types.ObjectId, ref: "Report" }],
    // rolling summary of messages older than the live window
    summary: { type: String, default: "" },
    summarizedUpTo: Date,
    lastMessageAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

export default mongoose.models.Conversation || mongoose.model("Conversation", ConversationSchema);
