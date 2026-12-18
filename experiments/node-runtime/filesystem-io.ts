import { readFile } from "node:fs/promises";

async function readProjectFiles() {
  console.log("Durion: Starting filesystem operations");

  const packagePromise = readFile(
    new URL("../../package.json", import.meta.url),
    "utf8",
  );

  const configPromise = readFile(
    new URL("../../tsconfig.json", import.meta.url),
    "utf8",
  );

  console.log("Durion: File reads initiated");

  const [packageData, configData] = await Promise.all([
    packagePromise,
    configPromise,
  ]);

  console.log("Durion: Both files read successfully");

  console.log("Package file size:", packageData.length);
  console.log("Config file size:", configData.length);
}

console.log("Main thread: Started");

const timer = setTimeout(() => {
  console.log("Main thread: Timer executed");
}, 0);

await readProjectFiles();

clearTimeout(timer);

console.log("Main thread: Finished");