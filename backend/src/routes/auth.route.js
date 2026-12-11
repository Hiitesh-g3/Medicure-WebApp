import express from "express";
import {
  loginSchema,
  loginUser,
  logoutUser,
  refreshToken,
  registerSchema,
  registerUser,
} from "../controllers/auth.controller.js";
import protectRoute from "../middlewares/auth.middleware.js";
import { validateBody } from "../middlewares/validate.js";

const router = express.Router();

router.post("/register", validateBody(registerSchema), registerUser);
router.post("/login", validateBody(loginSchema), loginUser);
router.post("/refresh", refreshToken);
router.post("/logout", logoutUser);

router.get("/me", protectRoute, (req, res) => {
  res.status(200).json({ user: req.user });
});

export default router;
