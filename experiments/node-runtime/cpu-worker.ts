import { parentPort } from "node:worker_threads";

if (!parentPort) {
  throw new Error("Worker must run inside a worker thread");
}

const port = parentPort;

console.log("Worker: Initialized");

port.on("message", (message: { taskId?: string; duration?: number; type: string }) => {
  if (message.type === "shutdown") {
    console.log("Worker: Received shutdown signal");

    port.close();

    return;
  }

  if (message.type === "task") {
    console.log(`Worker: Received task ${message.taskId}`);

    const start = Date.now();

    while (Date.now() - start < message.duration!) {
      // Simulate CPU-intensive work
    }

    port.postMessage({
      taskId: message.taskId,
      status: "completed",
      result: "Task executed successfully",
    });

    console.log(`Worker: Completed task ${message.taskId}`);
  }
});