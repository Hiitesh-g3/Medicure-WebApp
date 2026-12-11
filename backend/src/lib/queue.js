import { Queue } from "bullmq";
import IORedis from "ioredis";
import { env } from "../config/env.js";

export const QUEUES = {
  MEDICINE_SCAN: "medicine-scan",
  REPORT_INGEST: "report-ingest",
  MEMORY_EXTRACT: "memory-extract",
};

let connection;
// BullMQ requires maxRetriesPerRequest: null on connections used by workers
export const getConnection = () => (connection ??= new IORedis(env.redisUrl, { maxRetriesPerRequest: null }));

export const jobOptions = () => ({
  attempts: env.queue.attempts,
  backoff: { type: "exponential", delay: env.queue.backoffMs },
  removeOnComplete: { age: env.queue.keepCompletedSeconds, count: 1000 },
  removeOnFail: { age: env.queue.keepFailedSeconds },
});

const queues = new Map();
export const getQueue = (name) => {
  if (!queues.has(name)) queues.set(name, new Queue(name, { connection: getConnection() }));
  return queues.get(name);
};

export async function closeQueues() {
  await Promise.all([...queues.values()].map((q) => q.close()));
  queues.clear();
  if (connection) {
    await connection.quit().catch(() => {});
    connection = undefined;
  }
}
