// M11b attempt 3 (owner decision Q1 of 2026-09-30; implementation-log "M11b 第 3 次尝试准备 part A"): attempt 3 carries run-02's task again
// (the owner re-confirms the named acceptance of run-02's req-0011) into run-05 for stages 9-12, and run-06 is carried from run-05 for stages
// 13-16: a chain run-01 -> run-02 -> run-05 -> run-06, whose last carry is of level 3. run-03 and run-04 stay evidence and are never carry
// sources. Offline, with the real engine, the real relay (127.0.0.1, port from port 0), the harness, blind.mjs control against the instance's
// routes and scripted Plan authors (synthetic text); the export of prepare is a miniature build. No model is called.
//   - run-01: one stage delivered, its audit-final passed (helpers/blindEarlierInstance.ts);
//   - run-02: carried from run-01; its first request closed as M10b's req-0011 was (a hand-back cut by the classifier), its in-flight call retired
//     by the standard sequence (stop, resume, auto-on, exit retry_after_check), the stage asked again and answered; its latest audit-final record
//     is of run-02's real kind (made before audit-final audited a closed request's authors), so its close is carried only by the owner's
//     acceptance by name;
//   - run-05: carried from run-02 with --accept-closed-unaudited req-0001 (recorded in its manifest), with stopGates; one stage answered, passed;
//   - run-06: prepare --carry-from run-05 (prepare-run.mjs prepareInstance): every call carried (run-01's at level 3, run-02's at level 2, the
//     closed one still "closed, not bound", run-05's own at level 1), the earlier acceptance reachable through previousManifest; run-06's run has
//     the author instruction new runs are made with (v3 for attempt 3; v4 since attempt 4, owner decision R1), programToolSelftest and stopGates;
//   - sources refused by name, nothing created: a run-03-like source (its latest audit-final found a request contaminated; no close) with
//     CARRY_AUDIT_UNUSABLE, and a run-04-like source (carried from run-02 like run-05; its first request's author interrupted and its call's
//     deadline passed, so the close is unacceptable; the stage asked again and answered by an author that read the packet with a shell loop) with
//     CARRY_CALLS_UNBOUND. Every earlier instance and blind run is only read.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { pathToFileURL } from "node:url";
import express from "express";
import { BACKEND_RELEASE_CONTRACT } from "../../src/services/releaseContract.js";
import {
  BLIND_MODEL, blindUrl, loadBlind, PREPARE_CLI, readAllParts, relayService, REPOSITORY, startRelay, writeTranscript,
} from "./helpers/blindHarness.js";
import { cutHandbackAuthor } from "./helpers/blindHandback.js";
import { earlierInstance, freePort, treeSnapshot } from "./helpers/blindEarlierInstance.js";
import { miniatureExport } from "./helpers/blindMiniatureExport.js";
import { lightweightApp, listen } from "./helpers/lightweightHttp.js";

/* eslint-disable @typescript-eslint/no-explicit-any -- the harness is plain ESM; its results are JSON of many shapes */
type Json = any;
const { run: harness } = await loadBlind();
const carry = await import(blindUrl("carry.mjs")) as {
  planCarry(options: Record<string, unknown>, inject?: Record<string, unknown>): Promise<Json>; copyCarry(plan: Json, target: string, inject?: Record<string, unknown>): Promise<Json>;
  writeCarryManifest(plan: Json, copied: Json, target: string, options?: { deployedRenderer?: string | null }): Promise<Json>; deployedReadingRenderer(target: string): Promise<string | null>;
};
const runModule = await import(blindUrl("run.mjs")) as { engineCallsOf(run: Json): Promise<Json> };
const controlModule = await import(blindUrl("control.mjs")) as { control(options: Record<string, unknown>, inject?: { backendOrigin?: string }): Promise<Json> };
const prepare = await import(pathToFileURL(PREPARE_CLI).href) as {
  prepareInstance(options: Record<string, unknown>, inject?: Record<string, unknown>): Promise<Json>;
};
const RECORDS = ".lightweight-instance";
const quiet = { isListening: async () => false, reparsePoints: async () => [] as string[] };
const sha256 = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");
const exists = (file: string) => fs.lstat(file).then(() => true, () => false);
const readJson = async (file: string) => JSON.parse(await fs.readFile(file, "utf8")) as Json;
// M287 part A (owner decision H2): the run-04x instance's engine call deadline is 2 s (the test's setting, so that it passes), less than the
// 23 min a new author is given, so its claim is at deadline risk and goes on with a recorded reason; the other instances' 90-min deadlines are
// not at risk (the reason is then not recorded). A function result, not a literal: BlindRunModule's options type stays as it is.
const claimAtRisk = (req: string) => ({ epoch: 1, req, acceptDeadlineRisk: "run-04x's 2-s call deadline (test setting) is meant to pass while its author works" });
const OWNER_NOTE = "Accepted by the owner by name (fixture of the owner's re-confirmation of 2026-09-30, decision Q1): req-0001 was closed before the harness copied a closed request's authors.";
const V11 = "lightweight-blind-audit-rules-v11";
async function until<T>(what: string, probe: () => Promise<T | null | undefined | false>, timeoutMs = 30_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (value) return value;
    if (Date.now() > deadline) assert.fail(`Timed out waiting for ${what}.`);
    await new Promise(resolve => setTimeout(resolve, 25));
  }
}
const machineOf = async (task: string) => (await readJson(path.join(task, "run", "state.json")).catch(() => null))?.machine ?? null;

/** A lightweight service of an instance behind the real routes, with the health route control reads, on a port from port 0. */
async function instanceApp(t: TestContext, service: ReturnType<typeof relayService>, projectRoot: string) {
  const app = express();
  app.get("/api/health", (_request, response) => { response.json({ status: "ready", projectRoot, releaseContract: { fingerprint: BACKEND_RELEASE_CONTRACT.fingerprint } }); });
  app.use(lightweightApp(service));
  const { server, base } = await listen(null, app);
  let closed = false;
  const close = async () => { if (closed) return; closed = true; server.closeAllConnections?.(); await new Promise<void>(resolve => server.close(() => resolve())); };
  t.after(close);
  return { base, port: Number(new URL(base).port), close };
}

/** The records prepare-run.mjs writes for a prepared (not dry-run) instance (ports on which nothing listens once its services stop). */
async function preparedRecords(target: string, blindRun: string, backend: number, relay: number, carryRecord: object | null) {
  await fs.mkdir(path.join(target, RECORDS), { recursive: true });
  await fs.writeFile(path.join(target, RECORDS, "blind-prepare-record.json"), JSON.stringify({ schemaVersion: "lightweight-blind-prepare-v1", dryRun: false, target, blindRun,
    ports: { frontend: await freePort(), backend, relay }, fingerprint: { current: BACKEND_RELEASE_CONTRACT.fingerprint }, carry: carryRecord }));
  await fs.writeFile(path.join(target, RECORDS, "deploy-record.json"), JSON.stringify({ commit: "c".repeat(40), release: { built: { fingerprint: BACKEND_RELEASE_CONTRACT.fingerprint } } }));
}

/**
 * An instance carried from `earlier` by carry.mjs as prepare carries (planCarry, copyCarry, writeCarryManifest), its blind run made with the
 * manifest's calls, its relay and service started, the instance's routes on a port from port 0, and control bound to them.
 */
async function carriedInstance(t: TestContext, root: string, name: string, earlier: string, taskId: string, options: { acceptClosedUnaudited?: { labels: string[]; note: string };
  stopGates?: boolean; callTimeoutMs?: number } = {}) {
  const target = path.join(root, name), blindRun = path.join(root, `${name}-blind`), claude = path.join(root, `claude-${name}`);
  await fs.mkdir(path.join(target, "app-data"), { recursive: true });
  await fs.mkdir(path.join(target, RECORDS), { recursive: true });
  const plan = await carry.planCarry({ earlier, taskId, target, blindRun, ...(options.acceptClosedUnaudited ? { acceptClosedUnaudited: options.acceptClosedUnaudited } : {}) }, quiet);
  const manifest = await carry.writeCarryManifest(plan, await carry.copyCarry(plan, target, quiet), target, { deployedRenderer: await carry.deployedReadingRenderer(REPOSITORY) });
  const runtime = path.join(target, "app-data", "live-api", "blind-relay");
  const relay = await startRelay(runtime);
  t.after(() => relay.stop());
  let service = relayService(path.join(target, "app-data"), relay.origin, { callTimeoutMs: options.callTimeoutMs ?? 90 * 60_000 });
  await service.start();
  let app = await instanceApp(t, service, target);
  const carried = { manifest: { file: manifest.file, sha256: manifest.sha256 }, calls: manifest.calls };
  await preparedRecords(target, blindRun, app.port, relay.port, carried);
  await harness.initRun(blindRun, { relayRuntime: runtime, relayOrigin: relay.origin, relayModel: BLIND_MODEL, tasksRoot: path.join(target, "app-data", "lightweight", "tasks"),
    transcriptRoots: [claude], rotation: 10, carriedCalls: { manifest: manifest.file, sha256: manifest.sha256, calls: manifest.calls }, redispatchGraceMs: 0,
    ...(options.stopGates ? { stopGates: { contamination: true, acceptanceLost: true } } : {}) });
  await harness.beginEpoch(blindRun, { label: `${name} coordinator (fixture)` });
  const task = path.join(target, "app-data", "lightweight", "tasks", taskId);
  const self = {
    target, blindRun, claude, runtime, relay, task, plan, manifest,
    control: (action: string, note: string, extra: Record<string, unknown> = {}) => controlModule.control({ run: blindRun, action, task: taskId, note, ...extra }, { backendOrigin: app.base }),
    /** Waits for the next relay request, takes it in and claims it; returns the label and the spawn prompt. */
    next: async () => {
      const queued = await until(`a request of ${name}`, async () => { const taken = (await harness.intake(blindRun, { epoch: 1 })).queued as Json[]; return taken.length ? taken : null; });
      const label = queued[0].label as string;
      return { label, prompt: (await harness.claim(blindRun, claimAtRisk(label))).spawn.prompt as string, packet: path.join(blindRun, "packets", label) };
    },
    /** A scripted Plan author: every part read, then answer (extra tool calls after the reads). */
    author: async (prompt: string, packet: string, answer: string, extra: Json[] = []) =>
      writeTranscript({ subagents: path.join(claude, "session-1", "subagents"), firstUser: prompt, tools: [...await readAllParts(packet), ...extra], finalText: answer }),
    /** Replaces the service (and the routes) by one with another call deadline, on the same app-data (a restart: Auto is off after it). */
    restart: async (callTimeoutMs: number) => {
      await service.idle().catch(() => undefined); service.dispose(); await app.close();
      service = relayService(path.join(target, "app-data"), relay.origin, { callTimeoutMs });
      await service.start();
      app = await instanceApp(t, service, target);
    },
    idle: () => service.idle(taskId),
    stop: async () => { await relay.stop(); await service.idle().catch(() => undefined); service.dispose(); await app.close(); },
  };
  return self;
}

// The miniature export (deploy.mjs in miniature) is helpers/blindMiniatureExport.ts (M11b attempt 4 preparation review, chunk 3).

test("M11b attempt 3 (Q1): a level-3 chain carry run-01 -> run-02 -> run-05 -> run-06 through prepare --carry-from, run-02's close carried by the owner's acceptance by name recorded in run-05's manifest; a run-03-like source (contaminated) and a run-04-like source (a close that can never be accepted) are refused by name with nothing created", { timeout: 240_000 }, async t => {
  // ---- run-01.
  const e = await earlierInstance(t);
  const root = e.root, taskId = e.taskId;

  // ---- run-02: carried from run-01; req-0001 closed as M10b's req-0011, its call retired by the standard sequence; req-0002 answered.
  const second = await carriedInstance(t, root, "run-02", e.earlier, taskId);
  const got: Record<string, Json> = {};
  try {
    await second.control("boundary", "stop after source_resolution_digest", { stage: "source_resolution_digest" });
    await second.control("auto-on", "turn Auto on");
    const one = await second.next();
    await cutHandbackAuthor({ subagents: path.join(second.claude, "session-1", "subagents"), prompt: one.prompt, packet: one.packet });
    await harness.closeRequest(second.blindRun, { epoch: 1, req: one.label, reason: "AUTHOR_HANDBACK_UNCLEAR (fixture of M10b req-0011)" });
    await second.control("stop", "retire the in-flight call of the closed request: stop", { req: one.label });
    await second.control("resume", "retire the in-flight call of the closed request: resume", { req: one.label });
    await until("the technical pause call_outcome_unknown", async () => { const machine = await machineOf(second.task); return machine?.kind === "technical_pause" && machine.cause === "call_outcome_unknown"; });
    await second.control("auto-on", "retire the in-flight call of the closed request: Auto on", { req: one.label });
    await second.control("exit", "retire the in-flight call of the closed request: exit retry_after_check", { exit: "retry_after_check", req: one.label });
    const two = await second.next();
    await second.author(two.prompt, two.packet, "Source resolution digest of the synthetic note (run-02).\n");
    await harness.publish(second.blindRun, { epoch: 1, req: two.label });
    await until("run-02 at its boundary", async () => (await machineOf(second.task))?.kind === "waiting_user");
    await second.idle();
    await harness.audit(second.blindRun, { epoch: 1, req: two.label });
    // audit-final with the services up and the relay idle (a live run passes only so).
    got.final2 = await harness.auditFinal(second.blindRun);
  } finally { await second.stop(); }
  const final2 = got.final2;
  assert.deepEqual([final2.passed, final2.passedExceptClosed, final2.closed.map((item: Json) => item.label)], [false, true, ["req-0001"]], JSON.stringify(final2.closedRequests));
  // run-02's real record is of audit rules v11: no passedExceptClosed, no audit of the closed request's authors (they are carried by name only).
  const { passedExceptClosed: _a, closedRequests: _b, conditions: _c, file: _d, ...v11 } = final2;
  void _a; void _b; void _c; void _d;
  const v11At = new Date(Date.parse(final2.auditedAt) + 1000).toISOString();
  await fs.writeFile(path.join(second.blindRun, `audit-final-${v11At.replace(/[:.]/g, "-")}.json`), `${JSON.stringify({ ...v11, auditRulesVersion: V11, auditedAt: v11At }, null, 2)}\n`);
  const secondCalls = (await fs.readdir(path.join(second.task, "calls"))).filter(name => name.startsWith("call-")).sort();
  const closedCall = (await readJson(path.join(second.blindRun, "state", "req-0001", "identity.json"))).engine.callId as string;
  const retriedCall = (await readJson(path.join(second.blindRun, "state", "req-0002", "identity.json"))).engine.callId as string;

  // ---- run-05: carried from run-02 with the owner's acceptance by name; stopGates; one stage answered; its audit-final passes.
  const accepted = { labels: ["req-0001"], note: OWNER_NOTE };
  const withoutAcceptance = await carry.planCarry({ earlier: second.target, taskId, target: path.join(root, "run-05-unaccepted"), blindRun: path.join(root, "run-05-unaccepted-blind") }, quiet)
    .then(() => null, (error: Json) => error);
  assert.equal(withoutAcceptance?.code, "CARRY_CALLS_UNBOUND", "without the acceptance by name run-02's close is not carried");
  const fifth = await carriedInstance(t, root, "run-05", second.target, taskId, { acceptClosedUnaudited: accepted, stopGates: true });
  const manifest5 = await readJson(fifth.manifest.file);
  assert.deepEqual([manifest5.auditFinal.acceptedBy, manifest5.auditFinal.closedUnauditedAccepted.map((item: Json) => [item.label, item.note]), manifest5.closedRequests.map((item: Json) => [item.label,
    item.meets, item.acceptedUnaudited, item.authors.audited])], ["passedExceptClosed derived from the record (it predates the field, audit rules v12)", [["req-0001", OWNER_NOTE]],
    [["req-0001", true, OWNER_NOTE, false]]], "run-05's manifest records the acceptance");
  assert.deepEqual(manifest5.origins, { bound: 1, carried: e.callIds.length, closed: 1, levels: [1, 2] });
  try {
    await fifth.control("boundary", "stop after source_formula_ledger", { stage: "source_formula_ledger" });
    await fifth.control("auto-on", "turn Auto on");
    const one = await fifth.next();
    got.fifthCall = (await readJson(path.join(fifth.blindRun, "state", one.label, "identity.json"))).engine.callId;
    await fifth.author(one.prompt, one.packet, "Source formula ledger of the synthetic note (run-05).\n");
    await harness.publish(fifth.blindRun, { epoch: 1, req: one.label });
    await until("run-05 at its boundary", async () => (await machineOf(fifth.task))?.kind === "waiting_user");
    await fifth.idle();
    await harness.audit(fifth.blindRun, { epoch: 1, req: one.label });
    assert.equal((await harness.status(fifth.blindRun)).stopGates.stopped, false);
    got.final5 = await harness.auditFinal(fifth.blindRun);
  } finally { await fifth.stop(); }
  const final5 = got.final5, fifthCall = got.fifthCall as string;
  assert.equal(final5.passed, true, JSON.stringify(Object.entries(final5.conditions).filter(([, holds]) => !holds)));
  assert.deepEqual([final5.engineCalls.carried.count, final5.engineCalls.carried.unchanged], [secondCalls.length, secondCalls.length]);

  // ---- run-06: prepare --carry-from run-05 (level 3), through prepare-run.mjs with a miniature export.
  const repository = path.join(root, "repo");
  const validation = path.join(repository, "output", "lightweight-validation");
  const fingerprint = sha256("miniature build");
  const prepareFrom = (earlier: string, name: string) => prepare.prepareInstance({ target: path.join(validation, name), commit: "HEAD", "blind-run": path.join(validation, `${name}-blind`),
    "packets-root": path.join(root, "bp", randomUUID().slice(0, 8)), "carry-from": earlier, "carry-task": taskId, transcripts: [path.join(root, "claude-new")] },
  { repository, exportInstance: miniatureExport(fingerprint), carry: quiet });
  const earlierTrees = [e.earlier, e.blindRun, second.target, second.blindRun, fifth.target, fifth.blindRun];
  const before = await Promise.all(earlierTrees.map(treeSnapshot));
  const record = await prepareFrom(fifth.target, "run-06");
  const sixthCalls = [...secondCalls, fifthCall].sort();
  assert.deepEqual([record.carry.calls, record.carry.origins, record.carry.auditFinal.acceptedBy, record.carry.auditFinal.closedUnauditedAccepted],
    [sixthCalls.length, { bound: 1, carried: secondCalls.length, closed: 0, levels: [1, 2, 3] }, "passed", []]);
  const manifest6 = await readJson(record.carry.manifest.file);
  const byCall = new Map(manifest6.calls.map((call: Json) => [call.callId, call]));
  const shape = (callId: string) => { const call = byCall.get(callId) as Json; return [call.origin, call.level, call.closed === true, call.request, (call.via ?? []).map((hop: Json) => hop.blindRun),
    (call.via ?? []).map((hop: Json) => hop.boundBy?.blindRun ?? null)]; };
  for (const callId of e.callIds) assert.deepEqual(shape(callId), ["carried", 3, false, "req-0001", [fifth.blindRun, second.blindRun], [e.blindRun, e.blindRun]], `run-01's ${callId}`);
  assert.deepEqual(shape(closedCall), ["carried", 2, true, "req-0001", [fifth.blindRun], [second.blindRun]], "run-02's closed call: still closed, bound by no request");
  assert.deepEqual(shape(retriedCall), ["carried", 2, false, "req-0002", [fifth.blindRun], [second.blindRun]]);
  assert.deepEqual(shape(fifthCall), ["bound", 1, false, "req-0001", [], []]);
  assert.equal(byCall.get(closedCall) && (byCall.get(closedCall) as Json).binding, "closed, not bound");
  // The earlier acceptance stays reachable: run-06's manifest names run-05's (previousManifest, with its sha256), which records it.
  assert.deepEqual([manifest6.previousManifest.file, manifest6.previousManifest.sha256], [fifth.manifest.file, fifth.manifest.sha256]);
  assert.equal(sha256(await fs.readFile(fifth.manifest.file)), manifest6.previousManifest.sha256);
  assert.deepEqual(manifest6.previousManifest.earlierLevelsCompared.map((item: Json) => item.kind).sort(), ["audit-final", "audit-final", "manifest"], "run-02-blind's and run-01-blind's records and run-02's manifest compared");
  // run-06's blind run: the default instruction (v4 since M11b attempt 4, owner decision R1), the tool-offering self-test required, the stop gates
  // on, the level-3 calls carried.
  const run6 = await readJson(path.join(validation, "run-06-blind", "run.json"));
  assert.deepEqual([run6.instruction.version, run6.programToolSelftest, run6.stopGates, run6.carriedCalls.calls], ["lightweight-blind-instruction-v4", true, { contamination: true, acceptanceLost: true }, sixthCalls.length]);
  assert.deepEqual(record.run.config.stopGates, { contamination: true, acceptanceLost: true });
  assert.ok(record.beforeStart[0].includes(`--carry-from "${fifth.target}" --carry-task ${taskId} `) && !record.beforeStart[0].includes("--accept-closed-unaudited"), record.beforeStart[0]);
  // (Its relay is the instance's port, which no test binds: the carried calls are checked with the audit's own function, without audit-final.)
  const carriedNow = (await runModule.engineCallsOf(await harness.loadRun(path.join(validation, "run-06-blind")))).carried;
  assert.deepEqual([carriedNow.count, carriedNow.unchanged, carriedNow.matched], [sixthCalls.length, sixthCalls.length, true]);

  // ---- a run-03-like source: its latest audit-final found a request contaminated (no request closed): CARRY_AUDIT_UNUSABLE.
  const refused = async (what: string, earlier: string, name: string, code: string, reason: RegExp) => {
    const error = await prepareFrom(earlier, name).then(() => assert.fail(`${what}: prepare did not refuse`), (caught: Json) => caught);
    assert.equal(error.code, code, `${what}: ${error.message}`);
    assert.match(error.message, reason, what);
    assert.match(error.message, /Nothing was created\.$/, what);
    assert.deepEqual([await exists(path.join(validation, name)), await exists(path.join(validation, `${name}-blind`))], [false, false], `${what}: nothing created`);
  };
  const latest5 = (await fs.readdir(fifth.blindRun)).filter(name => /^audit-final-.+\.json$/.test(name)).sort().at(-1)!;
  const record5 = await readJson(path.join(fifth.blindRun, latest5));
  const contaminatedAt = "9999-12-31T00:00:00.000Z";
  const contaminatedFile = path.join(fifth.blindRun, "audit-final-9999-12-31T00-00-00-000Z.json");
  await fs.writeFile(contaminatedFile, JSON.stringify({ ...record5, auditedAt: contaminatedAt, passed: false, passedExceptClosed: false, contaminated: ["req-0001"],
    conditions: { ...record5.conditions, noContaminated: false }, perRequest: record5.perRequest.map((item: Json) => ({ ...item, verdict: { ...item.verdict, contaminated: true, clean: false } })) }));
  try { await refused("a run-03-like source", fifth.target, "run-06-from-contaminated", "CARRY_AUDIT_UNUSABLE", /cannot be used: it did not pass, and no request of it is closed, so passedExceptClosed does not stand in for passed \(the condition noContaminated does not hold\)/); }
  finally { await fs.rm(contaminatedFile); }

  // ---- a run-04-like source: carried from run-02 as run-05 was (no stop gates, as run-04 had none); req-0001's author interrupted while its call's
  // deadline passed (unknown); closed; the stage asked again after a restart (exit retry_after_check) and answered by an author that read the packet
  // with a shell loop (run-04's req-0009 shape, contaminated). Its audit-final passes neither way; the carry refuses the close by name.
  const fourth = await carriedInstance(t, root, "run-04x", second.target, taskId, { acceptClosedUnaudited: accepted, callTimeoutMs: 2_000 });
  try {
    await fourth.control("boundary", "stop after source_formula_ledger", { stage: "source_formula_ledger" });
    await fourth.control("auto-on", "turn Auto on");
    const one = await fourth.next();
    await writeTranscript({ subagents: path.join(fourth.claude, "session-1", "subagents"), firstUser: one.prompt, tools: await readAllParts(one.packet), finalText: "", noFinal: true,
      laterUser: ["[Request interrupted by user]"] });
    await until("the deadline passed: technical pause", async () => { const machine = await machineOf(fourth.task); return machine?.kind === "technical_pause" && machine.cause === "call_outcome_unknown"; });
    const callId = (await readJson(path.join(fourth.blindRun, "state", one.label, "identity.json"))).engine.callId as string;
    assert.equal((await readJson(path.join(fourth.task, "calls", callId, "meta.json"))).status, "unknown");
    await harness.closeRequest(fourth.blindRun, { epoch: 1, req: one.label, reason: "fixture of run-04 req-0007: interrupted, its deadline passed" });
    await fourth.restart(90 * 60_000);
    await fourth.control("auto-on", "after the restart: Auto on", { req: one.label });
    await fourth.control("exit", "exit retry_after_check", { exit: "retry_after_check", req: one.label });
    const two = await fourth.next();
    const loop = `cd "${two.packet.split(path.sep).join("/")}/parts" && for f in part-0*.txt; do echo "== $f"; head -c 200 "$f"; echo; done`;
    await fourth.author(two.prompt, two.packet, "Source formula ledger (run-04x, fixture).\n", [{ name: "Bash", input: { command: loop }, result: "== part-001.txt\nAutoPhysicist" }]);
    await harness.publish(fourth.blindRun, { epoch: 1, req: two.label });
    await until("run-04x at its boundary", async () => (await machineOf(fourth.task))?.kind === "waiting_user");
    await fourth.idle();
    assert.equal((await harness.audit(fourth.blindRun, { epoch: 1, req: two.label })).verdict.contaminated, true);
    got.final4 = await harness.auditFinal(fourth.blindRun);
  } finally { await fourth.stop(); }
  const final4 = got.final4;
  assert.deepEqual([final4.passed, final4.passedExceptClosed, final4.contaminated, final4.closedRequests[0].conditions.sentAfterStopNoAnswer, final4.closedRequests[0].conditions.closedAuthorsClean],
    [false, false, ["req-0002"], false, false]);
  await refused("a run-04-like source", fourth.target, "run-06-from-run-04x", "CARRY_CALLS_UNBOUND",
    /the call of the closed request req-0001, which passedExceptClosed does not accept: its engine call call-[0-9a-f-]+ has status "unknown", not sent_after_stop; .*its authors are not clean/);

  // Every earlier instance and blind run of the chain was only read by the carry and the refusals (run-05-blind's temporary record removed).
  assert.deepEqual(await Promise.all(earlierTrees.map(treeSnapshot)), before, "only read");
});
