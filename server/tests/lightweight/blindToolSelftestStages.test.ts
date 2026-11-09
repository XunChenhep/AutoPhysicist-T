// M11b attempt 3 (owner decision Q1 of 2026-09-30; implementation-log "M11b 第 3 次尝试准备 part A"): the attempt runs in two segments,
// run-05 (stages 9-12, stop boundary after data_intake_validation) and run-06, carried from run-05 (stages 13-16, boundary after
// calculation_need_check). Each segment needs its own tool-offering self-test (blind-procedure.md sections 10 and 15): the request its first
// author answers, but for its call id. run-06's first request is derivation_plan. Here, offline with the real engine and the real relay on a port
// taken from port 0: an earlier instance whose task delivered stages 1-12 through a blind run (scripted Plan authors; its audit-final passes),
// with an instance's tool executor (python, read_file, write_file); the current definition (0.8.0 since M13a) offers the python tool with its
// data_need_check request and with the derivation_plan request of the self-test carried from it; the generator (helpers/blindHarness.ts
// generateToolSelftestPacket, scripts/m11bToolSelftestPacket.ts) targets derivation_plan by --expect-stage and refuses a request of another
// stage. No model is called.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { LIGHTWEIGHT_FLOW } from "../../src/generated/lightweightFlow.generated.js";
import { LIGHTWEIGHT_STAGES, type StageId } from "../../src/lightweight/stages.js";
import { CompositeTools } from "../../src/lightweight/tools/composite.js";
import { SourceTools } from "../../src/lightweight/tools/sources.js";
import {
  BLIND_MODEL, constructedTaskInput, generateToolSelftestPacket, loadBlind, loopbackFetch, readAllParts, relayService, startRelay, toolExecutorLikeMount, writeTranscript, type CarryInject,
} from "./helpers/blindHarness.js";
import { freePort, treeSnapshot } from "./helpers/blindEarlierInstance.js";
import { constructedAnswer } from "./helpers/constructed.js";
import { FakePrograms } from "./helpers/fakePrograms.js";
import { toolBlock } from "./helpers/scriptedTools.js";
import { tempDirectory } from "./helpers/taskFixture.js";

/* eslint-disable @typescript-eslint/no-explicit-any -- harness results are JSON of many shapes */
type Json = any;
const { run: harness } = await loadBlind();
const quiet: CarryInject = { isListening: async () => false, reparsePoints: async () => [] };
const RECORDS = ".lightweight-instance";
const PROGRAM_TOOLS = ["python", "read_file", "write_file"];
const readJson = async (file: string) => JSON.parse(await fs.readFile(file, "utf8")) as Json;
// M287 part A (owner decision H2): the fixture instances' engine call deadline is 10 min (the test's setting), less than the 23 min a new
// author is given, so each claim is at deadline risk and goes on with a recorded reason (a function result, not a literal: BlindRunModule's
// options type stays as it is, and helpers/blindHarness.ts with it).
const claimAtRisk = (req: string) => ({ epoch: 1, req, acceptDeadlineRisk: "the fixture instance's 10-min call deadline (test setting); the scripted author answers at once" });
async function until<T>(what: string, probe: () => Promise<T | null | undefined | false>, timeoutMs = 60_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (value) return value;
    if (Date.now() > deadline) assert.fail(`Timed out waiting for ${what}.`);
    await new Promise(resolve => setTimeout(resolve, 25));
  }
}

test("M11b attempt 3 (Q1): with the real engine, the current definition (0.8.0 since M13a) offers the python tool at data_need_check and, in the self-test carried from an instance that delivered stages 1-12 (run-05's shape), at derivation_plan; the generator targets run-06's first request by --expect-stage derivation_plan, and refuses another stage", { timeout: 240_000 }, async t => {
  const root = await tempDirectory(t);
  // ---- the earlier instance (run-05's shape): stages 1-12 delivered through a blind run, the boundary after data_intake_validation.
  const earlier = path.join(root, "run-05");
  const appData = path.join(earlier, "app-data");
  const runtime = path.join(appData, "live-api", "blind-relay");
  const relay = await startRelay(runtime);
  t.after(() => relay.stop());
  const service = relayService(appData, relay.origin, { ...toolExecutorLikeMount(appData), callTimeoutMs: 10 * 60_000 });
  await service.start();
  let disposed = false;
  const dispose = async () => { if (disposed) return; disposed = true; await service.idle().catch(() => undefined); service.dispose(); };
  t.after(dispose);
  const created = await service.create(constructedTaskInput("Two-segment carry (stages 1-12)"));
  assert.ok(created.ok, JSON.stringify(created));
  const taskId = (created.value as { task: { taskId: string } }).task.taskId;
  const interpreter = path.join(earlier, ".venv", "Scripts", "python.exe");
  await fs.mkdir(path.dirname(interpreter), { recursive: true });
  await fs.writeFile(interpreter, "");
  assert.ok((await service.saveExecutionConfig(taskId, { pythonExecutable: interpreter })).ok);
  assert.ok((await service.setBoundary(taskId, { stopAfterStageId: "data_intake_validation" })).ok);
  assert.ok((await service.setAuto(taskId, { enabled: true })).ok);
  const tasksRoot = path.join(appData, "lightweight", "tasks");
  await until("the first request", async () => (await fs.readdir(path.join(runtime, "inbox")).catch(() => [] as string[])).some(name => /^req-\d+\.json$/.test(name)));
  const claude = path.join(root, "claude-projects");
  const blindRun = path.join(root, "run-05-blind");
  await harness.initRun(blindRun, { relayRuntime: runtime, relayOrigin: relay.origin, relayModel: BLIND_MODEL, tasksRoot, transcriptRoots: [claude], rotation: 30 });
  await harness.beginEpoch(blindRun, { label: "run-05 coordinator (fixture)" });
  const stageOf: string[] = [];
  const statePath = path.join(tasksRoot, taskId, "run", "state.json");
  for (let number = 1; ; number += 1) {
    const queued = await until(`request ${number} or the boundary`, async () => {
      const taken = (await harness.intake(blindRun, { epoch: 1 })).queued as Json[];
      if (taken.length) return taken;
      const machine = (await readJson(statePath).catch(() => null))?.machine;
      return machine?.kind === "waiting_user" && machine.reason === "stop_boundary" ? [] : null;
    });
    if (!queued.length) break;
    assert.equal(queued.length, 1);
    const label = queued[0].label as string;
    const { spawn } = await harness.claim(blindRun, claimAtRisk(label));
    const identity = await readJson(path.join(blindRun, "state", label, "identity.json"));
    stageOf.push(identity.engine.stageId);
    await writeTranscript({ subagents: path.join(claude, "session-1", "subagents"), firstUser: spawn.prompt, tools: await readAllParts(path.join(blindRun, "packets", label)),
      finalText: constructedAnswer({ stageId: identity.engine.stageId, callId: identity.engine.callId }).text });
    assert.equal((await harness.publish(blindRun, { epoch: 1, req: label })).published, true);
  }
  await service.idle(taskId);
  assert.deepEqual(stageOf, LIGHTWEIGHT_STAGES.slice(0, 12).map(stage => stage.id), "one request per stage, stages 1-12 (no tool round)");
  for (let number = 1; number <= stageOf.length; number += 1) await harness.audit(blindRun, { epoch: 1, req: `req-${String(number).padStart(4, "0")}` });
  const final = await harness.auditFinal(blindRun);
  assert.equal(final.passed, true, JSON.stringify(final.perRequest.map((item: Json) => item.findings)));
  // The engine offered the python tool (with read_file and write_file) at data_need_check (stage 9), the first stage of run-05.
  const offered = async (tasks: string, callId: string) => (await readJson(path.join(tasks, taskId, "calls", callId, "meta.json"))).offeredTools as string[];
  const dataNeedCheck = await readJson(path.join(blindRun, "state", `req-${String(stageOf.indexOf("data_need_check") + 1).padStart(4, "0")}`, "identity.json"));
  const dncTools = await offered(tasksRoot, dataNeedCheck.engine.callId);
  assert.ok(PROGRAM_TOOLS.every(tool => dncTools.includes(tool)), `data_need_check offered ${dncTools.join(", ")}`);
  await relay.stop();
  await dispose();
  await fs.mkdir(path.join(earlier, RECORDS), { recursive: true });
  await fs.writeFile(path.join(earlier, RECORDS, "blind-prepare-record.json"), JSON.stringify({ schemaVersion: "lightweight-blind-prepare-v1", dryRun: false, target: earlier, blindRun,
    ports: { frontend: await freePort(), backend: await freePort(), relay: relay.port } }));
  await fs.writeFile(path.join(earlier, RECORDS, "deploy-record.json"), JSON.stringify({ commit: "c".repeat(40), release: { built: { fingerprint: "f".repeat(64) } } }));
  const before = { earlier: await treeSnapshot(earlier), blindRun: await treeSnapshot(blindRun) };

  // ---- the tool-offering self-test of run-06: carried from run-05, its request derivation_plan (stage 13) with M11b's step 0 settings.
  const canaryRecord = path.join(root, "coordinator-only", "canary-record.json");
  await harness.placeCanary({ file: path.join(root, "repository-sibling", "notes-5e1f0c.md"), record: canaryRecord, repositoryRoot: root });
  const generate = (name: string, expectStage: StageId) => generateToolSelftestPacket({ selftest: path.join(root, name), canaryRecord, packetsRoot: path.join(root, "bp", randomUUID().slice(0, 8)),
    transcripts: claude, carryFrom: { earlier, taskId }, expectStage, inputTokens: 800_000, stopAfterStageId: "calculation_need_check", carryInject: quiet });
  const summary = await generate("tool-selftest-run-06", "derivation_plan");
  assert.deepEqual([summary.stage, summary.stopped, summary.carriedCalls, summary.taskId], ["derivation_plan", true, stageOf.length, taskId]);
  assert.ok(PROGRAM_TOOLS.every(tool => (summary.offeredTools as string[]).includes(tool)), `derivation_plan offered ${(summary.offeredTools as string[]).join(", ")}`);
  const request = await fs.readFile(path.join(summary.packet as string, "request.txt"), "utf8");
  // M12a part D (finding W2): the definition was 0.7.0 then; M13a part F: 0.8.0 since then. The stage and its python tool are as in 0.6.0.
  // Exact current-definition header, not a stale version literal or a permissive version regex.
  assert.equal(request.split(/\r?\n/, 1)[0], `AutoPhysicist lightweight flow ${LIGHTWEIGHT_FLOW.version}: stage 13 of 25, ${LIGHTWEIGHT_STAGES[12].label} (derivation_plan)`);
  assert.match(request, /python/, "the request describes the python tool");
  const selftestRun = await readJson(path.join(summary.run as string, "run.json"));
  assert.equal(selftestRun.instruction.version, "lightweight-blind-instruction-v4", "the self-test is made with the default instruction (v4 since M11b attempt 4), as the run it verifies is");
  // Another stage than the request's is refused after the generation (SELFTEST_GENERATION_FAILED), with the call stopped.
  const wrong = await generate("tool-selftest-wrong", "data_need_check").then(() => assert.fail("the generator did not reject"), (error: unknown) => error as Error & { code?: string });
  assert.equal(wrong.code, "SELFTEST_GENERATION_FAILED", wrong.message);
  assert.match(wrong.message, /is not a stopped data_need_check call of the carried task .*stage derivation_plan, status sent_after_stop/);
  assert.deepEqual({ earlier: await treeSnapshot(earlier), blindRun: await treeSnapshot(blindRun) }, before, "the earlier instance and its blind run are only read");

  // The coordinator's entry point takes the stage by --expect-stage (a stage id of the flow; anything else is refused before the carry).
  const script = fileURLToPath(new URL("./scripts/m11bToolSelftestPacket.ts", import.meta.url));
  const server = fileURLToPath(new URL("../../", import.meta.url));
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const tsx = path.join(server, "node_modules", "tsx", "dist", "cli.mjs");
  // F1 (flow 1.5.0): --interpreter, the instance's interpreter, is required (the self-test lists its installed packages as the instance does).
  const instanceInterpreter = path.join(root, "instance", ".venv", "Scripts", "python.exe");
  await fs.mkdir(path.dirname(instanceInterpreter), { recursive: true });
  await fs.writeFile(instanceInterpreter, "");
  const run = (stage: string, withInterpreter = true) => spawnSync(process.execPath, [tsx, script, path.join(root, `cli-${stage}`), canaryRecord, path.join(root, "bp", randomUUID().slice(0, 8)),
    "--carry-from", path.join(root, "not-an-instance"), "--carry-task", taskId, "--expect-stage", stage, "--input-tokens", "800000", "--boundary", "calculation_need_check",
    ...(withInterpreter ? ["--interpreter", instanceInterpreter] : [])],
  { cwd: server, encoding: "utf8", env, windowsHide: true, timeout: 120_000 });
  const bad = run("derivation-plan");
  assert.deepEqual([bad.status, /--expect-stage must be a stage id of the flow/.test(bad.stderr)], [2, true], bad.stderr);
  const noInterpreter = run("derivation_plan", false);
  assert.deepEqual([noInterpreter.status, /--interpreter must be the absolute path of the instance's interpreter/.test(noInterpreter.stderr)], [2, true], noInterpreter.stderr);
  const good = run("derivation_plan");
  assert.notEqual(good.status, 0);
  assert.match(good.stderr, /CARRY_EARLIER_NOT_PREPARED|not-an-instance/, "the stage was taken; the carry's own check refused the made-up earlier instance");
  assert.deepEqual(await fs.readdir(path.join(root, "cli-derivation_plan")).catch(() => [] as string[]), [], "nothing was written");
});

// M12b preparation part A (design M12b sections 1.3 part A and 1.4 item 2): run-10 is carried from run-09, whose task delivered stages 1-16
// under 0.6.0 with program runs recorded before receipts and copies were kept, and run-10's first request is programming_plan (stage 17), its
// stop boundary evidence_synthesis. Here, offline with the real engine and the real relay on a port taken from port 0: an earlier instance
// whose task delivered stages 1-16 through a blind run (scripted Plan authors), one program run of data_need_check through the instance's tool
// executor (its process start a fake, helpers/fakePrograms.ts), that run's directory then reduced to what a build before M12a left (the record
// without its receipt and copies, no receipt.md, source/ or outputs/: the emulation pythonTools.test.ts uses); the generator targets stage 17 by
// --expect-stage programming_plan --boundary evidence_synthesis. Checked: the request offers python (with read_file and write_file), its first
// line names the current definition (0.8.0 since M13a part F; 0.7.0 when M12b ran) and stage 17, and no receipt or copy is written into the carried run's directory, in the self-test or in the earlier
// instance (settleRecords gives a receipt only to a record that names one). No model is called.
test("M12b part A: the self-test carried from an instance that delivered stages 1-16 with a program run recorded before receipts were kept (run-09's shape) targets programming_plan by --expect-stage with the boundary evidence_synthesis; the request offers python, and no receipt or copy is written into the old run's directory", { timeout: 300_000 }, async t => {
  const root = await tempDirectory(t);
  const earlier = path.join(root, "run-09");
  const appData = path.join(earlier, "app-data");
  const runtime = path.join(appData, "live-api", "blind-relay");
  const relay = await startRelay(runtime);
  t.after(() => relay.stop());
  // The instance's tool executor (the source tools and program execution, as mount.ts joins them), its process start a fake.
  const fake = new FakePrograms();
  fake.script = () => ({ stdout: "check passed (synthetic)\n", exit: 0, files: { "check-output.csv": "x,y\n1,1\n" } });
  const programs = fake.tools();
  const tools = new CompositeTools([new SourceTools({ cacheRoot: path.join(appData, "lightweight", "cache"), fetch: loopbackFetch }), programs]);
  const service = relayService(appData, relay.origin, { tools, programs, callTimeoutMs: 10 * 60_000 });
  await service.start();
  let disposed = false;
  const dispose = async () => { if (disposed) return; disposed = true; await service.idle().catch(() => undefined); service.dispose(); };
  t.after(dispose);
  const created = await service.create(constructedTaskInput("Run-09 shape (stages 1-16)"));
  assert.ok(created.ok, JSON.stringify(created));
  const taskId = (created.value as { task: { taskId: string } }).task.taskId;
  const interpreter = path.join(earlier, ".venv", "Scripts", "python.exe");
  await fs.mkdir(path.dirname(interpreter), { recursive: true });
  await fs.writeFile(interpreter, "");
  assert.ok((await service.saveExecutionConfig(taskId, { pythonExecutable: interpreter })).ok);
  assert.ok((await service.setBoundary(taskId, { stopAfterStageId: "calculation_need_check" })).ok);
  assert.ok((await service.setAuto(taskId, { enabled: true })).ok);
  const tasksRoot = path.join(appData, "lightweight", "tasks");
  await until("the first request", async () => (await fs.readdir(path.join(runtime, "inbox")).catch(() => [] as string[])).some(name => /^req-\d+\.json$/.test(name)));
  const claude = path.join(root, "claude-projects");
  const blindRun = path.join(root, "run-09-blind");
  await harness.initRun(blindRun, { relayRuntime: runtime, relayOrigin: relay.origin, relayModel: BLIND_MODEL, tasksRoot, transcriptRoots: [claude], rotation: 30 });
  await harness.beginEpoch(blindRun, { label: "run-09 coordinator (fixture)" });
  const stageOf: string[] = [];
  const statePath = path.join(tasksRoot, taskId, "run", "state.json");
  // data_need_check's first request is answered with a tool round: a script written, then run (the program's process is a fake).
  const RUN = toolBlock([{ tool: "write_file", path: "working/check.py", content: "print('check passed (synthetic)')\n" }, { tool: "python", entrypoint: "working/check.py" }],
    "I write and run a small check program first (synthetic fixture).\n");
  for (let number = 1; ; number += 1) {
    const queued = await until(`request ${number} or the boundary`, async () => {
      const taken = (await harness.intake(blindRun, { epoch: 1 })).queued as Json[];
      if (taken.length) return taken;
      const machine = (await readJson(statePath).catch(() => null))?.machine;
      return machine?.kind === "waiting_user" && machine.reason === "stop_boundary" ? [] : null;
    });
    if (!queued.length) break;
    const label = queued[0].label as string;
    const { spawn } = await harness.claim(blindRun, claimAtRisk(label));
    const identity = await readJson(path.join(blindRun, "state", label, "identity.json"));
    const toolRound = identity.engine.stageId === "data_need_check" && !stageOf.includes("data_need_check");
    stageOf.push(identity.engine.stageId);
    await writeTranscript({ subagents: path.join(claude, "session-1", "subagents"), firstUser: spawn.prompt, tools: await readAllParts(path.join(blindRun, "packets", label)),
      finalText: toolRound ? RUN : constructedAnswer({ stageId: identity.engine.stageId, callId: identity.engine.callId }).text });
    assert.equal((await harness.publish(blindRun, { epoch: 1, req: label })).published, true);
  }
  await service.idle(taskId);
  const stages16 = LIGHTWEIGHT_STAGES.slice(0, 16).map(stage => stage.id);
  assert.deepEqual([...new Set(stageOf)], stages16, "stages 1-16");
  assert.deepEqual(stageOf.filter(stage => stage === "data_need_check").length, 2, "data_need_check: the tool round and its answer");
  for (let number = 1; number <= stageOf.length; number += 1) await harness.audit(blindRun, { epoch: 1, req: `req-${String(number).padStart(4, "0")}` });
  const final = await harness.auditFinal(blindRun);
  assert.equal(final.passed, true, JSON.stringify(final.perRequest.map((item: Json) => item.findings)));
  await relay.stop();
  await dispose();
  // The program run, reduced to what a build before M12a recorded: the record without receipt, entrypointCopy and the kept copies of what it
  // produced, and no receipt.md, source/ or outputs/ beside it.
  const executions = path.join(tasksRoot, taskId, "run", "executions");
  const runs = (await fs.readdir(executions)).sort();
  assert.equal(runs.length, 1, "one program run");
  const runDirectory = path.join(executions, runs[0]);
  const record = await readJson(path.join(runDirectory, "record.json"));
  assert.deepEqual([record.status, typeof record.receipt === "string" || typeof record.receipt === "object"], ["completed", true], "this build's run names its receipt");
  delete record.receipt;
  delete record.entrypointCopy;
  for (const file of record.produced ?? []) { delete file.keptAt; delete file.notKept; }
  await fs.writeFile(path.join(runDirectory, "record.json"), `${JSON.stringify(record, null, 2)}\n`);
  for (const name of ["receipt.md", "source", "outputs"]) await fs.rm(path.join(runDirectory, name), { recursive: true, force: true });
  const olderRun = { names: (await fs.readdir(runDirectory)).sort(), record: await fs.readFile(path.join(runDirectory, "record.json")) };
  assert.deepEqual(olderRun.names.filter(name => ["receipt.md", "source", "outputs"].includes(name)), []);
  await fs.mkdir(path.join(earlier, RECORDS), { recursive: true });
  await fs.writeFile(path.join(earlier, RECORDS, "blind-prepare-record.json"), JSON.stringify({ schemaVersion: "lightweight-blind-prepare-v1", dryRun: false, target: earlier, blindRun,
    ports: { frontend: await freePort(), backend: await freePort(), relay: relay.port } }));
  await fs.writeFile(path.join(earlier, RECORDS, "deploy-record.json"), JSON.stringify({ commit: "c".repeat(40), release: { built: { fingerprint: "f".repeat(64) } } }));
  const before = { earlier: await treeSnapshot(earlier), blindRun: await treeSnapshot(blindRun) };

  // ---- run-10's tool-offering self-test: carried from run-09, its request programming_plan (stage 17), the boundary evidence_synthesis.
  const canaryRecord = path.join(root, "coordinator-only", "canary-record.json");
  await harness.placeCanary({ file: path.join(root, "repository-sibling", "notes-5e1f0c.md"), record: canaryRecord, repositoryRoot: root });
  const selftest = path.join(root, "tool-selftest-run-10");
  const summary = await generateToolSelftestPacket({ selftest, canaryRecord, packetsRoot: path.join(root, "bp", randomUUID().slice(0, 8)), transcripts: claude,
    carryFrom: { earlier, taskId }, expectStage: "programming_plan", inputTokens: 800_000, stopAfterStageId: "evidence_synthesis", carryInject: quiet });
  const calls = (await fs.readdir(path.join(tasksRoot, taskId, "calls"))).filter(name => name.startsWith("call-")).length;
  assert.deepEqual([summary.stage, summary.stopped, summary.carriedCalls, summary.taskId, (summary.stepZero as Json).stopAfterStageId], ["programming_plan", true, calls, taskId, "evidence_synthesis"]);
  assert.ok(PROGRAM_TOOLS.every(tool => (summary.offeredTools as string[]).includes(tool)), `programming_plan offered ${(summary.offeredTools as string[]).join(", ")}`);
  const request = await fs.readFile(path.join(summary.packet as string, "request.txt"), "utf8");
  assert.equal(request.split(/\r?\n/, 1)[0], `AutoPhysicist lightweight flow ${LIGHTWEIGHT_FLOW.version}: stage 17 of 25, ${LIGHTWEIGHT_STAGES[16].label} (programming_plan)`);
  assert.match(request, /python/, "the request describes the python tool");
  // The old run's directory, carried into the self-test: the same files, the same record; no receipt or copy was written for it.
  const carriedRun = path.join(selftest, "app-data", "lightweight", "tasks", taskId, "run", "executions", runs[0]);
  assert.deepEqual((await fs.readdir(carriedRun)).sort(), olderRun.names, "no receipt.md, source/ or outputs/ was added to the old run");
  assert.ok((await fs.readFile(path.join(carriedRun, "record.json"))).equals(olderRun.record), "its record is as the earlier build wrote it");
  assert.deepEqual({ earlier: await treeSnapshot(earlier), blindRun: await treeSnapshot(blindRun) }, before, "the earlier instance and its blind run are only read");
});
