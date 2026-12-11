import request from "supertest";
import { createApp } from "../src/app.js";
import Job from "../src/models/Job.js";
import { getQueue } from "../src/lib/queue.js";
import { startInfra, stopInfra, clearDb, registerUser, PNG, mlBehavior, mlCalls, waitForJob } from "./helpers.js";

let app;
let user;
const img = (n) => Buffer.concat([PNG, Buffer.from(`image-${n}`)]);
const upload = (agent, buf, name = "scan.png") => agent.post("/api/medicure/analyze").attach("image", buf, name);

beforeAll(async () => {
  await startInfra();
  app = createApp();
});
afterAll(stopInfra);
beforeEach(async () => {
  await clearDb();
  Object.assign(mlBehavior, { failTimes: 0, status: 500, delayMs: 0, path: null });
  mlCalls.length = 0;
  user = await registerUser(app, "Queuer");
});

test("upload returns 202 with a job id before the ML work finishes", async () => {
  mlBehavior.delayMs = 1500;
  const t0 = Date.now();
  const res = await upload(user.agent, img(1));
  const elapsed = Date.now() - t0;
  expect(res.status).toBe(202);
  expect(res.body.jobId).toBeTruthy();
  expect(elapsed).toBeLessThan(1000);
  expect(["QUEUED", "PROCESSING"]).toContain((await user.agent.get(`/api/jobs/${res.body.jobId}`)).body.data.status);
  const done = await waitForJob(user.agent, res.body.jobId);
  expect(done.status).toBe("COMPLETED");
  expect(done.result.result.brand_name).toBe("Calpol");
});

test("identical upload is idempotent and is not processed twice", async () => {
  const first = await upload(user.agent, img(2));
  const second = await upload(user.agent, img(2), "renamed.png");
  expect(second.body.jobId).toBe(first.body.jobId);
  expect(second.body.duplicate).toBe(true);
  await waitForJob(user.agent, first.body.jobId);
  const third = await upload(user.agent, img(2));
  expect(third.body.jobId).toBe(first.body.jobId);
  expect(await Job.countDocuments()).toBe(1);
  expect(mlCalls).toHaveLength(1);
});

test("concurrent identical uploads collapse to one job", async () => {
  const results = await Promise.all(Array.from({ length: 5 }, () => upload(user.agent, img(3))));
  expect(new Set(results.map((r) => r.body.jobId)).size).toBe(1);
  expect(await Job.countDocuments()).toBe(1);
});

test("different users uploading the same file get separate jobs", async () => {
  const other = await registerUser(app, "Other");
  const a = await upload(user.agent, img(4));
  const b = await upload(other.agent, img(4));
  expect(a.body.jobId).not.toBe(b.body.jobId);
  await Promise.all([waitForJob(user.agent, a.body.jobId), waitForJob(other.agent, b.body.jobId)]);
});

test("transient ML failures are retried with backoff and then succeed", async () => {
  mlBehavior.failTimes = 2;
  mlBehavior.status = 503;
  const res = await upload(user.agent, img(5));
  const done = await waitForJob(user.agent, res.body.jobId);
  expect(done.status).toBe("COMPLETED");
  expect(done.attemptsMade).toBe(3);
  expect(mlCalls).toHaveLength(3);
});

test("a permanently failing job ends FAILED after all attempts and can be retried by an admin", async () => {
  mlBehavior.failTimes = 99;
  const res = await upload(user.agent, img(6));
  const done = await waitForJob(user.agent, res.body.jobId);
  expect(done.status).toBe("FAILED");
  expect(done.attemptsMade).toBe(3);
  expect(done.error).toMatch(/503|500/);

  // admin recovery
  const User = (await import("../src/models/User.js")).default;
  await User.updateOne({ email: "queuer@example.com" }, { role: "admin" });
  const failed = await user.agent.get("/api/admin/jobs/failed");
  expect(failed.body.data).toHaveLength(1);
  mlBehavior.failTimes = 0;
  const retry = await user.agent.post(`/api/admin/jobs/${res.body.jobId}/retry`);
  expect(retry.status).toBe(200);
  expect((await waitForJob(user.agent, res.body.jobId)).status).toBe("COMPLETED");
  const metrics = await user.agent.get("/api/admin/queues");
  expect(metrics.body.queues["medicine-scan"]).toBeDefined();
});

test("non-transient ML errors fail fast without retrying", async () => {
  mlBehavior.failTimes = 99;
  mlBehavior.status = 400;
  const res = await upload(user.agent, img(7));
  const done = await waitForJob(user.agent, res.body.jobId);
  expect(done.status).toBe("FAILED");
  expect(mlCalls).toHaveLength(1);
});

test("a failed upload can be re-submitted and runs again", async () => {
  mlBehavior.failTimes = 99;
  mlBehavior.status = 400;
  const first = await upload(user.agent, img(8));
  await waitForJob(user.agent, first.body.jobId);
  mlBehavior.failTimes = 0;
  const again = await upload(user.agent, img(8));
  expect(again.body.jobId).toBe(first.body.jobId);
  expect((await waitForJob(user.agent, again.body.jobId)).status).toBe("COMPLETED");
});

test("several concurrent uploads are all accepted and complete", async () => {
  mlBehavior.delayMs = 200;
  const t0 = Date.now();
  const res = await Promise.all([1, 2, 3, 4, 5].map((n) => upload(user.agent, img(100 + n))));
  expect(Date.now() - t0).toBeLessThan(1500);
  expect(res.every((r) => r.status === 202)).toBe(true);
  const done = await Promise.all(res.map((r) => waitForJob(user.agent, r.body.jobId)));
  expect(done.every((j) => j.status === "COMPLETED")).toBe(true);
});

test("internal queue metrics need the internal token", async () => {
  expect((await request(app).get("/internal/queue-metrics")).status).toBe(401);
  const ok = await request(app).get("/internal/queue-metrics").set("X-Internal-Token", "test-internal-token");
  expect(ok.status).toBe(200);
  expect(ok.body.queues).toHaveProperty("medicine-scan");
  await getQueue("medicine-scan").getJobCounts();
});
