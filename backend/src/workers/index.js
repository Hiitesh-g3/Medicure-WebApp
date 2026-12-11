import { Worker } from "bullmq";
import { env } from "../config/env.js";
import { connectDB } from "../lib/db.js";
import { closeQueues, getConnection, QUEUES } from "../lib/queue.js";
import { applyRetention } from "../services/memoryService.js";
import { processMedicineScan } from "./processors/medicineScan.js";
import { processMemoryExtract } from "./processors/memoryExtract.js";
import { processReportIngest } from "./processors/reportIngest.js";

const processors = {
  [QUEUES.MEDICINE_SCAN]: processMedicineScan,
  [QUEUES.REPORT_INGEST]: processReportIngest,
  [QUEUES.MEMORY_EXTRACT]: processMemoryExtract,
};

/** Registers a processor for another queue (used by later features). */
export const registerProcessor = (queueName, fn) => {
  processors[queueName] = fn;
};

export function createWorkers(names = Object.keys(processors)) {
  return names.map((name) => {
    const worker = new Worker(name, processors[name], {
      connection: getConnection(),
      concurrency: env.queue.concurrency[name] ?? 1,
    });
    if (!env.isTest) {
      worker.on("failed", (job, err) =>
        console.error(`[${name}] job ${job?.id} attempt ${job?.attemptsMade} failed: ${err.message}`)
      );
    }
    worker.on("error", (err) => console.error(`[${name}] worker error: ${err.message}`));
    return worker;
  });
}

export async function startWorkers() {
  await connectDB();
  const workers = createWorkers();
  // retention policy sweep (memories and old conversations)
  const sweep = () => applyRetention().catch((e) => console.error("retention sweep failed:", e.message));
  sweep();
  const timer = setInterval(sweep, env.retention.sweepIntervalMinutes * 60 * 1000);
  timer.unref();
  console.log(`Workers started: ${workers.map((w) => w.name).join(", ")}`);
  const shutdown = async () => {
    await Promise.all(workers.map((w) => w.close()));
    await closeQueues();
    process.exit(0);
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
  return workers;
}
