// Offline engineering tests only: synthetic records, no model, relay, task API or research content.
import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { RUN_SCHEMA, CHAIN_SCHEMA, loadRun, status, next, inspectBoundary, deriveStatus, deriveNext, stopGateState }
  from "../../lightweight/blind/run.mjs";
import { createBoundaryWitnessStore } from "../../lightweight/blind/boundaryPreparation.mjs";

const sourceFile = fileURLToPath(new URL("../../lightweight/blind/run.mjs", import.meta.url));
const source = await fs.readFile(sourceFile, "utf8");
const sha = raw => createHash("sha256").update(raw).digest("hex");
const json = value => Buffer.from(`${JSON.stringify(value)}\n`);
const HEAD_SCHEMA = "lightweight-blind-chain-head-v1";
const gates = { contamination: true, acceptanceLost: true };
const error = (code, message = code) => Object.assign(new Error(message), { code });
const ensure = (condition, code, message) => { if (!condition) throw error(code, message); };

function records(config, { epoch = 1, queued = true, published = false, audited = false, evidence = null } = {}) {
  const result = [];
  let previousSha256 = sha(json(config));
  const append = value => {
    const record = { schemaVersion: CHAIN_SCHEMA, seq: result.length + 1, previousSha256,
      at: "2026-10-10T00:00:00.000Z", ...value, ...(evidence ? { evidence } : {}) };
    const raw = json(record), file = `${String(record.seq).padStart(6, "0")}.json`;
    result.push({ ...record, file, sha256: sha(raw), raw });
    previousSha256 = sha(raw);
  };
  if (epoch) append({ kind: "epoch", epoch, label: "neutral" });
  if (queued) {
    append({ kind: "transition", req: "req-0001", from: null, to: "queued", epoch });
    if (published || audited) {
      append({ kind: "transition", req: "req-0001", from: "queued", to: "dispatched", epoch });
      append({ kind: "transition", req: "req-0001", from: "dispatched", to: "published", epoch });
      if (audited) append({ kind: "transition", req: "req-0001", from: "published", to: "audited", epoch });
    }
  }
  return result;
}

async function fixture(t, options = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "blind-boundary-neutral-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const config = { schemaVersion: RUN_SCHEMA, mode: "blind", relayModel: "neutral-model", rotation: 5,
    chainHeads: true, tasksRoot: null, relayOrigin: null, ...options.config };
  const chain = records(config, options);
  await fs.mkdir(path.join(dir, "chain"));
  await fs.mkdir(path.join(dir, "heads"));
  await fs.writeFile(path.join(dir, "run.json"), json(config), { flag: "wx" });
  if (options.evidenceRaw !== undefined) await fs.writeFile(path.join(dir, "neutral-opaque.bin"), options.evidenceRaw, { flag: "wx" });
  for (const record of chain) {
    await fs.writeFile(path.join(dir, "chain", record.file), record.raw, { flag: "wx" });
    await fs.writeFile(path.join(dir, "heads", record.file), json({ schemaVersion: HEAD_SCHEMA, seq: record.seq, sha256: record.sha256 }), { flag: "wx" });
  }
  const state = path.join(dir, "state", "req-0001");
  if (options.audit) {
    await fs.mkdir(state, { recursive: true });
    await fs.writeFile(path.join(state, "audit.json"), json(options.audit), { flag: "wx" });
  }
  return { dir, config, chain, state };
}

const knownStop = overrides => ({ ...stopGateState({ stopGates: gates }), auditPending: [], ...overrides });
const views = (run, stop = knownStop()) => ({ intents: [], outcomes: [], liveness: null, stop, lock: null });
const observed = () => ({ actions: [], cancelledQueued: new Set() });

test("combined read preserves legacy views, one real load/gate, and no cross-call cache", async t => {
  const f = await fixture(t, { config: { stopGates: gates } });
  const before = { status: await status(f.dir), next: await next(f.dir) };
  const first = await inspectBoundary(f.dir);
  assert.deepEqual(first.status, before.status);
  assert.deepEqual(first.next, before.next);
  assert.equal(first.work.loadRunCalls, 1);
  assert.equal(first.work.stopGateEvaluations, 1);
  assert.equal(first.work.controlIntentReads, 1);
  assert.equal(first.work.relayLivenessReads, 1);
  assert.equal(first.work.deriveStatusCalls, 1);
  assert.equal(first.work.deriveNextCalls, 1);
  assert.ok(first.work.boundaryFileReads > 0);
  assert.ok(first.work.boundaryDirectoryReads > 0);
  assert.equal(first.observationOnly, true);
  assert.equal(first.qualificationEstablished, false);
  assert.equal(first.atomicSnapshot, false);
  assert.equal(first.next.actions[0].action, "claim");
  await fs.writeFile(path.join(f.dir, "lock"), json({ kind: "neutral-changed-lock" }), { flag: "wx" });
  const second = await inspectBoundary(f.dir);
  assert.equal(second.work.loadRunCalls, 1);
  assert.equal(second.work.stopGateEvaluations, 1);
  assert.deepEqual(second.status.lock, { kind: "neutral-changed-lock" });
  assert.equal(first.status.lock, null);
});

test("legacy no-gates shape remains unchanged and combined read does not invent a gate", async t => {
  const f = await fixture(t);
  const combined = await inspectBoundary(f.dir);
  assert.deepEqual(combined.status, await status(f.dir));
  assert.deepEqual(combined.next, await next(f.dir));
  assert.equal(combined.work.stopGateEvaluations, 0);
  assert.equal(Object.hasOwn(combined.status, "stopGates"), false);
  assert.equal(Object.hasOwn(combined.next, "stopGates"), false);
});

test("epoch zero preserves legacy next shape while combined status still runs the real enabled gate", async t => {
  const f = await fixture(t, { epoch: 0, queued: false, config: { stopGates: gates } });
  const combined = await inspectBoundary(f.dir);
  assert.deepEqual(combined.next, await next(f.dir));
  assert.deepEqual(combined.status, await status(f.dir));
  assert.equal(combined.next.actions[0].action, "begin");
  assert.equal(Object.hasOwn(combined.next, "stopGates"), false);
  assert.equal(combined.work.stopGateEvaluations, 1);
  assert.equal(combined.work.relayLivenessReads, 0);
});

test("real contaminated audit is retained in both views, never converted into a claim", async t => {
  const f = await fixture(t, { audited: true, config: { stopGates: gates }, audit: { verdict: { contaminated: true } } });
  const combined = await inspectBoundary(f.dir);
  assert.deepEqual(combined.status, await status(f.dir));
  assert.deepEqual(combined.next, await next(f.dir));
  assert.equal(combined.status.stopGates.stopped, true);
  assert.equal(combined.next.stopGates.contamination.stopped, true);
  assert.ok(combined.next.actions.some(row => row.action === "contamination_stop"));
  assert.equal(combined.next.actions.some(row => ["claim", "rotate"].includes(row.action)), false);
  assert.equal(combined.work.stopGateEvaluations, 1);
});

test("freshly introduced audit failure is read on the next combined call, not a cached old verdict", async t => {
  const f = await fixture(t, { published: true, config: { stopGates: gates } });
  const first = await inspectBoundary(f.dir);
  assert.equal(first.status.stopGates.contamination.stopped, false);
  await fs.mkdir(f.state, { recursive: true });
  await fs.writeFile(path.join(f.state, "audit.json"), json({ verdict: { contaminated: true } }), { flag: "wx" });
  const second = await inspectBoundary(f.dir);
  assert.equal(second.status.stopGates.contamination.stopped, true);
  assert.equal(second.work.stopGateEvaluations, 1);
  assert.equal(first.status.stopGates.contamination.stopped, false);
});

for (const [label, value] of [
  ["missing", null], ["undefined", undefined], ["empty", {}], ["string boolean", { ...knownStop(), stopped: "false" }],
  ["missing pending", { ...knownStop(), auditPending: undefined }],
  ["missing contamination", { ...knownStop(), contamination: undefined }],
  ["missing acceptance", { ...knownStop(), acceptanceLost: null }],
  ["inconsistent stop", { ...knownStop(), stopped: true }],
]) test(`pure presentation refuses unknown enabled Stop: ${label}`, async t => {
  const f = await fixture(t, { config: { stopGates: gates } });
  const run = await loadRun(f.dir), facts = { ...views(run), stop: value };
  assert.throws(() => deriveStatus(run, facts), { code: "BOUNDARY_STOP_UNKNOWN" });
  assert.throws(() => deriveNext(run, facts, observed()), { code: "BOUNDARY_STOP_UNKNOWN" });
});

test("pure routing retains stopped closure, pending audit hold, rotation and cancellation branches", async t => {
  const f = await fixture(t, { config: { stopGates: gates } });
  const run = await loadRun(f.dir);
  const stopped = { ...stopGateState({ stopGates: gates, audits: [{ label: "req-neutral", contaminated: true, chained: true }] }), auditPending: [] };
  const stopView = deriveNext(run, views(run, stopped), observed());
  assert.equal(stopView.actions[0].action, "contamination_stop");
  assert.ok(stopView.actions.some(row => row.action === "close" && row.req === "req-0001"));
  assert.equal(stopView.actions.some(row => row.action === "claim"), false);
  const hold = deriveNext(run, views(run, knownStop({ auditPending: ["req-neutral"] })), observed());
  assert.equal(hold.actions.some(row => ["claim", "rotate"].includes(row.action)), false);
  run.config.rotation = 0;
  assert.ok(deriveNext(run, views(run), observed()).actions.some(row => row.action === "rotate"));
  const cancel = { actions: [{ action: "close", req: "req-0001", interrupted: true }], cancelledQueued: new Set(["req-0001"]) };
  assert.deepEqual(deriveNext(run, views(run), cancel).actions, cancel.actions);
  assert.deepEqual(cancel.actions, [{ action: "close", req: "req-0001", interrupted: true }]);
});

// Evaluate the EXACT private fence bodies with explicit synthetic reader ports;
// no global fs monkeypatch, production import alteration or live run is involved.
function privateFunction(name, ports) {
  const start = source.indexOf(`async function ${name}(`);
  assert.ok(start >= 0);
  const end = source.indexOf("\n/**", start);
  assert.ok(end > start);
  return Function(...Object.keys(ports), `return (${source.slice(start, end)});`)(...Object.values(ports));
}

function opaqueEvidenceFixture(expectedDigests, { alias = false } = {}) {
  const dir = path.resolve(os.tmpdir(), "blind-opaque-evidence-virtual-no-files");
  const config = { schemaVersion: RUN_SCHEMA, mode: "blind", chainHeads: true };
  const configRaw = json(config), body = Buffer.from("neutral opaque engineering bytes"), digest = sha(body);
  const target = path.join(dir, "evidence", "opaque.bin"), files = new Map([[path.join(dir, "run.json"), configRaw], [target, body]]);
  const names = [], calls = { evidenceReads: 0, regularReads: 0 };
  let previous = sha(configRaw), hook = null;
  for (const [index, expected] of expectedDigests.entries()) {
    const seq = index + 1, name = `${String(seq).padStart(6, "0")}.json`;
    const key = alias && index % 2 ? "evidence/./opaque.bin" : "evidence/opaque.bin";
    const raw = json({ schemaVersion: CHAIN_SCHEMA, seq, previousSha256: previous, kind: "operator_input", inputKind: "neutral",
      note: "opaque fixture only", at: "2026-10-10T00:00:00Z", evidence: { [key]: expected === "same" ? digest : expected } });
    files.set(path.join(dir, "chain", name), raw);
    files.set(path.join(dir, "heads", name), json({ schemaVersion: HEAD_SCHEMA, seq, sha256: sha(raw) }));
    names.push(name);
    previous = sha(raw);
  }
  const readRegular = async file => { calls.regularReads += 1; if (!files.has(file)) throw error("ENOENT"); return Buffer.from(files.get(file)); };
  const ports = {
    fs: {
      async readFile(file) {
        calls.evidenceReads += 1;
        if (hook) await hook(file, calls);
        if (!files.has(file)) throw error("ENOENT");
        return Buffer.from(files.get(file));
      },
      async readdir(directory) {
        if (![path.join(dir, "chain"), path.join(dir, "heads")].includes(directory)) throw error("ENOENT");
        return [...names];
      },
    }, path, readRegular, sha256: sha, ensure, RUN_SCHEMA, CHAIN_SCHEMA, CHAIN_HEAD_SCHEMA: HEAD_SCHEMA,
    CODEX_CHANNEL: "codex-live", CODEX_STAGE_BINDING_SCHEMA: "codex-first-request-capture-v2",
    REQUEST_LABEL: /^req-\d{4}$/, NEXT_STATE: { null: ["queued"] },
    parseRecord: raw => JSON.parse(raw.toString()),
    readRecord: async file => JSON.parse((await readRegular(file)).toString()),
    runFile: root => path.join(root, "run.json"), chainDir: root => path.join(root, "chain"), headsDir: root => path.join(root, "heads"),
    evidencePath: (root, _config, key) => path.join(root, ...key.split("/")),
    pad: (value, length) => String(value).padStart(length, "0"), BlindError: class extends Error { constructor(code, message) { super(message); this.code = code; } },
  };
  return { dir, files, body, digest, target, calls, runRead: privateFunction("loadRun", ports), onEvidenceRead: value => { hook = value; } };
}

test("single load opaque digest reuse really reduces repeated evidence to first + fresh end IO", async () => {
  const f = opaqueEvidenceFixture(Array(9).fill("same")), counters = {};
  const result = await f.runRead(f.dir, { evidenceReadWork: counters });
  assert.equal(result.chain.length, 9);
  assert.equal(f.calls.evidenceReads, 2);
  assert.deepEqual(counters, { evidenceInitialReads: 1, evidenceUniquePaths: 1, evidenceRepeatedReferences: 8, evidenceEndReads: 1 });
  const repeated = {};
  await f.runRead(f.dir, { evidenceReadWork: repeated });
  assert.equal(f.calls.evidenceReads, 4);
  assert.deepEqual(repeated, counters);
  assert.equal(Object.hasOwn(result, "evidenceDigests"), false);
  assert.equal(Object.hasOwn(result, "evidenceReadWork"), false);
});

test("canonical absolute path aliases share opaque reads but every reference still checks its expected digest", async () => {
  const f = opaqueEvidenceFixture(Array(6).fill("same"), { alias: true }), counters = {};
  await f.runRead(f.dir, { evidenceReadWork: counters });
  assert.equal(counters.evidenceUniquePaths, 1);
  assert.equal(counters.evidenceRepeatedReferences, 5);
  assert.equal(f.calls.evidenceReads, 2);
});

test("conflicting expected digest refuses immediately without accepting a new body or cached verdict", async () => {
  const f = opaqueEvidenceFixture(["same", "0".repeat(64)]), counters = {};
  await assert.rejects(f.runRead(f.dir, { evidenceReadWork: counters }), { code: "CHAIN_INVALID" });
  assert.equal(f.calls.evidenceReads, 1);
  assert.equal(counters.evidenceRepeatedReferences, 1);
  assert.equal(counters.evidenceEndReads, undefined);
});

for (const change of ["different bytes", "missing"]) test(`opaque evidence fresh end refuses ${change}`, async () => {
  const f = opaqueEvidenceFixture(Array(5).fill("same")), counters = {};
  f.onEvidenceRead((_target, calls) => {
    if (calls.evidenceReads === 2) {
      if (change === "missing") f.files.delete(f.target);
      else f.files.set(f.target, Buffer.from("changed neutral opaque bytes"));
    }
  });
  await assert.rejects(f.runRead(f.dir, { evidenceReadWork: counters }), { code: "CHAIN_INVALID" });
  assert.equal(f.calls.evidenceReads, 2);
  assert.equal(counters.evidenceEndReads, 1);
});

test("even singly referenced and empty opaque evidence get a true independent end read", async () => {
  const f = opaqueEvidenceFixture(["same"]), counters = {};
  await f.runRead(f.dir, { evidenceReadWork: counters });
  assert.equal(f.calls.evidenceReads, 2);
  assert.equal(counters.evidenceRepeatedReferences, undefined);
  const empty = opaqueEvidenceFixture([sha(Buffer.alloc(0))]);
  empty.files.set(empty.target, Buffer.alloc(0));
  await empty.runRead(empty.dir);
  assert.equal(empty.calls.evidenceReads, 2);
});

test("first opaque acquisition mismatch and missing bytes remain CHAIN_INVALID", async () => {
  const mismatch = opaqueEvidenceFixture(["0".repeat(64)]);
  await assert.rejects(mismatch.runRead(mismatch.dir), { code: "CHAIN_INVALID" });
  assert.equal(mismatch.calls.evidenceReads, 1);
  const missing = opaqueEvidenceFixture(["same"]);
  missing.files.delete(missing.target);
  await assert.rejects(missing.runRead(missing.dir), { code: "CHAIN_INVALID" });
  assert.equal(missing.calls.evidenceReads, 1);
});

function virtualFence() {
  const dir = path.resolve(os.tmpdir(), "blind-boundary-virtual-no-files"), tasksRoot = path.join(dir, "neutral-tasks");
  const taskId = "lw-00000000-0000-0000-0000-000000000000", callId = "call-00000000-0000-0000-0000-000000000000";
  const config = { schemaVersion: RUN_SCHEMA, mode: "blind", relayModel: "neutral", rotation: 5, chainHeads: true, tasksRoot };
  const chain = records(config);
  const files = new Map([[path.join(dir, "run.json"), json(config)]]), dirs = new Map();
  const chainDir = path.join(dir, "chain"), headsDir = path.join(dir, "heads"), state = path.join(dir, "state", "req-0001");
  dirs.set(chainDir, chain.map(record => record.file));
  dirs.set(headsDir, chain.map(record => record.file));
  for (const record of chain) {
    files.set(path.join(chainDir, record.file), record.raw);
    files.set(path.join(headsDir, record.file), json({ schemaVersion: HEAD_SCHEMA, seq: record.seq, sha256: record.sha256 }));
  }
  files.set(path.join(state, "identity.json"), json({ engine: { taskId, callId } }));
  const task = path.join(tasksRoot, taskId), call = path.join(task, "calls", callId);
  dirs.set(call, ["meta.json"]);
  files.set(path.join(call, "meta.json"), json({ status: "prepared", neutral: true }));
  files.set(path.join(task, "control.json"), json({ auto: false }));
  files.set(path.join(task, "run", "state.json"), json({ cursor: "neutral" }));
  files.set(path.join(task, "service", "timers", `${callId}.json`), json({ startedAt: "2026-10-10T00:00:00Z" }));
  const run = { dir, config, runSha256: sha(json(config)), chain: chain.map(record => { const row = { ...record }; delete row.raw; return row; }), lastSha256: chain.at(-1).sha256,
    requests: new Map([["req-0001", { label: "req-0001", state: "queued", claims: 0, claimEpoch: null, abandoned: [], transitions: [] }]]),
    heads: { anchored: chain.length, lastAnchored: true } };
  const calls = { reads: 0, directories: 0 };
  let readHook = null, directoryHook = null;
  const ports = {
    fs: { async readdir(target) { calls.directories += 1; if (directoryHook) await directoryHook(target, calls); if (!dirs.has(target)) throw error("ENOENT"); return [...dirs.get(target)]; } },
    path, sha256: sha, ensure, boundaryWitnesses: createBoundaryWitnessStore(),
    async readRegular(target) { calls.reads += 1; if (readHook) await readHook(target, calls); if (!files.has(target)) throw error("ENOENT"); return Buffer.from(files.get(target)); },
    parseRecord: (raw, _file, code) => { try { return JSON.parse(raw.toString()); } catch { throw error(code); } },
    runFile: value => path.join(value, "run.json"), chainDir: value => path.join(value, "chain"), headsDir: value => path.join(value, "heads"),
    lockFile: value => path.join(value, "lock"), stateDir: (value, label) => path.join(value, "state", label),
    CHAIN_HEAD_SCHEMA: HEAD_SCHEMA, CONTROL_INTENTS: "control-intents", CONTROL_INTENT_FILE: /^intent-.+\.json$/,
    controlOutcomeKey: key => `control-intents/outcome-${key.slice("control-intents/intent-".length)}`,
  };
  return { run, files, dirs, task, call, state, chainDir, headsDir, calls, ports,
    capture: privateFunction("overviewDynamicFingerprint", ports), verify: privateFunction("verifyOverviewBoundary", ports),
    onRead: hook => { readHook = hook; }, onDirectory: hook => { directoryHook = hook; } };
}

const work = () => ({ boundaryFileReads: 0, boundaryDirectoryReads: 0 });
test("end fence counters count actual independent fresh raw/name operations", async () => {
  const f = virtualFence(), counts = work();
  const before = await f.capture(f.run, counts);
  await f.verify(f.run, before, counts);
  assert.equal(counts.boundaryFileReads, f.calls.reads);
  assert.equal(counts.boundaryDirectoryReads, f.calls.directories);
  assert.ok(f.calls.reads > f.files.size);
});

const fileChanges = [
  ["run config", f => path.join(f.run.dir, "run.json")], ["chain record", f => path.join(f.chainDir, "000001.json")],
  ["chain end", f => path.join(f.chainDir, "000002.json")], ["anchor bytes", f => path.join(f.headsDir, "000001.json")],
  ["new lock", f => path.join(f.run.dir, "lock")], ["engine identity", f => path.join(f.state, "identity.json")],
  ["new codex failure", f => path.join(f.state, "codex.failure.json")], ["new launch reservation", f => path.join(f.state, "codex.launch.claim.json")],
  ["new completion", f => path.join(f.state, "codex-launch", "completion.json")], ["new audit", f => path.join(f.state, "audit.json")],
  ["new close", f => path.join(f.state, "closed.json")], ["engine call meta", f => path.join(f.call, "meta.json")],
  ["live control", f => path.join(f.task, "control.json")], ["current state", f => path.join(f.task, "run", "state.json")],
  ["timer", f => path.join(f.task, "service", "timers", "call-00000000-0000-0000-0000-000000000000.json")],
];
for (const [label, target] of fileChanges) test(`end fence rejects changed ${label}`, async () => {
  const f = virtualFence(), counts = work(), before = await f.capture(f.run, counts);
  f.files.set(target(f), json({ changed: label }));
  await assert.rejects(f.verify(f.run, before, counts), { code: "BOUNDARY_CHANGED" });
});

for (const [label, target, name] of [
  ["chain names", f => f.chainDir, "000003.json"], ["hidden chain name", f => f.chainDir, ".pending"],
  ["anchor names", f => f.headsDir, "000003.json"], ["hidden anchor name", f => f.headsDir, ".pending"],
  ["current call inventory", f => f.call, "answer.txt"],
  ["new control intent", f => path.join(f.run.dir, "control-intents"), "intent-neutral.json"],
]) test(`end fence rejects changed ${label}`, async () => {
  const f = virtualFence(), counts = work(), before = await f.capture(f.run, counts), directory = target(f);
  f.dirs.set(directory, [...(f.dirs.get(directory) ?? []), name]);
  await assert.rejects(f.verify(f.run, before, counts), { code: "BOUNDARY_CHANGED" });
});

test("anchor byte rewrite retaining its fields is still detected by the exact dynamic byte fence", async () => {
  const f = virtualFence(), counts = work(), before = await f.capture(f.run, counts), target = path.join(f.headsDir, "000001.json");
  f.files.set(target, json({ ...JSON.parse(f.files.get(target)), added: "neutral" }));
  await assert.rejects(f.verify(f.run, before, counts), { code: "BOUNDARY_CHANGED" });
});

test("late hidden anchor after dynamic reads is rejected by the final anchor fence", async () => {
  const f = virtualFence(), counts = work(), before = await f.capture(f.run, counts);
  let configReads = 0;
  f.onRead(target => {
    if (target === path.join(f.run.dir, "run.json") && ++configReads === 2) f.dirs.get(f.headsDir).push(".late");
  });
  await assert.rejects(f.verify(f.run, before, counts), { code: "BOUNDARY_CHANGED" });
});

test("end fence missing anchor and unknown engine identity refuse, not stale stable output", async () => {
  const f = virtualFence(), counts = work(), before = await f.capture(f.run, counts);
  f.dirs.get(f.headsDir).pop();
  await assert.rejects(f.verify(f.run, before, counts), { code: "BOUNDARY_CHANGED" });
  const g = virtualFence();
  g.files.set(path.join(g.state, "identity.json"), json({ engine: { taskId: "outside", callId: "unknown" } }));
  await assert.rejects(g.capture(g.run, work()), { code: "BOUNDARY_ENGINE_IDENTITY_UNKNOWN" });
});

test("production combined inspection refuses hidden namespaces while legacy loaders remain available", async t => {
  const f = await fixture(t, { config: { stopGates: gates } });
  await fs.writeFile(path.join(f.dir, "chain", ".unknown-neutral"), "neutral", { flag: "wx" });
  assert.equal((await status(f.dir)).chainRecords, f.chain.length);
  assert.ok((await next(f.dir)).actions.some(row => row.action === "claim"));
  await assert.rejects(inspectBoundary(f.dir), { code: "BOUNDARY_CHANGED" });
});

test("combined inspection keeps the actual Stop call and does not create any effect or admission route", () => {
  assert.equal(source.includes("stop = await stopGateStateOf(run); // The actual complete gate"), true);
  // Body counts ensure the batch does not replace or invent effect/qualification routes.
  assert.equal((source.match(/export async function inspectBoundary\(/g) ?? []).length, 1);
  const batch = source.slice(source.indexOf("export async function inspectBoundary("), source.indexOf("/** The stop state as status"));
  assert.equal((batch.match(/await loadRun\(/g) ?? []).length, 1);
  assert.equal(/writeExclusive|writeJsonExclusive|claim\(|requestInterruptionEvidence\(/.test(batch), false);
  assert.ok(batch.includes("qualificationEstablished: false, atomicSnapshot: false"));
});

test("real tmpFS combined boundary reports first + end evidence acquisition without any extra load", async t => {
  const raw = Buffer.from("neutral opaque file, not a research artifact");
  const f = await fixture(t, { evidenceRaw: raw, evidence: { "neutral-opaque.bin": sha(raw) }, config: { stopGates: gates } });
  const combined = await inspectBoundary(f.dir);
  assert.equal(combined.work.loadRunCalls, 1);
  assert.equal(combined.work.stopGateEvaluations, 1);
  assert.equal(combined.work.evidenceUniquePaths, 1);
  assert.equal(combined.work.evidenceInitialReads, 1);
  assert.equal(combined.work.evidenceEndReads, 1);
  assert.equal(combined.work.evidenceRepeatedReferences, f.chain.length - 1);
  assert.deepEqual(combined.status, await status(f.dir));
  assert.deepEqual(combined.next, await next(f.dir));
  await fs.writeFile(path.join(f.dir, "neutral-opaque.bin"), Buffer.from("changed neutral opaque bytes"));
  await assert.rejects(inspectBoundary(f.dir), { code: "CHAIN_INVALID" });
});
