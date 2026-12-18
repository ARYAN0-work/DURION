console.log("1. Synchronous execution started");

setTimeout(() => {
  console.log("4. Timer callback executed");
}, 0);

Promise.resolve().then(() => {
  console.log("3. Promise callback executed");
});

process.nextTick(() => {
  console.log("2. Next tick executed");
});

console.log("5. Synchronous execution finished");