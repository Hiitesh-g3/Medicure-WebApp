import jwt from "jsonwebtoken";
import { env } from "../config/env.js";
import Session from "../models/Session.js";
import User from "../models/User.js";
import { ACCESS_COOKIE } from "../services/authService.js";

async function protectRoute(req, res, next) {
  try {
    let token = req.cookies?.[ACCESS_COOKIE];
    if (!token && req.headers.authorization?.startsWith("Bearer ")) {
      token = req.headers.authorization.split(" ")[1];
    }
    if (!token) return res.status(401).json({ message: "Unauthorized access" });

    let payload;
    try {
      payload = jwt.verify(token, env.jwtSecret);
    } catch {
      return res.status(401).json({ message: "Unauthorized access" });
    }

    // a logged-out or expired session invalidates the token immediately
    const session = await Session.findOne({
      _id: payload.sid,
      userId: payload.sub,
      revokedAt: { $exists: false },
      expiresAt: { $gt: new Date() },
    }).lean();
    if (!session) return res.status(401).json({ message: "Unauthorized access" });

    const user = await User.findById(payload.sub);
    if (!user) return res.status(401).json({ message: "Unauthorized access" });

    req.user = user;
    req.auth = { sid: String(session._id) };
    next();
  } catch (error) {
    next(error);
  }
}

export const requireAdmin = (req, res, next) =>
  req.user?.role === "admin"
    ? next()
    : res.status(403).json({ message: "Admin access required" });

export default protectRoute;
