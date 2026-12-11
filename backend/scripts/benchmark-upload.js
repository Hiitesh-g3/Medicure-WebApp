/**
 * Measures the medicine upload endpoint: sequential median latency and a burst of concurrent uploads.
 *
 *   node scripts/benchmark-upload.js <image.jpg|png> [--url http://localhost:3001] [--runs 5] [--concurrent 5]
 *
 * Use a synthetic or public sample image only. A throwaway user is registered for the run.
 */
import fs from "fs";
import path from "path";

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith("--") && !/^https?:/.test(a));
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
if (!file) {
  console.error("usage: node scripts/benchmark-upload.js <image> [--url ...] [--runs N] [--concurrent N]");
  process.exit(1);
}
const base = opt("url", "http://localhost:3001");
const runs = Number(opt("runs", 5));
const concurrent = Number(opt("concurrent", 5));
const bytes = fs.readFileSync(file);
const mime = file.toLowerCase().endsWith(".png") ? "image/png" : "image/jpeg";

const email = `bench-${Date.now()}@example.com`;
const reg = await fetch(`${base}/api/auth/register`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ fullName: "Bench", email, password: "bench-pass-1", confirmPassword: "bench-pass-1" }),
});
if (!reg.ok) throw new Error(`register failed: ${reg.status}`);
const cookie = reg.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");

async function upload() {
  const form = new FormData();
  form.append("image", new Blob([bytes], { type: mime }), path.basename(file));
  const t0 = performance.now();
  try {
    const res = await fetch(`${base}/api/medicure/analyze`, { method: "POST", headers: { Cookie: cookie }, body: form });
    await res.arrayBuffer();
    return { ms: performance.now() - t0, status: res.status };
  } catch (err) {
    return { ms: performance.now() - t0, status: `error:${err.cause?.code || err.message}` };
  }
}

const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

const seq = [];
for (let i = 0; i < runs; i++) seq.push(await upload());
const burst = await Promise.all(Array.from({ length: concurrent }, upload));

const summary = (rs) => ({
  medianMs: Math.round(median(rs.map((r) => r.ms))),
  maxMs: Math.round(Math.max(...rs.map((r) => r.ms))),
  statuses: rs.reduce((acc, r) => ({ ...acc, [r.status]: (acc[r.status] || 0) + 1 }), {}),
});
console.log(JSON.stringify({ endpoint: "/api/medicure/analyze", sequential: summary(seq), concurrent: { n: concurrent, ...summary(burst) } }, null, 2));
