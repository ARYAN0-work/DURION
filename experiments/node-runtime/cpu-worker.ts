import { parentPort } from "node:worker_threads";

if (!parentPort) {
  throw new Error("Worker must run inside a worker thread");
}

console.log("Worker: CPU-intensive task started");

const start = Date.now();

while (Date.now() - start < 5000) {
  // Simulate CPU-intensive work
}

console.log("Worker: CPU-intensive task finished");

parentPort.postMessage("CPU task completed");