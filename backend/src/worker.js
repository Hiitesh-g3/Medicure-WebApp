import { startWorkers } from "./workers/index.js";

startWorkers().catch((err) => {
  console.error("Worker failed to start:", err.message);
  process.exit(1);
});
