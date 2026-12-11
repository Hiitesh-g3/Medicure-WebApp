import express from "express";
import helmet from "helmet";
import cors from "cors";
import cookieParser from "cookie-parser";
import passport from "passport";
import { Strategy as GoogleStrategy } from "passport-google-oauth20";
import { env } from "./config/env.js";
import { createRateLimiters, onlyWhen } from "./middlewares/rateLimits.js";
import { googleAuth } from "./middlewares/googleAuth.js";
import protectRoute, { requireAdmin } from "./middlewares/auth.middleware.js";
import { errorHandler, notFoundHandler } from "./middlewares/errorHandler.js";
import authRoutes from "./routes/auth.route.js";
import pillRoutes from "./routes/pill.js";
import predictionRouter from "./routes/prediction.route.js";
import medicureRoutes from "./routes/medicure.route.js";
import patientRoutes from "./routes/patients.route.js";
import reportRoutes from "./routes/reports.route.js";
import chatRoutes from "./routes/chat.route.js";
import memoryRoutes from "./routes/memory.route.js";
import jobRoutes from "./routes/jobs.route.js";
import adminRoutes, { queueMetrics } from "./routes/admin.route.js";

export function createApp({ rateLimits } = {}) {
  const app = express();
  const limit = createRateLimiters(rateLimits);
  if (env.trustProxy) app.set("trust proxy", env.trustProxy === "true" ? true : env.trustProxy);
  app.use(helmet());

  app.use(cors({ origin: env.clientUrl, credentials: true }));
  app.use(express.json({ limit: "1mb" }));
  app.use(express.urlencoded({ extended: false }));
  app.use(cookieParser());
  app.use(passport.initialize());

  if (env.googleClientId && env.googleClientSecret) {
    passport.use(
      new GoogleStrategy(
        {
          clientID: env.googleClientId,
          clientSecret: env.googleClientSecret,
          callbackURL: `${env.apiPublicUrl}/auth/google/callback`,
        },
        (_accessToken, _refreshToken, profile, done) => done(null, profile)
      )
    );

    app.get(
      "/auth/google",
      passport.authenticate("google", {
        scope: ["email", "profile"],
        prompt: "select_account",
        session: false,
      })
    );

    app.get(
      "/auth/google/callback",
      passport.authenticate("google", {
        failureRedirect: `${env.clientUrl}/login`,
        session: false,
      }),
      googleAuth,
      (_req, res) => res.redirect(`${env.clientUrl}/`)
    );
  }

  app.get("/health", (_req, res) => res.json({ status: "ok" }));

  // read by the Streamlit admin dashboard, authenticated with the shared internal token
  app.get("/internal/queue-metrics", async (req, res, next) => {
    try {
      const token = req.get("x-internal-token");
      if (!env.mlInternalToken || token !== env.mlInternalToken) {
        return res.status(401).json({ message: "Unauthorized" });
      }
      res.json(await queueMetrics());
    } catch (err) {
      next(err);
    }
  });

  // brute-force protection on credential endpoints, by IP
  app.use(["/api/auth/login", "/api/auth/register", "/api/auth/refresh"], limit.auth);
  app.use("/api/auth", authRoutes);

  // Everything below needs a signed-in user, so limits are per user.
  const secured = [protectRoute, limit.general];
  const isPost = (re) => (req) => req.method === "POST" && re.test(req.path);

  app.use("/api/patients", ...secured, patientRoutes);
  app.use("/api/pill", ...secured, onlyWhen(isPost(/^\/upload$/), limit.medicineUpload), pillRoutes);
  app.use("/api/medicure", ...secured, onlyWhen(isPost(/^\/analyze$/), limit.medicineUpload), medicureRoutes);
  app.use("/api/prediction", ...secured, predictionRouter);
  app.use("/api/reports", ...secured, onlyWhen(isPost(/^\/$/), limit.reportUpload), reportRoutes);
  app.use("/api/chat", ...secured, onlyWhen(isPost(/^\/conversations\/[^/]+\/messages$/), limit.chat), chatRoutes);
  app.use("/api/memory", ...secured, memoryRoutes);
  app.use("/api/jobs", ...secured, jobRoutes);
  app.use("/api/admin", ...secured, requireAdmin, adminRoutes);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
