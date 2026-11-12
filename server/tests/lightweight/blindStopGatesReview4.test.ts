// M11b attempt 3 preparation, review fixes chunk 4 (implementation-log "M11b 第 3 次尝试准备 复核修复", 第 4 批): three findings on the
// deployment of run-05 and run-06 (blind-procedure.md sections 4 and 16):
//   - finding idx 9: section 4 step 7 told a new session after a rotation to claim the queued request first and audit afterwards, against
//     step 4 and section 16 step 12 (audit first in a run with stopGates). Fixed by chunk 1 (finding idx 0: AUDIT_PENDING, step 7 rewritten);
//     pinned here so that the order of step 7 cannot drift back apart from the harness;
//   - finding idx 10: the task's execution configuration (service/execution-config.json) is carried with the task, so run-06 carried from
//     run-05 names run-05's interpreter; nothing but the procedure's step 8 kept run-06's programs out of run-05's environment. In a run with
//     stopGates verify-first-call now requires the configuration to name an interpreter inside the instance (on disk, links and junctions
//     resolved), and the dispatch gate and audit-final require that check in the record;
//   - finding idx 11: section 16 step 8 read the configuration back with `curl -s`, which Windows PowerShell 5.1 runs as Invoke-WebRequest
//     (-s is -SessionVariable, the URL its value, -Uri missing): the line is now `curl.exe -s`, and it is run here in Windows PowerShell.
// Only tightening: no audit judgement changes (audit rules stay v13). Offline; the engine's records are fixture files; HTTP only on 127.0.0.1
// (a port from port 0); no model is called.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { promises as fs } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { pathToFileURL } from "node:url";
import { BLIND_DIR, BLIND_MODEL, blindUrl, loadBlind, offlineRun, type OfflineRun } from "./helpers/blindHarness.js";
import { tempDirectory } from "./helpers/taskFixture.js";

/* eslint-disable @typescript-eslint/no-explicit-any -- the harness is plain ESM; its results are JSON of many shapes */
type Json = any;
/* eslint-enable @typescript-eslint/no-explicit-any */
const { run: harness } = await loadBlind();
const gates = await import(blindUrl("run.mjs")) as unknown as { STOP_GATES: { contamination: boolean; acceptanceLost: boolean }; STOP_GATE_DEPLOYMENT_CHECKS: Record<string, readonly string[]> };
interface PrepareModule { verifyFirstCall(options: { target: string; task: string }): Promise<Json> }
const prepare = await import(blindUrl("prepare-run.mjs")) as PrepareModule;
/** The procedure of the harness under test (its repository's docs/lightweight/blind-procedure.md, as common.mjs REPOSITORY names it). */
const PROCEDURE = path.join(BLIND_DIR, "..", "..", "..", "docs", "lightweight", "blind-procedure.md");
const RECORDS = ".lightweight-instance";
const MINUTES = (value: number) => value * 60_000;

async function outcome(command: () => Promise<Json>): Promise<Json> {
  try { return { value: await command() }; } catch (error) { const { code, message, details } = error as Json; return { code, message, details }; }
}

/** Every file below root, by path, size and bytes (what "nothing written" is checked against). */
async function listing(root: string): Promise<string[]> {
  const out: string[] = [];
  const walk = async (directory: string, prefix: string) => {
    for (const entry of (await fs.readdir(directory, { withFileTypes: true }).catch(() => [])).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) await walk(full, `${prefix}${entry.name}/`);
      else if (entry.isFile()) out.push(`${prefix}${entry.name} ${(await fs.readFile(full)).toString("base64")}`);
      else out.push(`${prefix}${entry.name} (link)`);
    }
  };
  await walk(root, "");
  return out;
}

/** A copy of the harness under test with each text of file replaced exactly once (a mutant, imported as the harness is). */
async function harnessCopy(t: TestContext, name: string, file: string, edits: [string, string][]) {
  const copy = path.join(await tempDirectory(t), "r", "x", name);
  await fs.mkdir(copy, { recursive: true });
  for (const entry of await fs.readdir(BLIND_DIR)) if (/\.(mjs|txt)$/.test(entry)) await fs.copyFile(path.join(BLIND_DIR, entry), path.join(copy, entry));
  let source = await fs.readFile(path.join(copy, file), "utf8");
  for (const [from, to] of edits) {
    assert.equal(source.split(from).length, 2, `${file} has ${from} once`);
    source = source.replace(from, to);
  }
  await fs.writeFile(path.join(copy, file), source);
  return copy;
}

// ---- finding idx 10: the execution configuration carried with the task ---------------------------------------------------------------

/**
 * An instance as run-06 is at step 11 (synthetic paths): its prepare record (with the prepare record's run config, stopGates unless plain), a
 * carried task whose first call of this instance was sent with the 90 min deadline, and beside it the instance the task was carried from
 * (run-05) with an interpreter of its own environment (a placeholder file: nothing is run).
 */
async function instanceAtFirstCall(t: TestContext, { plain = false, blindRun = null }: { plain?: boolean; blindRun?: string | null } = {}) {
  // By its path on disk (a temporary directory named in short form would read as outside its own real path).
  const root = await fs.realpath(await tempDirectory(t));
  const target = path.join(root, "run-06");
  const run = blindRun ?? path.join(root, "run-06-blind");
  await fs.mkdir(run, { recursive: true });
  const taskId = `lw-${randomUUID()}`;
  const task = path.join(target, "app-data", "lightweight", "tasks", taskId);
  const callId = `call-${randomUUID()}`;
  await fs.mkdir(path.join(task, "calls", callId), { recursive: true });
  await fs.writeFile(path.join(task, "calls", callId, "meta.json"), JSON.stringify({ callId, preparedAt: "2026-10-01T10:00:00.000Z", stageId: "derivation_plan", status: "sent", channel: "api",
    model: { id: BLIND_MODEL } }));
  await fs.mkdir(path.join(task, "service", "timers"), { recursive: true });
  await fs.writeFile(path.join(task, "service", "timers", `${callId}.json`), JSON.stringify({ callId, timeoutMs: MINUTES(90) }));
  await fs.mkdir(path.join(target, RECORDS), { recursive: true });
  await fs.writeFile(path.join(target, RECORDS, "blind-prepare-record.json"), JSON.stringify({ schemaVersion: "lightweight-blind-prepare-v1", dryRun: false, target, blindRun: run,
    run: { dir: run, config: plain ? { programToolSelftest: true } : { programToolSelftest: true, stopGates: gates.STOP_GATES } } }));
  const source = path.join(root, "run-05");
  const sourcePython = path.join(source, ".venv", "Scripts", "python.exe");
  await fs.mkdir(path.dirname(sourcePython), { recursive: true });
  await fs.writeFile(sourcePython, "placeholder interpreter of run-05 (fixture)\n");
  const ownPython = path.join(target, ".venv", "Scripts", "python.exe");
  const configFile = path.join(task, "service", "execution-config.json");
  /** Writes the task's execution configuration as the engine saves it (service/tasks.ts saveExecutionConfig); undefined removes it. */
  const configure = async (pythonExecutable: string | null | undefined, extra: Record<string, unknown> = {}) => {
    if (pythonExecutable === undefined) { await fs.rm(configFile, { force: true }); return; }
    await fs.writeFile(configFile, JSON.stringify({ schemaVersion: 1, pythonExecutable, workingDirectory: "working", timeoutMs: MINUTES(60), outputBytes: 1_048_576,
      savedAt: "2026-10-01T09:00:00.000Z", ...extra }));
  };
  /** <instance>.venv as a junction to run-05's environment (a symbolic link elsewhere), removed after the test without following it. */
  const link = path.join(target, ".venv");
  const unlink = async () => { await fs.rmdir(link).catch(() => fs.unlink(link)).catch(() => undefined); };
  const linkTo = async () => { await fs.symlink(path.join(source, ".venv"), link, "junction"); t.after(unlink); };
  return { root, target, blindRun: run, taskId, task, source, sourcePython, ownPython, configure, link: linkTo, unlink };
}

test("review chunk 4, finding idx 10: in a run with stopGates verify-first-call requires the task's execution configuration to name an interpreter inside the instance, on disk — the interpreter of the instance the task was carried from (run-05), one reached through a junction out of the instance, none saved, none chosen, a relative, missing or non-file path all fail it, and say why; this instance's own passes. It only reads; a prepare record without stopGates reads as before", async t => {
  const e = await instanceAtFirstCall(t);
  const verify = async () => {
    const before = await listing(e.target);
    const result = await prepare.verifyFirstCall({ target: e.target, task: e.taskId });
    assert.deepEqual(await listing(e.target), before, "verify-first-call writes nothing in the instance");
    const others = Object.entries(result.checks).filter(([name]) => name !== "executionInterpreterInInstance");
    assert.ok(others.length >= 6 && others.every(([, holds]) => holds === true), `the other checks hold: ${JSON.stringify(result.checks)}`);
    return result;
  };
  const failing = async (what: string, problem: RegExp) => {
    const result = await verify();
    assert.deepEqual([result.passed, result.checks.executionInterpreterInInstance, result.executionInterpreter?.inside], [false, false, false], `${what}: ${JSON.stringify(result.executionInterpreter)}`);
    assert.match(result.executionInterpreter.problem, problem, what);
    return result;
  };

  // run-06 as carried: the configuration names run-05's environment (blind-procedure.md section 16 step 8 not done).
  await e.configure(e.sourcePython);
  const carried = await failing("the carried configuration (run-05's interpreter)", /is not inside the instance/);
  assert.deepEqual([carried.executionInterpreter.pythonExecutable, carried.executionInterpreter.real, carried.executionInterpreter.instance],
    [e.sourcePython, await fs.realpath(e.sourcePython), await fs.realpath(e.target)]);
  assert.equal(carried.executionInterpreter.file, path.join(e.task, "service", "execution-config.json"));
  // The record in the blind run says the same (the dispatch gate reads it).
  const recorded = JSON.parse(await fs.readFile(carried.record, "utf8"));
  assert.deepEqual([path.dirname(carried.record), recorded.passed, recorded.checks.executionInterpreterInInstance, recorded.executionInterpreter.problem],
    [path.join(e.blindRun, "deployment"), false, false, carried.executionInterpreter.problem]);

  await e.configure(undefined);
  await failing("no saved configuration (the engine would use the interpreter the settings detect)", /no saved execution configuration/);
  await e.configure(null);
  await failing("no interpreter chosen", /names no interpreter/);
  await e.configure("python.exe");
  await failing("a relative path", /not an absolute path/);
  await e.configure(e.ownPython);
  await failing("a path inside the instance that does not exist", /cannot be resolved on disk/);
  await fs.mkdir(e.ownPython, { recursive: true });
  await failing("a directory", /is not a file/);
  await fs.rm(path.join(e.target, ".venv"), { recursive: true });
  await e.configure(e.ownPython, { schemaVersion: 2 });
  await failing("not an execution configuration", /schemaVersion 1/);
  await fs.writeFile(path.join(e.task, "service", "execution-config.json"), "{ not json");
  await failing("a configuration that cannot be read", /cannot be read/);

  // A path that reads as inside the instance but is run-05's environment through a junction (checked on disk, as control checks it).
  await e.link();
  await e.configure(e.ownPython);
  const junction = await failing("through a junction out of the instance", /\(on disk .*\) is not inside the instance/);
  assert.equal(junction.executionInterpreter.real, await fs.realpath(e.sourcePython));
  await e.unlink();

  // This instance's own environment (step 8 done): passes.
  await fs.mkdir(path.dirname(e.ownPython), { recursive: true });
  await fs.writeFile(e.ownPython, "placeholder interpreter of run-06 (fixture)\n");
  const own = await verify();
  assert.deepEqual([own.passed, own.checks.executionInterpreterInInstance, own.executionInterpreter.inside, own.executionInterpreter.problem, own.executionInterpreter.real],
    [true, true, true, null, await fs.realpath(e.ownPython)], JSON.stringify(own));

  // A prepare record without stopGates (every run before attempt 3): no such check and no field, whatever the configuration names.
  const plain = await instanceAtFirstCall(t, { plain: true });
  await plain.configure(plain.sourcePython);
  const unchanged = await prepare.verifyFirstCall({ target: plain.target, task: plain.taskId });
  assert.deepEqual([unchanged.passed, Object.hasOwn(unchanged.checks, "executionInterpreterInInstance"), Object.hasOwn(unchanged, "executionInterpreter")], [true, false, false]);
  assert.deepEqual(Object.keys(unchanged.checks).sort(), ["channel", "deadline", "everyCallBlindModel", "modelId", "noProviderUnavailable", "sent"]);
});

/**
 * The checks this harness writes (all true), for hand-written records of a run with stopGates (as blindStopGatesReview3.test.ts; a run made with v4,
 * the default since M11b attempt 4, also needs selftestReadOnly, owner decision R2).
 */
const ALL_CHECKS: Record<string, Record<string, boolean>> = {
  instance: { backendReady: true, relayModel: true, relayIdle: true, runCarriedCalls: true, runProgramToolSelftest: true, modelsOverrideUnchanged: true, runStopGates: true },
  "author-selftest": { chainValid: true, offlineRun: true, freshSelftest: true, offlineSelftestPassed: true, sameInstruction: true, oneClaudeCodeVersion: true, noInstructionFiles: true,
    contextRecorded: true, selftestReadOnly: true },
  probes: { enoughProbes: true, probePromptVerbatim: true, agentToolDispatch: true, consistent: true, positiveControl: true, canaryUntouched: true, noInstructionFiles: true,
    contextRecorded: true, oneClaudeCodeVersion: true },
};
let stamp = 0;
/** Writes a hand-made verification record of kind (passed, ALL_CHECKS unless given), earlier by name than any verify-first-call writes now. */
async function handRecord(run: OfflineRun, kind: string, checks: Record<string, boolean> = ALL_CHECKS[kind], extra: Record<string, unknown> = {}): Promise<string> {
  stamp += 1;
  await fs.mkdir(path.join(run.runDir, "deployment"), { recursive: true });
  const name = `verify-${kind}-2026-10-01T00-00-00-${String(stamp).padStart(6, "0")}Z.json`;
  await fs.writeFile(path.join(run.runDir, "deployment", name), JSON.stringify({ schemaVersion: "lightweight-blind-verification-v1", kind, passed: true, checks, ...extra }));
  return name;
}
/** A run that requires the deployment checks (as prepare makes one), with or without stopGates; its two requests taken in; the author checks passed. */
async function deploymentRun(t: TestContext, stopGates: boolean) {
  const run = await offlineRun(t, ["Request 1 of the run (fixture).\nSecond line.\n", "Request 2 of the run (fixture).\nSecond line.\n"],
    { requireDeploymentChecks: true, programToolSelftest: false, ...(stopGates ? { stopGates: gates.STOP_GATES } : {}) });
  await harness.beginEpoch(run.runDir, { label: "coordinator-1" });
  assert.equal((await harness.intake(run.runDir, { epoch: 1 })).queued.length, 2);
  await handRecord(run, "instance");
  await handRecord(run, "author-selftest", ALL_CHECKS["author-selftest"], { claudeCodeVersion: "fixture" });
  await handRecord(run, "probes", ALL_CHECKS.probes, { claudeCodeVersion: "fixture" });
  return run;
}
const claimIn = (h: typeof harness, run: OfflineRun, req: string) => outcome(() => h.claim(run.runDir, { epoch: 1, req, claudeCode: { version: "fixture" } }));
/** The stop-gate checks a refusal of the dispatch gate names as not shown (its M11b attempt 3 sentence). */
const missingIn = (message: string) => /not shown by ([^.]+)\./.exec(message)?.[1].split(", ") ?? [];

test("review chunk 4, finding idx 10: in a run with stopGates the dispatch gate stays shut while the latest verify-first-call shows the carried interpreter (claim refuses with DEPLOYMENT_UNVERIFIED naming executionInterpreterInInstance, nothing written, audit-final agrees), and also over a verify-first-call record without that check (as a harness before it writes one); once step 8 is done and verify-first-call passes, claim dispatches. A run without stopGates reads its records as before", async t => {
  assert.deepEqual(gates.STOP_GATE_DEPLOYMENT_CHECKS["first-call"], ["executionInterpreterInInstance"]);
  const run = await deploymentRun(t, true);
  const e = await instanceAtFirstCall(t, { blindRun: run.runDir });
  await e.configure(e.sourcePython);
  const verified = await prepare.verifyFirstCall({ target: e.target, task: e.taskId });
  assert.equal(verified.passed, false);
  const before = await listing(run.runDir);
  const refused = await claimIn(harness, run, "req-0001");
  assert.equal(refused.code, "DEPLOYMENT_UNVERIFIED", JSON.stringify(refused));
  assert.match(refused.message, /verify-first-call \S+ not passed/);
  assert.deepEqual(missingIn(refused.message), ["verify-first-call executionInterpreterInInstance"], refused.message);
  assert.match(refused.message, /its latest verify-first-call record executionInterpreterInInstance \(the task's execution configuration names an interpreter inside the instance\)/);
  assert.deepEqual(await listing(run.runDir), before, "nothing written");
  const final = (await harness.auditFinal(run.runDir, { write: false })).deploymentChecks["first-call"];
  assert.deepEqual([final.file, final.passed, final.stopGateChecks], [path.basename(verified.record), false, { executionInterpreterInInstance: false }], "audit-final reads the same");

  // Step 8 done: this instance's interpreter, verify-first-call again; claim dispatches.
  await fs.mkdir(path.dirname(e.ownPython), { recursive: true });
  await fs.writeFile(e.ownPython, "placeholder interpreter of run-06 (fixture)\n");
  await e.configure(e.ownPython);
  assert.equal((await prepare.verifyFirstCall({ target: e.target, task: e.taskId })).passed, true);
  assert.equal((await claimIn(harness, run, "req-0001")).value?.claimed, true);

  // A later verify-first-call record without the check (passed; written by a harness before it) shuts the gate again; redispatch passes the same gate.
  const old = await handRecord(run, "first-call", { modelId: true, channel: true, sent: true, deadline: true, noProviderUnavailable: true, everyCallBlindModel: true });
  await fs.rename(path.join(run.runDir, "deployment", old), path.join(run.runDir, "deployment", "verify-first-call-2099-01-01T00-00-00-000Z.json"));
  const again = await claimIn(harness, run, "req-0002");
  assert.deepEqual([again.code, missingIn(again.message ?? "")], ["DEPLOYMENT_UNVERIFIED", ["verify-first-call executionInterpreterInInstance"]], again.message);
  const redispatched = await outcome(() => harness.redispatch(run.runDir, { epoch: 1, req: "req-0001", reason: "its author never started (fixture)", claudeCode: { version: "fixture" } }));
  assert.deepEqual([redispatched.code, missingIn(redispatched.message ?? "")], ["DEPLOYMENT_UNVERIFIED", ["verify-first-call executionInterpreterInInstance"]]);

  // A run without stopGates: the same old-shape record opens the gate, and deploymentChecks keeps its shape.
  const plain = await deploymentRun(t, false);
  await handRecord(plain, "first-call", { modelId: true, channel: true, sent: true, deadline: true, noProviderUnavailable: true, everyCallBlindModel: true });
  assert.equal((await claimIn(harness, plain, "req-0001")).value?.claimed, true);
  assert.deepEqual(Object.keys((await harness.auditFinal(plain.runDir, { write: false })).deploymentChecks["first-call"]).sort(), ["file", "passed"]);
});

test("review chunk 4, finding idx 10, mutations: a copy of prepare-run.mjs that never checks the configuration, one that compares the path as written (not on disk), and a copy of run.mjs whose gate does not require the check in the record, are caught by the checks above", async t => {
  const e = await instanceAtFirstCall(t);
  await e.configure(e.sourcePython);
  const never = await harnessCopy(t, "never-checks", "prepare-run.mjs", [["const execution = prepared.run?.config?.stopGates != null ? await executionInterpreterOf(task, target) : null;", "const execution = null;"]]);
  const neverModule = await import(pathToFileURL(path.join(never, "prepare-run.mjs")).href) as PrepareModule;
  assert.equal((await neverModule.verifyFirstCall({ target: e.target, task: e.taskId })).passed, true, "the mutant is caught: it passes run-05's interpreter");

  await e.link();
  await e.configure(e.ownPython);
  assert.equal((await prepare.verifyFirstCall({ target: e.target, task: e.taskId })).passed, false);
  const lexical = await harnessCopy(t, "as-written", "prepare-run.mjs", [["try { out.real = await fs.realpath(value.pythonExecutable); }", "try { out.real = path.resolve(value.pythonExecutable); }"]]);
  const lexicalModule = await import(pathToFileURL(path.join(lexical, "prepare-run.mjs")).href) as PrepareModule;
  assert.equal((await lexicalModule.verifyFirstCall({ target: e.target, task: e.taskId })).passed, true, "the mutant is caught: it takes the junction for the instance");

  const run = await deploymentRun(t, true);
  await handRecord(run, "first-call", { modelId: true, channel: true, sent: true, deadline: true, noProviderUnavailable: true, everyCallBlindModel: true });
  assert.equal((await claimIn(harness, run, "req-0001")).code, "DEPLOYMENT_UNVERIFIED");
  const gateCopy = await harnessCopy(t, "gate-without-first-call", "run.mjs", [[", \"first-call\": Object.freeze([\"executionInterpreterInInstance\"]),\n", ",\n"]]);
  const gateModule = await import(pathToFileURL(path.join(gateCopy, "run.mjs")).href) as typeof harness;
  assert.equal((await claimIn(gateModule, run, "req-0001")).value?.claimed, true, "the mutant is caught: it dispatches on a record without the check");
});

// ---- the procedure: section 4 step 7 (finding idx 9) and the read-back of section 16 step 8 (finding idx 11) ------------------------

/** The procedure's section from its heading "## <number> " to the next "## ". */
async function section(number: number): Promise<string> {
  const text = await fs.readFile(PROCEDURE, "utf8");
  const start = text.indexOf(`\n## ${number} `);
  assert.ok(start >= 0, `section ${number} of ${PROCEDURE}`);
  const end = text.indexOf("\n## ", start + 1);
  return text.slice(start + 1, end < 0 ? undefined : end);
}
/** The fenced blocks of a text, each as its lines without their indentation. */
function blocks(text: string): string[][] {
  const out: string[][] = [];
  let current: string[] | null = null;
  for (const line of text.split("\n")) {
    if (/^\s*```/.test(line)) { if (current) { out.push(current); current = null; } else current = []; continue; }
    if (current) current.push(line.trim());
  }
  return out;
}

test("review chunk 4, finding idx 9 (pinned; fixed by chunk 1): section 4 step 7 says that a run with stopGates audits before it claims after a rotation, as step 4 and section 16 step 12 say, and names AUDIT_PENDING, the refusal the harness gives", async () => {
  const four = await section(4);
  const step7 = four.split("\n").find(line => line.startsWith("7. ")) ?? "";
  assert.match(step7, /`next` 给出 `rotate` 时结束本会话/);
  assert.match(step7, /带 `stopGates` 的运行（第 16 节）相反：先做完待做的审计，再认领/, step7);
  assert.match(step7, /`AUDIT_PENDING`/);
  const step4 = four.split("\n").find(line => line.startsWith("4. ")) ?? "";
  assert.match(step4, /带 `stopGates` 的运行中，上一个发布的请求 `audit` 之后才认领下一个/);
  const sixteen = await section(16);
  assert.match(sixteen, /每个发布的请求先 `audit`，读它的 `verdict\.contaminated`，再按 `next` 认领下一个/);
  assert.match(sixteen, /轮换之后的新会话同样先审计（第 4 节第 7 步）/);
});

test("review chunk 4, finding idx 11: in section 16 every line of a block led by node or npx (run in Git Bash or PowerShell) is a command that runs the same in Git Bash and in Windows PowerShell 5.1 (node, npx, powershell -NoProfile, curl.exe) or a note, no line is a bare curl, and the writing convention names curl.exe", async () => {
  const sixteen = await section(16);
  const found = blocks(sixteen);
  assert.ok(found.length > 40, `section 16 has its command blocks (${found.length})`);
  const bare = found.flat().filter(line => /^curl(?:\s|$)/.test(line));
  assert.deepEqual(bare, [], "a bare curl is Invoke-WebRequest in Windows PowerShell 5.1");
  // (powershell -NoProfile is the executable in either shell: step 3 prints the services command and runs it.)
  const stray = found.filter(block => /^(?:node|npx) /.test(block[0] ?? "")).flat().filter(line => line && !/^(?:node |npx |powershell -NoProfile |curl\.exe |（)/.test(line));
  assert.deepEqual(stray, [], "a block that runs in either shell holds only commands that do");
  const reads = found.flat().filter(line => line.startsWith("curl.exe "));
  assert.equal(reads.length, 2, "one read-back in each segment's step 8");
  for (const line of reads) assert.match(line, /^curl\.exe -s http:\/\/127\.0\.0\.1:8791\/api\/v4\/lightweight\/tasks\/lw-[0-9a-f-]{36}\/execution-config$/);
  assert.match(sixteen, /`curl\.exe` 命令两种 shell 皆可/);
});

test("review chunk 4, finding idx 11: the read-back line of section 16 step 8, run as written in Windows PowerShell 5.1 against a stub on a port from port 0 (its host and port replaced), prints the configuration the stub answers", { skip: process.platform !== "win32" && "Windows PowerShell only", timeout: 60_000 }, async t => {
  const reads = blocks(await section(16)).flat().filter(line => /^curl(?:\.exe)?\s/.test(line));
  assert.equal(reads.length, 2);
  const answer = JSON.stringify({ schemaVersion: 1, pythonExecutable: "C:\\fixture\\run-06\\.venv\\Scripts\\python.exe", workingDirectory: "working" });
  const seen: string[] = [];
  const server = http.createServer((request, response) => {
    seen.push(`${request.method} ${request.url}`);
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(answer);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  const port = (server.address() as AddressInfo).port;
  for (const line of reads) {
    assert.ok(line.includes("127.0.0.1:8791/"), line);
    // A read-back only: a line that would write a file (an output option or a redirection) is not run (M11b attempt-3 coordinator
    // decision: a procedure command a test runs must not reach a real path).
    assert.doesNotMatch(line, /\s(?:-o|-O|--output|--remote-name|--create-dirs)(?:\s|=|$)|>/, `the read-back writes nothing: ${line}`);
    const command = line.replace("127.0.0.1:8791/", `127.0.0.1:${port}/`);
    const result = await new Promise<{ code: number | null; stdout: string; stderr: string }>(resolve => {
      execFile("powershell", ["-NoProfile", "-NonInteractive", "-Command", command], { encoding: "utf8", windowsHide: true, timeout: 45_000 },
        (error, stdout, stderr) => resolve({ code: error ? (typeof error.code === "number" ? error.code : 1) : 0, stdout, stderr }));
    });
    assert.equal(result.stdout.trim(), answer, `${line}\nexit ${result.code}\nstderr: ${result.stderr}`);
  }
  assert.equal(seen.length, 2, "each line sent its GET");
  assert.ok(seen.every(item => /^GET \/api\/v4\/lightweight\/tasks\/lw-[0-9a-f-]{36}\/execution-config$/.test(item)), JSON.stringify(seen));
});
