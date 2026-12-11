import mongoose from "mongoose";
import { createApp } from "../src/app.js";
import { env } from "../src/config/env.js";
import Conversation from "../src/models/Conversation.js";
import Message from "../src/models/Message.js";
import PatientMemory from "../src/models/PatientMemory.js";
import { applyRetention, selectRelevantMemories } from "../src/services/memoryService.js";
import { startInfra, stopInfra, clearDb, registerUser, makePdf, mlRequests, mlState, lab, waitForJob } from "./helpers.js";

let app;
let a;
let b;
const lastTo = (p) => mlRequests.filter((r) => r.path === p).at(-1);
const settle = async (agent) => {
  // wait until every queued job of this user has finished
  for (let i = 0; i < 200; i++) {
    const jobs = (await agent.get("/api/jobs")).body.data;
    if (jobs.every((j) => ["COMPLETED", "FAILED"].includes(j.status))) return jobs;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("jobs did not settle");
};
const uploadReport = async (user, text, date, candidates) => {
  mlState.reportCandidates = candidates;
  const up = await user.agent.post("/api/reports").field("reportDate", date).attach("file", makePdf(text), `${text}.pdf`);
  await waitForJob(user.agent, up.body.jobId);
  await settle(user.agent);
  return up.body.report.id;
};
const consent = (user, granted = true, extra = {}) => user.agent.put("/api/memory/consent").send({ granted, ...extra });
const memories = async (user, qs = "") => (await user.agent.get(`/api/memory${qs}`)).body.data;
const ask = async (user, content) => {
  const conv = (await user.agent.post("/api/chat/conversations").send({})).body.data;
  await user.agent.post(`/api/chat/conversations/${conv._id}/messages`).send({ content });
  return lastTo("/chat/answer").body;
};

beforeAll(async () => {
  await startInfra();
  app = createApp();
});
afterAll(stopInfra);
beforeEach(async () => {
  await clearDb();
  mlRequests.length = 0;
  mlState.reportCandidates = [];
  mlState.messageCandidates = [];
  a = await registerUser(app, "Alice");
  b = await registerUser(app, "Bob");
});

describe("consent", () => {
  test("is off by default and memories cannot be created without it", async () => {
    expect((await a.agent.get("/api/memory/consent")).body.granted).toBe(false);
    const res = await a.agent.post("/api/memory").send({ type: "allergy", name: "Penicillin" });
    expect(res.status).toBe(403);
  });

  test("without consent a report produces no memories and chat sends none", async () => {
    await uploadReport(a, "r1", "2026-01-10", [lab("Hemoglobin", "13.5")]);
    expect(await memories(a)).toHaveLength(0);
    expect(mlRequests.some((r) => r.path === "/memory/extract-report")).toBe(false);
    expect((await ask(a, "What is my hemoglobin?")).memories).toEqual([]);
  });

  test("granting consent extracts memories from earlier reports", async () => {
    await uploadReport(a, "r1", "2026-01-10", [lab("Hemoglobin", "13.5")]);
    await consent(a);
    await settle(a.agent);
    const list = await memories(a);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ type: "lab_value", name: "Hemoglobin", value: "13.5", status: "confirmed", origin: "report_derived" });
    expect(list[0].source).toMatchObject({ kind: "report", page: 1, evidence: "Hemoglobin 13.5 g/dL (Ref 12.0 - 16.0)" });
    expect(list[0].observedAt).toContain("2026-01-10");
    expect(list[0].referenceRange).toBe("12.0 - 16.0");
  });

  test("withdrawing consent can erase everything and stops use in chat", async () => {
    await consent(a);
    await uploadReport(a, "r1", "2026-01-10", [lab("Hemoglobin", "13.5")]);
    expect(await memories(a)).toHaveLength(1);
    await consent(a, false, { deleteExisting: true });
    expect(await memories(a)).toHaveLength(0);
    const raw = await PatientMemory.find({ ownerUserId: a.user._id }).lean();
    expect(raw.every((m) => m.status === "deleted" && !m.value && !m.name)).toBe(true);
    expect((await ask(a, "What is my hemoglobin?")).memories).toEqual([]);
  });
});

describe("memory lifecycle", () => {
  beforeEach(async () => {
    await consent(a);
  });

  test("new reports are extracted automatically and compared by date", async () => {
    await uploadReport(a, "jan", "2026-01-10", [lab("Hemoglobin", "12.1")]);
    await uploadReport(a, "mar", "2026-03-15", [lab("Hemoglobin", "13.5")]);
    const timeline = (await a.agent.get("/api/memory/labs/hemoglobin/timeline")).body;
    expect(timeline.data.map((p) => p.value)).toEqual(["12.1", "13.5"]);
    expect(timeline.changes[0]).toMatchObject({ previous: "12.1", current: "13.5", difference: 1.4 });
    expect(timeline.note).toMatch(/not a clinical interpretation/);

    const body = await ask(a, "Compare my latest report with my previous results");
    const change = body.memories.find((m) => m.type === "observed_change");
    expect(change.value).toContain("12.1 -> 13.5");
    expect(body.memories.filter((m) => m.type === "lab_value").map((m) => m.observedAt)).toEqual(
      expect.arrayContaining(["2026-01-10", "2026-03-15"])
    );
  });

  test("model-proposed facts stay candidates and are not used until the user confirms", async () => {
    mlState.messageCandidates = [
      { type: "allergy", name: "Penicillin", value: null, evidence: "allergic to penicillin", confidence: 0.5, verified: true },
    ];
    const conv = (await a.agent.post("/api/chat/conversations").send({})).body.data;
    await a.agent.post(`/api/chat/conversations/${conv._id}/messages`).send({ content: "I am allergic to penicillin" });
    await settle(a.agent);
    const [candidate] = await memories(a);
    expect(candidate).toMatchObject({ name: "Penicillin", status: "candidate", origin: "patient_reported" });
    expect(candidate.source.kind).toBe("chat");

    expect((await ask(a, "what am I allergic to?")).memories).toEqual([]);
    const confirm = await a.agent.post(`/api/memory/${candidate.id}/confirm`);
    expect(confirm.body.data).toMatchObject({ status: "confirmed" });
    expect(confirm.body.data.source.kind).toBe("user_confirmed");
    expect((await ask(a, "what am I allergic to?")).memories.map((m) => m.name)).toEqual(["Penicillin"]);
  });

  test("manual entries are patient reported and confirmed", async () => {
    const res = await a.agent.post("/api/memory").send({ type: "condition", name: "Asthma" });
    expect(res.body.data).toMatchObject({ status: "confirmed", origin: "patient_reported" });
    expect(res.body.data.source.kind).toBe("user_confirmed");
  });

  test("a correction supersedes the old record instead of overwriting it", async () => {
    await uploadReport(a, "jan", "2026-01-10", [lab("Hemoglobin", "12.1")]);
    const [original] = await memories(a);
    const res = await a.agent.patch(`/api/memory/${original.id}`).send({ value: "12.4" });
    expect(res.body.data).toMatchObject({ value: "12.4", status: "confirmed", supersedes: original.id });
    const all = await memories(a);
    expect(all.find((m) => m.id === original.id)).toMatchObject({ value: "12.1", status: "superseded" });
    const body = await ask(a, "what is my hemoglobin");
    expect(body.memories.map((m) => m.value)).toEqual(["12.4"]);
  });

  test("deleting wipes the content and its older versions", async () => {
    await uploadReport(a, "jan", "2026-01-10", [lab("Hemoglobin", "12.1")]);
    const [original] = await memories(a);
    const fixed = (await a.agent.patch(`/api/memory/${original.id}`).send({ value: "12.4" })).body.data;
    expect((await a.agent.delete(`/api/memory/${fixed.id}`)).status).toBe(200);
    expect(await memories(a)).toHaveLength(0);
    const raw = await PatientMemory.find({ ownerUserId: a.user._id }).lean();
    expect(raw).toHaveLength(2);
    expect(raw.every((m) => m.status === "deleted" && m.value === undefined && m.name === undefined)).toBe(true);
  });

  test("deleting a report removes the memories derived from it", async () => {
    const id = await uploadReport(a, "jan", "2026-01-10", [lab("Hemoglobin", "12.1")]);
    await a.agent.post("/api/memory").send({ type: "allergy", name: "Dust" });
    await a.agent.delete(`/api/reports/${id}`);
    const left = await memories(a);
    expect(left.map((m) => m.name)).toEqual(["Dust"]);
  });

  test("duplicate extraction does not create duplicate memories", async () => {
    const id = await uploadReport(a, "jan", "2026-01-10", [lab("Hemoglobin", "12.1")]);
    await consent(a);
    await settle(a.agent);
    expect(await memories(a)).toHaveLength(1);
    expect(id).toBeTruthy();
  });
});

describe("isolation", () => {
  test("another user cannot see, confirm, correct, delete or compare someone's memories", async () => {
    await consent(a);
    await uploadReport(a, "jan", "2026-01-10", [lab("Hemoglobin", "12.1")]);
    const [mine] = await memories(a);
    expect(await memories(b)).toHaveLength(0);
    expect((await b.agent.patch(`/api/memory/${mine.id}`).send({ value: "1" })).status).toBe(404);
    expect((await b.agent.post(`/api/memory/${mine.id}/confirm`)).status).toBe(404);
    expect((await b.agent.delete(`/api/memory/${mine.id}`)).status).toBe(404);
    expect((await b.agent.get("/api/memory/labs/hemoglobin/timeline")).body.data).toEqual([]);
    const patientA = (await a.agent.get("/api/patients")).body.data[0]._id;
    expect((await b.agent.get("/api/memory").set("X-Patient-Id", patientA)).status).toBe(404);
    expect((await a.agent.get("/api/memory")).body.data).toHaveLength(1);
    // B's chat never receives A's memories even with the same words
    await consent(b);
    expect((await ask(b, "what is my hemoglobin")).memories).toEqual([]);
  });

  test("memories are scoped to the patient profile", async () => {
    await consent(a);
    await a.agent.post("/api/memory").send({ type: "allergy", name: "Dust" });
    const other = (await a.agent.post("/api/patients").send({ displayName: "Mother", relation: "mother" })).body.data;
    const h = { "X-Patient-Id": other._id };
    expect((await a.agent.get("/api/memory").set(h)).body.data).toHaveLength(0);
    expect((await a.agent.post("/api/memory").set(h).send({ type: "allergy", name: "x" })).status).toBe(403); // consent is per patient
  });
});

describe("retention", () => {
  test("old memories and conversations are removed when a policy is set", async () => {
    await consent(a);
    const old = await a.agent.post("/api/memory").send({ type: "allergy", name: "Old" });
    await a.agent.post("/api/memory").send({ type: "allergy", name: "Fresh" });
    const threeDays = new Date(Date.now() - 3 * 86400000);
    await PatientMemory.collection.updateOne({ _id: new mongoose.Types.ObjectId(old.body.data.id) }, { $set: { createdAt: threeDays } });
    const conv = (await a.agent.post("/api/chat/conversations").send({})).body.data;
    await a.agent.post(`/api/chat/conversations/${conv._id}/messages`).send({ content: "hello" });
    await Conversation.updateOne({ _id: conv._id }, { lastMessageAt: threeDays });

    expect(await applyRetention()).toEqual({ memories: 0, conversations: 0 }); // disabled by default
    env.retention.memoryDays = 1;
    env.retention.conversationDays = 1;
    const out = await applyRetention();
    env.retention.memoryDays = 0;
    env.retention.conversationDays = 0;
    expect(out).toEqual({ memories: 1, conversations: 1 });
    expect((await memories(a)).map((m) => m.name)).toEqual(["Fresh"]);
    expect(await Message.countDocuments({ conversationId: conv._id })).toBe(0);
  });
});

describe("selectRelevantMemories", () => {
  const m = (o) => ({ _id: Math.random().toString(), status: "confirmed", origin: "report_derived", ...o });

  test("ignores candidates, superseded and deleted records", () => {
    const out = selectRelevantMemories("allergies", [
      m({ type: "allergy", name: "A", status: "candidate" }),
      m({ type: "allergy", name: "B", status: "superseded" }),
      m({ type: "allergy", name: "C", status: "deleted" }),
      m({ type: "allergy", name: "D" }),
    ]);
    expect(out.map((x) => x.name)).toEqual(["D"]);
  });

  test("returns only the labs the question mentions, newest first", () => {
    const labs = [
      m({ type: "lab_value", name: "Hemoglobin", value: "12", observedAt: "2025-01-01" }),
      m({ type: "lab_value", name: "Hemoglobin", value: "13", observedAt: "2026-01-01" }),
      m({ type: "lab_value", name: "Glucose", value: "90", observedAt: "2026-01-01" }),
    ];
    const out = selectRelevantMemories("what is my hemoglobin", labs);
    expect(out.map((x) => x.value)).toEqual(["13", "12"]);
  });
});
