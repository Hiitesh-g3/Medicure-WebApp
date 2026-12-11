/**
 * Non-destructive migration from the legacy `users` / `gusers` collections to the
 * unified `users` model + default patient profiles, and re-pointing of owned records.
 *
 *   node scripts/migrate-users.js --dry-run     report only
 *   node scripts/migrate-users.js               apply (safe to re-run)
 *
 * Legacy collections and legacy fields on records are left untouched.
 * The old-id -> new-id mapping is written to scripts/out/user-id-map.json.
 */
import fs from "fs";
import path from "path";
import mongoose from "mongoose";
import { env } from "../src/config/env.js";
import User from "../src/models/User.js";
import PatientProfile from "../src/models/PatientProfile.js";
import LegacyUsers from "../src/models/legacy/mongoUsers.js";
import LegacyGUsers from "../src/models/legacy/googleUsers.js";

const dryRun = process.argv.includes("--dry-run");
const stats = { users: 0, gusers: 0, created: 0, merged: 0, profiles: 0, pills: 0, history: 0, orphans: 0 };
const map = {};

async function ensureProfile(userId) {
  if (await PatientProfile.exists({ ownerUserId: userId, isDefault: true })) return;
  stats.profiles++;
  if (!dryRun) {
    await PatientProfile.create({ ownerUserId: userId, displayName: "Self", relation: "self", isDefault: true });
  }
}

async function upsert(legacy, type) {
  const email = legacy.email.toLowerCase();
  let user = await User.findOne({ email }).select("+passwordHash");
  const provider = type === "User" ? "local" : "google";
  if (user) {
    stats.merged++;
  } else {
    stats.created++;
    user = new User({
      fullName: legacy.fullName,
      email,
      profilePicture: legacy.profilePicture || "",
      role: legacy.role || "user",
    });
  }
  if (type === "User") {
    user.legacy = { ...(user.legacy?.toObject?.() ?? {}), userId: legacy._id };
    if (!user.passwordHash) user.passwordHash = legacy.password; // already a bcrypt hash
  } else {
    user.legacy = { ...(user.legacy?.toObject?.() ?? {}), gUserId: legacy._id };
  }
  if (!user.hasProvider(provider)) {
    user.authProviders.push({ provider, providerId: provider === "local" ? email : "" });
  }
  if (!dryRun) await user.save();
  await ensureProfile(user._id);
  map[`${type}:${legacy._id}`] = String(user._id);
  return user;
}

async function repoint(collectionName, ownerField, typeField, statKey) {
  const col = mongoose.connection.collection(collectionName);
  const cursor = col.find({ ownerUserId: { $exists: false } });
  for await (const doc of cursor) {
    const oldId = doc[ownerField];
    const type = doc[typeField] === "GUser" ? "GUser" : "User";
    const newId = oldId && map[`${type}:${oldId}`];
    if (!newId) {
      stats.orphans++;
      continue;
    }
    const patient = await PatientProfile.findOne({ ownerUserId: newId, isDefault: true });
    stats[statKey]++;
    if (!dryRun && patient) {
      await col.updateOne(
        { _id: doc._id },
        { $set: { ownerUserId: new mongoose.Types.ObjectId(newId), patientId: patient._id } }
      );
    }
  }
}

await mongoose.connect(env.mongoUri);
console.log(dryRun ? "DRY RUN: nothing will be written" : "Applying migration");

for (const legacy of await LegacyUsers.find()) {
  stats.users++;
  await upsert(legacy, "User");
}
for (const legacy of await LegacyGUsers.find()) {
  stats.gusers++;
  await upsert(legacy, "GUser");
}

await repoint("pillimages", "user_id", "user_type", "pills");
await repoint("predictionhistories", "userId", "userType", "history");

if (!dryRun) {
  const out = path.resolve("scripts/out");
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, "user-id-map.json"), JSON.stringify(map, null, 2));
}
console.log(stats);
if (stats.orphans) console.log("Records without a resolvable owner were left unchanged.");
await mongoose.disconnect();
