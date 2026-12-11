process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "test-secret";
process.env.MONGO_URI = "mongodb://placeholder/test";
process.env.ML_INTERNAL_TOKEN = "test-internal-token";
process.env.CLIENT_URL = "http://localhost:5173";
process.env.UPLOAD_DIR = `${process.env.TMPDIR || "/tmp"}/medicure-test-uploads`;
process.env.FILE_ENCRYPTION_KEY = "a".repeat(64);
process.env.QUEUE_BACKOFF_MS = "50";
process.env.QUEUE_KEEP_COMPLETED_SECONDS = "60";
process.env.CHAT_WINDOW_MESSAGES = "4";
// generous defaults so ordinary tests are never throttled; the rate limit tests pass their own config
for (const k of ["AUTH", "MEDICINE_UPLOAD", "REPORT_UPLOAD", "CHAT", "GENERAL"]) process.env[`RATE_${k}_MAX`] = "100000";
