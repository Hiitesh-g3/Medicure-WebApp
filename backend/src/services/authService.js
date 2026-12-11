import crypto from "crypto";
import jwt from "jsonwebtoken";
import { env } from "../config/env.js";
import Session from "../models/Session.js";
import User from "../models/User.js";
import PatientProfile from "../models/PatientProfile.js";

const ACCESS_COOKIE = "token";
const REFRESH_COOKIE = "refresh_token";
const hash = (value) => crypto.createHash("sha256").update(value).digest("hex");

const baseCookie = () => ({
  httpOnly: true,
  secure: env.cookieSecure,
  sameSite: env.cookieSameSite,
});

export const signAccessToken = (userId, sessionId) =>
  jwt.sign({ sub: String(userId), sid: String(sessionId) }, env.jwtSecret, {
    expiresIn: env.accessTokenTtl,
  });

export function setAuthCookies(res, accessToken, refreshToken) {
  const maxAge = env.refreshTokenTtlDays * 24 * 60 * 60 * 1000;
  res.cookie(ACCESS_COOKIE, accessToken, { ...baseCookie(), path: "/", maxAge });
  res.cookie(REFRESH_COOKIE, refreshToken, { ...baseCookie(), path: "/api/auth", maxAge });
}

export function clearAuthCookies(res) {
  res.clearCookie(ACCESS_COOKIE, { ...baseCookie(), path: "/" });
  res.clearCookie(REFRESH_COOKIE, { ...baseCookie(), path: "/api/auth" });
}

/** Creates a server-side session and sets the access and refresh cookies. */
export async function startSession(res, user, userAgent = "") {
  const refreshToken = crypto.randomBytes(48).toString("hex");
  const session = await Session.create({
    userId: user._id,
    refreshHash: hash(refreshToken),
    userAgent: String(userAgent).slice(0, 200),
    expiresAt: new Date(Date.now() + env.refreshTokenTtlDays * 24 * 60 * 60 * 1000),
  });
  setAuthCookies(res, signAccessToken(user._id, session._id), refreshToken);
  return session;
}

/** Rotates the refresh token and issues a new access token. Returns the user or null. */
export async function refreshSession(req, res) {
  const presented = req.cookies?.[REFRESH_COOKIE];
  if (!presented) return null;
  const session = await Session.findOne({
    refreshHash: hash(presented),
    revokedAt: { $exists: false },
    expiresAt: { $gt: new Date() },
  });
  if (!session) return null;
  const user = await User.findById(session.userId);
  if (!user) return null;
  const next = crypto.randomBytes(48).toString("hex");
  session.refreshHash = hash(next);
  await session.save();
  setAuthCookies(res, signAccessToken(user._id, session._id), next);
  return user;
}

export async function endSession(req, res) {
  const presented = req.cookies?.[REFRESH_COOKIE];
  const sid = req.auth?.sid;
  const filters = [];
  if (presented) filters.push({ refreshHash: hash(presented) });
  if (sid) filters.push({ _id: sid });
  if (filters.length) {
    await Session.updateMany({ $or: filters }, { $set: { revokedAt: new Date() } });
  }
  clearAuthCookies(res);
}

export async function createUserWithProfile(data) {
  const user = await User.create(data);
  await PatientProfile.create({
    ownerUserId: user._id,
    displayName: "Self",
    relation: "self",
    isDefault: true,
  });
  return user;
}

export { ACCESS_COOKIE };
