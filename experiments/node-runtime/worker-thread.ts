import { Worker } from "node:worker_threads";

console.log("Durion: Starting execution");

const worker = new Worker(
  new URL("./cpu-worker.ts", import.meta.url),
);

worker.on("message", (message: string) => {
  console.log("Main Thread:", message);
});

worker.on("error", (error) => {
  console.error("Worker error:", error);
});

worker.on("exit", (code) => {
  console.log("Worker exited with code:", code);
});

setTimeout(() => {
  console.log("Main Thread: Timer executed");
}, 1000);

console.log("Durion: Main thread continues execution");