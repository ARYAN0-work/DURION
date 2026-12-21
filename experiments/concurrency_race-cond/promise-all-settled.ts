
async function task(name: string, shouldFail = false): Promise<string> {
  console.log(`${name} started`);

  await new Promise(resolve => setTimeout(resolve, 1000));

  if (shouldFail) {
    throw new Error(`${name} failed`);
  }

  return `${name} completed`;
}

async function main(): Promise<void> {
  const results = await Promise.allSettled([
    task('Task A'),
    task('Task B', true),
    task('Task C'),
  ]);

  for (const result of results) {
    if (result.status === 'fulfilled') {
      console.log('SUCCESS:', result.value);
    } else {
      console.log('FAILURE:', result.reason.message);
    }
  }
}

main();
