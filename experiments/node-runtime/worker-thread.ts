import { Worker } from "node:worker_threads";

const worker = new Worker(
  new URL("./cpu-worker.ts", import.meta.url),
);

console.log("Durion: Main thread started");

worker.on("online", () => {
  console.log("Durion: Worker is online");

  worker.postMessage({
    type: "task",
    taskId: "task-001",
    duration: 3000,
  });
});

worker.on("message", (message) => {
  console.log("Durion: Received worker response");
  console.log(message);

  console.log("Durion: Requesting worker shutdown");

  worker.postMessage({
    type: "shutdown",
  });
});

worker.on("error", (error) => {
  console.error("Worker error:", error);
});

worker.on("exit", (code) => {
  console.log(`Worker exited with code ${code}`);
});

setTimeout(() => {
  console.log("Durion: Main thread remains responsive");
}, 1000);