// Stop-point check of the frozen data roots (implementation plan 1.4) and snapshot of the v5
// reference sources (plan 1.6). Read-only: it never writes inside a data root or the v5 directory.
//
//   node tools/lightweight/verify-frozen-data.mjs [--out <report.json>] [--v5 <v5 repository>] [--skip-data]
//
// Data roots: each root's (path, size, sha256) listing is recomputed and compared with the M0
// manifest named in docs/lightweight/freeze-register.json, after checking that manifest's own sha256
// against the register. v5: sha256, size and mtime of every source the plan lists for reuse; run it
// before a milestone takes anything from v5 and again after, and compare the two reports.
// Exits 1 when a data root differs from its manifest or a manifest does not match the register.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPOSITORY = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const V5_SOURCES = [
  "src/v5Workspace.ts", "server/tests/helpers/v5FakeProvider.ts", "tools/tests/v5/fixtures/scenarios.json", "tools/tests/v5/browser-workspace.ts",
  "server/tests/v5Store.test.ts", "server/tests/v5Engine.test.ts", "docs/v5-file-handoff-contract.md",
];

function option(name) {
  const index = process.argv.indexOf(name);
  return index > 0 ? process.argv[index + 1] : undefined;
}

const sha256File = file => new Promise((resolve, reject) => {
  const hash = createHash("sha256");
  fs.createReadStream(file).on("data", chunk => hash.update(chunk)).on("end", () => resolve(hash.digest("hex"))).on("error", reject);
});

function walk(root, relative = "") {
  const found = [];
  for (const entry of fs.readdirSync(path.join(root, relative), { withFileTypes: true })) {
    const child = relative ? `${relative}/${entry.name}` : entry.name;
    if (entry.isDirectory()) found.push(...walk(root, child));
    else found.push(child);
  }
  return found;
}

async function checkDataRoot({ root, manifest, manifestSha256 }) {
  const started = Date.now();
  const manifestPath = path.join(REPOSITORY, manifest);
  const result = { root, manifest, manifestMatchesRegister: false, files: 0, expected: 0, extra: [], missing: [], changed: [], seconds: 0 };
  if (!fs.existsSync(manifestPath)) { result.error = "manifest not found"; return result; }
  result.manifestMatchesRegister = await sha256File(manifestPath) === manifestSha256;
  const rows = fs.readFileSync(manifestPath, "utf8").split(/\r?\n/).filter(Boolean).map(line => line.split("\t"));
  const expected = new Map(rows.map(([file, size, digest]) => [file, { size: Number(size), digest }]));
  const base = path.join(REPOSITORY, root);
  const actual = fs.existsSync(base) ? walk(base) : [];
  result.files = actual.length;
  result.expected = expected.size;
  result.extra = actual.filter(file => !expected.has(file));
  for (const [file, { size, digest }] of expected) {
    const full = path.join(base, file);
    if (!fs.existsSync(full)) { result.missing.push(file); continue; }
    if (fs.statSync(full).size !== size || await sha256File(full) !== digest) result.changed.push(file);
  }
  result.seconds = (Date.now() - started) / 1000;
  return result;
}

async function snapshotV5(v5) {
  const directory = path.join(v5, "server/src/v5");
  const files = [...fs.readdirSync(directory).filter(name => name.endsWith(".ts")).map(name => `server/src/v5/${name}`), ...V5_SOURCES].sort();
  const snapshot = [];
  for (const file of files) {
    const full = path.join(v5, file);
    if (!fs.existsSync(full)) { snapshot.push({ file, missing: true }); continue; }
    const stat = fs.statSync(full);
    snapshot.push({ file, bytes: stat.size, sha256: await sha256File(full), mtime: stat.mtime.toISOString() });
  }
  return snapshot;
}

const register = JSON.parse(fs.readFileSync(path.join(REPOSITORY, "docs/lightweight/freeze-register.json"), "utf8"));
const report = { at: new Date().toISOString(), dataRoots: [], v5: null };
if (!process.argv.includes("--skip-data")) for (const dataRoot of register.dataRoots) report.dataRoots.push(await checkDataRoot(dataRoot));
const v5 = option("--v5");
if (v5) report.v5 = { repository: v5, files: await snapshotV5(path.resolve(v5)) };
const out = option("--out");
if (out) fs.writeFileSync(path.resolve(out), `${JSON.stringify(report, null, 2)}\n`);

const failed = report.dataRoots.filter(item => item.error || !item.manifestMatchesRegister || item.extra.length || item.missing.length || item.changed.length);
for (const item of report.dataRoots)
  console.log(`${failed.includes(item) ? "CHANGED" : "unchanged"}  ${item.root}: ${item.files}/${item.expected} files, extra ${item.extra.length}, missing ${item.missing.length}, changed ${item.changed.length}, manifest ${item.manifestMatchesRegister ? "matches" : "DOES NOT match"} the register (${item.seconds} s)`);
if (report.v5) console.log(`v5 snapshot: ${report.v5.files.length} files from ${report.v5.repository}`);
process.exit(failed.length ? 1 : 0);
