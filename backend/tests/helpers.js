import http from "http";
import net from "net";
import { spawn } from "child_process";
import mongoose from "mongoose";
import request from "supertest";
import { MongoMemoryServer } from "mongodb-memory-server";

let mongod;
let mlServer;
let redisProc;
let workers = [];
export const mlCalls = [];
// tweak per test: fail the next N ML calls with `status`, or delay every reply
export const mlBehavior = { failTimes: 0, status: 500, delayMs: 0 };

const freePort = () =>
  new Promise((resolve) => {
    const srv = net.createServer().listen(0, () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });

async function startRedis() {
  if (process.env.REDIS_URL) return;
  const port = await freePort();
  redisProc = spawn("redis-server", ["--port", String(port), "--save", "", "--appendonly", "no"], {
    stdio: "ignore",
  });
  redisProc.on("error", () => {});
  process.env.REDIS_URL = `redis://127.0.0.1:${port}`;
  await new Promise((r) => setTimeout(r, 400));
}

export async function startInfra({ withWorkers = true } = {}) {
  await startRedis();
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());

  // stand-in for the internal ML service
  mlServer = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", async () => {
      mlCalls.push({ headers: req.headers });
      if (req.headers["x-internal-token"] !== process.env.ML_INTERNAL_TOKEN) {
        res.writeHead(401).end("{}");
        return;
      }
      if (mlBehavior.delayMs) await new Promise((r) => setTimeout(r, mlBehavior.delayMs));
      if (mlBehavior.failTimes > 0) {
        mlBehavior.failTimes -= 1;
        res.writeHead(mlBehavior.status, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ detail: "simulated failure" }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          success: true,
          scan_id: "ml-scan-1",
          data: {
            ai_confidence: 0.9,
            ai_parsed: {
              medicines: [{ brand_name: "Calpol", generic_name: "Paracetamol", uses: "Fever" }],
            },
          },
        })
      );
    });
  });
  await new Promise((r) => mlServer.listen(0, r));
  process.env.ML_SERVICE_URL = `http://127.0.0.1:${mlServer.address().port}`;

  if (withWorkers) {
    const { createWorkers } = await import("../src/workers/index.js");
    workers = createWorkers();
  }
}

export async function stopInfra() {
  await Promise.all(workers.map((w) => w.close()));
  const { closeQueues } = await import("../src/lib/queue.js");
  await closeQueues();
  redisProc?.kill();
  await mongoose.disconnect();
  await mongod?.stop();
  await new Promise((r) => mlServer?.close(r));
}

export async function clearDb() {
  await flushQueues();
  await Promise.all(Object.values(mongoose.connection.collections).map((c) => c.deleteMany({})));
}

// Minimal valid files for the magic-byte checks
export const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(32, 1),
]);

/** Registers a user and returns a supertest agent holding that user's cookies. */
export async function registerUser(app, name) {
  const agent = request.agent(app);
  const res = await agent.post("/api/auth/register").send({
    fullName: name,
    email: `${name.toLowerCase()}@example.com`,
    password: "secret123",
    confirmPassword: "secret123",
  });
  if (res.status !== 201) throw new Error(`register failed: ${res.status} ${JSON.stringify(res.body)}`);
  return { agent, user: res.body.user };
}

/** Polls GET /api/jobs/:id until the job reaches a terminal state. */
export async function waitForJob(agent, jobId, { timeoutMs = 15000 } = {}) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const res = await agent.get(`/api/jobs/${jobId}`);
    const job = res.body.data;
    if (job && ["COMPLETED", "FAILED"].includes(job.status)) return job;
    if (Date.now() > end) throw new Error(`job ${jobId} did not finish: ${JSON.stringify(job)}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

export async function flushQueues() {
  const { getConnection } = await import("../src/lib/queue.js");
  await getConnection().flushall();
}
