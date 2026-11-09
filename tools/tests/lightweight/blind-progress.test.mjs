import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { readProgress } from "../../lightweight/blind/progress.mjs";

const sha = raw => createHash("sha256").update(raw).digest("hex");
const bytes = value => Buffer.from(JSON.stringify(value));
async function fixture(t, count = 1, tail = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "blind-progress-neutral-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  for (const dir of ["chain", "heads", "state"]) await fs.mkdir(path.join(root, dir));
  const runRaw = bytes({ schemaVersion: "lightweight-blind-run-v1", chainHeads: true, arbitrarySecret: "DO_NOT_EMIT_RUN" });
  await fs.writeFile(path.join(root, "run.json"), runRaw);
  let previous = sha(runRaw);
  const records = [];
  for (let seq = 1; seq <= count; seq++) {
    const record = { schemaVersion: "lightweight-blind-chain-v1", seq, previousSha256: previous,
      at: "2026-10-10T09:00:00.000Z", kind: "transition", from: null, to: "queued", req: "req-0001", epoch: 1,
      note: "DO_NOT_EMIT_SCIENTIFIC_PROSE", evidence: { "state/never-read.txt": "f".repeat(64) }, ...(seq === count ? tail : {}) };
    const raw = bytes(record), name = `${String(seq).padStart(6, "0")}.json`;
    await fs.writeFile(path.join(root, "chain", name), raw);
    await fs.writeFile(path.join(root, "heads", name), bytes({ schemaVersion: "lightweight-blind-chain-head-v1", seq, sha256: sha(raw) }));
    previous = sha(raw); records.push({ raw, record, name });
  }
  await fs.writeFile(path.join(root, "state", "never-read.txt"), "UNREADABLE_UNPERMITTED_SCIENCE");
  return { root, runRaw, records };
}
const rejects = (root, code) => assert.rejects(readProgress(root), error => error.code === code);
async function changeTail(f, change) {
  const item = f.records.at(-1), raw = bytes({ ...item.record, ...change });
  await fs.writeFile(path.join(f.root, "chain", item.name), raw);
  await fs.writeFile(path.join(f.root, "heads", item.name), bytes({ schemaVersion: "lightweight-blind-chain-head-v1", seq: item.record.seq, sha256: sha(raw) }));
}
async function withOpenHook(hook, action) {
  const original = fs.open;
  fs.open = async function(file, ...args) {
    const handle = await Reflect.apply(original, fs, [file, ...args]);
    const read = handle.readFile.bind(handle);
    handle.readFile = async (...readArgs) => { const raw = await read(...readArgs); await hook(String(file), raw); return raw; };
    return handle;
  };
  try { return await action(); } finally { fs.open = original; }
}

test("empty anchored run reports only zero counts and no authority", async t => {
  const { root } = await fixture(t, 0), p = await readProgress(root);
  assert.equal(p.last, null); assert.deepEqual(p.counts, { chainRecords: 0, headEntries: 0 });
  for (const key of ["historyAudited", "qualificationEstablished", "authorMutationAuthorized", "atomicSnapshot"]) assert.equal(p[key], false);
  assert.equal(p.observationOnly, true); assert.equal(p.schemaVersion, "lightweight-blind-progress-v1");
  assert.equal("actions" in p, false);
});
test("only final engineering projection is returned, not notes or run values", async t => {
  const f = await fixture(t), p = await readProgress(f.root);
  assert.deepEqual(p.last, { seq: 1, action: "none->queued", label: "req-0001", at: "2026-10-10T09:00:00.000Z", epoch: 1 });
  assert.equal(JSON.stringify(p).includes("DO_NOT_EMIT"), false);
  assert.equal(p.lastRecordSha256, sha(f.records[0].raw));
});
test("older chain/head bodies and missing historical evidence are never opened", async t => {
  const f = await fixture(t, 2), opened = [];
  await fs.writeFile(path.join(f.root, "chain", "000001.json"), "BROKEN_HISTORICAL_BODY");
  await fs.writeFile(path.join(f.root, "heads", "000001.json"), "BROKEN_HISTORICAL_HEAD");
  await fs.unlink(path.join(f.root, "state", "never-read.txt"));
  const allowed = ["run.json", "chain/000002.json", "heads/000002.json"];
  const p = await withOpenHook(async file => {
    const name = path.relative(f.root, file).split(path.sep).join("/"); opened.push(name); assert.ok(allowed.includes(name), name);
  }, () => readProgress(f.root));
  assert.equal(p.counts.chainRecords, 2); assert.equal(p.historyAudited, false);
  assert.equal(opened.length, 6); assert.deepEqual([...new Set(opened)].sort(), allowed.sort());
});
test("untrusted recovery/input values and arbitrary epoch labels are not emitted", async t => {
  for (const tail of [{ kind: "recovery", action: "DO_NOT_EMIT_SCIENCE", req: "BAD_SCIENCE_LABEL" },
    { kind: "operator_input", inputKind: "DO_NOT_EMIT_SCIENCE", req: null },
    { kind: "epoch", label: "DO_NOT_EMIT_SCIENCE", req: null }]) {
    const f = await fixture(t, 1, tail), p = await readProgress(f.root);
    assert.equal(p.last.label, null); assert.equal(JSON.stringify(p).includes("DO_NOT_EMIT"), false);
    assert.equal(p.last.action, tail.kind);
  }
});
for (const [name, change, code] of [
  ["sequence", { seq: 2 }, "PROGRESS_RECORD_INVALID"],
  ["schema", { schemaVersion: "forged" }, "PROGRESS_RECORD_INVALID"],
  ["unknown kind", { kind: "scientific-result" }, "PROGRESS_RECORD_INVALID"],
  ["previous header", { previousSha256: "not-a-hash" }, "PROGRESS_RECORD_INVALID"],
  ["run anchor", { previousSha256: "f".repeat(64) }, "PROGRESS_RUN_ANCHOR_MISMATCH"],
  ["time", { at: "SCIENTIFIC_SENTINEL" }, "PROGRESS_RECORD_INVALID"],
  ["impossible time", { at: "2026-02-31T09:00:00.000Z" }, "PROGRESS_RECORD_INVALID"],
  ["transition label", { req: "not-a-request" }, "PROGRESS_RECORD_INVALID"],
  ["transition state", { to: "approved" }, "PROGRESS_RECORD_INVALID"],
]) test(`rejects malformed last ${name}`, async t => { const f = await fixture(t); await changeTail(f, change); await rejects(f.root, code); });
test("unknown chain name including partial is refused", async t => {
  const f = await fixture(t); await fs.writeFile(path.join(f.root, "chain", ".000002.partial"), "x");
  await rejects(f.root, "PROGRESS_NAMESPACE_UNKNOWN");
});
test("unknown head name is refused", async t => {
  const f = await fixture(t); await fs.writeFile(path.join(f.root, "heads", "notes.json"), "x");
  await rejects(f.root, "PROGRESS_NAMESPACE_UNKNOWN");
});
test("chain name gap is refused", async t => {
  const f = await fixture(t); await fs.rename(path.join(f.root, "chain", "000001.json"), path.join(f.root, "chain", "000002.json"));
  await rejects(f.root, "PROGRESS_SEQUENCE_MISMATCH");
});
test("unanchored or extra anchored record is refused", async t => {
  const f = await fixture(t); await fs.unlink(path.join(f.root, "heads", "000001.json"));
  await rejects(f.root, "PROGRESS_HEAD_UNANCHORED");
  await fs.writeFile(path.join(f.root, "heads", "000002.json"), "{}"); await rejects(f.root, "PROGRESS_HEAD_UNANCHORED");
});
test("mismatched last head schema/seq/hash is refused", async t => {
  for (const change of [{ schemaVersion: "other" }, { seq: 2 }, { sha256: "0".repeat(64) }]) {
    const f = await fixture(t); await fs.writeFile(path.join(f.root, "heads", "000001.json"), bytes({ schemaVersion: "lightweight-blind-chain-head-v1", seq: 1, sha256: sha(f.records[0].raw), ...change }));
    await rejects(f.root, "PROGRESS_HEAD_MISMATCH");
  }
});
test("run schema/anchor flag/invalid JSON is refused", async t => {
  for (const raw of [bytes({ schemaVersion: "wrong", chainHeads: true }), bytes({ schemaVersion: "lightweight-blind-run-v1", chainHeads: false }), Buffer.from("bad JSON")]) {
    const f = await fixture(t); await fs.writeFile(path.join(f.root, "run.json"), raw);
    await rejects(f.root, raw.toString() === "bad JSON" ? "PROGRESS_INVALID" : "PROGRESS_ANCHORS_REQUIRED");
  }
});
test("fatal UTF8, empty and oversized current records are rejected", async t => {
  const f = await fixture(t); await fs.writeFile(path.join(f.root, "run.json"), Buffer.from([0xff])); await rejects(f.root, "PROGRESS_INVALID");
  await fs.writeFile(path.join(f.root, "run.json"), ""); await rejects(f.root, "PROGRESS_SIZE");
  await fs.writeFile(path.join(f.root, "run.json"), Buffer.alloc(16 * 1024 * 1024 + 1)); await rejects(f.root, "PROGRESS_SIZE");
});
test("hard linked current files are refused", async t => {
  const f = await fixture(t); await fs.link(path.join(f.root, "run.json"), path.join(f.root, "run-copy.json")); await rejects(f.root, "PROGRESS_UNSAFE_FILE");
});
test("directory entries cannot stand in for chain records", async t => {
  const f = await fixture(t); await fs.unlink(path.join(f.root, "chain", "000001.json")); await fs.mkdir(path.join(f.root, "chain", "000001.json"));
  await rejects(f.root, "PROGRESS_NAMESPACE_UNKNOWN");
});
test("junction/symlink ancestor and redirected chain namespace are refused", async t => {
  const f = await fixture(t), alias = `${f.root}-alias`;
  t.after(() => fs.unlink(alias).catch(() => {}));
  await fs.symlink(f.root, alias, process.platform === "win32" ? "junction" : "dir");
  await rejects(alias, "PROGRESS_UNSAFE_PATH");
  await fs.rename(path.join(f.root, "chain"), path.join(f.root, "old-chain"));
  await fs.symlink(path.join(f.root, "old-chain"), path.join(f.root, "chain"), process.platform === "win32" ? "junction" : "dir");
  await rejects(f.root, "PROGRESS_UNSAFE_PATH");
});
test("same-length run mutation during the observation is refused", async t => {
  const f = await fixture(t); let once = false;
  await assert.rejects(withOpenHook(async file => {
    if (!once && file === path.join(f.root, "heads", "000001.json")) { once = true; await fs.writeFile(path.join(f.root, "run.json"), f.runRaw.toString().replace("DO_NOT_EMIT_RUN", "DO_NOT_EMIT_XUN")); }
  }, () => readProgress(f.root)), error => error.code === "PROGRESS_CHANGED");
});
test("last record and head changed together during observation are refused", async t => {
  const f = await fixture(t); let once = false;
  await assert.rejects(withOpenHook(async file => {
    if (!once && file === path.join(f.root, "heads", "000001.json")) { once = true; await changeTail(f, { at: "2026-10-10T09:00:01.000Z" }); }
  }, () => readProgress(f.root)), error => error.code === "PROGRESS_CHANGED");
});
test("namespace append during observation is refused even if fully anchored", async t => {
  const f = await fixture(t); let once = false;
  await assert.rejects(withOpenHook(async file => {
    if (!once && file === path.join(f.root, "heads", "000001.json")) {
      once = true; await fs.writeFile(path.join(f.root, "chain", "000002.json"), "{}"); await fs.writeFile(path.join(f.root, "heads", "000002.json"), "{}");
    }
  }, () => readProgress(f.root)), error => error.code === "PROGRESS_CHANGED");
});
test("only builtin read modules imported; no control, Native, audit or HTTP calls", async () => {
  const source = await fs.readFile(new URL("../../lightweight/blind/progress.mjs", import.meta.url), "utf8");
  assert.deepEqual([...source.matchAll(/from "([^"]+)"/g)].map(match => match[1]).sort(), ["node:crypto", "node:fs", "node:path"]);
  assert.equal(/\b(?:fetch|loadRun|stopGateStateOf|writeFile|mkdir|unlink|spawn|execFile)\s*\(/.test(source), false);
  assert.equal(/\bimport\s*\(/.test(source), false);
});
const execute = promisify(execFile);
const cli = fileURLToPath(new URL("../../lightweight/blind/blind.mjs", import.meta.url));
test("actual progress CLI returns the same neutral projection without effects", async t => {
  const f = await fixture(t), expected = await readProgress(f.root);
  const { stdout, stderr } = await execute(process.execPath, [cli, "progress", "--run", f.root],
    { windowsHide: true, timeout: 10_000, maxBuffer: 1024 * 1024 });
  assert.equal(stderr, ""); assert.deepEqual(JSON.parse(stdout), expected);
  assert.equal(stdout.includes("DO_NOT_EMIT"), false);
  assert.equal("actions" in JSON.parse(stdout), false);
});
test("actual progress CLI rejects missing run and partial namespace without leaking prose", async t => {
  await assert.rejects(execute(process.execPath, [cli, "progress"], { windowsHide: true, timeout: 10_000 }), error => {
    assert.equal(error.code, 1); assert.equal(error.stdout, "");
    assert.equal(JSON.parse(error.stderr).code, "INVALID_OPTION"); return true;
  });
  const f = await fixture(t);
  await fs.writeFile(path.join(f.root, "chain", ".000002.partial"), "DO_NOT_EMIT_SCIENTIFIC_PROSE");
  await assert.rejects(execute(process.execPath, [cli, "progress", "--run", f.root], { windowsHide: true, timeout: 10_000 }), error => {
    assert.equal(error.code, 1); assert.equal(error.stdout, "");
    assert.equal(JSON.parse(error.stderr).code, "PROGRESS_NAMESPACE_UNKNOWN");
    assert.equal(error.stderr.includes("DO_NOT_EMIT"), false); return true;
  });
});
