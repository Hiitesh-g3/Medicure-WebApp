import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import passport from "passport";
import { Strategy as GoogleStrategy } from "passport-google-oauth20";
import { env } from "./config/env.js";
import { googleAuth } from "./middlewares/googleAuth.js";
import protectRoute from "./middlewares/auth.middleware.js";
import { errorHandler, notFoundHandler } from "./middlewares/errorHandler.js";
import authRoutes from "./routes/auth.route.js";
import pillRoutes from "./routes/pill.js";
import predictionRouter from "./routes/prediction.route.js";
import medicureRoutes from "./routes/medicure.route.js";
import patientRoutes from "./routes/patients.route.js";

export function createApp() {
  const app = express();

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

  app.use("/api/auth", authRoutes);
  app.use("/api/patients", protectRoute, patientRoutes);
  app.use("/api/pill", protectRoute, pillRoutes);
  app.use("/api/medicure", protectRoute, medicureRoutes);
  app.use("/api/prediction", protectRoute, predictionRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
