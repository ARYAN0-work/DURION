
import { performance } from 'node:perf_hooks';

function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function task(name: string, duration: number): Promise<void> {
  console.log(`${name} started`);

  await delay(duration);

  console.log(`${name} completed`);
}

async function main(): Promise<void> {
  const start = performance.now();

  await task('Task A', 2000);
  await task('Task B', 3000);
  await task('Task C', 1000);

  console.log(`Total: ${((performance.now() - start) / 1000).toFixed(2)}s`);
}

main();
