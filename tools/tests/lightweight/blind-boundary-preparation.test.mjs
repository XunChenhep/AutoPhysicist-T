// SYNTHETIC / NOT RESEARCH. Exact production reader/fence bodies, virtual
// metadata only. No filesystem mutation, services, API, Native or author body.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { createHash } from "node:crypto";
import test from "node:test";
import { createBoundaryWitnessStore, declaredLimitNote, resamplePreparationBoundary, PREPARATION_SAMPLE_LIMITS } from "../../lightweight/blind/boundaryPreparation.mjs";

const source = await fs.readFile(new URL("../../lightweight/blind/run.mjs", import.meta.url), "utf8");
const autoSource = await fs.readFile(new URL("../../lightweight/blind/auto-codex.mjs", import.meta.url), "utf8");
const hash = raw => createHash("sha256").update(raw).digest("hex"), json = value => Buffer.from(JSON.stringify(value));
const TASK = "lw-00000000-0000-4000-8000-000000000001", OLD = "call-00000000-0000-4000-8000-000000000001", NEXT = "call-00000000-0000-4000-8000-000000000002";
const MODEL = "blind-relay/neutral", RELEASE = "a".repeat(64), NOW = Date.now(), iso = delta => new Date(NOW + delta).toISOString();
const samePath = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
const error = code => Object.assign(new Error("Synthetic engineering observation."), { code });
const ensure = (ok, code) => { if (!ok) throw error(code); };
const work = () => ({ boundaryFileReads: 0, boundaryDirectoryReads: 0 });
function exactFunction(name, ports) {
  const start = source.indexOf(`async function ${name}(`), end = source.indexOf("\n/**", start);
  assert.ok(start >= 0 && end > start); return Function(...Object.keys(ports), `return (${source.slice(start, end)});`)(...Object.values(ports));
}

function fixture() {
  const dir = path.resolve(os.tmpdir(), "boundary-preparation-virtual-never-created"), tasksRoot = path.join(dir, "tasks"), root = path.join(tasksRoot, TASK);
  const stateFile = path.join(root, "run/state.json"), callsRoot = path.join(root, "calls"), old = path.join(callsRoot, OLD), next = path.join(callsRoot, NEXT);
  const config = { tasksRoot, relayModel: MODEL, chainHeads: true }, configRaw = json(config), record = json({ neutral: true });
  const chainDir = path.join(dir, "chain"), headsDir = path.join(dir, "heads"), folder = path.join(dir, "state", "req-0001"), headName = "000001.json";
  const files = new Map([[path.join(dir, "run.json"), configRaw], [path.join(chainDir, headName), record],
    [path.join(headsDir, headName), json({ schemaVersion: "neutral-head", seq: 1, sha256: hash(record) })],
    [path.join(folder, "identity.json"), json({ engine: { taskId: TASK, callId: OLD } })],
    [path.join(root, "task.json"), json({ taskId: TASK, createdReleaseFingerprint: RELEASE })],
    [path.join(root, "control.json"), json({ schemaVersion: 1, auto: true, request: "none", modelId: MODEL, roundCap: 8 })],
    [path.join(old, "meta.json"), json({ schemaVersion: 1, callId: OLD, stageId: "neutral_stage", status: "received", channel: "api", model: { id: MODEL }, releaseFingerprint: RELEASE })],
    [path.join(root, "service/timers", `${OLD}.json`), json({ ended: "answered", endedAt: iso(-3000), extensions: [] })]]);
  const position = { stageId: "neutral_stage", delivered: [], inherited: [] }, notes = [{ kind: "neutral_old_note", text: "Immutable old metadata note.", at: iso(-5000) }];
  const state = (call = OLD, activity = "tools", pendingNotes = notes) => ({ schemaVersion: 1, machine: { kind: "executing", activity }, position,
    openCall: { callId: call, stageId: position.stageId, plan: call === NEXT ? { purpose: "stage", afterToolRound: OLD } : { purpose: "stage" } },
    requestShape: "full", pendingNotes, identityUnverifiedAccepted: false, updatedAt: iso(call === OLD ? -4000 : -2000) });
  files.set(stateFile, json(state()));
  const dirs = new Map([[chainDir, [headName]], [headsDir, [headName]], [old, ["answer.txt", "inputs.json", "meta.json", "request.md"]], [callsRoot, [OLD]]]);
  const run = { dir, config, runSha256: hash(configRaw), chain: [{ file: headName, sha256: hash(record) }], lastSha256: hash(record), heads: { anchored: 1, lastAnchored: true },
    requests: new Map([["req-0001", { label: "req-0001", state: "audited" }]]) };
  const store = createBoundaryWitnessStore(), counts = { reads: 0, samples: 0 }, context = { root, task: TASK, releaseFingerprint: RELEASE, modelId: MODEL };
  let readHook = null;
  const ports = { path, samePath, sha256: hash, ensure, boundaryWitnesses: store,
    fs: { async readdir(target) { if (!dirs.has(target)) throw error("ENOENT"); return [...dirs.get(target)]; } },
    async readRegular(target) { counts.reads++; if (readHook) readHook(target); if (!files.has(target)) throw error("ENOENT"); return Buffer.from(files.get(target)); },
    parseRecord: raw => JSON.parse(raw.toString()), runFile: value => path.join(value, "run.json"), chainDir: () => chainDir, headsDir: () => headsDir,
    lockFile: value => path.join(value, "lock"), stateDir: (value, label) => path.join(value, "state", label), CHAIN_HEAD_SCHEMA: "neutral-head",
    CONTROL_INTENTS: "control-intents", CONTROL_INTENT_FILE: /^intent-.+\.json$/, controlOutcomeKey: key => key };
  const capture = exactFunction("overviewDynamicFingerprint", ports), verify = exactFunction("verifyOverviewBoundary", ports);
  const input = { schemaVersion: 1, callId: NEXT, stageId: position.stageId, requestShape: "full", entries: [],
    limitWalk: { modelId: MODEL, declaredInputTokens: 100, estimatedTokens: 90, steps: ["level2:neutral-a", "level2:neutral-b"], stillOver: false } };
  const meta = (status = "prepared") => ({ schemaVersion: 1, callId: NEXT, stageId: position.stageId, channel: "api", status,
    history: [{ status: "prepared", at: iso(-1000) }, ...(status === "sent" ? [{ status: "sent", at: iso(-500) }] : [])], preparedAt: iso(-1000),
    model: { id: MODEL }, author: { kind: "api", declared: false }, requestShape: "full", definitionVersion: "neutral", definitionContentSha256: "b".repeat(64), releaseFingerprint: RELEASE,
    plan: { purpose: "stage", afterToolRound: OLD }, offeredTools: [], wrapUp: null,
    ...(status === "sent" ? { sentWith: { definitionVersion: "neutral", definitionContentSha256: "b".repeat(64), releaseFingerprint: RELEASE, at: iso(-500) } } : {}) });
  const timer = () => ({ schemaVersion: 1, callId: NEXT, startedAt: iso(-500), deadlineAt: new Date(NOW - 500 + 5_400_000).toISOString(), timeoutMs: 5_400_000, extensions: [], endedAt: null, ended: null });
  const transition = (phase = "prepared", addNote = false) => {
    const nextNotes = addNote ? [...notes, { kind: "declared_limit", text: declaredLimitNote(NEXT, MODEL, input.limitWalk), at: iso(-2000) }] : notes;
    files.set(stateFile, json(state(NEXT, "model_call", nextNotes))); dirs.set(callsRoot, [OLD, NEXT].sort());
    dirs.set(next, phase === "metadata" ? [] : ["inputs.json", "meta.json", "records-summary.md", "request.md"].sort());
    if (phase !== "metadata") { files.set(path.join(next, "meta.json"), json(meta(phase === "timer" ? "sent" : phase))); files.set(path.join(next, "inputs.json"), json(input)); }
    if (phase === "sent") files.set(path.join(root, "service/timers", `${NEXT}.json`), json(timer()));
  };
  const sample = async (hook = null, prep = context) => {
    counts.samples++; const observed = await capture(run, work(), prep); if (hook) await hook();
    const witness = await verify(run, observed, work()), boundary = store.remember({ observationOnly: true }, witness);
    return { boundary, snapshot: { openCall: JSON.parse(files.get(stateFile)).openCall, observationOnly: true } };
  };
  return { dir, root, old, next, stateFile, callsRoot, config, run, files, dirs, context, store, counts, state, meta, timer, transition, sample,
    input, onRead: hook => { readHook = hook; }, observe: fn => resamplePreparationBoundary(fn, { witnessOf: store.read }) };
}

for (const phase of ["metadata", "prepared", "timer", "sent"]) test(`same-stage received/tools to new ${phase} call discards the entire failed sample`, async () => {
  const f = fixture(); const result = await f.observe(() => f.sample(f.counts.samples === 0 ? () => f.transition(phase) : null));
  assert.equal(f.counts.samples, 2); assert.equal(result.snapshot.openCall.callId, NEXT); assert.equal(result.snapshot.observationOnly, true);
  assert.deepEqual([...f.run.requests], [["req-0001", { label: "req-0001", state: "audited" }]]);
});
test("same-call prepared-to-sent and first timer appear without another author or deadline extension", async () => {
  const f = fixture(); f.transition("prepared");
  await f.observe(() => f.sample(f.counts.samples === 0 ? () => f.transition("sent") : null)); assert.equal(f.counts.samples, 2);
});
test("a raw-input-witnessed exact declared_limit append survives the tool handoff", async () => {
  const f = fixture(); await f.observe(() => f.sample(f.counts.samples === 0 ? () => f.transition("prepared", true) : null));
  assert.equal(f.counts.samples, 2); assert.equal(JSON.parse(f.files.get(f.stateFile)).pendingNotes.length, 2);
});
test("default unscoped fence remains strict and does not silently retry a state handoff", async () => {
  const f = fixture(); await assert.rejects(f.observe(() => f.sample(() => f.transition(), null)), { code: "BOUNDARY_CHANGED" }); assert.equal(f.counts.samples, 1);
});

const mutations = [
  ["configuration", f => f.files.set(path.join(f.dir, "run.json"), json({ ...f.config, changed: true }))],
  ["chain bytes", f => f.files.set(path.join(f.dir, "chain/000001.json"), json({ changed: true }))],
  ["hidden chain namespace", f => f.dirs.get(path.join(f.dir, "chain")).push(".unknown")],
  ["control including Stop", f => f.files.set(path.join(f.root, "control.json"), json({ auto: false, request: "stop" }))],
  ["task/source identity", f => f.files.set(path.join(f.root, "task.json"), json({ taskId: TASK, changed: true }))],
  ["received historical metadata", f => f.files.set(path.join(f.old, "meta.json"), json({ status: "received", changed: true }))],
  ["received historical timer", f => f.files.set(path.join(f.root, "service/timers", `${OLD}.json`), json({ ended: "answered", changed: true }))],
  ["unknown current namespace", f => f.dirs.get(f.next).push("answer.txt")],
  ["unknown calls namespace", f => f.dirs.get(f.callsRoot).push(".unknown")],
  ["request shape", f => { const value = JSON.parse(f.files.get(f.stateFile)); value.requestShape = "paths"; f.files.set(f.stateFile, json(value)); }],
  ["position", f => { const value = JSON.parse(f.files.get(f.stateFile)); value.position.stageId = "other_stage"; f.files.set(f.stateFile, json(value)); }],
  ["candidate metadata afterToolRound", f => f.files.set(path.join(f.next, "meta.json"), json({ ...f.meta("sent"), plan: { purpose: "stage", afterToolRound: NEXT } }))],
  ["candidate metadata continuation", f => f.files.set(path.join(f.next, "meta.json"), json({ ...f.meta("sent"), plan: { purpose: "continuation" } }))],
  ["old note rewriting", f => { const value = JSON.parse(f.files.get(f.stateFile)); value.pendingNotes[0].text += "changed"; f.files.set(f.stateFile, json(value)); }],
  ["arbitrary note append", f => { const value = JSON.parse(f.files.get(f.stateFile)); value.pendingNotes.push({ kind: "other", text: "not a producer note", at: iso(-2000) }); f.files.set(f.stateFile, json(value)); }],
];
for (const [name, mutate] of mutations) test(`a legal handoff cannot conceal changed ${name}`, async () => {
  const f = fixture(); await assert.rejects(f.observe(() => f.sample(() => { f.transition("sent"); mutate(f); })), { code: "BOUNDARY_CHANGED" }); assert.equal(f.counts.samples, 1);
});
test("all end checks run: a legal state change cannot hide a late final config change", async () => {
  const f = fixture(); let changed = false;
  await assert.rejects(f.observe(() => f.sample(() => { f.transition(); f.onRead(target => { if (!changed && target === f.stateFile) { changed = true; f.files.set(path.join(f.dir, "run.json"), json({ late: true })); } }); })), { code: "BOUNDARY_CHANGED" });
  assert.equal(f.counts.samples, 1);
});

for (const [name, mutate] of [
  ["received history", f => f.files.set(path.join(f.old, "meta.json"), json({ status: "received", changed: true }))],
  ["control", f => f.files.set(path.join(f.root, "control.json"), json({ auto: true, request: "none", changed: true }))],
  ["candidate sent rollback", f => f.files.set(path.join(f.next, "meta.json"), json(f.meta("prepared")))],
  ["first timer deletion", f => f.files.delete(path.join(f.root, "service/timers", `${NEXT}.json`))],
  ["first timer extension", f => f.files.set(path.join(f.root, "service/timers", `${NEXT}.json`), json({ ...f.timer(), extensions: [{}] }))],
  ["candidate inputs", f => f.files.set(path.join(f.next, "inputs.json"), json({ ...f.input, changed: true }))],
  ["candidate plan", f => { const value = JSON.parse(f.files.get(f.stateFile)); value.openCall.plan = { purpose: "continuation" }; f.files.set(f.stateFile, json(value)); }],
  ["observed candidate namespace deletion", f => { f.dirs.set(f.next, f.dirs.get(f.next).filter(name => name !== "request.md")); }],
]) test(`the next attempt cannot rebaseline changed ${name}`, async () => {
  const f = fixture(); await assert.rejects(f.observe(async () => {
    if (!f.counts.samples) return f.sample(() => f.transition("sent"));
    mutate(f); return f.sample();
  }), { code: "BOUNDARY_CHANGED" }); assert.equal(f.counts.samples, 2);
});

test("same error code/public diagnostic or a foreign brand cannot manufacture a read witness", async () => {
  const f = fixture(), foreign = createBoundaryWitnessStore(); let calls = 0;
  const forged = foreign.remember(Object.assign(error("BOUNDARY_CHANGED"), { boundaryChanges: [{ kind: "dynamic-file", locator: "task/run/state.json" }] }), { complete: true });
  await assert.rejects(f.observe(async () => { calls++; throw forged; }), value => value === forged); assert.equal(calls, 1);
});
test("three consecutive legitimate preparation transitions exhaust exactly three samples, never a fourth", async () => {
  const f = fixture(), phases = ["metadata", "prepared", "sent"];
  await assert.rejects(f.observe(() => f.sample(() => f.transition(phases[f.counts.samples - 1]))), { code: "BOUNDARY_CHANGED" });
  assert.equal(f.counts.samples, PREPARATION_SAMPLE_LIMITS.attempts);
  assert.equal(JSON.parse(f.files.get(path.join(f.next, "meta.json"))).status, "sent");
});
test("a stable third complete sample succeeds after two legitimate preparation transitions", async () => {
  const f = fixture(), phases = ["metadata", "prepared"];
  const result = await f.observe(() => f.sample(f.counts.samples < phases.length ? () => f.transition(phases[f.counts.samples - 1]) : null));
  assert.equal(f.counts.samples, PREPARATION_SAMPLE_LIMITS.attempts);
  assert.equal(result.snapshot.openCall.callId, NEXT);
});
test("a slow failed first sample cannot buy another read beyond the cumulative wall limit", async () => {
  const f = fixture(); let clock = NOW, samples = 0;
  await assert.rejects(resamplePreparationBoundary(async () => { samples++; clock += PREPARATION_SAMPLE_LIMITS.wallMs; return f.sample(() => f.transition()); }, { witnessOf: f.store.read, now: () => clock }), { code: "BOUNDARY_CHANGED" });
  assert.equal(samples, 1);
});
test("a slow stable retry is discarded at the cumulative wall limit without a third read", async () => {
  const f = fixture(); let clock = NOW;
  await assert.rejects(resamplePreparationBoundary(async () => {
    if (!f.counts.samples) return f.sample(() => f.transition());
    const result = await f.sample(); clock += PREPARATION_SAMPLE_LIMITS.wallMs; return result;
  }, { witnessOf: f.store.read, now: () => clock }), { code: "BOUNDARY_CHANGED" });
  assert.equal(f.counts.samples, 2);
});
test("abort during an awaited stable sample is checked before returning or adding any read", async () => {
  const f = fixture(), controller = new AbortController(); let samples = 0;
  await assert.rejects(resamplePreparationBoundary(async () => { samples++; const result = await f.sample(); controller.abort(); return result; }, { witnessOf: f.store.read, signal: controller.signal }), { code: "AUTO_CODEX_INTERRUPTED" });
  assert.equal(samples, 1);
});
test("production Auto binds full facts+inspection inside the observation-only sampler and projects only branded diagnostics", () => {
  assert.match(autoSource, /const snap = async[^\n]+resamplePreparationBoundary\(async/);
  assert.match(autoSource, /witnessOf: readBoundaryPreparationWitness, signal: externalSignal/);
  assert.match(autoSource, /const boundaryChanges = readBoundaryPreparationWitness\(error\)\?\.changes/);
  assert.equal(/claim\(|launch\(|publish\(|writeFile|readFile/.test(declaredLimitNote.toString()), false);
});
