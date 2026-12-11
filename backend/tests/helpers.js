import http from "http";
import mongoose from "mongoose";
import request from "supertest";
import { MongoMemoryServer } from "mongodb-memory-server";

let mongod;
let mlServer;
export const mlCalls = [];

export async function startInfra() {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());

  // stand-in for the internal ML service
  mlServer = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      mlCalls.push({ headers: req.headers });
      if (req.headers["x-internal-token"] !== process.env.ML_INTERNAL_TOKEN) {
        res.writeHead(401).end("{}");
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
}

export async function stopInfra() {
  await mongoose.disconnect();
  await mongod?.stop();
  await new Promise((r) => mlServer?.close(r));
}

export async function clearDb() {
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
