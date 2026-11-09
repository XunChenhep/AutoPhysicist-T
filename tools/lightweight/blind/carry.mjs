// Carrying a task of an earlier blind instance into a new one (implementation plan M10b: "同一任务" in a new instance deployed
// from the new commit; blind-procedure.md section 13 "M10b 部署（带入任务）", and section 14 for the chained carry of M11b). prepare-run.mjs prepare --carry-from <earlier
// instance> --carry-task <lw-id> calls planCarry and stageCarry before it exports anything (the copy is staged beside the
// target), and placeCarry and writeCarryManifest after the export made the new instance's empty app-data/ (M10b preparation
// review, fix batch 5; before, the whole copy followed the export).
//
// planCarry only reads. It refuses (a named BlindError; nothing is created) unless:
//   - the earlier instance was prepared by prepare-run.mjs (not a dry run); the target, the new blind run and its packets root
//     are neither the earlier instance nor its blind run, nor contain or lie in either; and nothing listens on the frontend,
//     backend and relay ports its prepare record names (127.0.0.1 and ::1);
//   - the task has no engine lock file (.engine-lock*) and nothing in flight, as the engine's run state defines it: the machine
//     waits for the user (any reason: a stop boundary, a pause, not started) or the flow is complete, no call is open, no redo
//     or link intent is pending, no call record has status sent, every tool operation has its result saved, and every program
//     run's execution record (run/executions/<execId>/record.json) has its end (M11a review, chunk 4); and what is carried is
//     what was judged: every file that judgement read has the same bytes (or is still absent) when the files to be carried are
//     read and hashed, no call directory, tool operation or execution record appeared, and no engine lock was taken in between;
//   - the earlier blind run named by the prepare record has a valid chain, every audit-final record in it can be read (a readable
//     audit-final report with its auditedAt, and no staging file of one whose record was never written), its latest audited the
//     chain as it is now (records, head and run.json sha256) and passed, or passed but for closed requests (M11a part B, owner
//     decision H1 (b): passedExceptClosed, or for a record made before audit rules v12 the same rule applied to it); the audit's own
//     code (run.mjs engineCallsOf) binds every call of the task that the earlier run's engine made, now, to exactly one request of that
//     run, whose identity names the call's request.md bytes: an audited one that the record audited, whose call's files as read for the
//     copy still show the delivery that audit-final checked (its answer.txt is the answer the request published into its chain, its
//     status is received, and the finish reason the engine recorded is the one the request was relayed with), or a closed one whose
//     call meets passedExceptClosed's three conditions on the carried bytes (carried as it is, "closed, not bound"); and (a chained
//     carry, M11a part B; plan M11a item 7) every call the earlier run carried itself is listed in its carry manifest (the one its
//     run.json names), its files now exactly as listed there, the record showing every such call unchanged; its binding is that
//     manifest's, one level further; every record of a level further back that manifest names by path and sha256 (the audit-final
//     records and the manifests the calls came through) is the file on disk now (compared, not recomputed; M11a review fix, batch 8);
//   - nothing in what is copied (app-data/lightweight/tasks/<lw-id>/** and app-data/lightweight/cache/**) or on the way to it
//     is a link, a junction or another reparse point, and every file there can be read whole.
// stageCarry copies exactly those two trees into a new staging directory, checking every file against the size and sha256
// planCarry read (the earlier instance is never written; a file that changed or vanished since the check refuses the copy) and
// reading every copy back; placeCarry moves it to <target>/app-data/lightweight/ by one rename (a failed rename is named,
// CARRY_COPY_FAILED, and the staging directory removed) and checks the tree there; copyCarry is the two, staged inside app-data/. The model key,
// settings, sessions, the relay runtime (app-data/live-api), uploads, sandboxes and every other task stay behind.
// writeCarryManifest writes <target>/.lightweight-instance/carry-manifest.json: the earlier instance (directory, commit,
// release fingerprint), its blind run, the audit-final record used (path, sha256, rules version), every copied file (path,
// size, sha256) and every engine call of the task (taskId, callId, stageId, status, modelId, the request that answered it,
// its prompt and answer sha256 and relayed finish reason, where the binding comes from (origin bound, carried or closed; level; via),
// and the sha256 of every file of its call directory); since M11a part B also the earlier run's own manifest (previousManifest), the
// closed requests with their evidence, the tasks left behind (a linked run among them, archived or not), the reading version of each
// carried delivery against the renderer the new instance deploys (F8: stale ones are regenerated at step 0) and the checksum baseline
// of each carried delivery's files (F10: those without one get the carried sha256). The new blind run's run.json names it
// (carried.mjs; run.mjs).
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { BlindError, CLOSED, ensure, exists, nowIso, readOptionalJson, REQUEST_LABEL, samePath, sha256, within, writeJsonExclusive } from "./common.mjs";
import { CARRY_MANIFEST_NAME, CARRY_MANIFEST_SCHEMA, compareFiles, loadCarriedCalls, recordedEarlierLevelProblems, recordedEarlierLevels, walkTree } from "./carried.mjs";
import { auditFinalConditions, callFacts, closedRequestConditions, engineCallsOf, loadRun, passedExceptClosedOf } from "./run.mjs";
import { CODEX_CHANNEL } from "./codexChannel.mjs";

const RECORDS = ".lightweight-instance";
const PREPARE_SCHEMA = "lightweight-blind-prepare-v1";
const AUDIT_FINAL_SCHEMA = "lightweight-blind-audit-final-v1";
export const TASK_ID = /^lw-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CALL_ID = /^call-[0-9a-f-]{36}$/;
/** A tool operation record of a call (calls/<call>/ops/<n>.json). */
const OP_FILE = /^\d+\.json$/;
/** The files of a task directory the at-rest check reads (planCarry step 3), by their path in the task directory. */
const JUDGED_FILE = /^(run\/(state|redo-intent|link-intent)\.json|calls\/call-[0-9a-f-]{36}\/(meta\.json|ops\/\d+\.json)|run\/executions\/[A-Za-z0-9][A-Za-z0-9_-]{0,160}\/record\.json)$/;
/** A program run's directory name (run/executions/<execId>/; server/src/lightweight/executionRecords.ts EXEC_ID_PATTERN). */
const EXEC_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,160}$/;
/**
 * The statuses of an execution record that say its run has ended (server/src/lightweight/tools/python.ts FINAL_STATUSES; a
 * test compares the two). Any other (starting, running) is a run the earlier backend had in flight when it stopped: its next
 * start reconciles it (M11a review, chunk 4), so the task is not at rest until then.
 */
export const FINAL_EXECUTION_STATUSES = Object.freeze(["completed", "failed", "timed_out", "output_limit", "cancelled", "interrupted", "not_started"]);
/** What is carried, relative to app-data/lightweight/ (the task directory and the shared cache). */
export const CARRIED_TREES = Object.freeze(["tasks/<lw-id>", "cache"]);
/** Call statuses that mean the request left the engine and no outcome is recorded yet (calls.ts). */
const IN_FLIGHT_STATUSES = new Set(["sent"]);
const RENAME_RETRY_MS = [50, 100, 200, 400, 800, 1600];

/**
 * --carry-from and --carry-task: both or neither (null). M11a review fix, batch 10 (findings idx 18, 19): with them,
 * --accept-closed-unaudited req-NNNN[,req-NNNN] and --accept-closed-unaudited-note "<who accepted it and why>" (both or neither): the
 * owner's acceptance, by name, of closed requests of the earlier blind run whose authors its audit-final did not audit (a close made
 * before the harness copied a closed request's authors, or a record made before audit-final audited them: run-02's req-0011);
 * passedExceptClosed accepts such a close only so (closedRequestConditions). acceptClosedUnaudited: { labels, note }.
 */
export function carryOptions(options) {
  const from = options["carry-from"], task = options["carry-task"];
  const acceptLabels = options["accept-closed-unaudited"], acceptNote = options["accept-closed-unaudited-note"];
  if (from === undefined && task === undefined) {
    ensure(acceptLabels === undefined && acceptNote === undefined, "CARRY_OPTIONS", "--accept-closed-unaudited and its note belong to a carry (--carry-from and --carry-task). Nothing was created.");
    return null;
  }
  ensure(from !== undefined && task !== undefined, "CARRY_OPTIONS", "--carry-from and --carry-task are given together or not at all. Nothing was created.");
  ensure(TASK_ID.test(task), "CARRY_OPTIONS", `--carry-task must be a lightweight task id lw-<uuid>, not ${JSON.stringify(task)}. Nothing was created.`);
  let acceptClosedUnaudited = null;
  if (acceptLabels !== undefined || acceptNote !== undefined) {
    ensure(typeof acceptLabels === "string" && typeof acceptNote === "string" && acceptNote.trim(), "CARRY_OPTIONS",
      "--accept-closed-unaudited req-NNNN[,req-NNNN] and --accept-closed-unaudited-note \"<who accepted it and why>\" are given together or not at all. Nothing was created.");
    const labels = acceptLabels.split(",").map(item => item.trim());
    ensure(labels.length > 0 && labels.every(label => REQUEST_LABEL.test(label)) && new Set(labels).size === labels.length, "CARRY_OPTIONS",
      `--accept-closed-unaudited names requests as req-NNNN, separated by commas, each once, not ${JSON.stringify(acceptLabels)}. Nothing was created.`);
    acceptClosedUnaudited = { labels, note: acceptNote.trim() };
  }
  return { earlier: path.resolve(from), taskId: task, ...(acceptClosedUnaudited ? { acceptClosedUnaudited } : {}) };
}

/** Whether something accepts a TCP connection on host:port (true), refuses it (false), or answers otherwise (a text). */
export function portAnswer(port, { host = "127.0.0.1", timeoutMs = 1500 } = {}) {
  return new Promise(resolve => {
    const socket = net.connect({ port, host });
    let settled = false;
    const done = value => { if (settled) return; settled = true; socket.destroy(); resolve(value); };
    socket.setTimeout(timeoutMs, () => done(`no answer within ${timeoutMs} ms`));
    socket.once("connect", () => done(true));
    socket.once("error", error => done(["ECONNREFUSED", "EADDRNOTAVAIL", "EAFNOSUPPORT", "ENETUNREACH", "EHOSTUNREACH"].includes(error.code) ? false : `error ${error.code ?? error.message}`));
  });
}

/** The default check of an instance port: false when nothing listens on 127.0.0.1 and ::1, else what was found (a text). */
export async function portListening(port) {
  for (const host of ["127.0.0.1", "::1"]) {
    const answer = await portAnswer(port, { host });
    if (answer === true) return `listening on ${host}`;
    if (answer !== false) return `${answer} on ${host} (not known to be free)`;
  }
  return false;
}

/**
 * The paths among the given absolute paths that carry the Windows reparse-point attribute (junctions, symbolic links, mount
 * points and every other reparse point: a cloud placeholder, a deduplicated file). One PowerShell process reads the list
 * (UTF-8, one path per line, \\?\ form) and prints the line numbers of those with the attribute; on other systems lstat's
 * link test in walkTree is the check and this returns nothing. A check that cannot run refuses the carry.
 */
export async function windowsReparsePoints(paths) {
  if (process.platform !== "win32" || paths.length === 0) return [];
  const scratch = await fs.mkdtemp(path.join(os.tmpdir(), "lightweight-carry-reparse-"));
  try {
    const list = path.join(scratch, "paths.txt");
    await fs.writeFile(list, paths.map(item => `\\\\?\\${path.resolve(item)}`).join("\n"), "utf8");
    const script = "$ErrorActionPreference = 'Stop'; $i = 0; "
      + "foreach ($p in [System.IO.File]::ReadAllLines($env:AP_CARRY_REPARSE_LIST, (New-Object System.Text.UTF8Encoding $false))) { "
      + "if ($p -ne '') { $a = [System.IO.File]::GetAttributes($p); if (($a -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) { [Console]::Out.WriteLine([string]$i) } }; $i++ }; "
      + "[Console]::Out.WriteLine('checked ' + $i)";
    const result = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script],
      { env: { ...process.env, AP_CARRY_REPARSE_LIST: list }, encoding: "utf8", windowsHide: true, maxBuffer: 64 * 1024 * 1024, timeout: 300_000 });
    const lines = (result.stdout ?? "").split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    ensure(result.status === 0 && lines.at(-1) === `checked ${paths.length}`, "CARRY_UNREADABLE",
      `The reparse-point check of the ${paths.length} paths to be carried did not run to its end (exit ${result.status}; ${(result.stderr ?? "").trim().slice(0, 400)}). Nothing was created.`);
    return lines.slice(0, -1).filter(line => /^\d+$/.test(line)).map(line => paths[Number(line)]);
  } finally { await fs.rm(scratch, { recursive: true, force: true }); }
}

const pidAlive = pid => { try { process.kill(pid, 0); return true; } catch (error) { return error.code === "EPERM"; } };

async function readJsonFile(file) {
  const bytes = await fs.readFile(file);
  return { bytes, value: JSON.parse(bytes.toString("utf8").replace(/^\uFEFF/, "")) };
}

/** Whether two directories are the same or one contains the other. */
const overlaps = (a, b) => within(a, b) || within(b, a);

/**
 * The checks and the plan of a carry (see the module comment). Reads only. blindRun and packetsRoot are the new blind run
 * and its packets root (prepare-run.mjs passes both): like the target, neither may be, contain or lie in the earlier instance
 * or its blind run (CARRY_SAME_INSTANCE), since everything prepare makes there would be written into evidence. inject (tests):
 * isListening(port) -> false or a text, reparsePoints(paths) -> the paths with the attribute, readFile(file) -> bytes (step 4),
 * afterAtRest(taskRoot) runs between the at-rest check (step 3) and the listing of what is carried (step 4).
 */
export async function planCarry({ earlier, taskId, target, blindRun = null, packetsRoot = null, acceptClosedUnaudited = null }, inject = {}) {
  const isListening = inject.isListening ?? portListening;
  const reparsePoints = inject.reparsePoints ?? windowsReparsePoints;
  const readFile = inject.readFile ?? (file => fs.readFile(file));
  const refuse = (code, message, details) => { throw new BlindError(code, `${message} Nothing was created.`, details); };
  const started = Date.now();
  earlier = path.resolve(earlier);
  target = path.resolve(target);
  ensure(TASK_ID.test(taskId ?? ""), "CARRY_OPTIONS", `The task to carry must be a lightweight task id lw-<uuid>, not ${JSON.stringify(taskId)}. Nothing was created.`);

  // 1. The earlier instance: prepared by this script (not a dry run); the target, the new blind run and its packets root are
  // neither the earlier instance nor its blind run, nor contain or lie in them (the earlier instance and its blind run are never written).
  if (samePath(earlier, target) || within(earlier, target) || within(target, earlier))
    refuse("CARRY_SAME_INSTANCE", `The earlier instance ${earlier} and the target ${target} are the same directory or contain each other; a task is carried into a new instance.`);
  const places = [["new blind run", blindRun], ["new packets root", packetsRoot]].filter(([, place]) => place).map(([name, place]) => [name, path.resolve(place)]);
  for (const [name, place] of places) if (overlaps(earlier, place))
    refuse("CARRY_SAME_INSTANCE", `The ${name} ${place} and the earlier instance ${earlier} are the same directory or contain each other; the earlier instance is evidence and is never written.`);
  const recordFile = path.join(earlier, RECORDS, "blind-prepare-record.json");
  let record, recordBytes;
  try { ({ value: record, bytes: recordBytes } = await readJsonFile(recordFile)); }
  catch (error) { refuse("CARRY_EARLIER_NOT_PREPARED", `${recordFile} cannot be read (${error.code ?? error.message}): ${earlier} was not prepared by prepare-run.mjs.`); }
  const ports = record?.ports ?? {};
  if (record?.schemaVersion !== PREPARE_SCHEMA || record.dryRun === true || typeof record.target !== "string" || !samePath(record.target, earlier) || typeof record.blindRun !== "string"
    || !["frontend", "backend", "relay"].every(name => Number.isSafeInteger(ports[name]) && ports[name] > 0))
    refuse("CARRY_EARLIER_NOT_PREPARED", `${recordFile} does not describe an instance prepared at ${earlier} by prepare-run.mjs (${PREPARE_SCHEMA}, not a dry run, with its blind run and its ports).`);
  const earlierBlindRun = path.resolve(record.blindRun);
  for (const [name, place] of [["target", target], ...places]) if (overlaps(earlierBlindRun, place))
    refuse("CARRY_SAME_INSTANCE", `The ${name} ${place} and the earlier blind run ${earlierBlindRun} are the same directory or contain each other; the earlier blind run is evidence and is never written.`);
  const deployFile = path.join(earlier, RECORDS, "deploy-record.json");
  let deploy, deployBytes;
  try { ({ value: deploy, bytes: deployBytes } = await readJsonFile(deployFile)); }
  catch (error) { refuse("CARRY_EARLIER_NOT_PREPARED", `${deployFile} cannot be read (${error.code ?? error.message}).`); }
  const releaseFingerprint = deploy?.release?.built?.fingerprint ?? null;
  if (typeof deploy?.commit !== "string" || typeof releaseFingerprint !== "string")
    refuse("CARRY_EARLIER_NOT_PREPARED", `${deployFile} names no commit or release fingerprint.`);

  // 2. Its services are stopped: nothing listens on the ports its record names.
  const running = [];
  for (const name of ["frontend", "backend", "relay"]) {
    const answer = await isListening(ports[name]);
    if (answer) running.push({ service: name, port: ports[name], found: String(answer) });
  }
  if (running.length) refuse("CARRY_EARLIER_RUNNING", `Something listens on port(s) the earlier instance's record names (${running.map(item => `${item.service} ${item.port}: ${item.found}`).join("; ")}); `
    + "stop the earlier instance's services first (its task must not change while it is carried).", { running });

  // 3. The task: present, no engine lock, nothing in flight.
  const lightweight = path.join(earlier, "app-data", "lightweight");
  const tasksRoot = path.join(lightweight, "tasks");
  const taskRoot = path.join(tasksRoot, taskId);
  const taskInfo = await fs.lstat(taskRoot).catch(() => null);
  if (!taskInfo) refuse("CARRY_TASK_NOT_FOUND", `The earlier instance has no task ${taskId} (${taskRoot}).`);
  if (taskInfo.isSymbolicLink()) refuse("CARRY_LINK", `${taskRoot} is a link or a junction; only a real directory is carried.`);
  if (!taskInfo.isDirectory()) refuse("CARRY_TASK_NOT_FOUND", `${taskRoot} is not a directory.`);
  const locks = (await fs.readdir(taskRoot)).filter(name => name.toLowerCase().startsWith(".engine-lock"));
  if (locks.length) {
    const owner = await readOptionalJson(path.join(taskRoot, ".engine-lock")).catch(() => null);
    const pid = Number.isSafeInteger(owner?.pid) ? owner.pid : null;
    refuse("CARRY_TASK_LOCKED", `The task holds engine lock file(s) ${locks.join(", ")}${pid !== null ? ` (owner process ${pid}, ${pidAlive(pid) ? "running" : "not running"})` : ""}: `
      + "an engine may be working on it, or one stopped in the middle of an operation that the earlier instance's engine completes at its next operation. "
      + "Let that engine finish (start the earlier instance without Auto and stop it again) rather than carrying a task in the middle of a write.", { locks, ownerPid: pid });
  }
  // Every file this judgement reads, by its path in the task directory: the sha256 of the bytes judged, or null when it was
  // absent. Step 4 hashes what is carried and requires the same (see there).
  const judged = new Map();
  const readJudged = async relative => {
    let bytes;
    try { bytes = await fs.readFile(path.join(taskRoot, ...relative.split("/"))); }
    catch (error) {
      if (error.code === "ENOENT") { judged.set(relative, null); return { present: false, value: null, error: null }; }
      return { present: true, value: null, error: error.code ?? error.message };
    }
    judged.set(relative, sha256(bytes));
    try { return { present: true, value: JSON.parse(bytes.toString("utf8").replace(/^\uFEFF/, "")), error: null }; }
    catch { return { present: true, value: null, error: "not JSON" }; }
  };
  const stateRead = await readJudged("run/state.json");
  if (!stateRead.present || stateRead.error) refuse("CARRY_UNREADABLE", `The task's run state (run/state.json) cannot be read (${stateRead.present ? stateRead.error : "ENOENT"}).`);
  const state = stateRead.value;
  const busy = [];
  const machine = state?.machine ?? null;
  if (!["waiting_user", "flow_complete"].includes(machine?.kind)) busy.push(`the run is ${JSON.stringify(machine)} (a task is carried only while it waits for the user or its flow is complete)`);
  if (state?.openCall !== null) busy.push(`call ${state?.openCall?.callId ?? "(unnamed)"} is open`);
  const intent = read => (!read.present ? null : read.error ? { status: "unreadable" } : read.value);
  const redoIntent = intent(await readJudged("run/redo-intent.json"));
  if (redoIntent && redoIntent.status !== "completed" && redoIntent.status !== "rolled_back") busy.push(`the redo intent run/redo-intent.json is ${redoIntent.status ?? "without a status"}`);
  const linkIntent = intent(await readJudged("run/link-intent.json"));
  if (linkIntent && linkIntent.status !== "completed") busy.push(`the link intent run/link-intent.json is ${linkIntent.status ?? "without a status"}`);
  const callNames = (await fs.readdir(path.join(taskRoot, "calls")).catch(() => [])).filter(name => CALL_ID.test(name)).sort();
  const metas = new Map();
  for (const callId of callNames) {
    const meta = (await readJudged(`calls/${callId}/meta.json`)).value;
    if (!meta || meta.callId !== callId) { busy.push(`call ${callId} has no readable call record (meta.json)`); continue; }
    metas.set(callId, meta);
    if (IN_FLIGHT_STATUSES.has(meta.status)) busy.push(`call ${callId} has status ${meta.status} (sent, no outcome recorded)`);
    const ops = (await fs.readdir(path.join(taskRoot, "calls", callId, "ops")).catch(() => [])).filter(name => OP_FILE.test(name));
    for (const op of ops) {
      const value = (await readJudged(`calls/${callId}/ops/${op}`)).value;
      if (value?.status !== "result_saved") busy.push(`tool operation ${callId}/ops/${op} is ${value?.status ?? "unreadable"}`);
    }
  }
  // M11a review, chunk 4: a program run whose record has no end was in flight when the earlier backend stopped; its next start
  // reconciles it (a user's run, or a model's run whose operation result is saved) or its engine does at the next operation.
  const executions = (await fs.readdir(path.join(taskRoot, "run", "executions")).catch(() => [])).filter(name => EXEC_ID.test(name)).sort();
  for (const execId of executions) {
    const read = await readJudged(`run/executions/${execId}/record.json`);
    if (!read.present) continue;
    if (read.error || typeof read.value?.status !== "string") busy.push(`program run ${execId} has no readable execution record (run/executions/${execId}/record.json)`);
    else if (!FINAL_EXECUTION_STATUSES.includes(read.value.status))
      busy.push(`program run ${execId} is ${read.value.status} (its execution record has no end: the earlier instance reconciles it, at its next start for a user's run `
        + "or a model's run whose operation result is saved, at the engine's next operation for one whose tool operation is running)");
  }
  if (busy.length) refuse("CARRY_TASK_BUSY", `The task is not at rest: ${busy.join("; ")}.`, { busy });
  if (inject.afterAtRest) await inject.afterAtRest(taskRoot);

  // 4. What is copied: no link or reparse point in it or on the way to it, every file readable whole.
  const cacheRoot = path.join(lightweight, "cache");
  const cacheInfo = await fs.lstat(cacheRoot).catch(() => null);
  if (cacheInfo?.isSymbolicLink()) refuse("CARRY_LINK", `${cacheRoot} is a link or a junction; only a real directory is carried.`);
  if (cacheInfo && !cacheInfo.isDirectory()) refuse("CARRY_UNREADABLE", `${cacheRoot} is not a directory.`);
  const ancestors = [earlier, path.join(earlier, "app-data"), lightweight, tasksRoot, taskRoot, ...(cacheInfo ? [cacheRoot] : [])];
  for (const item of ancestors.slice(0, 4)) if ((await fs.lstat(item)).isSymbolicLink()) refuse("CARRY_LINK", `${item} is a link or a junction; the carried files must be read where they are.`);
  const trees = [{ prefix: `tasks/${taskId}`, root: taskRoot }, ...(cacheInfo ? [{ prefix: "cache", root: cacheRoot }] : [])];
  const files = [], directories = ["tasks", `tasks/${taskId}`, ...(cacheInfo ? ["cache"] : [])], linked = [], other = [];
  for (const tree of trees) {
    const found = await walkTree(tree.root);
    for (const item of found.links) linked.push(`${tree.prefix}/${item}`);
    for (const item of found.others) other.push(`${tree.prefix}/${item}`);
    for (const item of found.directories) directories.push(`${tree.prefix}/${item}`);
    for (const item of found.files) files.push({ ...item, path: `${tree.prefix}/${item.path}` });
  }
  const taskPrefix = `tasks/${taskId}/`;
  const lockedNow = [...files.map(file => file.path), ...directories, ...linked, ...other]
    .filter(item => item.startsWith(taskPrefix) && !item.slice(taskPrefix.length).includes("/") && item.slice(taskPrefix.length).toLowerCase().startsWith(".engine-lock"));
  if (lockedNow.length)
    refuse("CARRY_TASK_LOCKED", `The task took engine lock file(s) ${lockedNow.map(item => item.slice(taskPrefix.length)).join(", ")} while it was checked: an engine is working on it. `
      + "Stop that engine (the earlier instance's services) and carry again once the task is at rest.", { locks: lockedNow });
  if (linked.length || other.length)
    refuse("CARRY_LINK", `What would be carried holds ${linked.length ? `link(s) or junction(s) ${linked.slice(0, 20).join(", ")}` : ""}${linked.length && other.length ? " and " : ""}`
      + `${other.length ? `entries that are neither files nor directories ${other.slice(0, 20).join(", ")}` : ""}; nothing that is not a plain file or directory is carried.`, { links: linked, others: other });
  const absolute = relative => path.join(lightweight, ...relative.split("/"));
  const checkedPaths = [...ancestors, ...directories.filter(item => item !== "tasks").map(absolute), ...files.map(file => absolute(file.path))];
  const reparse = await reparsePoints([...new Set(checkedPaths)]);
  if (reparse.length) refuse("CARRY_LINK", `Reparse point(s) in or on the way to what would be carried: ${reparse.slice(0, 20).join(", ")}; only plain files and directories are carried.`, { reparsePoints: reparse });
  const unreadable = [];
  for (const file of files) {
    try {
      const bytes = await readFile(absolute(file.path));
      if (bytes.length !== file.size) { unreadable.push({ path: file.path, error: `read ${bytes.length} bytes of ${file.size} (the file changed while it was read)` }); continue; }
      file.sha256 = sha256(bytes);
    } catch (error) { unreadable.push({ path: file.path, error: error.code ?? error.message }); }
  }
  if (unreadable.length) refuse("CARRY_UNREADABLE", `File(s) to be carried cannot be read whole: ${unreadable.slice(0, 20).map(item => `${item.path} (${item.error})`).join(", ")}.`, { unreadable });
  // What is carried is what step 3 judged at rest: the bytes hashed here (which the manifest records and copyCarry copies) of
  // every file it read are the bytes it read, a file it found absent is still absent, and no call directory or file it would
  // have read (a call record, a tool operation, an intent) appeared in between.
  const hashed = new Map(files.filter(file => file.path.startsWith(taskPrefix)).map(file => [file.path.slice(taskPrefix.length), file.sha256]));
  const moved = [];
  for (const [relative, digest] of judged) {
    const now = hashed.get(relative) ?? null;
    if (now !== digest) moved.push(`${relative} ${digest === null ? "appeared" : now === null ? "vanished" : "changed"}`);
  }
  for (const relative of hashed.keys()) if (JUDGED_FILE.test(relative) && !judged.has(relative)) moved.push(`${relative} appeared`);
  const callsPrefix = `${taskPrefix}calls/`;
  for (const item of directories) {
    const name = item.startsWith(callsPrefix) ? item.slice(callsPrefix.length) : "";
    if (CALL_ID.test(name) && !callNames.includes(name)) moved.push(`calls/${name} appeared`);
  }
  if (moved.length) refuse("CARRY_SOURCE_CHANGED", `The task changed while it was checked (${moved.slice(0, 20).join(", ")}): the files that would be carried are not the ones found at rest. `
    + "Stop and find out what changed it.", { changed: moved });

  // 5. The earlier blind run: its latest audit-final passed on the chain as it is now, and every call is bound to one request now,
  // by the bytes read in step 4 (what the manifest records): its request.md, and the answer, status and finish reason delivered.
  const digestOf = new Map(files.map(file => [file.path, file.sha256]));
  const callFilesOf = callId => {
    const prefix = `tasks/${taskId}/calls/${callId}/`;
    return Object.fromEntries(files.filter(file => file.path.startsWith(prefix)).map(file => [file.path.slice(prefix.length), file.sha256]));
  };
  const audit = await earlierAudit(earlierBlindRun, tasksRoot, taskId, callNames, relative => digestOf.get(`tasks/${taskId}/${relative}`) ?? null, refuse, { metas, callFilesOf, acceptClosedUnaudited });

  // 6. The calls of the task, with the sha256 of every file of each call directory, and (M11a part B, a chained carry) where the binding
  // comes from: a request of the earlier blind run (origin bound, level 1), the earlier run's own carry manifest (origin carried, its level
  // plus one, the manifests it came through in via), or a closed request of the earlier run whose call was stopped with no answer (origin
  // closed: carried as it is, "closed, not bound").
  const calls = callNames.map(callId => {
    const meta = metas.get(callId);
    const binding = audit.bindings.get(callId);
    return { taskId, callId, stageId: meta.stageId ?? null, status: meta.status ?? null, modelId: meta.model?.id ?? null, preparedAt: meta.preparedAt ?? null,
      request: binding.request, promptSha256: binding.promptSha256, answerSha256: binding.answerSha256, finishReason: binding.finishReason,
      origin: binding.origin, level: binding.level, ...(binding.closed ? { closed: true, binding: "closed, not bound" } : {}), ...(binding.via?.length ? { via: binding.via } : {}),
      files: callFilesOf(callId) };
  });
  // Tasks of the earlier instance that are not carried (a linked run, archived or not, among them), each with what shows it.
  const otherTasks = (await fs.readdir(tasksRoot).catch(() => [])).filter(name => name !== taskId).sort();
  const otherTaskDetails = [];
  for (const name of otherTasks) {
    const metadata = await readOptionalJson(path.join(tasksRoot, name, "service", "metadata.json")).catch(() => null);
    const task = await readOptionalJson(path.join(tasksRoot, name, "task.json")).catch(() => null);
    const calls = (await fs.readdir(path.join(tasksRoot, name, "calls")).catch(() => [])).filter(entry => CALL_ID.test(entry)).length;
    otherTaskDetails.push({ taskId: name, archived: metadata?.archived === true, linkedFrom: task?.linkedFrom ?? null, calls });
  }
  const notCarried = {
    appData: (await fs.readdir(path.join(earlier, "app-data")).catch(() => [])).filter(name => name !== "lightweight").sort(),
    lightweight: (await fs.readdir(lightweight).catch(() => [])).filter(name => name !== "tasks" && name !== "cache").sort(),
    otherTasks, otherTaskDetails,
  };
  return {
    earlier: { instance: earlier, lightweight, commit: deploy.commit, releaseFingerprint, ports: { frontend: ports.frontend, backend: ports.backend, relay: ports.relay },
      prepareRecord: { file: recordFile, sha256: sha256(recordBytes) }, deployRecord: { file: deployFile, sha256: sha256(deployBytes) } },
    earlierBlindRun, auditFinal: audit.record, previousManifest: audit.previousManifest, closedRequests: audit.closedRequests,
    deliveryBaselines: await deliveryBaselinesOf(taskRoot, state, relative => digestOf.get(`tasks/${taskId}/${relative}`) ?? null, refuse),
    readingVersions: await readingVersionsOf(taskRoot, state, relative => digestOf.get(`tasks/${taskId}/${relative}`) ?? null, refuse),
    task: { taskId, machine, stageId: state.position?.stageId ?? null, delivered: state.position?.delivered ?? [], stateSha256: files.find(file => file.path === `tasks/${taskId}/run/state.json`)?.sha256 ?? null },
    files: files.map(({ path: relative, size, sha256: digest, mtimeMs, atimeMs }) => ({ path: relative, size, sha256: digest, mtimeMs, atimeMs })),
    directories: [...new Set(directories)].sort(), calls, notCarried,
    checks: { servicesStopped: { ports: { frontend: ports.frontend, backend: ports.backend, relay: ports.relay }, hosts: ["127.0.0.1", "::1"], injected: Boolean(inject.isListening) },
      locks: "none", state: { machine, openCall: null }, reparsePoints: { checked: new Set(checkedPaths).size, found: 0, method: inject.reparsePoints ? "injected" : process.platform === "win32" ? "powershell GetAttributes" : "lstat" },
      filesRead: files.length,
      delivery: { calls: calls.length, rule: "each call's request.md, answer.txt and meta.json as read here: request.md is the prompt its request's identity names; answer.txt is the answer "
        + "that request published into its chain (state/<request>/answer.txt); status received; the recorded finish reason is the one the request was relayed with (extraction.json)" } },
    plannedAt: nowIso(), planMs: Date.now() - started,
  };
}

/**
 * A JSON file of the task as it is carried: read again and checked against the sha256 planCarry hashed (digest: a path relative to the
 * task directory -> sha256, null for a file not carried: then null is returned); a file that changed since is CARRY_SOURCE_CHANGED.
 * undefined for a carried file that is not JSON.
 */
async function carriedJson(taskRoot, relative, digest, refuse) {
  const expected = digest(relative);
  if (expected === null) return null;
  const bytes = await fs.readFile(path.join(taskRoot, ...relative.split("/"))).catch(() => null);
  if (!bytes || sha256(bytes) !== expected) refuse("CARRY_SOURCE_CHANGED", `${relative} of the task changed after it was hashed for the carry (it is not the file the manifest would record). Stop and find out what changed it.`);
  try { return JSON.parse(bytes.toString("utf8").replace(/^\uFEFF/, "")); } catch { return undefined; }
}

/** The directory of a delivered stage under stages/ or presentations/ (NN-<stageId>), or null. */
const stageDirectory = (names, stageId) => names.find(name => /^\d+-/.test(name) && name.replace(/^\d+-/, "") === stageId) ?? null;

/**
 * M11a part B (M10b F10): the checksum baseline of every authoritative file of the carried deliveries (each delivered stage's body and
 * delivered files, as the engine lists them: edits.ts authoritativeFiles), as the engine would find it: the last record of the file in
 * run/edits.jsonl, else the delivery's fileSha256 (deliveries of definition 0.5.0 on), else none. A file without one (a delivery made
 * before 0.5.0 that no check of the engine has seen yet) gets its carried bytes' sha256 as its baseline in the manifest; the engine
 * records its own baseline at its first check in the new instance, which verify-first-call compares with it (a change between the carry
 * and that check shows there). A file whose carried bytes differ from its expected sha256 was changed outside the application after its
 * delivery or last edit (changedSinceExpected; the engine registers it as an external edit at its next check). Nothing is written into
 * the carried task: the carried bytes are the earlier instance's, as the manifest lists them.
 */
async function deliveryBaselinesOf(taskRoot, state, digest, refuse) {
  const delivered = Array.isArray(state?.position?.delivered) ? state.position.delivered : [];
  const stageNames = await fs.readdir(path.join(taskRoot, "stages")).catch(() => []);
  const chain = new Map();
  if (digest("run/edits.jsonl") !== null) {
    const bytes = await fs.readFile(path.join(taskRoot, "run", "edits.jsonl")).catch(() => null);
    if (!bytes || sha256(bytes) !== digest("run/edits.jsonl")) refuse("CARRY_SOURCE_CHANGED", "run/edits.jsonl of the task changed after it was hashed for the carry. Stop and find out what changed it.");
    for (const line of bytes.toString("utf8").split("\n")) {
      if (!line.trim()) continue;
      let record;
      try { record = JSON.parse(line); } catch { continue; }
      if (typeof record?.path === "string") chain.set(record.path, { kind: record.kind ?? null, sha256: typeof record.sha256 === "string" ? record.sha256 : null, at: record.at ?? null });
    }
  }
  const files = [], problems = [];
  for (const stageId of delivered) {
    const directory = stageDirectory(stageNames, stageId);
    const record = directory ? await carriedJson(taskRoot, `stages/${directory}/delivery.json`, digest, refuse) : null;
    if (!record || typeof record.bodyPath !== "string") { problems.push(`${stageId}: no delivery record that can be read`); continue; }
    for (const file of [record.bodyPath, ...(Array.isArray(record.files) ? record.files : [])]) {
      const recorded = typeof record.fileSha256?.[file] === "string" ? record.fileSha256[file] : null;
      const last = chain.get(file) ?? null;
      const expected = last ? { from: `run/edits.jsonl (${last.kind ?? "record"}${last.at ? ` at ${last.at}` : ""})`, sha256: last.sha256 } : recorded ? { from: "delivery.json fileSha256", sha256: recorded } : null;
      const carriedSha256 = digest(file);
      files.push({ stageId, path: file, deliveredAt: record.deliveredAt ?? null, deliveryRecordsSha256: recorded !== null, expected, carriedSha256,
        baseline: expected === null ? carriedSha256 : null, matchesExpected: expected === null ? null : expected.sha256 === carriedSha256 });
    }
  }
  return { rule: "The baseline the engine checks an authoritative file against: its last record in run/edits.jsonl, else its delivery's fileSha256. A file with neither "
    + "(lacking) gets its carried sha256 as its baseline here; the engine records its own at its first check in the new instance, which prepare-run.mjs verify-first-call compares with this one.",
  files, lacking: files.filter(item => item.expected === null).map(item => item.path), changedSinceExpected: files.filter(item => item.matchesExpected === false).map(item => item.path), problems };
}

/**
 * M11a part B (M10b F8): the reading version (PDF) of each carried delivery as its presentations/<NN-stage>/status.json names it: the
 * current attempt, its renderer and status, and every attempt. writeCarryManifest compares the renderers with the one the new instance
 * deploys (stale: made by another renderer); step 0 regenerates those (blind.mjs control --action regenerate) and verify-first-call checks it.
 */
async function readingVersionsOf(taskRoot, state, digest, refuse) {
  const delivered = Array.isArray(state?.position?.delivered) ? state.position.delivered : [];
  const names = await fs.readdir(path.join(taskRoot, "presentations")).catch(() => []);
  const stages = [];
  for (const stageId of delivered) {
    const directory = stageDirectory(names, stageId);
    const status = directory ? await carriedJson(taskRoot, `presentations/${directory}/status.json`, digest, refuse) : null;
    const attempts = Array.isArray(status?.attempts) ? status.attempts : [];
    const current = attempts.find(item => item?.attemptId === status?.current?.attemptId) ?? null;
    stages.push({ stageId, directory, status: status?.status ?? null, currentAttempt: current?.attemptId ?? null, renderer: current?.renderer ?? null, currentStatus: current?.status ?? null,
      attempts: attempts.map(item => ({ attemptId: item?.attemptId ?? null, number: item?.number ?? null, reason: item?.reason ?? null, renderer: item?.renderer ?? null, status: item?.status ?? null })) });
  }
  return { stages };
}

/**
 * The earlier blind run's evidence for the task (read-only): the chain loads; every audit-final-*.json in the run directory is a
 * readable audit-final report with an auditedAt and no audit-final staging file is left (else which record is the latest cannot
 * be told: an unreadable one may be a later audit-final that did not pass); the latest audit-final record (by auditedAt) is an
 * audit-final of this run, over the chain as it is now, with its engine calls matched under this tasks root, that passed or passed but
 * for closed requests (M11a part B, owner decision H1 (b): passedExceptClosed true; a record made before audit rules v12 has no such
 * field, and it is then derived from the record by the same rule, run.mjs auditFinalConditions and passedExceptClosedOf, with each closed
 * request's evidence computed on the bytes carried); and every call of the task is accounted for now:
 *   - a call of the earlier run's own engine: the audit's code (run.mjs engineCallsOf) binds it to exactly one request of that run whose
 *     identity names the call's request.md bytes. An audited request must be one the record audited, and what that audit-final checked
 *     of the call's own files is computed again on the bytes planCarry read (digestOf: a path relative to the task directory -> the
 *     sha256 the manifest records): the answer.txt is the answer the request published into its chain, the call has status received,
 *     and the finish reason the engine recorded is the one the request was relayed with. A closed request's call must meet the three
 *     conditions of passedExceptClosed on the carried bytes (run.mjs closedRequestConditions: stopped with no saved answer, resolved
 *     by retry_after_check, a later call of its stage answered by a request the record audited clean); it is carried as it is,
 *     "closed, not bound" (origin closed);
 *   - a call the earlier run carried itself (a chained carry, M11a part B; plan M11a item 7): the earlier run's carry manifest, as its
 *     run.json names it (sha256, call count), lists it, and the call's files now are exactly the ones it lists; the record's
 *     engineCalls.carried shows every carried call unchanged (count and unchanged equal, nothing changed, missing or bound, the manifest's
 *     sha256 the one run.json names); its binding is the one that manifest gives (the request, prompt and answer sha256 and finish
 *     reason of the level it came from), one level further (origin carried, via: the manifests and audit-final records it came through,
 *     each hop with boundBy, the blind run and audit-final record of the level whose request bound the call, or that closed it; review
 *     fix batch 9); a call the manifest lists as carried with no via cannot be told where it was bound and is not bound.
 * The rest of what the audit-final checked lies in the earlier blind run and its relay runtime, which are not carried: the chain as it
 * is now is the chain it audited (records, head, run.json). The report itself is not recomputed (its current rules are not the rules it
 * was made by, and it reads author transcripts outside both instances); nor is an audit-final of a level further back (the manifest names
 * it): M11a review fix, batch 8, each record of a level further back that the manifest names (carried.mjs recordedEarlierLevels: the
 * audit-final records and the manifests the calls came through) is compared by sha256 with the file now, and one changed, gone or not
 * named refuses (CARRY_AUDIT_UNUSABLE for an audit-final record, CARRY_CALLS_UNBOUND for a manifest). A later audit-final written in such
 * a blind run since does not matter: the level was carried on the record named. Returns the record facts, the binding of each call, the
 * previous manifest (with the records of the levels further back it compared) and the closed requests' evidence.
 * facts: metas (callId -> the call's meta.json as judged at rest) and callFilesOf(callId) (file -> sha256 of the call directory as carried).
 */
async function earlierAudit(blindRun, tasksRoot, taskId, callNames, digestOf, refuse, { metas, callFilesOf, acceptClosedUnaudited = null }) {
  let run;
  try { run = await loadRun(blindRun); }
  catch (error) { refuse("CARRY_AUDIT_UNUSABLE", `The earlier blind run ${blindRun} cannot be loaded (${error.code ?? "ERROR"}: ${error.message}).`); }
  const codex = run.config.authorChannel === CODEX_CHANNEL;
  const codexAdapter = codex ? await import("./codexAuthor.mjs") : null;
  const expectedAuditSchema = codex ? codexAdapter.CODEX_AUDIT_FINAL_SCHEMA : AUDIT_FINAL_SCHEMA;
  const conditionsOf = codex ? codexAdapter.codexAuditFinalConditions : auditFinalConditions;
  if (!run.config.tasksRoot || !samePath(run.config.tasksRoot, tasksRoot))
    refuse("CARRY_AUDIT_UNUSABLE", `The earlier blind run ${blindRun} audits the tasks under ${run.config.tasksRoot ?? "(none)"}, not ${tasksRoot}.`);
  // A chained carry (M11a part B): the earlier run's own carry manifest, as its run.json names it. Before, such a run was refused here
  // (M10b preparation review fix batch 4).
  let carried = null, earlierLevels = [];
  if (run.config.carriedCalls) {
    carried = await loadCarriedCalls(run.config);
    if (carried.problem) refuse("CARRY_CALLS_UNBOUND", `The earlier blind run ${blindRun} carries calls itself, and its carry manifest cannot be used (${carried.problem}): the calls it carried cannot be told apart.`,
      { chained: { manifest: carried.manifest, problem: carried.problem } });
    const foreign = [...carried.calls.values()].filter(call => call.taskId !== taskId);
    if (foreign.length) refuse("CARRY_CALLS_UNBOUND", `The earlier blind run's carry manifest ${carried.manifest} lists calls of another task (${[...new Set(foreign.map(call => call.taskId))].join(", ")}); a chained carry carries one task.`);
    // M11a review fix, batch 8: the records of the levels further back that the manifest names by path and sha256 (the audit-final
    // records and the manifests they came through) are compared with the files now, not recomputed; one changed, gone or not named refuses.
    earlierLevels = recordedEarlierLevels(carried);
    const problems = await recordedEarlierLevelProblems(earlierLevels);
    if (problems.length) {
      const records = problems.filter(item => item.kind === "audit-final").length;
      refuse(records ? "CARRY_AUDIT_UNUSABLE" : "CARRY_CALLS_UNBOUND", `The earlier blind run's carry manifest ${carried.manifest} names ${records ? "audit-final records" : "carry manifests"} of the levels further back `
        + `that are not the files it recorded: ${problems.map(item => `${item.where}: ${item.problem}`).join("; ")}. A chained carry rests on every level's record as it was when that level was carried `
        + "(compared by sha256, not recomputed); find out what changed them and restore the recorded files before carrying.", { earlierLevels: problems });
    }
  }
  const entries = await fs.readdir(blindRun);
  const names = entries.filter(name => /^audit-final-.+\.json$/.test(name)).sort();
  // An audit-final killed while its record was written leaves only its hidden staging file (common.mjs writeExclusive).
  const unfinished = entries.filter(name => /^\.audit-final-.+\.partial$/.test(name)).sort();
  const records = [], unusable = [];
  for (const name of names) {
    let bytes = null, value = null, problem = null;
    try { bytes = await fs.readFile(path.join(blindRun, name)); } catch (error) { problem = `cannot be read (${error.code ?? error.message})`; }
    if (bytes) { try { value = JSON.parse(bytes.toString("utf8").replace(/^\uFEFF/, "")); } catch { problem = `is not JSON (${bytes.length} bytes)`; } }
    const at = Date.parse(typeof value?.auditedAt === "string" ? value.auditedAt : "");
    if (!problem && value?.schemaVersion !== expectedAuditSchema) problem = `is not a ${expectedAuditSchema} record for this run's author channel`;
    if (!problem && !Number.isFinite(at)) problem = `has no auditedAt that can be read (${JSON.stringify(value.auditedAt ?? null)})`;
    if (problem) unusable.push(`${name} ${problem}`);
    else records.push({ name, bytes, value, at });
  }
  // Which record is the latest can be told only when every record can be read: one that cannot may be the latest (a later
  // audit-final that did not pass), so none is used.
  if (unusable.length || unfinished.length)
    refuse("CARRY_AUDIT_UNUSABLE", `Which audit-final record of the earlier blind run ${blindRun} is the latest cannot be told: ${[...unusable, ...unfinished.map(name => `${name} is the staging file of an audit-final whose record was never written`)].join("; ")}. `
      + "Find out what each of these was (a later audit-final that did not complete, a damaged or foreign copy) and move it out of the run directory before carrying.", { unusable, unfinished });
  if (!records.length) refuse("CARRY_AUDIT_UNUSABLE", `The earlier blind run ${blindRun} has no audit-final record; run audit-final there (with its services up and the relay idle) first.`);
  const latest = records.reduce((best, item) => (item.at > best.at || (item.at === best.at && item.name > best.name) ? item : best));
  const value = latest.value;
  const problems = [];
  if (typeof value.run !== "string" || !samePath(value.run, blindRun)) problems.push(`it audits ${value.run}, not this run`);
  if (value.chainRecords !== run.chain.length || value.chainHeadSha256 !== run.lastSha256 || value.runSha256 !== run.runSha256)
    problems.push(`it audited a chain of ${value.chainRecords} records ending in ${String(value.chainHeadSha256).slice(0, 16)}…, the chain is now ${run.chain.length} records ending in ${run.lastSha256.slice(0, 16)}…`);
  if (value.engineCalls?.matched !== true || typeof value.engineCalls?.tasksRoot !== "string" || !samePath(value.engineCalls.tasksRoot, tasksRoot))
    problems.push("its engine calls were not all bound to requests under this tasks root");
  // A chained carry: the record showed every call the earlier run carried unchanged, from the manifest its run.json names.
  if (carried) {
    const shown = value.engineCalls?.carried ?? null;
    if (!shown || shown.problem || shown.sha256 !== carried.sha256 || shown.count !== carried.calls.size || shown.unchanged !== carried.calls.size
      || (shown.changed ?? []).length || (shown.missing ?? []).length || (shown.boundByRequest ?? []).length)
      problems.push(`it did not show the ${carried.calls.size} call(s) the earlier run carried (its manifest ${carried.manifest}) all unchanged (engineCalls.carried: ${JSON.stringify(shown ? { count: shown.count, unchanged: shown.unchanged,
        changed: (shown.changed ?? []).length, missing: (shown.missing ?? []).length, boundByRequest: (shown.boundByRequest ?? []).length, problem: shown.problem ?? null, sha256: shown.sha256 ?? null } : null)})`);
  }
  if (problems.length) refuse("CARRY_AUDIT_UNUSABLE", `The latest audit-final record of the earlier blind run (${latest.name}) cannot be used: ${problems.join("; ")}. `
    + "A carried task rests on an audit-final of the chain as it is that passed, or passed but for closed requests of the kind passedExceptClosed accepts.", { record: latest.name, problems });

  // The binding now, by the audit's own code: every call of the task bound to exactly one request, and the request's bytes its request.md.
  const engine = await engineCallsOf(run, { withBindings: true });
  const ofTask = entry => entry.taskId === taskId;
  const unbound = [...engine.unmatched.filter(ofTask).map(entry => `${entry.callId} (no request)`), ...engine.sharedBinding.filter(ofTask).map(entry => `${entry.callId} (requests ${entry.requests.join(", ")})`),
    ...engine.otherModel.filter(ofTask).map(entry => `${entry.callId} (model ${entry.modelId ?? "unknown"})`)];
  const bindings = new Map();
  const auditedClean = new Map((value.perRequest ?? []).map(item => [item.label, { identityKey: item.identityKey, clean: Array.isArray(item.findings) && item.findings.length === 0 && item.verdict?.contaminated !== true }]));
  const identityKeys = new Set((value.perRequest ?? []).map(item => item.identityKey));
  const parsed = bytes => { try { return JSON.parse(bytes.toString("utf8").replace(/^\uFEFF/, "")); } catch { return null; } };
  const requestOfCall = new Map(engine.bindings.filter(ofTask).filter(entry => entry.requests.length === 1).map(entry => [entry.callId, entry.requests[0]]));
  const callFile = (callId, name) => `calls/${callId}/${name}`;
  // The meta.json of a call as it is carried (its sha256 the one planCarry hashed), or null.
  const carriedMeta = async callId => {
    const metaBytes = await fs.readFile(path.join(tasksRoot, taskId, ...callFile(callId, "meta.json").split("/"))).catch(() => null);
    return metaBytes && sha256(metaBytes) === digestOf(callFile(callId, "meta.json")) ? parsed(metaBytes) : null;
  };
  // A request audited clean by the record, bound now to the call whose request.md bytes its identity names.
  const cleanRequestOf = callId => {
    const label = requestOfCall.get(callId) ?? null;
    const audited = label ? auditedClean.get(label) : null;
    const promptSha256 = digestOf(callFile(callId, "request.md"));
    return { request: label, requestClean: Boolean(audited?.clean) && audited.identityKey === `${taskId}:${callId}:${promptSha256}` };
  };
  // M11a review fix, batch 10 (findings idx 18, 19): the audit of a closed request's authors is the record's (audit-final audits them
  // from the copies the close chained; the chain is the one the record audited), and it names exactly the copies the chain's close record
  // names. A record without it (audit rules v12 before this batch, or before v12: run-02's v11 record) leaves the authors unaudited, which
  // passedExceptClosed accepts only when the owner accepts that close by name (acceptClosedUnaudited, --accept-closed-unaudited).
  const accepted = new Set(acceptClosedUnaudited?.labels ?? []);
  const recordAuthors = label => {
    const authors = (value.closedRequests ?? []).find(item => item?.label === label)?.authors ?? null;
    const closeRecord = [...run.chain].reverse().find(item => item.kind === "transition" && item.req === label && item.to === CLOSED) ?? null;
    const chainedCopies = (closeRecord?.authorCopies ?? []).map(item => `${item.copy}:${item.sha256}`).sort();
    let notAudited;
    if (authors?.audited === true) {
      const recorded = (Array.isArray(authors.copies) ? authors.copies : []).map(item => `${path.posix.basename(String(item?.copy ?? ""))}:${item?.sha256}`).sort();
      if (JSON.stringify(recorded) === JSON.stringify(chainedCopies))
        return { audited: true, clean: authors.clean === true, forced: authors.forced === true, unclean: authors.unclean ?? [], notForced: authors.notForced ?? [] };
      notAudited = `the record's audit of its authors names the copies ${recorded.join(", ") || "(none)"}, not the ones its close chained (${chainedCopies.join(", ") || "none"})`;
    } else notAudited = typeof authors?.notAudited === "string" ? authors.notAudited
      : `the audit-final record (${value.auditRulesVersion ?? "no rules version"}) has no audit of a closed request's authors (audit-final made them only from M11a review fix batch 10 on)`;
    return { audited: false, notAudited, ...(accepted.has(label) ? { acceptedUnaudited: acceptClosedUnaudited.note } : {}) };
  };
  const closedRequests = [];
  for (const entry of engine.bindings.filter(ofTask)) {
    if (entry.requests.length !== 1) continue;
    const label = entry.requests[0];
    const identity = await readOptionalJson(path.join(blindRun, "state", label, "identity.json")).catch(() => null);
    const promptSha256 = digestOf(callFile(entry.callId, "request.md"));
    if (!identity || identity.engine?.callId !== entry.callId || identity.prompt?.sha256 !== promptSha256) { unbound.push(`${entry.callId} (${label}'s identity does not name its request.md bytes now)`); continue; }
    // M11a part B (owner decision H1 (b)): the call of a closed request is carried as it is when it meets passedExceptClosed's conditions.
    if (run.requests.get(label)?.state === CLOSED) {
      const meta = await carriedMeta(entry.callId);
      const call = meta ? callFacts(taskId, entry.callId, meta, Object.keys(callFilesOf(entry.callId))) : null;
      const laterCalls = callNames.filter(callId => callId !== entry.callId && metas.get(callId)).map(callId => {
        const other = metas.get(callId);
        return { taskId, callId, stageId: other.stageId ?? null, preparedAt: other.preparedAt ?? null, status: other.status ?? null, ...cleanRequestOf(callId) };
      });
      const authors = recordAuthors(label);
      const judged = closedRequestConditions({ call, laterCalls, authors });
      closedRequests.push({ label, reason: (value.closed ?? []).find(item => item.label === label)?.reason ?? null, engineCall: call, authors, ...judged });
      if (!judged.meets) { unbound.push(`${entry.callId} (the call of the closed request ${label}, which passedExceptClosed does not accept: ${judged.problems.join("; ")})`); continue; }
      bindings.set(entry.callId, { request: label, promptSha256, answerSha256: null, finishReason: null, origin: "closed", level: 1, closed: true });
      continue;
    }
    if (!identityKeys.has(`${taskId}:${entry.callId}:${promptSha256}`)) { unbound.push(`${entry.callId} (not among the requests the audit-final record audited)`); continue; }
    // The delivery, as the audit-final checked it, on the bytes that are carried.
    const published = run.chain.find(item => item.kind === "transition" && item.req === label && item.to === "published");
    const chainedAnswer = published?.evidence?.[`state/${label}/answer.txt`] ?? null;
    const chainedExtraction = published?.evidence?.[`state/${label}/extraction.json`] ?? null;
    if (!chainedAnswer || !chainedExtraction) { unbound.push(`${entry.callId} (${label} published no answer into its chain)`); continue; }
    const extractionBytes = await fs.readFile(path.join(blindRun, "state", label, "extraction.json")).catch(() => null);
    const extraction = extractionBytes && sha256(extractionBytes) === chainedExtraction ? parsed(extractionBytes) : null;
    if (extraction?.answer?.sha256 !== chainedAnswer) { unbound.push(`${entry.callId} (${label}'s extraction.json is not the one its chain records)`); continue; }
    const relayed = extraction.relayFinishReason?.finishReason ?? "stop";
    const answerSha256 = digestOf(callFile(entry.callId, "answer.txt"));
    if (answerSha256 !== chainedAnswer) {
      unbound.push(`${entry.callId} (its answer.txt ${answerSha256 ? `has sha256 ${answerSha256.slice(0, 16)}…` : "is missing"}, not the answer ${label} published, ${chainedAnswer.slice(0, 16)}…)`);
      continue;
    }
    const meta = await carriedMeta(entry.callId);
    if (!meta) { unbound.push(`${entry.callId} (its meta.json cannot be read as it was checked)`); continue; }
    if (meta.status !== "received") { unbound.push(`${entry.callId} (status ${JSON.stringify(meta.status ?? null)}, not received: the engine did not record ${label}'s answer as received)`); continue; }
    if (meta.receipt?.finishReason !== relayed) {
      unbound.push(`${entry.callId} (the engine recorded finish reason ${JSON.stringify(meta.receipt?.finishReason ?? null)}; ${label} was relayed as ${relayed})`);
      continue;
    }
    bindings.set(entry.callId, { request: label, promptSha256, answerSha256, finishReason: relayed, origin: "bound", level: 1 });
  }
  // A chained carry: the calls the earlier run carried, each exactly as its manifest lists it, bound as that manifest binds it.
  let previousManifest = null;
  if (carried) {
    previousManifest = { file: carried.manifest, sha256: carried.sha256, calls: carried.calls.size, taskId: carried.taskId, carriedAt: carried.carriedAt ?? null,
      earlierInstance: carried.earlier?.instance ?? null, earlierBlindRun: carried.earlier?.blindRun ?? null, auditFinal: carried.auditFinalRecord ?? null,
      // Review fix, batch 8: the records of the levels further back, each compared with its file (sha256) before this carry.
      earlierLevelsCompared: earlierLevels.map(({ kind, file, sha256: digest }) => ({ kind, file, sha256: digest })) };
    const hop = { manifest: carried.manifest, sha256: carried.sha256, blindRun, auditFinal: { file: path.join(blindRun, latest.name), sha256: sha256(latest.bytes) } };
    // The level the earlier run's manifest took its own bindings from (its earlier blind run and the audit-final record it rests on).
    const manifestLevel = { blindRun: carried.earlier?.blindRun ?? null, auditFinal: carried.auditFinalRecord ? { file: carried.auditFinalRecord.file ?? null, sha256: carried.auditFinalRecord.sha256 ?? null } : null };
    for (const call of carried.calls.values()) {
      if (!callNames.includes(call.callId)) { unbound.push(`${call.callId} (carried by the earlier run, but its call directory is not in the task)`); continue; }
      const difference = compareFiles(call.files, callFilesOf(call.callId));
      if (!difference.same) {
        unbound.push(`${call.callId} (carried by the earlier run, and its files differ from its manifest now: ${[...difference.changed.map(name => `${name} changed`), ...difference.missing.map(name => `${name} missing`),
          ...difference.added.map(name => `${name} added`)].join(", ")})`);
        continue;
      }
      // M11a review fix, batch 9 (finding idx 23): boundBy names the level whose request bound the call (for a closed call, the level
      // that closed it), not the level the manifest came from: for a call the earlier run bound or closed itself (origin bound or closed,
      // or none in a manifest made before M11a part B) that manifest's own level, and for one it had carried in turn the level its via
      // names at its end (the level that bound it; every hop repeats it). Before, every hop was given the manifest's own level, which from
      // level 3 on named a blind run where no request answered the call.
      const earlierVia = Array.isArray(call.via) ? call.via : [];
      if (call.origin === "carried" && !earlierVia.length) {
        unbound.push(`${call.callId} (carried by the earlier run at level ${call.level ?? "?"}, but its manifest names no way it came (via), so the level that bound it cannot be told)`);
        continue;
      }
      const boundBy = call.origin === "carried" ? earlierVia.at(-1)?.boundBy ?? null : manifestLevel;
      bindings.set(call.callId, { request: call.request ?? null, promptSha256: call.promptSha256 ?? null, answerSha256: call.answerSha256 ?? null, finishReason: call.finishReason ?? null,
        origin: "carried", level: (Number.isSafeInteger(call.level) ? call.level : 1) + 1, closed: call.closed === true, via: [{ ...hop, boundBy }, ...earlierVia] });
    }
  }
  for (const callId of callNames) if (!bindings.has(callId) && !unbound.some(item => item.startsWith(callId))) unbound.push(`${callId} (not bound)`);
  if (unbound.length) refuse("CARRY_CALLS_UNBOUND", `Not every engine call of task ${taskId} is accounted for by the earlier blind run: ${unbound.join("; ")}.`, { unbound });

  // Acceptance (owner decision H1 (b)): passed, or passedExceptClosed (the record's, or for a record without the field the same rule
  // applied to the record's conditions and the closed requests' evidence on the carried bytes). The closed requests of the chain are the
  // record's (the record audited this chain).
  const chainClosed = [...run.requests.values()].filter(request => request.state === CLOSED).map(request => request.label).sort();
  const recordClosed = (value.closed ?? []).map(item => item.label).sort();
  if (JSON.stringify(chainClosed) !== JSON.stringify(recordClosed))
    refuse("CARRY_AUDIT_UNUSABLE", `The latest audit-final record (${latest.name}) lists the closed request(s) ${recordClosed.join(", ") || "none"}, the chain has ${chainClosed.join(", ") || "none"}.`);
  const closedLabels = new Set(closedRequests.map(item => item.label));
  for (const label of chainClosed) if (!closedLabels.has(label))
    closedRequests.push({ label, reason: (value.closed ?? []).find(item => item.label === label)?.reason ?? null, engineCall: null, meets: false,
      problems: ["the closed request is bound to no engine call of this task"] });
  // Review fix, batch 10: an acceptance is given only for a close whose authors are unaudited (one that names anything else is refused).
  const acceptable = new Set(closedRequests.filter(item => item.acceptedUnaudited).map(item => item.label));
  const misnamed = [...accepted].filter(label => !acceptable.has(label));
  if (misnamed.length) refuse("CARRY_OPTIONS", `--accept-closed-unaudited names ${misnamed.join(", ")}, which ${misnamed.length > 1 ? "are not closed requests" : "is not a closed request"} of the earlier blind run `
    + `whose authors its audit-final did not audit (the closed ones: ${closedRequests.map(item => `${item.label}: ${item.authors?.audited === true ? "authors audited" : item.authors ? "authors not audited" : "no engine call of this task"}`).join("; ") || "none"}). `
    + "An acceptance names exactly such a close.", { misnamed });
  const closedUnauditedAccepted = closedRequests.filter(item => item.acceptedUnaudited).map(item => ({ label: item.label, note: item.acceptedUnaudited, notAudited: item.authors?.notAudited ?? null }));
  const hasField = typeof value.passedExceptClosed === "boolean";
  const conditions = conditionsOf(value);
  // The new Codex adapter has no closed-author exception. Old records continue
  // using their historical closed-request rule; neither channel can impersonate the other.
  const derived = !codex && passedExceptClosedOf(conditions, closedRequests);
  // passedExceptClosed stands in for passed only for a record that did not pass because of closed requests: with none closed, a record
  // that did not pass did not pass.
  const acceptedBy = value.passed === true && (!codex || Object.values(conditions).every(Boolean)) ? "passed" : codex || !recordClosed.length ? null
    : hasField ? (value.passedExceptClosed === true && derived ? "passedExceptClosed" : null)
      : derived ? "passedExceptClosed derived from the record (it predates the field, audit rules v12)" : null;
  if (!acceptedBy) {
    const failing = [...Object.entries(conditions).filter(([name, holds]) => !holds && name !== "noClosed").map(([name]) => `the condition ${name} does not hold`),
      ...closedRequests.filter(item => !item.meets).map(item => `closed ${item.label}: ${item.problems.join("; ")}`)];
    const why = !recordClosed.length ? "no request of it is closed, so passedExceptClosed does not stand in for passed"
      : hasField && value.passedExceptClosed !== true ? `its passedExceptClosed is ${JSON.stringify(value.passedExceptClosed)}`
        : `passedExceptClosed does not hold${hasField ? " for the calls as they are carried" : " (derived from the record, which predates the field)"}`;
    refuse("CARRY_AUDIT_UNUSABLE", `The latest audit-final record of the earlier blind run (${latest.name}) cannot be used: it did not pass, and ${why}${failing.length ? ` (${failing.join("; ")})` : ""}. `
      + "A carried task rests on an audit-final of the chain as it is that passed, or passed but for closed requests of the kind passedExceptClosed accepts.", { record: latest.name, closedRequests });
  }
  return { bindings, previousManifest, closedRequests,
    record: { file: path.join(blindRun, latest.name), sha256: sha256(latest.bytes), auditRulesVersion: value.auditRulesVersion ?? null, auditedAt: value.auditedAt ?? null,
      passed: value.passed === true, passedExceptClosed: hasField ? value.passedExceptClosed : derived, passedExceptClosedSource: hasField ? "the record" : "derived from the record",
      acceptedBy, closedUnauditedAccepted, closed: recordClosed, chainRecords: value.chainRecords, chainHeadSha256: value.chainHeadSha256, runSha256: value.runSha256, requestsAudited: (value.perRequest ?? []).length,
      // M287 part A (owner decision H4): the record's reaudits and harness as it gives them (a record made before them: none and null); its
      // conditions read harnessUnchanged only from a record that has the harness (auditFinalConditions), and its chain's length counts the
      // reaudit records.
      reaudits: Array.isArray(value.reaudits) ? value.reaudits : [], harness: value.harness ?? null,
      otherRecords: records.filter(item => item !== latest).map(item => ({ name: item.name, passed: item.value.passed ?? null, passedExceptClosed: item.value.passedExceptClosed ?? null, auditedAt: item.value.auditedAt })) } };
}

/** fs.rename, tried again on the errors Windows gives while another process holds a file in the tree (RENAME_RETRY_MS, 3.15 s in all). */
async function renameRetrying(from, to, rename = (a, b) => fs.rename(a, b)) {
  for (let attempt = 0; ; attempt += 1) {
    try { await rename(from, to); return attempt + 1; }
    catch (error) {
      if (!["EPERM", "EACCES", "EBUSY"].includes(error.code) || attempt >= RENAME_RETRY_MS.length) { error.attempts = attempt + 1; throw error; }
      await new Promise(resolve => setTimeout(resolve, RENAME_RETRY_MS[attempt]));
    }
  }
}

/** Removes a staging directory this module made (patiently: a scanner may still hold a file in it); whether it is gone. */
export async function discardStaging(staging) {
  await fs.rm(staging, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(() => undefined);
  return !await exists(staging).catch(() => true);
}

/**
 * Stages the planned files in the directory `staging`, which must not exist (its parent must): the earlier instance's ports and
 * lock are checked again, every file is read again and must have the size and sha256 of the plan, is written into the staging
 * directory, read back and given the source's times. Any failure removes the staging directory (only it: it was made here) and
 * nothing else exists. prepare-run.mjs stages beside the target BEFORE the export (M10b preparation review, fix batch 5), so a
 * source that changed, a file that cannot be read or a full disk refuses the carry with nothing created; copyCarry stages inside
 * app-data/. inject (tests): isListening and readFile as for planCarry. Returns what placeCarry needs.
 */
export async function stageCarry(plan, staging, inject = {}) {
  const isListening = inject.isListening ?? portListening;
  const readFile = inject.readFile ?? (file => fs.readFile(file));
  const started = Date.now();
  staging = path.resolve(staging);
  ensure((await fs.lstat(path.dirname(staging)).catch(() => null))?.isDirectory() === true, "CARRY_COPY_FAILED", `${path.dirname(staging)} is not a directory; the carried files are staged in a new directory there.`);
  ensure(!await exists(staging), "CARRY_COPY_FAILED", `${staging} exists; the carried files are staged in a new directory only.`);
  for (const [service, port] of Object.entries(plan.earlier.ports)) {
    const answer = await isListening(port);
    ensure(!answer, "CARRY_EARLIER_RUNNING", `The earlier instance's ${service} port ${port} answers now (${answer}); its services were started after the check. Nothing was copied.`);
  }
  const taskRoot = path.join(plan.earlier.lightweight, "tasks", plan.task.taskId);
  const locks = (await fs.readdir(taskRoot)).filter(name => name.toLowerCase().startsWith(".engine-lock"));
  ensure(locks.length === 0, "CARRY_TASK_LOCKED", `The task took an engine lock after the check (${locks.join(", ")}). Nothing was copied.`);
  await fs.mkdir(staging);
  let bytesCopied = 0;
  try {
    for (const directory of plan.directories) await fs.mkdir(path.join(staging, ...directory.split("/")), { recursive: true });
    for (const file of plan.files) {
      let bytes;
      try { bytes = await readFile(path.join(plan.earlier.lightweight, ...file.path.split("/"))); }
      catch (error) {
        throw new BlindError("CARRY_SOURCE_CHANGED", `${file.path} cannot be read in the earlier instance after its check (${error.code ?? error.message}); nothing was copied. Stop and find out what changed it.`);
      }
      ensure(bytes.length === file.size && sha256(bytes) === file.sha256, "CARRY_SOURCE_CHANGED",
        `${file.path} changed in the earlier instance after its check (now ${bytes.length} bytes, sha256 ${sha256(bytes).slice(0, 16)}…); nothing was copied. Stop and find out what changed it.`);
      const out = path.join(staging, ...file.path.split("/"));
      await fs.writeFile(out, bytes, { flag: "wx" });
      const back = await fs.readFile(out);
      ensure(back.length === file.size && sha256(back) === file.sha256, "CARRY_COPY_FAILED", `The copy of ${file.path} does not read back as written; nothing was copied.`);
      await fs.utimes(out, file.atimeMs / 1000, file.mtimeMs / 1000);
      bytesCopied += bytes.length;
    }
  } catch (error) {
    await discardStaging(staging);
    throw error;
  }
  return { staging, files: plan.files.length, bytes: bytesCopied, directories: plan.directories.length, stageMs: Date.now() - started };
}

/**
 * Moves a staged carry (stageCarry) to <target>/app-data/lightweight/ (which must not exist; app-data/ must) by one rename, tried
 * again for 3.15 s on EPERM, EACCES and EBUSY; then checks the tree at its destination against the plan (the same files, sizes and
 * sha256, nothing more). Every failure is named: before the rename succeeded the staging directory is removed (only it) and the
 * error says whether that worked (CARRY_COPY_FAILED, details.cause the rename's error code; before, the rename's own EPERM came out
 * bare); a tree that does not match stays at its destination for inspection. inject (tests): rename(from, to) in place of
 * fs.rename, afterRename(destination) between the rename and the check of the tree.
 */
export async function placeCarry(staged, plan, target, inject = {}) {
  const started = Date.now();
  const appData = path.join(path.resolve(target), "app-data");
  const destination = path.join(appData, "lightweight");
  const refuseBefore = async (reason, cause = null, extra = {}) => {
    const removed = await discardStaging(staged.staging);
    throw new BlindError("CARRY_COPY_FAILED", `${reason} The staged copy ${staged.staging} ${removed ? "was removed" : "could not be removed: remove it by hand (it holds only copies of the carried files)"}; `
      + `nothing is at ${destination}.`, { cause, staging: staged.staging, stagingRemoved: removed, destination, ...extra });
  };
  if ((await fs.lstat(appData).catch(() => null))?.isDirectory() !== true) await refuseBefore(`${appData} is not a directory; the carry moves into a new instance's empty app-data/.`);
  if (await exists(destination)) await refuseBefore(`${destination} exists; the carry moves into a new instance only.`);
  try { await renameRetrying(staged.staging, destination, inject.rename); }
  catch (error) {
    const text = typeof error.code === "string" && String(error.message).startsWith(`${error.code}:`) ? error.message : `${error.code ?? error.name}: ${error.message}`;
    await refuseBefore(`Moving the staged copy to ${destination} failed after ${error.attempts ?? 1} attempt(s) over 3.15 s (${text}); `
      + "on Windows another process (a scanner, an indexer, an open window) may hold a file in it.", error.code ?? null, { attempts: error.attempts ?? null });
  }
  if (inject.afterRename) await inject.afterRename(destination);
  // The tree as it now lies at its destination: exactly the planned files, each with its size and sha256.
  const tree = await walkTree(destination);
  const planned = new Map(plan.files.map(file => [file.path, file]));
  const problems = [];
  for (const item of [...tree.links, ...tree.others]) problems.push(`${item} is not a plain file or directory`);
  for (const file of tree.files) {
    const expected = planned.get(file.path);
    if (!expected) { problems.push(`${file.path} is not in the plan`); continue; }
    const bytes = await fs.readFile(path.join(destination, ...file.path.split("/")));
    if (bytes.length !== expected.size || sha256(bytes) !== expected.sha256) problems.push(`${file.path} differs`);
    planned.delete(file.path);
  }
  for (const name of planned.keys()) problems.push(`${name} is missing`);
  ensure(problems.length === 0, "CARRY_COPY_FAILED", `The carried tree at ${destination} does not match the plan: ${problems.slice(0, 20).join("; ")}. It is left for inspection; do not start the instance.`, { problems });
  return { destination, files: plan.files.length, bytes: staged.bytes, directories: plan.directories.length, verified: true, copyMs: staged.stageMs + (Date.now() - started) };
}

/**
 * Copies the planned files into <target>/app-data/lightweight/ (which must not exist; app-data/ must): stageCarry into a staging
 * directory beside the destination (app-data/.lightweight.carry-staging-<uuid>), then placeCarry (one rename, the tree checked).
 * inject (tests): isListening, readFile, rename and afterRename as for those two.
 */
export async function copyCarry(plan, target, inject = {}) {
  const appData = path.join(path.resolve(target), "app-data");
  const destination = path.join(appData, "lightweight");
  ensure((await fs.lstat(appData).catch(() => null))?.isDirectory() === true, "CARRY_COPY_FAILED", `${appData} is not a directory; the carry copies into a new instance's empty app-data/.`);
  ensure(!await exists(destination), "CARRY_COPY_FAILED", `${destination} exists; the carry copies into a new instance only.`);
  const staged = await stageCarry(plan, path.join(appData, `.lightweight.carry-staging-${randomUUID()}`), inject);
  return placeCarry(staged, plan, target, inject);
}

/**
 * The reading-version renderer the instance at target deploys (M10b F8): READING_VERSION_RENDERER of its build
 * (server/dist/lightweight/render/readingVersion.js, else its source readingVersion.ts), or null when neither can be read.
 */
export async function deployedReadingRenderer(target) {
  for (const relative of ["server/dist/lightweight/render/readingVersion.js", "server/src/lightweight/render/readingVersion.ts"]) {
    const text = await fs.readFile(path.join(path.resolve(target), ...relative.split("/")), "utf8").catch(() => null);
    const match = text ? /READING_VERSION_RENDERER\s*=\s*"([^"]+)"/.exec(text) : null;
    if (match) return match[1];
  }
  return null;
}

/**
 * Writes <target>/.lightweight-instance/carry-manifest.json (exclusive) and returns its path, sha256 and call count: what the
 * new blind run's run.json (carriedCalls) and the instance's prepare record name. options.deployedRenderer: the renderer the new
 * instance deploys (default: read from its build, deployedReadingRenderer; null when unknown); tests give it.
 */
export async function writeCarryManifest(plan, copied, target, { deployedRenderer = undefined } = {}) {
  const file = path.join(path.resolve(target), RECORDS, CARRY_MANIFEST_NAME);
  const size = prefix => plan.files.filter(item => item.path.startsWith(prefix));
  const task = size(`tasks/${plan.task.taskId}/`), cache = size("cache/");
  // M11a part B (M10b F8): the reading versions made by another renderer than the new instance deploys, which step 0 regenerates.
  const renderer = deployedRenderer === undefined ? await deployedReadingRenderer(target) : deployedRenderer;
  const readingStages = plan.readingVersions?.stages ?? [];
  const manifest = {
    schemaVersion: CARRY_MANIFEST_SCHEMA, carriedAt: nowIso(),
    earlier: { instance: plan.earlier.instance, commit: plan.earlier.commit, releaseFingerprint: plan.earlier.releaseFingerprint, ports: plan.earlier.ports,
      prepareRecord: plan.earlier.prepareRecord, deployRecord: plan.earlier.deployRecord },
    earlierBlindRun: plan.earlierBlindRun,
    auditFinal: plan.auditFinal,
    // M11a part B: a chained carry names the earlier run's own carry manifest; the closed requests whose calls are carried "closed, not
    // bound", with the evidence passedExceptClosed rests on.
    previousManifest: plan.previousManifest ?? null,
    closedRequests: (plan.closedRequests ?? []).map(item => ({ label: item.label, reason: item.reason, callId: item.engineCall?.callId ?? null, stageId: item.engineCall?.stageId ?? null,
      files: item.engineCall?.files ?? null, conditions: item.conditions ?? null, retry: item.retry ?? null, meets: item.meets === true,
      // Review fix, batch 10: the audit of its authors as the record gives it, or why there is none and the owner's acceptance of that.
      authors: item.authors ? { audited: item.authors.audited === true, ...(item.authors.audited === true ? { clean: item.authors.clean, forced: item.authors.forced }
        : { notAudited: item.authors.notAudited ?? null }) } : null, ...(item.acceptedUnaudited ? { acceptedUnaudited: item.acceptedUnaudited } : {}) })),
    origins: { bound: plan.calls.filter(call => call.origin === "bound").length, carried: plan.calls.filter(call => call.origin === "carried").length,
      closed: plan.calls.filter(call => call.origin === "closed").length, levels: [...new Set(plan.calls.map(call => call.level))].sort() },
    readingVersions: { deployedRenderer: renderer, stages: readingStages,
      stale: renderer ? readingStages.filter(stage => stage.renderer !== renderer || stage.currentStatus !== "available").map(stage => ({ stageId: stage.stageId, renderer: stage.renderer, status: stage.currentStatus })) : null,
      step0: renderer ? "Regenerate every stale reading version after the start (blind.mjs control --action regenerate --stage <id>, recorded as operator input); verify-first-call checks that each one's current attempt is then by the deployed renderer."
        : "The deployed renderer is not known here: step 0 regenerates every reading version whose renderer is not the instance's (the task view names it)." },
    deliveryBaselines: plan.deliveryBaselines ?? null,
    task: { ...plan.task, calls: plan.calls.length },
    target: { instance: path.resolve(target), appData: "app-data/lightweight", destination: copied.destination },
    carried: CARRIED_TREES.map(item => item.replace("<lw-id>", plan.task.taskId)),
    notCarried: plan.notCarried,
    totals: { files: plan.files.length, bytes: plan.files.reduce((sum, item) => sum + item.size, 0), directories: plan.directories.length,
      task: { files: task.length, bytes: task.reduce((sum, item) => sum + item.size, 0) }, cache: { files: cache.length, bytes: cache.reduce((sum, item) => sum + item.size, 0) } },
    checks: plan.checks,
    copy: { verified: copied.verified, copyMs: copied.copyMs, planMs: plan.planMs },
    callDirectories: "The engine writes into a call directory only while that call is the task's open call; the carried task has none, so every carried call directory "
      + "stays byte for byte as listed here. The audit (audit rules v10) fails on any change, loss or addition in them. Each call names where its binding comes from (origin: bound by a "
      + "request of the earlier blind run, carried by it from a level further back, or closed: the stopped call of a closed request, carried as it is and bound by no request).",
    directories: plan.directories,
    files: plan.files.map(({ path: relative, size: bytes, sha256: digest }) => ({ path: relative, size: bytes, sha256: digest })),
    calls: plan.calls,
  };
  const bytes = await writeJsonExclusive(file, manifest);
  return { file, sha256: sha256(bytes), calls: plan.calls.length, files: manifest.totals.files, bytes: manifest.totals.bytes, origins: manifest.origins,
    deployedRenderer: renderer, staleReadings: manifest.readingVersions.stale, lackingBaselines: manifest.deliveryBaselines?.lacking ?? [] };
}
