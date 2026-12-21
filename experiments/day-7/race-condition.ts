
let balance = 100;

async function withdraw(
  name: string,
  amount: number
): Promise<void> {
  console.log(`${name}: Reading balance`);

  const currentBalance = balance;

  await new Promise(resolve => setTimeout(resolve, 100));

  balance = currentBalance - amount;

  console.log(`${name}: Updated balance to ${balance}`);
}

async function main(): Promise<void> {
  await Promise.all([
    withdraw('Transaction A', 30),
    withdraw('Transaction B', 50),
  ]);

  console.log('Final balance:', balance);
}

main();
