import { extractMessageMemories, extractReportMemories } from "../../lib/mlClient.js";
import Message from "../../models/Message.js";
import PatientMemory from "../../models/PatientMemory.js";
import Report from "../../models/Report.js";
import { hasConsent } from "../../services/memoryService.js";
import { runJob } from "../runJob.js";

// Lab values read straight from the report text, with the source line verified, are confirmed.
// Anything proposed by a model is only ever a candidate until the user confirms it.
const statusFor = (item) => (item.type === "lab_value" && item.verified ? "confirmed" : "candidate");

async function fromReport(job) {
  const report = await Report.findOne({ _id: job.payload.reportId, ownerUserId: job.ownerUserId });
  if (!report) return { skipped: "report deleted" };
  const candidates = await extractReportMemories({
    userId: job.ownerUserId,
    patientId: job.patientId,
    reportId: report._id,
  });

  let created = 0;
  for (const item of candidates) {
    const exists = await PatientMemory.exists({
      ownerUserId: job.ownerUserId,
      patientId: job.patientId,
      "source.reportId": report._id,
      type: item.type,
      name: item.name,
      value: item.value ?? undefined,
      status: { $ne: "deleted" },
    });
    if (exists) continue;
    await PatientMemory.create({
      ownerUserId: job.ownerUserId,
      patientId: job.patientId,
      type: item.type,
      name: item.name,
      value: item.value ?? undefined,
      unit: item.unit ?? undefined,
      referenceRange: item.referenceRange ?? undefined,
      observedAt: report.reportDate,
      source: { kind: "report", reportId: report._id, page: item.page, evidence: item.evidence },
      origin: "report_derived",
      confidence: item.confidence,
      status: statusFor(item),
    });
    created++;
  }
  return { created };
}

async function fromMessage(job) {
  const message = await Message.findOne({ _id: job.payload.messageId, ownerUserId: job.ownerUserId, role: "user" });
  if (!message) return { skipped: "message deleted" };
  const candidates = await extractMessageMemories({
    userId: job.ownerUserId,
    patientId: job.patientId,
    text: message.content,
  });
  let created = 0;
  for (const item of candidates) {
    await PatientMemory.create({
      ownerUserId: job.ownerUserId,
      patientId: job.patientId,
      type: item.type,
      name: item.name,
      value: item.value ?? undefined,
      source: { kind: "chat", messageId: message._id, evidence: item.evidence },
      origin: "patient_reported",
      confidence: item.confidence,
      status: "candidate", // patient statements are confirmed by the patient, never assumed
    });
    created++;
  }
  return { created };
}

export const processMemoryExtract = runJob(async (job) => {
  // consent may have been withdrawn while the job was waiting
  if (!(await hasConsent(job.ownerUserId, job.patientId))) return { skipped: "no consent" };
  return job.payload.reportId ? fromReport(job) : fromMessage(job);
});
