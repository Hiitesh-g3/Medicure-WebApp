import dotenv from "dotenv";

dotenv.config();

const required = (name) => {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
};

const int = (name, fallback) => {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const n = Number.parseInt(raw, 10);
  if (Number.isNaN(n)) throw new Error(`Environment variable ${name} must be a number`);
  return n;
};

const isProd = process.env.NODE_ENV === "production";

export const env = {
  nodeEnv: process.env.NODE_ENV || "development",
  isProd,
  isTest: process.env.NODE_ENV === "test",
  port: int("PORT", 3001),
  mongoUri: required("MONGO_URI"),
  jwtSecret: required("JWT_SECRET"),
  accessTokenTtl: process.env.ACCESS_TOKEN_TTL || "15m",
  refreshTokenTtlDays: int("REFRESH_TOKEN_TTL_DAYS", 7),
  clientUrl: process.env.CLIENT_URL || "http://localhost:5173",
  apiPublicUrl: process.env.API_PUBLIC_URL || "http://localhost:3001",
  cookieSameSite: process.env.COOKIE_SAMESITE || (isProd ? "none" : "lax"),
  cookieSecure: process.env.COOKIE_SECURE
    ? process.env.COOKIE_SECURE === "true"
    : isProd,
  googleClientId: process.env.GOOGLE_CLIENT_ID || "",
  googleClientSecret: process.env.GOOGLE_CLIENT_SECRET || "",
  // read lazily so the value can be set after startup (tests start a stub ML service)
  get mlServiceUrl() {
    return process.env.ML_SERVICE_URL || "http://localhost:9000";
  },
  mlInternalToken: process.env.ML_INTERNAL_TOKEN || "",
  mlTimeoutMs: int("ML_TIMEOUT_MS", 300000),
  get redisUrl() {
    return process.env.REDIS_URL || "redis://localhost:6379";
  },
  queue: {
    attempts: int("QUEUE_ATTEMPTS", 3),
    backoffMs: int("QUEUE_BACKOFF_MS", 2000),
    jobTimeoutMs: int("JOB_TIMEOUT_MS", 330000),
    keepCompletedSeconds: int("QUEUE_KEEP_COMPLETED_SECONDS", 24 * 3600),
    keepFailedSeconds: int("QUEUE_KEEP_FAILED_SECONDS", 7 * 24 * 3600),
    // how many jobs of each queue a worker process runs at once (separate from rate limits)
    concurrency: {
      "medicine-scan": int("MEDICINE_SCAN_CONCURRENCY", 2),
      "report-ingest": int("REPORT_INGEST_CONCURRENCY", 2),
      "memory-extract": int("MEMORY_EXTRACT_CONCURRENCY", 2),
    },
  },
  uploadDir: process.env.UPLOAD_DIR || "uploads",
  maxImageBytes: int("MAX_IMAGE_BYTES", 5 * 1024 * 1024),
  maxReportBytes: int("MAX_REPORT_BYTES", 20 * 1024 * 1024),
  trustProxy: process.env.TRUST_PROXY || "",
  // per endpoint group: max requests per window (seconds). Keyed per user when signed in, per IP otherwise.
  rateLimits: {
    auth: { max: int("RATE_AUTH_MAX", 20), windowSec: int("RATE_AUTH_WINDOW_SEC", 900) },
    medicineUpload: { max: int("RATE_MEDICINE_UPLOAD_MAX", 10), windowSec: int("RATE_MEDICINE_UPLOAD_WINDOW_SEC", 600) },
    reportUpload: { max: int("RATE_REPORT_UPLOAD_MAX", 10), windowSec: int("RATE_REPORT_UPLOAD_WINDOW_SEC", 600) },
    chat: { max: int("RATE_CHAT_MAX", 30), windowSec: int("RATE_CHAT_WINDOW_SEC", 60) },
    general: { max: int("RATE_GENERAL_MAX", 300), windowSec: int("RATE_GENERAL_WINDOW_SEC", 60) },
  },
  retention: {
    // 0 disables automatic deletion
    memoryDays: int("MEMORY_RETENTION_DAYS", 0),
    conversationDays: int("CONVERSATION_RETENTION_DAYS", 0),
    sweepIntervalMinutes: int("RETENTION_SWEEP_MINUTES", 60),
  },
  chat: {
    // recent messages sent verbatim; older ones are folded into a rolling summary
    windowMessages: int("CHAT_WINDOW_MESSAGES", 10),
    maxMessageChars: int("CHAT_MAX_MESSAGE_CHARS", 2000),
  },
  // 32-byte key, hex or base64 encoded, used for AES-256-GCM encryption at rest
  fileEncryptionKey: process.env.FILE_ENCRYPTION_KEY || "",
};
