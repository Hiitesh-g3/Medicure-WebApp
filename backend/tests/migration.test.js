import { execFileSync } from "child_process";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";

let mongod;
beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
});
afterAll(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

const run = (args = []) =>
  execFileSync("node", ["scripts/migrate-users.js", ...args], {
    env: { ...process.env, MONGO_URI: mongod.getUri() },
    encoding: "utf8",
  });

test("migrates legacy users, keeps legacy data and is idempotent", async () => {
  const db = mongoose.connection;
  const u = (await db.collection("users").insertOne({ fullName: "Old", email: "Old@x.com", password: "$2a$10$hash", role: "user" })).insertedId;
  const g = (await db.collection("gusers").insertOne({ fullName: "Old G", email: "old@x.com" })).insertedId;
  const g2 = (await db.collection("gusers").insertOne({ fullName: "Only G", email: "only@x.com" })).insertedId;
  await db.collection("pillimages").insertOne({ user_id: u, user_type: "User", filename: "a" });
  await db.collection("predictionhistories").insertOne({ userId: g2, userType: "GUser", inputType: "text", inputValue: "x" });
  await db.collection("pillimages").insertOne({ filename: "anonymous" });

  run(["--dry-run"]);
  expect(await db.collection("pillimages").countDocuments({ ownerUserId: { $exists: true } })).toBe(0);

  run();
  run(); // second run changes nothing

  const users = await db.collection("users").find({ legacy: { $exists: true } }).toArray();
  expect(users).toHaveLength(2); // same email in users+gusers is merged
  const merged = users.find((x) => x.email === "old@x.com");
  expect(merged.authProviders.map((p) => p.provider).sort()).toEqual(["google", "local"]);
  expect(merged.passwordHash).toBe("$2a$10$hash");
  expect(await db.collection("patientprofiles").countDocuments({ isDefault: true })).toBe(2);

  const pill = await db.collection("pillimages").findOne({ filename: "a" });
  expect(String(pill.ownerUserId)).toBe(String(merged._id));
  expect(pill.user_id).toEqual(u); // legacy field kept
  expect(await db.collection("pillimages").findOne({ filename: "anonymous" })).not.toHaveProperty("ownerUserId");
  expect(await db.collection("predictionhistories").countDocuments({ ownerUserId: { $exists: true } })).toBe(1);
  expect(await db.collection("gusers").countDocuments()).toBe(2); // legacy collections untouched
});
