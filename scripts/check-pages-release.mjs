import assert from "node:assert/strict";
import { createHash } from "node:crypto";

const entry = new URL(process.argv[2] || "http://127.0.0.1:4173/FitOne/");
assert.equal(entry.pathname, "/FitOne/");
const get = async (path, expected) => {
  const response = await fetch(new URL(path, entry));
  assert(response.ok, path + " returned " + response.status);
  if (expected) assert(expected.test(response.headers.get("content-type") || ""), path + " has unexpected MIME");
  return response;
};

const html = await (await get("./", /text\/html/)).text();
const worker = await (await get("sw.js", /javascript/)).text();
const generation = worker.match(/CACHE_NAME = 'fitone-v(\d+)'/)?.[1];
assert(generation);
if (Number(generation) >= 39) {
  assert(html.includes('data-fitone-release="' + generation + '"'));
  await get("styles/training-log.css", /text\/css/);
  await get("styles/training-log-recovery.css", /text\/css/);
}
const assets = [...worker.match(/const ASSETS = \[([^\]]+)\]/)[1].matchAll(/'([^']+)'/g)].map(match => match[1]);
const digests = Number(generation) >= 44
  ? JSON.parse(worker.match(/const SHELL_DIGESTS = (\{[^}]+\});/)[1])
  : null;
if (digests) assert.deepEqual(Object.keys(digests), assets);
const mime = { js: /javascript/, css: /text\/css/, svg: /image\/svg/, png: /image\/png/, webmanifest: /manifest|json/, woff: /font|woff/ };
for (const asset of assets) {
  const extension = new URL(asset, entry).pathname.split(".").at(-1);
  const bytes = await (await get(asset, mime[extension])).arrayBuffer();
  if (digests) {
    assert.equal(createHash("sha256").update(Buffer.from(bytes)).digest("hex"), digests[asset],
      asset + " does not match the controlling worker");
  }
}
for (const match of html.matchAll(/<(?:script|link)\b[^>]*(?:src|href)="([^"]+)"/g)) {
  const asset = match[1];
  if (/^https?:|^\//.test(asset)) continue;
  if (Number(generation) >= 39) {
    assert(assets.includes("./" + asset), asset + " is missing from the shell cache");
  } else {
    await (await get(asset)).arrayBuffer();
  }
}
const manifest = await (await get("pwa/manifest.webmanifest", /manifest|json/)).json();
assert.equal(manifest.start_url, entry.pathname);
assert.equal(manifest.scope, entry.pathname);
for (const icon of manifest.icons) await get(icon.src, /image\/png/);
console.log("FitOne v" + generation + " Pages entry and " + assets.length + " cache URLs verified");
