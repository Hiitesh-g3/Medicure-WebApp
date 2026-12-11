import { readFile } from "../../lib/fileStore.js";
import { ingestReport } from "../../lib/mlClient.js";
import Report from "../../models/Report.js";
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
