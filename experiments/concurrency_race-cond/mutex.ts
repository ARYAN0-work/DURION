
class Mutex {
  private tail: Promise<void> = Promise.resolve();

  async acquire(): Promise<() => void> {
    let release!: () => void;

    const next = new Promise<void>(resolve => {
      release = resolve;
    });

    const previous = this.tail;
    this.tail = previous.then(() => next);

    await previous;

    return release;
  }
}

let balance = 100;

const mutex = new Mutex();

async function withdraw(
  name: string,
  amount: number
): Promise<void> {
  const release = await mutex.acquire();

  try {
    console.log(`${name}: Reading balance`);

    const currentBalance = balance;

    await new Promise(resolve => setTimeout(resolve, 100));

    balance = currentBalance - amount;

    console.log(`${name}: Updated balance to ${balance}`);
  } finally {
    release();
  }
}

async function main(): Promise<void> {
  await Promise.all([
    withdraw('Transaction A', 30),
    withdraw('Transaction B', 50),
  ]);

  console.log('Final balance:', balance);
}

main();
