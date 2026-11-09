// Pure neutral DTOs and injected mechanical interfaces only. No Native, HTTP,
// real task, author transcript or scientific execution. The final sampler cases
// use only owned temporary neutral receipt files, never a research task.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const blindRoot = process.env.AP_BLIND_HARNESS_UNDER_TEST ? path.resolve(process.env.AP_BLIND_HARNESS_UNDER_TEST)
  : fileURLToPath(new URL("../../../tools/lightweight/blind/", import.meta.url));
const adapter = await import(pathToFileURL(path.join(blindRoot, "auto-codex.mjs")).href);
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- deliberately malformed neutral DTOs exercise the public validator
type Json = Record<string, any>;
const hash = (c: string) => c.repeat(64);
const root = path.resolve(path.parse(process.cwd()).root, "neutral-supervised-auto-fixture");
const task = "lw-00000000-0000-4000-8000-000000000001";
const reference = (name: string, c: string) => ({ file: path.join(root, name), sha256: hash(c) });
const clone = <T>(value: T): T => structuredClone(value);

function fixture(): Json {
  const config = { schemaVersion: adapter.AUTO_CODEX_SCHEMA, mode: "supervised", run: path.join(root, "run"), instance: path.join(root, "instance"), task,
    epoch: 2, operationId: "neutral-supervised-e2", adapterRoot: path.join(root, "adapter"), adapterFingerprint: hash("a"), driverSha256: hash("b"),
    nodeSha256: hash("c"), runSha256: hash("d"), prepare: reference("prepare.json", "e"), profile: reference("profile.json", "f"),
    releaseFingerprint: hash("1"), commit: "2".repeat(40), predecessor: reference("old-stopped.json", "3"),
    supervision: reference("supervision.json", "4"), idleTimeoutMs: 5400000 };
  const source = { kind: "linked", inheritedPrefix: ["reference_intake"], identitySha256: hash("5"), linkIntentSha256: hash("6"), inheritanceSha256: hash("7") };
  const budget = { schemaVersion: 1, requestLimit: 24, roundCap: 8, modelId: "blind-relay/neutral", extraNeutralBudget: { known: null } };
  const head = { records: 17, sha256: hash("8"), runSha256: config.runSha256 };
  const marker = { action: "auto-on", seq: 3, accepted: true };
  const permit = { schemaVersion: adapter.AUTO_CODEX_SUPERVISION_SCHEMA, kind: "provider-busy-retry-continuation", run: config.run, task, epoch: 2,
    predecessor: config.predecessor, previousAdapter: { fingerprint: hash("9"), driverSha256: hash("0"), nodeSha256: config.nodeSha256 },
    currentAdapter: { fingerprint: config.adapterFingerprint, driverSha256: config.driverSha256, nodeSha256: config.nodeSha256 }, head, source, budget,
    retry: { req: "req-0002", proof: { file: path.join(config.run, "state/req-0002/codex.provider-busy.retry.json"), sha256: hash("a") } }, autoOn: { seq: 3 } };
  const previous = { schemaVersion: adapter.AUTO_CODEX_SCHEMA, operationId: "old-neutral", kind: "stopped", mode: "initial", passedUnattended: false,
    errorCode: "AUTO_CODEX_AUTHOR_FAILED_OR_INTERRUPTED",
    task, epoch: 1, autoControl: marker, pins: { adapterFingerprint: permit.previousAdapter.fingerprint, driverSha256: permit.previousAdapter.driverSha256,
      nodeSha256: config.nodeSha256, runSha256: config.runSha256, prepare: config.prepare, profile: config.profile, releaseFingerprint: config.releaseFingerprint, commit: config.commit },
    finalBoundary: { source, budget, openCallId: "call-00000000-0000-4000-8000-000000000002", deliveredPrefix: ["reference_intake"],
      requests: [{ label: "req-0001", state: "audited" }, { label: "req-0002", state: "dispatched" }] } };
  const current = { head, source, budget, epoch: 1, auto: true, controlRequest: "none", stop: false, lock: false, intents: false, stopped: false, historyFailure: false,
    deliveredPrefix: ["reference_intake", "source_resolution_digest"], requests: [{ label: "req-0001", state: "audited", claims: 1 }, { label: "req-0002", state: "audited", claims: 1 }] };
  const chain = [{ seq: 3, kind: "operator_input", inputKind: "auto_on", control: { action: "auto-on", task, accepted: true, method: "POST",
    path: `/api/v4/lightweight/tasks/${task}/auto`, body: { enabled: true }, releaseHeader: config.releaseFingerprint } }];
  const busyRetry = { qualified: true, eligibleContinuationOnly: true, passedUnattended: false, reference: permit.retry.proof,
    recordDir: path.join(config.run, "state/req-0002/codex-provider-busy-retry-0001"),
    proof: { schemaVersion: "lightweight-codex-provider-busy-retry-proof-v1", classification: "reserved_launched_provider_capacity_zero_response", taskId: task,
      label: "req-0002", callId: "call-00000000-0000-4000-8000-000000000002", originalLaunchPassed: false, originalFailureRetained: true, maxRetries: 1, retryAttempt: 1,
      authorMutationAuthorized: false, passedUnattended: false, deadlineExtended: false, zeroResponse: { assistantItems: 0, reasoningItems: 0, toolItems: 0 } } };
  const strictAudit = { verdict: { clean: true, contaminated: false, exactlyOneAuthor: true, delivered: true }, findingCodes: [],
    coverage: { wholeInitialInputObserved: true, evidenceOfWholeReading: null }, delivered: { engineStatus: "received", engineByteIdentical: true } };
  return Object.fromEntries(Object.entries({ config, permit, previous, current, marker, chain, busyRetry, strictAudit }).map(([key, value]) => [key, clone(value)]));
}

test("the explicit permit binds a stopped predecessor and a clean separate response, not a rotation", () => {
  const f = fixture();
  assert.equal(adapter.validateAutoConfig(f.config), f.config);
  assert.equal(adapter.validateAutoSupervisionPermit(f.permit), f.permit);
  assert.equal(adapter.validateSupervisedPredecessor(f.config, f), f.previous);
});

const refused: [string, (f: Json) => void][] = [
  ["extra permit prose", f => { f.permit.operatorSolution = "Neutral unwanted field"; }],
  ["wrong permit schema", f => { f.permit.schemaVersion = "unknown"; }],
  ["wrong permit kind", f => { f.permit.kind = "general-recovery"; }],
  ["missing current revision", f => { delete f.permit.currentAdapter; }],
  ["different adapter revision", f => { f.permit.currentAdapter.driverSha256 = hash("1"); }],
  ["different old revision", f => { f.permit.previousAdapter.driverSha256 = hash("1"); }],
  ["unbound proof path", f => { f.permit.retry.proof.file = path.join(root, "another.json"); }],
  ["unbound proof sha", f => { f.busyRetry.reference.sha256 = hash("2"); }],
  ["unbound predecessor", f => { f.permit.predecessor.sha256 = hash("2"); }],
  ["wrong request", f => { f.permit.retry.req = "req-0003"; }],
  ["wrong head", f => { f.current.head.sha256 = hash("2"); }],
  ["source replacement", f => { f.current.source.identitySha256 = hash("2"); }],
  ["prior source missing", f => { delete f.previous.finalBoundary.source; }],
  ["budget change", f => { f.current.budget.requestLimit = 25; }],
  ["unknown budget field change", f => { f.current.budget.hidden = undefined; }],
  ["mutable budget envelope", f => { f.permit.budget.auto = true; }],
  ["not a stopped predecessor", f => { f.previous.kind = "rotation"; }],
  ["another stopped error", f => { f.previous.errorCode = "AUTO_CODEX_INTERRUPTED"; }],
  ["another stopped engine call", f => { f.previous.finalBoundary.openCallId = "call-00000000-0000-4000-8000-000000000003"; }],
  ["previous unattended claim", f => { f.previous.passedUnattended = true; }],
  ["old report already supervised", f => { f.previous.supervision = f.config.supervision; }],
  ["auto-on marker changed", f => { f.marker.seq = 4; }],
  ["auto-on unchained", f => { f.chain = []; }],
  ["auto-on refused", f => { f.chain[0].control.accepted = false; }],
  ["auto off", f => { f.current.auto = false; }],
  ["pause pending", f => { f.current.controlRequest = "pause"; }],
  ["another failure", f => { f.current.historyFailure = true; }],
  ["another dispatched request", f => { f.current.requests.push({ label: "req-0003", state: "dispatched" }); }],
  ["retry merely published", f => { f.current.requests[1].state = "published"; }],
  ["ordinary abandoned attempt", f => { f.current.requests[1].abandonedAttempts = 1; }],
  ["raw abandoned attempt", f => { f.current.requests[1].abandoned = [{}]; }],
  ["proof not eligible", f => { f.busyRetry.eligibleContinuationOnly = false; }],
  ["failed original removed", f => { f.busyRetry.proof.originalFailureRetained = false; }],
  ["original promoted", f => { f.busyRetry.proof.originalLaunchPassed = true; }],
  ["second retry", f => { f.busyRetry.proof.retryAttempt = 2; }],
  ["deadline extended", f => { f.busyRetry.proof.deadlineExtended = true; }],
  ["assistant response", f => { f.busyRetry.proof.zeroResponse.assistantItems = 1; }],
  ["reasoning response", f => { f.busyRetry.proof.zeroResponse.reasoningItems = 1; }],
  ["tool response", f => { f.busyRetry.proof.zeroResponse.toolItems = 1; }],
  ["original launch directory reused", f => { f.busyRetry.recordDir = path.join(f.config.run, "state/req-0002/codex-launch"); }],
  ["strict finding", f => { f.strictAudit.findingCodes = ["neutral_unresolved"]; }],
  ["missing full input", f => { f.strictAudit.coverage.wholeInitialInputObserved = false; }],
  ["engine bytes differ", f => { f.strictAudit.delivered.engineByteIdentical = false; }],
];
for (const [name, mutate] of refused) test(`supervision refuses ${name}`, () => {
  const f = fixture(); mutate(f);
  assert.throws(() => adapter.validateSupervisedPredecessor(f.config, f));
});

test("ordinary initial and rotation schemas do not gain a recovery permit", () => {
  const f = fixture(), initial: Json = { ...f.config, mode: "initial" };
  delete initial.predecessor; delete initial.supervision;
  assert.equal(adapter.validateAutoConfig(initial), initial);
  assert.throws(() => adapter.validateAutoConfig({ ...initial, supervision: f.config.supervision }));
  assert.throws(() => adapter.validateAutoConfig({ ...f.config, supervision: undefined }));
  assert.equal(adapter.validateAutoConfig({ ...f.config, mode: "rotation", supervision: undefined }).mode, "rotation");
});

test("a later rotation must preserve the exact intervention reference and false unattended verdict", () => {
  const f = fixture(), previous = { supervision: f.config.supervision, operationalContinuation: true, passedUnattended: false };
  assert.equal(adapter.validateAutoRotationSupervision(previous, { ...f.config, mode: "rotation" }), previous);
  assert.throws(() => adapter.validateAutoRotationSupervision(previous, { ...f.config, supervision: undefined }));
  assert.throws(() => adapter.validateAutoRotationSupervision({ ...previous, passedUnattended: true }, f.config));
  assert.throws(() => adapter.validateAutoRotationSupervision({ ...previous, supervision: reference("other.json", "4") }, f.config));
  assert.throws(() => adapter.validateAutoRotationSupervision({}, f.config));
  assert.doesNotThrow(() => adapter.validateAutoRotationSupervision({}, { ...f.config, supervision: undefined }));
});

function fakeApi(f: Json, final: Json, stageCount = 25): Json {
  const current = { ...clone(f.current), machineKind: "flow_complete", machineReason: null, activity: null, openCallId: null,
    actions: [], deliveredCount: stageCount, stageCount, fresh: false };
  const calls: string[] = [];
  return { calls, prepare: async () => { calls.push("prepare"); }, acquire: async () => { calls.push("acquire"); }, snapshot: async () => current,
    predecessor: async () => f.previous, begin: async () => { calls.push("begin"); }, deployment: async () => { calls.push("deployment"); },
    finalAudit: async () => final, checkpoint: async () => current, stoppedCheckpoint: async () => current,
    finish: async (report: Json) => { calls.push("finish"); assert.equal(report.passedUnattended, false); }, release: async () => { calls.push("release"); },
    autoOn: async () => { throw new Error("A supervised continuation must not send another Auto-on"); } };
}

test("all-25 operational completion retains the failed strict final and never claims unattended pass", async () => {
  const f = fixture(), api = fakeApi(f, { passed: false, operationalContinuationComplete: true });
  const report = await adapter.runAutoCodex(f.config, { api });
  assert.equal(report.kind, "complete"); assert.equal(report.passedUnattended, false);
  assert.equal(report.operationalContinuation, true); assert.deepEqual(report.supervision, f.config.supervision);
  assert.equal(report.finalAudit.passed, false); assert.equal(report.scientificQualityEstablished, false);
  assert.deepEqual(api.calls, ["prepare", "acquire", "begin", "deployment", "finish", "release"]);
});

for (const [name, final, stages] of [
  ["strict historical pass", { passed: true, operationalContinuationComplete: true }, 25],
  ["incomplete operational audit", { passed: false, operationalContinuationComplete: false }, 25],
  ["less than 25-stage completion", { passed: false, operationalContinuationComplete: true }, 24],
] as const) test(`supervised final rejects ${name}`, async () => {
  const f = fixture(), report = await adapter.runAutoCodex(f.config, { api: fakeApi(f, final, stages) });
  assert.equal(report.kind, "stopped"); assert.equal(report.passedUnattended, false);
});

test("ordinary rotation cannot use an operational flag in place of a strict final", async () => {
  const f = fixture(), config: Json = { ...f.config, mode: "rotation" }; delete config.supervision;
  const report = await adapter.runAutoCodex(config, { api: fakeApi(f, { passed: false, operationalContinuationComplete: true }) });
  assert.equal(report.kind, "stopped"); assert.equal(report.supervision, undefined);
});

test("stop and unresolved-history decisions remain stops even for a supervised caller", () => {
  const f = fixture(), current = { ...f.current, machineKind: "executing", actions: [], activity: "model_call" };
  assert.equal(adapter.decideAuto({ ...current, stop: true }).action, "stop");
  assert.equal(adapter.decideAuto({ ...current, historyFailure: true }).action, "stop");
});

function aggregateFixture(): Json {
  const f = fixture(), priorPermit = clone(f.permit), priorRetry = clone(f.busyRetry), priorAudit = clone(f.strictAudit);
  const priorSupervision = clone(f.config.supervision);
  f.config.epoch = 3; f.config.operationId = "neutral-supervised-e3";
  f.config.predecessor = reference("second-stopped.json", "5"); f.config.supervision = reference("aggregate.json", "6");
  f.permit.schemaVersion = adapter.AUTO_CODEX_AGGREGATE_SUPERVISION_SCHEMA;
  f.permit.epoch = 3; f.permit.predecessor = clone(f.config.predecessor);
  f.permit.previousAdapter = clone(priorPermit.currentAdapter);
  f.permit.priorSupervision = priorSupervision; f.permit.additionalRetries = [clone(priorPermit.retry)];
  f.permit.retry = { req: "req-0023", proof: { file: path.join(f.config.run, "state/req-0023/codex.provider-busy.retry.json"), sha256: hash("b") } };
  f.previous.epoch = 2; f.previous.mode = "supervised"; f.previous.supervision = priorSupervision;
  f.previous.operationalContinuation = true;
  f.previous.pins.adapterFingerprint = f.permit.previousAdapter.fingerprint;
  f.previous.pins.driverSha256 = f.permit.previousAdapter.driverSha256;
  f.previous.finalBoundary.openCallId = "call-00000000-0000-4000-8000-000000000023";
  f.previous.finalBoundary.requests[1].state = "audited";
  f.previous.finalBoundary.requests.push({ label: "req-0023", state: "dispatched" });
  f.current.epoch = 2; f.current.requests.push({ label: "req-0023", state: "audited", claims: 1 });
  f.busyRetry.reference = clone(f.permit.retry.proof);
  f.busyRetry.recordDir = path.join(f.config.run, "state/req-0023/codex-provider-busy-retry-0001");
  f.busyRetry.proof.label = "req-0023"; f.busyRetry.proof.callId = f.previous.finalBoundary.openCallId;
  f.priorPermit = priorPermit;
  f.retryReplays = [{ req: "req-0002", busyRetry: priorRetry, strictAudit: priorAudit },
    { req: "req-0023", busyRetry: f.busyRetry, strictAudit: f.strictAudit }];
  return f;
}

test("a second distinct-call retry preserves the full pinned earlier permission and every strict audit", () => {
  const f = aggregateFixture();
  assert.equal(adapter.validateAutoSupervisionPermit(f.permit), f.permit);
  assert.equal(adapter.validateAutoSupervisionLineage(f.permit, f.priorPermit), f.permit);
  assert.deepEqual(adapter.autoSupervisionRetries(f.permit).map((row: Json) => row.req), ["req-0002", "req-0023"]);
  assert.deepEqual(adapter.validateSupervisedRetrySet({ permit: f.permit, requests: f.current.requests, replays: f.retryReplays }), ["req-0002", "req-0023"]);
  assert.equal(adapter.validateSupervisedPredecessor(f.config, f), f.previous);
  assert.equal(adapter.supervisedBusyHistoryEligible(f.current.requests[1], f.retryReplays[0].busyRetry, f.permit, f.retryReplays[0].strictAudit), true);
});

const aggregateRefused: [string, (f: Json) => void][] = [
  ["unversioned aggregate fields", f => { f.permit.schemaVersion = adapter.AUTO_CODEX_SUPERVISION_SCHEMA; }],
  ["missing prior reference", f => { delete f.permit.priorSupervision; }],
  ["unread prior permit", f => { f.priorPermit = null; }],
  ["renamed predecessor intervention", f => { f.previous.supervision = reference("wrong.json", "6"); }],
  ["previous no longer marked operational", f => { f.previous.operationalContinuation = false; }],
  ["prior request dropped", f => { f.permit.additionalRetries = []; }],
  ["prior reference replaced", f => { f.permit.additionalRetries[0].proof.sha256 = hash("c"); }],
  ["extra unapproved prior request", f => { f.permit.additionalRetries.push({ req: "req-0004", proof: { file: path.join(f.config.run, "state/req-0004/codex.provider-busy.retry.json"), sha256: hash("c") } }); }],
  ["duplicate request", f => { f.permit.additionalRetries.push(clone(f.permit.additionalRetries[0])); }],
  ["same request recovered twice", f => { f.permit.retry = clone(f.permit.additionalRetries[0]); }],
  ["duplicate proof digest", f => { f.permit.retry.proof.sha256 = f.permit.additionalRetries[0].proof.sha256; }],
  ["prior adapter changed", f => { f.priorPermit.currentAdapter.driverSha256 = hash("0"); }],
  ["prior source changed", f => { f.priorPermit.source.identitySha256 = hash("0"); }],
  ["prior budget changed", f => { f.priorPermit.budget.requestLimit = 100; }],
  ["prior Auto-on changed", f => { f.priorPermit.autoOn.seq = 100; }],
  ["prior epoch advanced", f => { f.priorPermit.epoch = f.permit.epoch; }],
  ["prior task changed", f => { f.priorPermit.task = "lw-00000000-0000-4000-8000-000000000002"; }],
  ["old strict audit now fails", f => { f.retryReplays[0].strictAudit.findingCodes = ["neutral-finding"]; }],
  ["old answer bytes differ", f => { f.retryReplays[0].strictAudit.delivered.engineByteIdentical = false; }],
  ["old failure not retained", f => { f.retryReplays[0].busyRetry.proof.originalFailureRetained = false; }],
  ["old recovery not eligible", f => { f.retryReplays[0].busyRetry.eligibleContinuationOnly = false; }],
  ["old recovery never audited", f => { f.current.requests[1].state = "published"; }],
  ["previous old request still dispatched", f => { f.previous.finalBoundary.requests[1].state = "dispatched"; }],
  ["missing prior replay", f => { f.retryReplays.shift(); }],
  ["duplicate replay", f => { f.retryReplays.push(clone(f.retryReplays[0])); }],
  ["same underlying app call", f => { f.retryReplays[0].busyRetry.proof.callId = f.busyRetry.proof.callId; }],
  ["old retry repeated", f => { f.retryReplays[0].busyRetry.proof.retryAttempt = 2; }],
  ["old deadline extended", f => { f.retryReplays[0].busyRetry.proof.deadlineExtended = true; }],
  ["new retry not clean", f => { f.strictAudit.verdict.clean = false; }],
  ["hard budget substituted for busy stop", f => { f.previous.errorCode = "AUTO_CODEX_TECHNICAL_PAUSE"; }],
  ["old supervision shed", f => { delete f.previous.supervision; }],
];
for (const [name, mutate] of aggregateRefused) test(`aggregate supervision refuses ${name}`, () => {
  const f = aggregateFixture(); mutate(f); assert.throws(() => adapter.validateSupervisedPredecessor(f.config, f));
});

test("aggregate cardinality is bounded at 64 distinct requests, not an automatic retry loop", () => {
  const f = aggregateFixture();
  f.permit.additionalRetries = Array.from({ length: 63 }, (_, index) => {
    const req = `req-${String(index + 100).padStart(4, "0")}`;
    return { req, proof: { file: path.join(f.config.run, "state", req, "codex.provider-busy.retry.json"), sha256: (index + 100).toString(16).padStart(64, "0") } };
  });
  assert.equal(adapter.validateAutoSupervisionPermit(f.permit), f.permit);
  f.permit.additionalRetries.push({ req: "req-9999", proof: { file: path.join(f.config.run, "state/req-9999/codex.provider-busy.retry.json"), sha256: hash("e") } });
  assert.throws(() => adapter.validateAutoSupervisionPermit(f.permit));
});

test("v2 rotation retains its aggregate pin and all-25 completion remains supervised", async () => {
  const f = aggregateFixture(), previous = { supervision: f.config.supervision, operationalContinuation: true, passedUnattended: false };
  assert.equal(adapter.validateAutoRotationSupervision(previous, { ...f.config, mode: "rotation" }), previous);
  assert.throws(() => adapter.validateAutoRotationSupervision(previous, { ...f.config, supervision: f.permit.priorSupervision }));
  const report = await adapter.runAutoCodex(f.config, { api: fakeApi(f, { passed: false, operationalContinuationComplete: true }) });
  assert.equal(report.kind, "complete"); assert.equal(report.passedUnattended, false);
  assert.equal(report.finalAudit.passed, false); assert.deepEqual(report.supervision, f.config.supervision);
});

const checkpoint = await import(pathToFileURL(path.join(blindRoot, "codexCheckpointTransition.mjs")).href);
const checkpointRaw = (v: unknown) => Buffer.from(JSON.stringify(v)+'\n'), checkpointSha = (b: Buffer) => createHash('sha256').update(b).digest('hex'), checkpointH = (c: string) => c.repeat(64);
const hardTask = 'lw-00000000-0000-4000-8000-000000000001';
const checkpointIds = [1,2,3].map(n => `call-00000000-0000-4000-8000-${String(n).padStart(12,'0')}`);
const checkpointStages = Array.from({length:25},(_,i)=>`stage_${String(i+1).padStart(2,'0')}`);
const checkpointT0='2026-01-01T00:01:00.000Z', checkpointT1='2026-01-01T00:01:01.000Z', checkpointT2='2026-01-01T00:01:02.000Z', checkpointT3='2026-01-01T00:01:03.000Z', checkpointT4='2026-01-01T00:01:04.000Z';
const checkpointNorm = (c: Json) => Object.fromEntries(Object.entries(c).filter(([k])=>!['auto','request','updatedAt'].includes(k)));
function hardFixture({pointer=true,status='sent',anchor=false,executionStatus}: {pointer?:boolean;status?:string;anchor?:boolean;executionStatus?:string}={}): Json {
  const instance=path.resolve('neutral-hard-instance'),run=path.resolve('neutral-hard-run'),relay=path.resolve('neutral-hard-relay');
  const taskRoot=path.join(instance,'app-data/lightweight/tasks',hardTask), evidenceDirectory=path.join(run,'checkpoints/neutral-01');
  const beforeControl={schemaVersion:1,auto:true,request:'none',updatedAt:checkpointT0,requestLimit:2,roundCap:8,modelId:'neutral-relay',stopAfterStageId:checkpointStages[20],costLimit:null,timeLimitMs:null};
  const originalControl={...beforeControl,auto:false},heldControl={...beforeControl,auto:false,updatedAt:checkpointT1},afterControl={...heldControl,requestLimit:4,updatedAt:checkpointT2};
  const newPointer={callId:checkpointIds[2],stageId:checkpointStages[18],plan:{purpose:'stage'}},oldPointer=pointer ? newPointer : null;
  const beforeState={schemaVersion:1,updatedAt:checkpointT0,requestShape:'full',pendingNotes:[],position:{stageId:checkpointStages[18],inherited:checkpointStages.slice(0,16),delivered:checkpointStages.slice(16,18)},
    openCall:oldPointer,machine:{kind:'technical_pause',cause:'hard_budget',exits:['adjust_budget'],saved:[],detail:'Neutral cap is reached.'}};
  const afterState={...beforeState,updatedAt:checkpointT4,openCall:newPointer,machine:{kind:'executing',activity:'model_call'}};
  const identity={schemaVersion:1,taskId:hardTask,createdReleaseFingerprint:checkpointH('1'),flowId:'autophysicist-lightweight'};
  const source: Json={kind:'linked',inheritedPrefix:checkpointStages.slice(0,16),identitySha256:checkpointSha(checkpointRaw(identity)),linkIntentSha256:checkpointH('a'),inheritanceSha256:checkpointH('b')};
  const runtime={source,modelId:beforeControl.modelId,deployedRelease:checkpointH('1'),profileSha256:checkpointH('2'),executableSha256:checkpointH('3'),instructionSha256:checkpointH('4'),toolLimitsSha256:checkpointH('5'),
    callTimeoutMs:5400000,inputLimitTokens:210000,planningReserveTokens:48400};
  const firstRequest=Buffer.from('Neutral original request.\n'),firstInputs={callId:checkpointIds[0],stageId:checkpointStages[16]},
    firstMeta={callId:checkpointIds[0],stageId:checkpointStages[16],status:'received',channel:'api',model:{id:beforeControl.modelId}};
  const firstCaptureProof={source:{taskId:hardTask,control:{sha256:checkpointSha(checkpointRaw(originalControl))},identity:{sha256:checkpointSha(checkpointRaw(identity))}}};
  const firstBinding={passed:true,checks:{codexFirstRequestBound:true},codexStageBinding:{captureProof:{sha256:checkpointSha(checkpointRaw(firstCaptureProof))},
    actual:{taskId:hardTask,callId:checkpointIds[0],actual:{bytes:firstRequest.length,sha256:checkpointSha(firstRequest)}}}};
  const retainedExecutionRaw=checkpointRaw({schemaVersion:1,execId:'neutral-failed-execution',status:executionStatus ?? 'failed'});
  const beforeHistory={calls:[{callId:checkpointIds[0],status:'received',files:{request:checkpointSha(firstRequest),inputs:checkpointSha(checkpointRaw(firstInputs)),meta:checkpointSha(checkpointRaw(firstMeta)),answer:checkpointH('6'),timer:checkpointH('7')}},
    {callId:checkpointIds[1],status:'received',files:{request:checkpointH('8'),inputs:checkpointH('9'),meta:checkpointH('a'),answer:checkpointH('b'),timer:checkpointH('c')}}],
    executions:[{execId:'neutral-failed-execution',status:executionStatus ?? 'failed',recordSha256:executionStatus===undefined?checkpointH('d'):checkpointSha(retainedExecutionRaw)}],counters:{engineSent:2,received:2,executions:1,physicalNative:3}};
  const newRequest=Buffer.from('Neutral new app request, original objective not analyzed.\n');
  const newMeta={schemaVersion:1,callId:checkpointIds[2],stageId:checkpointStages[18],plan:{purpose:'stage'},status,channel:'api',model:{id:beforeControl.modelId},releaseFingerprint:checkpointH('1'),preparedAt:checkpointT3,
    ...(status==='sent'?{sentWith:{releaseFingerprint:checkpointH('1'),at:checkpointT3}}:{})};
  const statusBudget=(control: Json,used: number,reached: boolean,at: string)=>({schemaVersion:1,at,stageId:checkpointStages[18],requests:{limit:control.requestLimit,used,knownUsed:used,applies:true,reason:null,reached}});
  const beforeBudget=statusBudget(beforeControl,2,true,checkpointT0),afterBudget=statusBudget(afterControl,status==='sent'?3:2,false,checkpointT4);
  const newInputs={schemaVersion:1,callId:checkpointIds[2],stageId:checkpointStages[18],budget:statusBudget(afterControl,2,false,checkpointT2),entries:[]};
  const newTimer=status==='sent'?{schemaVersion:1,callId:checkpointIds[2],startedAt:checkpointT4,deadlineAt:new Date(Date.parse(checkpointT4)+5400000).toISOString(),timeoutMs:5400000,extensions:[],endedAt:null,ended:null}:null;
  const newRelay=status==='sent'?{id:'neutral-relay-id',relayModel:'neutral-relay',requestedModel:'neutral-relay',request:{messages:[{role:'user',content:newRequest.toString('utf8')}]}}:null;
  const afterHistory={...beforeHistory,calls:[...beforeHistory.calls,{callId:checkpointIds[2],status,files:{request:checkpointSha(newRequest),inputs:checkpointSha(checkpointRaw(newInputs)),meta:checkpointSha(checkpointRaw(newMeta)),answer:null,timer:status==='sent'?checkpointSha(checkpointRaw(newTimer)):null}}],
    counters:{...beforeHistory.counters,engineSent:status==='sent'?3:2}};
  const roots=Object.fromEntries([['task',taskRoot],['harness',run],['relay',relay]].map(([scope,p])=>[scope,{path:p,canonicalPath:p,plain:true}]));
  const beforeInventory={schemaVersion:'lightweight-hard-checkpoint-inventory-v1',physicalRoots:roots,callIds:checkpointIds.slice(0,2),harnessCallIds:checkpointIds.slice(0,2),relayCallIds:checkpointIds.slice(0,2),
    reservedCallIds:checkpointIds.slice(0,2),activeCallIds:[],activeExecutionIds:[],unprepared:checkpoint.hardCheckpointAbsentFiles(oldPointer)};
  const afterInventory={...beforeInventory,callIds:checkpointIds,relayCallIds:status==='sent'?checkpointIds:checkpointIds.slice(0,2),activeCallIds:[checkpointIds[2]],
    unprepared:checkpoint.hardCheckpointAbsentFiles(newPointer).map((row: Json)=>({...row,exists:row.file.endsWith('/meta.json')||row.file.endsWith('/request.md')||row.file.endsWith('/inputs.json')
      ||row.file.endsWith('/records-summary.md')||row.file.startsWith('service/timers/')&&status==='sent'}))};
  const beforeHead={records:10,sha256:checkpointH('9'),runSha256:checkpointH('8')};
  const checkpointReport={schemaVersion:'lightweight-auto-codex-v1',kind:'stopped',task:hardTask,epoch:2,passedUnattended:false,requests:[{clean:true,published:true,engineUptake:true}],
    errorCode:pointer?'AUTO_CODEX_SAMPLE_INTERRUPTED':'AUTO_CODEX_TECHNICAL_PAUSE',...(pointer?{errorPath:path.join(taskRoot,'control.json')}:{}),
    finalBoundary:pointer?{unreadable:true}:{head:beforeHead,machineKind:'technical_pause',openCallId:null,stageId:checkpointStages[18],auto:true,controlRequest:'none',budget:checkpointNorm(beforeControl),
      deliveredPrefix:checkpointStages.slice(0,18),requests:[{label:'req-0001',state:'audited'}]}};
  const firstBindingReference={file:path.join(run,'deployment/verify-first-call-original.json'),sha256:checkpointSha(checkpointRaw(firstBinding))};
  const chain: Json[]=[]; let last=beforeHead.sha256;
  const add=(value: Json)=>{const row: Json={seq:beforeHead.records+chain.length+1,previousSha256:last,...value};row.sha256=checkpointSha(checkpointRaw(row));last=row.sha256;chain.push(row);};
  if(anchor)add({kind:'recovery',action:'codex_historical_first_binding_anchor',evidence:{'deployment/verify-first-call-original.json':firstBindingReference.sha256}});
  for(const [inputKind,action,suffix,body]of[['auto_off','auto-off','auto',{enabled:false}],['exit','exit','exit',{exitId:'adjust_budget',requestLimit:4}]]) {
    const intent=`control-intents/intent-${action}.json`;
    add({kind:'operator_input',inputKind,evidence:{[intent]:checkpointH('e')},control:{action,task:hardTask,method:'POST',path:`/api/v4/lightweight/tasks/${hardTask}/${suffix}`,body,requestedAt:checkpointT2,
      releaseHeader:checkpointH('1'),status:202,accepted:true,intent,operatorEvents:action==='exit'?[{ref:`${hardTask}#21`,task:hardTask,line:21,lineSha256:checkpointH('f'),kind:'exit',exitId:'adjust_budget',stageId:checkpointStages[18]}]:[]}});
  }
  const afterHead={records:10+chain.length,sha256:last,runSha256:beforeHead.runSha256};
  const authority={schemaVersion:checkpoint.HARD_CHECKPOINT_AUTHORITY_SCHEMA,taskId:hardTask,reason:'hard-request-budget',requestLimitAfter:4,stopAfterStageIdAfter:checkpointStages[20],maxTransitions:1,
    authorMutationAuthorized:false,deadlineMutationAuthorized:false,counterResetAuthorized:false};
  const v={beforeControl,afterControl,heldControl,beforeState,afterState,heldState:beforeState,beforeIdentity:identity,afterIdentity:identity,beforeHistory,afterHistory,
    beforeRuntime:runtime,afterRuntime:runtime,beforeInventory,afterInventory,heldInventory:beforeInventory,beforeBudget,afterBudget,beforeRunConfig:null,afterRunConfig:null,
    originalControl,firstCaptureProof,firstBinding,firstInputs,firstMeta,checkpointReport,chain,authority,newInputs,newMeta,newTimer,newRelay};
  const bytes:Json={...Object.fromEntries(Object.entries(v).map(([k,value])=>[k,checkpointRaw(value)])),firstRequest,newRequest};
  return {bytes,stageIds:checkpointStages,expectedTaskId:hardTask,instance,run,relay,evidenceDirectory,beforeHead,afterHead,firstBindingReference,
    predecessor:{file:path.join(run,'auto/neutral-stopped.json'),sha256:checkpointSha(bytes.checkpointReport)},priorSupervision:null,
    ...(executionStatus===undefined?{}:{retainedExecutionRaw})};
}




const editCheckpoint=(f:Json,key:string,fn:(value:Json)=>void)=>{const value=JSON.parse(f.bytes[key].toString("utf8"));fn(value);f.bytes[key]=checkpointRaw(value);};

const retainedCheckpointStatuses = ["completed", "failed", "timed_out", "output_limit", "cancelled", "interrupted", "not_started", "start_failed"] as const;
test("M104 retained hard checkpoint preserves all canonical and explicit legacy terminal raw statuses", () => {
  for (const executionStatus of retainedCheckpointStatuses) {
    const f = hardFixture({ pointer: false, executionStatus }), original = Buffer.from(f.retainedExecutionRaw);
    const before = Object.fromEntries(Object.entries(f.bytes).map(([key, value]) => [key, checkpointSha(value as Buffer)]));
    const proof = checkpoint.hardBudgetCheckpointDraft(f);
    assert.equal(JSON.parse(original.toString("utf8")).status, executionStatus);
    assert.equal(JSON.parse(f.bytes.beforeHistory.toString("utf8")).executions[0].recordSha256, checkpointSha(original));
    assert.equal(JSON.parse(f.bytes.afterHistory.toString("utf8")).executions[0].status, executionStatus);
    assert.equal(proof.evidence.beforeHistory.sha256, checkpointSha(f.bytes.beforeHistory));
    assert.equal(proof.qualified, false); assert.equal(proof.launchAuthorized, false); assert.equal(proof.strictHistoricalVerdictsChanged, false);
    assert.ok(f.retainedExecutionRaw.equals(original));
    assert.deepEqual(Object.fromEntries(Object.entries(f.bytes).map(([key, value]) => [key, checkpointSha(value as Buffer)])), before);
  }
});
test("M104 retained hard checkpoint refuses starting, running and unknown execution statuses", () => {
  for (const executionStatus of ["starting", "running", "unknown"]) {
    assert.throws(() => checkpoint.hardBudgetCheckpointDraft(hardFixture({ pointer: false, executionStatus })), { code: "CODEX_CHECKPOINT_TERMINAL_HISTORY" });
  }
});
test("M104 retained hard timeout cannot hide active work, rewrite failure, or reset consumption", () => {
  const active = hardFixture({ pointer: false, executionStatus: "timed_out" });
  editCheckpoint(active, "beforeInventory", value => { value.activeExecutionIds = ["neutral-failed-execution"]; });
  assert.throws(() => checkpoint.hardBudgetCheckpointDraft(active), { code: "CODEX_CHECKPOINT_ZERO_NATIVE_OR_UNBOUND_REQUEST" });
  const changed = hardFixture({ pointer: false, executionStatus: "timed_out" });
  editCheckpoint(changed, "afterHistory", value => { value.executions[0].status = "completed"; });
  assert.throws(() => checkpoint.hardBudgetCheckpointDraft(changed), { code: "CODEX_CHECKPOINT_HISTORY_AND_SERVICE_CONFIG_UNCHANGED" });
  const counters = hardFixture({ pointer: false, executionStatus: "timed_out" });
  editCheckpoint(counters, "afterHistory", value => { value.counters.physicalNative = 0; });
  assert.throws(() => checkpoint.hardBudgetCheckpointDraft(counters), { code: "CODEX_CHECKPOINT_HISTORY_AND_SERVICE_CONFIG_UNCHANGED" });
});

function checkpointFixture():Json {
  const transitionOptions=hardFixture(), previous=JSON.parse(transitionOptions.bytes.checkpointReport.toString("utf8"));
  const config:Json={...fixture().config,mode:"checkpoint",instance:transitionOptions.instance,run:transitionOptions.run,task:hardTask,epoch:3};
  const originalMarker={action:"auto-on",seq:3,accepted:true};
  previous.schemaVersion=adapter.AUTO_CODEX_SCHEMA;previous.operationId="neutral-hard-e2";previous.autoControl=originalMarker;
  previous.pins={adapterFingerprint:hash("9"),driverSha256:hash("0"),nodeSha256:config.nodeSha256,runSha256:transitionOptions.beforeHead.runSha256,
    prepare:config.prepare,profile:config.profile,releaseFingerprint:config.releaseFingerprint,commit:config.commit};
  config.runSha256=transitionOptions.beforeHead.runSha256;
  transitionOptions.bytes.checkpointReport=checkpointRaw(previous);transitionOptions.predecessor.sha256=checkpointSha(transitionOptions.bytes.checkpointReport);
  config.predecessor=clone(transitionOptions.predecessor);
  const proof=checkpoint.hardBudgetCheckpointDraft(transitionOptions),proofBytes=checkpointRaw({schemaVersion:checkpoint.CHECKPOINT_RECORD_SCHEMA,proof});
  const proofRef={file:path.join(proof.evidenceDirectory,"proof.json"),sha256:checkpointSha(proofBytes)};
  const registered={seq:proof.afterHead.records+1,sha256:hash("a"),kind:"recovery",action:checkpoint.CHECKPOINT_REGISTRATION_ACTION,
    previousSha256:proof.afterHead.sha256,evidence:{[path.relative(config.run,proofRef.file).split(path.sep).join("/")]:proofRef.sha256}};
  const auto={seq:registered.seq+1,sha256:hash("b"),previousSha256:registered.sha256,kind:"operator_input",inputKind:"auto_on",
    evidence:{"control-intents/intent-new-auto.json":hash("c")},control:{action:"auto-on",task:hardTask,accepted:true,status:200,method:"POST",
      path:`/api/v4/lightweight/tasks/${hardTask}/auto`,body:{enabled:true},releaseHeader:config.releaseFingerprint,operatorEvents:[],intent:"control-intents/intent-new-auto.json"}};
  const newMarker={action:"auto-on",seq:auto.seq,accepted:true},head={records:auto.seq,sha256:auto.sha256,runSha256:config.runSha256};
  const permit={schemaVersion:checkpoint.CHECKPOINT_SUPERVISION_SCHEMA,kind:"checkpoint-budget-continuation",run:config.run,task:hardTask,epoch:3,predecessor:config.predecessor,
    previousAdapter:{fingerprint:previous.pins.adapterFingerprint,driverSha256:previous.pins.driverSha256,nodeSha256:previous.pins.nodeSha256},
    currentAdapter:{fingerprint:config.adapterFingerprint,driverSha256:config.driverSha256,nodeSha256:config.nodeSha256},head,source:proof.source,budget:proof.afterBudget,
    checkpointProof:proofRef,priorSupervision:null,retries:[],autoOn:{seq:3},newAutoOn:{seq:auto.seq}};
  const permitBytes=checkpointRaw(permit);config.supervision={file:path.join(config.run,"checkpoints/permit.json"),sha256:checkpointSha(permitBytes)};
  const current={...fixture().current,head,source:proof.source,budget:proof.afterBudget,deliveredPrefix:proof.deliveredPrefix,stageId:proof.stageId,epoch:2,
    openCallId:proof.currentAppCall.callId,currentStatus:"sent",currentAppCall:clone(proof.currentAppCall),machineKind:"executing",activity:"model_call",requests:[]};
  return {config,permit,permitBytes,proof,proofBytes,transitionOptions,previous,current,originalMarker,newMarker,chain:[registered,auto],priorPermit:null,retryReplays:[]};
}
test("v3 checkpoint is a typed hard-budget continuation, never a busy-error predecessor",()=>{
  const f=checkpointFixture();
  assert.equal(adapter.validateAutoConfig(f.config),f.config);
  assert.equal(adapter.validateAutoSupervisionPermit(f.permit),f.permit);
  assert.deepEqual(adapter.autoSupervisionRetries(f.permit),[]);
  const result=checkpoint.validateCheckpointPredecessor(f.config,f);
  assert.equal(result.passedUnattended,false);assert.equal(result.firstNewAuthorAdmissionRequired,true);
  assert.deepEqual(result.newAutoControl,f.newMarker);
});
for(const [name,change]of[
  ["boolean proof waiver",(f:Json)=>{f.transitionOptions=undefined;}],
  ["wrong predecessor error",(f:Json)=>{f.previous.errorCode="AUTO_CODEX_AUTHOR_FAILED_OR_INTERRUPTED";}],
  ["raw predecessor changed",(f:Json)=>{f.previous.kind="rotation";}],
  ["new live budget differs",(f:Json)=>{f.current.budget=clone(f.current.budget);f.current.budget.requestLimit++;}],
  ["new live input differs",(f:Json)=>{f.current.currentAppCall.request.sha256=hash("0");}],
  ["new timer differs",(f:Json)=>{f.current.currentAppCall.timer.sha256=hash("0");}],
  ["current new call differs",(f:Json)=>{f.current.openCallId=checkpointIds[0];}],
  ["unknown additional failure",(f:Json)=>{f.current.historyFailure=true;}],
  ["current claim already taken",(f:Json)=>{f.current.requests=[{state:"dispatched",claims:1}];}],
  ["new Auto-on unaccepted",(f:Json)=>{f.chain[1].control.accepted=false;}],
  ["new Auto-on body differs",(f:Json)=>{f.chain[1].control.body.enabled=false;}],
  ["new Auto-on unchained",(f:Json)=>{f.chain.pop();}],
  ["proof unregistered",(f:Json)=>{f.chain.shift();}],
  ["proof registration changed",(f:Json)=>{f.chain[0].action="general-repair";}],
  ["proof first head drift",(f:Json)=>{f.chain[0].previousSha256=hash("0");}],
  ["old marker replaced",(f:Json)=>{f.originalMarker.seq=f.newMarker.seq;}],
  ["new marker reused old",(f:Json)=>{f.newMarker.seq=3;}],
  ["old first control lost",(f:Json)=>{delete f.previous.autoControl;}],
] as [string,(f:Json)=>void][])test(`checkpoint refuses ${name}`,()=>{
  const f=checkpointFixture();change(f);assert.throws(()=>checkpoint.validateCheckpointPredecessor(f.config,f));
});
test("checkpoint rotation retains both original Auto-on and exact newer checkpoint marker",()=>{
  const f=checkpointFixture(),previous={supervision:f.config.supervision,operationalContinuation:true,passedUnattended:false,checkpointAutoControl:f.newMarker};
  assert.equal(adapter.validateAutoRotationSupervision(previous,{...f.config,mode:"rotation"},f.permit),previous);
  assert.throws(()=>adapter.validateAutoRotationSupervision({...previous,checkpointAutoControl:f.originalMarker},f.config,f.permit));
  assert.throws(()=>adapter.validateAutoRotationSupervision(previous,f.config,fixture().permit));
});
test("a strict-clean budget-only checkpoint can finish all 25 stages but remains supervised",async()=>{
  const f=checkpointFixture(),api=fakeApi(f,{passed:true,operationalContinuationComplete:true});
  api.checkpointControl=async()=>f.newMarker;api.supervisionSchema=async()=>checkpoint.CHECKPOINT_SUPERVISION_SCHEMA;
  const report=await adapter.runAutoCodex(f.config,{api});
  assert.equal(report.kind,"complete");assert.equal(report.passedUnattended,false);assert.equal(report.finalAudit.passed,true);
  assert.deepEqual(report.autoControl,f.originalMarker);assert.deepEqual(report.checkpointAutoControl,f.newMarker);
});
test("checkpoint final cannot substitute unresolved/incomplete operational audit for all25 clean requests",async()=>{
  const f=checkpointFixture(),api=fakeApi(f,{passed:false,operationalContinuationComplete:false});
  api.checkpointControl=async()=>f.newMarker;api.supervisionSchema=async()=>checkpoint.CHECKPOINT_SUPERVISION_SCHEMA;
  assert.equal((await adapter.runAutoCodex(f.config,{api})).kind,"stopped");
});
test("typed hard budget does not accept pre-existing request, claim, answer or scientific note edits",()=>{
  for(const [key,change]of[
    ["beforeInventory",(v:Json)=>{v.unprepared[0].exists=true;}],
    ["afterInventory",(v:Json)=>{v.reservedCallIds.push(checkpointIds[2]);}],
    ["afterHistory",(v:Json)=>{v.calls[0].files.answer=hash("0");}],
    ["afterState",(v:Json)=>{v.pendingNotes.push({kind:"limitation",at:checkpointT3,text:"Unwanted scientific advice"});}],
  ] as [string,(v:Json)=>void][]){const f=hardFixture();editCheckpoint(f,key,change);assert.throws(()=>checkpoint.hardBudgetCheckpointDraft(f));}
});

function checkpointWithPriorFixture():Json {
  const f=checkpointFixture(),old=aggregateFixture(),prior=old.permit;
  prior.run=f.config.run;prior.task=f.config.task;prior.epoch=2;prior.currentAdapter=clone(f.permit.previousAdapter);
  prior.source=clone(f.proof.source);prior.budget=clone(f.proof.beforeBudget);
  for(const permission of adapter.autoSupervisionRetries(prior))permission.proof.file=path.join(prior.run,"state",permission.req,"codex.provider-busy.retry.json");
  const priorPermitBytes=checkpointRaw(prior),ref={file:path.join(prior.run,"auto/prior-permit.json"),sha256:checkpointSha(priorPermitBytes)};
  f.previous.supervision=ref;f.previous.operationalContinuation=true;f.transitionOptions.priorSupervision=ref;
  f.transitionOptions.bytes.checkpointReport=checkpointRaw(f.previous);f.transitionOptions.predecessor.sha256=checkpointSha(f.transitionOptions.bytes.checkpointReport);
  f.config.predecessor=clone(f.transitionOptions.predecessor);f.permit.predecessor=clone(f.config.predecessor);
  f.proof=checkpoint.hardBudgetCheckpointDraft(f.transitionOptions);f.proofBytes=checkpointRaw({schemaVersion:checkpoint.CHECKPOINT_RECORD_SCHEMA,proof:f.proof});
  f.permit.checkpointProof.sha256=checkpointSha(f.proofBytes);f.chain[0].evidence[path.relative(f.config.run,f.permit.checkpointProof.file).split(path.sep).join("/")]=f.permit.checkpointProof.sha256;
  f.permit.priorSupervision=ref;f.permit.retries=clone(adapter.autoSupervisionRetries(prior));
  f.permitBytes=checkpointRaw(f.permit);f.config.supervision.sha256=checkpointSha(f.permitBytes);
  f.priorPermit=prior;f.priorPermitBytes=priorPermitBytes;
  f.current.requests=f.permit.retries.map((permission:Json)=>({label:permission.req,state:"audited",claims:1}));
  f.retryReplays=old.retryReplays;
  for(const replay of f.retryReplays){const permission=f.permit.retries.find((p:Json)=>p.req===replay.req);
    replay.busyRetry.reference=clone(permission.proof);replay.busyRetry.proof.taskId=f.config.task;
    replay.busyRetry.recordDir=path.join(f.config.run,"state",replay.req,"codex-provider-busy-retry-0001");}
  return f;
}
test("budget checkpoint preserves both distinct earlier busy retries and their original budget",()=>{
  const f=checkpointWithPriorFixture();
  assert.equal(checkpoint.validateCheckpointPredecessor(f.config,f).passedUnattended,false);
  assert.deepEqual(adapter.autoSupervisionRetries(f.permit).map((r:Json)=>r.req),["req-0002","req-0023"]);
  assert.equal(adapter.validateAutoSupervisionLineage(f.permit,f.priorPermit,{qualified:true,reference:f.permit.checkpointProof,proof:f.proof}),f.permit);
});
test("budget checkpoint refuses an earlier busy recovery whose strict audit is no longer clean",()=>{
  const f=checkpointWithPriorFixture();f.retryReplays[0].strictAudit.verdict.clean=false;
  assert.throws(()=>checkpoint.validateCheckpointPredecessor(f.config,f));
});
test("budget checkpoint cannot drop a prior retry or replace its old budget with the new allowance",()=>{
  const f=checkpointWithPriorFixture(),replay={qualified:true,reference:f.permit.checkpointProof,proof:f.proof};
  assert.throws(()=>adapter.validateAutoSupervisionLineage({...f.permit,retries:f.permit.retries.slice(1)},f.priorPermit,replay));
  assert.throws(()=>adapter.validateAutoSupervisionLineage(f.permit,{...f.priorPermit,budget:f.proof.afterBudget},replay));
});

function savedBoundaryReceipt():Json {
  return {state:{schemaVersion:1,requestShape:"full",identityUnverifiedAccepted:false,machine:{kind:"waiting_user",reason:"stop_boundary"},openCall:null,
    position:{stageId:checkpointStages[21],inherited:checkpointStages.slice(0,16),delivered:checkpointStages.slice(16,21)}},
  stageId:checkpointStages[20],stageIds:checkpointStages,expectedBudget:{stopAfterStageId:checkpointStages[20]},
  meta:{stageId:checkpointStages[20],status:"received",receipt:{finishReason:"stop",stoppedWhileInFlight:false}},
  timer:{ended:"answered",endedAt:checkpointT4,extensions:[]},answerSha256:hash("a"),answerBytes:31,observedSha256:hash("a"),observedBytes:31};
}
test("an already received saved stop-boundary answer is receipt-only, not author admission",()=>{
  const f=savedBoundaryReceipt();
  assert.deepEqual(adapter.validateAutoUptakeBoundaryReceipt(f),{receiptOnly:true,newAuthorAdmissionAuthorized:false});
  assert.equal(adapter.decideAuto({...fixture().current,machineKind:"waiting_user",machineReason:"stop_boundary"}).action,"stop");
});
test("a fresh task without an inherited field has the same receipt-only complete-prefix gate",()=>{
  const f=savedBoundaryReceipt();delete f.state.position.inherited;f.state.position.delivered=f.stageIds.slice(0,21);
  assert.equal(adapter.validateAutoUptakeBoundaryReceipt(f).receiptOnly,true);
});
for(const [name,change]of[
  ["different configured boundary",(f:Json)=>{f.expectedBudget.stopAfterStageId=checkpointStages[19];}],
  ["unknown frozen stage order",(f:Json)=>{f.stageIds=null;}],
  ["wrong next position",(f:Json)=>{f.state.position.stageId=f.stageId;}],
  ["last delivery differs",(f:Json)=>{f.state.position.delivered.pop();}],
  ["delivery prefix skips a stage",(f:Json)=>{f.state.position.delivered.splice(0,1);}],
  ["malformed inherited prefix",(f:Json)=>{f.state.position.inherited=null;}],
  ["open call remains",(f:Json)=>{f.state.openCall={callId:checkpointIds[2]};}],
  ["user pause",(f:Json)=>{f.state.machine.reason="user_paused";}],
  ["user stop",(f:Json)=>{f.state.machine.reason="user_stopped";}],
  ["still sent",(f:Json)=>{f.meta.status="sent";}],
  ["wrong received stage",(f:Json)=>{f.meta.stageId=checkpointStages[19];}],
  ["nonstop finish",(f:Json)=>{f.meta.receipt.finishReason="length";}],
  ["stopped while in flight",(f:Json)=>{f.meta.receipt.stoppedWhileInFlight=true;}],
  ["timer unended",(f:Json)=>{f.timer.ended=null;}],
  ["timer invalid end",(f:Json)=>{f.timer.endedAt="unknown";}],
  ["timer extension",(f:Json)=>{f.timer.extensions=[{}];}],
  ["answer byte count changed",(f:Json)=>{f.observedBytes++;}],
  ["answer hash changed",(f:Json)=>{f.observedSha256=hash("b");}],
] as [string,(f:Json)=>void][])test(`saved boundary receipt refuses ${name}`,()=>{
  const f=savedBoundaryReceipt();change(f);assert.throws(()=>adapter.validateAutoUptakeBoundaryReceipt(f));
});

async function boundarySamplerFixture(t:{after:(fn:()=>Promise<void>)=>void}):Promise<Json> {
  const taskRoot=await fs.mkdtemp(path.join(tmpdir(),"auto-boundary-neutral-"));
  t.after(async()=>{assert.equal(path.dirname(taskRoot),path.resolve(tmpdir()));assert.ok(path.basename(taskRoot).startsWith("auto-boundary-neutral-"));await fs.rm(taskRoot,{recursive:true,force:true});});
  const f=savedBoundaryReceipt(),now=Date.now(),at=(n:number)=>new Date(n).toISOString(),answer=Buffer.from("Neutral receipt bytes only.\n");
  const control={schemaVersion:1,requestLimit:36,roundCap:8,modelId:"neutral-relay",stopAfterStageId:f.stageId,auto:true,request:"none",updatedAt:at(now)};
  const meta={schemaVersion:1,callId:checkpointIds[2],stageId:f.stageId,status:"received",channel:"api",model:{id:control.modelId},
    releaseFingerprint:hash("1"),sentWith:{releaseFingerprint:hash("1"),at:at(now-2000)},receipt:{finishReason:"stop",stoppedWhileInFlight:false}};
  const timer={schemaVersion:1,callId:meta.callId,startedAt:at(now-2000),deadlineAt:at(now-2000+5400000),timeoutMs:5400000,extensions:[],ended:"answered",endedAt:at(now-1000)};
  const write=async(file:string,value:unknown)=>{const target=path.join(taskRoot,...file.split("/"));await fs.mkdir(path.dirname(target),{recursive:true});
    await fs.writeFile(target,Buffer.isBuffer(value)?value:checkpointRaw(value));};
  await write("control.json",control);await write("run/state.json",f.state);await write(`calls/${meta.callId}/meta.json`,meta);
  await write(`service/timers/${meta.callId}.json`,timer);await write(`calls/${meta.callId}/answer.txt`,answer);
  const options={taskRoot,boundCallId:meta.callId,stageId:f.stageId,releaseFingerprint:meta.releaseFingerprint,modelId:control.modelId,
    answerSha256:checkpointSha(answer),answerBytes:answer.length,deadlineAtMs:now+30000,
    expectedBudget:checkpointNorm(control),stageIds:f.stageIds};
  return {options,write,control,meta,timer,state:f.state};
}
test("production receipt sampler accepts the saved boundary but still grants no advance",async(t)=>{
  const f=await boundarySamplerFixture(t),receipt=await adapter.readAutoUptakeSample(f.options);
  assert.equal(receipt.ready,true);assert.equal(receipt.observationOnly,true);assert.equal(receipt.status,"received");
  assert.equal(adapter.decideAuto({...fixture().current,machineKind:"waiting_user",machineReason:"stop_boundary"}).action,"stop");
});
for(const [name,change]of[
  ["Auto off",(f:Json)=>{f.control.auto=false;}],
  ["public pause",(f:Json)=>{f.control.request="pause";}],
  ["public stop",(f:Json)=>{f.control.request="stop";}],
  ["changed allowance",(f:Json)=>{f.control.requestLimit++;}],
] as [string,(f:Json)=>void][])test(`production boundary receipt refuses ${name}`,async(t)=>{
  const f=await boundarySamplerFixture(t);change(f);await f.write("control.json",f.control);
  await assert.rejects(adapter.readAutoUptakeSample(f.options),{code:"AUTO_CODEX_UPTAKE_STOPPED"});
});

for(const passed of [true,false])test(`v4 all25 completion preserves original and budget markers with strict passed=${passed}`,async()=>{
  const f=checkpointFixture(),api=fakeApi(f,{passed,operationalContinuationComplete:true});
  f.previous.autoControl={action:"auto-on",seq:4,accepted:true};f.previous.checkpointAutoControl={action:"auto-on",seq:140,accepted:true};
  const newest={action:"auto-on",seq:152,accepted:true};api.checkpointControl=async()=>newest;
  api.supervisionSchema=async()=>"lightweight-auto-codex-supervision-v4";
  const report=await adapter.runAutoCodex(f.config,{api});
  assert.equal(report.kind,"complete");assert.equal(report.passedUnattended,false);assert.equal(report.finalAudit.passed,passed);
  assert.deepEqual(report.autoControl,f.previous.autoControl);assert.deepEqual(report.checkpointAutoControl,f.previous.checkpointAutoControl);
  assert.deepEqual(report.savedBoundaryAutoControl,newest);assert.equal(report.scientificQualityEstablished,false);
});
test("v4 rotation preserves all three markers and cannot replace budget Auto-on with the new boundary marker",()=>{
  const f=checkpointFixture(),permit={...f.permit,schemaVersion:"lightweight-auto-codex-supervision-v4",priorCheckpointAutoOn:{seq:140},newAutoOn:{seq:152}},
    previous={supervision:f.config.supervision,operationalContinuation:true,passedUnattended:false,
      checkpointAutoControl:{action:"auto-on",seq:140,accepted:true},savedBoundaryAutoControl:{action:"auto-on",seq:152,accepted:true}};
  assert.equal(adapter.validateAutoRotationSupervision(previous,{...f.config,mode:"rotation"},permit),previous);
  assert.throws(()=>adapter.validateAutoRotationSupervision({...previous,checkpointAutoControl:previous.savedBoundaryAutoControl},f.config,permit));
  assert.throws(()=>adapter.validateAutoRotationSupervision({...previous,savedBoundaryAutoControl:undefined},f.config,permit));
});

test("a v2 rotation cannot bypass marker lineage with an externally qualified witness DTO",()=>{
  const f=fixture(),permit={...f.permit,schemaVersion:adapter.AUTO_CODEX_AGGREGATE_SUPERVISION_SCHEMA},
    previous={supervision:f.config.supervision,operationalContinuation:true,passedUnattended:false,
      autoControl:f.marker,checkpointAutoControl:{action:"auto-on",seq:140,accepted:true},savedBoundaryAutoControl:{action:"auto-on",seq:152,accepted:true}},
    forged={kind:"internal-typed-busy-lineage",qualified:true,launchAuthorized:false,passedUnattended:false};
  assert.throws(()=>adapter.validateAutoRotationSupervision(previous,{...f.config,mode:"rotation"},permit,forged,f.current.head),
    {code:"CODEX_TYPED_BUSY_WITNESS_NOT_OWNED"});
});

test("legacy v2 rotation without a typed witness keeps its original checkpoint absence gate",()=>{
  const f=fixture(),permit={...f.permit,schemaVersion:adapter.AUTO_CODEX_AGGREGATE_SUPERVISION_SCHEMA},
    previous={supervision:f.config.supervision,operationalContinuation:true,passedUnattended:false};
  assert.equal(adapter.validateAutoRotationSupervision(previous,{...f.config,mode:"rotation"},permit),previous);
  assert.throws(()=>adapter.validateAutoRotationSupervision({...previous,checkpointAutoControl:{action:"auto-on",seq:140,accepted:true}},
    {...f.config,mode:"rotation"},permit),{code:"AUTO_CODEX_ROTATION_CHECKPOINT_MARKER_CHANGED"});
});

for(const schemaVersion of [adapter.AUTO_CODEX_SUPERVISION_SCHEMA,adapter.AUTO_CODEX_AGGREGATE_SUPERVISION_SCHEMA])
  test(`legacy ${schemaVersion} rotation refuses an unproved saved boundary marker`,()=>{
    const f=fixture(),previous={supervision:f.config.supervision,operationalContinuation:true,passedUnattended:false,
      savedBoundaryAutoControl:{action:"auto-on",seq:152,accepted:true}};
    assert.throws(()=>adapter.validateAutoRotationSupervision(previous,{...f.config,mode:"rotation"},{...f.permit,schemaVersion}),
      {code:"AUTO_CODEX_ROTATION_CHECKPOINT_MARKER_CHANGED"});
  });

test("a direct v3 rotation cannot silently inherit a saved boundary marker",()=>{
  const f=fixture(),permit={...f.permit,schemaVersion:"lightweight-auto-codex-supervision-v3",newAutoOn:{seq:140}},
    previous={supervision:f.config.supervision,operationalContinuation:true,passedUnattended:false,
      checkpointAutoControl:{action:"auto-on",seq:140,accepted:true},savedBoundaryAutoControl:{action:"auto-on",seq:152,accepted:true}};
  assert.throws(()=>adapter.validateAutoRotationSupervision(previous,{...f.config,mode:"rotation"},permit),
    {code:"AUTO_CODEX_ROTATION_CHECKPOINT_MARKER_CHANGED"});
});

for(const key of ["checkpointAutoControl","savedBoundaryAutoControl"])
  test(`a legacy startup cannot inherit unproved ${key}`,()=>{
    const f=fixture();f.previous[key]={action:"auto-on",seq:140,accepted:true};
    assert.throws(()=>adapter.validateSupervisedPredecessor(f.config,f),{code:"AUTO_CODEX_SUPERVISED_CHECKPOINT_MARKER_CHANGED"});
  });

