import User from "../models/User.js";
import PatientProfile from "../models/PatientProfile.js";
import { createUserWithProfile, startSession } from "../services/authService.js";

// Runs after passport has verified the Google profile (req.user is the profile).
export const googleAuth = async (req, res, next) => {
  try {
    const profile = req.user?._json || {};
    const email = profile.email?.toLowerCase();
    const name = profile.name;
    if (!email || !name) return res.status(400).json({ message: "Insufficient google data" });
    if (profile.email_verified === false) {
      return res.status(400).json({ message: "Google email is not verified" });
    }

    let user = await User.findOne({ email });
    if (!user) {
      user = await createUserWithProfile({
        email,
        fullName: name,
        profilePicture: profile.picture || "",
        authProviders: [{ provider: "google", providerId: profile.sub }],
      });
    } else {
      if (!user.hasProvider("google")) {
        user.authProviders.push({ provider: "google", providerId: profile.sub });
      }
      if (!user.profilePicture && profile.picture) user.profilePicture = profile.picture;
      await user.save();
      const hasProfile = await PatientProfile.exists({ ownerUserId: user._id });
      if (!hasProfile) {
        await PatientProfile.create({
          ownerUserId: user._id,
          displayName: "Self",
          relation: "self",
          isDefault: true,
        });
      }
    }

    await startSession(res, user, req.get("user-agent"));
    next();
  } catch (error) {
    next(error);
  }
};
