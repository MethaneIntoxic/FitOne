import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const workerUrl = new URL("sw.js", root);
const worker = await readFile(workerUrl, "utf8");
const assets = [...worker.match(/const ASSETS = \[([^\]]+)\]/)[1].matchAll(/'([^']+)'/g)].map(match => match[1]);
const digests = {};
for (const asset of assets) {
  const path = asset === "./" ? "index.html" : asset.split("?")[0];
  digests[asset] = createHash("sha256").update(await readFile(new URL(path, root))).digest("hex");
}
const updated = worker.replace(/const SHELL_DIGESTS = \{[^}]*\};/, "const SHELL_DIGESTS = " + JSON.stringify(digests, null, 2) + ";");
if (process.argv.includes("--check")) {
  if (worker !== updated) throw new Error("FitOne shell digests are stale");
} else {
  await writeFile(workerUrl, updated);
}
