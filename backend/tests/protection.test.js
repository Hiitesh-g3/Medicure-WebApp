import request from "supertest";
import { createApp } from "../src/app.js";
import { startInfra, stopInfra, clearDb, registerUser, makePdf, PNG } from "./helpers.js";

const limits = (o = {}) => ({
  auth: { max: 3, windowSec: 60 },
  medicineUpload: { max: 2, windowSec: 60 },
  reportUpload: { max: 2, windowSec: 60 },
  chat: { max: 2, windowSec: 60 },
  general: { max: 1000, windowSec: 60 },
  ...o,
});

let app;
beforeAll(async () => {
  await startInfra({ withWorkers: false });
});
afterAll(stopInfra);
beforeEach(async () => {
  await clearDb();
  app = createApp({ rateLimits: limits() });
});

const login = (agent, email = "x@example.com") => agent.post("/api/auth/login").send({ email, password: "wrong-pass" });

describe("rate limiting", () => {
  test("login attempts are limited per IP and answer 429 with retry information", async () => {
    for (let i = 0; i < 3; i++) expect((await login(request(app))).status).toBe(400);
    const res = await login(request(app));
    expect(res.status).toBe(429);
    expect(res.headers["retry-after"]).toBeDefined();
    expect(res.headers["ratelimit"] || res.headers["ratelimit-policy"]).toBeDefined();
    expect(res.body.retryAfterSeconds).toBeGreaterThan(0);
  });

  test("uploads are limited per user, and another user is not affected", async () => {
    const app2 = createApp({ rateLimits: limits({ auth: { max: 100, windowSec: 60 } }) });
    const alice = await registerUser(app2, "Aaron");
    const bob = await registerUser(app2, "Beth");
    const send = (u, n) => u.agent.post("/api/medicure/analyze").attach("image", Buffer.concat([PNG, Buffer.from(String(n))]), "x.png");
    expect((await send(alice, 1)).status).toBe(202);
    expect((await send(alice, 2)).status).toBe(202);
    const blocked = await send(alice, 3);
    expect(blocked.status).toBe(429);
    expect(blocked.headers["retry-after"]).toBeDefined();
    expect((await send(bob, 1)).status).toBe(202);
  });

  test("report uploads and chat have their own separate limits", async () => {
    const app2 = createApp({ rateLimits: limits({ auth: { max: 100, windowSec: 60 } }) });
    const u = await registerUser(app2, "Chatty");
    const rep = (n) => u.agent.post("/api/reports").attach("file", makePdf(`r${n}`), `r${n}.pdf`);
    expect((await rep(1)).status).toBe(202);
    expect((await rep(2)).status).toBe(202);
    expect((await rep(3)).status).toBe(429);

    // medicine upload quota is untouched by report uploads
    expect((await u.agent.post("/api/medicure/analyze").attach("image", PNG, "x.png")).status).toBe(202);

    const conv = (await u.agent.post("/api/chat/conversations").send({})).body.data;
    const msg = () => u.agent.post(`/api/chat/conversations/${conv._id}/messages`).send({ content: "hi" });
    // the ML service is not running here: 502 still counts as an attempt, the third is throttled
    expect([502, 200]).toContain((await msg()).status);
    expect([502, 200]).toContain((await msg()).status);
    expect((await msg()).status).toBe(429);
    // reading is not part of the chat quota
    expect((await u.agent.get(`/api/chat/conversations/${conv._id}`)).status).toBe(200);
  });

  test("normal use below the limit is never blocked", async () => {
    const app2 = createApp({ rateLimits: limits({ auth: { max: 100, windowSec: 60 } }) });
    const u = await registerUser(app2, "Calm");
    for (let i = 0; i < 20; i++) expect((await u.agent.get("/api/auth/me")).status).toBe(200);
  });

  test("the general limit applies per user to the whole API", async () => {
    const app2 = createApp({ rateLimits: limits({ auth: { max: 100, windowSec: 60 }, general: { max: 5, windowSec: 60 } }) });
    const u = await registerUser(app2, "Busy");
    const codes = [];
    for (let i = 0; i < 7; i++) codes.push((await u.agent.get("/api/patients")).status);
    expect(codes.slice(0, 5)).toEqual([200, 200, 200, 200, 200]);
    expect(codes.slice(5)).toEqual([429, 429]);
  });
});

describe("request protection", () => {
  let u;
  beforeEach(async () => {
    app = createApp({ rateLimits: limits({ auth: { max: 1000, windowSec: 60 } }) });
    u = await registerUser(app, "Guarded");
  });

  test("sets security headers and hides the framework", async () => {
    const res = await request(app).get("/health");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["x-powered-by"]).toBeUndefined();
    expect(res.headers["strict-transport-security"]).toBeDefined();
  });

  test("images over 5 MB are rejected before any processing", async () => {
    const big = Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024 + 10)]);
    const res = await u.agent.post("/api/medicure/analyze").attach("image", big, "big.png");
    expect(res.status).toBe(413);
  });

  test("reports over 20 MB are rejected", async () => {
    const big = Buffer.concat([makePdf(), Buffer.alloc(20 * 1024 * 1024 + 10)]);
    const res = await u.agent.post("/api/reports").attach("file", big, "big.pdf");
    expect(res.status).toBe(413);
  });

  test("wrong file contents are rejected whatever the name or mimetype says", async () => {
    const fake = Buffer.from("<?php echo 1; ?> not an image at all");
    const res = await u.agent.post("/api/medicure/analyze").attach("image", fake, { filename: "x.png", contentType: "image/png" });
    expect(res.status).toBe(400);
    const rep = await u.agent.post("/api/reports").attach("file", fake, { filename: "x.pdf", contentType: "application/pdf" });
    expect(rep.status).toBe(400);
  });

  test("request bodies are validated", async () => {
    expect((await request(app).post("/api/auth/register").send({ email: "nope" })).status).toBe(400);
    expect((await request(app).post("/api/auth/register").send({ fullName: "A", email: "a@b.co", password: "123", confirmPassword: "123" })).status).toBe(400);
    expect((await u.agent.post("/api/patients").send({})).status).toBe(400);
    expect((await u.agent.post("/api/memory/consent").send({})).status).toBe(404);
    expect((await u.agent.put("/api/memory/consent").send({ granted: "yes" })).status).toBe(400);
  });
});
