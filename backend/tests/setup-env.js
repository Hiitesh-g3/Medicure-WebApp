process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "test-secret";
process.env.MONGO_URI = "mongodb://placeholder/test";
process.env.ML_INTERNAL_TOKEN = "test-internal-token";
process.env.CLIENT_URL = "http://localhost:5173";
process.env.UPLOAD_DIR = `${process.env.TMPDIR || "/tmp"}/medicure-test-uploads`;
process.env.FILE_ENCRYPTION_KEY = "a".repeat(64);
