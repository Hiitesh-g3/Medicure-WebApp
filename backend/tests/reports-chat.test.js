import fs from "fs";
import path from "path";
import { createApp } from "../src/app.js";
import Job from "../src/models/Job.js";
import Message from "../src/models/Message.js";
import Report from "../src/models/Report.js";
import { startInfra, stopInfra, clearDb, registerUser, makePdf, PNG, mlBehavior, mlRequests, waitForJob } from "./helpers.js";
import request from "supertest";

let app;
let a;
let b;
let report;
const FAKE = "64b000000000000000000000";
const lastTo = (p) => mlRequests.filter((r) => r.path === p).at(-1);

const uploadReport = (agent, buf = makePdf(), name = "blood.pdf") =>
  agent.post("/api/reports").field("reportDate", "2026-01-10").attach("file", buf, name);

async function readyReport(user, text) {
  const up = await uploadReport(user.agent, makePdf(text));
  expect(up.status).toBe(202);
  expect((await waitForJob(user.agent, up.body.jobId)).status).toBe("COMPLETED");
  return (await user.agent.get(`/api/reports/${up.body.report.id}`)).body.data;
}

beforeAll(async () => {
  await startInfra();
  app = createApp();
});
afterAll(stopInfra);
beforeEach(async () => {
  await clearDb();
  Object.assign(mlBehavior, { failTimes: 0, status: 500, delayMs: 0, path: null });
  mlRequests.length = 0;
  a = await registerUser(app, "Alice");
  b = await registerUser(app, "Bob");
  report = await readyReport(a, "alice report");
});

describe("report upload", () => {
  test("is queued, ingested with the owner identity, and becomes READY", async () => {
    expect(report.status).toBe("READY");
    expect(report.chunks).toBe(5);
    const ingest = lastTo("/reports/ingest");
    expect(ingest.headers["x-user-id"]).toBe(a.user._id);
    expect(ingest.headers["x-internal-token"]).toBe("test-internal-token");
  });

  test("the stored file is encrypted at rest but downloads decrypted for the owner", async () => {
    const stored = await Report.findById(report.id);
    const onDisk = fs.readFileSync(path.resolve(process.env.UPLOAD_DIR, stored.storageKey));
    expect(onDisk.toString("latin1")).not.toContain("%PDF");
    const res = await a.agent.get(`/api/reports/${report.id}/file`).buffer(true).parse((r, cb) => {
      const chunks = [];
      r.on("data", (c) => chunks.push(c));
      r.on("end", () => cb(null, Buffer.concat(chunks)));
    });
    expect(res.status).toBe(200);
    expect(res.body.toString().startsWith("%PDF-")).toBe(true);
    expect(res.headers["cache-control"]).toMatch(/no-store/);
  });

  test("rejects files that are not really PDF or images", async () => {
    const res = await uploadReport(a.agent, Buffer.from("MZ executable pretending to be a pdf"), "x.pdf");
    expect(res.status).toBe(400);
    expect((await a.agent.post("/api/reports").attach("file", makePdf("z"), "z.pdf").field("reportDate", "10/01/2026")).status).toBe(400);
  });

  test("accepts PNG scans", async () => {
    const res = await uploadReport(a.agent, PNG, "scan.png");
    expect(res.status).toBe(202);
  });

  test("an identical upload does not create a second report or reprocess", async () => {
    const before = mlRequests.filter((r) => r.path === "/reports/ingest").length;
    const again = await uploadReport(a.agent, makePdf("alice report"));
    expect(again.body.duplicate).toBe(true);
    expect(again.body.report.id).toBe(report.id);
    expect(await Report.countDocuments({ ownerUserId: a.user._id })).toBe(1);
    expect(mlRequests.filter((r) => r.path === "/reports/ingest").length).toBe(before);
  });

  test("a failed ingestion marks the report FAILED and can be retried", async () => {
    mlBehavior.failTimes = 99;
    mlBehavior.status = 422;
    const up = await uploadReport(a.agent, makePdf("bad scan"));
    await waitForJob(a.agent, up.body.jobId);
    const failed = (await a.agent.get(`/api/reports/${up.body.report.id}`)).body.data;
    expect(failed.status).toBe("FAILED");
    mlBehavior.failTimes = 0;
    expect((await a.agent.post(`/api/reports/${up.body.report.id}/retry`)).status).toBe(202);
    await waitForJob(a.agent, up.body.jobId);
    expect((await a.agent.get(`/api/reports/${up.body.report.id}`)).body.data.status).toBe("READY");
  });
});

describe("report isolation", () => {
  test("other users get 404 for reports, files, retry and delete", async () => {
    expect((await b.agent.get(`/api/reports/${report.id}`)).status).toBe(404);
    expect((await b.agent.get(`/api/reports/${report.id}/file`)).status).toBe(404);
    expect((await b.agent.post(`/api/reports/${report.id}/retry`)).status).toBe(404);
    expect((await b.agent.delete(`/api/reports/${report.id}`)).status).toBe(404);
    expect((await b.agent.get("/api/reports")).body.data).toHaveLength(0);
    expect((await a.agent.get("/api/reports")).body.data).toHaveLength(1);
  });

  test("delete removes file, vector chunks and jobs for the owner", async () => {
    const stored = await Report.findById(report.id);
    const res = await a.agent.delete(`/api/reports/${report.id}`);
    expect(res.status).toBe(200);
    const del = lastTo(`/reports/${report.id}`);
    expect(del.method).toBe("DELETE");
    expect(del.headers["x-user-id"]).toBe(a.user._id);
    expect(fs.existsSync(path.resolve(process.env.UPLOAD_DIR, stored.storageKey))).toBe(false);
    expect(await Job.countDocuments({ "payload.reportId": report.id })).toBe(0);
    expect((await a.agent.get(`/api/reports/${report.id}`)).status).toBe(404);
  });

  test("a failed vector delete keeps the report so nothing is half-deleted", async () => {
    mlBehavior.failTimes = 1;
    mlBehavior.status = 500;
    mlBehavior.path = `/reports/${report.id}`;
    const res = await a.agent.delete(`/api/reports/${report.id}`);
    expect(res.status).toBe(502);
    expect((await a.agent.get(`/api/reports/${report.id}`)).status).toBe(200);
  });
});

describe("conversations", () => {
  const newConv = async (agent, body = {}) => (await agent.post("/api/chat/conversations").send(body)).body.data;
  const say = (agent, id, content) => agent.post(`/api/chat/conversations/${id}/messages`).send({ content });

  test("a message returns a cited answer and the owner is sent to the ML service", async () => {
    const conv = await newConv(a.agent);
    const res = await say(a.agent, conv._id, "What is my hemoglobin?");
    expect(res.status).toBe(200);
    expect(res.body.assistant.citations[0]).toMatchObject({ page: 1, reportName: "r.pdf" });
    expect(res.body.assistant.provider).toBe("stub");
    const call = lastTo("/chat/answer");
    expect(call.headers["x-user-id"]).toBe(a.user._id);
    expect(call.body.question).toBe("What is my hemoglobin?");
  });

  test("follow-ups carry earlier turns as history", async () => {
    const conv = await newConv(a.agent);
    await say(a.agent, conv._id, "Explain my latest blood report");
    await say(a.agent, conv._id, "What about the second parameter?");
    const call = lastTo("/chat/answer");
    expect(call.body.history.map((m) => m.role)).toEqual(["user", "assistant"]);
    expect(call.body.history[0].content).toBe("Explain my latest blood report");
  });

  test("old turns are folded into a rolling summary once the window is exceeded", async () => {
    const conv = await newConv(a.agent);
    for (let i = 1; i <= 4; i++) await say(a.agent, conv._id, `question ${i}`);
    const summarize = lastTo("/chat/summarize");
    expect(summarize).toBeDefined();
    const after = (await a.agent.get(`/api/chat/conversations/${conv._id}`)).body;
    expect(after.data.summary).toMatch(/^summary of/);
    // all messages are still stored for the user, only the model context is bounded
    expect(after.messages).toHaveLength(8);
    await say(a.agent, conv._id, "question 5");
    const call = lastTo("/chat/answer");
    expect(call.body.summary).toMatch(/^summary of/);
    expect(call.body.history.length).toBeLessThanOrEqual(4);
  });

  test("sessions are independent", async () => {
    const c1 = await newConv(a.agent);
    const c2 = await newConv(a.agent);
    await say(a.agent, c1._id, "secret topic one");
    await say(a.agent, c2._id, "different topic");
    expect(lastTo("/chat/answer").body.history).toEqual([]);
  });

  test("history survives a new login (resume after refresh)", async () => {
    const conv = await newConv(a.agent);
    await say(a.agent, conv._id, "hello");
    const fresh = request.agent(app);
    await fresh.post("/api/auth/login").send({ email: "alice@example.com", password: "secret123" });
    const loaded = await fresh.get(`/api/chat/conversations/${conv._id}`);
    expect(loaded.body.messages.map((m) => m.role)).toEqual(["user", "assistant"]);
    expect((await fresh.get("/api/chat/conversations")).body.data).toHaveLength(1);
  });

  test("another user cannot read, write or delete a conversation, or scope it to foreign reports", async () => {
    const conv = await newConv(a.agent);
    await say(a.agent, conv._id, "private question");
    expect((await b.agent.get(`/api/chat/conversations/${conv._id}`)).status).toBe(404);
    expect((await say(b.agent, conv._id, "hi")).status).toBe(404);
    expect((await b.agent.delete(`/api/chat/conversations/${conv._id}`)).status).toBe(404);
    expect((await b.agent.post("/api/chat/conversations").send({ reportIds: [report.id] })).status).toBe(404);
    expect((await b.agent.post("/api/chat/conversations").send({ reportIds: [FAKE] })).status).toBe(404);
    expect((await b.agent.get("/api/chat/conversations")).body.data).toHaveLength(0);
    expect(await Message.countDocuments({ ownerUserId: b.user._id })).toBe(0);
  });

  test("ML failure returns 502 and stores nothing", async () => {
    const conv = await newConv(a.agent);
    mlBehavior.failTimes = 1;
    mlBehavior.path = "/chat/answer";
    const res = await say(a.agent, conv._id, "will fail");
    expect(res.status).toBe(502);
    expect(await Message.countDocuments({ conversationId: conv._id })).toBe(0);
  });

  test("validates the message and scopes retrieval to chosen reports", async () => {
    const conv = await newConv(a.agent, { reportIds: [report.id] });
    expect((await say(a.agent, conv._id, "   ")).status).toBe(400);
    await say(a.agent, conv._id, "what does it say");
    expect(lastTo("/chat/answer").body.report_ids).toEqual([report.id]);
  });

  test("the active provider is reported honestly", async () => {
    const res = await a.agent.get("/api/chat/provider");
    expect(res.body).toEqual({ provider: "stub", is_medgemma: false });
  });
});
