function workflowA() {
  console.log("Workflow A: Started CPU-intensive work");

  const start = Date.now();

  while (Date.now() - start < 5000) {
    // Simulate CPU-intensive synchronous work
  }

  console.log("Workflow A: Finished");
}

function workflowB() {
  console.log("Workflow B: Executed");
}

console.log("Durion: Starting workflows");

setTimeout(() => {
  workflowB();
}, 1000);

workflowA();

console.log("Durion: Execution completed");