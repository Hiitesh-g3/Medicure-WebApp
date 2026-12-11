import { z } from "zod";
import User from "../models/User.js";
import {
  clearAuthCookies,
  createUserWithProfile,
  endSession,
  refreshSession,
  startSession,
} from "../services/authService.js";

export const registerSchema = z
  .object({
    fullName: z.string().trim().min(1, "All fields are required"),
    email: z.string().trim().email("Invalid email format"),
    password: z.string().min(6, "Password must be at least 6 characters long"),
    confirmPassword: z.string().min(1, "All fields are required"),
  })
  .refine((v) => v.password === v.confirmPassword, {
    message: "Passwords do not match",
    path: ["confirmPassword"],
  });

export const loginSchema = z.object({
  email: z.string().trim().min(1, "All fields are required"),
  password: z.string().min(1, "All fields are required"),
});

export const registerUser = async (req, res, next) => {
  try {
    const { fullName, email, password } = req.body;
    const normalized = email.toLowerCase();

    if (await User.findOne({ email: normalized })) {
      return res.status(400).json({ message: "User with this email already exists" });
    }

    const user = new User({
      fullName,
      email: normalized,
      authProviders: [{ provider: "local", providerId: normalized }],
    });
    await user.setPassword(password);
    await createUserWithProfile(user);

    await startSession(res, user, req.get("user-agent"));
    return res.status(201).json({ message: "User registered successfully", user });
  } catch (error) {
    next(error);
  }
};

export const loginUser = async (req, res, next) => {
  try {
    const email = req.body.email.toLowerCase();
    const user = await User.findOne({ email }).select("+passwordHash");
    const ok = user && (await user.matchPassword(req.body.password));
    if (!ok) return res.status(400).json({ message: "Invalid email or password" });

    await startSession(res, user, req.get("user-agent"));
    return res.status(200).json({ message: "User login successful", user });
  } catch (error) {
    next(error);
  }
};

export const refreshToken = async (req, res, next) => {
  try {
    const user = await refreshSession(req, res);
    if (!user) {
      clearAuthCookies(res);
      return res.status(401).json({ message: "Session expired" });
    }
    return res.status(200).json({ user });
  } catch (error) {
    next(error);
  }
};

export const logoutUser = async (req, res, next) => {
  try {
    await endSession(req, res);
    res.status(200).json({ success: true, message: "Logged out successfully" });
  } catch (error) {
    next(error);
  }
};
