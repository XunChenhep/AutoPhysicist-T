// continue_with_limitation makes progress (charter 7.1: exits are executable). Review of M3: after a
// storage_io pause, the run records added by engine core M3 (rounds, user goal metadata, tool rounds
// and operations, earlier delivery records) are kept aside and replaced or left out with a note; an
// unreadable control.json never lets the run pass a stop boundary; after a local_exception pause, the
// open call's answer is delivered whole without splitting and its request is composed part by part.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { readUsage } from "../../src/lightweight/budget.js";
import { callPaths, CallRecords } from "../../src/lightweight/calls.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import type { RunEvent } from "../../src/lightweight/events.js";
import { composeRequest } from "../../src/lightweight/request.js";
import type { RegistryFile } from "../../src/lightweight/researchRecords.js";
import type { RoundsFile } from "../../src/lightweight/rounds.js";
import { LIGHTWEIGHT_STAGES, stageDirectory } from "../../src/lightweight/stages.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import { toolRoundPaths, type ToolOpRecord } from "../../src/lightweight/toolRounds.js";
import type { ToolName } from "../../src/lightweight/toolRequests.js";
import { ProviderFailure } from "../../src/lightweight/types.js";
import { ScriptedProvider, syntheticAnswer } from "./helpers/scriptedProvider.js";
import { ScriptedTools, toolBlock } from "./helpers/scriptedTools.js";
import {
  copyTask, CRASHED_PID, crashingStore, injector, isPause, newTask, normalizeWrite, readDelivery, readJson, readJsonLines, readState, readText, restart, restartedStore,
} from "./helpers/taskFixture.js";

const [FIRST, SECOND, THIRD] = LIGHTWEIGHT_STAGES.map(stage => stage.id);
const CORRUPT = "{ not json";
const corrupt = (root: string, relative: string) => fs.writeFile(path.join(root, relative), CORRUPT);
const keptAside = async (root: string, relative: string) => (await fs.readdir(path.join(root, path.dirname(relative)))).filter(name => name.startsWith(`${path.basename(relative).replace(/\.[^.]+$/, "")}.unreadable-`));

/** Pauses with storage_io, checks that retry pauses again, then continues with a limitation. */
async function continueAfterStorageIo(engine: LightweightEngine) {
  assert.ok(isPause((await engine.advance()).view, "storage_io"));
  assert.ok(isPause((await engine.executeExit("retry")).view, "storage_io"), "retry repeats the failing read");
  const continued = await engine.executeExit("continue_with_limitation");
  assert.equal(continued.rejection, undefined);
  return continued;
}

test("an unreadable run/rounds.json: continue_with_limitation keeps it aside, rebuilds it from the tool-round records, and the stage goes on (review of M3)", async t => {
  const { root } = await newTask(t);
  const tools = new ScriptedTools();
  const provider = new ScriptedProvider((request, number) => (number === 1 ? { text: toolBlock([{ tool: "list_files" }]), finishReason: "stop" } : syntheticAnswer(request)));
  const engine = await LightweightEngine.open(root, { provider, tools });
  assert.deepEqual((await engine.advance()).view.position?.delivered, [FIRST]);
  const before = await readJson<RoundsFile>(root, "run/rounds.json");
  await corrupt(root, "run/rounds.json");
  const continued = await continueAfterStorageIo(engine);
  assert.deepEqual(continued.view.position?.delivered, [FIRST, SECOND]);
  const withoutTimes = (file: RoundsFile) => Object.fromEntries(Object.entries(file.byStage).map(([stage, value]) => [stage, value!.answers.map(answer => ({ ...answer, at: "(time)" }))]));
  assert.deepEqual(withoutTimes(await readJson<RoundsFile>(root, "run/rounds.json")), withoutTimes(before), "rebuilt from calls/*/tool-round.json: the same round, counted once");
  assert.equal((await keptAside(root, "run/rounds.json")).length, 1);
  assert.ok((await readDelivery(root, SECOND)).localNotes.some(note => note.kind === "limitation" && note.text.includes("run/rounds.json could not be read")));
});

test("an unreadable run/user-goal.json: continue_with_limitation keeps it aside; the user goal record is unchanged and the research question counts as not given (review of M3)", async t => {
  const { root } = await newTask(t);
  const provider = new ScriptedProvider();
  const engine = await LightweightEngine.open(root, { provider });
  const goal = await readText(root, "run/user-goal.md");
  await corrupt(root, "run/user-goal.json");
  const continued = await continueAfterStorageIo(engine);
  assert.deepEqual(continued.view.position?.delivered, [FIRST]);
  assert.equal(provider.count, 1, "the saved answer is committed, not asked for again");
  assert.equal(await readText(root, "run/user-goal.md"), goal);
  assert.equal((await readJson<RegistryFile>(root, "run/registry.json")).userGoal.researchQuestionGiven, null);
  assert.equal((await keptAside(root, "run/user-goal.json")).length, 1);
  const notes = [...(await readState(root)).pendingNotes, ...(await readDelivery(root, FIRST)).localNotes];
  assert.ok(notes.some(note => note.text.includes("run/user-goal.json could not be read")));
});

test("an unreadable earlier delivery.json: continue_with_limitation delivers the stage; run/registry.json leaves the unreadable record out with a note (review of M3)", async t => {
  const { root } = await newTask(t);
  const provider = new ScriptedProvider();
  const engine = await LightweightEngine.open(root, { provider });
  await engine.advance();
  await engine.advance();
  await corrupt(root, `${stageDirectory(FIRST)}/delivery.json`);
  const continued = await continueAfterStorageIo(engine);
  assert.deepEqual(continued.view.position?.delivered, [FIRST, SECOND, THIRD]);
  const registry = await readJson<RegistryFile>(root, "run/registry.json");
  assert.deepEqual(registry.deliveries.map(item => item.stageId), [SECOND, THIRD]);
  assert.deepEqual(registry.position.delivered, [FIRST, SECOND, THIRD]);
  const notes = [...(await readDelivery(root, THIRD)).localNotes, ...(await readState(root)).pendingNotes];
  assert.ok(notes.some(note => note.text.includes(`${stageDirectory(FIRST)}/delivery.json could not be read`)));
});

/** A stage whose tool round ran, whose next call has an unknown outcome; the tool-round files can then be damaged. */
async function toolRoundThenUnknown(t: Parameters<typeof newTask>[0]) {
  const { root } = await newTask(t);
  const tools = new ScriptedTools();
  const provider = new ScriptedProvider((request, number) => {
    if (number === 1) return { text: toolBlock([{ tool: "list_files" }]), finishReason: "stop" };
    if (number === 2) throw new Error("socket hang up after the request was written");
    return syntheticAnswer(request);
  });
  const engine = await LightweightEngine.open(root, { provider, tools });
  assert.ok(isPause((await engine.advance()).view, "call_outcome_unknown"));
  return { root, provider, tools, engine, roundCall: provider.callIds[0] };
}

for (const damaged of ["tool-round.json", "ops/01.json"] as const) {
  test(`an unreadable ${damaged} of an earlier tool round: the next request says it is not available and the stage goes on (review of M3)`, async t => {
    const { root, provider, tools, engine, roundCall } = await toolRoundThenUnknown(t);
    await corrupt(root, damaged === "tool-round.json" ? toolRoundPaths(roundCall).round : toolRoundPaths(roundCall).op(1));
    assert.ok(isPause((await engine.executeExit("retry_after_check")).view, "storage_io"));
    const continued = await engine.executeExit("continue_with_limitation");
    assert.equal(continued.rejection, undefined);
    assert.deepEqual(continued.view.position?.delivered, [FIRST]);
    assert.equal(tools.count, 1, "nothing is run again");
    const last = provider.requests.at(-1)!.requestText;
    assert.match(last, damaged === "tool-round.json" ? /### Tool round 1\n\nNot available: .*could not be read/ : /Entry 1 \(list_files\): no result is available \(the record could not be read\)/);
    assert.ok((await readDelivery(root, FIRST)).localNotes.some(note => note.kind === "limitation" && note.text.includes(damaged)));
  });
}

test("an unreadable tool-round.json or operation record of the open call after a crash: continue_with_limitation derives the round again or returns the operation as not known; nothing runs twice (review of M3)", async t => {
  for (const damaged of ["tool-round.json", "ops/01.json"] as const) {
    const { root } = await newTask(t);
    const tools = new ScriptedTools();
    const provider = new ScriptedProvider((request, number) => (number === 1 ? { text: toolBlock([{ tool: "list_files" }, { tool: "read_file", path: "task.json" }]), finishReason: "stop" } : syntheticAnswer(request)));
    let dead = false;
    const crashAt = damaged === "tool-round.json" ? "/ops/01.json" : "/ops/02.json";
    const crashing = new LightweightEngine(root, { provider, tools, store: { lockOwnerPid: CRASHED_PID, isProcessAlive: pid => pid !== CRASHED_PID, beforeWrite: relative => {
      if (dead) throw new Error("simulated crash: the process is gone");
      if (relative.endsWith(crashAt)) { dead = true; throw new Error("simulated crash"); }
    } } });
    await crashing.advance().catch(() => undefined);
    assert.ok(dead);
    const callId = provider.callIds[0];
    await corrupt(root, damaged === "tool-round.json" ? toolRoundPaths(callId).round : toolRoundPaths(callId).op(1));
    const engine = await restart(root, { provider, tools, store: restartedStore() });
    const continued = await continueAfterStorageIo(engine);
    assert.deepEqual(continued.view.position?.delivered, [FIRST], damaged);
    assert.equal(tools.count, 2, `${damaged}: each operation ran once`);
    const answers = (await readJson<RoundsFile>(root, "run/rounds.json")).byStage[FIRST]?.answers ?? [];
    assert.equal(answers.length, 1, `${damaged}: the round is counted once`);
    const op1 = await readJson<ToolOpRecord>(root, toolRoundPaths(callId).op(1));
    if (damaged === "ops/01.json") {
      assert.equal(op1.result?.outcome, "interrupted");
      assert.match(op1.result!.summary, /could not be read/);
    } else assert.equal(op1.result?.outcome, "completed");
    assert.ok((await readDelivery(root, FIRST)).localNotes.some(note => note.kind === "limitation" && note.text.includes("could not be read")), damaged);
  }
});

test("an unreadable control.json while the run waits at its stop boundary: continue_with_limitation never passes the boundary; the run waits there until the user changes it (review of M3)", async t => {
  const { root } = await newTask(t);
  const provider = new ScriptedProvider();
  const engine = await LightweightEngine.open(root, { provider });
  await engine.setStopBoundary(FIRST);
  await engine.setRunConfig({ roundCap: 3, writingReserveRequests: 2 });
  assert.deepEqual((await engine.advance()).view.machine, { kind: "waiting_user", reason: "stop_boundary" });
  assert.deepEqual((await engine.advance()).view.machine, { kind: "waiting_user", reason: "stop_boundary" });
  await corrupt(root, "control.json");
  assert.ok(isPause((await engine.advance()).view, "storage_io"));
  const continued = await engine.executeExit("continue_with_limitation");
  assert.equal(continued.rejection, undefined);
  assert.deepEqual(continued.view.machine, { kind: "waiting_user", reason: "stop_boundary" });
  assert.deepEqual(continued.view.position?.delivered, [FIRST]);
  assert.equal(provider.count, 1, "no request of the next stage was sent");
  const control = await readJson<{ stopAfterStageId: string | null; roundCap: number; writingReserveRequests: number | null }>(root, "control.json");
  assert.deepEqual([control.stopAfterStageId, control.roundCap, control.writingReserveRequests], [FIRST, 5, null]);
  const note = (await readState(root)).pendingNotes.find(item => item.text.includes("control.json could not be read"));
  assert.ok(note && note.text.includes("round cap") && note.text.includes("writing reserve") && note.text.includes(`stop boundary is set to ${FIRST}`), "the note says what was reset");
  assert.deepEqual((await engine.advance()).view.machine, { kind: "waiting_user", reason: "stop_boundary" }, "Continue still waits");
  await engine.setStopBoundary(null);
  // M12a part B (decision D17): the budget set before is not known either; the hard request budget is the requests sent so far, so
  // the next request waits as hard_budget until the user states the budget again.
  assert.equal((await readJson<{ requestLimit: number | null }>(root, "control.json")).requestLimit, 1);
  assert.ok(isPause((await engine.advance()).view, "hard_budget"), "the request budget is stated again before the next request");
  assert.equal(provider.count, 1);
  assert.deepEqual((await engine.executeExit("adjust_budget", { requestLimit: null })).view.position?.delivered, [FIRST, SECOND], "after the user changes the boundary and the budget the run goes on");
});

test("an unreadable control.json in the middle of a stage that has sent a request: the run finishes that stage and waits after it (review of M3)", async t => {
  const { root } = await newTask(t);
  const provider = new ScriptedProvider((request, number) => { if (number === 2) throw new Error("socket hang up"); return syntheticAnswer(request); });
  const engine = await LightweightEngine.open(root, { provider });
  await engine.setStopBoundary(THIRD);
  await engine.advance();
  assert.ok(isPause((await engine.advance()).view, "call_outcome_unknown"));
  await corrupt(root, "control.json");
  assert.ok(isPause((await engine.executeExit("retry_after_check")).view, "storage_io"));
  // M12a part B (decision D17): the request budget is the requests sent so far (2), stated again by the user before the stage goes on.
  assert.ok(isPause((await engine.executeExit("continue_with_limitation")).view, "hard_budget"));
  assert.equal(provider.count, 2);
  const continued = await engine.executeExit("adjust_budget", { requestLimit: 10 });
  assert.deepEqual(continued.view.position?.delivered, [FIRST, SECOND]);
  assert.deepEqual(continued.view.machine, { kind: "waiting_user", reason: "stop_boundary" });
  assert.equal((await readJson<{ stopAfterStageId: string }>(root, "control.json")).stopAfterStageId, SECOND);
  assert.equal(provider.count, 3);
});

test("M12a part B2 (review of part B1, finding 2; decision D17): the request budget that replaces an unreadable control.json is the count the hard budget gate uses; entries under calls/ that are not calls (a stray call-x directory, a file) are not counted, so the next request pauses as hard_budget", async t => {
  const { root } = await newTask(t);
  const provider = new ScriptedProvider();
  const engine = await LightweightEngine.open(root, { provider });
  assert.deepEqual((await engine.advance()).view.position?.delivered, [FIRST]);
  // Entries a person or a tool left under calls/: a directory named like a call with a damaged meta.json (countSent counted it as an
  // unreadable call before, while the gate does not count it) and a file.
  await fs.mkdir(path.join(root, "calls", "call-x"));
  await fs.writeFile(path.join(root, "calls", "call-x", "meta.json"), CORRUPT);
  await fs.writeFile(path.join(root, "calls", "call-notes.txt"), "a note left by hand\n");
  const store = new FileRunStore(root);
  assert.equal((await readUsage(store)).calls.sent, 1, "the gate counts the one call sent");
  assert.equal(await new CallRecords(store, () => new Date().toISOString()).countSent(), 1, "countSent counts the same entries");
  await corrupt(root, "control.json");
  assert.ok(isPause((await engine.advance()).view, "storage_io"));
  assert.equal((await engine.executeExit("continue_with_limitation")).rejection, undefined);
  assert.equal((await readJson<{ requestLimit: number | null }>(root, "control.json")).requestLimit, 1, "the requests sent so far, as the gate counts them");
  await engine.setStopBoundary(null);
  assert.ok(isPause((await engine.advance()).view, "hard_budget"), "the next request waits until the user states the budget");
  assert.equal(provider.count, 1, "nothing more was sent");
  const open = (await readState(root)).openCall;
  assert.ok(!open || !await fs.stat(path.join(root, callPaths(open.callId).meta)).then(() => true, () => false), "no request was prepared");
});

test("M12a review fix batch 3 (finding 8; decision D17): the explanation of the replaced control.json (its note in run/state.json and the activity limitation) is written before the replacement, so a failed write or a crash at any write up to the one after the replacement leaves the hard request budget the engine set explained in the next delivery and the activity", async t => {
  // The template: one stage delivered (one request sent), then control.json torn, so the next step pauses as storage_io.
  const { root: template } = await newTask(t);
  const opened = await LightweightEngine.open(template, { provider: new ScriptedProvider() });
  assert.deepEqual((await opened.advance()).view.position?.delivered, [FIRST]);
  await corrupt(template, "control.json");
  assert.ok(isPause((await opened.advance()).view, "storage_io"));
  // The writes of the exit, recorded on a copy.
  const probe = await copyTask(t, { root: template });
  const record = injector();
  const recorder = new LightweightEngine(probe, { provider: new ScriptedProvider(), store: { ...restartedStore(), beforeWrite: record.hook } });
  assert.equal((await recorder.executeExit("continue_with_limitation")).rejection, undefined);
  const labels = record.writes.map(normalizeWrite);
  const replaced = labels.indexOf("write:control.json");
  const kept = labels.indexOf("write:control.unreadable-<stamp>.json");
  assert.ok(kept >= 0 && replaced > kept, labels.join(" | "));
  const before = labels.slice(kept + 1, replaced);
  assert.ok(before.includes("write:run/state.json") && before.includes("append:run/activity.jsonl"), `the note and the activity are written before the replacement: ${labels.join(" | ")}`);
  const explains = (text: string) => text.includes("control.json could not be read") && text.includes("a hard request budget of 1 (the requests sent so far");
  for (let index = kept; index <= replaced + 1; index++) for (const mode of ["fail", "crash"] as const) {
    await t.test(`${mode} before write #${index + 1} (${labels[index]})`, async () => {
      const root = await copyTask(t, { root: template });
      const inject = injector({ index, mode });
      await new LightweightEngine(root, { provider: new ScriptedProvider(), store: crashingStore(inject) }).executeExit("continue_with_limitation").catch(() => undefined);
      assert.equal(normalizeWrite(inject.writes[index] ?? "(no such write)"), labels[index], "the injected write is the one the cell names");
      const provider = new ScriptedProvider();
      const engine = await restart(root, { provider, store: restartedStore() });
      for (let step = 0; step < 12 && !(await readState(root)).position.delivered.includes(SECOND); step++) {
        const view = await engine.getState();
        if (view.machine.kind === "technical_pause") {
          const cause = view.machine.cause;
          const [exit, input] = cause === "storage_io" ? ["continue_with_limitation", {}] as const : cause === "hard_budget" ? ["adjust_budget", { requestLimit: null }] as const
            : assert.fail(`unexpected pause ${cause}: ${view.machine.detail}`);
          assert.equal((await engine.executeExit(exit, input)).rejection, undefined, `exit ${exit} from ${cause}`);
        } else if (view.machine.kind === "waiting_user" && view.machine.reason === "stop_boundary") assert.equal((await engine.setStopBoundary(null)).rejection, undefined);
        else assert.equal((await engine.advance()).rejection, undefined);
      }
      assert.deepEqual((await readState(root)).position.delivered, [FIRST, SECOND]);
      assert.equal(provider.count, 1, "one request, sent after the user stated the budget");
      assert.ok((await readDelivery(root, SECOND)).localNotes.some(note => note.kind === "limitation" && explains(note.text)), "the delivery explains the request budget the engine set");
      const activity = await readJsonLines<{ kind: string; detail: string }>(root, "run/activity.jsonl");
      assert.ok(activity.some(entry => entry.kind === "limitation" && explains(entry.detail)), "the activity explains the request budget the engine set");
    });
  }
});

test("a deterministic local exception while splitting a saved answer: retry pauses again; continue_with_limitation delivers that answer whole as the stage body (charter 4) and the run goes on (review of M3)", async t => {
  const { root } = await newTask(t);
  const tools = new ScriptedTools();
  const answer = `Complete body.\n=== AP:RESEARCH-NOTE ===\nA note.\n=== AP:FILE ${"a".repeat(99)} tail ===\ncontent\n=== AP:END-FILE ===\n${toolBlock([{ tool: "list_files" }], "")}`;
  const provider = new ScriptedProvider((request, number) => (number === 1 ? { text: answer, finishReason: "stop" } : syntheticAnswer(request)));
  const hooks = { beforeInterpret: () => { throw new TypeError("deterministic splitter defect"); } };
  const engine = await LightweightEngine.open(root, { provider, tools, hooks });
  assert.ok(isPause((await engine.advance()).view, "local_exception"));
  assert.ok(isPause((await engine.executeExit("retry")).view, "local_exception"), "retry repeats the failing step");
  const continued = await engine.executeExit("continue_with_limitation");
  assert.equal(continued.rejection, undefined);
  assert.deepEqual(continued.view.position?.delivered, [FIRST]);
  assert.equal(provider.count, 1, "the saved answer is delivered, nothing is sent again");
  assert.equal(tools.count, 0, "the tool request block of the answer is not executed");
  const delivery = await readDelivery(root, FIRST);
  assert.equal(await readText(root, delivery.bodyPath), answer, "the whole answer is the stage body");
  assert.equal(delivery.researchNote.givenSeparately, false, "the research note is carried forward");
  assert.deepEqual(delivery.files, []);
  assert.ok(delivery.localNotes.some(note => note.kind === "delivered_without_splitting" && note.text.includes("未单独给出")));
  assert.ok(delivery.localNotes.some(note => note.kind === "limitation" && note.text.includes("local_exception")));
  const second = await restart(root, { provider, tools });
  assert.deepEqual((await second.advance()).view.position?.delivered, [FIRST, SECOND], "the next stage splits normally again");
  assert.equal((await readJsonLines<RunEvent>(root, "run/events.jsonl")).filter(event => event.kind === "technical_pause" && event.cause === "local_exception").length, 2);
});

test("degraded request composition: a part that raises a local error is left out and listed, the rest is sent; a capability statement that cannot be composed withdraws the tools (review of M3)", async t => {
  const { root } = await newTask(t);
  const store = new FileRunStore(root);
  const state = await readState(root);
  const context = { plan: { purpose: "stage" as const }, offeredTools: ["list_files" as ToolName], withheld: null, roundsUsed: 0, roundCap: 8, answerSoFar: [], continuation: null, toolRounds: ["../not-a-call"] };
  await assert.rejects(composeRequest(store, state, "call-00000000-0000-4000-8000-000000000011", "0.0.2", context), /Invalid task-relative path/, "without degradation the local error propagates");
  const degraded = await composeRequest(store, state, "call-00000000-0000-4000-8000-000000000011", "0.0.2", context, { degraded: true });
  assert.match(degraded.text, /## Tool rounds of this stage\n\nNot available: this part of the request could not be composed after a local exception/);
  assert.ok(degraded.text.includes("## User goal record") && degraded.text.includes("## Current research note"), "every other part is sent");
  assert.ok(degraded.missing.some(item => item.path === "(request part: Tool rounds of this stage)"));
  assert.equal(degraded.toolsWithdrawn, false);
  const bogus = await composeRequest(store, state, "call-00000000-0000-4000-8000-000000000012", "0.0.2", { ...context, offeredTools: ["teleport" as ToolName], toolRounds: [] }, { degraded: true });
  assert.equal(bogus.toolsWithdrawn, true);
  assert.match(bogus.text, /No tools are offered in this request\. The statement of the tools could not be composed after a local exception/);
});

test("changing the model after a length rejection sends the new model's first request in full: the reduced shape of the previous model is reset and noted (review of M3; real ladder of M4)", async t => {
  const { root } = await newTask(t);
  const tools = new ScriptedTools();
  const provider = new ScriptedProvider((request, number) => {
    if (number >= 3 && number <= 5) throw new ProviderFailure("context_rejected", "HTTP 413: request too large", 413);
    return syntheticAnswer(request);
  });
  const engine = await LightweightEngine.open(root, { provider, tools });
  await engine.advance();
  await engine.advance();
  const paused = await engine.advance();
  assert.ok(isPause(paused.view, "context_rejected"));
  assert.equal((await readState(root)).requestShape, "paths", "the ladder went full -> reduced -> paths before the pause");
  const previousBody = await readText(root, (await readDelivery(root, SECOND)).bodyPath);
  const firstEntry = (await readText(root, "run/revision-record.md")).split("## Stage 02")[0];
  assert.ok(provider.requests[3].requestText.includes(previousBody), "level two stays complete at the reduced shape");
  assert.ok(!provider.requests[3].requestText.includes(firstEntry) && provider.requests[2].requestText.includes(firstEntry), "the older revision entry went by path at the reduced shape");
  const larger = await engine.executeExit("retry_with_larger_model", { modelId: "larger-declared-model" });
  assert.deepEqual(larger.view.position?.delivered, [FIRST, SECOND, THIRD]);
  const last = provider.requests.at(-1)!;
  assert.equal(last.model.id, "larger-declared-model");
  assert.ok(last.requestText.includes(previousBody) && last.requestText.includes(firstEntry), "the new model's first request carries everything in full");
  const meta = await readJson<{ requestShape: string }>(root, callPaths(last.callId).meta);
  assert.equal(meta.requestShape, "full");
  assert.ok((await readDelivery(root, THIRD)).localNotes.some(note => note.kind === "request_shape" && note.text.includes("set back to full")));
});
