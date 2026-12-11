import { env } from "./config/env.js";
import { connectDB } from "./lib/db.js";
import { createApp } from "./app.js";

if (env.isProd && !env.mlInternalToken) {
  console.warn("ML_INTERNAL_TOKEN is not set: calls to the ML service will be rejected");
}

connectDB()
  .then(() => {
    createApp().listen(env.port, () => {
      console.log(`Server is running on http://localhost:${env.port}`);
    });
  })
  .catch((err) => {
    console.error("Database connection failed:", err.message);
    process.exit(1);
  });
