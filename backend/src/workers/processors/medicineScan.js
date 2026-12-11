import { readFile } from "../../lib/fileStore.js";
import { analyzeImage } from "../../lib/mlClient.js";
import PredictionHistory from "../../models/predictionHistory.model.js";
import { formatMlResult } from "../../services/medicineResult.js";
import { runJob } from "../runJob.js";

export const processMedicineScan = runJob(async (job) => {
  const buffer = await readFile(job.fileKey, { encrypted: job.fileEncrypted });
  const ml = await analyzeImage({
    buffer,
    filename: job.originalName,
    mimetype: job.mimeType,
    userId: job.ownerUserId,
    patientId: job.patientId,
  });

  const { result, med } = formatMlResult(ml.data);
  const history = await PredictionHistory.create({
    ownerUserId: job.ownerUserId,
    patientId: job.patientId,
    inputType: "image",
    inputValue: job.originalName,
    detectedMedicine: med?.brand_name || med?.generic_name,
    genericName: med?.generic_name,
    result,
    confidence: ml.data?.ai_confidence,
    mlScanId: ml.scan_id,
  });

  return { historyId: history._id, result, mlDurationSec: ml.duration };
});
