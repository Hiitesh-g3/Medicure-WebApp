import { readFile } from "../../lib/fileStore.js";
import { ingestReport } from "../../lib/mlClient.js";
import Report from "../../models/Report.js";
import { enqueueTask } from "../../services/jobService.js";
import { hasConsent } from "../../services/memoryService.js";
import { QUEUES } from "../../lib/queue.js";
import { runJob } from "../runJob.js";

export const processReportIngest = runJob(
  async (job) => {
    const report = await Report.findOne({ _id: job.payload.reportId, ownerUserId: job.ownerUserId });
    if (!report) throw new Error("Report no longer exists");
    report.status = "PROCESSING";
    await report.save();

    const buffer = await readFile(report.storageKey, { encrypted: true });
    const out = await ingestReport({
      buffer,
      filename: report.originalName,
      mimetype: report.mimeType,
      userId: report.ownerUserId,
      patientId: report.patientId,
      reportId: report._id,
      reportName: report.originalName,
      reportDate: report.reportDate?.toISOString().slice(0, 10),
    });

    report.set({ status: "READY", pages: out.pages, ocrPages: out.ocrPages, chunks: out.chunks, error: undefined });
    await report.save();
    // with consent, read structured facts from the new report in the background
    if (await hasConsent(job.ownerUserId, job.patientId)) {
      await enqueueTask({
        userId: job.ownerUserId,
        patientId: job.patientId,
        type: QUEUES.MEMORY_EXTRACT,
        key: `report:${report._id}`,
        payload: { reportId: String(report._id) },
        force: true,
      });
    }
    return { reportId: report._id, pages: out.pages, chunks: out.chunks };
  },
  {
    onFinalFailure: async (job, err) => {
      await Report.updateOne(
        { _id: job.payload.reportId, ownerUserId: job.ownerUserId },
        { status: "FAILED", error: String(err.response?.data?.detail || err.message).slice(0, 300) }
      );
    },
  }
);
