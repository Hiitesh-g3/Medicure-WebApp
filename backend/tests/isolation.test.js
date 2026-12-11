import request from "supertest";
import { createApp } from "../src/app.js";
import { startInfra, stopInfra, clearDb, registerUser, PNG, mlCalls, waitForJob } from "./helpers.js";

let app;
let a;
let b;
let aScan;
let aJob;
let aPill;
let aPatient;
const FAKE_ID = "64b000000000000000000000";

beforeAll(async () => {
  await startInfra();
  app = createApp();
});
afterAll(stopInfra);

beforeEach(async () => {
  await clearDb();
  a = await registerUser(app, "Alice");
  b = await registerUser(app, "Bob");

  const analyze = await a.agent.post("/api/medicure/analyze").attach("image", PNG, "x.png");
  expect(analyze.status).toBe(202);
  aJob = analyze.body.jobId;
  const done = await waitForJob(a.agent, aJob);
  expect(done.status).toBe("COMPLETED");
  aScan = done.result.historyId;

  const pill = await a.agent.post("/api/pill/upload").attach("file", PNG, "pill.png");
  expect(pill.status).toBe(200);
  aPill = pill.body.imageId;

  const patients = await a.agent.get("/api/patients");
  aPatient = patients.body.data[0]._id;
});

describe("authentication", () => {
  test("protected routes reject anonymous requests", async () => {
    for (const [method, url] of [
      ["get", "/api/auth/me"],
      ["get", "/api/prediction/history"],
      ["post", "/api/medicure/analyze"],
      ["get", "/api/patients"],
      ["post", "/api/pill/manual"],
    ]) {
      const res = await request(app)[method](url);
      expect(res.status).toBe(401);
    }
  });

  test("login, refresh and logout invalidate sessions", async () => {
    const agent = request.agent(app);
    const login = await agent
      .post("/api/auth/login")
      .send({ email: "alice@example.com", password: "secret123" });
    expect(login.status).toBe(200);
    expect(login.body.user.passwordHash).toBeUndefined();
    expect((await agent.get("/api/auth/me")).status).toBe(200);
    expect((await agent.post("/api/auth/refresh")).status).toBe(200);
    await agent.post("/api/auth/logout");
    expect((await agent.get("/api/auth/me")).status).toBe(401);
  });

  test("a revoked access token stops working server-side", async () => {
    const stolen = a.agent.jar.getCookie("token", { path: "/", domain: "127.0.0.1", secure: false, script: false });
    await a.agent.post("/api/auth/logout");
    const res = await request(app).get("/api/auth/me").set("Cookie", `token=${stolen.value}`);
    expect(res.status).toBe(401);
  });

  test("wrong password is rejected and email duplicates are blocked", async () => {
    const bad = await request(app)
      .post("/api/auth/login")
      .send({ email: "alice@example.com", password: "nope-nope" });
    expect(bad.status).toBe(400);
    const dup = await request(app).post("/api/auth/register").send({
      fullName: "Alice 2",
      email: "ALICE@example.com",
      password: "secret123",
      confirmPassword: "secret123",
    });
    expect(dup.status).toBe(400);
  });

  test("each new user gets a default Self profile", async () => {
    const res = await b.agent.get("/api/patients");
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0]).toMatchObject({ displayName: "Self", isDefault: true });
  });
});

describe("cross-user access returns 404", () => {
  test("scan history record", async () => {
    expect((await a.agent.get(`/api/prediction/history/${aScan}`)).status).toBe(200);
    expect((await b.agent.get(`/api/prediction/history/${aScan}`)).status).toBe(404);
    expect((await b.agent.delete(`/api/prediction/history/${aScan}`)).status).toBe(404);
    expect((await a.agent.get(`/api/prediction/history/${aScan}`)).status).toBe(200);
  });

  test("history list only contains own records", async () => {
    const own = await a.agent.get("/api/prediction/history");
    const other = await b.agent.get("/api/prediction/history");
    expect(own.body.data).toHaveLength(1);
    expect(other.body.data).toHaveLength(0);
  });

  test("pill image: status, file, confirm, delete", async () => {
    expect((await a.agent.get(`/api/pill/status/${aPill}`)).status).toBe(200);
    expect((await a.agent.get(`/api/pill/${aPill}/file`)).status).toBe(200);

    expect((await b.agent.get(`/api/pill/status/${aPill}`)).status).toBe(404);
    expect((await b.agent.get(`/api/pill/${aPill}/file`)).status).toBe(404);
    expect(
      (await b.agent.post("/api/pill/confirm").send({ imageId: aPill, label: "X" })).status
    ).toBe(404);
    expect((await b.agent.delete(`/api/pill/delete/${aPill}`)).status).toBe(404);
    // still intact for the owner
    expect((await a.agent.get(`/api/pill/status/${aPill}`)).status).toBe(200);
  });

  test("jobs", async () => {
    expect((await a.agent.get(`/api/jobs/${aJob}`)).status).toBe(200);
    expect((await b.agent.get(`/api/jobs/${aJob}`)).status).toBe(404);
    expect((await b.agent.get("/api/jobs")).body.data).toHaveLength(0);
    expect((await b.agent.get("/api/admin/queues")).status).toBe(403);
  });

  test("patient profiles", async () => {
    expect((await b.agent.get(`/api/patients/${aPatient}`)).status).toBe(404);
    expect((await b.agent.patch(`/api/patients/${aPatient}`).send({ displayName: "x" })).status).toBe(404);
    expect((await b.agent.delete(`/api/patients/${aPatient}`)).status).toBe(404);
  });

  test("a foreign X-Patient-Id header cannot be used to act on another profile", async () => {
    const res = await b.agent
      .get("/api/prediction/history")
      .set("X-Patient-Id", aPatient);
    expect(res.status).toBe(404);
    const up = await b.agent
      .post("/api/pill/upload")
      .set("X-Patient-Id", aPatient)
      .attach("file", PNG, "p.png");
    expect(up.status).toBe(404);
  });

  test("missing and malformed ids look the same as foreign ids", async () => {
    for (const id of [FAKE_ID, "not-an-id", "{$ne:1}"]) {
      expect((await a.agent.get(`/api/prediction/history/${id}`)).status).toBe(404);
    }
  });

  test("non-admins cannot export the dataset", async () => {
    expect((await a.agent.get("/api/pill/export")).status).toBe(403);
  });
});

describe("internal ML boundary", () => {
  test("analyze sends the internal token and the authenticated owner, not browser input", async () => {
    mlCalls.length = 0;
    const res = await a.agent
      .post("/api/medicure/analyze")
      .set("X-User-Id", "spoofed")
      .attach("image", Buffer.concat([PNG, Buffer.from("different")]), "x.png");
    await waitForJob(a.agent, res.body.jobId);
    const headers = mlCalls.at(-1).headers;
    expect(headers["x-internal-token"]).toBe("test-internal-token");
    expect(headers["x-user-id"]).toBe(a.user._id);
    expect(headers["x-user-id"]).not.toBe("spoofed");
  });
});

describe("uploads", () => {
  test("rejects files whose bytes are not an image", async () => {
    const res = await a.agent
      .post("/api/pill/upload")
      .attach("file", Buffer.from("MZ not an image at all.."), "evil.png");
    expect(res.status).toBe(400);
  });

  test("manual search treats input as text, not a regex", async () => {
    const res = await a.agent.post("/api/pill/manual").send({ name: ".*(" });
    expect(res.status).toBe(404);
  });
});
