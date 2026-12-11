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
export const mlRequests = [];
export const lab = (name, value, unit = "g/dL", page = 1) => ({
  type: "lab_value", name, value, unit, referenceRange: "12.0 - 16.0", page,
  evidence: `${name} ${value} ${unit} (Ref 12.0 - 16.0)`, confidence: 0.9, verified: true,
});
// what the stub ML service returns for memory extraction
export const mlState = { reportCandidates: [], messageCandidates: [] };
// tweak per test: fail the next N ML calls with `status`, or delay every reply
export const mlBehavior = { failTimes: 0, status: 500, delayMs: 0, path: null };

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
      const raw = Buffer.concat(chunks);
      const send = (status, body) => {
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(body));
      };
      if (req.headers["x-internal-token"] !== process.env.ML_INTERNAL_TOKEN) return send(401, {});
      const path = req.url.split("?")[0];
      const json = () => {
        try {
          return JSON.parse(raw.toString() || "{}");
        } catch {
          return {};
        }
      };
      const record = { method: req.method, path, headers: req.headers, body: req.headers["content-type"]?.includes("json") ? json() : raw };
      mlRequests.push(record);

      if (path === "/analyze-image") mlCalls.push({ headers: req.headers });
      if (mlBehavior.delayMs) await new Promise((r) => setTimeout(r, mlBehavior.delayMs));
      if (mlBehavior.failTimes > 0 && (mlBehavior.path ? mlBehavior.path === path : true)) {
        mlBehavior.failTimes -= 1;
        return send(mlBehavior.status, { detail: "simulated failure" });
      }

      if (path === "/analyze-image") {
        return send(200, {
          success: true,
          scan_id: "ml-scan-1",
          data: {
            ai_confidence: 0.9,
            ai_parsed: { medicines: [{ brand_name: "Calpol", generic_name: "Paracetamol", uses: "Fever" }] },
          },
        });
      }
      if (path === "/reports/ingest") return send(200, { reportId: "x", pages: 2, ocrPages: 0, chunks: 5 });
      if (req.method === "DELETE" && path.startsWith("/reports/")) return send(200, { deleted: true });
      if (path === "/chat/answer") {
        const b = json();
        return send(200, {
          answer: `stub answer to: ${b.question}`,
          grounded: !b.question.includes("unknown"),
          citations: [{ tag: "R1", reportId: "x", reportName: "r.pdf", page: 1, chunkIndex: 0, snippet: "..." }],
          provider: "stub",
          model: "stub-1",
        });
      }
      if (path === "/chat/summarize") return send(200, { summary: `summary of ${json().messages.length} messages` });
      if (path === "/memory/extract-report") return send(200, { candidates: mlState.reportCandidates });
      if (path === "/memory/extract-message") return send(200, { candidates: mlState.messageCandidates });
      if (path === "/provider") return send(200, { provider: "stub", is_medgemma: false });
      return send(404, { detail: "unknown stub route" });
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
export function makePdf(text = "Hemoglobin 13.5 g/dL") {
  return Buffer.from(`%PDF-1.4\n% ${text}\n%%EOF\n`);
}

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
