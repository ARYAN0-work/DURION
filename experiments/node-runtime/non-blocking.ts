function workflowA() {
  console.log("Workflow A: Started");

  setTimeout(() => {
    console.log("Workflow A: Finished");
  }, 3000);
}

function workflowB() {
  console.log("Workflow B: Started");

  setTimeout(() => {
    console.log("Workflow B: Finished");
  }, 1000);
}

function workflowC() {
  console.log("Workflow C: Executed");
}

console.log("Durion: Starting workflows");

workflowA();
workflowB();
workflowC();

console.log("Durion: All workflows initiated");