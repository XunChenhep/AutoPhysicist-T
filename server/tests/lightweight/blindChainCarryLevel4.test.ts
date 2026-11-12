// M12b preparation part A (design M12b sections 1.3 and 1.5 step 2; coordinator ruling E13): run-10 is carried from run-09, the fourth level
// of the chain run-01 -> run-02 -> run-06 -> run-09 -> run-10. The carry rests on every level's record by sha256 (E13: run-06-blind's
// audit-final, run-06's manifest, run-02-blind's audit-final, run-01-blind's audit-final, run-02's manifest), and run-02's closed call (M10b's
// req-0011, accepted by name when run-06 was carried) is at level 3. Offline, with the real engine, the real relay (127.0.0.1, port from port 0),
// the harness, blind.mjs control against the instance's routes and scripted Plan authors (synthetic text); prepare's export is a miniature
// build. No model is called. As blindChainCarryLevel3.test.ts, with one hop more:
//   - run-01: one stage delivered, its audit-final passed (helpers/blindEarlierInstance.ts);
//   - run-02: carried from run-01; req-0001 closed as M10b's req-0011 was, its in-flight call retired by the standard sequence, the stage asked again
//     and answered; its latest audit-final record is of run-02's real kind (audit rules v11);
//   - run-06: carried from run-02 with --accept-closed-unaudited req-0001; stopGates; one stage answered, passed;
//   - run-09: carried from run-06; stopGates; one stage answered, passed, every carried call unchanged;
//   - run-10: prepare --carry-from run-09 (prepare-run.mjs prepareInstance): levels [1, 2, 3, 4], run-01's calls at level 4, run-02's at 3 (the
//     closed one still "closed, not bound"), run-06's at 2, run-09's own at 1; the five records of the levels further back compared;
//   - every level's manifest or audit-final that is not the file recorded (or a later record of run-09-blind that did not pass) is refused by
//     name, and nothing is built. Every earlier instance and blind run is only read.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { pathToFileURL } from "node:url";
import express from "express";
import { BACKEND_RELEASE_CONTRACT } from "../../src/services/releaseContract.js";
import { BLIND_MODEL, blindUrl, loadBlind, PREPARE_CLI, readAllParts, relayService, REPOSITORY, startRelay, writeTranscript } from "./helpers/blindHarness.js";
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
const prepare = await import(pathToFileURL(PREPARE_CLI).href) as { prepareInstance(options: Record<string, unknown>, inject?: Record<string, unknown>): Promise<Json> };
const RECORDS = ".lightweight-instance";
const quiet = { isListening: async () => false, reparsePoints: async () => [] as string[] };
const sha256 = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");
const exists = (file: string) => fs.lstat(file).then(() => true, () => false);
const readJson = async (file: string) => JSON.parse(await fs.readFile(file, "utf8")) as Json;
const OWNER_NOTE = "Accepted by the owner by name (fixture of the acceptance recorded when run-06 was carried from run-02): req-0001 was closed before the harness copied a closed request's authors.";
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

/** An instance carried from `earlier` as prepare carries it, its blind run, relay, service and routes started, control bound to them (as Level3). */
async function carriedInstance(t: TestContext, root: string, name: string, earlier: string, taskId: string, options: { acceptClosedUnaudited?: { labels: string[]; note: string }; stopGates?: boolean } = {}) {
  const target = path.join(root, name), blindRun = path.join(root, `${name}-blind`), claude = path.join(root, `claude-${name}`);
  await fs.mkdir(path.join(target, "app-data"), { recursive: true });
  await fs.mkdir(path.join(target, RECORDS), { recursive: true });
  const plan = await carry.planCarry({ earlier, taskId, target, blindRun, ...(options.acceptClosedUnaudited ? { acceptClosedUnaudited: options.acceptClosedUnaudited } : {}) }, quiet);
  const manifest = await carry.writeCarryManifest(plan, await carry.copyCarry(plan, target, quiet), target, { deployedRenderer: await carry.deployedReadingRenderer(REPOSITORY) });
  const runtime = path.join(target, "app-data", "live-api", "blind-relay");
  const relay = await startRelay(runtime);
  t.after(() => relay.stop());
  const service = relayService(path.join(target, "app-data"), relay.origin, { callTimeoutMs: 90 * 60_000 });
  await service.start();
  const app = express();
  app.get("/api/health", (_request, response) => { response.json({ status: "ready", projectRoot: target, releaseContract: { fingerprint: BACKEND_RELEASE_CONTRACT.fingerprint } }); });
  app.use(lightweightApp(service));
  const { server, base } = await listen(null, app);
  let closed = false;
  const stop = async () => {
    if (closed) return;
    closed = true;
    await relay.stop(); await service.idle().catch(() => undefined); service.dispose();
    server.closeAllConnections?.(); await new Promise<void>(resolve => server.close(() => resolve()));
  };
  t.after(stop);
  await fs.writeFile(path.join(target, RECORDS, "blind-prepare-record.json"), JSON.stringify({ schemaVersion: "lightweight-blind-prepare-v1", dryRun: false, target, blindRun,
    ports: { frontend: await freePort(), backend: Number(new URL(base).port), relay: relay.port }, fingerprint: { current: BACKEND_RELEASE_CONTRACT.fingerprint },
    carry: { manifest: { file: manifest.file, sha256: manifest.sha256 }, calls: manifest.calls } }));
  await fs.writeFile(path.join(target, RECORDS, "deploy-record.json"), JSON.stringify({ commit: "c".repeat(40), release: { built: { fingerprint: BACKEND_RELEASE_CONTRACT.fingerprint } } }));
  await harness.initRun(blindRun, { relayRuntime: runtime, relayOrigin: relay.origin, relayModel: BLIND_MODEL, tasksRoot: path.join(target, "app-data", "lightweight", "tasks"),
    transcriptRoots: [claude], rotation: 10, carriedCalls: { manifest: manifest.file, sha256: manifest.sha256, calls: manifest.calls }, redispatchGraceMs: 0,
    ...(options.stopGates ? { stopGates: { contamination: true, acceptanceLost: true } } : {}) });
  await harness.beginEpoch(blindRun, { label: `${name} coordinator (fixture)` });
  const task = path.join(target, "app-data", "lightweight", "tasks", taskId);
  return {
    target, blindRun, claude, task, manifest, stop,
    control: (action: string, note: string, extra: Record<string, unknown> = {}) => controlModule.control({ run: blindRun, action, task: taskId, note, ...extra }, { backendOrigin: base }),
    next: async () => {
      const queued = await until(`a request of ${name}`, async () => { const taken = (await harness.intake(blindRun, { epoch: 1 })).queued as Json[]; return taken.length ? taken : null; });
      const label = queued[0].label as string;
      return { label, prompt: (await harness.claim(blindRun, { epoch: 1, req: label })).spawn.prompt as string, packet: path.join(blindRun, "packets", label) };
    },
    author: async (prompt: string, packet: string, answer: string) =>
      writeTranscript({ subagents: path.join(claude, "session-1", "subagents"), firstUser: prompt, tools: await readAllParts(packet), finalText: answer }),
    idle: () => service.idle(taskId),
  };
}
type Carried = Awaited<ReturnType<typeof carriedInstance>>;

/** One stage answered by a clean author up to the boundary; the request audited; audit-final with the services up and the relay idle. */
async function oneStage(instance: Carried, stage: string, answer: string) {
  await instance.control("boundary", `stop after ${stage}`, { stage });
  await instance.control("auto-on", "turn Auto on");
  const one = await instance.next();
  const callId = (await readJson(path.join(instance.blindRun, "state", one.label, "identity.json"))).engine.callId as string;
  await instance.author(one.prompt, one.packet, answer);
  await harness.publish(instance.blindRun, { epoch: 1, req: one.label });
  await until(`${path.basename(instance.target)} at its boundary`, async () => (await machineOf(instance.task))?.kind === "waiting_user");
  await instance.idle();
  await harness.audit(instance.blindRun, { epoch: 1, req: one.label });
  assert.equal((await harness.status(instance.blindRun)).stopGates.stopped, false);
  return { callId, final: await harness.auditFinal(instance.blindRun) };
}

test("M12b part A (E13): a level-4 chain carry run-01 -> run-02 -> run-06 -> run-09 -> run-10 through prepare --carry-from, run-02's closed call at level 3; the five records of the levels further back compared by sha256; every level's manifest or audit-final that is not the file recorded is refused by name and nothing is built", { timeout: 300_000 }, async t => {
  // ---- run-01.
  const e = await earlierInstance(t);
  const root = e.root, taskId = e.taskId;
  const got: Record<string, Json> = {};

  // ---- run-02: carried from run-01; req-0001 closed as M10b's req-0011, its call retired by the standard sequence; req-0002 answered.
  const second = await carriedInstance(t, root, "run-02", e.earlier, taskId);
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
    got.final2 = await harness.auditFinal(second.blindRun);
  } finally { await second.stop(); }
  assert.deepEqual([got.final2.passed, got.final2.passedExceptClosed, got.final2.closed.map((item: Json) => item.label)], [false, true, ["req-0001"]]);
  // run-02's real record is of audit rules v11: no passedExceptClosed and no audit of the closed request's authors (carried by name only).
  const { passedExceptClosed: _a, closedRequests: _b, conditions: _c, file: _d, ...v11 } = got.final2;
  void _a; void _b; void _c; void _d;
  const v11At = new Date(Date.parse(got.final2.auditedAt) + 1000).toISOString();
  await fs.writeFile(path.join(second.blindRun, `audit-final-${v11At.replace(/[:.]/g, "-")}.json`), `${JSON.stringify({ ...v11, auditRulesVersion: "lightweight-blind-audit-rules-v11", auditedAt: v11At }, null, 2)}\n`);
  const secondCalls = (await fs.readdir(path.join(second.task, "calls"))).filter(name => name.startsWith("call-")).sort();
  const closedCall = (await readJson(path.join(second.blindRun, "state", "req-0001", "identity.json"))).engine.callId as string;
  const retriedCall = (await readJson(path.join(second.blindRun, "state", "req-0002", "identity.json"))).engine.callId as string;

  // ---- run-06: carried from run-02 with the owner's acceptance by name; stopGates; one stage answered; passed.
  const sixth = await carriedInstance(t, root, "run-06", second.target, taskId, { acceptClosedUnaudited: { labels: ["req-0001"], note: OWNER_NOTE }, stopGates: true });
  const manifest6 = await readJson(sixth.manifest.file);
  assert.deepEqual([manifest6.auditFinal.acceptedBy, manifest6.origins], ["passedExceptClosed derived from the record (it predates the field, audit rules v12)",
    { bound: 1, carried: e.callIds.length, closed: 1, levels: [1, 2] }]);
  try { got.sixth = await oneStage(sixth, "source_formula_ledger", "Source formula ledger of the synthetic note (run-06).\n"); } finally { await sixth.stop(); }
  assert.equal(got.sixth.final.passed, true, JSON.stringify(Object.entries(got.sixth.final.conditions).filter(([, holds]) => !holds)));
  const sixthCall = got.sixth.callId as string;

  // ---- run-09: carried from run-06 (level 3 from its view); stopGates; one stage answered; passed, every carried call unchanged.
  const ninth = await carriedInstance(t, root, "run-09", sixth.target, taskId, { stopGates: true });
  const manifest9 = await readJson(ninth.manifest.file);
  assert.deepEqual([manifest9.auditFinal.acceptedBy, manifest9.origins], ["passed", { bound: 1, carried: secondCalls.length, closed: 0, levels: [1, 2, 3] }]);
  try { got.ninth = await oneStage(ninth, "literature_survey", "Literature survey of the synthetic note (run-09).\n"); } finally { await ninth.stop(); }
  const final9 = got.ninth.final, ninthCall = got.ninth.callId as string;
  assert.equal(final9.passed, true, JSON.stringify(Object.entries(final9.conditions).filter(([, holds]) => !holds)));
  assert.deepEqual([final9.engineCalls.carried.count, final9.engineCalls.carried.unchanged, final9.engineCalls.carried.matched], [secondCalls.length + 1, secondCalls.length + 1, true]);

  // ---- run-10: prepare --carry-from run-09 (level 4), through prepare-run.mjs with a miniature export.
  const repository = path.join(root, "repo");
  const validation = path.join(repository, "output", "lightweight-validation");
  const prepareFrom = (name: string) => prepare.prepareInstance({ target: path.join(validation, name), commit: "HEAD", "blind-run": path.join(validation, `${name}-blind`),
    "packets-root": path.join(root, "bp", randomUUID().slice(0, 8)), "carry-from": ninth.target, "carry-task": taskId, transcripts: [path.join(root, "claude-new")] },
  { repository, exportInstance: miniatureExport(sha256("miniature build")), carry: quiet });
  const earlierTrees = [e.earlier, e.blindRun, second.target, second.blindRun, sixth.target, sixth.blindRun, ninth.target, ninth.blindRun];
  const before = await Promise.all(earlierTrees.map(treeSnapshot));

  // Every level refuses by name when its record is not the file recorded; nothing is built; each change is undone after it.
  const manifest2 = await readJson(second.manifest.file);
  const refused = async (what: string, code: string, reason: RegExp, change: () => Promise<() => Promise<void>>) => {
    const undo = await change();
    try {
      const name = `run-10-refused-${randomUUID().slice(0, 8)}`;
      const error = await prepareFrom(name).then(() => assert.fail(`${what}: prepare did not refuse`), (caught: Json) => caught);
      assert.equal(error.code, code, `${what}: ${error.message}`);
      assert.match(error.message, reason, what);
      assert.match(error.message, /Nothing was created\.$/, what);
      assert.deepEqual([await exists(path.join(validation, name)), await exists(path.join(validation, `${name}-blind`))], [false, false], `${what}: nothing built`);
    } finally { await undo(); }
  };
  const appended = (file: string) => async () => { const bytes = await fs.readFile(file); await fs.appendFile(file, "\n"); return async () => { await fs.writeFile(file, bytes); }; };
  const escaped = (file: string) => file.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const recordChanged = (file: string) => new RegExp(`names audit-final records of the levels further back that are not the files it recorded: .*${escaped(file)} has sha256 [0-9a-f]{64}, not the [0-9a-f]{64} recorded`);
  const manifestChanged = (file: string) => new RegExp(`names carry manifests of the levels further back that are not the files it recorded: .*${escaped(file)} has sha256 [0-9a-f]{64}, not the [0-9a-f]{64} recorded`);
  // Level 1: run-09's own manifest (run.json names it by sha256), and a later record of run-09-blind that did not pass.
  await refused("run-09's own manifest changed", "CARRY_CALLS_UNBOUND", /carries calls itself, and its carry manifest cannot be used/, appended(ninth.manifest.file));
  const latest9 = path.join(ninth.blindRun, (await fs.readdir(ninth.blindRun)).filter(name => /^audit-final-.+\.json$/.test(name)).sort().at(-1)!);
  const later9 = path.join(ninth.blindRun, "audit-final-9999-12-31T00-00-00-000Z.json");
  await refused("a later record of run-09-blind that did not pass", "CARRY_AUDIT_UNUSABLE", /cannot be used: it did not pass, and no request of it is closed/, async () => {
    const record = await readJson(latest9);
    await fs.writeFile(later9, JSON.stringify({ ...record, auditedAt: "9999-12-31T00:00:00.000Z", passed: false, conditions: { ...record.conditions, noFindings: false } }));
    return async () => { await fs.rm(later9); };
  });
  // Level 2: run-06-blind's audit-final and run-06's manifest, as run-09's manifest records them.
  assert.equal(manifest9.auditFinal.file.startsWith(sixth.blindRun + path.sep), true);
  await refused("run-06-blind's audit-final changed", "CARRY_AUDIT_UNUSABLE", recordChanged(manifest9.auditFinal.file), appended(manifest9.auditFinal.file));
  assert.equal(manifest9.previousManifest.file, sixth.manifest.file);
  await refused("run-06's manifest changed", "CARRY_CALLS_UNBOUND", manifestChanged(sixth.manifest.file), appended(sixth.manifest.file));
  // Level 3: run-02-blind's audit-final (its v11 record) and run-02's manifest.
  assert.equal(manifest6.auditFinal.file.startsWith(second.blindRun + path.sep) && /lightweight-blind-audit-rules-v11/.test(await fs.readFile(manifest6.auditFinal.file, "utf8")), true);
  await refused("run-02-blind's audit-final changed", "CARRY_AUDIT_UNUSABLE", recordChanged(manifest6.auditFinal.file), appended(manifest6.auditFinal.file));
  await refused("run-02's manifest changed", "CARRY_CALLS_UNBOUND", manifestChanged(second.manifest.file), appended(second.manifest.file));
  // Level 4: run-01-blind's audit-final.
  assert.equal(manifest2.auditFinal.file, e.auditFile);
  await refused("run-01-blind's audit-final changed", "CARRY_AUDIT_UNUSABLE", recordChanged(e.auditFile), appended(e.auditFile));
  // The changes were undone byte for byte (their times are the undo's): the contents of every earlier tree are as before.
  const contents = (snapshots: Map<string, string>[]) => snapshots.map(snapshot => new Map([...snapshot].map(([name, value]) => [name, value.split(" ").slice(0, 3).join(" ")])));
  assert.deepEqual(contents(await Promise.all(earlierTrees.map(treeSnapshot))), contents(before), "every refusal only read the earlier levels, and each change was undone");
  const beforeCarry = await Promise.all(earlierTrees.map(treeSnapshot));

  // The carry itself: levels [1, 2, 3, 4], the closed call at level 3, every call carried, the five records compared.
  const record = await prepareFrom("run-10");
  const tenthCalls = [...secondCalls, sixthCall, ninthCall].sort();
  assert.deepEqual([record.carry.calls, record.carry.origins, record.carry.auditFinal.acceptedBy, record.carry.auditFinal.closedUnauditedAccepted],
    [tenthCalls.length, { bound: 1, carried: secondCalls.length + 1, closed: 0, levels: [1, 2, 3, 4] }, "passed", []]);
  const manifest10 = await readJson(record.carry.manifest.file);
  const byCall = new Map(manifest10.calls.map((call: Json) => [call.callId, call]));
  const shape = (callId: string) => { const call = byCall.get(callId) as Json; return [call.origin, call.level, call.closed === true, call.request, (call.via ?? []).map((hop: Json) => hop.blindRun),
    (call.via ?? []).map((hop: Json) => hop.boundBy?.blindRun ?? null)]; };
  for (const callId of e.callIds) assert.deepEqual(shape(callId), ["carried", 4, false, "req-0001", [ninth.blindRun, sixth.blindRun, second.blindRun], [e.blindRun, e.blindRun, e.blindRun]], `run-01's ${callId}`);
  assert.deepEqual(shape(closedCall), ["carried", 3, true, "req-0001", [ninth.blindRun, sixth.blindRun], [second.blindRun, second.blindRun]], "run-02's closed call at level 3, still bound by no request");
  assert.equal((byCall.get(closedCall) as Json).binding, "closed, not bound");
  assert.deepEqual(shape(retriedCall), ["carried", 3, false, "req-0002", [ninth.blindRun, sixth.blindRun], [second.blindRun, second.blindRun]]);
  assert.deepEqual(shape(sixthCall), ["carried", 2, false, "req-0001", [ninth.blindRun], [sixth.blindRun]]);
  assert.deepEqual(shape(ninthCall), ["bound", 1, false, "req-0001", [], []]);
  // The records of the levels further back (E13): run-06-blind's, run-02-blind's and run-01-blind's audit-final, run-06's and run-02's manifest.
  assert.deepEqual([manifest10.previousManifest.file, manifest10.previousManifest.sha256], [ninth.manifest.file, ninth.manifest.sha256]);
  const compared = manifest10.previousManifest.earlierLevelsCompared.map((item: Json) => [item.kind, item.file, item.sha256]);
  const expectedRecords = [["audit-final", manifest9.auditFinal.file], ["audit-final", manifest6.auditFinal.file], ["audit-final", e.auditFile], ["manifest", sixth.manifest.file], ["manifest", second.manifest.file]];
  assert.deepEqual(compared.map(([kind, file]: string[]) => `${kind} ${file}`).sort(), expectedRecords.map(([kind, file]) => `${kind} ${file}`).sort());
  for (const [, file, digest] of compared) assert.equal(sha256(await fs.readFile(file)), digest, file);
  // run-10's blind run: the default instruction (v4), the tool-offering self-test required, the stop gates on, every call carried and unchanged.
  const run10 = await readJson(path.join(validation, "run-10-blind", "run.json"));
  assert.deepEqual([run10.instruction.version, run10.programToolSelftest, run10.stopGates, run10.carriedCalls.calls], ["lightweight-blind-instruction-v4", true, { contamination: true, acceptanceLost: true }, tenthCalls.length]);
  const carriedNow = (await runModule.engineCallsOf(await harness.loadRun(path.join(validation, "run-10-blind")))).carried;
  assert.deepEqual([carriedNow.count, carriedNow.unchanged, carriedNow.changed, carriedNow.missing, carriedNow.matched], [tenthCalls.length, tenthCalls.length, [], [], true]);
  assert.deepEqual(await Promise.all(earlierTrees.map(treeSnapshot)), beforeCarry, "the carry only read the earlier levels (times too)");
});
