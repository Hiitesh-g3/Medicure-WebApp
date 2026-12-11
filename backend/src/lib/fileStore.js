import crypto from "crypto";
import fs from "fs/promises";
import path from "path";
import { env } from "../config/env.js";

// Files live outside of any static route and get random names.
// Optional AES-256-GCM encryption at rest: [12 byte iv][16 byte tag][ciphertext]

const root = () => path.resolve(env.uploadDir);

const getKey = () => {
  const raw = env.fileEncryptionKey;
  if (!raw) throw new Error("FILE_ENCRYPTION_KEY is not configured");
  const key = /^[a-f\d]{64}$/i.test(raw) ? Buffer.from(raw, "hex") : Buffer.from(raw, "base64");
  if (key.length !== 32) throw new Error("FILE_ENCRYPTION_KEY must decode to 32 bytes");
  return key;
};

export const encryptBuffer = (buf) => {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", getKey(), iv);
  const enc = Buffer.concat([cipher.update(buf), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), enc]);
};

export const decryptBuffer = (buf) => {
  const decipher = crypto.createDecipheriv("aes-256-gcm", getKey(), buf.subarray(0, 12));
  decipher.setAuthTag(buf.subarray(12, 28));
  return Buffer.concat([decipher.update(buf.subarray(28)), decipher.final()]);
};

const resolveKey = (key) => {
  const full = path.resolve(root(), key);
  if (!full.startsWith(root() + path.sep)) throw new Error("Invalid storage key");
  return full;
};

export async function saveFile(buffer, { folder = "files", ext = "", encrypt = false } = {}) {
  const key = path.posix.join(folder, `${crypto.randomUUID()}${ext}`);
  const full = resolveKey(key);
  await fs.mkdir(path.dirname(full), { recursive: true });
  await fs.writeFile(full, encrypt ? encryptBuffer(buffer) : buffer);
  return key;
}

export async function readFile(key, { encrypted = false } = {}) {
  const data = await fs.readFile(resolveKey(key));
  return encrypted ? decryptBuffer(data) : data;
}

export async function removeFile(key) {
  if (!key) return;
  await fs.rm(resolveKey(key), { force: true });
}
