// Technical pause causes and their exits (charter 7.1; file-handoff.md exits table).
// Every exit is executed on its own from a freshly produced pause: none is a prerequisite of another.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { readUsage } from "../../src/lightweight/budget.js";
import { callPaths, type InputInventory } from "../../src/lightweight/calls.js";
import { LightweightEngine, type EngineOptions, type ExitInput } from "../../src/lightweight/engine.js";
import type { RunEvent } from "../../src/lightweight/events.js";
import { currentBuildIdentity } from "../../src/lightweight/identity.js";
import { validateRunState } from "../../src/lightweight/state.js";
import { LIGHTWEIGHT_STAGES, stageDirectory } from "../../src/lightweight/stages.js";
import { ProviderFailure, TECHNICAL_PAUSE_CAUSES, TECHNICAL_PAUSE_EXITS, type ControlFile, type PauseExitId, type RequestShape, type TechnicalPauseCause } from "../../src/lightweight/types.js";
import { ScriptedProvider, syntheticAnswer } from "./helpers/scriptedProvider.js";
import { ScriptedTools } from "./helpers/scriptedTools.js";
import {
  assertInvariants, assertRequestRecords, CRASHED_PID, exists, injector, isPause, newTask, readBytes, readDelivery, readJson, readJsonLines, readMeta, readState, readText, restart, restartedStore,
} from "./helpers/taskFixture.js";

const [FIRST, SECOND] = LIGHTWEIGHT_STAGES.map(stage => stage.id);
const REPOSITORY = fileURLToPath(new URL("../../../", import.meta.url));

test("the technical pause causes are exactly the eight of charter 7.1, each with its fixed exits", () => {
  assert.deepEqual([...TECHNICAL_PAUSE_CAUSES], [
    "provider_unavailable", "call_outcome_unknown", "storage_io", "incomplete_after_wrapup",
    "context_rejected", "local_exception", "hard_budget", "identity_mismatch",
  ]);
  assert.deepEqual(Object.keys(TECHNICAL_PAUSE_EXITS), [...TECHNICAL_PAUSE_CAUSES]);
  assert.deepEqual(JSON.parse(JSON.stringify(TECHNICAL_PAUSE_EXITS)), {
    provider_unavailable: ["retry", "retry_after_config_change", "shrink_materials_and_retry"],
    call_outcome_unknown: ["retry_after_check", "continue_with_limitation_new_call", "import_manual_answer"],
    storage_io: ["retry", "continue_with_limitation"],
    incomplete_after_wrapup: ["retry_wrapup", "register_incomplete_delivery"],
    context_rejected: ["retry", "retry_with_larger_model", "materials_as_paths_and_retry"],
    local_exception: ["retry", "continue_with_limitation"],
    hard_budget: ["adjust_budget"],
    identity_mismatch: ["restart_with_matching_build_and_retry", "refresh_frontend"],
  });
});

test("run state validation refuses a ninth cause and exits that the cause does not offer", () => {
  const base = { schemaVersion: 1, position: { stageId: FIRST, delivered: [] }, openCall: null, requestShape: "full", pendingNotes: [], identityUnverifiedAccepted: false, updatedAt: "t" };
  validateRunState({ ...base, machine: { kind: "technical_pause", cause: "storage_io", detail: "d", saved: [], exits: ["retry"] } });
  for (const cause of ["format_invalid", "scientific_insufficiency", "rate_limited", "rule_conflict", "repeated_check_failure"])
    assert.throws(() => validateRunState({ ...base, machine: { kind: "technical_pause", cause, detail: "d", saved: [], exits: ["retry"] } }), /cause/);
  assert.throws(() => validateRunState({ ...base, machine: { kind: "technical_pause", cause: "storage_io", detail: "d", saved: [], exits: ["adjust_budget"] } }), /exits/);
  assert.throws(() => validateRunState({ ...base, machine: { kind: "technical_pause", cause: "storage_io", detail: "d", saved: [], exits: [] } }), /exits/);
  assert.throws(() => validateRunState({ ...base, machine: { kind: "waiting_user", reason: "awaiting_review" } }), /waiting/);
});

test("file-handoff.md lists the same eight causes and exits (document sync, not implementation evidence)", async () => {
  const text = await fs.readFile(path.join(REPOSITORY, "docs/lightweight/file-handoff.md"), "utf8");
  const rows = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const match = /^\|\s*`([a-z_]+)`\s*\|(.*)\|\s*$/.exec(line);
    if (match && (TECHNICAL_PAUSE_CAUSES as readonly string[]).includes(match[1])) rows.set(match[1], match[2]);
  }
  assert.deepEqual([...rows.keys()].sort(), [...TECHNICAL_PAUSE_CAUSES].sort());
  for (const cause of TECHNICAL_PAUSE_CAUSES)
    for (const exit of TECHNICAL_PAUSE_EXITS[cause]) assert.ok(rows.get(cause)!.includes(`\`${exit}\``), `${cause} row lists ${exit}`);
});

interface Scenario {
  name: string;
  cause: TechnicalPauseCause;
  offered: PauseExitId[];
  /** Produces the pause in a new task and returns the options a restarted, healthy engine uses. */
  produce(t: TestContext): Promise<{ root: string; provider: ScriptedProvider; healthy: EngineOptions; stage: typeof FIRST }>;
  input?: Partial<Record<PauseExitId, (root: string) => Promise<ExitInput>>>;
  /** Provider calls after the exit completed the stage. */
  calls: Partial<Record<PauseExitId, number>>;
}

function failOnce(failure: () => Promise<never> | never, provider = new ScriptedProvider()): ScriptedProvider {
  return failTimes(1, failure, provider);
}

/** Fails the first n calls. A context-length rejection pauses once no shape of the ladder would change the request (at the first stage at once; M4 review). */
function failTimes(times: number, failure: () => Promise<never> | never, provider = new ScriptedProvider()): ScriptedProvider {
  provider.script = (request, number) => (number <= times ? failure() : syntheticAnswer(request));
  return provider;
}

/** Truncated answers for the initial answer, its two continuations, the wrap-up and its two continuations: then incomplete_after_wrapup (M3 truncation chain). */
const TRUNCATED_CALLS = 6;
const truncatedThenComplete = () => new ScriptedProvider((request, number) => (number <= TRUNCATED_CALLS ? { text: "Truncated partial answer", finishReason: "length" } : syntheticAnswer(request)));

async function pausedAtFirstCall(t: TestContext, provider: ScriptedProvider, options: EngineOptions = {}, cause?: TechnicalPauseCause) {
  const { root } = await newTask(t);
  const engine = await LightweightEngine.open(root, { provider, ...options });
  const result = await engine.advance();
  assert.ok(isPause(result.view, cause), JSON.stringify(result.view.machine));
  return root;
}

const scenarios: Scenario[] = [
  {
    name: "provider_unavailable after an unrecognized 400", cause: "provider_unavailable",
    offered: ["retry", "retry_after_config_change", "shrink_materials_and_retry"],
    async produce(t) {
      const provider = new ScriptedProvider();
      const { root } = await newTask(t);
      const engine = await LightweightEngine.open(root, { provider });
      assert.equal((await engine.advance()).rejection, undefined);
      provider.script = (request, number) => {
        if (number === 2) throw new ProviderFailure("model_unavailable", "HTTP 400: unrecognized request error", 400);
        return syntheticAnswer(request);
      };
      assert.ok(isPause((await engine.advance()).view, "provider_unavailable"));
      return { root, provider, healthy: { provider }, stage: SECOND };
    },
    input: { retry_after_config_change: async () => ({ modelId: "reconfigured-model" }) },
    calls: { retry: 3, retry_after_config_change: 3, shrink_materials_and_retry: 3 },
  },
  {
    name: "provider_unavailable after 401", cause: "provider_unavailable", offered: ["retry", "retry_after_config_change"],
    async produce(t) {
      const provider = failOnce(() => { throw new ProviderFailure("model_unavailable", "HTTP 401: key rejected", 401); });
      return { root: await pausedAtFirstCall(t, provider), provider, healthy: { provider }, stage: FIRST };
    },
    input: { retry_after_config_change: async () => ({ modelId: "reconfigured-model" }) },
    calls: { retry: 2, retry_after_config_change: 2 },
  },
  {
    name: "call_outcome_unknown after a broken stream", cause: "call_outcome_unknown",
    offered: ["retry_after_check", "continue_with_limitation_new_call", "import_manual_answer"],
    async produce(t) {
      const provider = failOnce(() => { throw new Error("socket hang up after the request was written"); });
      return { root: await pausedAtFirstCall(t, provider), provider, healthy: { provider }, stage: FIRST };
    },
    input: { import_manual_answer: async root => ({ callId: (await readState(root)).openCall!.callId, text: "Imported after checking.\n", declaredAuthorKind: "operator" }) },
    calls: { retry_after_check: 2, continue_with_limitation_new_call: 2, import_manual_answer: 1 },
  },
  {
    name: "storage_io when delivery.json cannot be written", cause: "storage_io", offered: ["retry", "continue_with_limitation"],
    async produce(t) {
      const provider = new ScriptedProvider();
      let failed = false;
      const inject = injector(null, relative => {
        if (!failed && relative.endsWith("delivery.json")) { failed = true; throw Object.assign(new Error("disk full"), { code: "ENOSPC" }); }
      });
      return { root: await pausedAtFirstCall(t, provider, { store: { beforeWrite: inject.hook } }, "storage_io"), provider, healthy: { provider }, stage: FIRST };
    },
    calls: { retry: 1, continue_with_limitation: 1 },
  },
  {
    name: "incomplete_after_wrapup after a truncated answer", cause: "incomplete_after_wrapup", offered: ["retry_wrapup", "register_incomplete_delivery"],
    async produce(t) {
      const provider = truncatedThenComplete();
      const root = await pausedAtFirstCall(t, provider);
      assert.equal(provider.count, TRUNCATED_CALLS, "two continuations, one wrap-up and its two continuations were sent before the pause");
      return { root, provider, healthy: { provider }, stage: FIRST };
    },
    calls: { retry_wrapup: TRUNCATED_CALLS + 1, register_incomplete_delivery: TRUNCATED_CALLS },
  },
  {
    // The first stage has nothing the ladder could shrink (no level two or three, one revision entry at
    // most), so its first length rejection pauses without sending the same request again (M4 review).
    name: "context_rejected without tools", cause: "context_rejected", offered: ["retry", "retry_with_larger_model"],
    async produce(t) {
      const provider = failTimes(1, () => { throw new ProviderFailure("context_rejected", "HTTP 400: maximum context length exceeded", 400); });
      const root = await pausedAtFirstCall(t, provider);
      assert.equal(provider.count, 1, "no shape of the ladder changes the first stage's request: no resend");
      return { root, provider, healthy: { provider }, stage: FIRST };
    },
    input: { retry_with_larger_model: async () => ({ modelId: "larger-declared-model" }) },
    calls: { retry: 2, retry_with_larger_model: 2 },
  },
  {
    // The rejected request offered a tool that reads task files and had level-two material, and the run's
    // ladder stops at reduced (a runtime override of the definition's full -> reduced -> paths), so
    // materials can still go as paths through the exit (charter 5).
    name: "context_rejected when the rejected request offered tools", cause: "context_rejected", offered: ["retry", "retry_with_larger_model", "materials_as_paths_and_retry"],
    async produce(t) {
      const provider = new ScriptedProvider();
      const tools = new ScriptedTools();
      const runtime = { shrinkLadder: ["full", "reduced"] as RequestShape[] };
      const { root } = await newTask(t);
      const engine = await LightweightEngine.open(root, { provider, tools, runtime });
      assert.equal((await engine.advance()).rejection, undefined);
      provider.script = (request, number) => { if (number === 2) throw new ProviderFailure("context_rejected", "HTTP 413: request too large", 413); return syntheticAnswer(request); };
      assert.ok(isPause((await engine.advance()).view, "context_rejected"));
      assert.equal(provider.count, 2, "the first stage, then the full request of the second (reduced would change nothing there)");
      return { root, provider, healthy: { provider, tools, runtime }, stage: SECOND };
    },
    input: { retry_with_larger_model: async () => ({ modelId: "larger-declared-model" }) },
    calls: { retry: 3, retry_with_larger_model: 3, materials_as_paths_and_retry: 3 },
  },
  {
    // A tool executor is configured but the rejected request was a wrap-up without tools (no rounds left):
    // materials as paths would not be readable, so that exit is not offered (charter 5; review of M3).
    name: "context_rejected on a wrap-up request without tools", cause: "context_rejected", offered: ["retry", "retry_with_larger_model"],
    async produce(t) {
      const provider = failTimes(1, () => { throw new ProviderFailure("context_rejected", "HTTP 413: request too large", 413); });
      const tools = new ScriptedTools();
      const { root } = await newTask(t, { roundCap: 0 });
      const engine = await LightweightEngine.open(root, { provider, tools });
      assert.ok(isPause((await engine.advance()).view, "context_rejected"));
      for (const request of provider.requests) assert.match(request.requestText, /No tools are offered in this request/);
      return { root, provider, healthy: { provider, tools }, stage: FIRST };
    },
    input: { retry_with_larger_model: async () => ({ modelId: "larger-declared-model" }) },
    calls: { retry: 2, retry_with_larger_model: 2 },
  },
  {
    name: "local_exception repeated after one retry", cause: "local_exception", offered: ["retry", "continue_with_limitation"],
    async produce(t) {
      const provider = new ScriptedProvider();
      let thrown = 0;
      const hooks = { beforeCommit: () => { if (thrown < 2) { thrown++; throw new TypeError(`unexpected local failure ${thrown}`); } } };
      const root = await pausedAtFirstCall(t, provider, { hooks }, "local_exception");
      assert.equal(thrown, 2, "the failing operation was retried once before pausing");
      const activity = await readJsonLines<{ kind: string }>(root, "run/activity.jsonl");
      assert.deepEqual(activity.map(entry => entry.kind).filter(kind => kind.startsWith("local_exception")), ["local_exception_retry", "local_exception"]);
      return { root, provider, healthy: { provider }, stage: FIRST };
    },
    calls: { retry: 1, continue_with_limitation: 1 },
  },
  {
    name: "hard_budget before a prepared call is sent", cause: "hard_budget", offered: ["adjust_budget"],
    async produce(t) {
      const provider = new ScriptedProvider();
      const { root } = await newTask(t);
      const engine = await LightweightEngine.open(root, { provider });
      await engine.setRequestLimit(0);
      assert.ok(isPause((await engine.advance()).view, "hard_budget"));
      assert.equal(provider.count, 0);
      // M12a part B (decision D16): the hard budget is checked before the request is composed, so no call is prepared at the pause.
      const open = (await readState(root)).openCall!;
      assert.equal(await exists(root, callPaths(open.callId).meta), false, "no call is prepared at the hard budget");
      return { root, provider, healthy: { provider }, stage: FIRST };
    },
    input: { adjust_budget: async () => ({ requestLimit: 5 }) },
    calls: { adjust_budget: 1 },
  },
];

for (const scenario of scenarios) {
  for (const exit of scenario.offered) {
    test(`exit ${exit} works alone from ${scenario.name}`, async t => {
      const { root, provider, healthy, stage } = await scenario.produce(t);
      const paused = await readState(root);
      assert.equal(paused.machine.kind, "technical_pause");
      if (paused.machine.kind !== "technical_pause") return;
      assert.equal(paused.machine.cause, scenario.cause);
      assert.deepEqual(paused.machine.exits, scenario.offered);
      assert.ok(paused.machine.detail.length > 0);
      assert.ok(paused.machine.saved.every(file => typeof file === "string"));
      const deliveredBefore = paused.position.delivered.length;
      const events = await readJsonLines<RunEvent>(root, "run/events.jsonl");
      assert.ok(events.some(event => event.kind === "technical_pause" && event.cause === scenario.cause && event.class === "technical_condition"));

      const engine = await restart(root, healthy);
      const input = await scenario.input?.[exit]?.(root) ?? {};
      const pausedCall = paused.openCall?.callId ?? null;
      const result = await engine.executeExit(exit, input);
      assert.equal(result.rejection, undefined);
      assert.ok(!isPause(result.view), `still paused: ${JSON.stringify(result.view.machine)}`);
      const state = await readState(root);
      assert.equal(state.position.delivered.length, deliveredBefore + 1);
      assert.equal(state.position.delivered.at(-1), stage);
      assert.equal(provider.count, scenario.calls[exit], "provider calls");
      const delivery = await readDelivery(root, stage);
      assert.equal(delivery.incomplete, exit === "register_incomplete_delivery");
      if (exit === "register_incomplete_delivery") {
        assert.equal(await readText(root, delivery.bodyPath), "Truncated partial answer".repeat(3), "the wrap-up answer and its two continuations, joined");
        assert.equal(delivery.callIds.length, 3);
        assert.ok(delivery.localNotes.some(note => note.kind === "incomplete_delivery"));
      }
      if (exit === "continue_with_limitation" || exit === "continue_with_limitation_new_call")
        assert.ok(delivery.localNotes.some(note => note.kind === "limitation"));
      if (exit === "retry_after_check" || exit === "continue_with_limitation_new_call") {
        // A new call is made; the unknown call keeps its status and files and records how it was resolved.
        assert.ok(pausedCall);
        assert.equal(provider.callIds.length, 2);
        assert.notEqual(provider.callIds[1], provider.callIds[0], "a new callId, never the unknown call again");
        assert.equal(provider.callIds[0], pausedCall);
        const old = await readMeta(root, pausedCall);
        assert.equal(old.status, "unknown");
        assert.equal(old.resolution?.exit, exit);
        assert.equal(await exists(root, callPaths(pausedCall).answer), false, "no answer is attached to the unknown call");
        assert.deepEqual(delivery.callIds, [provider.callIds[1]], "the delivery comes from the new call only");
        await assertRequestRecords(root, provider.requests);
      }
      if (exit === "shrink_materials_and_retry") {
        const inventory = await readJson<InputInventory>(root, callPaths(delivery.callIds[0]).inputs);
        assert.equal(inventory.requestShape, "reduced");
        // The request offers no tools, so level two (the previous stage body) goes in full whatever the shape (charter 5).
        const previous = inventory.entries.find(entry => entry.role === "previous_stage_body")!;
        assert.equal(previous.delivery, "provided");
        const request = await readText(root, callPaths(delivery.callIds[0]).request);
        assert.ok(request.includes(await readText(root, previous.path)), "the previous stage body is in the request text");
        await assertRequestRecords(root, provider.requests);
      }
      if (exit === "materials_as_paths_and_retry") assert.equal((await readJson<InputInventory>(root, callPaths(delivery.callIds[0]).inputs)).requestShape, "paths");
      if (exit === "retry_after_config_change") assert.equal(delivery.model.id, "reconfigured-model");
      if (exit === "retry_with_larger_model") assert.equal(delivery.model.id, "larger-declared-model");
      if (exit === "import_manual_answer") assert.deepEqual(delivery.author, { kind: "operator", declared: true });
      if (exit === "adjust_budget") assert.equal((await engine.getState()).control.requestLimit, 5);
      const exitEvents = (await readJsonLines<RunEvent>(root, "run/events.jsonl")).filter(event => event.kind === "exit");
      assert.deepEqual(exitEvents.map(event => [event.kind === "exit" && event.exitId, event.class]), [[exit, "user_action"]]);
    });
  }
}

test("storage_io with an unreadable run/state.json: retry pauses again; continue_with_limitation rebuilds the position from saved deliveries", async t => {
  const { root } = await newTask(t);
  const provider = new ScriptedProvider();
  const engine = await LightweightEngine.open(root, { provider });
  for (let index = 0; index < 2; index++) assert.equal((await engine.advance()).rejection, undefined);
  await fs.writeFile(path.join(root, "run/state.json"), "{ truncated by an external tool");
  const paused = await engine.advance();
  assert.ok(isPause(paused.view, "storage_io"));
  assert.deepEqual(paused.view.machine.kind === "technical_pause" && paused.view.machine.exits, ["retry", "continue_with_limitation"]);
  assert.equal(provider.count, 2);
  assert.ok(isPause((await engine.executeExit("retry")).view, "storage_io"), "retry is executable on its own");
  const continued = await engine.executeExit("continue_with_limitation");
  assert.equal(continued.rejection, undefined);
  assert.deepEqual(continued.view.position?.delivered, LIGHTWEIGHT_STAGES.slice(0, 3).map(stage => stage.id));
  assert.equal(provider.count, 3);
  const kept = (await fs.readdir(path.join(root, "run"))).filter(name => name.startsWith("state.unreadable-"));
  assert.equal(kept.length, 1, "the unreadable bytes are kept");
  assert.equal(await readText(root, `run/${kept[0]}`), "{ truncated by an external tool");
  const third = await readDelivery(root, LIGHTWEIGHT_STAGES[2].id);
  assert.ok(third.localNotes.some(note => note.kind === "limitation" && note.text.includes("rebuilt from the saved delivery records (2 delivered)")));
});

test("storage_io with an unreadable control.json: continue_with_limitation restores default controls, holds the run with a conservative stop boundary and a request budget of the requests sent (M12a decision D17), and records it", async t => {
  const { root } = await newTask(t);
  const provider = new ScriptedProvider();
  const engine = await LightweightEngine.open(root, { provider });
  await fs.writeFile(path.join(root, "control.json"), "not json");
  const paused = await engine.advance();
  assert.ok(isPause(paused.view, "storage_io"));
  assert.equal(provider.count, 0);
  const continued = await engine.executeExit("continue_with_limitation");
  assert.equal(continued.rejection, undefined);
  // M12a part B (decision D17): the budget set before is not known, so the hard request budget is the requests sent so far (none):
  // the next request waits as hard_budget until the user states the budget; nothing is spent that the user did not allow.
  assert.ok(isPause(continued.view, "hard_budget"), JSON.stringify(continued.view.machine));
  assert.equal(provider.count, 0);
  const restored = await readJson<ControlFile>(root, "control.json");
  assert.deepEqual([restored.request, restored.auto, restored.requestLimit, restored.costLimit, restored.timeLimitMs, restored.modelId, restored.stopAfterStageId, restored.roundCap,
    restored.writingReserveRequests, restored.writingReserveCost, restored.writingReserveTimeMs], ["none", false, 0, null, null, null, FIRST, 5, null, null, null]);
  assert.ok((await fs.readdir(root)).some(name => name.startsWith("control.unreadable-")), "the unreadable control file is kept");
  const adjusted = await engine.executeExit("adjust_budget", { requestLimit: null });
  assert.equal(adjusted.rejection, undefined);
  assert.deepEqual(adjusted.view.position?.delivered, [FIRST]);
  assert.deepEqual(adjusted.view.machine, { kind: "waiting_user", reason: "stop_boundary" }, "nothing was delivered yet, so the run finishes the current stage and waits after it");
  const note = (await readDelivery(root, FIRST)).localNotes.find(item => item.text.includes("control.json could not be read"));
  assert.ok(note && /stop boundary is set to reference_intake/.test(note.text) && /round cap/.test(note.text) && /writing reserve/.test(note.text)
    && /a hard request budget of 0 \(the requests sent so far/.test(note.text) && /no cost or time budget/.test(note.text), "the note names every setting that was replaced");
  assert.equal(provider.count, 1);
});

test("identity_mismatch from a flowId mismatch offers only the restart exit, which is executable on its own and never writes the task state", async t => {
  const { root } = await newTask(t);
  const provider = new ScriptedProvider();
  const before = await readBytes(root, "run/state.json");
  const foreign = await LightweightEngine.open(root, { provider, build: { ...currentBuildIdentity(), flowId: "another-flow" } });
  const paused = await foreign.advance();
  assert.ok(isPause(paused.view, "identity_mismatch"));
  assert.deepEqual(paused.view.machine.kind === "technical_pause" && paused.view.machine.exits, ["restart_with_matching_build_and_retry"]);
  const result = await foreign.executeExit("restart_with_matching_build_and_retry");
  assert.equal(result.rejection, undefined);
  assert.ok(isPause(result.view, "identity_mismatch"));
  assert.equal((await foreign.executeExit("refresh_frontend")).rejection?.checkId, "exit-not-offered", "refreshing the page cannot resolve a flowId mismatch");
  assert.deepEqual(await readBytes(root, "run/state.json"), before);
  assert.equal(provider.count, 0);
});

test("the budget exit keeps counted usage: a later stage pauses again at the new limit", async t => {
  const { root } = await newTask(t);
  const provider = new ScriptedProvider();
  const engine = await LightweightEngine.open(root, { provider });
  await engine.setRequestLimit(1);
  assert.equal((await engine.advance()).view.position?.delivered.length, 1);
  assert.ok(isPause((await engine.advance()).view, "hard_budget"));
  assert.equal(provider.count, 1);
  const adjusted = await engine.executeExit("adjust_budget", { requestLimit: 2 });
  assert.deepEqual(adjusted.view.position?.delivered, [FIRST, SECOND]);
  assert.ok(isPause((await engine.advance()).view, "hard_budget"), "usage was not reset by the adjustment");
  assert.equal(provider.count, 2);
});

/** A provider whose calls each take one minute of the injected clock and report one input and one output token. */
function timedProvider(clock: { ms: number }): ScriptedProvider {
  return new ScriptedProvider(request => { clock.ms += 60_000; return syntheticAnswer(request); });
}

test("acceptance A3 (M12a part B, decisions D15, D16): each budget item (requests, cost, time) reached pauses as hard_budget before the next request is composed; an adjustment that leaves it reached pauses again at once; the request after a real adjustment states the adjusted budget; adjusting, restarting and redoing never change the provider calls or the usage", async t => {
  // One call: one request, 2 USD (1 input token and 1 output token at 1 USD each per token), one minute of active time.
  const prices = { currency: "USD", prices: new Map([["priced-model", { inputPerMillionTokens: 1_000_000, outputPerMillionTokens: 1_000_000 }]]), problems: [] };
  const cases: { item: string; reach: ExitInput; still: ExitInput; adjust: ExitInput; stated: RegExp; pause: RegExp }[] = [
    { item: "requests", reach: { requestLimit: 1 }, still: { requestLimit: 1 }, adjust: { requestLimit: 3 }, stated: /requests: 2 of 3 remain \(1 request sent so far in this task, this one not counted\)/, pause: /requests: 1 sent of 1\./ },
    { item: "cost", reach: { costLimit: 2 }, still: { costLimit: 1.5 }, adjust: { costLimit: 5 }, stated: /cost: 3 USD of 5 USD remain \(2 USD used, at the prices declared now\)/, pause: /cost: 2 USD used of 2 USD at the prices declared now\./ },
    { item: "time", reach: { timeLimitMs: 60_000 }, still: { timeLimitMs: 60_000 }, adjust: { timeLimitMs: 180_000 }, stated: /time: 2 min of 3 min remain \(1 min of active time used as of preparing this request/, pause: /time: 1 min of active time used of 1 min\./ },
  ];
  for (const { item, reach, still, adjust, stated, pause } of cases) {
    const { root } = await newTask(t);
    const clock = { ms: Date.parse("2026-10-02T10:00:00.000Z") };
    const provider = timedProvider(clock);
    const options: EngineOptions = { provider, modelId: "priced-model", modelPrices: prices, clock: () => new Date(clock.ms) };
    let engine = await LightweightEngine.open(root, options);
    assert.equal((await engine.setRunSettings(reach)).rejection, undefined);
    assert.equal((await engine.advance()).view.position?.delivered.length, 1, item);
    const paused = (await engine.advance()).view;
    assert.ok(isPause(paused, "hard_budget"), `${item}: ${JSON.stringify(paused.machine)}`);
    assert.match((paused.machine as { detail: string }).detail, pause, item);
    assert.match((paused.machine as { detail: string }).detail, /No request was prepared\./);
    const open = (await readState(root)).openCall!;
    assert.equal(await exists(root, callPaths(open.callId).meta), false, `${item}: nothing of the next request is composed`);
    assert.equal(provider.count, 1);
    // A restart while paused changes nothing; an adjustment that leaves the item reached pauses again at once, nothing sent.
    engine = await restart(root, options);
    assert.ok(isPause((await engine.getState()), "hard_budget"));
    const again = await engine.executeExit("adjust_budget", still);
    assert.equal(again.rejection, undefined);
    assert.ok(isPause(again.view, "hard_budget"), `${item}: still reached`);
    assert.equal(provider.count, 1, `${item}: nothing sent`);
    // A real adjustment: the stage goes on, and its request states the adjusted budget (the request was composed after the adjustment).
    const resumed = await engine.executeExit("adjust_budget", adjust);
    assert.deepEqual(resumed.view.position?.delivered, [FIRST, SECOND], item);
    assert.equal(provider.count, 2);
    assert.match(provider.requests[1].requestText, stated, `${item}: the request states the adjusted budget`);
    const inventory = await readJson<InputInventory>(root, callPaths(provider.callIds[1]).inputs);
    assert.ok(provider.requests[1].requestText.includes(inventory.budget!.text.remainingBudget), "the request states the budget its inventory records");
    // Usage is never reset: a redo of the stage keeps its calls counted, and a restart reads the same usage.
    const usage = await readUsage(engine.store, prices);
    assert.equal((await engine.redoStage(SECOND)).redo?.status, "completed", item);
    engine = await restart(root, options);
    assert.deepEqual(await readUsage(engine.store, prices), usage, `${item}: the redo and the restart leave the usage as it was`);
    assert.equal(provider.count, 2);
    await assertInvariants(root);
    await assertRequestRecords(root, provider.requests);
  }
});

test("decision D15: a call prepared and never sent when the hard budget is reached stays prepared and is not sent; exit adjust_budget sets it aside (never counted, never sent) and the stage composes a new call with the adjusted budget", async t => {
  const { root } = await newTask(t);
  const provider = new ScriptedProvider();
  // The user pauses just as the first call is prepared (its meta is written), then lowers the request budget while the run waits.
  let engine!: LightweightEngine;
  const paused = await (engine = await LightweightEngine.open(root, { provider, store: { beforeWrite: async relative => {
    if (relative.endsWith("meta.json") && !(await fs.readFile(path.join(root, relative), "utf8").catch(() => ""))) await engine.pause();
  } } })).advance();
  assert.equal(paused.view.machine.kind, "waiting_user");
  const prepared = paused.view.openCall!.callId;
  assert.equal((await readMeta(root, prepared)).status, "prepared");
  const preparedRequest = await readText(root, callPaths(prepared).request);
  assert.match(preparedRequest, /requests: not set \(0 requests sent so far/, "the prepared request states the budget of its preparation");
  engine = await restart(root, { provider });
  assert.equal((await engine.setRunSettings({ requestLimit: 0 })).rejection, undefined);
  const held = await engine.resume();
  assert.ok(isPause(held.view, "hard_budget"));
  assert.match((held.view.machine as { detail: string }).detail, new RegExp(`The prepared call ${prepared} was not sent\\.`));
  assert.equal((await readMeta(root, prepared)).status, "prepared", "it stays prepared at the pause");
  assert.equal(provider.count, 0);
  const adjusted = await engine.executeExit("adjust_budget", { requestLimit: 5 });
  assert.deepEqual(adjusted.view.position?.delivered, [FIRST]);
  const setAside = await readMeta(root, prepared);
  assert.deepEqual([setAside.status, setAside.notSent, setAside.confirmedFailure?.kind, setAside.sentWith], ["no_response_confirmed", true, "withheld", undefined]);
  assert.match(setAside.outcomeDetail!, /^Not sent: .*exit adjust_budget set it aside/);
  assert.deepEqual(setAside.history.map(entry => entry.status), ["prepared", "no_response_confirmed"], "never marked sent");
  assert.equal(provider.count, 1);
  assert.notEqual(provider.callIds[0], prepared, "a new call, never the prepared one");
  assert.match(provider.requests[0].requestText, /requests: 5 of 5 remain \(0 requests sent so far/, "composed with the adjusted budget");
  assert.equal(await readText(root, callPaths(prepared).request), preparedRequest, "the prepared request is kept as it was");
  assert.equal((await readUsage(engine.store)).calls.sent, 1, "the call set aside is never counted");
  const activity = await readJsonLines<{ kind: string; detail: string }>(root, "run/activity.jsonl");
  assert.ok(activity.some(entry => entry.kind === "budget_adjusted" && entry.detail.includes(prepared)));
  // Repeating the exit is refused (not paused any more) and changes nothing.
  assert.equal((await engine.executeExit("adjust_budget", { requestLimit: 5 })).rejection?.checkId, "exit-not-offered");
  await assertInvariants(root);
  await assertRequestRecords(root, provider.requests);
});

test("M12a review fix batch 3 (finding 10; decision D15): after a call set aside by exit adjust_budget, the reduced request still names the call the provider refused, never the call set aside, as the reason the materials were reduced", async t => {
  const { root } = await newTask(t);
  const provider = new ScriptedProvider();
  let engine = await LightweightEngine.open(root, { provider });
  assert.deepEqual((await engine.advance()).view.position?.delivered, [FIRST]);
  assert.deepEqual((await engine.advance()).view.position?.delivered, [FIRST, SECOND]);
  // The third stage has a level-three material that the reduced shape sends by path, so the request states why it was reduced.
  provider.script = (request, number) => {
    if (number === 3) throw new ProviderFailure("model_unavailable", "HTTP 400: the request was not accepted", 400);
    return syntheticAnswer(request);
  };
  assert.ok(isPause((await engine.advance()).view, "provider_unavailable"));
  const refused = provider.callIds[2];
  // The user pauses just as the reduced call is prepared (its meta is written), then lowers the request budget while the run waits.
  engine = await restart(root, { provider, store: { beforeWrite: async relative => {
    if (relative.endsWith("meta.json") && !(await fs.readFile(path.join(root, relative), "utf8").catch(() => ""))) await engine.pause();
  } } });
  const shrunk = await engine.executeExit("shrink_materials_and_retry");
  const prepared = shrunk.view.openCall!.callId;
  assert.equal((await readMeta(root, prepared)).status, "prepared");
  const reason = `the user chose to retry with materials reduced after call ${refused} was refused (HTTP 400)`;
  assert.ok((await readText(root, callPaths(prepared).request)).includes(reason), "the prepared request names the refused call");
  engine = await restart(root, { provider });
  assert.equal((await engine.setRunSettings({ requestLimit: 2 })).rejection, undefined);
  assert.ok(isPause((await engine.resume()).view, "hard_budget"));
  assert.equal(provider.count, 3);
  assert.equal((await engine.executeExit("adjust_budget", { requestLimit: null })).rejection, undefined);
  assert.deepEqual([(await readMeta(root, prepared)).confirmedFailure?.kind, (await readMeta(root, prepared)).notSent], ["withheld", true], "the prepared call was set aside");
  const sent = provider.requests[3];
  assert.equal((await readJson<InputInventory>(root, callPaths(sent.callId).inputs)).requestShape, "reduced");
  assert.ok(sent.requestText.includes(reason), "the request composed after the set-aside names the call the provider refused");
  assert.ok(!sent.requestText.includes(`${prepared} was refused`), "the call set aside never left the engine; it is never named as refused");
});

test("an exit the current state does not offer is rejected through the registry and changes nothing", async t => {
  const provider = failOnce(() => { throw new Error("timeout"); });
  const root = await pausedAtFirstCall(t, provider);
  const engine = await restart(root, { provider });
  const before = await readBytes(root, "run/state.json");
  const rejected = await engine.executeExit("adjust_budget", { requestLimit: 3 });
  assert.equal(rejected.rejection?.checkId, "exit-not-offered");
  assert.equal(rejected.rejection?.httpStatus, 409);
  assert.match(rejected.rejection!.value, /call_outcome_unknown/);
  assert.deepEqual(await readBytes(root, "run/state.json"), before);
  const { root: idle } = await newTask(t);
  const idleEngine = await LightweightEngine.open(idle, { provider: new ScriptedProvider() });
  assert.equal((await idleEngine.executeExit("retry")).rejection?.checkId, "exit-not-offered");
  const events = await readJsonLines<RunEvent>(root, "run/events.jsonl");
  assert.ok(events.some(event => event.kind === "rejection" && event.checkId === "exit-not-offered" && event.class === "user_action"));
  // An exit the pause does not offer is exit-not-offered even when its parameters are also unusable.
  assert.equal((await engine.executeExit("retry_with_larger_model", {})).rejection?.checkId, "exit-not-offered");
  assert.deepEqual(await readBytes(root, "run/state.json"), before);
});

test("unusable operation parameters are rejected through the registry (operation-input-invalid): recorded, located, nothing changed", async t => {
  const provider = failTimes(1, () => { throw new ProviderFailure("context_rejected", "HTTP 400: maximum context length exceeded", 400); });
  const root = await pausedAtFirstCall(t, provider, {}, "context_rejected");
  const engine = await restart(root, { provider });
  const unknownRoot = await pausedAtFirstCall(t, failOnce(() => { throw new Error("timeout"); }), {}, "call_outcome_unknown");
  const unknownEngine = await restart(unknownRoot, { provider: new ScriptedProvider() });
  const budgetRoot = (await newTask(t)).root;
  const budgetEngine = await LightweightEngine.open(budgetRoot, { provider: new ScriptedProvider() });
  await budgetEngine.setRequestLimit(0);
  assert.ok(isPause((await budgetEngine.advance()).view, "hard_budget"));
  const cases: [string, string, () => Promise<{ rejection?: { checkId: string; httpStatus: number; location: string; value: string; acceptable: string } }>, RegExp][] = [
    ["retry_with_larger_model without modelId", root, () => engine.executeExit("retry_with_larger_model", {}), /modelId/],
    ["retry_with_larger_model with blank modelId", root, () => engine.executeExit("retry_with_larger_model", { modelId: "  " }), /modelId/],
    // M12a part B (decision D15): one or more budget values; every problem at once.
    ["adjust_budget without any budget value", budgetRoot, () => budgetEngine.executeExit("adjust_budget", {}), /exit adjust_budget: budget values/],
    ["adjust_budget with a negative limit", budgetRoot, () => budgetEngine.executeExit("adjust_budget", { requestLimit: -1 }), /requestLimit/],
    ["adjust_budget with a fraction", budgetRoot, () => budgetEngine.executeExit("adjust_budget", { requestLimit: 1.5 }), /requestLimit/],
    ["adjust_budget with a negative cost, a fractional time and a text reserve", budgetRoot,
      () => budgetEngine.executeExit("adjust_budget", { costLimit: -0.5, timeLimitMs: 1.5, writingReserveCost: "2" as unknown as number, requestLimit: 3 }),
      /^exit adjust_budget: costLimit; exit adjust_budget: timeLimitMs; exit adjust_budget: writingReserveCost$/],
    ["setRunSettings with a cost budget that is not a number", budgetRoot, () => budgetEngine.setRunSettings({ costLimit: "five", writingReserveTimeMs: -1 }), /cost budget setting: costLimit; run configuration: writingReserveTimeMs/],
    ["import_manual_answer without text", unknownRoot, () => unknownEngine.executeExit("import_manual_answer", { callId: "call-x" }), /text/],
    ["setRequestLimit(-5)", budgetRoot, () => budgetEngine.setRequestLimit(-5), /requestLimit/],
    ["importManualAnswer with a numeric callId", unknownRoot, () => unknownEngine.importManualAnswer({ callId: 1 as unknown as string, text: "a" }), /callId/],
    ["setAuto with a string", budgetRoot, () => budgetEngine.setAuto("yes" as unknown as boolean), /enabled/],
  ];
  for (const [label, taskRoot, operation, location] of cases) {
    const stateBefore = await readBytes(taskRoot, "run/state.json");
    const controlBefore = await readBytes(taskRoot, "control.json");
    const eventsBefore = (await readJsonLines<RunEvent>(taskRoot, "run/events.jsonl")).length;
    const result = await operation();
    assert.equal(result.rejection?.checkId, "operation-input-invalid", label);
    assert.equal(result.rejection?.httpStatus, 409, label);
    assert.match(result.rejection!.location, location, label);
    assert.ok(result.rejection!.value.length > 0 && result.rejection!.acceptable.length > 0, label);
    assert.deepEqual(await readBytes(taskRoot, "run/state.json"), stateBefore, `${label}: state unchanged`);
    assert.deepEqual(await readBytes(taskRoot, "control.json"), controlBefore, `${label}: controls unchanged`);
    const events = await readJsonLines<RunEvent>(taskRoot, "run/events.jsonl");
    assert.equal(events.length, eventsBefore + 1, `${label}: exactly one event`);
    const last = events.at(-1)!;
    assert.ok(last.kind === "rejection" && last.checkId === "operation-input-invalid" && last.class === "user_action", label);
  }
  // With an accepted value the same exits run.
  assert.equal((await engine.executeExit("retry_with_larger_model", { modelId: "larger-declared-model" })).rejection, undefined);
  assert.equal((await budgetEngine.executeExit("adjust_budget", { requestLimit: 2 })).rejection, undefined);
});

test("a one-off local exception inside an exit is retried once like any operation; a repeated one pauses as local_exception with both exits executable", async t => {
  for (const failures of [1, 2]) {
    const provider = truncatedThenComplete();
    const root = await pausedAtFirstCall(t, provider, {}, "incomplete_after_wrapup");
    let thrown = 0;
    const hooks = { beforeCommit: () => { if (thrown < failures) { thrown++; throw new TypeError(`local failure ${thrown} inside the exit`); } } };
    const engine = await restart(root, { provider, hooks });
    const result = await engine.executeExit("register_incomplete_delivery");
    assert.equal(result.rejection, undefined);
    const activity = (await readJsonLines<{ kind: string; detail: string }>(root, "run/activity.jsonl")).filter(entry => entry.kind.startsWith("local_exception"));
    if (failures === 1) {
      assert.deepEqual(result.view.position?.delivered, [FIRST], "the retry delivered the stage");
      assert.equal((await readDelivery(root, FIRST)).incomplete, true);
      assert.deepEqual(activity.map(entry => entry.kind), ["local_exception_retry"]);
      assert.match(activity[0].detail, /exit register_incomplete_delivery/);
    } else {
      assert.ok(isPause(result.view, "local_exception"));
      assert.deepEqual(result.view.machine.kind === "technical_pause" && result.view.machine.exits, ["retry", "continue_with_limitation"]);
      assert.deepEqual(activity.map(entry => entry.kind), ["local_exception_retry", "local_exception"]);
      assert.equal(thrown, 2);
      for (const exit of ["retry", "continue_with_limitation"] as const) {
        const copy = await newTask(t);
        await fs.rm(copy.root, { recursive: true });
        await fs.cp(root, copy.root, { recursive: true });
        const again = await restart(copy.root, { provider: new ScriptedProvider() });
        assert.equal((await again.executeExit(exit)).rejection, undefined, `${exit} is executable`);
      }
    }
    assert.equal(provider.count, TRUNCATED_CALLS, "the exit sends nothing");
  }
});

/** A task whose first API call was sent and whose process died before the answer was saved. */
async function crashedAfterSend(t: TestContext, options: { auto?: boolean } = {}) {
  const { root } = await newTask(t);
  const provider = new ScriptedProvider();
  let dead = false;
  const store = { lockOwnerPid: CRASHED_PID, isProcessAlive: (pid: number) => pid !== CRASHED_PID, beforeWrite: (relative: string) => {
    if (dead) throw new Error("simulated crash: the process is gone");
    if (relative.endsWith("answer.txt")) { dead = true; throw new Error("simulated crash"); }
  } };
  // Opened first (its own restart recovery runs), so Auto is still on when the process dies.
  const crashing = await LightweightEngine.open(root, { provider, store });
  if (options.auto) await crashing.setAuto(true);
  await crashing.advance().catch(() => undefined);
  assert.ok(dead);
  if (options.auto) assert.equal((await readJson<{ auto: boolean }>(root, "control.json")).auto, true, "Auto was on when the process died");
  return { root, provider };
}

test("a local exception during restart recovery is retried once, then pauses as local_exception with visible activity; open() never throws", async t => {
  const exceptionKinds = async (root: string) => (await readJsonLines<{ kind: string }>(root, "run/activity.jsonl")).map(entry => entry.kind).filter(kind => kind.startsWith("local_exception"));
  {
    const { root, provider } = await crashedAfterSend(t, { auto: true });
    let thrown = 0;
    const engine = await restart(root, { provider, store: restartedStore(), hooks: { beforeRecovery: () => { if (thrown++ < 1) throw new TypeError("recovery failure"); } } });
    const view = await engine.getState();
    assert.ok(isPause(view, "call_outcome_unknown"), "the retried recovery completed");
    assert.deepEqual(await exceptionKinds(root), ["local_exception_retry"]);
    assert.equal(view.control.auto, false);
    assert.equal(provider.count, 1);
  }
  for (const exit of ["retry", "continue_with_limitation"] as const) {
    const { root, provider } = await crashedAfterSend(t, { auto: true });
    let thrown = 0;
    const hooks = { beforeRecovery: () => { if (thrown < 2) { thrown++; throw new TypeError(`recovery failure ${thrown}`); } } };
    const engine = await restart(root, { provider, hooks, store: restartedStore() });
    const view = await engine.getState();
    assert.ok(isPause(view, "local_exception"), JSON.stringify(view.machine));
    assert.match((view.machine as { detail: string }).detail, /restart recovery/);
    assert.deepEqual(await exceptionKinds(root), ["local_exception_retry", "local_exception"]);
    assert.equal(provider.count, 1, "nothing is resent");
    // The exit repeats the recovery first; it completes and shows the recovered state, never a rejection.
    const result = await engine.executeExit(exit);
    assert.equal(result.rejection, undefined, exit);
    assert.ok(isPause(result.view, "call_outcome_unknown"), `${exit}: ${JSON.stringify(result.view.machine)}`);
    assert.equal(result.view.control.auto, false, "restart recovery turned Auto off");
    assert.equal(provider.count, 1);
    const exits = (await readJsonLines<RunEvent>(root, "run/events.jsonl")).filter(event => event.kind === "exit");
    assert.deepEqual(exits.map(event => event.kind === "exit" && event.exitId), [exit]);
  }
});

test("an invalid call record found at restart is storage_io, not an exception; continue_with_limitation sets the call aside and continues with a new call", async t => {
  const { root, provider } = await crashedAfterSend(t);
  const callId = (await readState(root)).openCall!.callId;
  const meta = await readJson<Record<string, unknown>>(root, callPaths(callId).meta);
  delete meta.history;
  await fs.writeFile(path.join(root, callPaths(callId).meta), JSON.stringify(meta));
  const engine = await restart(root, { provider, store: restartedStore() });
  const paused = await engine.getState();
  assert.ok(isPause(paused, "storage_io"), JSON.stringify(paused.machine));
  assert.match((paused.machine as { detail: string }).detail, /meta\.json/);
  const continued = await engine.executeExit("continue_with_limitation");
  assert.equal(continued.rejection, undefined);
  assert.deepEqual(continued.view.position?.delivered, [FIRST]);
  assert.equal(provider.count, 2);
  const delivery = await readDelivery(root, FIRST);
  assert.notDeepEqual(delivery.callIds, [callId]);
  assert.ok(delivery.localNotes.some(note => note.kind === "limitation" && note.text.includes(`Call ${callId} was set aside`)));
});

test("finish reasons: complete values deliver; truncation or an empty answer runs the truncation chain and then pauses; an unrecognized value is delivered as received with a note", async t => {
  const cases: [string, string, "deliver" | "pause", boolean][] = [
    ["stop", "Complete.", "deliver", false], ["end_turn", "Complete.", "deliver", false], ["STOP", "Complete.", "deliver", false],
    ["stop_sequence", "Complete.", "deliver", false], ["complete", "Complete.", "deliver", false],
    ["content_filter", "Complete as far as it goes.", "deliver", true], ["some_new_reason", "Complete.", "deliver", true],
    ["length", "Cut off mid", "pause", false], ["MAX_TOKENS", "Cut off mid", "pause", false], ["stop", "   \n", "pause", false],
  ];
  for (const [finishReason, text, expected, noted] of cases) {
    const { root } = await newTask(t);
    const provider = new ScriptedProvider(() => ({ text, finishReason }));
    const result = await (await LightweightEngine.open(root, { provider })).advance();
    if (expected === "pause") {
      assert.ok(isPause(result.view, "incomplete_after_wrapup"), `${finishReason}: ${JSON.stringify(result.view.machine)}`);
      assert.equal(provider.count, TRUNCATED_CALLS, `${finishReason}: two continuations, one wrap-up and two continuations of it`);
      continue;
    }
    assert.deepEqual(result.view.position?.delivered, [FIRST], finishReason);
    const notes = (await readDelivery(root, FIRST)).localNotes.filter(note => note.kind === "unrecognized_finish_reason");
    assert.equal(notes.length, noted ? 1 : 0, finishReason);
    if (noted) assert.ok(notes[0].text.includes(`"${finishReason}"`), "the original value is kept in the note");
  }
});

/** A task with the first stage delivered and the second stage open (API channel). */
async function deliveredFirst(t: TestContext) {
  const { root } = await newTask(t);
  const provider = new ScriptedProvider();
  const engine = await LightweightEngine.open(root, { provider });
  assert.equal((await engine.advance()).rejection, undefined);
  return { root, provider, engine };
}

test("continue_with_limitation continues past a missing previous stage body: the input is recorded as missing and the request says so", async t => {
  const { root, provider, engine } = await deliveredFirst(t);
  const body = (await readDelivery(root, FIRST)).bodyPath;
  await fs.rm(path.join(root, body));
  assert.ok(isPause((await engine.advance()).view, "storage_io"));
  assert.ok(isPause((await engine.executeExit("retry")).view, "storage_io"), "retry repeats the failing read");
  const continued = await engine.executeExit("continue_with_limitation");
  assert.equal(continued.rejection, undefined);
  assert.deepEqual(continued.view.position?.delivered, [FIRST, SECOND]);
  assert.equal(provider.count, 2);
  const delivery = await readDelivery(root, SECOND);
  const inventory = await readJson<InputInventory>(root, callPaths(delivery.callIds[0]).inputs);
  assert.deepEqual(inventory.entries.find(entry => entry.role === "previous_stage_body"), { role: "previous_stage_body", path: body, delivery: "missing", bytes: null, sha256: null, level: 2 });
  assert.match(await readText(root, callPaths(delivery.callIds[0]).request), /Not available: .*could not be read/);
  assert.ok(delivery.localNotes.some(note => note.kind === "limitation" && note.text.includes(body)));
  const texts = delivery.localNotes.map(note => `${note.kind}|${note.text}`);
  assert.equal(new Set(texts).size, texts.length, "no note is repeated");
  await assertRequestRecords(root, provider.requests.slice(1));
});

test("continue_with_limitation restores an unreadable research note from the last delivery and records it", async t => {
  const { root, provider, engine } = await deliveredFirst(t);
  const carried = await readText(root, (await readDelivery(root, FIRST)).researchNote.path);
  await fs.rm(path.join(root, "run/current-research.md"));
  assert.ok(isPause((await engine.advance()).view, "storage_io"));
  const continued = await engine.executeExit("continue_with_limitation");
  assert.deepEqual(continued.view.position?.delivered, [FIRST, SECOND]);
  assert.equal(await readText(root, "run/current-research.md"), carried);
  assert.equal(provider.count, 2);
  assert.ok((await readDelivery(root, SECOND)).localNotes.some(note => note.kind === "limitation" && note.text.includes("run/current-research.md could not be read")));
});

test("continue_with_limitation re-delivers from the saved answer when delivery.json lists a missing file; the record is kept aside and nothing is resent", async t => {
  const { root } = await newTask(t);
  const provider = new ScriptedProvider();
  let dead = false;
  const crashing = new LightweightEngine(root, { provider, store: { lockOwnerPid: CRASHED_PID, isProcessAlive: pid => pid !== CRASHED_PID, beforeWrite: relative => {
    if (dead) throw new Error("simulated crash");
    if (relative === "run/current-research.md" && provider.count === 1) { dead = true; throw new Error("simulated crash before the research note"); }
  } } });
  await crashing.advance().catch(() => undefined);
  assert.ok(dead);
  const directory = stageDirectory(FIRST);
  assert.ok(await exists(root, `${directory}/delivery.json`));
  await fs.rm(path.join(root, `${directory}/body.md`));
  const engine = await restart(root, { provider, store: restartedStore() });
  assert.ok(isPause((await engine.advance()).view, "storage_io"));
  assert.ok(isPause((await engine.executeExit("retry")).view, "storage_io"));
  const continued = await engine.executeExit("continue_with_limitation");
  assert.equal(continued.rejection, undefined);
  assert.deepEqual(continued.view.position?.delivered, [FIRST]);
  assert.equal(provider.count, 1, "delivered again from the saved answer, not by a new call");
  const delivery = await readDelivery(root, FIRST);
  assert.equal(await readText(root, delivery.bodyPath), await readText(root, callPaths(delivery.callIds[0]).answer));
  assert.ok(delivery.localNotes.some(note => note.kind === "limitation" && note.text.includes("delivery.json could not be applied")));
  assert.ok((await fs.readdir(path.join(root, directory))).some(name => /^delivery\.unreadable-.+\.json$/.test(name)), "the old record is kept");
});

test("continue_with_limitation after a deterministic local exception in the commit itself records the limitation; the commit cannot be skipped, so it pauses again (known limit; splitting and request composition are degraded instead, see continueWithLimitation.test.ts)", async t => {
  const provider = new ScriptedProvider();
  const hooks = { beforeCommit: () => { throw new TypeError("always failing commit hook"); } };
  const root = await pausedAtFirstCall(t, provider, { hooks }, "local_exception");
  const engine = await restart(root, { provider, hooks });
  const continued = await engine.executeExit("continue_with_limitation");
  assert.equal(continued.rejection, undefined);
  assert.ok(isPause(continued.view, "local_exception"));
  assert.equal(provider.count, 1);
  const notes = (await readState(root)).pendingNotes.filter(note => note.kind === "limitation");
  assert.equal(notes.length, 1);
  await engine.executeExit("continue_with_limitation");
  assert.equal((await readState(root)).pendingNotes.filter(note => note.kind === "limitation").length, 1, "the same note is not added twice");
});
