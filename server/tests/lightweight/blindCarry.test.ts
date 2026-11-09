// M10b preparation: a task of an earlier blind instance carried into a new one (prepare-run.mjs prepare --carry-from
// --carry-task; tools/lightweight/blind/carry.mjs and carried.mjs; audit rules v10; blind-procedure.md section
// "M10b 部署（带入任务）"). The earlier instance is made here the way run-01 was: the real engine sends its first request to
// the real relay (127.0.0.1, port from port 0), a blind run takes it in, a scripted Plan author answers, the answer is
// published and audited, and audit-final passes; then its services stop. The carry copies only the task and the shared
// cache (checked file by file, through a staging directory), writes the manifest, and never writes under the earlier
// instance or its blind run (both hashed before and after). The new run's audit reports the carried calls apart, fails on
// a change, loss or addition in them and on an unbound call of its own, and never binds a request to a carried call.
// No model is called; nothing binds an instance port.
import assert from "node:assert/strict";
import { once } from "node:events";
import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { isFinalExecutionStatus, type ExecutionStatus } from "../../src/lightweight/tools/python.js";
import {
  BLIND_DIR, BLIND_MODEL, blindUrl, loadBlind, readAllParts, relayInbox, relayService, startRelay, waitForInbox, writeTranscript,
} from "./helpers/blindHarness.js";
import { earlierInstance, freePort, type Earlier } from "./helpers/blindEarlierInstance.js";
import { miniatureExport } from "./helpers/blindMiniatureExport.js";
import { tempDirectory } from "./helpers/taskFixture.js";

/* eslint-disable @typescript-eslint/no-explicit-any -- the harness is plain ESM; its results are JSON of many shapes */
interface CarryInject {
  isListening?: (port: number) => Promise<string | false>; reparsePoints?: (paths: string[]) => Promise<string[]>; readFile?: (file: string) => Promise<Buffer>;
  afterRename?: (destination: string) => Promise<void>; afterAtRest?: (taskRoot: string) => Promise<void>; rename?: (from: string, to: string) => Promise<void>;
}
interface PrepareModule {
  prepareInstance(options: Record<string, unknown>, inject?: { repository?: string; carry?: CarryInject;
    exportInstance?: (target: string, commit: string) => Promise<{ status: number | null; stdout: string; stderr: string }> }): Promise<any>;
  abandonPrepare(options: { target: string; evidence?: string }, inject?: { repository?: string }): Promise<any>;
  verifyInstance(options: { target: string }, inject?: { ports: { frontend: number; backend: number; relay: number } }): Promise<any>;
  verifyFirstCall(options: { target: string; task: string }): Promise<any>;
  reinitBlindRun(options: { target: string; reason: string }): Promise<any>;
}
interface CarryModule {
  carryOptions(options: Record<string, unknown>): { earlier: string; taskId: string } | null;
  planCarry(options: { earlier: string; taskId: string; target: string; blindRun?: string; packetsRoot?: string }, inject?: CarryInject): Promise<any>;
  copyCarry(plan: any, target: string, inject?: CarryInject): Promise<any>;
  writeCarryManifest(plan: any, copied: any, target: string): Promise<{ file: string; sha256: string; calls: number; files: number; bytes: number }>;
  FINAL_EXECUTION_STATUSES: readonly string[];
}
/* eslint-enable @typescript-eslint/no-explicit-any */
const { run: harness } = await loadBlind();
const carry = await import(blindUrl("carry.mjs")) as CarryModule;
const sha256 = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");
const exists = (file: string) => fs.lstat(file).then(() => true, () => false);
const RECORDS = ".lightweight-instance";
const quiet: CarryInject = { isListening: async () => false, reparsePoints: async () => [] };

/** Every entry below root without following links: files with size, sha256 and mtime, directories, links. */
async function snapshot(root: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const walk = async (directory: string, prefix: string) => {
    for (const name of (await fs.readdir(directory)).sort()) {
      const full = path.join(directory, name), rel = prefix ? `${prefix}/${name}` : name;
      const info = await fs.lstat(full);
      if (info.isSymbolicLink()) out.set(rel, `link ${await fs.readlink(full)}`);
      else if (info.isDirectory()) { out.set(rel, "dir"); await walk(full, rel); }
      else out.set(rel, `file ${info.size} ${sha256(await fs.readFile(full))} ${info.mtimeMs}`);
    }
  };
  await walk(root, "");
  return out;
}
const files = async (root: string) => new Map([...(await snapshot(root))].filter(([, value]) => value.startsWith("file")).map(([key, value]) => [key, value.split(" ")[2]]));

/** A new instance directory as prepare leaves it before the carry (its records directory and an empty app-data/). */
async function newInstance(root: string, name = "new-instance"): Promise<string> {
  const target = path.join(root, name);
  await fs.mkdir(path.join(target, "app-data"), { recursive: true });
  await fs.mkdir(path.join(target, RECORDS), { recursive: true });
  return target;
}

async function carried(e: Earlier, inject: CarryInject = quiet) {
  const target = await newInstance(e.root);
  const plan = await carry.planCarry({ earlier: e.earlier, taskId: e.taskId, target }, inject);
  const copied = await carry.copyCarry(plan, target, inject);
  const manifest = await carry.writeCarryManifest(plan, copied, target);
  return { target, plan, copied, manifest, tasksRoot: path.join(target, "app-data", "lightweight", "tasks") };
}

test("M10b carry: only the task and the shared cache are copied (each file checked, through a staging directory); the manifest lists the files and the task's calls; the earlier instance and its blind run are byte-identical before and after", { timeout: 120_000 }, async t => {
  const e = await earlierInstance(t);
  const before = await snapshot(e.earlier), beforeBlind = await snapshot(e.blindRun);
  const target = await newInstance(e.root);
  // The real checks: nothing listens on the earlier ports, the reparse-point check of the platform.
  const plan = await carry.planCarry({ earlier: e.earlier, taskId: e.taskId, target });
  assert.equal(await fs.stat(path.join(target, "app-data", "lightweight")).then(() => true, () => false), false, "planning writes nothing");
  const copied = await carry.copyCarry(plan, target);
  const manifest = await carry.writeCarryManifest(plan, copied, target);

  // Exactly the task and the cache, byte for byte; nothing else of the earlier app-data.
  const source = path.join(e.appData, "lightweight");
  const copiedFiles = await files(path.join(target, "app-data", "lightweight"));
  const expected = new Map([...await files(source)].filter(([name]) => name.startsWith(`tasks/${e.taskId}/`) || name.startsWith("cache/")));
  assert.deepEqual(copiedFiles, expected);
  assert.ok([...copiedFiles.keys()].some(name => name.startsWith("cache/search/")), "the shared cache is carried");
  assert.deepEqual(await fs.readdir(path.join(target, "app-data")), ["lightweight"], "no staging directory is left");
  assert.deepEqual((await fs.readdir(path.join(target, "app-data", "lightweight", "tasks"))), [e.taskId], "no other task");
  const sourceAnswer = await fs.stat(path.join(e.tasksRoot, e.taskId, "calls", e.callIds[0], "meta.json"));
  const copyAnswer = await fs.stat(path.join(target, "app-data", "lightweight", "tasks", e.taskId, "calls", e.callIds[0], "meta.json"));
  assert.ok(Math.abs(sourceAnswer.mtimeMs - copyAnswer.mtimeMs) < 2, "the source's times are kept");

  // The manifest.
  const record = JSON.parse(await fs.readFile(manifest.file, "utf8"));
  assert.equal(manifest.file, path.join(target, RECORDS, "carry-manifest.json"));
  assert.equal(manifest.sha256, sha256(await fs.readFile(manifest.file)));
  assert.equal(record.schemaVersion, "lightweight-blind-carry-v1");
  assert.deepEqual([record.earlier.instance, record.earlier.commit, record.earlier.releaseFingerprint, record.earlierBlindRun], [e.earlier, "c".repeat(40), "f".repeat(64), e.blindRun]);
  assert.deepEqual([record.auditFinal.file, record.auditFinal.sha256, record.auditFinal.auditRulesVersion, record.auditFinal.passed, record.auditFinal.acceptedBy],
    [e.auditFile, sha256(await fs.readFile(e.auditFile)), "lightweight-blind-audit-rules-v16", true, "passed"]);
  // M11a part B: a one-level carry: every call bound by a request of the earlier run (origin bound, level 1), no previous manifest, no closed request.
  assert.deepEqual([record.previousManifest, record.closedRequests, record.origins], [null, [], { bound: e.callIds.length, carried: 0, closed: 0, levels: [1] }]);
  assert.deepEqual(new Map(record.files.map((file: { path: string; sha256: string }) => [file.path, file.sha256])), expected);
  const sourceSizes = new Map([...await snapshot(source)].filter(([, value]) => value.startsWith("file")).map(([key, value]) => [key, Number(value.split(" ")[1])]));
  for (const file of record.files as { path: string; size: number }[]) assert.equal(file.size, sourceSizes.get(file.path), `${file.path}: size`);
  assert.equal(record.calls.length, e.callIds.length);
  assert.equal(manifest.calls, e.callIds.length);
  const [call] = record.calls;
  assert.deepEqual([call.taskId, call.callId, call.modelId, call.request, call.status], [e.taskId, e.callIds[0], BLIND_MODEL, "req-0001", "received"]);
  const callDir = await files(path.join(e.tasksRoot, e.taskId, "calls", e.callIds[0]));
  assert.deepEqual(new Map(Object.entries(call.files)), callDir, "every file of the call directory with its sha256");
  // The delivery the audit-final checked, on the bytes carried: the recorded answer.txt is the answer req-0001 published into its chain.
  const chainedAnswer = sha256(await fs.readFile(path.join(e.blindRun, "state", "req-0001", "answer.txt")));
  assert.deepEqual([call.promptSha256, call.answerSha256, call.finishReason, call.files["answer.txt"]], [call.files["request.md"], chainedAnswer, "stop", chainedAnswer]);
  assert.equal(record.checks.delivery.calls, e.callIds.length);
  assert.ok(["answer.txt", "meta.json", "request.md", "inputs.json"].every(name => Object.hasOwn(call.files, name)));
  assert.deepEqual(record.notCarried.appData, ["live-api", "model-key.bin", "sandboxes", "sessions", "settings.json", "uploads"]);
  assert.deepEqual(record.notCarried.lightweight, ["model-limits.json"]);
  assert.deepEqual(record.notCarried.otherTasks, [e.otherTask]);
  assert.equal(record.checks.reparsePoints.found, 0);

  // Nothing was written under the earlier instance or its blind run.
  assert.deepEqual(await snapshot(e.earlier), before);
  assert.deepEqual(await snapshot(e.blindRun), beforeBlind);
});

test("M10b carry refusals: each precondition refuses with a named error, creates nothing and writes nothing under the earlier instance", { timeout: 180_000 }, async t => {
  const e = await earlierInstance(t);
  const target = path.join(e.root, "never-made");
  const refused = async (code: string, inject: CarryInject = quiet, options: { earlier?: string; taskId?: string; target?: string } = {}) => {
    const before = await snapshot(e.earlier), beforeBlind = await snapshot(e.blindRun);
    await assert.rejects(carry.planCarry({ earlier: options.earlier ?? e.earlier, taskId: options.taskId ?? e.taskId, target: options.target ?? target }, inject),
      (error: { code?: string; message: string }) => { assert.equal(error.code, code, error.message); assert.match(error.message, /Nothing was created\./); return true; });
    assert.equal(await fs.stat(target).then(() => true, () => false), false, `${code}: the target is not made`);
    assert.deepEqual(await snapshot(e.earlier), before, `${code}: nothing written under the earlier instance`);
    assert.deepEqual(await snapshot(e.blindRun), beforeBlind, `${code}: nothing written under the earlier blind run`);
  };
  const task = path.join(e.tasksRoot, e.taskId);
  const keep = async (file: string, change: () => Promise<void>, check: () => Promise<void>) => {
    const bytes = await fs.readFile(file);
    await change();
    try { await check(); } finally { await fs.writeFile(file, bytes); }
  };

  // Options: both or neither, and a task id.
  assert.equal(carry.carryOptions({}), null);
  assert.throws(() => carry.carryOptions({ "carry-from": e.earlier }), { code: "CARRY_OPTIONS" });
  assert.throws(() => carry.carryOptions({ "carry-task": e.taskId }), { code: "CARRY_OPTIONS" });
  assert.throws(() => carry.carryOptions({ "carry-from": e.earlier, "carry-task": "run-01" }), { code: "CARRY_OPTIONS" });
  // The earlier instance: prepared by this script, not a dry run, not the target.
  await refused("CARRY_SAME_INSTANCE", quiet, { target: path.join(e.earlier, "inner") });
  const notAnInstance = path.join(e.root, "not-an-instance");
  await fs.mkdir(notAnInstance);
  await refused("CARRY_EARLIER_NOT_PREPARED", quiet, { earlier: notAnInstance });
  const recordFile = path.join(e.earlier, RECORDS, "blind-prepare-record.json");
  await keep(recordFile, async () => {
    const record = JSON.parse(await fs.readFile(recordFile, "utf8"));
    await fs.writeFile(recordFile, JSON.stringify({ ...record, dryRun: true }));
  }, () => refused("CARRY_EARLIER_NOT_PREPARED"));
  // Its services: a real listener on the recorded backend port, and the injected check.
  const listener = http.createServer((_request, response) => response.end("{}"));
  listener.listen(0, "127.0.0.1");
  await once(listener, "listening");
  t.after(() => new Promise<void>(resolve => listener.close(() => resolve())));
  await keep(recordFile, async () => {
    const record = JSON.parse(await fs.readFile(recordFile, "utf8"));
    await fs.writeFile(recordFile, JSON.stringify({ ...record, ports: { ...record.ports, backend: (listener.address() as AddressInfo).port } }));
  }, () => refused("CARRY_EARLIER_RUNNING", { reparsePoints: quiet.reparsePoints }));
  await refused("CARRY_EARLIER_RUNNING", { ...quiet, isListening: async port => (port === JSON.parse(await fs.readFile(recordFile, "utf8")).ports.relay ? "listening on 127.0.0.1" : false) });
  // The task: present, no engine lock, at rest.
  await refused("CARRY_TASK_NOT_FOUND", quiet, { taskId: `lw-${randomUUID()}` });
  await fs.writeFile(path.join(task, ".engine-lock"), JSON.stringify({ pid: process.pid, nonce: randomUUID() }));
  await refused("CARRY_TASK_LOCKED");
  await fs.rm(path.join(task, ".engine-lock"));
  const stateFile = path.join(task, "run", "state.json");
  const state = JSON.parse(await fs.readFile(stateFile, "utf8"));
  await keep(stateFile, () => fs.writeFile(stateFile, JSON.stringify({ ...state, machine: { kind: "executing", activity: "model_call" } })), () => refused("CARRY_TASK_BUSY"));
  await keep(stateFile, () => fs.writeFile(stateFile, JSON.stringify({ ...state, openCall: { callId: e.callIds[0], stageId: state.position.stageId } })), () => refused("CARRY_TASK_BUSY"));
  const metaFile = path.join(task, "calls", e.callIds[0], "meta.json");
  await keep(metaFile, async () => {
    const meta = JSON.parse(await fs.readFile(metaFile, "utf8"));
    await fs.writeFile(metaFile, JSON.stringify({ ...meta, status: "sent" }));
  }, () => refused("CARRY_TASK_BUSY"));
  const redoIntent = path.join(task, "run", "redo-intent.json");
  await fs.writeFile(redoIntent, JSON.stringify({ status: "pending", stageId: "reference_intake", redoId: "r" }));
  await refused("CARRY_TASK_BUSY");
  await fs.rm(redoIntent);
  // What is copied: a junction, a reparse point the check reports, a file that cannot be read.
  const junction = path.join(e.appData, "lightweight", "cache", "search", "linked");
  await fs.symlink(path.join(e.root, "claude-projects"), junction, "junction");
  await refused("CARRY_LINK");
  await fs.rm(junction, { recursive: false, force: true }).catch(async () => fs.rmdir(junction));
  assert.equal(await fs.lstat(junction).then(() => true, () => false), false);
  const flagged = path.join(e.appData, "lightweight", "cache", "acquire", "4567ef01", "meta.json");
  await refused("CARRY_LINK", { isListening: quiet.isListening, reparsePoints: async paths => paths.filter(item => item === flagged) });
  await refused("CARRY_UNREADABLE", { ...quiet, readFile: async file => { if (file === flagged) throw Object.assign(new Error("denied"), { code: "EACCES" }); return fs.readFile(file); } });
  // The earlier blind run: a call no request answered, no audit-final, one that did not pass, one of another chain.
  const extraCall = path.join(task, "calls", `call-${randomUUID()}`);
  await fs.cp(path.join(task, "calls", e.callIds[0]), extraCall, { recursive: true });
  const extraMeta = JSON.parse(await fs.readFile(path.join(extraCall, "meta.json"), "utf8"));
  await fs.writeFile(path.join(extraCall, "meta.json"), JSON.stringify({ ...extraMeta, callId: path.basename(extraCall) }));
  await refused("CARRY_CALLS_UNBOUND");
  await fs.rm(extraCall, { recursive: true });
  const aside = `${e.auditFile}.aside`;
  await fs.rename(e.auditFile, aside);
  await refused("CARRY_AUDIT_UNUSABLE");
  await fs.rename(aside, e.auditFile);
  const failed = path.join(e.blindRun, "audit-final-9999-12-31T00-00-00-000Z.json");
  await fs.writeFile(failed, JSON.stringify({ ...JSON.parse(await fs.readFile(e.auditFile, "utf8")), passed: false, auditedAt: "9999-12-31T00:00:00.000Z" }));
  await refused("CARRY_AUDIT_UNUSABLE");
  await fs.rm(failed);
  // Last (it cannot be undone): a chain record after the audit-final, which then audited another chain.
  await harness.recordOperatorInput(e.blindRun, { kind: "other", note: "a record after the audit-final" });
  await refused("CARRY_AUDIT_UNUSABLE");
});

test("M10b carry refusals (review): the rest of the preconditions, each on its own with its named error and its reason — a pending link intent, a tool operation without its result, a request.md changed after the audit, an answer.txt, finish reason or status that is not the delivery the audit-final checked, an audit-final whose engine calls were not matched under this tasks root or that did not audit the request, a blind run of another tasks root; nothing is created or written under the earlier instance or its blind run, and the task is accepted again once each is undone", { timeout: 180_000 }, async t => {
  const e = await earlierInstance(t);
  const target = path.join(e.root, "never-made");
  const refused = async (code: string, reason: RegExp) => {
    const before = await snapshot(e.earlier), beforeBlind = await snapshot(e.blindRun);
    await assert.rejects(carry.planCarry({ earlier: e.earlier, taskId: e.taskId, target }, quiet), (error: { code?: string; message: string }) => {
      assert.equal(error.code, code, error.message);
      assert.match(error.message, reason);
      assert.match(error.message, /Nothing was created\./);
      return true;
    });
    assert.equal(await exists(target), false, `${code}: the target is not made`);
    assert.deepEqual(await snapshot(e.earlier), before, `${code}: nothing written under the earlier instance`);
    assert.deepEqual(await snapshot(e.blindRun), beforeBlind, `${code}: nothing written under the earlier blind run`);
  };
  const accepted = async () => assert.equal((await carry.planCarry({ earlier: e.earlier, taskId: e.taskId, target }, quiet)).calls.length, e.callIds.length);
  const keep = async (file: string, change: () => Promise<void>, check: () => Promise<void>) => {
    const bytes = await fs.readFile(file);
    await change();
    try { await check(); } finally { await fs.writeFile(file, bytes); }
  };
  const task = path.join(e.tasksRoot, e.taskId);
  const callDir = path.join(task, "calls", e.callIds[0]);
  await accepted();

  // The task at rest: a link intent that is not completed; a tool operation whose result is not saved.
  const linkIntent = path.join(task, "run", "link-intent.json");
  assert.equal(await exists(linkIntent), false);
  await fs.writeFile(linkIntent, JSON.stringify({ status: "pending", linkId: "l" }));
  await refused("CARRY_TASK_BUSY", /the link intent run\/link-intent\.json is pending/);
  await fs.rm(linkIntent);
  const ops = path.join(callDir, "ops");
  const opsExisted = await exists(ops);
  await fs.mkdir(ops, { recursive: true });
  await fs.writeFile(path.join(ops, "99.json"), JSON.stringify({ status: "running" }));
  await refused("CARRY_TASK_BUSY", new RegExp(`tool operation ${e.callIds[0]}/ops/99\\.json is running`));
  await fs.rm(path.join(ops, "99.json"));
  if (!opsExisted) await fs.rmdir(ops);
  await accepted();

  // M11a review, chunk 4: a program run whose execution record has no end (starting, running) or cannot be read was in flight when
  // the earlier backend stopped (its next start or its engine reconciles it); a run with its end recorded is at rest.
  const executions = path.join(task, "run", "executions");
  const executionsExisted = await exists(executions);
  const execId = "user-tool-00000000-0000-4000-8000-0000000000c4";
  const execDir = path.join(executions, execId);
  await fs.mkdir(execDir, { recursive: true });
  const execRecord = path.join(execDir, "record.json");
  for (const status of ["running", "starting"]) {
    await fs.writeFile(execRecord, JSON.stringify({ schemaVersion: 1, execId, requestedBy: "user", status }));
    await refused("CARRY_TASK_BUSY", new RegExp(`program run ${execId} is ${status} \\(its execution record has no end`));
  }
  await fs.writeFile(execRecord, "{ not json");
  await refused("CARRY_TASK_BUSY", new RegExp(`program run ${execId} has no readable execution record`));
  await fs.writeFile(execRecord, JSON.stringify({ schemaVersion: 1, execId, requestedBy: "user", status: "interrupted" }));
  await accepted();
  await fs.rm(execDir, { recursive: true });
  if (!executionsExisted) await fs.rmdir(executions);
  await accepted();

  // The binding: the call's request.md changed after the audit (one byte appended) no longer is the prompt its request's identity names.
  const requestMd = path.join(callDir, "request.md");
  await keep(requestMd, () => fs.appendFile(requestMd, " "), () => refused("CARRY_CALLS_UNBOUND", /req-0001's identity does not name its request\.md bytes now/));

  // The delivery the audit-final checked (engine_answer_differs, engine_finish_reason_differs), on the bytes that would be carried:
  // an answer.txt changed after it, a finish reason and a status other than the ones it saw.
  const answer = path.join(callDir, "answer.txt");
  await keep(answer, () => fs.writeFile(answer, "An answer no author wrote.\n"), () => refused("CARRY_CALLS_UNBOUND", /its answer\.txt has sha256 [0-9a-f]{16}…, not the answer req-0001 published/));
  const metaFile = path.join(callDir, "meta.json");
  const meta = JSON.parse(await fs.readFile(metaFile, "utf8"));
  assert.deepEqual([meta.status, meta.receipt?.finishReason], ["received", "stop"]);
  await keep(metaFile, () => fs.writeFile(metaFile, JSON.stringify({ ...meta, receipt: { ...meta.receipt, finishReason: "length" } })),
    () => refused("CARRY_CALLS_UNBOUND", /the engine recorded finish reason "length"; req-0001 was relayed as stop/));
  await keep(metaFile, () => fs.writeFile(metaFile, JSON.stringify({ ...meta, status: "unknown" })), () => refused("CARRY_CALLS_UNBOUND", /status "unknown", not received/));
  await accepted();

  // The audit-final record (the latest, by auditedAt): its engine calls not matched, matched under another tasks root, or the call's
  // request not among those it audited. A copy of the passing record with only auditedAt changed is accepted.
  const passing = JSON.parse(await fs.readFile(e.auditFile, "utf8"));
  assert.deepEqual([passing.engineCalls.matched, passing.perRequest.length], [true, 1]);
  const later = path.join(e.blindRun, "audit-final-9999-12-31T00-00-00-000Z.json");
  const withLater = async (value: object, check: () => Promise<void>) => {
    await fs.writeFile(later, JSON.stringify({ ...value, auditedAt: "9999-12-31T00:00:00.000Z" }));
    try { await check(); } finally { await fs.rm(later); }
  };
  await withLater({ ...passing, engineCalls: { ...passing.engineCalls, matched: false } }, () => refused("CARRY_AUDIT_UNUSABLE", /its engine calls were not all bound to requests under this tasks root/));
  await withLater({ ...passing, engineCalls: { ...passing.engineCalls, tasksRoot: path.join(e.root, "elsewhere", "tasks") } },
    () => refused("CARRY_AUDIT_UNUSABLE", /its engine calls were not all bound to requests under this tasks root/));
  await withLater({ ...passing, perRequest: passing.perRequest.map((item: { identityKey: string }) => ({ ...item, identityKey: `${item.identityKey}0` })) },
    () => refused("CARRY_CALLS_UNBOUND", /not among the requests the audit-final record audited/));
  await withLater(passing, accepted);

  // The earlier blind run audits another tasks root (run.json), with an audit-final that otherwise fits it (its chain, empty; its
  // engine calls said to be matched under the earlier instance's tasks root): refused for the tasks root it names.
  const other = path.join(e.root, "other-blind");
  await harness.initRun(other, { relayRuntime: path.join(e.root, "other-relay"), relayOrigin: null, relayModel: BLIND_MODEL, tasksRoot: path.join(e.root, "other-app-data", "lightweight", "tasks"),
    transcriptRoots: [path.join(e.root, "claude-other")] });
  const otherRun = sha256(await fs.readFile(path.join(other, "run.json")));
  await fs.writeFile(path.join(other, "audit-final-9999-12-31T00-00-00-000Z.json"), JSON.stringify({ ...passing, run: other, chainRecords: 0, chainHeadSha256: otherRun, runSha256: otherRun,
    auditedAt: "9999-12-31T00:00:00.000Z" }));
  const recordFile = path.join(e.earlier, RECORDS, "blind-prepare-record.json");
  await keep(recordFile, async () => {
    const record = JSON.parse(await fs.readFile(recordFile, "utf8"));
    await fs.writeFile(recordFile, JSON.stringify({ ...record, blindRun: other }));
  }, () => refused("CARRY_AUDIT_UNUSABLE", /audits the tasks under .*other-app-data/));
  await accepted();
});

test("M10b carry locations: neither the target nor the new blind run or its packets root may be, contain or lie in the earlier instance or its blind run (CARRY_SAME_INSTANCE; also through prepare, before anything is exported), a blind run is made only in a new or empty directory (prepare INVALID_OPTION, initRun RUN_DIRECTORY_NOT_EMPTY), and the earlier instance and its blind run stay byte-identical", { timeout: 180_000 }, async t => {
  const e = await earlierInstance(t);
  const before = await snapshot(e.earlier), beforeBlind = await snapshot(e.blindRun);
  const apart = { target: path.join(e.root, "new-instance"), blindRun: path.join(e.root, "new-blind"), packetsRoot: path.join(e.root, "bp-new") };
  const cases: [string, Partial<typeof apart>, RegExp][] = [
    ["the target in the earlier blind run", { target: path.join(e.blindRun, "x") }, /The target .* and the earlier blind run .* contain each other/],
    ["the new blind run = the earlier instance", { blindRun: e.earlier }, /The new blind run .* and the earlier instance .* contain each other/],
    ["the new blind run in the earlier instance", { blindRun: path.join(e.earlier, "blind") }, /The new blind run .* and the earlier instance/],
    ["the new blind run containing both", { blindRun: e.root }, /The new blind run .* and the earlier instance/],
    ["the new blind run = the earlier blind run", { blindRun: e.blindRun }, /The new blind run .* and the earlier blind run/],
    ["the new blind run in the earlier blind run", { blindRun: path.join(e.blindRun, "sub") }, /The new blind run .* and the earlier blind run/],
    ["the new packets root in the earlier instance", { packetsRoot: path.join(e.earlier, "bp") }, /The new packets root .* and the earlier instance/],
    ["the new packets root in the earlier blind run", { packetsRoot: path.join(e.blindRun, "bp") }, /The new packets root .* and the earlier blind run/],
  ];
  for (const [name, change, reason] of cases) {
    await assert.rejects(carry.planCarry({ earlier: e.earlier, taskId: e.taskId, ...apart, ...change }, quiet), (error: { code?: string; message: string }) => {
      assert.equal(error.code, "CARRY_SAME_INSTANCE", `${name}: ${error.message}`);
      assert.match(error.message, reason, name);
      assert.match(error.message, /Nothing was created\./);
      return true;
    }, name);
  }
  assert.equal((await carry.planCarry({ earlier: e.earlier, taskId: e.taskId, ...apart }, quiet)).calls.length, e.callIds.length, "the same places apart are accepted");

  // Through prepare (the harness's own REPOSITORY; a dry run, whose target only has to lie in <repo>/output/): each wrong place is
  // refused before the commit is resolved or anything is exported. The commit given does not exist, so a prepare that let a wrong
  // place through would stop at GIT_FAILED, still before the export.
  const { REPOSITORY } = await import(blindUrl("common.mjs")) as { REPOSITORY: string };
  const prepare = await import(blindUrl("prepare-run.mjs")) as { main(argv: string[]): Promise<unknown> };
  const target = path.join(REPOSITORY, "output", `.m10b-carry-locations-${randomUUID()}`);
  const prepareCases: [string, string, string, string, RegExp][] = [
    ["--blind-run in the earlier instance", path.join(e.earlier, "blind"), path.join(e.root, "bp-1"), "CARRY_SAME_INSTANCE", /The new blind run .* and the earlier instance/],
    ["--blind-run in the earlier blind run", path.join(e.blindRun, "sub"), path.join(e.root, "bp-2"), "CARRY_SAME_INSTANCE", /The new blind run .* and the earlier blind run/],
    ["--packets-root in the earlier blind run", path.join(e.root, "new-blind-3"), path.join(e.blindRun, "bp"), "CARRY_SAME_INSTANCE", /The new packets root .* and the earlier blind run/],
    ["--blind-run = the earlier instance", e.earlier, path.join(e.root, "bp-4"), "INVALID_OPTION", /--blind-run names a new or empty directory/],
    ["--blind-run = the earlier blind run", e.blindRun, path.join(e.root, "bp-5"), "INVALID_OPTION", /--blind-run names a new or empty directory/],
  ];
  for (const [name, blindRun, packetsRoot, code, reason] of prepareCases) {
    await assert.rejects(prepare.main(["prepare", `--target=${target}`, `--commit=${"0".repeat(40)}`, `--blind-run=${blindRun}`, `--packets-root=${packetsRoot}`, "--dry-run",
      `--carry-from=${e.earlier}`, `--carry-task=${e.taskId}`]), (error: { code?: string; message: string }) => {
      assert.equal(error.code, code, `${name}: ${error.message}`);
      assert.match(error.message, reason, name);
      return true;
    }, name);
    assert.equal(await exists(target), false, `${name}: nothing exported`);
    assert.equal(await exists(packetsRoot), false, `${name}: no packets root made`);
  }

  // initRun itself: never in a directory that holds files (an instance, an earlier run, any other), nothing written there; a new or
  // empty directory is made a run.
  const runOptions = { relayRuntime: path.join(e.root, "x-relay"), relayOrigin: null, relayModel: BLIND_MODEL, tasksRoot: e.tasksRoot, transcriptRoots: [path.join(e.root, "claude-x")] };
  await assert.rejects(harness.initRun(e.earlier, runOptions), { code: "RUN_DIRECTORY_NOT_EMPTY" });
  const holding = path.join(e.root, "holds-a-file");
  await fs.mkdir(holding);
  await fs.writeFile(path.join(holding, "notes.txt"), "notes");
  await assert.rejects(harness.initRun(holding, runOptions), (error: { code?: string; message: string }) => error.code === "RUN_DIRECTORY_NOT_EMPTY" && /holds 1 entry \(notes\.txt\)/.test(error.message));
  assert.deepEqual(await fs.readdir(holding), ["notes.txt"], "nothing written");
  const empty = path.join(e.root, "empty-run");
  await fs.mkdir(empty);
  await harness.initRun(empty, runOptions);
  await harness.initRun(path.join(e.root, "new-run"), runOptions);

  assert.deepEqual(await snapshot(e.earlier), before, "nothing written under the earlier instance");
  assert.deepEqual(await snapshot(e.blindRun), beforeBlind, "nothing written under the earlier blind run");
});

test("M10b carry: the tree at its destination is checked after the rename; a file changed, added or lost there refuses (CARRY_COPY_FAILED) and the tree is left for inspection", { timeout: 120_000 }, async t => {
  const e = await earlierInstance(t);
  const plan = await carry.planCarry({ earlier: e.earlier, taskId: e.taskId, target: path.join(e.root, "planned") }, quiet);
  const changes: [string, (destination: string) => Promise<void>, RegExp][] = [
    ["changed", destination => fs.appendFile(path.join(destination, "cache", "search", "0123abcd", "response.bin"), "x"), /cache\/search\/0123abcd\/response\.bin differs/],
    ["added", destination => fs.writeFile(path.join(destination, "cache", "added.txt"), "added"), /cache\/added\.txt is not in the plan/],
    ["lost", destination => fs.rm(path.join(destination, "cache", "acquire", "4567ef01", "meta.json")), /cache\/acquire\/4567ef01\/meta\.json is missing/],
  ];
  for (const [name, change, reason] of changes) {
    const target = await newInstance(e.root, `copy-${name}`);
    await assert.rejects(carry.copyCarry(plan, target, { ...quiet, afterRename: change }), (error: { code?: string; message: string }) => {
      assert.equal(error.code, "CARRY_COPY_FAILED", `${name}: ${error.message}`);
      assert.match(error.message, reason, name);
      assert.match(error.message, /It is left for inspection/);
      return true;
    }, name);
    assert.equal(await exists(path.join(target, "app-data", "lightweight", "tasks", e.taskId)), true, `${name}: left for inspection`);
  }
  const clean = await newInstance(e.root, "copy-clean");
  assert.equal((await carry.copyCarry(plan, clean, { ...quiet, afterRename: async () => undefined })).verified, true, "unchanged after the rename: verified");
});

test("M10b carry: a source file that changes between the check and the copy refuses the copy (CARRY_SOURCE_CHANGED); the staging directory is removed and nothing appears at the destination", { timeout: 120_000 }, async t => {
  const e = await earlierInstance(t);
  const target = await newInstance(e.root);
  const plan = await carry.planCarry({ earlier: e.earlier, taskId: e.taskId, target }, quiet);
  const changed = path.join(e.appData, "lightweight", "cache", "search", "0123abcd", "response.bin");
  await fs.appendFile(changed, " changed");
  await assert.rejects(carry.copyCarry(plan, target, quiet), { code: "CARRY_SOURCE_CHANGED" });
  assert.deepEqual(await fs.readdir(path.join(target, "app-data")), [], "no staging directory, no destination");
  // The services of the earlier instance started meanwhile: refused before anything is copied.
  await assert.rejects(carry.copyCarry(plan, target, { isListening: async () => "listening on 127.0.0.1" }), { code: "CARRY_EARLIER_RUNNING" });
  assert.deepEqual(await fs.readdir(path.join(target, "app-data")), []);
});

test("M10b carry (review 3): which audit-final record is the latest must be decidable — a record that cannot be read, is not JSON, is not an audit-final report or has no readable auditedAt (later or earlier than the passing one), and the staging file an interrupted audit-final write leaves, each refuses (CARRY_AUDIT_UNUSABLE, naming the file) where an older passing record was used before; nothing is created or written, and the task is accepted once the file is moved away", { timeout: 120_000 }, async t => {
  const e = await earlierInstance(t);
  const target = path.join(e.root, "never-made");
  const passing = JSON.parse(await fs.readFile(e.auditFile, "utf8"));
  const later = "audit-final-9999-12-31T00-00-00-000Z.json";
  const failing = Buffer.from(`${JSON.stringify({ ...passing, passed: false, auditedAt: "9999-12-31T00:00:00.000Z" }, null, 2)}\n`);
  const withoutAuditedAt = { ...passing, passed: false };
  delete withoutAuditedAt.auditedAt;
  const refused = async (label: string, reason: RegExp) => {
    const before = await snapshot(e.earlier), beforeBlind = await snapshot(e.blindRun);
    await assert.rejects(carry.planCarry({ earlier: e.earlier, taskId: e.taskId, target }, quiet), (error: { code?: string; message: string }) => {
      assert.equal(error.code, "CARRY_AUDIT_UNUSABLE", `${label}: ${error.message}`);
      assert.match(error.message, reason, label);
      assert.match(error.message, /Nothing was created\./);
      return true;
    }, label);
    assert.equal(await exists(target), false, `${label}: the target is not made`);
    assert.deepEqual(await snapshot(e.earlier), before, `${label}: nothing written under the earlier instance`);
    assert.deepEqual(await snapshot(e.blindRun), beforeBlind, `${label}: nothing written under the earlier blind run`);
  };
  const accepted = async () => assert.equal((await carry.planCarry({ earlier: e.earlier, taskId: e.taskId, target }, quiet)).auditFinal.file, e.auditFile);
  await accepted();
  // The same later failing record, whole: refused because it did not pass (the latest decides).
  await fs.writeFile(path.join(e.blindRun, later), failing);
  await refused("a whole later failing record", /\(audit-final-9999-12-31T00-00-00-000Z\.json\) cannot be used: it did not pass/);
  await fs.rm(path.join(e.blindRun, later));
  const cases: [string, string, Buffer | "directory", RegExp][] = [
    ["the later failing record cut short (an interrupted copy)", later, failing.subarray(0, Math.floor(failing.length / 2)), /audit-final-9999-12-31T00-00-00-000Z\.json is not JSON \(\d+ bytes\)/],
    ["an empty later record", later, Buffer.alloc(0), /audit-final-9999-12-31T00-00-00-000Z\.json is not JSON \(0 bytes\)/],
    ["a directory under a record's name", later, "directory", /audit-final-9999-12-31T00-00-00-000Z\.json cannot be read \(EISDIR\)/],
    ["a later failing record without auditedAt", later, Buffer.from(JSON.stringify(withoutAuditedAt)), /audit-final-9999-12-31T00-00-00-000Z\.json has no auditedAt that can be read \(null\)/],
    ["a later failing record whose auditedAt is not a time", later, Buffer.from(JSON.stringify({ ...passing, passed: false, auditedAt: "yesterday" })), /has no auditedAt that can be read \("yesterday"\)/],
    ["a later record that is not an audit-final report", later, Buffer.from(JSON.stringify({ schemaVersion: "another-record-v1", auditedAt: "9999-12-31T00:00:00.000Z", passed: false })),
      /audit-final-9999-12-31T00-00-00-000Z\.json is not a lightweight-blind-audit-final-v1 record/],
    ["an unreadable record older than the passing one", "audit-final-0000-01-01T00-00-00-000Z.json", Buffer.from("{"), /audit-final-0000-01-01T00-00-00-000Z\.json is not JSON/],
    ["the staging file of an interrupted audit-final write", `.${later}.${randomUUID()}.partial`, failing, /\.audit-final-9999-12-31T00-00-00-000Z\.json\.[0-9a-f-]{36}\.partial is the staging file of an audit-final whose record was never written/],
  ];
  for (const [label, name, content, reason] of cases) {
    const file = path.join(e.blindRun, name);
    if (content === "directory") await fs.mkdir(file); else await fs.writeFile(file, content);
    try {
      await refused(label, reason);
      await refused(label, /which audit-final record of the earlier blind run .* is the latest cannot be told/i);
    } finally { await fs.rm(file, { recursive: true, force: true }); }
  }
  await accepted();
});

test("M10b carry (review 3): what is carried is what the at-rest check judged — a judged file changed after it was judged (run/state.json turned busy at the same size, after the listing), an intent, a tool operation or a call directory that appeared, and an engine lock taken in between, refuse (CARRY_SOURCE_CHANGED, CARRY_TASK_LOCKED) where the changed bytes were planned before; a planned file that vanishes before the copy refuses it by name (CARRY_SOURCE_CHANGED, before: a bare ENOENT)", { timeout: 120_000 }, async t => {
  const e = await earlierInstance(t);
  const target = path.join(e.root, "never-made");
  const task = path.join(e.tasksRoot, e.taskId);
  const refused = async (label: string, inject: CarryInject, code: string, reason: RegExp) => {
    await assert.rejects(carry.planCarry({ earlier: e.earlier, taskId: e.taskId, target }, { ...quiet, ...inject }), (error: { code?: string; message: string }) => {
      assert.equal(error.code, code, `${label}: ${error.message}`);
      assert.match(error.message, reason, label);
      assert.match(error.message, /Nothing was created\./);
      return true;
    }, label);
    assert.equal(await exists(target), false, `${label}: the target is not made`);
  };
  const accepted = async () => assert.equal((await carry.planCarry({ earlier: e.earlier, taskId: e.taskId, target }, quiet)).calls.length, e.callIds.length);
  await accepted();

  // run/state.json judged at rest, then rewritten busy (an open call) with the same size after the files were listed, before
  // they are read and hashed: the size check cannot see it.
  const stateFile = path.join(task, "run", "state.json");
  const rest = await fs.readFile(stateFile);
  const state = JSON.parse(rest.toString("utf8"));
  assert.deepEqual(state.machine, { kind: "waiting_user", reason: "stop_boundary" });
  const busyText = Buffer.from(JSON.stringify({ ...state, machine: { kind: "executing", activity: "model_call" } }, null, 2));
  assert.ok(busyText.length <= rest.length, "the busy state fits in the size of the state at rest");
  const busy = Buffer.concat([busyText, Buffer.alloc(rest.length - busyText.length, 0x20)]);
  try {
    await refused("run/state.json turned busy after the listing", { reparsePoints: async () => { await fs.writeFile(stateFile, busy); return []; } }, "CARRY_SOURCE_CHANGED",
      /The task changed while it was checked \(run\/state\.json changed\)/);
  } finally { await fs.writeFile(stateFile, rest); }

  // Between the at-rest check and the listing: a pending redo intent, a running tool operation, a new call directory, an engine lock.
  const redoIntent = path.join(task, "run", "redo-intent.json");
  const ops = path.join(task, "calls", e.callIds[0], "ops");
  const opsExisted = await exists(ops);
  const newCall = path.join(task, "calls", `call-${randomUUID()}`);
  const executions = path.join(task, "run", "executions");
  const executionsExisted = await exists(executions);
  const lock = path.join(task, ".engine-lock");
  const between: [string, () => Promise<void>, () => Promise<void>, string, RegExp][] = [
    ["a pending redo intent", () => fs.writeFile(redoIntent, JSON.stringify({ status: "pending", stageId: "reference_intake", redoId: "r" })), () => fs.rm(redoIntent, { force: true }),
      "CARRY_SOURCE_CHANGED", /\(run\/redo-intent\.json appeared\)/],
    ["a running tool operation", async () => { await fs.mkdir(ops, { recursive: true }); await fs.writeFile(path.join(ops, "99.json"), JSON.stringify({ status: "running" })); },
      async () => { await fs.rm(path.join(ops, "99.json"), { force: true }); if (!opsExisted) await fs.rm(ops, { recursive: true, force: true }); },
      "CARRY_SOURCE_CHANGED", new RegExp(`\\(calls/${e.callIds[0]}/ops/99\\.json appeared\\)`)],
    ["a new call directory (its request only)", async () => { await fs.mkdir(newCall); await fs.writeFile(path.join(newCall, "request.md"), "A request.\n"); },
      () => fs.rm(newCall, { recursive: true, force: true }), "CARRY_SOURCE_CHANGED", new RegExp(`\\(calls/${path.basename(newCall)} appeared\\)`)],
    // M11a review, chunk 4: an execution record is judged at rest too.
    ["a program run's execution record (running)", async () => {
      await fs.mkdir(path.join(executions, "user-tool-00000000-0000-4000-8000-0000000000c7"), { recursive: true });
      await fs.writeFile(path.join(executions, "user-tool-00000000-0000-4000-8000-0000000000c7", "record.json"), JSON.stringify({ schemaVersion: 1, status: "running" }));
    }, () => fs.rm(executionsExisted ? path.join(executions, "user-tool-00000000-0000-4000-8000-0000000000c7") : executions, { recursive: true, force: true }),
    "CARRY_SOURCE_CHANGED", /\(run\/executions\/user-tool-00000000-0000-4000-8000-0000000000c7\/record\.json appeared\)/],
    ["an engine lock", () => fs.writeFile(lock, JSON.stringify({ pid: process.pid, nonce: randomUUID() })), () => fs.rm(lock, { force: true }),
      "CARRY_TASK_LOCKED", /The task took engine lock file\(s\) \.engine-lock while it was checked/],
  ];
  for (const [label, make, undo, code, reason] of between) {
    try { await refused(label, { afterAtRest: make }, code, reason); } finally { await undo(); }
  }
  await accepted();

  // A planned file that vanished before the copy: refused by name, the staging directory removed, nothing at the destination.
  const newTarget = await newInstance(e.root);
  const plan = await carry.planCarry({ earlier: e.earlier, taskId: e.taskId, target: newTarget }, quiet);
  const vanished = path.join(e.appData, "lightweight", "cache", "acquire", "4567ef01", "meta.json");
  const vanishedBytes = await fs.readFile(vanished);
  await fs.rm(vanished);
  try {
    await assert.rejects(carry.copyCarry(plan, newTarget, quiet), (error: { code?: string; message: string }) => {
      assert.equal(error.code, "CARRY_SOURCE_CHANGED", error.message);
      assert.match(error.message, /cache\/acquire\/4567ef01\/meta\.json cannot be read in the earlier instance after its check \(ENOENT\)/);
      return true;
    });
    assert.deepEqual(await fs.readdir(path.join(newTarget, "app-data")), [], "no staging directory, no destination");
  } finally { await fs.writeFile(vanished, vanishedBytes); }
});

test("M10b audit v10: the new run reports the carried calls apart (not unmatched) and passes; a changed, lost or added file of a carried call, a lost call directory, an unbound call of its own and a changed manifest fail it; intake binds a request only to a call that is not carried", { timeout: 120_000 }, async t => {
  const e = await earlierInstance(t);
  const { target, manifest, tasksRoot } = await carried(e);
  const runtime = path.join(e.root, "new-relay-runtime");
  const runDir = path.join(e.root, "new-blind");
  const carriedCalls = { manifest: manifest.file, sha256: manifest.sha256, calls: manifest.calls };
  await harness.initRun(runDir, { relayRuntime: runtime, relayOrigin: null, relayModel: BLIND_MODEL, tasksRoot, transcriptRoots: [path.join(e.root, "claude-new")], rotation: 5, carriedCalls });
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(runDir, "run.json"), "utf8")).carriedCalls, carriedCalls, "run.json names the manifest (path, sha256, call count)");
  await assert.rejects(harness.initRun(path.join(e.root, "other-blind"), { relayRuntime: runtime, relayOrigin: null, relayModel: BLIND_MODEL, tasksRoot, transcriptRoots: [path.join(e.root, "claude-new")],
    carriedCalls: { ...carriedCalls, sha256: "0".repeat(64) } }), { code: "INVALID_OPTION" }, "a manifest other than the one named is refused");

  const engineCalls = async () => (await harness.auditFinal(runDir, { write: false })).engineCalls;
  const clean = await harness.auditFinal(runDir, { write: false });
  assert.equal(clean.passed, true, JSON.stringify(clean.engineCalls));
  assert.deepEqual([clean.engineCalls.relayModelCalls, clean.engineCalls.unmatched, clean.engineCalls.otherModel, clean.engineCalls.matched], [0, [], [], true]);
  assert.deepEqual([clean.engineCalls.carried.count, clean.engineCalls.carried.unchanged, clean.engineCalls.carried.changed, clean.engineCalls.carried.missing,
    clean.engineCalls.carried.boundByRequest, clean.engineCalls.carried.problem], [e.callIds.length, e.callIds.length, [], [], [], null]);

  const callDir = path.join(tasksRoot, e.taskId, "calls", e.callIds[0]);
  const answer = path.join(callDir, "answer.txt");
  const answerBytes = await fs.readFile(answer);
  await fs.appendFile(answer, "changed");
  let now = await engineCalls();
  assert.deepEqual([now.matched, now.carried.changed.map((item: { callId: string; files: { changed: string[] } }) => [item.callId, item.files.changed])], [false, [[e.callIds[0], ["answer.txt"]]]]);
  await fs.writeFile(answer, answerBytes);
  await fs.writeFile(path.join(callDir, "partial-answer.txt"), "added");
  now = await engineCalls();
  assert.deepEqual([now.matched, now.carried.changed[0].files.added], [false, ["partial-answer.txt"]]);
  await fs.rm(path.join(callDir, "partial-answer.txt"));
  await fs.rename(answer, `${answer}.aside`);
  now = await engineCalls();
  assert.deepEqual([now.matched, now.carried.changed[0].files.missing], [false, ["answer.txt"]]);
  await fs.rename(`${answer}.aside`, answer);
  await fs.rename(callDir, `${callDir}.aside`);
  now = await engineCalls();
  assert.deepEqual([now.matched, now.carried.missing.map((item: { callId: string }) => item.callId), now.unmatched], [false, [e.callIds[0]], []]);
  await fs.rename(`${callDir}.aside`, callDir);
  assert.equal((await engineCalls()).matched, true, "restored");

  // An unbound call of this instance still fails.
  const own = path.join(tasksRoot, e.taskId, "calls", `call-${randomUUID()}`);
  await fs.mkdir(own);
  await fs.writeFile(path.join(own, "meta.json"), JSON.stringify({ callId: path.basename(own), stageId: "source_resolution_digest", status: "sent", model: { id: BLIND_MODEL } }));
  now = await engineCalls();
  assert.deepEqual([now.matched, now.unmatched.map((item: { callId: string }) => item.callId), now.carried.unchanged], [false, [path.basename(own)], e.callIds.length]);
  await fs.rm(own, { recursive: true });

  // A request whose bytes only a carried call has is not taken in; one of a new call with the same bytes binds the new call.
  const requestMd = await fs.readFile(path.join(callDir, "request.md"), "utf8");
  await relayInbox(runtime, [requestMd]);
  await harness.beginEpoch(runDir, { label: "coordinator-1" });
  await assert.rejects(harness.intake(runDir, { epoch: 1 }), (error: { code?: string; message: string }) => error.code === "ENGINE_CALL_CARRIED" && /never binds a carried call/.test(error.message));
  assert.equal(await fs.stat(path.join(runDir, "state", "req-0001")).then(() => true, () => false), false, "nothing was taken in");
  const newTask = `lw-${randomUUID()}`, newCall = `call-${randomUUID()}`;
  await fs.mkdir(path.join(tasksRoot, newTask, "calls", newCall), { recursive: true });
  await fs.writeFile(path.join(tasksRoot, newTask, "calls", newCall, "request.md"), requestMd);
  await fs.writeFile(path.join(tasksRoot, newTask, "calls", newCall, "meta.json"), JSON.stringify({ callId: newCall, stageId: "reference_intake", status: "sent", model: { id: BLIND_MODEL } }));
  const taken = await harness.intake(runDir, { epoch: 1 });
  assert.equal(taken.queued.length, 1);
  const identity = JSON.parse(await fs.readFile(path.join(runDir, "state", "req-0001", "identity.json"), "utf8"));
  assert.deepEqual([identity.engine.taskId, identity.engine.callId], [newTask, newCall], "the new call, never the carried one with the same bytes");
  now = await engineCalls();
  assert.deepEqual([now.matched, now.unmatched, now.carried.boundByRequest], [true, [], []]);

  // A carry manifest changed after the run was made: nothing can be told apart; audit-final and intake refuse.
  const manifestBytes = await fs.readFile(manifest.file);
  await fs.appendFile(manifest.file, " ");
  now = await engineCalls();
  assert.equal(now.matched, false);
  assert.match(now.carried.problem, /not the .* run\.json names/);
  await relayInbox(runtime, ["Another request.\n"], 1_790_000_000_101);
  await assert.rejects(harness.intake(runDir, { epoch: 1 }), { code: "CARRY_MANIFEST_INVALID" });
  await assert.rejects(harness.claim(runDir, { epoch: 1, req: "req-0001" }), { code: "CARRY_MANIFEST_INVALID" });
  await fs.writeFile(manifest.file, manifestBytes);
  void target;
});

test("M10b carried task continued by the new engine: its first request leaves every carried call directory byte-identical, and verify-first-call checks that request, leaving the carried calls out (before: it took the earlier instance's first call)", { timeout: 120_000 }, async t => {
  const e = await earlierInstance(t);
  const { target, manifest, tasksRoot } = await carried(e);
  const prepare = await import(blindUrl("prepare-run.mjs")) as { verifyFirstCall(options: { target: string; task: string }): Promise<any>; blindEnvironment(): Record<string, string> }; // eslint-disable-line @typescript-eslint/no-explicit-any
  const blindRun = path.join(e.root, "new-blind");
  await fs.mkdir(blindRun);
  await fs.writeFile(path.join(target, RECORDS, "blind-prepare-record.json"), JSON.stringify({ target, blindRun,
    carry: { manifest: { file: manifest.file, sha256: manifest.sha256 }, calls: manifest.calls } }));
  // Only carried calls so far: no call of this instance.
  await assert.rejects(prepare.verifyFirstCall({ target, task: e.taskId }), (error: { code?: string; message: string }) => error.code === "NO_CALL" && /carried from an earlier instance/.test(error.message));
  const runtime = path.join(target, "app-data", "live-api", "blind-relay");
  // The service and the relay are stopped before the test ends, also when an assertion fails (the temporary directory is
  // removed after the test, and a running service would hold files in it).
  const relay = await startRelay(runtime);
  const service = relayService(path.join(target, "app-data"), relay.origin, { callTimeoutMs: 90 * 60_000 });
  await service.start();
  try {
    assert.ok((await service.setBoundary(e.taskId, { stopAfterStageId: "source_resolution_digest" })).ok);
    assert.ok((await service.advance(e.taskId, {})).ok);
    await waitForInbox(runtime, 1);
    const result = await prepare.verifyFirstCall({ target, task: e.taskId });
    assert.equal(result.passed, true, JSON.stringify(result));
    assert.deepEqual([result.carriedCallsExcluded, result.first.stageId, result.first.status, result.first.timeoutMs, e.callIds.includes(result.first.callId)],
      [e.callIds.length, "source_resolution_digest", "sent", 90 * 60_000, false]);
    // The earlier instance's first call had the engine's default deadline: taken as the first call, it would not have passed.
    const oldTimer = JSON.parse(await fs.readFile(path.join(tasksRoot, e.taskId, "service", "timers", `${e.callIds[0]}.json`), "utf8"));
    assert.notEqual(oldTimer.timeoutMs, 90 * 60_000);
    // The carried call directories are as carried; the new call is this instance's (unbound here: no blind run took it in).
    const runDir = path.join(e.root, "new-audit");
    await harness.initRun(runDir, { relayRuntime: path.join(e.root, "empty-relay"), relayOrigin: null, relayModel: BLIND_MODEL, tasksRoot, transcriptRoots: [path.join(e.root, "claude-new")],
      carriedCalls: { manifest: manifest.file, sha256: manifest.sha256, calls: manifest.calls } });
    const engineCalls = (await harness.auditFinal(runDir, { write: false })).engineCalls;
    assert.deepEqual([engineCalls.carried.unchanged, engineCalls.carried.changed, engineCalls.carried.missing, engineCalls.unmatched.map((item: { callId: string }) => item.callId)],
      [e.callIds.length, [], [], [result.first.callId]]);
  } finally {
    await service.stop(e.taskId).catch(() => undefined);
    await service.idle().catch(() => undefined);
    service.dispose();
    await relay.stop();
  }
});

test("M10b audit v10: a request bound to a carried call (an identity made by a harness that ignored the carry manifest) is never dispatched (ENGINE_CALL_CARRIED), its audit finds engine_call_carried and audit-final fails with the call in carried.boundByRequest", { timeout: 120_000 }, async t => {
  const e = await earlierInstance(t);
  const { manifest, tasksRoot } = await carried(e);
  // A copy of this harness whose carry manifest reading is that of a harness before v10: it knows no carried calls.
  const older = path.join(e.root, "older-harness");
  await fs.mkdir(older);
  for (const name of await fs.readdir(BLIND_DIR)) if (/\.(mjs|txt)$/.test(name)) await fs.copyFile(path.join(BLIND_DIR, name), path.join(older, name));
  let source = await fs.readFile(path.join(older, "run.mjs"), "utf8");
  for (const [from, to] of [["import { carriedCallState, carriedKey, loadCarriedCalls } from \"./carried.mjs\";", "import { carriedCallState, carriedKey } from \"./carried.mjs\";\nconst loadCarriedCalls = async () => null;"],
    ["  if (run.config.carriedCalls) {", "  if (false) {"], ["  if (config.carriedCalls && identity.engine) {", "  if (false) {"]]) {
    assert.equal(source.split(from).length, 2, `the harness has ${from}`);
    source = source.replace(from, to);
  }
  await fs.writeFile(path.join(older, "run.mjs"), source);
  const olderRun = await import(pathToFileURL(path.join(older, "run.mjs")).href) as typeof harness;

  const runtime = path.join(e.root, "new-relay-runtime");
  const runDir = path.join(e.root, "new-blind");
  const claude = path.join(e.root, "claude-new");
  await harness.initRun(runDir, { relayRuntime: runtime, relayOrigin: null, relayModel: BLIND_MODEL, tasksRoot, transcriptRoots: [claude], rotation: 5,
    carriedCalls: { manifest: manifest.file, sha256: manifest.sha256, calls: manifest.calls } });
  await relayInbox(runtime, [await fs.readFile(path.join(tasksRoot, e.taskId, "calls", e.callIds[0], "request.md"), "utf8")]);
  await olderRun.beginEpoch(runDir, { label: "coordinator-1" });
  assert.equal((await olderRun.intake(runDir, { epoch: 1 })).queued.length, 1, "the older harness binds the carried call");
  await assert.rejects(harness.claim(runDir, { epoch: 1, req: "req-0001" }), (error: { code?: string; message: string }) => error.code === "ENGINE_CALL_CARRIED" && /Nothing was dispatched/.test(error.message));
  assert.equal(await fs.stat(path.join(runDir, "state", "req-0001", "dispatch.claim.json")).then(() => true, () => false), false, "no claim file");

  // Dispatched and published by the older harness all the same: the current audit finds it.
  const { spawn } = await olderRun.claim(runDir, { epoch: 1, req: "req-0001" });
  await writeTranscript({ subagents: path.join(claude, "session-1", "subagents"), firstUser: spawn.prompt, tools: await readAllParts(path.join(runDir, "packets", "req-0001")), finalText: "An answer.\n" });
  await olderRun.publish(runDir, { epoch: 1, req: "req-0001" });
  const audit = await harness.auditRequest(runDir, "req-0001");
  assert.ok(audit.findingCodes.includes("engine_call_carried"), JSON.stringify(audit.findingCodes));
  const final = await harness.auditFinal(runDir, { write: false });
  assert.equal(final.passed, false);
  assert.deepEqual(final.engineCalls.carried.boundByRequest.map((item: { callId: string; requests: string[] }) => [item.callId, item.requests]), [[e.callIds[0], ["req-0001"]]]);
  assert.equal(final.engineCalls.matched, false);
});

test("M10b carry: the Windows reparse-point check reads the attribute of every path it is given (a junction is found, a directory and a file of non-ASCII names are not)", { skip: process.platform !== "win32" && "Windows only", timeout: 60_000 }, async t => {
  const reparse = await import(blindUrl("carry.mjs")) as { windowsReparsePoints(paths: string[]): Promise<string[]> };
  const root = await tempDirectory(t);
  const directory = path.join(root, "目录"), file = path.join(directory, "文件.txt"), junction = path.join(root, "junction");
  await fs.mkdir(directory);
  await fs.writeFile(file, "x");
  await fs.symlink(directory, junction, "junction");
  try {
    assert.deepEqual(await reparse.windowsReparsePoints([directory, file, junction]), [junction]);
    assert.deepEqual(await reparse.windowsReparsePoints([]), []);
  } finally { await fs.unlink(junction).catch(() => fs.rmdir(junction)); }
});

test("M11a part B chained carry (replaces M10b review 4's refusal): a blind run that carries calls itself is a source of a carry — run-01 -> run-02 -> run-03, each call of the second level carried again with the binding of its manifest one level further (origin carried, level 2, via naming the manifest and audit-final it came through); the second run's manifest changed, a carried call's files changed since that manifest, and a record that did not show every carried call unchanged each refuse by name; nothing is created, and neither earlier instance nor blind run is written", { timeout: 120_000 }, async t => {
  const e = await earlierInstance(t);
  const { target: second, manifest, tasksRoot } = await carried(e);
  // run-02's blind run as prepare makes it (carriedCalls), audited: the carried calls reported apart, unchanged.
  const secondBlind = path.join(e.root, "second-blind");
  await harness.initRun(secondBlind, { relayRuntime: path.join(second, "app-data", "live-api", "blind-relay"), relayOrigin: null, relayModel: BLIND_MODEL, tasksRoot,
    transcriptRoots: [path.join(e.root, "claude-second")], rotation: 5, carriedCalls: { manifest: manifest.file, sha256: manifest.sha256, calls: manifest.calls } });
  const final = await harness.auditFinal(secondBlind);
  assert.equal(final.passed, true, JSON.stringify(final.engineCalls));
  assert.deepEqual([final.engineCalls.carried.count, final.engineCalls.carried.unchanged, final.engineCalls.unmatched], [e.callIds.length, e.callIds.length, []]);
  // run-02's records as prepare writes them (not a dry run; its services stopped: the port check is injected as quiet).
  await fs.writeFile(path.join(second, RECORDS, "blind-prepare-record.json"), JSON.stringify({ schemaVersion: "lightweight-blind-prepare-v1", dryRun: false, target: second, blindRun: secondBlind,
    ports: { frontend: await freePort(), backend: await freePort(), relay: await freePort() } }));
  await fs.writeFile(path.join(second, RECORDS, "deploy-record.json"), JSON.stringify({ commit: "d".repeat(40), release: { built: { fingerprint: "e".repeat(64) } } }));
  const before = { first: await snapshot(e.earlier), firstBlind: await snapshot(e.blindRun), second: await snapshot(second), secondBlind: await snapshot(secondBlind) };
  const third = path.join(e.root, "third-instance");
  const plan = await carry.planCarry({ earlier: second, taskId: e.taskId, target: third, blindRun: path.join(e.root, "third-blind") }, quiet);
  assert.deepEqual([await snapshot(e.earlier), await snapshot(e.blindRun), await snapshot(second), await snapshot(secondBlind)], [before.first, before.firstBlind, before.second, before.secondBlind],
    "both earlier instances and blind runs are only read");
  assert.equal(plan.calls.length, e.callIds.length);
  for (const call of plan.calls) {
    const first = JSON.parse(await fs.readFile(manifest.file, "utf8")).calls.find((item: { callId: string }) => item.callId === call.callId);
    assert.deepEqual([call.origin, call.level, call.request, call.promptSha256, call.answerSha256, call.finishReason, call.files], ["carried", 2, first.request, first.promptSha256, first.answerSha256,
      first.finishReason, first.files], "the first level's binding, one level further");
    assert.deepEqual([call.via.length, call.via[0].manifest, call.via[0].sha256, call.via[0].blindRun, call.via[0].auditFinal.file, call.via[0].boundBy.blindRun],
      [1, manifest.file, manifest.sha256, secondBlind, final.file, e.blindRun]);
  }
  assert.deepEqual([plan.previousManifest.file, plan.previousManifest.sha256, plan.previousManifest.calls, plan.previousManifest.earlierBlindRun, plan.auditFinal.acceptedBy],
    [manifest.file, manifest.sha256, e.callIds.length, e.blindRun, "passed"]);
  // Refusals, each undone after it (nothing is created, nothing written under either earlier instance or blind run).
  const refused = async (code: string, reason: RegExp) => {
    const beforeRefusal = [await snapshot(e.earlier), await snapshot(e.blindRun), await snapshot(second), await snapshot(secondBlind)];
    await assert.rejects(carry.planCarry({ earlier: second, taskId: e.taskId, target: third, blindRun: path.join(e.root, "third-blind") }, quiet),
      (error: { code?: string; message: string }) => { assert.equal(error.code, code, error.message); assert.match(error.message, reason); assert.match(error.message, /Nothing was created\.$/); return true; });
    assert.equal(await exists(third), false);
    assert.deepEqual([await snapshot(e.earlier), await snapshot(e.blindRun), await snapshot(second), await snapshot(secondBlind)], beforeRefusal, `${code}: only read`);
  };
  const keep = async (file: string, change: (bytes: Buffer) => Promise<void>, check: () => Promise<void>) => {
    const bytes = await fs.readFile(file);
    await change(bytes);
    try { await check(); } finally { await fs.writeFile(file, bytes); }
  };
  await keep(manifest.file, bytes => fs.writeFile(manifest.file, Buffer.concat([bytes, Buffer.from(" ")])),
    () => refused("CARRY_CALLS_UNBOUND", /carries calls itself, and its carry manifest cannot be used \(the carry manifest .* has sha256/));
  const carriedAnswer = path.join(tasksRoot, e.taskId, "calls", e.callIds[0], "answer.txt");
  await keep(carriedAnswer, () => fs.appendFile(carriedAnswer, "changed after the second run's audit-final"),
    () => refused("CARRY_CALLS_UNBOUND", /carried by the earlier run, and its files differ from its manifest now: answer\.txt changed/));
  const later = path.join(secondBlind, "audit-final-9999-12-31T00-00-00-000Z.json");
  await fs.writeFile(later, JSON.stringify({ ...final, auditedAt: "9999-12-31T00:00:00.000Z", engineCalls: { ...final.engineCalls, carried: { ...final.engineCalls.carried, unchanged: 0 } } }));
  try { await refused("CARRY_AUDIT_UNUSABLE", /did not show the \d+ call\(s\) the earlier run carried .* all unchanged/); } finally { await fs.rm(later); }
  // The third instance: its run reports every call carried, from the chained manifest, and passes.
  await fs.mkdir(path.join(third, "app-data"), { recursive: true });
  await fs.mkdir(path.join(third, RECORDS), { recursive: true });
  const copied = await carry.copyCarry(plan, third, quiet);
  const thirdManifest = await carry.writeCarryManifest(plan, copied, third);
  const record = JSON.parse(await fs.readFile(thirdManifest.file, "utf8"));
  assert.deepEqual([record.previousManifest.file, record.origins], [manifest.file, { bound: 0, carried: e.callIds.length, closed: 0, levels: [2] }]);
  const thirdBlind = path.join(e.root, "third-blind");
  await harness.initRun(thirdBlind, { relayRuntime: path.join(third, "app-data", "live-api", "blind-relay"), relayOrigin: null, relayModel: BLIND_MODEL, tasksRoot: path.join(third, "app-data", "lightweight", "tasks"),
    transcriptRoots: [path.join(e.root, "claude-third")], rotation: 5, carriedCalls: { manifest: thirdManifest.file, sha256: thirdManifest.sha256, calls: thirdManifest.calls } });
  const thirdFinal = await harness.auditFinal(thirdBlind, { write: false });
  assert.equal(thirdFinal.passed, true, JSON.stringify(thirdFinal.engineCalls));
  assert.deepEqual([thirdFinal.engineCalls.carried.count, thirdFinal.engineCalls.carried.unchanged, thirdFinal.passedExceptClosed], [e.callIds.length, e.callIds.length, true]);
});

test("M10b carry (review 5): prepare stages the carried files beside the target BEFORE the export — a source that changed refuses with nothing created (before: the copy followed the export and left an exported target) — and after the export a failed rename is named (CARRY_COPY_FAILED, before a bare EPERM) with the staging directory removed; every failure after the export names the target it leaves and abandon-prepare, which removes it (junctions first); a second prepare on that target is refused before anything runs (before: deploy.mjs ran, refused, and its output replaced the first prepare-deploy.log)", { timeout: 180_000 }, async t => {
  const e = await earlierInstance(t);
  const before = await snapshot(e.earlier), beforeBlind = await snapshot(e.blindRun);
  const prepare = await import(blindUrl("prepare-run.mjs")) as PrepareModule;
  const repository = path.join(e.root, "repo");
  await fs.mkdir(path.join(repository, "output"), { recursive: true });
  const validation = path.join(repository, "output", "lightweight-validation");
  const target = path.join(validation, "run-02");
  const blindRun = path.join(validation, "run-02-blind");
  const packetsRoot = path.join(e.root, "bp-5e5e5e5e");
  const dependencies = path.join(e.root, "dependencies");
  await fs.mkdir(dependencies);
  await fs.writeFile(path.join(dependencies, ".package-lock.json"), "{}");
  // deploy.mjs in miniature: the target, its records and deploy record (what prepare checks) and a junction into the dependencies;
  // no build, so a prepare that gets past the carry stops at step 3 (shared/model-capacity.mjs is not there).
  const exported: string[] = [];
  const exportInstance = (status: number) => async (into: string, commit: string) => {
    exported.push(into);
    await fs.mkdir(path.join(into, RECORDS), { recursive: true });
    if (status !== 0) return { status, stdout: "", stderr: "build failed (test)" };
    const record = { commit, release: { builtEqualsRederived: true }, models: { mode: "none" }, appData: { mode: "none" }, junctions: [{ link: "node_modules", target: dependencies }] };
    await fs.writeFile(path.join(into, RECORDS, "deploy-record.json"), JSON.stringify(record));
    await fs.symlink(dependencies, path.join(into, "node_modules"), "junction");
    return { status: 0, stdout: JSON.stringify(record), stderr: "" };
  };
  const options = { target, commit: "HEAD", "blind-run": blindRun, "packets-root": packetsRoot, "carry-from": e.earlier, "carry-task": e.taskId, transcripts: [] };
  const run = (inject: { carry?: CarryInject; status?: number } = {}) => prepare.prepareInstance(options, { repository, exportInstance: exportInstance(inject.status ?? 0), carry: { ...quiet, ...inject.carry } });
  const stagingLeft = async () => (await fs.readdir(validation).catch(() => [] as string[])).filter(name => name.includes(".carry-staging-"));
  const isLink = (file: string) => fs.lstat(file).then(info => info.isSymbolicLink(), () => false);

  // 1. A source file that changed after the plan: refused while staging, before the export; nothing is left (not even the
  // output/lightweight-validation/ directory made for the staging directory).
  const reads = new Map<string, number>();
  const changing: CarryInject = { readFile: async file => {
    const bytes = await fs.readFile(file);
    const count = (reads.get(file) ?? 0) + 1;
    reads.set(file, count);
    return count > 1 && file.endsWith(path.join("cache", "search", "0123abcd", "response.bin")) ? Buffer.concat([bytes, Buffer.from("!")]) : bytes;
  } };
  await assert.rejects(run({ carry: changing }), (error: { code?: string; message: string }) => error.code === "CARRY_SOURCE_CHANGED" && /nothing was copied/.test(error.message));
  assert.deepEqual([exported.length, await exists(target), await exists(validation), await exists(blindRun), await exists(packetsRoot)], [0, false, false, false, false], "nothing was exported or made");

  // 2. The export fails: the staging directory is removed (the export's own partial target is deploy.mjs's, as before). A deploy log
  // already in the records is never replaced (here one the failing export left; its output goes under another name).
  const leftLog = "a log that was there before\n";
  const failing = async (into: string, commit: string) => {
    const result = await exportInstance(1)(into, commit);
    await fs.writeFile(path.join(into, RECORDS, "prepare-deploy.log"), leftLog);
    return result;
  };
  await assert.rejects(prepare.prepareInstance(options, { repository, exportInstance: failing, carry: quiet }), (error: { code?: string; message: string }) =>
    error.code === "DEPLOY_FAILED" && /prepare-deploy-[0-9TZ-]+-[0-9a-f]{8}\.log/.test(error.message));
  assert.deepEqual([exported.length, await stagingLeft(), await exists(path.join(target, RECORDS, "prepare-started.json"))], [1, [], false]);
  assert.equal(await fs.readFile(path.join(target, RECORDS, "prepare-deploy.log"), "utf8"), leftLog, "the log already there is kept");
  const newLog = (await fs.readdir(path.join(target, RECORDS))).find(name => /^prepare-deploy-.+\.log$/.test(name));
  assert.match(await fs.readFile(path.join(target, RECORDS, newLog ?? "missing"), "utf8"), /build failed \(test\)/);
  await fs.rm(target, { recursive: true });

  // 3. The rename into app-data/ fails (as when a scanner holds a staged file): named, the staging directory removed, the target
  // named with the command that removes it.
  let renames = 0;
  const eperm: CarryInject = { rename: async (from: string, to: string) => {
    renames += 1;
    throw Object.assign(new Error(`EPERM: operation not permitted, rename '${from}' -> '${to}'`), { code: "EPERM", syscall: "rename" });
  } };
  await assert.rejects(run({ carry: eperm }), (error: { code?: string; message: string; details?: { stagingRemoved?: boolean; cause?: string; incomplete?: { abandonable?: boolean; target?: string } } }) => {
    assert.equal(error.code, "CARRY_COPY_FAILED", error.message);
    assert.match(error.message, /Moving the staged copy to .* failed after 7 attempt\(s\) over 3\.15 s \(EPERM: /);
    assert.match(error.message, /was removed; nothing is at /);
    assert.ok(error.message.includes(`abandon-prepare --target "${target}"`), error.message);
    assert.match(error.message, /do not delete it by hand/);
    assert.deepEqual([error.details?.stagingRemoved, error.details?.cause, error.details?.incomplete?.abandonable, error.details?.incomplete?.target], [true, "EPERM", true, target]);
    return true;
  });
  assert.equal(renames, 7, "tried again for 3.15 s");
  assert.deepEqual([await stagingLeft(), await fs.readdir(path.join(target, "app-data")), await exists(path.join(target, RECORDS, "blind-prepare-record.json")), await isLink(path.join(target, "node_modules"))],
    [[], [], false, true], "the export is left, without the carried files or a prepare record");
  const started = JSON.parse(await fs.readFile(path.join(target, RECORDS, "prepare-started.json"), "utf8"));
  assert.deepEqual([started.schemaVersion, started.target, started.dryRun, started.carry.taskId, started.blindRunExisted], ["lightweight-blind-prepare-started-v1", target, false, e.taskId, false]);
  // The same prepare again: refused before anything runs; the first deploy log stays.
  const log = await fs.readFile(path.join(target, RECORDS, "prepare-deploy.log"));
  await assert.rejects(run(), (error: { code?: string; message: string }) => error.code === "INVALID_OPTION" && /a prepare that did not complete left it/.test(error.message) && /abandon-prepare/.test(error.message));
  assert.deepEqual([exported.length, await fs.readFile(path.join(target, RECORDS, "prepare-deploy.log"))], [2, log]);
  // abandon-prepare removes it: the junction unlinked first, the dependency directory kept.
  const abandoned = await prepare.abandonPrepare({ target }, { repository });
  assert.deepEqual([abandoned.targetGone, abandoned.junctionsUnlinked, abandoned.dependenciesIntact, abandoned.stagingRemoved, /does not exist/.test(abandoned.blindRunLeft), abandoned.packetsRootRemoved],
    [true, ["node_modules"], true, null, true, null]);
  assert.equal(await fs.readFile(path.join(dependencies, ".package-lock.json"), "utf8"), "{}");

  // 4. A failure after the carry is in place (here the missing build; in use a full disk, a write refused...): a bare error becomes
  // PREPARE_INCOMPLETE and names the target; the carried files are in place and checked; abandon-prepare removes it all.
  await assert.rejects(run(), (error: { code?: string; message: string }) => error.code === "PREPARE_INCOMPLETE" && /model-capacity\.mjs/.test(error.message) && /abandon-prepare/.test(error.message));
  const carriedCalls = await fs.readdir(path.join(target, "app-data", "lightweight", "tasks", e.taskId, "calls"));
  assert.deepEqual([carriedCalls.sort(), await exists(path.join(target, RECORDS, "carry-manifest.json")), await stagingLeft()], [e.callIds, true, []]);
  assert.equal((await prepare.abandonPrepare({ target }, { repository })).targetGone, true);

  // copyCarry (the staging directory inside app-data/): a failed rename is named and removes its staging directory as well.
  const plan = await carry.planCarry({ earlier: e.earlier, taskId: e.taskId, target: path.join(e.root, "planned") }, quiet);
  const copyTarget = await newInstance(e.root, "copy-eperm");
  await assert.rejects(carry.copyCarry(plan, copyTarget, { ...quiet, ...eperm }), { code: "CARRY_COPY_FAILED" });
  assert.deepEqual(await fs.readdir(path.join(copyTarget, "app-data")), []);

  assert.deepEqual(await snapshot(e.earlier), before, "nothing written under the earlier instance");
  assert.deepEqual(await snapshot(e.blindRun), beforeBlind, "nothing written under the earlier blind run");
});

// The miniature export (deploy.mjs in miniature) is helpers/blindMiniatureExport.ts (M11b attempt 4 preparation review, chunk 3).

test("M10b carry (review 6): a prepare that runs to its record gives init the carried calls (run.json carriedCalls = the prepare record's carry) and lists step 0 in the procedure's order (the author checks before Auto is turned on; before: after verify-first-call); verify-instance checks at once that run.json names the prepare record's carried calls with a manifest that loads (before: a run.json without them passed every step 0 check and only audit-final found the carried calls unmatched); reinit-blind-run keeps them; verify-first-call leaves out a provider_unavailable event of the earlier instance (before the carry) and counts one of this instance", { timeout: 180_000 }, async t => {
  const e = await earlierInstance(t);
  const before = await snapshot(e.earlier), beforeBlind = await snapshot(e.blindRun);
  const prepare = await import(blindUrl("prepare-run.mjs")) as PrepareModule;
  const repository = path.join(e.root, "repo");
  const validation = path.join(repository, "output", "lightweight-validation");
  const target = path.join(validation, "run-02");
  const blindRun = path.join(validation, "run-02-blind");
  const fingerprint = sha256("miniature build");
  const options = { target, commit: "HEAD", "blind-run": blindRun, "packets-root": path.join(e.root, "bp-6e6e6e6e"), "carry-from": e.earlier, "carry-task": e.taskId,
    transcripts: [path.join(e.root, "claude-new")] };
  const record = await prepare.prepareInstance(options, { repository, exportInstance: miniatureExport(fingerprint), carry: quiet });

  // prepare -> init: the carried task is in place and run.json names the manifest of the prepare record's carry.
  const manifest = { manifest: record.carry.manifest.file, sha256: record.carry.manifest.sha256, calls: e.callIds.length };
  assert.deepEqual([record.carry.taskId, record.carry.calls, record.carry.manifest.file], [e.taskId, e.callIds.length, path.join(target, RECORDS, "carry-manifest.json")]);
  const runJson = path.join(blindRun, "run.json");
  const runBytes = await fs.readFile(runJson);
  assert.deepEqual(JSON.parse(runBytes.toString("utf8")).carriedCalls, manifest, "run.json names the carry manifest (path, sha256, call count)");
  assert.deepEqual(record.run.config.carriedCalls, manifest);
  assert.deepEqual((await fs.readdir(path.join(target, "app-data", "lightweight", "tasks", e.taskId, "calls"))).sort(), e.callIds, "the carried task is in place");

  // afterStart in the order of blind-procedure.md section 13, step 0; verify-first-call names the carried task.
  const orderOf = (steps: string[], patterns: RegExp[]) => patterns.map(pattern => steps.findIndex(step => pattern.test(step)));
  // M11a part B (M10b F8): the carried reading versions of another renderer are regenerated after probe-inspire, before the author checks
  // and Auto (the miniature export has no build, so the renderer is not known and the step says to regenerate what the instance shows stale).
  const carriedOrder = [/ verify-instance /, / declare-limit /, / probe-inspire /, /regenerate/, / verify-probes /, / verify-author-selftest /, /turn Auto on for the carried task/, / verify-first-call /, /^claim refuses/];
  assert.deepEqual(orderOf(record.afterStart, carriedOrder), carriedOrder.map((_, index) => index), JSON.stringify(record.afterStart, null, 2));
  assert.equal(record.afterStart.length, carriedOrder.length);
  assert.ok(record.afterStart[7].includes(`--task ${e.taskId} `), record.afterStart[7]);
  // M11b fix: the tool-offering self-test is generated before the start, carrying the same task again from the same earlier instance.
  assert.equal(record.beforeStart.length, 1);
  assert.ok(record.beforeStart[0].includes("tests/lightweight/scripts/m11bToolSelftestPacket.ts") && record.beforeStart[0].includes(`--carry-from "${e.earlier}" --carry-task ${e.taskId} `)
    && !record.beforeStart[0].includes("--accept-closed-unaudited"), record.beforeStart[0]);
  // M287 part B review fix: since flow 1.5.0 (F1) the generator refuses without --interpreter (exit 2, nothing written); the command names the
  // instance's own interpreter, the one step 0 configures, so that the self-test lists the same installed packages as the instance's request.
  assert.ok(record.beforeStart[0].includes(` --interpreter "${path.join(target, ".venv", "Scripts", "python.exe")}" `), record.beforeStart[0]);
  assert.ok(record.beforeStart[0].includes("the instance's .venv must exist before it is generated"), record.beforeStart[0]);
  assert.equal(record.carry.staleReadings, null, "the miniature export names no renderer");
  // Without a carry (a new task) the author checks come before the task is created and Auto turned on, too.
  const plain = await prepare.prepareInstance({ target: path.join(validation, "run-03"), commit: "HEAD", "blind-run": path.join(validation, "run-03-blind"),
    "packets-root": path.join(e.root, "bp-7f7f7f7f"), transcripts: [path.join(e.root, "claude-new")] }, { repository, exportInstance: miniatureExport(fingerprint) });
  const plainOrder = [/ verify-instance /, / verify-probes /, / verify-author-selftest /, /^create the task and turn Auto on/, / verify-first-call .* --task <lw-id> /, /^claim refuses/];
  assert.deepEqual(orderOf(plain.afterStart, plainOrder), plainOrder.map((_, index) => index), JSON.stringify(plain.afterStart, null, 2));
  assert.equal(plain.afterStart.length, plainOrder.length);
  assert.deepEqual(plain.beforeStart, ["no comparable tool-offering self-test is defined for an instance that creates its task (blind-procedure.md section 12): define one before deploying such an instance"]);
  assert.equal(JSON.parse(await fs.readFile(path.join(validation, "run-03-blind", "run.json"), "utf8")).carriedCalls, undefined, "no carry, no carried calls");

  // verify-instance, against services that report this instance (one stub on a port from port 0 answers as the backend, the
  // frontend and the relay do).
  const minutes = (value: number) => value * 60_000;
  const answers: Record<string, unknown> = {
    "/api/health": { status: "ready", projectRoot: target, releaseContract: { fingerprint } },
    "/__autophysicist": { status: "ready", releaseContract: { fingerprint } },
    "/__status": { model: BLIND_MODEL, runtimeRoot: record.serviceConfig.relay.runtime, pending: [], orphaned: [], served: 0, retention: { enabled: false },
      timeouts: { workflowStepMs: minutes(90), requestMs: minutes(95), liveRelayWaitMs: minutes(100) }, finishReasonSidecar: { enabled: true } },
    "/api/v4/workspace/config": { timeoutPolicy: { workflowStepMs: minutes(90), requestMs: minutes(95), liveRelayWaitMs: minutes(100) }, lightweightFlow: true,
      models: [{ id: BLIND_MODEL, model: BLIND_MODEL }] },
  };
  const server = http.createServer((request, response) => {
    const body = answers[request.url ?? ""];
    response.writeHead(body ? 200 : 404, { "Content-Type": "application/json; charset=utf-8" });
    response.end(JSON.stringify(body ?? { error: "not found" }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  const port = (server.address() as AddressInfo).port;
  const verifyInstance = () => prepare.verifyInstance({ target }, { ports: { frontend: port, backend: port, relay: port } });
  const passes = async (what: string) => {
    const result = await verifyInstance();
    assert.equal(result.passed, true, `${what}: ${JSON.stringify(result.checks)} ${JSON.stringify(result.carriedCalls)}`);
    assert.deepEqual([result.checks.runCarriedCalls, result.carriedCalls?.expected, result.carriedCalls?.run, result.carriedCalls?.problem, result.carriedCalls?.callsLoaded],
      [true, manifest, manifest, null, e.callIds.length], what);
  };
  const fails = async (what: string, problem: RegExp) => {
    const result = await verifyInstance();
    assert.deepEqual([result.passed, result.checks.runCarriedCalls], [false, false], `${what}: ${JSON.stringify(result.checks)}`);
    assert.equal(Object.entries(result.checks).filter(([, ok]) => !ok).map(([name]) => name).join(","), "runCarriedCalls", `${what}: only the carried calls fail`);
    assert.match(String(result.carriedCalls?.problem), problem, what);
  };
  await passes("as prepared");
  const withRun = async (what: string, value: unknown, problem: RegExp) => {
    await fs.writeFile(runJson, JSON.stringify(value));
    try { await fails(what, problem); } finally { await fs.writeFile(runJson, runBytes); }
  };
  const runConfig = JSON.parse(runBytes.toString("utf8")) as Record<string, unknown>;
  const withoutCarried = Object.fromEntries(Object.entries(runConfig).filter(([key]) => key !== "carriedCalls"));
  await withRun("run.json without carriedCalls (init not given them)", withoutCarried, /run\.json names no carried calls/);
  await withRun("another manifest sha256", { ...runConfig, carriedCalls: { ...manifest, sha256: "0".repeat(64) } }, /are not \{ manifest, sha256, calls \} of the prepare record's carry/);
  await withRun("another call count", { ...runConfig, carriedCalls: { ...manifest, calls: manifest.calls + 1 } }, /are not \{ manifest, sha256, calls \}/);
  await withRun("another manifest path", { ...runConfig, carriedCalls: { ...manifest, manifest: path.join(e.root, "carry-manifest.json") } }, /are not \{ manifest, sha256, calls \}/);
  // The manifest changed after prepare: both records still name it, but it does not load.
  const manifestBytes = await fs.readFile(manifest.manifest);
  await fs.appendFile(manifest.manifest, " ");
  try { await fails("the manifest changed after prepare", /has sha256 [0-9a-f]{64}, not the [0-9a-f]{64} run\.json names/); } finally { await fs.writeFile(manifest.manifest, manifestBytes); }
  // A prepare record without a carry and a run.json that names carried calls disagree as well.
  const preparedFile = path.join(target, RECORDS, "blind-prepare-record.json");
  const preparedBytes = await fs.readFile(preparedFile);
  await fs.writeFile(preparedFile, JSON.stringify({ ...record, carry: null }));
  try { await fails("carried calls the prepare record does not have", /the prepare record carried none/); } finally { await fs.writeFile(preparedFile, preparedBytes); }
  await passes("restored");

  // reinit-blind-run (the blind run has not begun: only deployment records) keeps the carried calls.
  const reinit = await prepare.reinitBlindRun({ target, reason: "M10b preparation review fix batch 6: the carried calls are kept" });
  assert.deepEqual(JSON.parse(await fs.readFile(runJson, "utf8")).carriedCalls, manifest, "the new run.json names the same carried calls");
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(reinit.previous.movedTo, "run.json"), "utf8")).carriedCalls, manifest);
  await passes("after reinit-blind-run");

  // verify-first-call: a call of this instance (as the engine records one) beside the carried calls; the task's events of the
  // earlier instance, before the carry (the manifest's carriedAt), are left out, one of this instance counts.
  const task = path.join(target, "app-data", "lightweight", "tasks", e.taskId);
  const carriedAt = JSON.parse(manifestBytes.toString("utf8")).carriedAt as string;
  assert.ok(Number.isFinite(Date.parse(carriedAt)), "the manifest records when it carried the calls");
  const own = `call-${randomUUID()}`;
  await fs.mkdir(path.join(task, "calls", own));
  await fs.writeFile(path.join(task, "calls", own, "meta.json"), JSON.stringify({ callId: own, preparedAt: new Date().toISOString(), stageId: "idea_generation", status: "sent", channel: "api",
    model: { id: BLIND_MODEL } }));
  await fs.mkdir(path.join(task, "service", "timers"), { recursive: true });
  await fs.writeFile(path.join(task, "service", "timers", `${own}.json`), JSON.stringify({ callId: own, timeoutMs: minutes(90) }));
  // M11b attempt 3 review fix, chunk 4 (finding idx 10): a prepare of this harness gives the run stopGates, so verify-first-call also requires the
  // task's execution configuration to name an interpreter inside the instance; set as blind-procedure.md section 16 step 8 sets it (a placeholder
  // file: nothing is run). The check itself is tested in blindStopGatesReview4.test.ts.
  const interpreter = path.join(target, ".venv", "Scripts", "python.exe");
  await fs.mkdir(path.dirname(interpreter), { recursive: true });
  await fs.writeFile(interpreter, "placeholder interpreter of the instance (fixture)\n");
  await fs.writeFile(path.join(task, "service", "execution-config.json"), JSON.stringify({ schemaVersion: 1, pythonExecutable: interpreter, workingDirectory: "working", timeoutMs: minutes(60),
    outputBytes: 1_048_576, savedAt: new Date().toISOString() }));
  const eventsFile = path.join(task, "run", "events.jsonl");
  const eventsBefore = await fs.readFile(eventsFile, "utf8").catch(() => "");
  const providerUnavailable = (at: string | null) => JSON.stringify({ ...(at === null ? {} : { at }), kind: "technical_pause", class: "technical_condition", cause: "provider_unavailable",
    stageId: "reference_intake", detail: "The request was not delivered." });
  const firstCall = async (lines: string[]) => {
    await fs.writeFile(eventsFile, `${eventsBefore}${lines.map(line => `${line}\n`).join("")}`);
    return prepare.verifyFirstCall({ target, task: e.taskId });
  };
  const earlierEvent = providerUnavailable(new Date(Date.parse(carriedAt) - 60_000).toISOString());
  const excluded = await firstCall([earlierEvent]);
  assert.deepEqual([excluded.passed, excluded.checks.noProviderUnavailable, excluded.providerUnavailableEvents, excluded.carriedCallsExcluded, excluded.first.callId, excluded.carriedAt],
    [true, true, 0, e.callIds.length, own, carriedAt], JSON.stringify(excluded));
  assert.equal(excluded.checks.executionInterpreterInInstance, true, "the prepare record gives the run stopGates: the check applies (review fix chunk 4)");
  const counted = await firstCall([earlierEvent, providerUnavailable(new Date(Date.parse(carriedAt) + 60_000).toISOString())]);
  assert.deepEqual([counted.passed, counted.checks.noProviderUnavailable, counted.providerUnavailableEvents], [false, false, 1], JSON.stringify(counted));
  const untimed = await firstCall([earlierEvent, providerUnavailable(null)]);
  assert.deepEqual([untimed.passed, untimed.checks.noProviderUnavailable, untimed.providerUnavailableEvents], [false, false, 1], "an event without a time counts");

  assert.deepEqual(await snapshot(e.earlier), before, "nothing written under the earlier instance");
  assert.deepEqual(await snapshot(e.blindRun), beforeBlind, "nothing written under the earlier blind run");
});

// M11a review, chunk 4: the at-rest check's list of ended execution statuses is the executor's (carry.mjs is plain ESM and
// cannot import it); a status added to one and not the other fails here.
test("M11a review (chunk 4): carry.mjs FINAL_EXECUTION_STATUSES is exactly the executor's final statuses", () => {
  const statuses: ExecutionStatus[] = ["starting", "running", "completed", "failed", "timed_out", "output_limit", "cancelled", "interrupted", "not_started"];
  for (const status of new Set([...statuses, ...carry.FINAL_EXECUTION_STATUSES]))
    assert.equal(carry.FINAL_EXECUTION_STATUSES.includes(status), isFinalExecutionStatus(status), status);
  assert.deepEqual([...carry.FINAL_EXECUTION_STATUSES].sort(), statuses.filter(isFinalExecutionStatus).sort());
});
