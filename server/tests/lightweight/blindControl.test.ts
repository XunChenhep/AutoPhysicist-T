// M11a part B (M10b H3, H11): blind.mjs control, the operator's controls of a blind instance through its API, recorded as operator
// input in the same step (tools/lightweight/blind/control.mjs; blind-procedure.md sections 5 and 7). The real routes of the service on
// 127.0.0.1, port 0, with the health route; no model is called (no request is advanced). Checked: an accepted call is chained with
// its method, path, body, status and the engine events it caused, from the command line too; a call the instance refuses (an unknown
// exit, a release header that is not the backend's) is chained as refused and the command fails (CONTROL_REFUSED); a backend that is
// not the run's instance, or none, is refused before anything is sent or recorded; a run whose instance record names another blind
// run is refused; options are checked first.
// M11a review fix batch 9 (finding idx 21): the record names the engine's own record of the input (its operator event) and the intent
// written before the call; audit-final reconciles the operator events of the tasks root with the chain (an input past control is found,
// a second record of one is refused), and a control command interrupted after its call reached the engine leaves its intent, which
// audit-final and next list and the next operator-input chains. operatorEvents.mjs's reconciliation and causedBy on synthetic records.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { promises as fs } from "node:fs";
import net, { type AddressInfo } from "node:net";
import path from "node:path";
import test, { type TestContext } from "node:test";
import express from "express";
import { BACKEND_RELEASE_CONTRACT } from "../../src/services/releaseContract.js";
import { TECHNICAL_PAUSE_EXITS } from "../../src/lightweight/types.js";
import { BLIND_CLI, BLIND_MODEL, blindUrl, constructedTaskInput, loadBlind, relayService, REPOSITORY } from "./helpers/blindHarness.js";
import { lightweightApp, listen } from "./helpers/lightweightHttp.js";
import { tempDirectory } from "./helpers/taskFixture.js";

/* eslint-disable @typescript-eslint/no-explicit-any -- the harness is plain ESM; its results (and the records read in the tests below) are JSON of many shapes */
const { run: harness } = await loadBlind();
const { control } = await import(blindUrl("control.mjs")) as {
  control(options: Record<string, unknown>, inject?: { backendOrigin?: string; eventWaitMs?: number; afterIntent?: () => Promise<void> }): Promise<any>;
};
const RECORDS = ".lightweight-instance";
const cliEnv = () => { const env = { ...process.env }; delete env.NODE_TEST_CONTEXT; return env; };
const chainLength = async (runDir: string) => (await fs.readdir(path.join(runDir, "chain"))).filter(name => !name.startsWith(".")).length;

async function closedPort(): Promise<number> {
  const server = net.createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = (server.address() as AddressInfo).port;
  await new Promise<void>(resolve => server.close(() => resolve()));
  return port;
}

/** An instance with one task (not advanced), its routes behind a health route, its prepare record naming a blind run with one epoch. */
async function instance(t: TestContext, { health = {} as Record<string, unknown>, fingerprint = BACKEND_RELEASE_CONTRACT.fingerprint, live = false } = {}) {
  const root = await tempDirectory(t);
  const target = path.join(root, "run-02"), blindRun = path.join(root, "run-02-blind");
  const service = relayService(path.join(target, "app-data"), "http://127.0.0.1:9");
  await service.start();
  t.after(async () => { await service.idle().catch(() => undefined); service.dispose(); });
  const created = await service.create(constructedTaskInput("Control"));
  assert.ok(created.ok, JSON.stringify(created));
  const taskId = (created.value as { task: { taskId: string } }).task.taskId;
  const app = express();
  app.get("/api/health", (_request, response) => { response.json({ status: "ready", projectRoot: target, releaseContract: { fingerprint }, ...health }); });
  app.use(lightweightApp(service));
  const { base } = await listen(t, app);
  // live: a live run (its relay origin a closed port: nothing answers there), where audit-final's operatorInputsRecorded binds.
  await harness.initRun(blindRun, { relayRuntime: path.join(target, "app-data", "live-api", "blind-relay"), relayOrigin: live ? `http://127.0.0.1:${await closedPort()}` : null, relayModel: BLIND_MODEL,
    tasksRoot: path.join(target, "app-data", "lightweight", "tasks"), transcriptRoots: [path.join(root, "claude")], rotation: 5 });
  await harness.beginEpoch(blindRun, { label: "coordinator-1" });
  await fs.mkdir(path.join(target, RECORDS), { recursive: true });
  const port = Number(new URL(base).port);
  await fs.writeFile(path.join(target, RECORDS, "blind-prepare-record.json"), JSON.stringify({ schemaVersion: "lightweight-blind-prepare-v1", dryRun: false, target, blindRun,
    ports: { frontend: await closedPort(), backend: port, relay: await closedPort() }, fingerprint: { current: fingerprint } }));
  return { root, target, blindRun, taskId, base, service };
}

test("M11a part B control: an accepted call is chained as operator input with the call and its answer (status, the engine events, the run state), from the library and from the command line; a refused call is chained as refused and fails (CONTROL_REFUSED)", async t => {
  const e = await instance(t);
  const before = await chainLength(e.blindRun);
  const boundary = await control({ run: e.blindRun, action: "boundary", task: e.taskId, stage: "reference_intake", note: "stop after reference_intake" }, { backendOrigin: e.base });
  assert.deepEqual([boundary.recorded, boundary.control.method, boundary.control.path, boundary.control.body, boundary.control.status, boundary.control.accepted, boundary.control.releaseHeader],
    [true, "PUT", `/api/v4/lightweight/tasks/${e.taskId}/boundary`, { stopAfterStageId: "reference_intake" }, 200, true, BACKEND_RELEASE_CONTRACT.fingerprint]);
  assert.equal((await e.service.view(e.taskId)).runConfig.stopAfterStageId, "reference_intake", "the call reached the engine");
  // From the command line (the prepare record's backend port is the test server's; run asynchronously, so this process keeps serving).
  const cli = await new Promise<{ status: number | null; stdout: string; stderr: string }>(resolve => {
    execFile(process.execPath, [BLIND_CLI, "control", "--run", e.blindRun, "--action", "pause", "--task", e.taskId, "--note", "pause from the command line"],
      { encoding: "utf8", env: cliEnv(), windowsHide: true }, (error, stdout, stderr) => resolve({ status: error ? (typeof error.code === "number" ? error.code : 1) : 0, stdout, stderr }));
  });
  assert.equal(cli.status, 0, cli.stderr);
  const paused = JSON.parse(cli.stdout);
  assert.deepEqual([paused.control.action, paused.control.status, paused.control.engineEvents.map((item: { kind: string }) => item.kind).includes("user_control")], ["pause", 200, true]);
  // Refused by the instance: an exit the run does not offer (409); chained as refused, and the command fails naming the record.
  await assert.rejects(control({ run: e.blindRun, action: "exit", task: e.taskId, exit: "retry_after_check", note: "an exit with no technical pause" }, { backendOrigin: e.base }),
    (error: { code?: string; message: string; details?: { record: number; control: { accepted: boolean; status: number } } }) => error.code === "CONTROL_REFUSED"
      && /was refused by the instance \(status 409/.test(error.message) && error.details?.control.accepted === false && error.details.control.status === 409);
  const run = await harness.loadRun(e.blindRun);
  assert.equal(run.chain.length, before + 3);
  assert.deepEqual(run.operatorInputs.map((item: any) => [item.kind, item.control.action, item.control.accepted]), [["boundary", "boundary", true], ["pause", "pause", true], ["exit", "exit", false]]);
  const final = await harness.auditFinal(e.blindRun, { write: false });
  assert.deepEqual([final.operatorInputs.recorded, final.operatorInputs.entries.map((item: any) => item.control.status)], [3, [200, 200, 409]]);
});

test("M11a part B control: nothing is sent or recorded to a backend that is not the run's instance, or to none; the release header is the prepare record's (a backend of another release refuses the call, which is recorded as refused); a run whose instance names another blind run, and bad options, are refused first", async t => {
  const e = await instance(t);
  const before = await chainLength(e.blindRun);
  const call = (options: Record<string, unknown>, backendOrigin?: string) => control({ run: e.blindRun, task: e.taskId, note: "fixture", action: "auto-off", ...options }, backendOrigin ? { backendOrigin } : {});
  await assert.rejects(call({}, `http://127.0.0.1:${await closedPort()}`), { code: "BACKEND_UNREACHABLE" });
  const other = await instance(t, { health: { projectRoot: "C:\\another\\instance" } });
  await assert.rejects(call({}, other.base), (error: { code?: string; message: string }) => error.code === "BACKEND_NOT_TARGET" && /projectRoot/.test(error.message));
  assert.equal(await chainLength(e.blindRun), before, "nothing recorded");
  for (const [options, pattern] of [[{ action: "reboot" }, /--action must be one of/], [{ action: "boundary" }, /needs --stage/], [{ action: "boundary", stage: "Not A Stage" }, /--stage must be a stage id/],
    [{ note: " " }, /--note is required/], [{ task: "run-02" }, /--task lw-<uuid>/], [{ action: "exit", exit: "retry_after_check", req: "11" }, /--req must name a request/]] as const)
    await assert.rejects(call(options as Record<string, unknown>, e.base), (error: { code?: string; message: string }) => error.code === "INVALID_OPTION" && pattern.test(error.message));
  // A backend of another release (its health and the prepare record agree, the write guard does not): the call is sent, refused (409), recorded.
  const stale = await instance(t, { fingerprint: "0".repeat(64) });
  await assert.rejects(control({ run: stale.blindRun, action: "auto-off", task: stale.taskId, note: "a release the backend does not run" }, { backendOrigin: stale.base }),
    (error: { code?: string; details?: { control: { status: number; answer: { error: string } } } }) => error.code === "CONTROL_REFUSED" && error.details?.control.status === 409
      && /release mismatch/.test(error.details.control.answer.error));
  // The instance's record names another blind run: not this run's instance.
  const record = path.join(e.target, RECORDS, "blind-prepare-record.json");
  await fs.writeFile(record, JSON.stringify({ ...JSON.parse(await fs.readFile(record, "utf8")), blindRun: path.join(e.root, "another-blind") }));
  await assert.rejects(call({}, e.base), (error: { code?: string; message: string }) => error.code === "INSTANCE_UNKNOWN" && /names the blind run/.test(error.message));
  assert.equal(await chainLength(e.blindRun), before, "nothing recorded");
});

// M11a review fix batch 1 (finding idx 17): step 8 of blind-procedure.md section 14 pointed the blind run's programs at the repository's
// .venv, which a program can change (sys.executable -m pip install). Before the fix any existing file was sent and recorded; now the
// interpreter must lie inside the instance, by its real path (a junction out of the instance does not count).
test("M11a review fix 1 control: execution-config sends only an interpreter inside the instance (real paths); one outside it, one reached through a junction that leaves it, or none on disk is refused before anything is sent or recorded", async t => {
  const e = await instance(t);
  const before = await chainLength(e.blindRun);
  const configFile = path.join(e.target, "app-data", "lightweight", "tasks", e.taskId, "service", "execution-config.json");
  const configOf = async () => fs.readFile(configFile, "utf8").then(text => JSON.parse(text).pythonExecutable as string | null, () => "(no execution-config.json)");
  const initial = await configOf();
  const configure = (python: string) => control({ run: e.blindRun, action: "execution-config", task: e.taskId, python, note: "the interpreter of the run's programs" }, { backendOrigin: e.base });
  // Outside the instance, as the repository's .venv is for an instance under output/: refused, nothing sent or recorded.
  const outside = path.join(e.root, "repository", ".venv", "Scripts", "python.exe");
  await fs.mkdir(path.dirname(outside), { recursive: true });
  await fs.writeFile(outside, "not an interpreter");
  await assert.rejects(configure(outside), (error: { code?: string; message: string }) => error.code === "INTERPRETER_OUTSIDE_INSTANCE" && /is not inside the instance/.test(error.message)
    && /never the repository's \.venv\. Nothing was sent or recorded\./.test(error.message));
  // Inside by its written path, outside by its real path: a junction in the instance that leads out of it.
  await fs.symlink(path.join(e.root, "repository", ".venv"), path.join(e.target, "linked-venv"), "junction");
  await assert.rejects(configure(path.join(e.target, "linked-venv", "Scripts", "python.exe")), (error: { code?: string; message: string }) => error.code === "INTERPRETER_OUTSIDE_INSTANCE" && /\(on disk /.test(error.message));
  await assert.rejects(configure(path.join(e.target, ".venv", "Scripts", "missing.exe")), (error: { code?: string; message: string }) => error.code === "INVALID_OPTION" && /cannot be resolved on disk/.test(error.message));
  await fs.mkdir(path.join(e.target, ".venv", "Scripts"), { recursive: true });
  await assert.rejects(configure(path.join(e.target, ".venv", "Scripts")), (error: { code?: string; message: string }) => error.code === "INVALID_OPTION" && /is not a file/.test(error.message));
  assert.equal(await chainLength(e.blindRun), before, "nothing recorded");
  assert.equal(await configOf(), initial, "nothing sent");
  // The instance's own environment: sent, accepted and chained as a configuration input.
  const inside = path.join(e.target, ".venv", "Scripts", "python.exe");
  await fs.writeFile(inside, "an interpreter of the instance (fixture)");
  const accepted = await configure(inside);
  assert.deepEqual([accepted.recorded, accepted.control.method, accepted.control.body, accepted.control.status, accepted.control.accepted], [true, "PUT", { pythonExecutable: inside }, 200, true]);
  assert.equal(await configOf(), inside);
  const run = await harness.loadRun(e.blindRun);
  assert.deepEqual(run.operatorInputs.map((item: any) => [item.kind, item.control.action, item.control.accepted]), [["config", "execution-config", true]]);
});

/** operatorEvents.mjs of the harness under test (null for a harness before review fix batch 9, which has none). */
const operatorEventsModule = async () => import(blindUrl("operatorEvents.mjs")).catch(() => null) as Promise<{
  operatorEventReconciliation(input: { tasksRoot: string | null; since: string | null; chain: unknown[] }): Promise<any>;
  causedBy(call: { action: string; body?: unknown; accepted: boolean | null }, value: Record<string, unknown>): boolean;
} | null>;

test("M11a review fix batch 9 (finding idx 21): a control call's record names the engine's own record of the input and its intent; audit-final reconciles every operator event after the run was made — one made past control (the page's pause) fails operatorInputsRecorded until operator-input --engine-event names it, a second record of an event is refused, and a control command interrupted after its call reached the engine leaves its intent, listed by audit-final and next and chained by the next operator-input with the engine's record of it", async t => {
  const e = await instance(t, { live: true });
  const eventsFile = path.join(e.target, "app-data", "lightweight", "tasks", e.taskId, "run", "events.jsonl");
  const lineOf = async (match: (value: Record<string, unknown>) => boolean, from = 0) => {
    const lines = (await fs.readFile(eventsFile, "utf8")).split("\n").slice(0, -1);
    const index = lines.findIndex((line, at) => at >= from && match(JSON.parse(line)));
    assert.ok(index >= 0, "the engine recorded the event");
    return index + 1;
  };
  const chained = async () => (await harness.loadRun(e.blindRun)).chain;
  const reconciliation = async () => { const final = await harness.auditFinal(e.blindRun, { write: false }); return { final, r: final.operatorInputs.engineReconciliation }; };
  const pageCall = (base: string, task: string) => fetch(`${base}/api/v4/lightweight/tasks/${task}/pause`, { method: "POST", headers: { "X-AutoPhysicist-Release": BACKEND_RELEASE_CONTRACT.fingerprint } });

  // An accepted stop: the record names the engine's user_control stop (the task's line) and the intent written before the call.
  const stopped = await control({ run: e.blindRun, action: "stop", task: e.taskId, note: "stop (fixture)" }, { backendOrigin: e.base });
  const stopLine = await lineOf(value => value.kind === "user_control" && value.control === "stop");
  assert.deepEqual(stopped.control.operatorEvents.map((item: any) => [item.ref, item.kind, item.control]), [[`${e.taskId}#${stopLine}`, "user_control", "stop"]]);
  const stopRecord = (await chained()).at(-1);
  assert.match(stopRecord.control.intent, /^control-intents\/intent-.+\.json$/);
  assert.ok(Object.hasOwn(stopRecord.evidence, stopRecord.control.intent), "the intent is the record's evidence");
  // A refused exit (no technical pause): the engine's rejection of it, recorded with the refused call.
  await assert.rejects(control({ run: e.blindRun, action: "exit", task: e.taskId, exit: "retry_after_check", note: "an exit with no technical pause (fixture)" }, { backendOrigin: e.base }),
    { code: "CONTROL_REFUSED" });
  assert.deepEqual((await chained()).at(-1).control.operatorEvents.map((item: any) => [item.kind, item.checkId, item.origin]), [["rejection", "exit-not-offered", "user"]]);
  let { final, r } = await reconciliation();
  assert.deepEqual([final.mode, final.conditions.operatorInputsRecorded, r.applicable, r.events, r.accounted, r.unrecorded, r.recordedTwice, r.unknownAccounts],
    ["live", true, true, 2, 2, [], [], []]);

  // Past control (the page's Pause, or a hand-written call): the engine records it, the chain does not; audit-final lists it and does not pass.
  assert.equal((await pageCall(e.base, e.taskId)).status, 200);
  const pauseLine = await lineOf(value => value.kind === "user_control" && value.control === "pause");
  ({ final, r } = await reconciliation());
  assert.deepEqual([final.conditions.operatorInputsRecorded, final.passed, r.unrecorded.map((item: any) => [item.ref, item.kind, item.control])],
    [false, false, [[`${e.taskId}#${pauseLine}`, "user_control", "pause"]]]);
  // Names that are not an operator event of this run are refused, nothing chained.
  const length = (await chained()).length;
  const nonOperator = await fs.readFile(eventsFile, "utf8").then(text => text.split("\n").slice(0, -1).findIndex(line => JSON.parse(line).class !== "user_action") + 1);
  const bad: [string[], string, RegExp][] = [
    [["not-a-ref"], "INVALID_OPTION", /is not <lw-id>#<line>/], [[`${e.taskId}#999`], "INVALID_OPTION", /has no complete line 999/],
    [[`${e.taskId}#${pauseLine}`, `${e.taskId}#${pauseLine}`], "INVALID_OPTION", /the same event twice/],
    [[`${e.taskId}#${stopLine}`], "ENGINE_EVENT_RECORDED", new RegExp(`already accounted for by chain record\\(s\\) ${stopRecord.seq}:`)],
  ];
  if (nonOperator > 0) bad.push([[`${e.taskId}#${nonOperator}`], "INVALID_OPTION", /is not an operator event/]);
  for (const [refs, code, pattern] of bad)
    await assert.rejects(harness.recordOperatorInput(e.blindRun, { kind: "pause", note: "fixture", engineEvents: refs }), (error: { code?: string; message: string }) => error.code === code && pattern.test(error.message), refs.join(" "));
  assert.equal((await chained()).length, length, "nothing chained");
  // Recorded afterwards with operator-input --engine-event (the command line): accounted, the condition holds again.
  const cli = await new Promise<{ status: number | null; stdout: string; stderr: string }>(resolve => {
    execFile(process.execPath, [BLIND_CLI, "operator-input", "--run", e.blindRun, "--kind", "pause", "--note", "the page's Pause (fixture), recorded afterwards", "--engine-event", `${e.taskId}#${pauseLine}`],
      { encoding: "utf8", env: cliEnv(), windowsHide: true }, (error, stdout, stderr) => resolve({ status: error ? (typeof error.code === "number" ? error.code : 1) : 0, stdout, stderr }));
  });
  assert.equal(cli.status, 0, cli.stderr);
  assert.deepEqual(JSON.parse(cli.stdout).operatorEvents.map((item: any) => item.ref), [`${e.taskId}#${pauseLine}`]);
  ({ final, r } = await reconciliation());
  assert.deepEqual([final.conditions.operatorInputsRecorded, r.events, r.accounted, r.unrecorded], [true, 3, 3, []]);
  assert.deepEqual(final.operatorInputs.entries.at(-1).operatorEvents.map((item: any) => item.ref), [`${e.taskId}#${pauseLine}`]);

  // A control command interrupted after its call reached the engine and before its record (as a kill after the send leaves it:
  // afterIntent sends the pause itself and ends the command): nothing chained, the intent left.
  const beforeKill = (await chained()).length;
  await assert.rejects(control({ run: e.blindRun, action: "pause", task: e.taskId, note: "pause, interrupted (fixture)" }, { backendOrigin: e.base, afterIntent: async () => {
    assert.equal((await pageCall(e.base, e.taskId)).status, 200);
    throw Object.assign(new Error("killed after the call (fixture)"), { code: "KILLED_FIXTURE" });
  } }), { code: "KILLED_FIXTURE" });
  assert.equal((await chained()).length, beforeKill, "nothing chained");
  const [left] = (await harness.status(e.blindRun)).controlIntentsLeft;
  assert.match(left, /^control-intents\/intent-.+\.json$/);
  const secondPause = await lineOf(value => value.kind === "user_control" && value.control === "pause", pauseLine);
  assert.deepEqual((await harness.next(e.blindRun)).actions.filter((item: any) => item.action === "check_control").map((item: any) => item.intents), [[left]]);
  ({ final, r } = await reconciliation());
  assert.deepEqual([final.conditions.noUnchainedRecords, final.unchainedRecords.controlIntents, final.conditions.operatorInputsRecorded, r.unrecorded.map((item: any) => item.ref)],
    [false, [left], false, [`${e.taskId}#${secondPause}`]]);
  // The next operator-input chains the intent first, as the input it was (outcome unknown), with the engine's record of it.
  const repair = await harness.recordOperatorInput(e.blindRun, { kind: "repair", note: "the pause control was interrupted after its call; the task is paused (fixture)" });
  assert.deepEqual(repair.completedInterrupted.map((item: any) => [item.intent, item.action, item.operatorEvents.map((event: any) => event.ref)]), [[left, "pause", [`${e.taskId}#${secondPause}`]]]);
  const completion = (await chained()).find((record: any) => record.control?.intent === left);
  assert.deepEqual([completion.inputKind, completion.note, completion.control.interrupted, completion.control.accepted, completion.control.status, Object.hasOwn(completion.evidence, left)],
    ["pause", "pause, interrupted (fixture)", true, null, null, true]);
  ({ final, r } = await reconciliation());
  assert.deepEqual([final.conditions.noUnchainedRecords, final.conditions.operatorInputsRecorded, r.events, r.accounted, (await harness.status(e.blindRun)).controlIntentsLeft],
    [true, true, 4, 4, undefined]);
  // An offline run (a self-test's generator stops its task itself): listed, not a condition.
  const offline = await instance(t);
  assert.equal((await pageCall(offline.base, offline.taskId)).status, 200);
  const offlineFinal = await harness.auditFinal(offline.blindRun, { write: false });
  assert.deepEqual([offlineFinal.mode, offlineFinal.operatorInputs.engineReconciliation.unrecorded.length, offlineFinal.conditions.operatorInputsRecorded], ["offline", 1, true]);
});

test("M11a review fix batch 9 (finding idx 21): operatorEventReconciliation on synthetic records — only operator events count (class user_action, no origin or origin user; not the Auto runner's rejection, not a line being appended), those before the run was made are an earlier instance's; each must be accounted for exactly once, and an account naming a line that is not there, not an operator event or changed is named; causedBy ties a control call to its own event or the engine's rejection of it", async t => {
  const events = await operatorEventsModule();
  if (!events) assert.fail("the harness under test has no operatorEvents.mjs (the harness before review fix batch 9)");
  const root = await tempDirectory(t);
  const tasksRoot = path.join(root, "tasks");
  const task = "lw-00000000-0000-4000-8000-000000000001", other = "lw-00000000-0000-4000-8000-000000000002";
  const since = "2026-09-30T10:00:00.000Z", before = "2026-09-30T09:00:00.000Z", after = "2026-09-30T11:00:00.000Z";
  const lines = [
    { at: before, kind: "user_control", class: "user_action", control: "stop" },
    { at: after, kind: "technical_pause", class: "technical_condition", cause: "call_outcome_unknown" },
    { at: after, kind: "rejection", class: "user_action", origin: "auto", checkId: "duplicate-advance" },
    { at: after, kind: "user_control", class: "user_action", control: "pause" },
    { at: after, kind: "exit", class: "user_action", exitId: "retry_after_check" },
    { at: after, kind: "redo", class: "user_action", origin: "user", redoId: "redo-1" },
  ].map(value => JSON.stringify(value));
  await fs.mkdir(path.join(tasksRoot, task, "run"), { recursive: true });
  await fs.mkdir(path.join(tasksRoot, other, "run"), { recursive: true });
  // Line 7 is not JSON; the last line has no newline yet (being appended): not counted.
  await fs.writeFile(path.join(tasksRoot, task, "run", "events.jsonl"), `${lines.join("\n")}\nnot json\n${JSON.stringify({ at: after, kind: "user_control", class: "user_action", control: "resume" })}`);
  await fs.writeFile(path.join(tasksRoot, other, "run", "events.jsonl"), `${JSON.stringify({ at: after, kind: "external_edit", class: "user_action", path: "notes/research-note.md" })}\n`);
  const sha = (text: string) => createHash("sha256").update(Buffer.from(text, "utf8")).digest("hex");
  const account = (line: number, text = lines[line - 1]) => ({ ref: `${task}#${line}`, lineSha256: sha(text) });
  const chain = [
    { kind: "operator_input", seq: 1, control: { operatorEvents: [account(4)] } },
    { kind: "operator_input", seq: 2, operatorEvents: [account(5)] },
    { kind: "operator_input", seq: 3, control: { operatorEvents: [account(5)] } },
    { kind: "operator_input", seq: 4, operatorEvents: [account(2)] },
    { kind: "operator_input", seq: 5, operatorEvents: [{ ref: `${task}#99`, lineSha256: "0".repeat(64) }] },
    { kind: "operator_input", seq: 6, operatorEvents: [account(1)] },
    { kind: "epoch", seq: 7, operatorEvents: [account(6)] },
  ];
  const result = await events.operatorEventReconciliation({ tasksRoot, since, chain });
  assert.deepEqual([result.applicable, result.tasks, result.events, result.accounted, result.matched], [true, 2, 4, 2, false]);
  assert.deepEqual(result.unrecorded.map((item: any) => [item.ref, item.kind]), [[`${task}#6`, "redo"], [`${other}#1`, "external_edit"]], "a record that is not an operator input accounts for nothing");
  assert.deepEqual(result.recordedTwice, [{ ref: `${task}#5`, records: [2, 3] }]);
  assert.deepEqual(result.unknownAccounts.map((item: any) => [item.ref, item.records, item.problem]), [
    [`${task}#2`, [4], "the line is not an operator event"], [`${task}#99`, [5], "no such line in the task's run/events.jsonl (the record was shortened, or the task is gone)"],
    [`${task}#1`, [6], "the event is from before the run was made"]]);
  assert.deepEqual(result.unreadableLines, [{ task, lines: [7] }]);
  // A changed line: its account no longer holds.
  const changed = await events.operatorEventReconciliation({ tasksRoot, since, chain: [{ kind: "operator_input", seq: 1, control: { operatorEvents: [account(4, "another text")] } }] });
  assert.deepEqual(changed.unknownAccounts.map((item: any) => item.problem), ["the line's text is not the one recorded (the engine's record was changed)"]);
  assert.deepEqual(await events.operatorEventReconciliation({ tasksRoot: null, since, chain }), { applicable: false, reason: "the run names no engine tasks root", matched: true });
  // causedBy: an accepted call its own event (an exit also a rejection written after its 202), a refused one only the rejection, one of unknown outcome either.
  const own = { kind: "user_control", class: "user_action", control: "stop" }, rejected = { kind: "rejection", class: "user_action", origin: "user", checkId: "exit-not-offered" };
  const exitEvent = { kind: "exit", class: "user_action", exitId: "retry_after_check" }, byAuto = { ...rejected, origin: "auto" };
  const caused = (call: { action: string; body?: unknown; accepted: boolean | null }, value: Record<string, unknown>) => events.causedBy(call, value);
  assert.deepEqual([
    caused({ action: "stop", accepted: true }, own), caused({ action: "stop", accepted: true }, rejected), caused({ action: "stop", accepted: false }, own),
    caused({ action: "stop", accepted: false }, rejected), caused({ action: "stop", accepted: null }, rejected), caused({ action: "pause", accepted: true }, own),
    caused({ action: "exit", body: { exitId: "retry_after_check" }, accepted: true }, exitEvent), caused({ action: "exit", body: { exitId: "retry" }, accepted: true }, exitEvent),
    caused({ action: "exit", body: { exitId: "retry" }, accepted: true }, rejected), caused({ action: "auto-on", accepted: true }, rejected), caused({ action: "stop", accepted: null }, byAuto),
  ], [true, false, false, true, true, false, true, false, true, false, false]);
});

// M11a review fix batch 10 (finding idx 15): the command sends the call and then chains it; before, an append that failed (the chain file
// taken by a command that bypassed the run lock: CHAIN_RACE; a disk error) went out as it was: nothing said that the call had reached the
// instance, and CHAIN_RACE's advice (run the same command again) sent the call a second time while the first, effective one stayed without
// a record. Each case failed against the harness before this batch (AP_BLIND_HARNESS_UNDER_TEST: CHAIN_RACE / ENOSPC, no outcome record).
test("M11a review fix batch 10 (finding idx 15): a control whose call was sent and whose chain append failed says so (CONTROL_NOT_CHAINED: sent, the status, not to run it again), leaves its answer beside its intent, which status, next and audit-final list and the next operator-input or control chains with that answer; one whose intent another command chained meanwhile names that record (CONTROL_CHAIN_FAILED)", async t => {
  const e = await instance(t, { live: true });
  const chained = async () => (await harness.loadRun(e.blindRun)).chain;
  const lock = path.join(e.blindRun, "lock");
  const eventsFile = path.join(e.target, "app-data", "lightweight", "tasks", e.taskId, "run", "events.jsonl");
  const stopLine = async () => (await fs.readFile(eventsFile, "utf8")).split("\n").slice(0, -1).findIndex(line => { const value = JSON.parse(line); return value.kind === "user_control" && value.control === "stop"; }) + 1;

  // (a) CHAIN_RACE: while the command holds the run lock, a command that bypassed it (the lock file removed) begins an epoch, taking the
  // chain record the control's append then finds taken. The stop was sent and accepted.
  const before = (await chained()).length;
  let raced: any = null;
  await assert.rejects(control({ run: e.blindRun, action: "stop", task: e.taskId, note: "stop (fixture, its append races)" }, { backendOrigin: e.base, afterIntent: async () => {
    await fs.rm(lock);
    await harness.beginEpoch(e.blindRun, { label: "a coordinator that bypassed the run lock (fixture)" });
  } }), (error: any) => { raced = error; return true; });
  assert.equal(raced.code, "CONTROL_NOT_CHAINED", `${raced.code}: ${raced.message}`);
  assert.match(raced.message, /^POST \/api\/v4\/lightweight\/tasks\/lw-[0-9a-f-]+\/stop was sent and was answered with status 200 \(accepted by the instance\), but its operator input was not chained: the chain append failed \(CHAIN_RACE: /);
  assert.match(raced.message, /Do not run the same command again: it would send the call a second time\./);
  assert.match(raced.message, /the run lock was broken or bypassed/);
  assert.deepEqual([raced.details.sent, raced.details.chained, raced.details.status, raced.details.accepted, raced.details.cause.code], [true, null, 200, true, "CHAIN_RACE"]);
  assert.match(raced.details.intent, /^control-intents\/intent-.+\.json$/);
  assert.equal(raced.details.outcome, raced.details.intent.replace("control-intents/intent-", "control-intents/outcome-"));
  assert.equal((await chained()).length, before + 1, "only the other command's record");
  // status, next and audit-final list it; the engine's stop event is not accounted for yet.
  const status = await harness.status(e.blindRun);
  assert.deepEqual([status.controlIntentsLeft, status.controlIntentsAnswered], [[raced.details.intent], [raced.details.outcome]]);
  assert.deepEqual((await harness.next(e.blindRun)).actions.filter((item: any) => item.action === "check_control").map((item: any) => [item.intents, item.answered]), [[[raced.details.intent], [raced.details.outcome]]]);
  let final = await harness.auditFinal(e.blindRun, { write: false });
  assert.deepEqual([final.unchainedRecords.controlIntents, final.conditions.operatorInputsRecorded], [[raced.details.intent], false]);
  // The next operator-input chains it first, with the answer the command read (not "unknown"), and the engine's stop event.
  const recorded = await harness.recordOperatorInput(e.blindRun, { kind: "repair", note: "the stop control's append raced (fixture)" });
  assert.deepEqual(recorded.completedInterrupted.map((item: any) => [item.intent, item.outcomeRecord, item.action, item.status, item.accepted, item.operatorEvents.map((event: any) => event.ref)]),
    [[raced.details.intent, raced.details.outcome, "stop", 200, true, [`${e.taskId}#${await stopLine()}`]]]);
  const late = (await chained()).find((record: any) => record.control?.intent === raced.details.intent);
  assert.deepEqual([late.inputKind, late.note, late.control.chainedLate, late.control.status, late.control.accepted, late.control.interrupted, Object.keys(late.evidence).sort()],
    ["stop", "stop (fixture, its append races)", true, 200, true, undefined, [raced.details.intent, raced.details.outcome].sort()]);
  final = await harness.auditFinal(e.blindRun, { write: false });
  assert.deepEqual([final.conditions.noUnchainedRecords, final.conditions.operatorInputsRecorded, (await harness.status(e.blindRun)).controlIntentsLeft], [true, true, undefined]);

  // (b) Another command chained the intent while the call was in flight (an operator-input that bypassed the lock completes left
  // intents): the input is recorded, as interrupted; the command names that record and the answer it read, and leaves nothing.
  let named: any = null;
  await assert.rejects(control({ run: e.blindRun, action: "boundary", task: e.taskId, stage: "reference_intake", note: "boundary (fixture, chained meanwhile)" }, { backendOrigin: e.base, afterIntent: async () => {
    await fs.rm(lock);
    await harness.recordOperatorInput(e.blindRun, { kind: "other", note: "an input recorded by a command that bypassed the lock (fixture)" });
  } }), (error: any) => { named = error; return true; });
  assert.equal(named.code, "CONTROL_CHAIN_FAILED", `${named.code}: ${named.message}`);
  const interrupted = (await chained()).find((record: any) => record.control?.intent === named.details.intent);
  assert.equal(interrupted.control.interrupted, true);
  assert.match(named.message, new RegExp(`was sent and was answered with status 200 \\(accepted by the instance\\)\\. Its operator input is chained as record ${interrupted.seq} by another command that ran meanwhile, as interrupted with its outcome unknown`));
  assert.deepEqual([named.details.chained, named.details.status, (await harness.status(e.blindRun)).controlIntentsLeft], [interrupted.seq, 200, undefined]);

  // (c) A disk error on the chain record (the staging file cannot be created): the same, with ENOSPC; the next control chains it first.
  const promises = fs as unknown as { open: (...args: unknown[]) => Promise<unknown> };
  const open = promises.open;
  let armed = false;
  promises.open = (async (...args: unknown[]) => {
    if (armed && args[1] === "wx" && String(args[0]).startsWith(path.join(e.blindRun, "chain") + path.sep))
      throw Object.assign(new Error(`ENOSPC: no space left on device, open '${String(args[0])}' (fixture)`), { code: "ENOSPC" });
    return open.apply(fs, args);
  });
  let full: any = null;
  try {
    await assert.rejects(control({ run: e.blindRun, action: "auto-off", task: e.taskId, note: "Auto off (fixture, the disk is full)" }, { backendOrigin: e.base, afterIntent: async () => { armed = true; } }),
      (error: any) => { full = error; return true; });
  } finally { promises.open = open; }
  assert.equal(full.code, "CONTROL_NOT_CHAINED", `${full.code}: ${full.message}`);
  assert.match(full.message, /\/auto was sent and was answered with status 200 \(accepted by the instance\), but its operator input was not chained: the chain append failed \(ENOSPC: /);
  assert.doesNotMatch(full.message, /bypassed/);
  const next = await control({ run: e.blindRun, action: "boundary", task: e.taskId, stage: "none", note: "boundary off (fixture)" }, { backendOrigin: e.base });
  assert.deepEqual(next.completedInterrupted.map((item: any) => [item.intent, item.action, item.status, item.accepted]), [[full.details.intent, "auto-off", 200, true]]);
  final = await harness.auditFinal(e.blindRun, { write: false });
  assert.deepEqual([final.conditions.noUnchainedRecords, final.conditions.operatorInputsRecorded, final.operatorInputs.entries.filter((item: any) => item.control?.chainedLate).map((item: any) => item.control.action)],
    [true, true, ["stop", "auto-off"]]);
});

// M12b preparation part A (coordinator ruling E2 (a); design M12b section 1.2 items 2 and 3): the exit adjust_budget carries the budget values
// the operator gives (--request-limit, --cost-limit, --time-limit-ms, --reserve-requests, --reserve-cost, --reserve-time-ms; "none" for none), so
// a hard_budget pause is left through the harness, its intent written before the call and chained with it. Each case failed against the
// harness of ffa2acd (AP_BLIND_HARNESS_UNDER_TEST): it sent {exitId} alone and blind.mjs dropped the options it did not pass on.
const BUDGET_KEYS = ["requestLimit", "costLimit", "timeLimitMs", "writingReserveRequests", "writingReserveCost", "writingReserveTimeMs"];
const intentsOf = async (runDir: string) => (await fs.readdir(path.join(runDir, "control-intents")).catch(() => [] as string[])).sort();
const runCli = (args: string[]) => new Promise<{ status: number | null; stdout: string; stderr: string }>(resolve => {
  execFile(process.execPath, [BLIND_CLI, ...args], { encoding: "utf8", env: cliEnv(), windowsHide: true },
    (error, stdout, stderr) => resolve({ status: error ? (typeof error.code === "number" ? error.code : 1) : 0, stdout, stderr }));
});

test("M12b part A (E2 (a)): exit adjust_budget sends exactly the budget values given ('none' as null, integers and a decimal cost as numbers) and chains them with the call, its intent and the answer's budget values; the instance refuses it here (no technical pause), which is recorded as refused", async t => {
  const e = await instance(t);
  const exit = (values: Record<string, string>, note: string) => control({ run: e.blindRun, action: "exit", task: e.taskId, exit: "adjust_budget", note, ...values }, { backendOrigin: e.base });
  let refused: any = null;
  await assert.rejects(exit({ "request-limit": "none", "cost-limit": "1.25", "reserve-time-ms": "60000" }, "adjust the budget (fixture: no pause)"), (error: any) => { refused = error; return error.code === "CONTROL_REFUSED"; });
  const recorded = refused.details.control;
  assert.deepEqual([recorded.method, recorded.path, recorded.body, recorded.status, recorded.accepted],
    ["POST", `/api/v4/lightweight/tasks/${e.taskId}/exit`, { exitId: "adjust_budget", requestLimit: null, costLimit: 1.25, writingReserveTimeMs: 60_000 }, 409, false]);
  assert.deepEqual(Object.keys(recorded.body), ["exitId", "requestLimit", "costLimit", "writingReserveTimeMs"], "only the keys given, after the exit id");
  // The answer's budget values (the task view's run configuration): none set on a new task.
  assert.deepEqual(recorded.answer.budget, Object.fromEntries(BUDGET_KEYS.map(key => [key, null])));
  // The chain record and the intent written before the call carry the same body.
  const run = await harness.loadRun(e.blindRun);
  const record = run.chain.at(-1);
  assert.deepEqual([record.kind, record.inputKind, record.control.action, record.control.body], ["operator_input", "exit", "exit", recorded.body]);
  const intent = JSON.parse(await fs.readFile(path.join(e.blindRun, record.control.intent), "utf8"));
  assert.deepEqual([intent.kind, intent.call.body, Object.hasOwn(record.evidence, record.control.intent)], ["exit", recorded.body, true]);
  // The engine refused it as an exit not offered (its own rejection, origin user), which the record names.
  assert.deepEqual(recorded.operatorEvents.map((item: any) => [item.kind, item.checkId, item.origin]), [["rejection", "exit-not-offered", "user"]]);
  // Each value alone and every one together: the body carries exactly those given, in the order of the options.
  await assert.rejects(exit({ "reserve-requests": "3" }, "one value (fixture)"), { code: "CONTROL_REFUSED" });
  await assert.rejects(exit({ "reserve-cost": "none", "time-limit-ms": "0", "request-limit": "46", "cost-limit": "0.5", "reserve-requests": "none", "reserve-time-ms": "none" }, "every value (fixture)"),
    { code: "CONTROL_REFUSED" });
  const bodies = (await harness.loadRun(e.blindRun)).operatorInputs.slice(-2).map((item: any) => item.control.body);
  assert.deepEqual(bodies, [{ exitId: "adjust_budget", writingReserveRequests: 3 },
    { exitId: "adjust_budget", requestLimit: 46, costLimit: 0.5, timeLimitMs: 0, writingReserveRequests: null, writingReserveCost: null, writingReserveTimeMs: null }]);
  // Another exit is unchanged: its id, and a model when one is named.
  await assert.rejects(control({ run: e.blindRun, action: "exit", task: e.taskId, exit: "retry_with_larger_model", model: "blind-relay/another-model", note: "fixture" }, { backendOrigin: e.base }),
    { code: "CONTROL_REFUSED" });
  assert.deepEqual((await harness.loadRun(e.blindRun)).operatorInputs.at(-1).control.body, { exitId: "retry_with_larger_model", modelId: "blind-relay/another-model" });
});

// The misuses of the budget values: 7 named cases and 36 value forms (option × value). Review fix batch 3 (finding idx 7) moved the list out of
// the test below, unchanged, so that the test of batch 3 at the end of this file checks the same cases against a run that does not load.
function budgetMisuseCases(): [string, Record<string, unknown>, RegExp][] {
  const cases: [string, Record<string, unknown>, RegExp][] = [
    ["a budget value with another action", { action: "boundary", stage: "reference_intake", "request-limit": "none" }, /--request-limit is taken only with --action exit --exit adjust_budget \(not with --action boundary\)/],
    ["budget values with auto-on", { action: "auto-on", "cost-limit": "1", "reserve-cost": "none" }, /--cost-limit, --reserve-cost are taken only with --action exit --exit adjust_budget/],
    ["a budget value with another exit", { action: "exit", exit: "retry_after_check", "time-limit-ms": "1000" }, /--time-limit-ms is taken only with --action exit --exit adjust_budget \(not with --exit retry_after_check\)/],
    ["a budget value with continue_with_limitation", { action: "exit", exit: "continue_with_limitation", "reserve-requests": "1" }, /not with --exit continue_with_limitation/],
    ["adjust_budget without a budget value", { action: "exit", exit: "adjust_budget" }, /--exit adjust_budget needs at least one of --request-limit, --cost-limit, --time-limit-ms, --reserve-requests, --reserve-cost, --reserve-time-ms/],
    ["adjust_budget with --model", { action: "exit", exit: "adjust_budget", model: "blind-relay/claude-opus-5-5-plan", "request-limit": "none" }, /--model is not taken with --exit adjust_budget/],
    ["an option control does not take", { action: "pause", requestLimit: "1" }, /control does not take --requestLimit/],
  ];
  const badValue = (option: string, value: string): [string, Record<string, unknown>, RegExp] =>
    [`--${option} ${JSON.stringify(value)}`, { action: "exit", exit: "adjust_budget", [option]: value }, new RegExp(`--${option} must be a non-negative (?:integer|number) written in digits`)];
  for (const value of ["-1", "1.5", "1e3", "abc", "", " 1", "1 ", "0x10", "+1", "9007199254740993", "NONE", "null", "1,000"]) cases.push(badValue("request-limit", value));
  for (const value of ["1.0", "-5", "5s"]) cases.push(badValue("time-limit-ms", value), badValue("reserve-time-ms", value));
  for (const value of ["1.", ".5", "-0.5", "1,5", "NaN", "Infinity", "1e-3", "0.5.1"]) cases.push(badValue("cost-limit", value), badValue("reserve-cost", value));
  cases.push(badValue("reserve-requests", "2.0"));
  return cases;
}

test("M12b part A (E2 (a)): every misuse of the budget values is INVALID_OPTION before anything is written, sent or recorded — with another action or exit, adjust_budget without one or with --model, a value of another form, an option control does not take", async t => {
  const e = await instance(t);
  // A backend on which nothing listens: a check made after the backend's would be BACKEND_UNREACHABLE, so INVALID_OPTION shows it came first.
  const unreachable = `http://127.0.0.1:${await closedPort()}`;
  const eventsFile = path.join(e.target, "app-data", "lightweight", "tasks", e.taskId, "run", "events.jsonl");
  const eventsBefore = await fs.readFile(eventsFile, "utf8").catch(() => "");
  const before = { chain: await chainLength(e.blindRun), intents: await intentsOf(e.blindRun) };
  const cases = budgetMisuseCases();
  for (const [what, options, pattern] of cases)
    await assert.rejects(control({ run: e.blindRun, task: e.taskId, note: "fixture", ...options }, { backendOrigin: unreachable }),
      (error: { code?: string; message: string }) => {
        assert.equal(error.code, "INVALID_OPTION", `${what}: ${error.code} ${error.message}`);
        assert.match(error.message, pattern, what);
        assert.match(error.message, /Nothing was written, sent or recorded\./, what);
        return true;
      });
  assert.deepEqual({ chain: await chainLength(e.blindRun), intents: await intentsOf(e.blindRun) }, before, "nothing chained, no intent written");
  assert.equal(await fs.readFile(eventsFile, "utf8").catch(() => ""), eventsBefore, "nothing reached the engine");
  // The values that are taken: digits, a decimal cost, none for each.
  const taken = await import(blindUrl("control.mjs")) as { budgetValues(options: Record<string, unknown>): Record<string, number | null> };
  assert.deepEqual(taken.budgetValues({ "request-limit": "0", "cost-limit": "12.50", "time-limit-ms": "3600000", "reserve-requests": "none", "reserve-cost": "007", "reserve-time-ms": "none" }),
    { requestLimit: 0, costLimit: 12.5, timeLimitMs: 3_600_000, writingReserveRequests: null, writingReserveCost: 7, writingReserveTimeMs: null });
});

test("M12b part A (E2 (a)): blind.mjs control passes every option control takes on (the budget values among them) and refuses any other with INVALID_OPTION — a switch, a repeatable option, an option of another command, a misspelling — before anything is written, sent or recorded", async t => {
  const e = await instance(t);
  const base = ["control", "--run", e.blindRun, "--task", e.taskId, "--note", "from the command line (fixture)"];
  // Forwarded: the exit adjust_budget with three values (the instance refuses it here, with no technical pause: exit 1, CONTROL_REFUSED).
  const sent = await runCli([...base, "--action", "exit", "--exit", "adjust_budget", "--request-limit", "none", "--reserve-cost", "0.25", "--time-limit-ms=7200000"]);
  assert.equal(sent.status, 1, sent.stderr);
  const stopped = JSON.parse(sent.stderr);
  assert.deepEqual([stopped.code, stopped.details.control.body], ["CONTROL_REFUSED", { exitId: "adjust_budget", requestLimit: null, timeLimitMs: 7_200_000, writingReserveCost: 0.25 }]);
  assert.deepEqual((await harness.loadRun(e.blindRun)).operatorInputs.at(-1).control.body, stopped.details.control.body, "chained as sent");
  // The checks of control reach the command line too.
  const misuse = await runCli([...base, "--action", "boundary", "--stage", "reference_intake", "--request-limit", "none"]);
  assert.deepEqual([misuse.status, JSON.parse(misuse.stderr).code], [1, "INVALID_OPTION"]);
  assert.match(JSON.parse(misuse.stderr).error, /--request-limit is taken only with --action exit --exit adjust_budget/);
  // Every other option is refused, nothing written: before, each was dropped without a word and the call was sent without it.
  const eventsFile = path.join(e.target, "app-data", "lightweight", "tasks", e.taskId, "run", "events.jsonl");
  const before = { chain: await chainLength(e.blindRun), intents: await intentsOf(e.blindRun), events: await fs.readFile(eventsFile, "utf8").catch(() => "") };
  for (const extra of [["--bogus", "1"], ["--takeover"], ["--transcripts", e.root], ["--epoch", "1"], ["--reason", "x"], ["--requestlimit", "1"], ["--reserve-request", "1"]]) {
    const result = await runCli([...base, "--action", "pause", ...extra]);
    assert.equal(result.status, 1, `${extra.join(" ")}: ${result.stdout}`);
    const error = JSON.parse(result.stderr);
    assert.equal(error.code, "INVALID_OPTION", `${extra.join(" ")}: ${result.stderr}`);
    assert.ok(error.error.startsWith(`control does not take ${extra[0]}; it takes --run, --action, --task, --note, --stage, --exit, --model, --python, --req, --request-limit, `), `${extra.join(" ")}: ${error.error}`);
    assert.match(error.error, /Nothing was written, sent or recorded\.$/);
  }
  assert.deepEqual({ chain: await chainLength(e.blindRun), intents: await intentsOf(e.blindRun), events: await fs.readFile(eventsFile, "utf8").catch(() => "") }, before,
    "nothing chained, no intent written, no pause reached the engine");
});

// M12b preparation part A, review fix batch 1 (finding idx 0): the check above refused only options control does not know. One it knows but
// the action does not use was let through and dropped: the call was sent and chained without it (auto-on --model sent { enabled: true }, and
// the model the operator named was not written back). Each case failed before the fix (the library calls reached the backend:
// BACKEND_UNREACHABLE instead of INVALID_OPTION; the command-line calls were sent and chained).
const TAKES_COMMON = "--run, --action, --task, --note, --req";
const TAKES_STAGE = "--run, --action, --task, --note, --stage, --req";
const TAKES_EXIT = "--run, --action, --task, --note, --exit, --model, --req, --request-limit, --cost-limit, --time-limit-ms, --reserve-requests, --reserve-cost, --reserve-time-ms";
const TAKES = { stop: TAKES_COMMON, resume: TAKES_COMMON, pause: TAKES_COMMON, "auto-on": TAKES_COMMON, "auto-off": TAKES_COMMON, boundary: TAKES_STAGE, exit: TAKES_EXIT,
  archive: TAKES_COMMON, restore: TAKES_COMMON, regenerate: TAKES_STAGE, "execution-config": "--run, --action, --task, --note, --python, --req" } as Record<string, string>;
const notTaken = (action: string, options: string[]) => `--action ${action} does not take ${options.map(option => `--${option}`).join(", ")}: the call it sends would not carry `
  + `${options.length > 1 ? "them" : "it"}. It takes ${TAKES[action]}. Nothing was written, sent or recorded.`;
// The pairings of an action with an option it does not take (and the options refused). Review fix batch 3 (finding idx 7) moved the list out of
// the test below, unchanged, for the test of batch 3 at the end of this file.
const NOT_TAKEN_PYTHON = path.resolve("fixture", "python.exe");
const NOT_TAKEN_CASES: [Record<string, unknown>, string[]][] = [
  [{ action: "stop", model: "blind-relay/x" }, ["model"]],
  [{ action: "auto-on", model: "blind-relay/x" }, ["model"]],
  [{ action: "auto-off", model: "blind-relay/x" }, ["model"]],
  [{ action: "exit", exit: "retry_after_check", python: NOT_TAKEN_PYTHON }, ["python"]],
  [{ action: "exit", exit: "adjust_budget", "request-limit": "none", stage: "evidence_synthesis" }, ["stage"]],
  [{ action: "pause", exit: "adjust_budget" }, ["exit"]],
  [{ action: "resume", stage: "none" }, ["stage"]],
  [{ action: "archive", python: NOT_TAKEN_PYTHON }, ["python"]],
  [{ action: "restore", exit: "retry_after_check" }, ["exit"]],
  [{ action: "boundary", stage: "reference_intake", python: NOT_TAKEN_PYTHON, model: "blind-relay/x" }, ["python", "model"]],
  [{ action: "regenerate", stage: "reference_intake", exit: "retry_after_check" }, ["exit"]],
  [{ action: "execution-config", python: NOT_TAKEN_PYTHON, stage: "reference_intake", req: "req-0001" }, ["stage"]],
];

test("M12b part A review fix 1 (finding idx 0): an option control knows that the action does not take is INVALID_OPTION before anything is written, sent or recorded — --model with stop, auto-on or auto-off, --python with exit, --stage with exit adjust_budget, --exit with pause, and every other such pairing; each action still takes its own options", async t => {
  const e = await instance(t);
  const unreachable = `http://127.0.0.1:${await closedPort()}`;
  const eventsFile = path.join(e.target, "app-data", "lightweight", "tasks", e.taskId, "run", "events.jsonl");
  const state = async () => ({ chain: await chainLength(e.blindRun), intents: await intentsOf(e.blindRun), events: await fs.readFile(eventsFile, "utf8").catch(() => "") });
  const before = await state();
  const { optionsTaken } = await import(blindUrl("control.mjs")) as { optionsTaken?(action: string): string[] };
  assert.equal(typeof optionsTaken, "function", "control.mjs says what each action takes");
  assert.deepEqual(Object.fromEntries(Object.keys(TAKES).map(action => [action, optionsTaken!(action).map(option => `--${option}`).join(", ")])), TAKES, "what each action takes");
  const python = NOT_TAKEN_PYTHON, cases = NOT_TAKEN_CASES;
  for (const [options, refused] of cases)
    await assert.rejects(control({ run: e.blindRun, task: e.taskId, note: "fixture", ...options }, { backendOrigin: unreachable }), (error: { code?: string; message: string }) => {
      assert.deepEqual([error.code, error.message], ["INVALID_OPTION", notTaken(options.action as string, refused)], JSON.stringify(options));
      return true;
    });
  assert.deepEqual(await state(), before, "nothing chained, no intent written, nothing reached the engine");
  // Each action with its own options (and --req) passes every option check: it reaches the backend, here one on which nothing listens.
  const inside = path.join(e.target, ".venv", "Scripts", "python.exe");
  await fs.mkdir(path.dirname(inside), { recursive: true });
  await fs.writeFile(inside, "an interpreter of the instance (fixture)");
  const own: Record<string, Record<string, unknown>> = { boundary: { stage: "none" }, regenerate: { stage: "reference_intake" }, exit: { exit: "retry_with_larger_model", model: "blind-relay/x" },
    "execution-config": { python: inside } };
  for (const action of Object.keys(TAKES))
    await assert.rejects(control({ run: e.blindRun, task: e.taskId, note: "fixture", action, req: "req-0001", ...(own[action] ?? {}) }, { backendOrigin: unreachable }), { code: "BACKEND_UNREACHABLE" }, action);
  assert.deepEqual(await state(), before, "nothing chained, no intent written, nothing reached the engine");
  // From the command line (the instance's own backend, which answers): the five pairings of the finding are refused, nothing sent.
  const base = ["control", "--run", e.blindRun, "--task", e.taskId, "--note", "from the command line (fixture)"];
  for (const [extra, action, refused] of [[["--action", "stop", "--model", "blind-relay/x"], "stop", ["model"]], [["--action", "auto-on", "--model", "blind-relay/x"], "auto-on", ["model"]],
    [["--action", "exit", "--exit", "retry_after_check", "--python", python], "exit", ["python"]],
    [["--action", "exit", "--exit", "adjust_budget", "--request-limit", "none", "--stage", "evidence_synthesis"], "exit", ["stage"]],
    [["--action", "pause", "--exit", "adjust_budget"], "pause", ["exit"]]] as [string[], string, string[]][]) {
    const result = await runCli([...base, ...extra]);
    assert.equal(result.status, 1, `${extra.join(" ")}: ${result.stdout}`);
    const error = JSON.parse(result.stderr);
    assert.deepEqual([error.code, error.error], ["INVALID_OPTION", notTaken(action, refused)], extra.join(" "));
  }
  assert.deepEqual(await state(), before, "nothing chained, no intent written, nothing reached the engine");
});

// M12b preparation part A, review fix batch 2 (finding idx 3, the rest of its suggested fix: "restrict --model to the exits that use it"):
// after batch 1, --model still went with every exit but adjust_budget. The service passes an exit's modelId on to the engine (service.ts exit),
// and the engine reads it only for retry_after_config_change and retry_with_larger_model (engine.ts applyExit), so exit continue_with_limitation
// --model <id> was sent and chained with the model in its body, and the model was not applied. This test failed before the fix (the library
// calls reached the backend: BACKEND_UNREACHABLE instead of INVALID_OPTION; the command-line call was sent, refused by the engine as an exit not
// offered, and chained).
const modelNotTaken = (exit: string) => "--model is taken only with --exit retry_after_config_change or --exit retry_with_larger_model (the exits whose engine code reads the model); "
  + `with --exit ${exit} the call would carry it and the engine would not apply it. Nothing was written, sent or recorded.`;

test("M12b part A review fix 2 (finding idx 3): --model is taken only with the exits whose engine reads it (retry_after_config_change, retry_with_larger_model); with every other exit of the engine it is INVALID_OPTION before anything is written, sent or recorded, from the library and the command line", async t => {
  const { MODEL_EXITS } = await import(blindUrl("control.mjs")) as { MODEL_EXITS?: readonly string[] };
  assert.deepEqual(MODEL_EXITS, ["retry_after_config_change", "retry_with_larger_model"], "control.mjs names the exits that take --model");
  // Derived from the engine: both are exits of a technical pause, and of the exit code (executeExit, exitLocked, applyExit) only applyExit's
  // case of these two reads the model.
  const engineExits = [...new Set(Object.values(TECHNICAL_PAUSE_EXITS).flat() as string[])];
  for (const exit of MODEL_EXITS!) assert.ok(engineExits.includes(exit), `${exit} is an exit of the engine`);
  const engineText = await fs.readFile(path.join(REPOSITORY, "server", "src", "lightweight", "engine.ts"), "utf8");
  const from = engineText.indexOf("  async executeExit("), applyExit = engineText.indexOf("  private async applyExit(", from);
  assert.ok(from > 0 && applyExit > from, "the engine's exit code is where it was read");
  const exitCode = engineText.slice(from, engineText.indexOf("\n  }\n", applyExit));
  const branch = /case "retry_after_config_change":\s*case "retry_with_larger_model":([\s\S]*?)\n\s*break;/.exec(exitCode);
  assert.ok(branch && /input\.modelId/.test(branch[1]), "applyExit's case of the two exits reads input.modelId");
  assert.equal(/modelId/.test(exitCode.replace(branch![0], "")), false, "no other part of the exit code reads a model");

  const e = await instance(t);
  const unreachable = `http://127.0.0.1:${await closedPort()}`;
  const eventsFile = path.join(e.target, "app-data", "lightweight", "tasks", e.taskId, "run", "events.jsonl");
  const state = async () => ({ chain: await chainLength(e.blindRun), intents: await intentsOf(e.blindRun), events: await fs.readFile(eventsFile, "utf8").catch(() => "") });
  const before = await state();
  // Every other exit of the engine but adjust_budget (whose own message for --model is pinned above): refused with the same message.
  const others = engineExits.filter(exit => !MODEL_EXITS!.includes(exit) && exit !== "adjust_budget");
  assert.equal(others.length, 11);
  for (const exit of others)
    await assert.rejects(control({ run: e.blindRun, action: "exit", task: e.taskId, exit, model: BLIND_MODEL, note: "fixture" }, { backendOrigin: unreachable }),
      (error: { code?: string; message: string }) => { assert.deepEqual([error.code, error.message], ["INVALID_OPTION", modelNotTaken(exit)], exit); return true; });
  await assert.rejects(control({ run: e.blindRun, action: "exit", task: e.taskId, exit: "adjust_budget", "request-limit": "none", model: BLIND_MODEL, note: "fixture" }, { backendOrigin: unreachable }),
    { code: "INVALID_OPTION", message: /^--model is not taken with --exit adjust_budget/ });
  assert.deepEqual(await state(), before, "nothing chained, no intent written, nothing reached the engine");
  // The two exits that read it take it (with --req too) and pass every option check: they reach the backend, one on which nothing listens.
  for (const exit of MODEL_EXITS!)
    await assert.rejects(control({ run: e.blindRun, action: "exit", task: e.taskId, exit, model: BLIND_MODEL, req: "req-0001", note: "fixture" }, { backendOrigin: unreachable }),
      { code: "BACKEND_UNREACHABLE" }, exit);
  assert.deepEqual(await state(), before);
  // From the command line, against the instance's backend, which answers: refused, nothing sent (before the fix the call reached the engine).
  const base = ["control", "--run", e.blindRun, "--task", e.taskId, "--note", "from the command line (fixture)"];
  for (const exit of ["continue_with_limitation", "retry_after_check", "retry"]) {
    const result = await runCli([...base, "--action", "exit", "--exit", exit, "--model", BLIND_MODEL]);
    assert.equal(result.status, 1, `${exit}: ${result.stdout}`);
    const error = JSON.parse(result.stderr);
    assert.deepEqual([error.code, error.error], ["INVALID_OPTION", modelNotTaken(exit)], exit);
  }
  assert.deepEqual(await state(), before, "nothing chained, no intent written, nothing reached the engine");
});

// M12b preparation part A, review fix batch 3 (finding idx 7): the tests above give each misuse a run that loads and a backend on which nothing
// listens, so they show that each check comes before the backend's and before the intent, not that it comes before the run is loaded (which
// decision A7 and the implementation log said they showed). With the value-form check of adjust_budget taken out of control(), the values are
// still checked when the call's body is made (action.call, after loadRun and instanceOf) and every test above passed. Here the run is a
// directory whose run.json is not a blind run's: loadRun refuses it (RUN_INVALID), so INVALID_OPTION shows the check came before the run was
// loaded. The cases are those of the tests above (the same lists), with control's older checks of the form of each option. The interpreter
// check of execution-config (M11a review fix 1) reads the instance's directory and so comes after loadRun (still before the backend and the
// intent, the test of M11a review fix 1); pinned as that exception.
test("M12b part A review fix 3 (finding idx 7): every INVALID_OPTION of control but the interpreter check of execution-config comes before the run is loaded — with a --run that is not a blind run, each misuse of the tests above (the budget values, an option the action does not take, --model with another exit) and each malformed option is INVALID_OPTION, not the run's RUN_INVALID, and nothing is written", async t => {
  const root = await tempDirectory(t);
  const notBlind = path.join(root, "not-a-blind-run");
  await fs.mkdir(notBlind);
  await fs.writeFile(path.join(notBlind, "run.json"), JSON.stringify({ schemaVersion: "not-a-blind-run (fixture)" }));
  const listing = async () => Promise.all((await fs.readdir(root, { recursive: true })).sort().map(async name => {
    const file = path.join(root, name);
    return [name, (await fs.stat(file)).isFile() ? createHash("sha256").update(await fs.readFile(file)).digest("hex") : "directory"];
  }));
  const before = await listing();
  const unreachable = `http://127.0.0.1:${await closedPort()}`;
  const task = "lw-00000000-0000-4000-8000-000000000000";
  const call = (options: Record<string, unknown>) => control({ run: notBlind, task, note: "fixture", ...options }, { backendOrigin: unreachable });
  // With every option right, loadRun refuses the run: a check made after it would give RUN_INVALID.
  for (const options of [{ action: "auto-off" }, { action: "boundary", stage: "reference_intake" }, { action: "exit", exit: "adjust_budget", "request-limit": "none", "cost-limit": "0.5" },
    { action: "exit", exit: "retry_with_larger_model", model: BLIND_MODEL, req: "req-0001" }])
    await assert.rejects(call(options), { code: "RUN_INVALID", message: /^Not a blind run: / }, JSON.stringify(options));
  // The budget values (the 43 cases of the part A test: 7 named, 36 value forms).
  const budget = budgetMisuseCases();
  assert.deepEqual([budget.length, budget.filter(([what]) => what.startsWith("--")).length], [43, 36], "the cases counted in the implementation log");
  for (const [what, options, pattern] of budget)
    await assert.rejects(call(options), (error: { code?: string; message: string }) => {
      assert.equal(error.code, "INVALID_OPTION", `${what}: ${error.code} ${error.message}`);
      assert.match(error.message, pattern, what);
      assert.match(error.message, /Nothing was written, sent or recorded\./, what);
      return true;
    });
  // An option the action does not take (the 12 pairings of review fix batch 1).
  assert.equal(NOT_TAKEN_CASES.length, 12);
  for (const [options, refused] of NOT_TAKEN_CASES)
    await assert.rejects(call(options), (error: { code?: string; message: string }) => {
      assert.deepEqual([error.code, error.message], ["INVALID_OPTION", notTaken(options.action as string, refused)], JSON.stringify(options));
      return true;
    });
  // --model with an exit whose engine code does not read it (the 11 exits of review fix batch 2).
  const { MODEL_EXITS } = await import(blindUrl("control.mjs")) as { MODEL_EXITS: readonly string[] };
  const others = [...new Set(Object.values(TECHNICAL_PAUSE_EXITS).flat() as string[])].filter(exit => !MODEL_EXITS.includes(exit) && exit !== "adjust_budget");
  assert.equal(others.length, 11);
  for (const exit of others)
    await assert.rejects(call({ action: "exit", exit, model: BLIND_MODEL }), (error: { code?: string; message: string }) => {
      assert.deepEqual([error.code, error.message], ["INVALID_OPTION", modelNotTaken(exit)], exit);
      return true;
    });
  // control's older checks of the form of each option (M11a part B).
  const malformed: [Record<string, unknown>, RegExp][] = [
    [{ action: "launch" }, /^--action must be one of /],
    [{ action: "auto-off", task: "lw-not-a-task" }, /^--task lw-<uuid> is required/],
    [{ action: "auto-off", note: " " }, /^--note is required/],
    [{ action: "boundary" }, /^--action boundary needs --stage\.$/],
    [{ action: "boundary", stage: "Reference-Intake" }, /^--stage must be a stage id or none\.$/],
    [{ action: "exit", exit: "X" }, /^--exit must be an exit id/],
    [{ action: "execution-config", python: "python.exe" }, /^--python must be an absolute path\.$/],
    [{ action: "auto-off", req: "req-1" }, /^--req must name a request of the run/],
  ];
  for (const [options, pattern] of malformed)
    await assert.rejects(call(options), (error: { code?: string; message: string }) => {
      assert.equal(error.code, "INVALID_OPTION", `${JSON.stringify(options)}: ${error.code} ${error.message}`);
      assert.match(error.message, pattern, JSON.stringify(options));
      return true;
    });
  // The exception: whether the interpreter is inside the instance is checked after the run is loaded (it needs the instance's directory).
  await assert.rejects(call({ action: "execution-config", python: path.join(root, "no-such-python.exe") }), { code: "RUN_INVALID" });
  assert.deepEqual(await listing(), before, "nothing written beside or in the run that is not a blind run");
});
