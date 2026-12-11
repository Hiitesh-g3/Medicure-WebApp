export function notFoundHandler(_req, res) {
  res.status(404).json({ message: "Not found" });
}

// eslint-disable-next-line no-unused-vars
export function errorHandler(err, _req, res, _next) {
  if (err.status === 404) return res.status(404).json({ message: "Not found" });
  if (err.code === "LIMIT_FILE_SIZE") return res.status(413).json({ message: "File too large" });
  if (err.name === "MulterError") return res.status(400).json({ message: err.message });
  console.error("Unhandled error:", err.message);
  res.status(500).json({ message: "Internal server error" });
}
