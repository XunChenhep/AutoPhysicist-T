// M12b preparation part A (coordinator rulings E2 (a) and E3; design M12b section 1.3 part A): the recovery from a storage_io pause whose
// control.json cannot be read, driven through the harness against the real engine, as section 20 of the procedure pre-writes it: exit
// continue_with_limitation (the engine replaces control.json, decision D17: Auto off, the request budget the requests sent so far, the stop
// boundary conservative, the configured model) -> hard_budget -> exit adjust_budget --request-limit none -> boundary evidence_synthesis ->
// auto-on. Every input is a control of the harness (its intent written before the call), so audit-final accounts for every operator event
// of the engine (operatorInputsRecorded). Recorded, not judged: which model the call after the recovery goes to, while the D17 replacement
// leaves control.json's modelId null (control.ts defaultControl): the service's channel gives no provider for a null model (service/handoff.ts
// providerFor), so that call goes to the manual channel, never to the relay model; section 20 must therefore write this path as a stop.
// The variant pins the known limit E3: a call prepared and never sent when the hard budget is reached is set aside by exit adjust_budget
// (no_response_confirmed, notSent), and audit-final lists it as unmatched (a relay-model call no request is bound to).
// Offline, with the real engine and the real relay (127.0.0.1, port from port 0), the harness, blind.mjs control against the instance's
// routes and a scripted Plan author (synthetic text; the instance's tool executor, as mount.ts joins it). A storage failure is a fixture:
// control.json overwritten with bytes that are not JSON. No model is called.
// Review fix batch 2 (finding idx 5): the variant's store hook is given to the service here (relayServiceWithEngineStore), not through the
// helper: helpers/blindHarness.ts stays byte for byte as at ffa2acd, so the step-0 check that design M12b section 1.5 pre-writes for section 20
// (git diff --name-only ffa2acd P over server/src, shared, the scripts and the helpers prints nothing) holds as written.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import express from "express";
import { BACKEND_RELEASE_CONTRACT } from "../../src/services/releaseContract.js";
import { LightweightService } from "../../src/lightweight/service/service.js";
import type { StoreOptions } from "../../src/lightweight/store.js";
import { BLIND_KEY_ENV, BLIND_MODEL, blindUrl, constructedTaskInput, loadBlind, loopbackFetch, readAllParts, relayService, startRelay, toolExecutorLikeMount, writeTranscript } from "./helpers/blindHarness.js";
import { freePort } from "./helpers/blindEarlierInstance.js";
import { FakeCompiler, lightweightApp, listen } from "./helpers/lightweightHttp.js";
import { toolBlock } from "./helpers/scriptedTools.js";
import { tempDirectory } from "./helpers/taskFixture.js";

/* eslint-disable @typescript-eslint/no-explicit-any -- the harness is plain ESM; its results are JSON of many shapes */
type Json = any;
const { run: harness } = await loadBlind();
const controlModule = await import(blindUrl("control.mjs")) as { control(options: Record<string, unknown>, inject?: { backendOrigin?: string }): Promise<Json> };
const RECORDS = ".lightweight-instance";
const NOT_JSON = "{ \"schemaVersion\": 1, (fixture: a storage failure, not JSON";
const readJson = async (file: string) => JSON.parse(await fs.readFile(file, "utf8")) as Json;
// M287 part A (owner decision H2): this instance's engine call deadline is 10 min (the test's setting), less than the 23 min a new author is
// given, so each claim is at deadline risk and goes on with a recorded reason (a function result, not a literal: BlindRunModule's options
// type stays as it is, and helpers/blindHarness.ts with it).
const claimAtRisk = (req: string) => ({ epoch: 1, req, acceptDeadlineRisk: "the fixture instance's 10-min call deadline (test setting); the scripted author answers at once" });
async function until<T>(what: string, probe: () => Promise<T | null | undefined | false>, timeoutMs = 30_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (value) return value;
    if (Date.now() > deadline) assert.fail(`Timed out waiting for ${what}.`);
    await new Promise(resolve => setTimeout(resolve, 25));
  }
}

/**
 * Review fix batch 2 (finding idx 5): relayService of helpers/blindHarness.ts (as at ffa2acd, which it is kept), with the engines' store
 * options besides: the same model registry, key, loopback fetch, compiler, engine runtime and grace, call time limit and tool executor, and
 * engine.store (tests: a beforeWrite hook that injects a storage failure at a given write). Only the E3 variant uses it; the D17 test uses
 * relayService itself.
 */
function relayServiceWithEngineStore(appData: string, origin: string, options: { callTimeoutMs: number; tools: ReturnType<typeof toolExecutorLikeMount>["tools"];
  programs: ReturnType<typeof toolExecutorLikeMount>["programs"]; engineStore: StoreOptions }) {
  return new LightweightService({
    appDataRoot: appData,
    models: [{ id: BLIND_MODEL, label: BLIND_MODEL, provider: "openai-compatible", model: BLIND_MODEL, baseUrl: `${origin}/v1`, apiKeyEnv: BLIND_KEY_ENV }],
    env: { [BLIND_KEY_ENV]: "local-human-relay" }, fetch: loopbackFetch, readDefaultAuthors: async () => [], compiler: new FakeCompiler().compile,
    engine: { runtime: { technicalRetryDelaysMs: [5, 5, 5] }, stopGraceMs: 50, store: options.engineStore }, serviceLog: () => undefined, callTimeoutMs: options.callTimeoutMs,
    tools: options.tools, detectPython: async () => null, programs: options.programs,
  });
}

/**
 * A live instance (run-10's shape): its relay, its service with the instance's tool executor behind the real routes and a health route, one
 * task created with the relay model, a blind run made after it (live: its relay origin is the relay's), the prepare record naming the run.
 * engineStore: the engines' store options (the variant's hook; then the service is relayServiceWithEngineStore's).
 */
async function liveInstance(t: TestContext, engineStore?: StoreOptions) {
  const root = await tempDirectory(t);
  const target = path.join(root, "run-10"), blindRun = path.join(root, "run-10-blind"), claude = path.join(root, "claude");
  const appData = path.join(target, "app-data");
  const runtime = path.join(appData, "live-api", "blind-relay");
  const relay = await startRelay(runtime);
  t.after(() => relay.stop());
  const service = engineStore ? relayServiceWithEngineStore(appData, relay.origin, { ...toolExecutorLikeMount(appData), callTimeoutMs: 10 * 60_000, engineStore })
    : relayService(appData, relay.origin, { ...toolExecutorLikeMount(appData), callTimeoutMs: 10 * 60_000 });
  await service.start();
  const created = await service.create(constructedTaskInput("M12b D17 recovery (fixture)"));
  assert.ok(created.ok, JSON.stringify(created));
  const taskId = (created.value as { task: { taskId: string } }).task.taskId;
  const app = express();
  app.get("/api/health", (_request, response) => { response.json({ status: "ready", projectRoot: target, releaseContract: { fingerprint: BACKEND_RELEASE_CONTRACT.fingerprint } }); });
  app.use(lightweightApp(service));
  const { server, base } = await listen(null, app);
  let stopped = false;
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    await service.stop(taskId).catch(() => undefined);
    await relay.stop();
    await service.idle().catch(() => undefined);
    service.dispose();
    server.closeAllConnections?.();
    await new Promise<void>(resolve => server.close(() => resolve()));
  };
  t.after(stop);
  const tasksRoot = path.join(appData, "lightweight", "tasks");
  await harness.initRun(blindRun, { relayRuntime: runtime, relayOrigin: relay.origin, relayModel: BLIND_MODEL, tasksRoot, transcriptRoots: [claude], rotation: 10, redispatchGraceMs: 0 });
  await harness.beginEpoch(blindRun, { label: "run-10 coordinator (fixture)" });
  await fs.mkdir(path.join(target, RECORDS), { recursive: true });
  await fs.writeFile(path.join(target, RECORDS, "blind-prepare-record.json"), JSON.stringify({ schemaVersion: "lightweight-blind-prepare-v1", dryRun: false, target, blindRun,
    ports: { frontend: await freePort(), backend: Number(new URL(base).port), relay: relay.port }, fingerprint: { current: BACKEND_RELEASE_CONTRACT.fingerprint } }));
  const task = path.join(tasksRoot, taskId);
  return {
    target, blindRun, claude, runtime, relay, service, taskId, task, stop,
    control: (action: string, note: string, extra: Record<string, unknown> = {}) => controlModule.control({ run: blindRun, action, task: taskId, note, ...extra }, { backendOrigin: base }),
    machine: async () => (await readJson(path.join(task, "run", "state.json")).catch(() => null))?.machine ?? null,
    calls: async () => (await fs.readdir(path.join(task, "calls")).catch(() => [] as string[])).filter(name => /^call-[0-9a-f-]{36}$/.test(name)).sort(),
    meta: (callId: string) => readJson(path.join(task, "calls", callId, "meta.json")),
    inbox: async () => (await fs.readdir(path.join(runtime, "inbox")).catch(() => [] as string[])).filter(name => /^req-\d+\.json$/.test(name)).length
      + (await fs.readdir(path.join(runtime, "done")).catch(() => [] as string[])).filter(name => /^req-\d+\.json$/.test(name)).length,
    /** Waits for the next relay request, takes it in and claims it. */
    next: async () => {
      const queued = await until("a request of run-10", async () => { const taken = (await harness.intake(blindRun, { epoch: 1 })).queued as Json[]; return taken.length ? taken : null; });
      const label = queued[0].label as string;
      return { label, prompt: (await harness.claim(blindRun, claimAtRisk(label))).spawn.prompt as string, packet: path.join(blindRun, "packets", label) };
    },
    /** A scripted Plan author: every part read, then its answer. */
    author: async (prompt: string, packet: string, answer: string) =>
      writeTranscript({ subagents: path.join(claude, "session-1", "subagents"), firstUser: prompt, tools: await readAllParts(packet), finalText: answer }),
  };
}
type Live = Awaited<ReturnType<typeof liveInstance>>;

const pausedBy = (cause: string) => (machine: Json) => machine?.kind === "technical_pause" && machine.cause === cause;
/** The answer of the first request: a tool request, so that the stage sends another request after the tool round (run-10's stages 17-21 have tool rounds). */
const TOOL_ANSWER = toolBlock([{ tool: "list_files" }], "I list the task's files first (synthetic fixture).\n");

/** Stage 1 up to its first answer: boundary reference_intake, Auto on, the request taken in, claimed and answered by a clean scripted author. */
async function firstRequestAnswered(e: Live, beforePublish: () => Promise<void>) {
  await e.control("boundary", "M12b test: stop after reference_intake", { stage: "reference_intake" });
  await e.control("auto-on", "M12b test: Auto on");
  const one = await e.next();
  await e.author(one.prompt, one.packet, TOOL_ANSWER);
  await beforePublish();
  assert.equal((await harness.publish(e.blindRun, { epoch: 1, req: one.label })).published, true);
  return one;
}

test("M12b part A (E2 (a); D17): from storage_io through the harness — exit continue_with_limitation, hard_budget, exit adjust_budget --request-limit none, boundary evidence_synthesis, auto-on — every input chained by its control and reconciled (operatorInputsRecorded); the call after the recovery goes to the manual channel, not the relay model (recorded: section 20 writes this path as a stop)", { timeout: 180_000 }, async t => {
  const e = await liveInstance(t);
  // A storage failure (fixture) while the first request's answer travels: control.json cannot be read when the engine takes the answer.
  const one = await firstRequestAnswered(e, async () => { await fs.writeFile(path.join(e.task, "control.json"), NOT_JSON); });
  const storage = await until("the technical pause storage_io", async () => { const machine = await e.machine(); return pausedBy("storage_io")(machine) ? machine : null; });
  assert.deepEqual(storage.exits, ["retry", "continue_with_limitation"]);
  await e.service.idle(e.taskId);
  assert.equal((await harness.audit(e.blindRun, { epoch: 1, req: one.label })).verdict.clean, true);
  const [firstCall] = await e.calls();
  assert.deepEqual([(await e.meta(firstCall)).model.id, (await readJson(path.join(e.blindRun, "state", one.label, "identity.json"))).engine.callId], [BLIND_MODEL, firstCall]);

  // 1. exit continue_with_limitation: D17 replaces control.json; the stage goes on, and its next request waits as hard_budget.
  const limitation = await e.control("exit", "M12b test: D17 recovery 1 of 4, exit continue_with_limitation", { exit: "continue_with_limitation" });
  assert.deepEqual([limitation.control.status, limitation.control.body], [202, { exitId: "continue_with_limitation" }]);
  const budget = await until("the technical pause hard_budget", async () => { const machine = await e.machine(); return pausedBy("hard_budget")(machine) ? machine : null; });
  assert.deepEqual(budget.exits, ["adjust_budget"]);
  await e.service.idle(e.taskId);
  const replaced = await readJson(path.join(e.task, "control.json"));
  assert.deepEqual([replaced.requestLimit, replaced.modelId, replaced.auto, replaced.stopAfterStageId, replaced.costLimit, replaced.timeLimitMs],
    [1, null, false, "reference_intake", null, null], "D17: the requests sent so far, the configured model (none), Auto off, the boundary after the current stage");
  const atBudget = (await e.service.view(e.taskId)) as Json;
  assert.notEqual(atBudget.openCall?.status ?? null, "prepared", "no call is prepared at this pause (section 20: then exit adjust_budget)");
  assert.equal((await e.calls()).length, 1, "nothing was prepared");

  // 2. exit adjust_budget --request-limit none: the body carries the one value; the stage composes its next request.
  const adjusted = await e.control("exit", "M12b test: D17 recovery 2 of 4, exit adjust_budget --request-limit none", { exit: "adjust_budget", "request-limit": "none" });
  assert.deepEqual([adjusted.control.status, adjusted.control.body], [202, { exitId: "adjust_budget", requestLimit: null }]);
  assert.deepEqual(Object.keys(adjusted.control.answer.budget), ["requestLimit", "costLimit", "timeLimitMs", "writingReserveRequests", "writingReserveCost", "writingReserveTimeMs"]);
  const nextCall = await until("the next call", async () => { const calls = await e.calls(); return calls.length === 2 ? calls.find(name => name !== firstCall) : null; });
  await until("the next call handed to its channel", async () => { const machine = await e.machine(); return machine?.kind === "executing" && machine.activity === "awaiting_manual" ? machine
    : machine?.kind === "technical_pause" || (machine?.kind === "executing" && (await e.inbox()) > 1) ? machine : null; });
  await e.service.idle(e.taskId);
  const meta = await e.meta(nextCall!);
  // The D17 finding: control.json's modelId is null after the replacement, the service's channel gives no provider for a null model, so the
  // call goes to the manual channel (model id "manual"), not to the relay model; nothing reached the relay.
  t.diagnostic(`D17: the call after exit adjust_budget went to channel ${meta.channel}, model ${meta.model.id} (status ${meta.status}); the relay model is ${BLIND_MODEL}`);
  assert.deepEqual([meta.channel, meta.model.id, meta.stageId], ["manual", "manual", "reference_intake"]);
  assert.notEqual(meta.model.id, BLIND_MODEL);
  assert.equal(await e.inbox(), 1, "the relay received only the first request");
  assert.deepEqual(await e.machine(), { kind: "executing", activity: "awaiting_manual" });

  // 3. and 4. boundary evidence_synthesis, auto-on: accepted, recorded.
  const boundary = await e.control("boundary", "M12b test: D17 recovery 3 of 4, boundary evidence_synthesis", { stage: "evidence_synthesis" });
  const auto = await e.control("auto-on", "M12b test: D17 recovery 4 of 4, auto-on");
  assert.deepEqual([boundary.control.status, auto.control.status], [200, 200]);
  await e.service.idle(e.taskId);
  assert.deepEqual([(await e.calls()).length, await e.inbox()], [2, 1], "Auto sends nothing while the manual call waits");

  // audit-final: every operator input is a chained control and every operator event of the engine is accounted for once.
  const final = await harness.auditFinal(e.blindRun, { write: false });
  const reconciliation = final.operatorInputs.engineReconciliation;
  assert.deepEqual([final.mode, final.conditions.operatorInputsRecorded, reconciliation.matched, reconciliation.unrecorded, reconciliation.recordedTwice, reconciliation.unknownAccounts],
    ["live", true, true, [], [], []]);
  assert.deepEqual(final.operatorInputs.entries.map((item: Json) => [item.control.action, item.control.body?.exitId ?? item.control.body?.stopAfterStageId ?? null, item.control.accepted]), [
    ["boundary", "reference_intake", true], ["auto-on", null, true], ["exit", "continue_with_limitation", true], ["exit", "adjust_budget", true], ["boundary", "evidence_synthesis", true], ["auto-on", null, true]]);
  // Each exit is claimed by its own exit event (OWN_EVENT.exit), named in its record and accounted for.
  const exits = final.operatorInputs.entries.filter((item: Json) => item.control.action === "exit");
  assert.deepEqual(exits.map((item: Json) => item.control.operatorEvents.map((event: Json) => [event.kind, event.exitId])), [[["exit", "continue_with_limitation"]], [["exit", "adjust_budget"]]]);
  assert.equal(reconciliation.events, reconciliation.accounted);
  // The engine calls: the relay-model call is bound to req-0001; the manual call is of another model, so audit-final does not pass (the reason
  // section 20 writes this path as a stop).
  assert.deepEqual([final.engineCalls.relayModelCalls, final.engineCalls.unmatched, final.engineCalls.otherModel.map((item: Json) => [item.callId, item.modelId])],
    [1, [], [[nextCall, "manual"]]]);
  assert.deepEqual([final.conditions.engineCalls, final.passed], [false, false]);
});

test("M12b part A (E3, known limit): a call prepared and never sent when the hard budget is reached (storage_io after its preparation) is set aside by exit adjust_budget, and audit-final lists exactly that call as unmatched", { timeout: 180_000 }, async t => {
  // The storage failure (fixture) comes just as the stage's second call is prepared: its meta.json is the first record the engine writes of
  // it; control.json cannot be read before the call is sent (the checkpoint before the send), so the call stays prepared.
  const armed = { task: null as string | null, firstCall: null as string | null, done: false };
  const engineStore: StoreOptions = { beforeWrite: async relative => {
    const match = /^calls[\\/](call-[0-9a-f-]{36})[\\/]meta\.json$/.exec(relative);
    if (!match || armed.done || !armed.task || !armed.firstCall || match[1] === armed.firstCall) return;
    if (await fs.stat(path.join(armed.task, relative)).then(() => true, () => false)) return;
    armed.done = true;
    await fs.writeFile(path.join(armed.task, "control.json"), NOT_JSON);
  } };
  const e = await liveInstance(t, engineStore);
  armed.task = e.task;
  const one = await firstRequestAnswered(e, async () => { armed.firstCall = (await e.calls())[0]; });
  await until("the technical pause storage_io", async () => pausedBy("storage_io")(await e.machine()));
  await e.service.idle(e.taskId);
  const prepared = (await e.calls()).find(name => name !== armed.firstCall)!;
  assert.equal((await e.meta(prepared)).status, "prepared", "the second call was prepared and not sent");
  assert.equal(await e.inbox(), 1);
  await harness.audit(e.blindRun, { epoch: 1, req: one.label });

  await e.control("exit", "M12b test (E3): exit continue_with_limitation", { exit: "continue_with_limitation" });
  await until("the technical pause hard_budget", async () => pausedBy("hard_budget")(await e.machine()));
  await e.service.idle(e.taskId);
  const atBudget = (await e.service.view(e.taskId)) as Json;
  assert.deepEqual([atBudget.openCall?.callId, atBudget.openCall?.status, atBudget.pause?.cause], [prepared, "prepared", "hard_budget"],
    "the open call is prepared at the pause: section 20 stops here (E3) instead of leaving it");
  assert.match(atBudget.pause.detail, new RegExp(`The prepared call ${prepared} was not sent\\.`));
  // Leaving it anyway (here, to pin the limit): exit adjust_budget sets the prepared call aside, and audit-final lists it as unmatched.
  await e.control("exit", "M12b test (E3): exit adjust_budget --request-limit none", { exit: "adjust_budget", "request-limit": "none" });
  await until("the call set aside", async () => (await e.meta(prepared)).status === "no_response_confirmed");
  await until("the next call", async () => (await e.calls()).length === 3);
  await e.service.idle(e.taskId);
  const setAside = await e.meta(prepared);
  assert.deepEqual([setAside.status, setAside.notSent, setAside.confirmedFailure?.kind, setAside.model.id], ["no_response_confirmed", true, "withheld", BLIND_MODEL]);
  const composedAgain = (await e.calls()).find(name => name !== armed.firstCall && name !== prepared)!;
  assert.deepEqual([(await e.meta(composedAgain)).channel, (await e.meta(composedAgain)).model.id], ["manual", "manual"], "composed again for the manual channel (the D17 finding)");
  const final = await harness.auditFinal(e.blindRun, { write: false });
  assert.deepEqual(final.engineCalls.unmatched.map((item: Json) => [item.callId, item.status, item.modelId, item.requests]), [[prepared, "no_response_confirmed", BLIND_MODEL, []]],
    "exactly the call set aside (never sent) is unmatched: a relay-model call no request is bound to");
  assert.deepEqual([final.conditions.engineCalls, final.conditions.operatorInputsRecorded, final.passed], [false, true, false]);
});
