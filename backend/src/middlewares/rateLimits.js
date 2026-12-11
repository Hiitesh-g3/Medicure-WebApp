import { rateLimit, ipKeyGenerator } from "express-rate-limit";
import { RedisStore } from "rate-limit-redis";
import { env } from "../config/env.js";
import { getConnection } from "../lib/queue.js";

/**
 * One limiter per endpoint group. Counters live in Redis so every API instance shares them.
 * Authenticated routes are limited per user id, unauthenticated ones per IP.
 * A 429 carries Retry-After and RateLimit-* headers.
 */
export function createRateLimiters(config = env.rateLimits) {
  const make = (name) =>
    rateLimit({
      windowMs: config[name].windowSec * 1000,
      limit: config[name].max,
      standardHeaders: "draft-7",
      legacyHeaders: false,
      keyGenerator: (req) => (req.user ? `u:${req.user._id}` : `ip:${ipKeyGenerator(req.ip)}`),
      store: new RedisStore({
        prefix: `rl:${name}:`,
        sendCommand: (...args) => getConnection().call(...args),
      }),
      handler: (req, res, _next, options) => {
        res.status(429).json({
          message: "Too many requests. Please slow down and try again shortly.",
          retryAfterSeconds: Math.ceil(options.windowMs / 1000),
        });
      },
    });

  return {
    auth: make("auth"),
    medicineUpload: make("medicineUpload"),
    reportUpload: make("reportUpload"),
    chat: make("chat"),
    general: make("general"),
  };
}

/** Runs a middleware only for requests matching a predicate. */
export const onlyWhen = (predicate, middleware) => (req, res, next) =>
  predicate(req) ? middleware(req, res, next) : next();
