import { mkdir, writeFile, readFile } from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";

// Operator-side bounded capture for this validation. This is not an application retrieval receipt.
const root = path.resolve(process.argv[2] ?? "");
const allowed = path.resolve("output/research-validation") + path.sep;
if (!root.startsWith(allowed)) throw new Error("Capture must remain in the validation output directory.");
const id = process.argv[3];
if (!/^\d{4}\.\d{4,5}v\d+$/.test(id ?? "")) throw new Error("An exact arXiv version is required.");
await mkdir(root, { recursive: true });
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const receipt = { schemaVersion: "operator-source-capture-v1", arxivId: id, startedAt: new Date().toISOString(), applicationRetrieval: false, requests: [] };
for (const [kind, url] of [["source", `https://arxiv.org/src/${id}`], ["pdf", `https://arxiv.org/pdf/${id}`]]) {
  const name = `${id}.${kind === "source" ? "source-archive" : "pdf"}`;
  const filename = path.join(root, name);
  try { const previous = await readFile(filename); throw new Error(`Refusing to repeat an existing capture ${name} (${previous.length} bytes).`); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  const record = { url, startedAt: new Date().toISOString(), filename: name };
  receipt.requests.push(record);
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(45_000), redirect: "follow" });
    record.status = response.status; record.finalUrl = response.url; record.contentType = response.headers.get("content-type");
    const reader = response.body.getReader(); const chunks = []; let size = 0;
    while (true) { const next = await reader.read(); if (next.done) break; size += next.value.byteLength; if (size > 4 * 1024 * 1024) { await reader.cancel(); throw new Error("Capture exceeded 4 MiB, no truncated source admitted."); } chunks.push(next.value); }
    const bytes = Buffer.concat(chunks); record.bytes = bytes.length; record.sha256 = sha(bytes);
    await writeFile(filename, bytes, { flag: "wx" });
    record.saved = true;
    if (!response.ok) record.error = `HTTP ${response.status}; saved response is not admitted as paper.`;
  } catch (error) { record.error = error.message; }
  record.finishedAt = new Date().toISOString();
}
receipt.finishedAt = new Date().toISOString();
await writeFile(path.join(root, `${id}.capture.json`), JSON.stringify(receipt, null, 2) + "\n", { flag: "wx" });
console.log(JSON.stringify(receipt, null, 2));
