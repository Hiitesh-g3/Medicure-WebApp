import { decryptBuffer, encryptBuffer } from "../src/lib/fileStore.js";

test("AES-256-GCM round trip and tamper detection", () => {
  const plain = Buffer.from("hemoglobin 13.5 g/dL");
  const enc = encryptBuffer(plain);
  expect(enc.includes(plain)).toBe(false);
  expect(decryptBuffer(enc).equals(plain)).toBe(true);
  enc[enc.length - 1] ^= 1;
  expect(() => decryptBuffer(enc)).toThrow();
});
