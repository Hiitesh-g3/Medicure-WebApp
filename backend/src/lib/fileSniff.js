// Detects the real type from magic bytes instead of trusting extension or mimetype.
const starts = (buf, bytes, offset = 0) =>
  bytes.every((b, i) => buf[offset + i] === b);

export function sniffImage(buf) {
  if (!buf || buf.length < 12) return null;
  if (starts(buf, [0xff, 0xd8, 0xff])) return { mime: "image/jpeg", ext: ".jpg" };
  if (starts(buf, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    return { mime: "image/png", ext: ".png" };
  if (starts(buf, [0x52, 0x49, 0x46, 0x46]) && starts(buf, [0x57, 0x45, 0x42, 0x50], 8))
    return { mime: "image/webp", ext: ".webp" };
  return null;
}
