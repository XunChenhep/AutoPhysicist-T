import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";
import { LIGHTWEIGHT_FLOW } from "../../../src/generated/lightweightFlow.generated.js";
import { readUsage, type TaskUsage } from "../../../src/lightweight/budget.js";
import { callPaths, validateCallMeta } from "../../../src/lightweight/calls.js";
import type { DeliveryRecord } from "../../../src/lightweight/commit.js";
import { deliveryFiles } from "../../../src/lightweight/commit.js";
import { discardTaskRuntime, readControl } from "../../../src/lightweight/control.js";
import { latestEditIn, readEdits } from "../../../src/lightweight/edits.js";
import { LightweightEngine, type EngineOptions, type EngineView } from "../../../src/lightweight/engine.js";
import { historicalEvidenceOf, HISTORICAL_EXECUTION_DIRECTORY } from "../../../src/lightweight/historicalExecutionEvidence.js";
import { MANIFEST_PATH, readLinkedRun } from "../../../src/lightweight/linkedRunRecords.js";
import { appendRegistryLines } from "../../../src/lightweight/provenance.js";
import { REVIEW_READ_RESIDENCY, SHORT_READ_RESIDENCY } from "../../../src/lightweight/request.js";
import { currentManuscriptOf } from "../../../src/lightweight/researchRecords.js";
import { LIGHTWEIGHT_STAGES, stageDirectory, type StageId } from "../../../src/lightweight/stages.js";
import { FileRunStore, normalizeTaskPath, type StoreMutation } from "../../../src/lightweight/store.js";
import { readToolOp, toolRoundPaths, type ToolRoundRecord } from "../../../src/lightweight/toolRounds.js";
import { executionReceipt, isFinalExecutionStatus, withoutAbsolutePaths, type ExecutionRecord } from "../../../src/lightweight/tools/python.js";
import { WRAP_UP_REASONS, type CallMeta, type RunState } from "../../../src/lightweight/types.js";
import { readFileRegistry, type RegisteredFile } from "../../../src/lightweight/userFiles.js";
import { copyPlainFixture } from "./plainFixtureCopy.js";

export const TEMP_PREFIX = "ap-lightweight-test-";

/** Checks registered to run before a temporary directory (or the directory containing a path) is removed; see beforeRemoval. */
const BEFORE_REMOVAL = new Map<string, (() => Promise<void>)[]>();

/**
 * Registers a check that runs when the test's temporary directory holding `inside` is about to be removed, before it is removed:
 * t.after hooks run in the order they were added, so a hook the test adds after newTask would run after the removal. A check that
 * throws fails the test with its message; the directory is removed all the same (M11a review fix, batch 2: the V2 crash case
 * checks by process id that the program it started has ended, and ends and names it otherwise).
 */
export function beforeRemoval(inside: string, check: () => Promise<void>): void {
  const key = path.resolve(inside);
  BEFORE_REMOVAL.set(key, [...(BEFORE_REMOVAL.get(key) ?? []), check]);
}

/**
 * The processes other than this one with their command lines: Win32_Process through Windows PowerShell on Windows, ps elsewhere;
 * unavailable (with the reason) when the list cannot be had.
 */
export async function processTable(): Promise<{ processes: { pid: number; commandLine: string }[]; unavailable?: string }> {
  const run = (file: string, args: string[]) => new Promise<string>((resolve, reject) =>
    execFile(file, args, { windowsHide: true, timeout: 30_000, maxBuffer: 16 * 1024 * 1024 }, (error, stdout) => (error ? reject(error) : resolve(stdout))));
  try {
    const rows: { pid: number; commandLine: string }[] = [];
    if (process.platform === "win32") {
      const powershell = path.join(process.env.SYSTEMROOT ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
      // Encoded, so that the query's own command line holds no quotes to escape; a command line with line breaks (a program run's
      // wrapper is passed with -c) is put on one line.
      const script = "[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine } | ForEach-Object { \"$($_.ProcessId)`t$($_.CommandLine -replace '[\\r\\n]+', ' ')\" }";
      const out = await run(powershell, ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")]);
      for (const line of out.split(/\r?\n/)) { const tab = line.indexOf("\t"); if (tab > 0) rows.push({ pid: Number(line.slice(0, tab)), commandLine: line.slice(tab + 1) }); }
    } else {
      for (const line of (await run("ps", ["-eo", "pid=,args="])).split("\n")) { const match = /^\s*(\d+)\s+(.*)$/.exec(line); if (match) rows.push({ pid: Number(match[1]), commandLine: match[2] }); }
    }
    return { processes: rows.filter(row => row.pid !== process.pid) };
  } catch (error) { return { processes: [], unavailable: error instanceof Error ? error.message : String(error) }; }
}

/** The processes whose command line names a directory (by its unique base name, case-insensitively). */
export async function processesNaming(directory: string): Promise<{ processes: { pid: number; commandLine: string }[]; unavailable?: string }> {
  const needle = path.basename(directory).toLowerCase();
  const table = await processTable();
  return { ...table, processes: table.processes.filter(row => row.commandLine.toLowerCase().includes(needle)) };
}

/** Ends a process and its tree (taskkill /T /F on Windows, SIGKILL elsewhere); a process already gone is not an error. */
export async function endProcessTree(pid: number): Promise<void> {
  if (process.platform === "win32") {
    await new Promise<void>(resolve => execFile(path.join(process.env.SYSTEMROOT ?? "C:\\Windows", "System32", "taskkill.exe"), ["/PID", String(pid), "/T", "/F"], { windowsHide: true, timeout: 30_000 }, () => resolve()));
  } else { try { process.kill(pid, "SIGKILL"); } catch { /* gone */ } }
}

/**
 * Removes a temporary directory of a test. When the removal fails (on Windows a process whose working directory lies inside, or
 * that holds a file open, makes it fail with EBUSY or EPERM: the V2 crash case once left working/long.py behind, M11a), the
 * processes whose command line names the directory are looked up and ended, the removal is tried again, and the test fails
 * with what held it (the error and those processes), so that such a leftover is reported instead of found later.
 */
export async function removeTempDirectory(directory: string): Promise<void> {
  try { await fs.rm(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }); return; }
  catch (first) {
    const holders = await processesNaming(directory);
    for (const holder of holders.processes) await endProcessTree(holder.pid);
    let again = "removed on the second attempt";
    try { await fs.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
    catch (second) { again = `still not removed: ${second instanceof Error ? second.message : String(second)}`; }
    const named = holders.unavailable ? `the processes could not be listed (${holders.unavailable})`
      : holders.processes.length ? `processes naming it, now ended: ${holders.processes.map(holder => `${holder.pid} ${holder.commandLine}`).join(" | ")}` : "no process names it in its command line";
    throw new Error(`The temporary directory ${directory} could not be removed after the test (${first instanceof Error ? first.message : String(first)}); ${named}; ${again}.`, { cause: first });
  }
}

/** A temporary directory removed after the test; only paths under os.tmpdir() with the test prefix are removed. */
export async function tempDirectory(t: TestContext): Promise<string> {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), TEMP_PREFIX));
  t.after(async () => {
    assert.equal(path.dirname(directory), path.resolve(os.tmpdir()));
    assert.ok(path.basename(directory).startsWith(TEMP_PREFIX));
    // The checks registered for this directory or a path inside it run first, each once; their failures are reported after the removal.
    const failures: string[] = [];
    for (const [key, checks] of [...BEFORE_REMOVAL]) {
      const relative = path.relative(directory, key);
      if (relative.startsWith("..") || path.isAbsolute(relative)) continue;
      BEFORE_REMOVAL.delete(key);
      for (const check of checks) { try { await check(); } catch (error) { failures.push(error instanceof Error ? error.message : String(error)); } }
    }
    // Written to standard error too: when the test itself failed already, node:test reports only that first error.
    for (const failure of failures) console.error(`[${path.basename(directory)}] before the temporary directory was removed: ${failure}`);
    await removeTempDirectory(directory);
    assert.deepEqual(failures, [], "checks before the temporary directory was removed");
  });
  return directory;
}

export async function newTask(t: TestContext, input: Parameters<typeof LightweightEngine.createTask>[1] = {}): Promise<{ tasksRoot: string; root: string }> {
  const tasksRoot = await tempDirectory(t);
  const root = await LightweightEngine.createTask(tasksRoot, { researchNote: "Synthetic research note for engine tests.\n", ...input });
  return { tasksRoot, root };
}

/** A task copied from a template (its directory name, the task id, is kept); a new task without a template. */
export async function copyTask(t: TestContext, template: { root: string } | null): Promise<string> {
  if (!template) return (await newTask(t)).root;
  const parent = await tempDirectory(t);
  const root = path.join(parent, path.basename(template.root));
  await copyPlainFixture(template.root, root);
  return root;
}

/** Simulates a process restart: forget the in-process runtime of the task, then open a fresh engine. */
export async function restart(root: string, options: EngineOptions = {}): Promise<LightweightEngine> {
  discardTaskRuntime(root);
  return LightweightEngine.open(root, options);
}

export const readText = (root: string, relative: string) => fs.readFile(path.join(root, relative), "utf8");
export const readBytes = (root: string, relative: string) => fs.readFile(path.join(root, relative));
export async function readJson<T>(root: string, relative: string): Promise<T> { return JSON.parse(await readText(root, relative)) as T; }
export async function exists(root: string, relative: string): Promise<boolean> {
  try { await fs.lstat(path.join(root, relative)); return true; } catch { return false; }
}
export async function readJsonLines<T>(root: string, relative: string): Promise<T[]> {
  if (!await exists(root, relative)) return [];
  return (await readText(root, relative)).split("\n").filter(Boolean).map(line => JSON.parse(line) as T);
}

export async function callIdsOnDisk(root: string): Promise<string[]> {
  if (!await exists(root, "calls")) return [];
  return (await fs.readdir(path.join(root, "calls"))).filter(name => name.startsWith("call-")).sort();
}

export async function readMeta(root: string, callId: string): Promise<CallMeta> { return readJson<CallMeta>(root, callPaths(callId).meta); }
export async function readState(root: string): Promise<RunState> { return readJson<RunState>(root, "run/state.json"); }
export async function readDelivery(root: string, stageId: StageId): Promise<DeliveryRecord> { return readJson<DeliveryRecord>(root, `${stageDirectory(stageId)}/delivery.json`); }

/**
 * Invariants that must hold after any crash or write failure:
 * never "delivered but files missing", never "a sent/unknown call without its request files", (M12a part A) never a copy
 * that an execution record names but that is not on disk with the bytes it gives (assertKeptCopies), (M12a part B) the
 * usage invariants of the budget (assertUsageRecords), and (M13a part A) the current manuscript's records (assertManuscriptRecords).
 */
export async function assertInvariants(root: string): Promise<void> {
  const state = await readState(root);
  for (const stageId of state.position.delivered)
    assert.ok(await exists(root, `${stageDirectory(stageId)}/delivery.json`), `delivered stage ${stageId} has no delivery.json`);
  for (const stage of await fs.readdir(path.join(root, "stages")).catch(() => [] as string[])) {
    const relative = `stages/${stage}/delivery.json`;
    if (!await exists(root, relative)) continue;
    const record = await readJson<DeliveryRecord>(root, relative);
    for (const file of deliveryFiles(record)) assert.ok(await exists(root, file), `delivery ${stage} lists missing file ${file}`);
  }
  for (const callId of await callIdsOnDisk(root)) {
    if (!await exists(root, callPaths(callId).meta)) continue;
    const meta = await readMeta(root, callId);
    if (meta.status !== "prepared") {
      assert.ok(await exists(root, callPaths(callId).request), `call ${callId} (${meta.status}) has no request.md`);
      assert.ok(await exists(root, callPaths(callId).inputs), `call ${callId} (${meta.status}) has no inputs.json`);
    }
    if (meta.status === "received") assert.ok(await exists(root, callPaths(callId).answer), `received call ${callId} has no raw answer`);
  }
  await assertKeptCopies(root);
  await assertUsageRecords(root);
  await assertManuscriptRecords(root);
}

/** Files of the current manuscript larger than this are checked for existence only (design M13a section 4, risk 1: the check runs in every matrix cell). */
const MANUSCRIPT_HASH_LIMIT = 8 * 1024 * 1024;

/**
 * M13a part A (design Part A, tests: "assertManuscriptRecords 并入 assertInvariants"; acceptance V6): the current manuscript as the requests
 * judge it for the run's position (researchRecords.ts currentManuscriptOf, tolerant: after continue_with_limitation a record that cannot
 * be read leaves it undetermined, which is a state of the records, not a broken one) names files that are on disk; each holds the bytes
 * its last change registered (or, for an edit registered before its bytes reached the file, the bytes before it: the next request's check
 * writes them), or, unchanged, the bytes its delivery wrote; the version file of its last change holds that change's bytes; and
 * run/registry.json, when it was written for the same delivered stages, names the same registration (its structure is unchanged:
 * decision D3). It reads the delivery records, run/edits.jsonl and the manuscript's files only; a file above MANUSCRIPT_HASH_LIMIT is
 * not hashed. It assumes no change of a manuscript file made outside the application is left unregistered (a test that makes one lets
 * a request, or registerLocalChanges, register it before checking the invariants).
 */
export async function assertManuscriptRecords(root: string): Promise<void> {
  const store = new FileRunStore(root);
  const state = await readState(root);
  const manuscript = await currentManuscriptOf(store, state.position.delivered, state.position.inherited ?? [], { tolerant: true });
  if (manuscript.kind === "undetermined") return;
  if (manuscript.kind === "determined") {
    const edits = await readEdits(store);
    for (const file of manuscript.files) {
      const size = (await fs.lstat(path.join(root, file.path)).catch(() => null))?.size ?? null;
      const missing = file.lastEdit !== null && file.lastEdit.sha256 === null;
      assert.ok(missing || size !== null, `the current manuscript's file ${file.path} is on disk`);
      if (missing || size === null || size > MANUSCRIPT_HASH_LIMIT) continue;
      const now = sha256Of(await readBytes(root, file.path));
      const last = latestEditIn(edits, file.path, `${manuscript.stageId}@${manuscript.deliveredAt}`);
      if (last) {
        assert.ok([last.sha256, last.previousSha256].includes(now), `${file.path} holds the bytes of its last change (version ${last.version}) or, its write pending, those before it`);
        if (last.versionPath) assert.equal(sha256Of(await readBytes(root, last.versionPath)), last.sha256, `${last.versionPath} holds the bytes of version ${last.version} of ${file.path}`);
      } else if (file.deliveredSha256) assert.equal(now, file.deliveredSha256, `${file.path} holds the bytes its delivery wrote`);
    }
  }
  const registry = await readJson<{ position?: { delivered?: string[] }; currentManuscript?: { stageId: string; files: string[] } | null }>(root, "run/registry.json").catch(() => null);
  if (registry && JSON.stringify(registry.position?.delivered ?? null) === JSON.stringify(state.position.delivered))
    assert.deepEqual(registry.currentManuscript ?? null, manuscript.kind === "determined" ? { stageId: manuscript.stageId, files: manuscript.files.map(file => file.path) } : null,
      "run/registry.json names the manuscript the rule judges current (by registration)");
}

/** The usage each task last had when assertUsageRecords checked it in this process (by task directory). */
const LAST_USAGE = new Map<string, TaskUsage>();
/** The engine's own outcome texts for a call found sent without an answer after a restart (engine.ts recoverSteps and stageStep). */
const FOUND_AFTER_RESTART = [/^The engine restarted after this call was sent and before an answer was saved\./, /^The call was sent and no answer was saved\./];

/**
 * M12a part B (design section 4, risk 2; implementation plan M12a acceptance "注入矩阵扩展到预算与用量记录"): the usage invariants, read
 * with budget.ts as the engine reads them. Part of assertInvariants, so every matrix checks them after each failure:
 * - control.json is a whole control record (a change of the budget is one write: after a restart its values are all old or all new);
 * - a call never sent (notSent) is not counted, was never received and has no answer; set aside or withheld, it is sent at most as a new call;
 * - a call's endedAt only on a call that left the engine and not before it was sent, never on an outcome found after a restart (unless
 *   the answer's receipt, with that end, was written before the process stopped); an operation's endedAt only with its result and not
 *   before it ran;
 * - a call record that cannot be read is counted as sent, and its cost and time are not known, with a reason that names it;
 * - the usage never goes down (requests and call records; the known tokens, cost and time while no record has become unreadable): the
 *   counts of this task when it was last checked in this process are kept and compared.
 */
export async function assertUsageRecords(root: string): Promise<void> {
  const store = new FileRunStore(root);
  if (await exists(root, "control.json")) await readControl(store, new Date().toISOString());
  const unreadable: string[] = [];
  for (const callId of await callIdsOnDisk(root)) {
    if (!await exists(root, callPaths(callId).meta)) continue;
    let meta: CallMeta;
    try { meta = JSON.parse(await readText(root, callPaths(callId).meta)) as CallMeta; validateCallMeta(meta, callId); }
    catch { unreadable.push(callId); continue; }
    const sentAt = meta.history.find(entry => entry.status === "sent")?.at;
    if (meta.notSent) {
      assert.equal(meta.status, "no_response_confirmed", `call ${callId} was never sent and is recorded as such`);
      assert.ok(!meta.history.some(entry => entry.status === "received") && !await exists(root, callPaths(callId).answer), `call ${callId} was never sent and has no answer`);
      assert.equal(meta.endedAt, undefined, `call ${callId} never left the engine: no end of it is recorded`);
    }
    if (meta.endedAt !== undefined) {
      assert.ok(sentAt && meta.channel === "api", `call ${callId} records an end only after it was sent through the API`);
      assert.ok(Date.parse(meta.endedAt) >= Date.parse(sentAt), `call ${callId} ended after it was sent`);
    }
    // An end is recorded only as the engine saw it: an outcome found after a restart has none, unless the answer had arrived and
    // its receipt was written (with that end) before the process stopped; an end written with a receipt is not after it.
    if (meta.endedAt !== undefined && meta.receipt) assert.ok(Date.parse(meta.endedAt) <= Date.parse(meta.receipt.receivedAt), `call ${callId} ended before its receipt was written`);
    if (meta.status === "unknown" && !meta.receipt && FOUND_AFTER_RESTART.some(pattern => pattern.test(meta.outcomeDetail ?? "")))
      assert.equal(meta.endedAt, undefined, `call ${callId}: an outcome found after a restart records no end`);
    for (const name of await fs.readdir(path.join(root, toolRoundPaths(callId).dir, "ops")).catch(() => [] as string[])) {
      const position = /^(\d{2})\.json$/.exec(name)?.[1];
      const op = position ? await readToolOp(store, callId, Number(position)).catch(() => null) : null;
      if (!op?.endedAt) continue;
      const runningAt = op.history.find(entry => entry.status === "running")?.at;
      assert.ok(op.status === "result_saved" && runningAt && Date.parse(op.endedAt) >= Date.parse(runningAt), `operation ${op.opId} records an end only with its result, after it ran`);
    }
  }
  const usage = await readUsage(store);
  assert.deepEqual([...usage.calls.unreadable].sort(), unreadable.sort(), "every unreadable call record is counted as sent");
  for (const callId of unreadable) {
    assert.ok(usage.cost.amount === null && usage.cost.reasons.some(reason => reason.includes(callId)), `the cost of unreadable call ${callId} is not known, and says so`);
    assert.ok(usage.time.activeMs === null && usage.time.reasons.some(reason => reason.includes(callId)), `the time of unreadable call ${callId} is not known, and says so`);
  }
  const key = path.resolve(root);
  const last = LAST_USAGE.get(key);
  if (last) {
    assert.ok(usage.calls.sent >= last.calls.sent && usage.calls.records >= last.calls.records, `the requests counted never go down (${last.calls.sent} -> ${usage.calls.sent})`);
    const readable = !usage.calls.unreadable.length && !usage.time.reasons.some(reason => reason.includes("could not be read"));
    if (readable) {
      assert.ok(usage.tokens.input >= last.tokens.input && usage.tokens.output >= last.tokens.output, "the known tokens never go down");
      assert.ok(usage.time.knownMs >= last.time.knownMs, `the known active time never goes down (${last.time.knownMs} -> ${usage.time.knownMs})`);
    }
  }
  LAST_USAGE.set(key, usage);
}

const sha256Of = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

/** The execution records of a task, by execution id (a directory without a readable record is left out). */
async function executionRecordsOf(root: string): Promise<Map<string, ExecutionRecord>> {
  const records = new Map<string, ExecutionRecord>();
  for (const name of await fs.readdir(path.join(root, "run", "executions")).catch(() => [] as string[])) {
    const record = await readJson<ExecutionRecord>(root, `run/executions/${name}/record.json`).catch(() => null);
    if (record) records.set(name, record);
  }
  return records;
}

/**
 * M12a part A (design section 4, risk 2: "保留的副本若存在，其 sha 必须与记录一致，从不声称保留了实际没有的副本"): every copy an
 * execution record names (the script as the run started, the bytes it left in a file it registered) is on disk with the sha256
 * the record gives. Part of assertInvariants, so every matrix that runs programs checks it after each failure.
 */
export async function assertKeptCopies(root: string): Promise<void> {
  for (const [execId, record] of await executionRecordsOf(root)) {
    if (record.entrypointCopy) {
      const copy = await readBytes(root, record.entrypointCopy.path).catch(() => null);
      assert.ok(copy, `${execId}: the copy of its script it names (${record.entrypointCopy.path}) is on disk`);
      assert.deepEqual([sha256Of(copy), record.entrypointCopy.sha256], [record.entrypointSha256, record.entrypointSha256], `${execId}: the copy of its script holds the bytes it started from`);
    }
    for (const file of record.produced ?? []) {
      if (!file.keptAt) continue;
      const copy = await readBytes(root, file.keptAt).catch(() => null);
      assert.ok(copy && sha256Of(copy) === file.sha256, `${execId}: the copy it names of ${file.path} (${file.keptAt}) is on disk with the bytes the run left`);
    }
  }
}

/**
 * M12a part A (acceptance A6 "执行记录与输出文件一一对应"; design R21). Within the task's working directory (the executor is not a
 * sandbox: what a program writes elsewhere is outside any record):
 *   (a) every program_output registration line of run/files.jsonl names an execution record that exists, whose produced[] has
 *       exactly one entry with its path and sha256 marked registered;
 *   (b) conversely every registered produced entry has exactly one such line, and an entry not registered has no line of its run
 *       and says why (sameAs or note);
 *   (c) the bytes of every registered entry can be had at its path or at its kept copy, with its sha256, unless its record says why
 *       no copy was kept (notKept); every copy a record names is there (assertKeptCopies, part of assertInvariants);
 *   (d) every run that launched has its one standard output and one standard error file, and every ended run (not "not_started")
 *       whose record names a receipt has exactly the receipt its final record gives (executionReceipt), naming each produced file
 *       once and no absolute path; an ended record that kept a copy of its script (written from M12a on) names a receipt; (M12a
 *       review, finding 14) each file's path and the path of its kept copy as they are, never with their blanks folded;
 *   (e) every level-two entry of a request's inputs.json with a program role (program_source, program_log, program_file,
 *       program_receipt) that the request carried (provided or partial) names its run (execution), whose record exists and agrees:
 *       a log is its standard output or error with that size, a receipt is its receipt, a script is its script or kept copy with
 *       the sha256 it started from, a file is one of its registered files or kept copies with that sha256. The one exception (part A
 *       review, finding 3): a script file of the working directory that no run of the stage started from as it is now names no run;
 *       it is then a script some run ran (the stage of a request is not checked here, so neither is "no run of the stage");
 *   (f) (part A second review, finding 1; design R4: no output a later run replaced drops out silently) in every request, for every
 *       run whose standard output is a level-two entry (a run of a part "programs" of the request's level two), each file it
 *       registered is at level two with the bytes the run left (an entry of its path and sha256, whatever its role or run) or as its
 *       kept copy, or the label of its receipt (or of its record) in the request's text names it ("its record names no copy of the
 *       bytes it left in <path> (...)").
 * (e) and (f) are checked for the requests composed by this build's definition version (M12a part D, finding W1: a request an older
 * build composed, in a task carried from it, names no run in its entries).
 */
export async function assertExecutionCorrespondence(root: string): Promise<void> {
  const records = await executionRecordsOf(root);
  const recordPathOf = (execId: string) => `run/executions/${execId}/record.json`;
  const execIdOf = (recordPath: string | undefined) => /^run\/executions\/([^/]+)\/record\.json$/.exec(recordPath ?? "")?.[1] ?? null;
  type Line = { event: string; path: string; origin?: string; sha256?: string; execution?: { recordPath: string } };
  const registrations = (await readJsonLines<Line>(root, "run/files.jsonl")).filter(line => line.event === "registered" && line.origin === "program_output");
  // (a)
  for (const line of registrations) {
    const execId = execIdOf(line.execution?.recordPath);
    assert.ok(execId && records.has(execId), `(a) the registration of ${line.path} names an execution record that exists (${line.execution?.recordPath})`);
    const matching = records.get(execId)!.produced.filter(file => file.path === line.path && file.sha256 === line.sha256 && file.registered);
    assert.equal(matching.length, 1, `(a) ${execId} lists ${line.path} with sha256 ${line.sha256} as registered exactly once`);
  }
  const resolved = path.resolve(root);
  const real = await fs.realpath(resolved).catch(() => resolved);
  for (const [execId, record] of records) {
    const recordPath = recordPathOf(execId);
    for (const file of record.produced) {
      const own = registrations.filter(line => line.execution?.recordPath === recordPath && line.path === file.path);
      // (b)
      if (file.registered) assert.equal(own.filter(line => line.sha256 === file.sha256).length, 1, `(b) ${execId}: ${file.path} is registered by exactly one line`);
      else {
        assert.equal(own.length, 0, `(b) ${execId}: ${file.path}, not registered, has no registration line of this run`);
        assert.ok(file.sameAs || file.note, `(b) ${execId}: ${file.path}, not registered, says why (sameAs or note): ${JSON.stringify(file)}`);
      }
      // (c) (a file whose record says why no copy was kept, notKept, may hold other bytes now: that is the record's own account)
      if (file.registered && !file.notKept) {
        const atPath = await readBytes(root, file.path).catch(() => null);
        const atCopy = file.keptAt ? await readBytes(root, file.keptAt).catch(() => null) : null;
        assert.ok((atPath && sha256Of(atPath) === file.sha256) || (atCopy && sha256Of(atCopy) === file.sha256),
          `(c) ${execId}: the bytes it left in ${file.path} are at that path or at its kept copy (${file.keptAt ?? "none"})`);
      }
    }
    // (d)
    if (isFinalExecutionStatus(record.status) && record.status !== "not_started") {
      // A run that launched has its output files (one interrupted by a crash before they were prepared has none).
      if (record.launchedAt) for (const stream of [record.stdout.path, record.stderr.path]) assert.ok(await exists(root, stream), `(d) ${execId}: ${stream} is on disk`);
      if (record.entrypointCopy) assert.equal(record.receipt, `run/executions/${execId}/receipt.md`, `(d) ${execId}: a record that kept a copy of its script names its receipt`);
      if (record.receipt) {
        const receipt = await readText(root, record.receipt).catch(() => null);
        assert.ok(receipt !== null, `(d) ${execId}: its receipt ${record.receipt} is on disk`);
        assert.equal(receipt, executionReceipt(record, text => withoutAbsolutePaths(text, [resolved, real], record.interpreter?.path ?? null)), `(d) ${execId}: its receipt is the one its final record gives`);
        // Each path as it is (M12a review, finding 14: never with its blanks folded), a JSON string when one line cannot show it, "|" escaped.
        const shown = (relative: string) => (/[\p{Cc}\p{Zl}\p{Zp}]|^\s|\s$/u.test(relative)
          ? JSON.stringify(relative).replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, char => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`) : relative).replaceAll("|", "\\|");
        for (const file of record.produced) {
          const rows: string[] = receipt.split("\n").filter(line => line.startsWith(`| ${shown(file.path)} |`));
          assert.equal(rows.length, 1, `(d) ${execId}: the receipt lists ${file.path} exactly once`);
          if (file.keptAt) assert.ok(rows[0].endsWith(` | kept at ${shown(file.keptAt)} |`), `(d) ${execId}: the receipt gives the copy of ${file.path} at ${file.keptAt}`);
        }
        for (const absolute of new Set([resolved, real, resolved.replaceAll("\\", "/"), real.replaceAll("\\", "/")]))
          assert.ok(!receipt.toLowerCase().includes(absolute.toLowerCase()), `(d) ${execId}: the receipt names no absolute path of the task`);
        if (record.interpreter) assert.ok(!receipt.toLowerCase().includes(record.interpreter.path.toLowerCase()), `(d) ${execId}: the receipt does not name the interpreter's path`);
        assert.doesNotMatch(receipt, /(?:^|[\s('"`])[A-Za-z]:[\\/]/m, `(d) ${execId}: the receipt names no absolute Windows path`);
      }
    }
  }
  // (e)
  const PROGRAM_ROLES = new Set(["program_source", "program_log", "program_file", "program_receipt"]);
  type HistoricalProof = { evidence: ReturnType<typeof historicalEvidenceOf>; manifest: { files: { path: string; bytes: number; sha256: string }[] } };
  let historicalProof: Promise<HistoricalProof> | null = null;
  for (const callId of await callIdsOnDisk(root)) {
    // (e) and (f) apply to the requests this build composed (as assertRequestRecords): a request composed before M12a (definition
    // 0.6.0 or earlier; a task carried from an older build, cross-version check (i)) names no run in its entries (M12a part D, W1).
    const composedBy = (await readJson<{ definitionVersion?: string }>(root, callPaths(callId).meta).catch(() => null))?.definitionVersion;
    if (composedBy !== LIGHTWEIGHT_FLOW.version) continue;
    const inventory = await readJson<{ entries: { role: string; path: string; delivery: string; bytes: number | null; sha256: string | null; level?: number; execution?: string }[] }>(root, callPaths(callId).inputs).catch(() => null);
    for (const entry of inventory?.entries ?? []) {
      if (!PROGRAM_ROLES.has(entry.role) || entry.level !== 2) continue;
      const where = `(e) ${callId}: ${entry.role} ${entry.path}`;
      if (entry.path.startsWith(`${HISTORICAL_EXECUTION_DIRECTORY}/`)) {
        // Historical copies have an original identity, never this task's own execution. Check
        // their catalogue, immutable export manifest and bytes instead of silently skipping them.
        historicalProof ??= Promise.all([readLinkedRun(new FileRunStore(root)), readJson<{ files: { path: string; bytes: number; sha256: string }[] }>(root, MANIFEST_PATH)])
          .then(([record, manifest]) => ({ evidence: historicalEvidenceOf(record), manifest }));
        const proof: HistoricalProof = await historicalProof;
        assert.equal(proof.evidence.problem, null, `${where}: usable historical catalogue`);
        const file = proof.evidence.evidence?.runs.flatMap(run => run.files).find(file => file.path === entry.path);
        assert.ok(file, `${where}: exact historical file identity`);
        assert.equal(entry.execution, undefined, `${where}: not this task's execution identity`);
        assert.equal(entry.role, file.role === "source" ? "program_source" : "program_receipt", `${where}: original evidence role`);
        if (entry.delivery === "provided" || entry.delivery === "partial") {
          assert.equal(file.available, true, `${where}: exported original copy`);
          const exported = proof.manifest.files.find(item => item.path === entry.path);
          assert.ok(exported, `${where}: immutable export entry`);
          const bytes = await fs.readFile(path.join(root, ...entry.path.split("/")));
          const digest = createHash("sha256").update(bytes).digest("hex");
          assert.equal(digest, exported.sha256, `${where}: original export bytes`);
          assert.equal(digest, file.sha256, `${where}: catalogue matches export`);
          assert.equal(digest, entry.sha256, `${where}: supplied SHA matches export`);
          assert.equal(bytes.length, exported.bytes, `${where}: export size`);
          assert.equal(entry.bytes, file.bytes, `${where}: supplied original size`);
          if (file.role === "source" && file.recordedSha256 !== null) assert.equal(digest, file.recordedSha256, `${where}: original execution-source equivalence`);
        }
        continue;
      }
      if (entry.delivery !== "provided" && entry.delivery !== "partial") {
        if (entry.execution) assert.ok(records.has(entry.execution), `${where}: the run it names has a record`);
        continue;
      }
      if (!entry.execution && entry.role === "program_source" && !entry.path.startsWith("run/executions/")) {
        assert.ok([...records.values()].some(record => record.entrypoint === entry.path), `${where}: a script file that names no run is one some run ran`);
        continue;
      }
      assert.ok(entry.execution, `${where}: names its run`);
      const record = records.get(entry.execution);
      assert.ok(record, `${where}: the run it names (${entry.execution}) has a record`);
      if (entry.role === "program_log") {
        const stream = entry.path === record.stdout.path ? record.stdout : entry.path === record.stderr.path ? record.stderr : null;
        assert.ok(stream, `${where}: is that run's standard output or standard error`);
        assert.equal(entry.bytes, stream.bytes, `${where}: has the size the record gives`);
      } else if (entry.role === "program_receipt") assert.equal(entry.path, record.receipt, `${where}: is that run's receipt`);
      else if (entry.role === "program_source") {
        assert.ok(entry.path === record.entrypoint || entry.path === record.entrypointCopy?.path, `${where}: is that run's script or the copy it kept`);
        // The copy, or the file named by a run that started from its bytes as they are now (finding 3).
        assert.equal(entry.sha256, record.entrypointSha256, `${where}: holds the bytes the run started from`);
      } else assert.ok(record.produced.some(file => file.registered && (file.path === entry.path || file.keptAt === entry.path) && file.sha256 === entry.sha256),
        `${where}: is a file that run registered (or its kept copy) with that sha256`);
    }
    // (f)
    const levelTwo = (inventory?.entries ?? []).filter(entry => entry.level === 2);
    const text = await readText(root, callPaths(callId).request).catch(() => null);
    for (const execId of new Set(levelTwo.filter(entry => entry.role === "program_log" && entry.execution).map(entry => entry.execution!))) {
      const record = records.get(execId);
      if (!record) continue;
      for (const file of record.produced) {
        if (!file.registered || !file.sha256) continue;
        const given = levelTwo.some(entry => (entry.path === file.path && entry.sha256 === file.sha256) || (file.keptAt !== undefined && entry.path === file.keptAt));
        const named = (text ?? "").split("\n").some(line => line.includes(recordPathOf(execId)) && line.includes("its record names no copy of the bytes it left in ")
          && new RegExp(`(?:left in |\\), )${file.path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\(`).test(line));
        assert.ok(given || named, `(f) ${callId}: ${file.path} that ${execId} registered is at level two (the file with its bytes, or its copy) or named in the label of its receipt`);
      }
    }
  }
}

/**
 * Marks the registration in use of a task file unused as the service's markFileUnused writes it (service/tasks.ts: one "unused"
 * line, requested by the user; the bytes stay). M12a part A review (finding 1): the program files of the part "programs" whose
 * registration by their run is no longer in use. Returns the registration marked.
 */
export async function markRegistrationUnused(root: string, relative: string, at: string): Promise<RegisteredFile> {
  const store = new FileRunStore(root);
  const file = (await readFileRegistry(store)).find(item => item.path === relative && item.status === "in_use");
  assert.ok(file, `${relative} has a registration in use`);
  await appendRegistryLines(store, [{ schemaVersion: 1, event: "unused", fileId: file.fileId, path: file.path, requestedBy: "user", at }]);
  return file;
}

export interface Injector {
  hook: (relativePath: string, mutation: StoreMutation) => void | Promise<void>;
  readonly writes: string[];
  readonly dead: boolean;
}

/**
 * Store hook that records every write and, at one write index, either fails that write once
 * ("fail", an I/O error) or kills the store ("crash": that write and every later mutation, including
 * lock release, fail as if the process had died).
 */
export function injector(plan: { index: number; mode: "fail" | "crash" } | null = null, onWrite?: (relativePath: string, index: number) => void | Promise<void>): Injector {
  const writes: string[] = [];
  let dead = false;
  return {
    writes,
    get dead() { return dead; },
    hook(relativePath, mutation) {
      if (dead) throw new Error(`simulated crash: the process is gone (${mutation} ${relativePath})`);
      if (mutation === "unlock") return;
      const index = writes.length;
      writes.push(`${mutation}:${relativePath}`);
      if (plan && index === plan.index) {
        if (plan.mode === "crash") dead = true;
        throw Object.assign(new Error(`injected ${plan.mode} before ${mutation} of ${relativePath}`), { code: "EIO" });
      }
      return onWrite?.(relativePath, index);
    },
  };
}

/** Lock owner used by an engine that is going to crash; restarted engines treat it as dead. */
export const CRASHED_PID = 2_147_000_001;
export const crashingStore = (inject: Injector) => ({ beforeWrite: inject.hook, lockOwnerPid: CRASHED_PID, isProcessAlive: (pid: number) => pid !== CRASHED_PID });
export const restartedStore = () => ({ isProcessAlive: (pid: number) => pid !== CRASHED_PID });

export const normalizeWrite = (write: string) => write.replace(/call-[0-9a-f-]{36}/g, "<call>").replace(/unreadable-[0-9A-Za-z-]+/g, "unreadable-<stamp>");

/** Every file of the task directory (lock files included) with its bytes, base64. */
export async function snapshotTask(root: string): Promise<Record<string, string>> {
  const files: Record<string, string> = {};
  const visit = async (relative: string) => {
    for (const entry of await fs.readdir(path.join(root, relative), { withFileTypes: true })) {
      const child = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) await visit(child); else files[child] = (await fs.readFile(path.join(root, child))).toString("base64");
    }
  };
  await visit("");
  return files;
}

/**
 * Every entry of the tree (empty directories included) with what a write would change: for a file its
 * sha256, size, modification time (ns) and file id; for a directory its modification time and file id.
 * A rewrite with the same bytes (a new file replacing the old one, or the same one written again) and a
 * directory created or emptied are changes too, which snapshotTask (contents only) does not see.
 */
export async function snapshotTree(root: string): Promise<Record<string, string>> {
  const entries: Record<string, string> = {};
  const visit = async (relative: string) => {
    for (const entry of await fs.readdir(path.join(root, relative), { withFileTypes: true })) {
      const child = relative ? `${relative}/${entry.name}` : entry.name;
      const stat = await fs.lstat(path.join(root, child), { bigint: true });
      if (entry.isDirectory()) {
        entries[`${child}/`] = `dir mtime=${stat.mtimeNs} ino=${stat.ino}`;
        await visit(child);
      } else {
        const bytes = await fs.readFile(path.join(root, child));
        entries[child] = `file sha256=${createHash("sha256").update(bytes).digest("hex")} size=${stat.size} mtime=${stat.mtimeNs} ino=${stat.ino}`;
      }
    }
  };
  await visit("");
  return entries;
}

/** Files added, removed or changed between two snapshots. */
export function snapshotChanges(before: Record<string, string>, after: Record<string, string>): string[] {
  const names = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...names].filter(name => before[name] !== after[name]).sort();
}

/**
 * The request each provider call received is the request.md on disk, and every inputs.json entry
 * records the bytes and sha256 of what it names. Inputs are immutable files (research note versions,
 * delivered bodies, tool round records) or ranges of append-only files (user goal, revision record),
 * so the recorded values still match later. The current research note is named only while it has no
 * version file (tasks whose note never changed), so it is compared as it is now.
 * Level-two and level-three materials (M4): one provided complete is in the request text whole; one
 * provided in part has every labelled range in the text (hex for binary files) and records the whole
 * file; one listed by path records its size (and the sha256 when it was read), or no size when it was
 * not found on disk, and its path is named in the request.
 * Every delivered stage is accounted for (M4 review): the body and every file of each stage delivered
 * before the request's stage appear in its inventory (complete, in part, by path or, after
 * continue_with_limitation, missing), unless that stage's delivery record cannot be read now, the
 * request was composed without its material part after a local exception, or it was composed by an
 * earlier definition (a prepared call of an older build keeps the request that build composed).
 */
export async function assertRequestRecords(root: string, requests: readonly { callId: string; requestText: string }[]): Promise<void> {
  for (const request of requests) {
    assert.equal(request.requestText, await readText(root, callPaths(request.callId).request), `call ${request.callId}: the sent text is request.md`);
    const inventory = await readJson<{ callId: string; stageId: StageId; limitWalk?: { declaredInputTokens: number; steps: string[] }; entries: { role?: string; path: string; delivery: string; bytes: number | null; sha256: string | null; range?: { start: number; end: number };
      ranges?: { start: number; end: number }[]; level?: number; fileType?: string; note?: string }[] }>(root, callPaths(request.callId).inputs);
    assert.equal(inventory.callId, request.callId);
    const meta = await readJson<Partial<CallMeta>>(root, callPaths(request.callId).meta).catch(() => null), composedBy = meta?.definitionVersion;
    // A pressured finishing request or current-manuscript review follow-up may
    // defer its dense, unrequested L3 catalog into the same immutable inventory.
    // Every other omission still reaches the literal-path and byte/SHA checks.
    const manuscriptReviewFollowUp = inventory.stageId === "manuscript_review" && meta?.wrapUp === null
      && meta.offeredTools?.includes("read_file") && meta.plan?.purpose === "stage" && Boolean(meta.plan.afterToolRound)
      && inventory.limitWalk?.steps.includes("directory:unrequested-level-three")
      && inventory.entries.some(entry => entry.role === "manuscript_file" && entry.level === 2 && entry.delivery === "provided");
    const catalogKind = manuscriptReviewFollowUp ? "Manuscript Review follow-up" : "finishing";
    const deferredPrefix = `Unrequested ${catalogKind} catalog entry: Its path and descriptor are omitted from this material directory; the path may occur elsewhere without itself supplying a file body or proving reading. Original inventory metadata only, no body or reading supplied by this directory entry: `;
    const requested = new Set<string>();
    if (inventory.entries.some(entry => entry.note?.startsWith(deferredPrefix))) for (const round of inventory.entries.filter(entry => entry.role === "tool_round"))
      for (const entry of (await readJson<ToolRoundRecord>(root, round.path)).entries) if (entry.executable && typeof entry.params.path === "string") {
        try { requested.add(normalizeTaskPath(entry.params.path)); } catch { /* Invalid targets grant no catalog exception. */ }
      }
    const deferred = inventory.entries.filter(entry => entry.note?.startsWith(deferredPrefix) && entry.level === 3 && entry.delivery === "path_only" && Number.isSafeInteger(entry.bytes) && entry.bytes! >= 0
      && !entry.range && !entry.ranges?.length && !["previous_stage_body", "program_receipt"].includes(entry.role ?? "")
      && !/^(?:inherited\/)*stages\/\d{2}-[^/]+\/body\.md$/.test(entry.path) && !requested.has(entry.path)
      && inventory.entries.filter(other => other.path === entry.path).length === 1
      && entry.note.slice(deferredPrefix.length).startsWith(`- ${entry.path} (`) && entry.note.endsWith(")")
      && typeof entry.fileType === "string" && entry.note.includes(`; ${entry.fileType} file, ${entry.bytes!.toLocaleString("en-US")} bytes`));
    const finishing = meta?.offeredTools?.length === 0 && WRAP_UP_REASONS.some(reason => reason === meta.wrapUp);
    const catalogAccess = manuscriptReviewFollowUp ? "Read that inventory with the existing read_file tool when needed."
      : "This finishing request offers no tool that can read that inventory; its omitted descriptions are not supplied here.";
    const catalogDisclosed = meta?.callId === request.callId && meta.stageId === inventory.stageId && (manuscriptReviewFollowUp || finishing)
      && (inventory.limitWalk?.declaredInputTokens ?? 0) > 0 && (inventory.limitWalk?.steps.length ?? 0) > 0
      && deferred.length > REVIEW_READ_RESIDENCY.items + SHORT_READ_RESIDENCY.items
      && request.requestText.includes(`The ${deferred.length} unrequested level-three catalog paths and descriptions are omitted from this material directory. A path may appear elsewhere; that alone supplies no file body or reading proof.`)
      && request.requestText.includes(`existing input inventory saved alongside this request at ${callPaths(request.callId).inputs}.`)
      && request.requestText.includes(catalogAccess);
    const deferredPaths = new Set(catalogDisclosed ? deferred.map(entry => entry.path) : []);
    if (composedBy === LIGHTWEIGHT_FLOW.version && !request.requestText.includes("could not be composed after a local exception")) {
      const named = new Set(inventory.entries.map(entry => entry.path));
      for (const stage of LIGHTWEIGHT_STAGES.slice(0, LIGHTWEIGHT_STAGES.findIndex(item => item.id === inventory.stageId))) {
        const record = await readJson<DeliveryRecord>(root, `${stageDirectory(stage.id)}/delivery.json`).catch(() => null);
        if (!record || typeof record.bodyPath !== "string") continue;
        for (const file of [record.bodyPath, ...(record.files ?? [])]) assert.ok(named.has(file), `${request.callId}: the delivered file ${file} of ${stage.id} is accounted for in the inventory`);
      }
    }
    for (const entry of inventory.entries) {
      if (entry.delivery === "missing") { assert.equal(entry.bytes, null); assert.equal(entry.sha256, null); continue; }
      if (entry.delivery === "path_only" && entry.bytes === null && !entry.range) {
        assert.ok(request.requestText.includes(entry.path), `${request.callId} ${entry.path}: a file not found on disk is named in the request`);
        continue;
      }
      const material = entry.level === 2 || entry.level === 3;
      if (material && !entry.range) {
        const whole = await readBytes(root, entry.path);
        assert.equal(entry.bytes, whole.length, `${request.callId} ${entry.path} bytes`);
        if (entry.sha256 !== null || entry.delivery !== "path_only") assert.equal(entry.sha256, createHash("sha256").update(whole).digest("hex"), `${request.callId} ${entry.path} sha256`);
        if (entry.delivery === "provided" && entry.fileType !== "binary") assert.ok(request.requestText.includes(whole.toString("utf8")), `${request.callId} ${entry.path}: provided complete, so it is in the request whole`);
        for (const range of entry.ranges ?? []) {
          assert.ok(range.start >= 0 && range.end <= whole.length && range.start < range.end, `${request.callId} ${entry.path}: a range inside the file`);
          const slice = whole.subarray(range.start, range.end);
          const shown = entry.fileType === "binary" ? slice.toString("hex").replace(/(..)(?!$)/g, "$1 ") : slice.toString("utf8");
          assert.ok(request.requestText.includes(shown), `${request.callId} ${entry.path}: bytes ${range.start}-${range.end} are in the request as labelled`);
        }
        if (entry.delivery === "partial") assert.ok((entry.ranges ?? []).length > 0, `${request.callId} ${entry.path}: a partial input names its ranges`);
        if (!deferredPaths.has(entry.path)) {
          if (entry.delivery !== "provided") assert.ok(request.requestText.includes(entry.path), `${request.callId} ${entry.path}: a material not provided complete is named in the request`);
        }
        continue;
      }
      const whole = await readBytes(root, entry.path);
      const bytes = entry.range ? whole.subarray(entry.range.start, entry.range.end) : whole;
      if (entry.range) assert.ok(whole.length >= entry.range.end, `${request.callId} ${entry.path}: the append-only file still holds the range sent`);
      assert.equal(entry.bytes, bytes.length, `${request.callId} ${entry.path} bytes`);
      assert.equal(entry.sha256, createHash("sha256").update(bytes).digest("hex"), `${request.callId} ${entry.path} sha256`);
    }
  }
}

export function isPause(view: EngineView, cause?: string): boolean {
  return view.machine.kind === "technical_pause" && (cause === undefined || view.machine.cause === cause);
}
