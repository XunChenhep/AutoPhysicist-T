// Owned neutral filesystem fixtures only; no original instruction/profile/task,
// model, API, process launch, qualification or scientific payload is changed.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { replayCodexInstructionSource, CODEX_INSTRUCTION_SOURCE_REPLAY_POLICY as POLICY } from "../lightweight/blind/codexInstructionSourceReplay.mjs";
import { loadCodexDirectInstruction, DIRECT_INSTRUCTION_VERSION, DIRECT_INSTRUCTION_SHA, CODEX_DIRECT_INSTRUCTION_BYTES } from "../lightweight/blind/codexDirectInput.mjs";
import { sha256 } from "../lightweight/blind/common.mjs";

const BASENAME = "instruction-codex-direct-v1.txt", CODE = "CODEX_DIRECT_INSTRUCTION_SOURCE_INVALID";
const dto = sourceFile => ({ version: DIRECT_INSTRUCTION_VERSION, bytes: CODEX_DIRECT_INSTRUCTION_BYTES, sha256: DIRECT_INSTRUCTION_SHA, sourceFile });
async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "ap-neutral-source-replay-"));
  t.after(async () => {
    assert.equal(path.dirname(path.resolve(root)), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith("ap-neutral-source-replay-"));
    // Remove only fixture-owned aliases before traversing the owned directories.
    for (const name of ["source-alias", "leaf-alias"]) await fs.unlink(path.join(root, name)).catch(error => { if (error.code !== "ENOENT") throw error; });
    await fs.rm(root, { recursive: true, force: true });
  });
  const instruction = await loadCodexDirectInstruction();
  const oldDir = path.join(root, "old"), currentDir = path.join(root, "current");
  await fs.mkdir(oldDir); await fs.mkdir(currentDir);
  const original = path.join(oldDir, BASENAME), current = path.join(currentDir, BASENAME);
  await fs.writeFile(original, instruction.text, { flag: "wx" }); await fs.writeFile(current, instruction.text, { flag: "wx" });
  return { root, original, current, instruction: instruction.text, recordedInstruction: dto(original), currentInstruction: dto(current) };
}
const replay = (f, extra = {}) => replayCodexInstructionSource({ recordedInstruction: f.recordedInstruction, currentInstruction: f.currentInstruction, policy: POLICY, ...extra });
const refused = (f, extra = {}) => assert.rejects(replay(f, extra), error => error?.code === CODE);

test("explicit source policy independently replays old/current known bytes and preserves the literal original pointer", async t => {
  const f = await fixture(t), before = JSON.stringify([f.recordedInstruction, f.currentInstruction]);
  const result = await replay(f);
  assert.equal(result.verified, true); assert.equal(result.policy, POLICY); assert.equal(result.sourceFile, f.original);
  assert.equal(result.currentSourceFile, f.current); assert.equal(result.locationChanged, true);
  assert.equal(result.authorMutationAuthorized, false); assert.equal(result.original.sha256, DIRECT_INSTRUCTION_SHA);
  assert.equal(result.current.sha256, DIRECT_INSTRUCTION_SHA); assert.equal(result.original.bytes, 578);
  assert.ok(!Object.hasOwn(result, "text")); assert.ok(!JSON.stringify(result).includes(f.instruction.toString("utf8")));
  assert.equal(JSON.stringify([f.recordedInstruction, f.currentInstruction]), before);
  assert.equal(sha256(await fs.readFile(f.original)), DIRECT_INSTRUCTION_SHA);
  assert.equal(sha256(await fs.readFile(f.current)), DIRECT_INSTRUCTION_SHA);
});
test("default preserves exact-pointer semantics and cannot opt into a moved source", async t => {
  const f = await fixture(t);
  await refused(f, { policy: null });
  const result = await replay(f, { policy: null, currentInstruction: { ...f.recordedInstruction } });
  assert.equal(result.verified, true); assert.equal(result.locationChanged, false);
});
for (const policy of ["", "other", false]) test(`unknown replay policy is rejected: ${String(policy)}`, async t => {
  await refused(await fixture(t), { policy });
});
for (const [name, change] of [
  ["unknown version", v => { v.version = "other"; }], ["wrong length", v => { v.bytes = 579; }],
  ["wrong hash", v => { v.sha256 = "0".repeat(64); }], ["extra field", v => { v.qualified = true; }],
  ["missing field", v => { delete v.sha256; }], ["relative source", v => { v.sourceFile = BASENAME; }],
  ["wrong basename", v => { v.sourceFile += ".copy"; }], ["UNC source", v => { v.sourceFile = `\\\\invalid-server\\share\\${BASENAME}`; }],
]) test(`exact historical/current instruction metadata rejects ${name}`, async t => {
  const f = await fixture(t);
  for (const key of ["recordedInstruction", "currentInstruction"]) {
    const value = { ...f[key] }; change(value); await refused(f, { [key]: value });
  }
});
for (const source of ["original", "current"]) for (const kind of ["missing", "mutated", "shrunk", "grown"]) test(`${source} ${kind} never replays from another source or a whole-file fallback`, async t => {
  const f = await fixture(t), file = f[source];
  if (kind === "missing") await fs.unlink(file);
  else if (kind === "mutated") { const altered = Buffer.from(f.instruction); altered[0] ^= 1; await fs.writeFile(file, altered); }
  else if (kind === "shrunk") await fs.truncate(file, 577);
  else await fs.truncate(file, 1024 * 1024);
  await refused(f);
});
test("same-byte hard links do not count as a single original source", async t => {
  const f = await fixture(t); await fs.link(f.original, path.join(f.root, "hard-link")); await refused(f);
});
test("same-byte redirected ancestor is rejected rather than relabelled canonical", async t => {
  const f = await fixture(t), alias = path.join(f.root, "source-alias");
  await fs.symlink(path.dirname(f.original), alias, process.platform === "win32" ? "junction" : "dir");
  await refused(f, { recordedInstruction: dto(path.join(alias, BASENAME)) });
});
test("leaf reparse status is rejected before consumption (synthetic Windows status; real POSIX symlink)", async t => {
  const f = await fixture(t);
  if (process.platform === "win32") {
    // Windows file-symlink creation requires privileges this fixture does not
    // acquire. Model only its lstat reparse flag; the actual ancestor junction
    // and hard-link filesystem cases above remain real, unchanged assertions.
    const originalLstat = fs.lstat;
    fs.lstat = async (file, ...args) => {
      const stat = await originalLstat(file, ...args);
      if (file !== f.original) return stat;
      return new Proxy(stat, { get(target, key) {
        if (key === "isSymbolicLink") return () => true;
        const value = Reflect.get(target, key); return typeof value === "function" ? value.bind(target) : value;
      } });
    };
    try { await refused(f); } finally { fs.lstat = originalLstat; }
  } else {
    const fakeDir = path.join(f.root, "fake"); await fs.mkdir(fakeDir);
    const leaf = path.join(fakeDir, BASENAME);
    await fs.symlink(f.original, leaf, "file"); await refused(f, { recordedInstruction: dto(leaf) });
    await fs.unlink(leaf); // Fixture-owned leaf only, before recursive cleanup.
  }
});

test("a deterministic same-byte file replacement during the read window is rejected", async t => {
  const f = await fixture(t), originalOpen = fs.open;
  let changed = false;
  fs.open = async (...args) => {
    const handle = await originalOpen(...args);
    if (args[0] !== f.original || changed) return handle;
    changed = true;
    const replaced = path.join(f.root, "retained-original");
    await fs.rename(f.original, replaced); await fs.writeFile(f.original, f.instruction, { flag: "wx" });
    return handle;
  };
  try { await refused(f); assert.equal(changed, true); }
  finally { fs.open = originalOpen; }
});
test("growth after opening is rejected with every FD read request bounded to at most 579 bytes", async t => {
  const f = await fixture(t), originalOpen = fs.open;
  const lengths = [];
  fs.open = async (...args) => {
    const handle = await originalOpen(...args);
    if (args[0] !== f.original) return handle;
    const read = handle.read.bind(handle), stat = handle.stat.bind(handle);
    let changed = false;
    handle.stat = async (...statArgs) => {
      const result = await stat(...statArgs);
      if (!changed) { changed = true; await fs.truncate(f.original, 1024 * 1024); }
      return result;
    };
    handle.read = async (...readArgs) => { lengths.push(readArgs[2]); return read(...readArgs); };
    return handle;
  };
  try { await refused(f); assert.ok(lengths.length > 0); assert.ok(lengths.every(length => length <= 579)); }
  finally { fs.open = originalOpen; }
});
