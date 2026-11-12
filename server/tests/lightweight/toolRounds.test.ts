// Tool rounds, lenient parsing, the three registry entry kinds, persistent rounds, the wrap-up
// request, the between-tools checkpoint and the tool operation lifecycle (implementation plan M3
// items 3-7; acceptance "宽松解析", "轮次", "工具之间" and the promptText test).
import assert from "node:assert/strict";
import test from "node:test";
import { registryEntry } from "../../src/lightweight/checkRegistry.js";
import { fillCommon } from "../../src/lightweight/commonBlocks.js";
import { discardTaskRuntime, readControl } from "../../src/lightweight/control.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import type { RunEvent } from "../../src/lightweight/events.js";
import { composeRequest } from "../../src/lightweight/request.js";
import type { RoundsFile } from "../../src/lightweight/rounds.js";
import { LIGHTWEIGHT_STAGES, stageLabel } from "../../src/lightweight/stages.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import { checksForTool, checkToolEntries, DEFAULT_TOOL_LIMITS, LIMIT_NAMES, TOOL_CATALOGUE, TOOL_NAMES, type ToolLimits } from "../../src/lightweight/toolRequests.js";
import { toolRoundPaths, type ToolOpRecord } from "../../src/lightweight/toolRounds.js";
import { ProviderFailure, type CallMeta } from "../../src/lightweight/types.js";
import { deferred, ScriptedProvider, syntheticAnswer } from "./helpers/scriptedProvider.js";
import { ScriptedTools, toolBlock } from "./helpers/scriptedTools.js";
import {
  CRASHED_PID, isPause, newTask, readBytes, readDelivery, readJson, readJsonLines, readMeta, readState, restart, restartedStore,
} from "./helpers/taskFixture.js";

const FIRST = LIGHTWEIGHT_STAGES[0].id;
const SECOND = LIGHTWEIGHT_STAGES[1].id;
const rounds = async (root: string) => (await readJson<RoundsFile>(root, "run/rounds.json")).byStage[FIRST]?.answers ?? [];
const used = async (root: string) => (await rounds(root)).filter(answer => !answer.refunded).length;
const NO_TOOLS = "No tools are offered in this request.";

test("three entries, one unexecutable: the other two run, the one is rejected with position, value and accepted form in the next request; the answer counts one round", async t => {
  const { root } = await newTask(t);
  const tools = new ScriptedTools();
  const provider = new ScriptedProvider((request, number) => (number === 1
    ? { text: toolBlock([{ tool: "read_file", path: "sources/a.txt" }, { tool: "read_file", path: "../../other-task/secret.txt" }, { tool: "list_files", path: "sources" }], "Outside text, kept verbatim.\n"), finishReason: "stop" }
    : syntheticAnswer(request)));
  const engine = await LightweightEngine.open(root, { provider, tools });
  const result = await engine.advance();
  assert.deepEqual(result.view.position?.delivered, [FIRST]);
  assert.deepEqual(tools.operations.map(op => [op.position, op.tool, op.params]), [[1, "read_file", { path: "sources/a.txt" }], [3, "list_files", { path: "sources" }]]);
  const answers = await rounds(root);
  assert.equal(answers.length, 1, "one round for the whole answer");
  assert.deepEqual([answers[0].entries, answers[0].executable, answers[0].rejected, answers[0].refunded], [3, 2, 1, null]);
  const second = provider.requests[1].requestText;
  assert.match(second, /Entry 2 \(read_file\): not executed\./);
  assert.ok(second.includes("\"../../other-task/secret.txt\""), "the offending value, verbatim");
  assert.ok(second.includes("Accepted: a relative path of a file in this task"), "the accepted form");
  assert.ok(second.includes(registryEntry("tool-path-outside-task").promptText));
  assert.ok(second.includes("Outside text, kept verbatim.\n"), "the text outside the block goes with the next request");
  assert.match(second, /Entry 1 \(read_file\): completed\./);
  assert.match(second, /Supplementary rounds used in this stage: 1 of 5/);
  const events = await readJsonLines<RunEvent>(root, "run/events.jsonl");
  const rejections = events.filter(event => event.kind === "rejection");
  assert.equal(rejections.length, 1);
  assert.ok(rejections[0].kind === "rejection" && rejections[0].origin === "model" && rejections[0].class === "format_or_representation" && rejections[0].checkId === "tool-path-outside-task");
  const delivery = await readDelivery(root, FIRST);
  assert.ok(delivery.localNotes.some(note => note.kind === "tool_request_rejected" && note.text.includes("../../other-task/secret.txt")));
  assert.deepEqual(delivery.toolRoundCallIds, [provider.callIds[0]]);
  assert.ok(delivery.rawAnswerPaths.includes(`calls/${provider.callIds[0]}/answer.txt`), "the tool-round answer is a registered raw answer");
  const op = await readJson<ToolOpRecord>(root, toolRoundPaths(provider.callIds[0]).op(1));
  assert.deepEqual(op.history.map(entry => entry.status), ["prepared", "running", "result_saved"]);
});

test("lenient parsing: unknown keys, out-of-range numbers and aliases are never rejected; originals are noted verbatim; an illegal status value never becomes a default (regression)", async t => {
  const { root } = await newTask(t);
  const tools = new ScriptedTools();
  const entries = [
    { name: "search", q: "lattice QCD equation of state", maxResults: 500, provider: "google", status: "done-ish" },
    { tool: "Read-File", file: "sources/a.txt", startLine: -5, endLine: "20", extra: { nested: true } },
    { tool: "acquire", arguments: { url: "https://arxiv.org/abs/2512.01836", representation: "latex-please" } },
  ];
  const provider = new ScriptedProvider((request, number) => (number === 1 ? { text: toolBlock(entries), finishReason: "stop" } : syntheticAnswer(request)));
  await (await LightweightEngine.open(root, { provider, tools })).advance();
  assert.deepEqual(tools.operations.map(op => op.params), [
    { query: "lattice QCD equation of state", maxResults: 50 },
    { path: "sources/a.txt", startLine: 1, endLine: 20 },
    { url: "https://arxiv.org/abs/2512.01836" },
  ], "only recognized values run; nothing is put in place of an unrecognized value");
  for (const op of tools.operations) {
    assert.ok(!("status" in op.params) && !("provider" in op.params) && !("representation" in op.params), "no default is invented for a dropped value");
  }
  assert.equal((await readJsonLines<RunEvent>(root, "run/events.jsonl")).filter(event => event.kind === "rejection").length, 0, "no rejection");
  const notes = (await readDelivery(root, FIRST)).localNotes;
  const text = notes.map(note => `${note.checkId}|${note.text}`).join("\n");
  for (const verbatim of ["\"done-ish\"", "\"google\"", "{\"nested\":true}", "\"latex-please\"", "500", "-5", "\"20\""]) assert.ok(text.includes(`received ${verbatim}`), `${verbatim} is noted verbatim`);
  assert.ok(text.includes("tool-parameter-ignored|") && text.includes("tool-parameter-clamped|") && text.includes("tool-parameter-alias|"));
  assert.ok(text.includes("unknown key status was not used"));
});

test("lenient checks report every problem at once and reject only what cannot be executed (unit)", () => {
  const checked = checkToolEntries([
    "read everything", { tool: "teleport" }, { tool: "search" }, { tool: "search", query: 12 }, { tool: "write_file", path: "run/state.json", content: "x" },
    { tool: "read_file", path: "C:/Windows/win.ini" }, { tool: "acquire", url: "ftp://example.org/x" }, { tool: "python", entrypoint: "working/run.sh" },
    { tool: "read_file", path: "sources/ok.txt" },
  ], TOOL_NAMES);
  assert.deepEqual(checked.map(entry => entry.executable), [false, false, false, false, false, false, false, false, true]);
  assert.deepEqual(checked.map(entry => entry.problems[0]?.checkId ?? null), [
    "tool-parameter-unexecutable", "tool-parameter-unexecutable", "tool-parameter-unexecutable", "tool-parameter-unexecutable", "tool-path-outside-task",
    "tool-path-outside-task", "tool-parameter-unexecutable", "tool-parameter-unexecutable", null,
  ]);
  for (const entry of checked.filter(item => !item.executable)) for (const problem of entry.problems) {
    assert.ok(problem.location.startsWith(`tool request entry ${entry.position}`), "the position is named");
    assert.ok(problem.value.length > 0 && problem.acceptable.length > 0, "the value received and the accepted form are named");
  }
  const notOffered = checkToolEntries([{ tool: "python", entrypoint: "working/a.py" }], ["read_file"]);
  assert.match(notOffered[0].problems[0].acceptable, /python is not offered/);
});

test("a rule that cannot be satisfied is a local defect: the rule is skipped, the entry runs as written, the round is refunded", async t => {
  const { root } = await newTask(t);
  const tools = new ScriptedTools();
  const provider = new ScriptedProvider((request, number) => (number === 1 ? { text: toolBlock([{ tool: "search", query: "x", maxResults: 7 }]), finishReason: "stop" } : syntheticAnswer(request)));
  await (await LightweightEngine.open(root, { provider, tools, toolLimits: { "search.maxResults": { min: 10, max: 5 } } })).advance();
  assert.deepEqual(tools.operations[0].params, { query: "x", maxResults: 7 }, "executed as written");
  assert.equal(await used(root), 0, "the round is refunded");
  assert.equal((await rounds(root))[0].refunded?.checkId, "tool-rule-unsatisfiable");
  assert.match(provider.requests[1].requestText, /Supplementary rounds used in this stage: 0 of 5/);
  const events = await readJsonLines<RunEvent>(root, "run/events.jsonl");
  assert.equal(events.filter(event => event.kind === "local_defect" && event.checkId === "tool-rule-unsatisfiable").length, 1);
  assert.equal(events.filter(event => event.kind === "technical_pause" || event.kind === "rejection").length, 0);
  assert.ok((await readDelivery(root, FIRST)).localNotes.some(note => note.kind === "local_defect" && note.checkId === "tool-rule-unsatisfiable"));
});

test("rounds: invalid-format and repeated tool answers each count; after the cap the request offers no tools, its tool block is not executed, and the answer is delivered", async t => {
  const { root } = await newTask(t, { roundCap: 3 });
  const tools = new ScriptedTools();
  const same = toolBlock([{ tool: "read_file", path: "sources/a.txt" }]);
  const texts = [toolBlock("[{\"tool\": \"read_file\", \"path\": }"), same, same, `Final body.\n${toolBlock([{ tool: "read_file", path: "sources/b.txt" }], "")}`];
  const provider = new ScriptedProvider((_request, number) => ({ text: texts[number - 1], finishReason: "stop" }));
  const engine = await LightweightEngine.open(root, { provider, tools });
  const result = await engine.advance();
  assert.deepEqual(result.view.position?.delivered, [FIRST]);
  assert.equal(provider.count, 4);
  assert.equal(await used(root), 3, "the unreadable block and the two identical requests each count one round");
  assert.equal(tools.count, 2, "the unreadable entry never runs; each repeated request runs");
  const wrapUp = provider.requests[3].requestText;
  assert.ok(wrapUp.includes(NO_TOOLS));
  assert.ok(wrapUp.includes("The supplementary rounds of this stage are used up (3 of 3)."));
  assert.ok(!wrapUp.includes("Available tools:"));
  const meta = await readMeta(root, provider.callIds[3]);
  assert.deepEqual([meta.offeredTools, meta.wrapUp], [[], "rounds_exhausted"]);
  const delivery = await readDelivery(root, FIRST);
  assert.ok(delivery.localNotes.some(note => note.kind === "tool_block_not_executed" && note.text.includes("wrap-up")));
  assert.ok((await engine.getState()).machine.kind === "waiting_user");
  const before = await readBytes(root, "run/rounds.json");
  await restart(root, { provider, tools });
  assert.deepEqual(await readBytes(root, "run/rounds.json"), before, "a restart never recounts");
  // A user operation that is rejected never touches rounds.json.
  assert.equal((await engine.setStopBoundary("not-a-stage" as never)).rejection?.checkId, "operation-input-invalid");
  assert.deepEqual(await readBytes(root, "run/rounds.json"), before);
});

test("a fresh task defaults to five tool rounds followed by one ordinary tool-free wrap-up", async t => {
  const { root } = await newTask(t), tools = new ScriptedTools();
  const provider = new ScriptedProvider((request, n) => n <= 5
    ? { text: toolBlock([{ tool: "read_file", path: "sources/neutral.txt" }]), finishReason: "stop" }
    : syntheticAnswer(request));
  const engine = await LightweightEngine.open(root, { provider, tools });
  assert.equal((await readControl(engine.store, new Date().toISOString())).roundCap, 5);
  assert.deepEqual((await engine.advance()).view.position?.delivered, [FIRST]);
  assert.equal(provider.count, 6); assert.equal(tools.count, 5); assert.equal(await used(root), 5);
  const last = await readMeta(root, provider.callIds[5]);
  assert.equal(last.wrapUp, "rounds_exhausted"); assert.deepEqual(last.offeredTools, []);
  assert.match(provider.requests[5].requestText, /No tools are offered in this request/);
  assert.match(provider.requests[5].requestText, /used up \(5 of 5\)/);
});

test("an existing explicit eight-round control and a pre-M3 omitted cap both retain eight across reads without rewriting", async t => {
  const { root } = await newTask(t, { roundCap: 8 }), store = new FileRunStore(root);
  const original = await readBytes(root, "control.json");
  assert.equal((await readControl(store, new Date().toISOString())).roundCap, 8);
  await restart(root); assert.equal((await readControl(store, new Date().toISOString())).roundCap, 8);
  assert.deepEqual(await readBytes(root, "control.json"), original);
  const old = await readJson<Record<string, unknown>>(root, "control.json");
  delete old.roundCap; delete old.stopAfterStageId; delete old.writingReserveRequests;
  await store.writeJson("control.json", old); const before = await readBytes(root, "control.json");
  assert.equal((await readControl(store, new Date().toISOString())).roundCap, 8);
  assert.deepEqual(await readBytes(root, "control.json"), before);
});

test("continuations, technical retries, shrink resends and the wrap-up request are never rounds", async t => {
  // The second stage, so that the shrink ladder has something to change (level two, the first stage's
  // delivery, goes by path with the reading tool offered); the first stage has nothing to shrink.
  const { root } = await newTask(t);
  const tools = new ScriptedTools();
  const block = toolBlock([{ tool: "read_file", path: "sources/a.txt" }]);
  const cut = Math.floor(block.length / 2);
  const provider = new ScriptedProvider((request, number) => {
    if (number === 2) return { text: block.slice(0, cut), finishReason: "length" };
    if (number === 3) return { text: block.slice(cut), finishReason: "stop" };
    if (number === 4) throw new ProviderFailure("not_sent", "HTTP 429 rate limited", 429);
    if (number === 5) throw new ProviderFailure("context_rejected", "HTTP 413 request too large", 413);
    return syntheticAnswer(request);
  });
  const engine = await LightweightEngine.open(root, { provider, tools, runtime: { technicalRetryDelaysMs: [0, 0, 0] } });
  await engine.advance();
  const result = await engine.advance();
  assert.deepEqual(result.view.position?.delivered, [FIRST, SECOND]);
  assert.equal(provider.count, 6);
  assert.equal(tools.count, 1, "the joined answer is one tool round");
  const answers = (await readJson<RoundsFile>(root, "run/rounds.json")).byStage[SECOND]?.answers ?? [];
  assert.equal(answers.filter(answer => !answer.refunded).length, 1, "only the tool-round answer counts");
  const calls = provider.callIds.slice(1);
  const metas = await Promise.all(calls.map(callId => readMeta(root, callId)));
  assert.deepEqual(metas.map(meta => meta.plan?.purpose), ["stage", "continuation", "stage", "stage", "stage"]);
  assert.deepEqual(metas.map(meta => meta.plan?.resendOf?.reason ?? null), [null, null, null, "technical_retry", "shrink"]);
  assert.deepEqual(metas.map(meta => meta.status), ["received", "received", "no_response_confirmed", "no_response_confirmed", "received"]);
  assert.equal(metas[4].requestShape, "paths", "reduced would change nothing here and is skipped");
  const round = await readJson<{ segments: string[] }>(root, toolRoundPaths(calls[1]).round);
  assert.deepEqual(round.segments, calls.slice(0, 2), "the round names both segments of its answer");
});

test("between tools: a pause between two operations stops the second; control.json and state.json are persisted; resume runs the second", async t => {
  const { root } = await newTask(t);
  const holder: { engine?: LightweightEngine } = {};
  const tools = new ScriptedTools(async (operation, number) => {
    if (number === 1) await holder.engine!.pause();
    return { outcome: "completed", summary: `op ${operation.position}` };
  });
  const provider = new ScriptedProvider((request, number) => (number === 1 ? { text: toolBlock([{ tool: "list_files" }, { tool: "read_file", path: "sources/a.txt" }]), finishReason: "stop" } : syntheticAnswer(request)));
  const engine = await LightweightEngine.open(root, { provider, tools });
  holder.engine = engine;
  const paused = await engine.advance();
  assert.deepEqual(paused.view.machine, { kind: "waiting_user", reason: "user_paused" });
  assert.equal(tools.count, 1, "the second operation did not run");
  assert.deepEqual((await readState(root)).machine, { kind: "waiting_user", reason: "user_paused" }, "persisted in state.json");
  assert.equal((await readJson<{ request: string }>(root, "control.json")).request, "pause", "persisted in control.json");
  assert.equal(provider.count, 1);
  const resumed = await engine.resume();
  assert.deepEqual(resumed.view.position?.delivered, [FIRST]);
  assert.equal(tools.count, 2);
  assert.equal(await used(root), 1);
});

test("between tools: a stop aborts the running operation, which is returned as interrupted; the next one does not run until resume", async t => {
  const { root } = await newTask(t);
  const started = deferred<void>();
  const tools = new ScriptedTools((operation, number) => {
    if (number > 1) return { outcome: "completed", summary: `op ${operation.position}` };
    started.resolve();
    return new Promise((_resolve, reject) => operation.signal.addEventListener("abort", () => reject(new Error("aborted by the stop"))));
  });
  const provider = new ScriptedProvider((request, number) => (number === 1 ? { text: toolBlock([{ tool: "list_files" }, { tool: "read_file", path: "sources/a.txt" }]), finishReason: "stop" } : syntheticAnswer(request)));
  const engine = await LightweightEngine.open(root, { provider, tools });
  const running = engine.advance();
  await started.promise;
  await engine.stop();
  const stopped = await running;
  assert.deepEqual(stopped.view.machine, { kind: "waiting_user", reason: "user_stopped" });
  const op = await readJson<ToolOpRecord>(root, toolRoundPaths(provider.callIds[0]).op(1));
  assert.equal(op.status, "result_saved");
  assert.equal(op.result?.outcome, "interrupted");
  assert.equal(tools.count, 1);
  const resumed = await engine.resume();
  assert.deepEqual(resumed.view.position?.delivered, [FIRST]);
  assert.equal(tools.count, 2);
  assert.match(provider.requests[1].requestText, /Entry 1 \(list_files\): interrupted\./);
});

test("restart: an operation that was running when the process died is returned as interrupted, never run again, and the round is not counted again", async t => {
  const { root } = await newTask(t);
  const tools = new ScriptedTools();
  const provider = new ScriptedProvider((request, number) => (number === 1 ? { text: toolBlock([{ tool: "list_files" }, { tool: "read_file", path: "sources/a.txt" }]), finishReason: "stop" } : syntheticAnswer(request)));
  let opWrites = 0, dead = false;
  const crashing = new LightweightEngine(root, { provider, tools, store: { lockOwnerPid: CRASHED_PID, isProcessAlive: pid => pid !== CRASHED_PID, beforeWrite: relative => {
    if (dead) throw new Error("simulated crash: the process is gone");
    if (relative.endsWith("/ops/01.json") && ++opWrites === 3) { dead = true; throw new Error("simulated crash before the result was saved"); }
  } } });
  await crashing.advance().catch(() => undefined);
  assert.ok(dead);
  assert.equal(tools.count, 1);
  assert.equal(await used(root), 1);
  discardTaskRuntime(root);
  const engine = await restart(root, { provider, tools, store: restartedStore() });
  const result = await engine.advance();
  assert.deepEqual(result.view.position?.delivered, [FIRST]);
  assert.equal(tools.count, 2, "operation 1 is not run again; operation 2 runs");
  assert.equal(await used(root), 1, "not counted again");
  const op = await readJson<ToolOpRecord>(root, toolRoundPaths(provider.callIds[0]).op(1));
  assert.equal(op.result?.outcome, "interrupted");
  assert.match(provider.requests[1].requestText, /Entry 1 \(list_files\): interrupted\. The operation was running when the engine stopped/);
  assert.equal((await readJsonLines<RunEvent>(root, "run/events.jsonl")).filter(event => event.kind === "technical_pause").length, 0, "no pause");
});

test("the writing reserve: when the remaining request budget is below it, the request offers no tools and says why", async t => {
  const { root } = await newTask(t);
  const tools = new ScriptedTools();
  const provider = new ScriptedProvider();
  const engine = await LightweightEngine.open(root, { provider, tools });
  await engine.setRequestLimit(5);
  await engine.setRunConfig({ writingReserveRequests: 6 });
  await engine.advance();
  const request = provider.requests[0].requestText;
  assert.ok(request.includes(NO_TOOLS));
  // M12a part B (decision D8): the reserve of 6 is divided among the four writing stages (1, 1, 2, 2; the remainder to the later ones),
  // all still kept at the first stage; the reason sentence gives the figures recorded with the request (decision D15).
  const kept = (["manuscript_draft", "manuscript_review", "journal_fit_review", "final_report"] as const).map((stage, index) => `${stageLabel(stage)} ${[1, 1, 2, 2][index]}`);
  const detail = `requests: 5 remain, 6 kept for the later writing stages (${kept.join(", ")})`;
  assert.ok(request.includes(fillCommon("reason-budget-reserve", { detail })), request);
  const meta = await readMeta(root, provider.callIds[0]);
  assert.deepEqual([meta.wrapUp, meta.wrapUpDetail], ["budget_reserve", detail]);
  assert.ok(!/\(0\)/.test(request), "no figure filled in for want of one");
  assert.equal((await engine.setRunConfig({ roundCap: -1 })).rejection?.checkId, "operation-input-invalid");
});

test("promptText: for every offered tool the capability text quotes each registry entry that applies to it, verbatim", async t => {
  const { root } = await newTask(t);
  const store = new FileRunStore(root);
  const state = await readState(root);
  for (const tool of TOOL_NAMES) {
    const composed = await composeRequest(store, state, "call-00000000-0000-4000-8000-000000000001", "0.0.2", {
      plan: { purpose: "stage" }, offeredTools: [tool], withheld: null, roundsUsed: 0, roundCap: 8, answerSoFar: [], continuation: null, toolRounds: [],
    });
    for (const checkId of checksForTool(tool)) assert.ok(composed.text.includes(registryEntry(checkId).promptText), `${tool}: ${checkId}`);
    assert.ok(composed.text.includes(`- ${tool}: `));
  }
  const none = await composeRequest(store, state, "call-00000000-0000-4000-8000-000000000002", "0.0.2", {
    plan: { purpose: "stage" }, offeredTools: [], withheld: { reason: "no_tools_configured" }, roundsUsed: 0, roundCap: 8, answerSoFar: [], continuation: null, toolRounds: [],
  });
  assert.ok(none.text.includes(NO_TOOLS) && !none.text.includes(registryEntry("tool-path-outside-task").promptText));
  for (const checkId of ["file-name-normalization", "continuation-splice", "line-ending-normalization"] as const) assert.ok(none.text.includes(registryEntry(checkId).promptText), `the delivery format quotes ${checkId}`);
});

test("waiting for the next request never leaves a tool round half registered after a restart between its record and its count", async t => {
  const { root } = await newTask(t);
  const tools = new ScriptedTools();
  const provider = new ScriptedProvider((request, number) => (number === 1 ? { text: toolBlock([{ tool: "read_file", path: "../x" }, { tool: "list_files" }]), finishReason: "stop" } : syntheticAnswer(request)));
  let dead = false;
  const crashing = new LightweightEngine(root, { provider, tools, store: { lockOwnerPid: CRASHED_PID, isProcessAlive: pid => pid !== CRASHED_PID, beforeWrite: relative => {
    if (dead) throw new Error("simulated crash");
    if (relative === "run/rounds.json") { dead = true; throw new Error("simulated crash before the round count"); }
  } } });
  await crashing.advance().catch(() => undefined);
  assert.ok(dead);
  assert.equal(await used(root), 0);
  const engine = await restart(root, { provider, tools, store: restartedStore() });
  assert.deepEqual((await engine.advance()).view.position?.delivered, [FIRST]);
  assert.equal(await used(root), 1);
  const rejections = (await readJsonLines<RunEvent>(root, "run/events.jsonl")).filter(event => event.kind === "rejection");
  assert.equal(rejections.length, 1, "the rejection event is written once");
  const metas: CallMeta[] = await Promise.all(provider.callIds.map(callId => readMeta(root, callId)));
  assert.equal(metas.filter(meta => meta.status === "received").length, 2);
  assert.ok(!isPause((await engine.getState())));
});

test("a tool that throws or returns something that is not a result is a failed operation returned to the model, never a pause", async t => {
  const { root } = await newTask(t);
  const tools = new ScriptedTools((_operation, number) => {
    if (number === 1) throw new Error("file not found: sources/a.txt");
    return { nonsense: true } as never;
  });
  const provider = new ScriptedProvider((request, number) => (number === 1 ? { text: toolBlock([{ tool: "read_file", path: "sources/a.txt" }, { tool: "list_files" }]), finishReason: "stop" } : syntheticAnswer(request)));
  const result = await (await LightweightEngine.open(root, { provider, tools })).advance();
  assert.deepEqual(result.view.position?.delivered, [FIRST]);
  const second = provider.requests[1].requestText;
  assert.match(second, /Entry 1 \(read_file\): failed\. The tool raised an error: Error: file not found: sources\/a\.txt/);
  assert.match(second, /Entry 2 \(list_files\): failed\. The tool executor returned something that is not a tool result/);
  assert.equal((await readJsonLines<RunEvent>(root, "run/events.jsonl")).filter(event => event.kind === "technical_pause").length, 0);
});

test("refunded rounds are never counted (charter 7.1); every stage stays bounded (charter 6): after as many refunds as the cap, the next request offers no tools and says why", async t => {
  const { root } = await newTask(t, { roundCap: 2 });
  const tools = new ScriptedTools();
  const provider = new ScriptedProvider(request => (request.requestText.includes(NO_TOOLS) ? syntheticAnswer(request)
    : { text: toolBlock([{ tool: "search", query: "x", maxResults: 7 }]), finishReason: "stop" }));
  const result = await (await LightweightEngine.open(root, { provider, tools, toolLimits: { "search.maxResults": { min: 10, max: 5 } } })).advance();
  assert.deepEqual(result.view.position?.delivered, [FIRST]);
  const answers = await rounds(root);
  assert.deepEqual(answers.map(answer => answer.refunded?.checkId ?? null), ["tool-rule-unsatisfiable", "tool-rule-unsatisfiable"], "every round with a local defect is refunded");
  assert.equal(await used(root), 0, "no supplementary round was consumed by a local defect");
  assert.equal(provider.count, 3, "two refunded tool rounds (as many as the cap), then a request without tools");
  const promised = registryEntry("tool-rule-unsatisfiable").promptText;
  for (const request of provider.requests.slice(0, 2)) {
    assert.match(request.requestText, /Supplementary rounds used in this stage: 0 of 2/);
    assert.ok(request.requestText.includes(promised), "the rule the model reads says what happens, bound included");
  }
  assert.match(promised, /the round is not counted\. When as many rounds as the round cap have been refunded this way in one stage, the next request of that stage offers no tools/);
  const last = provider.requests[2].requestText;
  assert.ok(last.includes(NO_TOOLS));
  assert.ok(last.includes("In this stage 2 tool rounds were not counted because a local rule of the application could not be satisfied"), "the reason is stated");
  assert.equal((await readMeta(root, provider.callIds[2])).wrapUp, "local_defect_bound");
  assert.ok(!(await readDelivery(root, FIRST)).localNotes.some(note => note.kind === "refund_bound"), "no round is counted for a local defect");
});

test("a tool request block keeps every request and all other text: JSON values one per line and text after them are all read; the text goes back verbatim with the next request (review of M3)", async t => {
  const { root } = await newTask(t);
  const tools = new ScriptedTools();
  const block = "{\"tool\":\"list_files\"}\n{\"tool\":\"read_file\",\"path\":\"task.json\"}\nTRAILING-MODEL-TEXT: my interim analysis of the problem.";
  const provider = new ScriptedProvider((request, number) => (number === 1 ? { text: `OUTSIDE-BEFORE text.\n=== AP:TOOL-REQUESTS ===\n${block}\n`, finishReason: "stop" } : syntheticAnswer(request)));
  await (await LightweightEngine.open(root, { provider, tools })).advance();
  assert.deepEqual(tools.operations.map(op => op.tool), ["list_files", "read_file"], "the second request is executed too");
  const second = provider.requests[1].requestText;
  assert.match(second, /Entry 1 \(list_files\): completed\./);
  assert.match(second, /Entry 2 \(read_file\): completed\./);
  assert.ok(second.includes("TRAILING-MODEL-TEXT: my interim analysis of the problem."), "the text inside the block goes back");
  assert.ok(second.includes("OUTSIDE-BEFORE text."));
  const round = await readJson<{ blockForms: string[]; blocksWithText?: { block: number; text: string }[] }>(root, toolRoundPaths(provider.callIds[0]).round);
  assert.deepEqual(round.blockForms, ["json_with_text"]);
  assert.deepEqual(round.blocksWithText, [{ block: 1, text: `${block}\n` }]);
  const notes = (await readDelivery(root, FIRST)).localNotes;
  assert.ok(notes.some(note => note.checkId === "tool-block-lenient-reading" && note.text.includes("returned verbatim")), "the lenient reading is a registered rewrite");

  const fenced = await newTask(t);
  const fencedTools = new ScriptedTools();
  const prose = "Please run these first:\n```json\n[{\"tool\":\"list_files\"}]\n```\nPROSE-MARKER: why I need it.";
  const fencedProvider = new ScriptedProvider((request, number) => (number === 1 ? { text: `=== AP:TOOL-REQUESTS ===\n${prose}\n`, finishReason: "stop" } : syntheticAnswer(request)));
  await (await LightweightEngine.open(fenced.root, { provider: fencedProvider, tools: fencedTools })).advance();
  assert.equal(fencedTools.count, 1);
  const next = fencedProvider.requests[1].requestText;
  assert.ok(next.includes("Please run these first:") && next.includes("PROSE-MARKER: why I need it."), "prose around fenced JSON goes back");
});

test("a none-like word in brackets or quotes ([none], {none}, [N/A], [\"none\"]) requests nothing: the answer is delivered at once, no round, no rejection (review of M3)", async t => {
  for (const none of ["[none]", "{none}", "[N/A]", "[None needed]", "[\"none\"]", "['none']", "[no tools]"]) {
    const { root } = await newTask(t);
    const tools = new ScriptedTools();
    const provider = new ScriptedProvider(() => ({ text: `# Full stage delivery\n\nComplete body.\n=== AP:TOOL-REQUESTS ===\n${none}\n`, finishReason: "stop" }));
    const result = await (await LightweightEngine.open(root, { provider, tools })).advance();
    assert.deepEqual(result.view.position?.delivered, [FIRST], none);
    assert.equal(provider.count, 1, `${none}: one request`);
    assert.deepEqual(await rounds(root), [], `${none}: no round`);
    assert.equal((await readJsonLines<RunEvent>(root, "run/events.jsonl")).filter(event => event.kind === "rejection").length, 0, `${none}: no rejection`);
  }
});

test("lenient JSON reading never changes a string value: trailing commas and typographic quotes are read only outside strings; the content is written as the model wrote it (review of M3)", async t => {
  const { root } = await newTask(t);
  const tools = new ScriptedTools();
  const content = "xs = [1, 2, ]\nprint({1: 2, })\nprint(\"a, ]\")  # “quoted”\n";
  const block = `[{"tool":"write_file","path":"working/a.py","content":${JSON.stringify(content)}},\n {“tool”: “python”, “entrypoint”: “working/a.py”, “args”: [“x, }”]},]`;
  const provider = new ScriptedProvider((request, number) => (number === 1 ? { text: `=== AP:TOOL-REQUESTS ===\n${block}\n`, finishReason: "stop" } : syntheticAnswer(request)));
  await (await LightweightEngine.open(root, { provider, tools })).advance();
  assert.deepEqual(tools.operations.map(op => op.params), [{ path: "working/a.py", content }, { entrypoint: "working/a.py", args: ["x, }"] }]);
  const round = await readJson<{ blockForms: string[] }>(root, toolRoundPaths(provider.callIds[0]).round);
  assert.deepEqual(round.blockForms, ["json+repaired"]);
  assert.ok((await readDelivery(root, FIRST)).localNotes.some(note => note.checkId === "tool-block-lenient-reading" && note.text.includes("outside string values")));
});

test("a tool result whose record could not be written once is kept and saved at the retry: the operation is completed, never run again, never reported as interrupted (review of M3)", async t => {
  const { root } = await newTask(t);
  const tools = new ScriptedTools();
  const provider = new ScriptedProvider((request, number) => (number === 1 ? { text: toolBlock([{ tool: "read_file", path: "sources/a.txt" }, { tool: "list_files" }]), finishReason: "stop" } : syntheticAnswer(request)));
  let opWrites = 0;
  const engine = await LightweightEngine.open(root, { provider, tools, store: { beforeWrite: relative => {
    if (relative.endsWith("/ops/01.json") && ++opWrites === 3) throw Object.assign(new Error("injected transient failure of the result record"), { code: "EIO" });
  } } });
  const paused = await engine.advance();
  assert.ok(isPause(paused.view, "storage_io"));
  assert.equal(tools.count, 1);
  const retried = await engine.executeExit("retry");
  assert.equal(retried.rejection, undefined);
  assert.deepEqual(retried.view.position?.delivered, [FIRST]);
  assert.deepEqual(tools.operations.map(op => op.tool), ["read_file", "list_files"], "operation 1 ran once");
  const op = await readJson<ToolOpRecord>(root, toolRoundPaths(provider.callIds[0]).op(1));
  assert.equal(op.result?.outcome, "completed");
  assert.match(provider.requests[1].requestText, /Entry 1 \(read_file\): completed\./);
});

test("one round per answer whatever the number of rejected entries; the next request lists every rejection at once (review of M3)", async t => {
  const { root } = await newTask(t, { roundCap: 3 });
  const tools = new ScriptedTools();
  const provider = new ScriptedProvider((request, number) => (number === 1
    ? { text: toolBlock([{ tool: "read_file", path: "../a" }, { tool: "teleport" }, { tool: "read_file" }, { tool: "list_files" }]), finishReason: "stop" } : syntheticAnswer(request)));
  await (await LightweightEngine.open(root, { provider, tools })).advance();
  const answers = await rounds(root);
  assert.deepEqual([answers.length, answers[0].rejected, answers[0].executable], [1, 3, 1]);
  assert.equal(await used(root), 1, "three rejected entries, one round");
  const second = provider.requests[1].requestText;
  for (const position of [1, 2, 3]) assert.match(second, new RegExp(`Entry ${position}( \\([a-z_]+\\))?: not executed\\.`), `rejection ${position} is listed`);
  assert.match(second, /Supplementary rounds used in this stage: 1 of 3/);
});

test("the round cap holds across a restart in the middle of a stage, and a change of roundCap in the middle of a stage applies to the next request (review of M3)", async t => {
  const { root } = await newTask(t, { roundCap: 3 });
  const tools = new ScriptedTools();
  let pauseAt = 3; // the third answer arrives while paused: saved, not yet a round
  const holder: { engine?: LightweightEngine } = {};
  const provider = new ScriptedProvider(async request => {
    if (request.requestText.includes(NO_TOOLS)) return syntheticAnswer(request);
    if (provider.count === pauseAt) await holder.engine!.pause();
    return { text: toolBlock([{ tool: "list_files" }]), finishReason: "stop" };
  });
  holder.engine = await LightweightEngine.open(root, { provider, tools });
  const paused = await holder.engine.advance();
  assert.deepEqual(paused.view.machine, { kind: "waiting_user", reason: "user_paused" });
  assert.equal(await used(root), 2, "two rounds counted before the restart");
  holder.engine = await restart(root, { provider, tools });
  pauseAt = 0;
  const resumed = await holder.engine.resume();
  assert.deepEqual(resumed.view.position?.delivered, [FIRST]);
  assert.equal(await used(root), 3, "the third round is the last one after the restart");
  const requests = provider.requests.map(request => request.requestText);
  assert.ok(requests.at(-1)!.includes("The supplementary rounds of this stage are used up (3 of 3)."));
  assert.equal(requests.filter(text => !text.includes(NO_TOOLS)).length, 3, "exactly three requests offered tools");

  const second = await newTask(t, { roundCap: 5 });
  const tools2 = new ScriptedTools();
  const holder2: { engine?: LightweightEngine } = {};
  const provider2 = new ScriptedProvider(async request => {
    if (request.requestText.includes(NO_TOOLS)) return syntheticAnswer(request);
    if (provider2.count === 1) await holder2.engine!.setRunConfig({ roundCap: 1 });
    return { text: toolBlock([{ tool: "list_files" }]), finishReason: "stop" };
  });
  holder2.engine = await LightweightEngine.open(second.root, { provider: provider2, tools: tools2 });
  await holder2.engine.advance();
  assert.equal(provider2.count, 2, "one tool round, then the request after it offers no tools under the new cap");
  assert.ok(provider2.requests[1].requestText.includes("The supplementary rounds of this stage are used up (1 of 1)."));
});

test("promptText, independently of checksForTool: every check an entry of a tool can actually trigger is listed for that tool, and its promptText is quoted in the capability text (review of M3)", async t => {
  const { root } = await newTask(t);
  const store = new FileRunStore(root);
  const state = await readState(root);
  const badLimits = Object.fromEntries(LIMIT_NAMES.map(name => [name, { min: 10, max: 5 }])) as unknown as ToolLimits;
  const values: unknown[] = [undefined, null, "", "  ", "x", "../x", "/abs", "C:/x", "working/a.py", "sources/a.txt", "a.py", "https://example.org/x", "ftp://x", 7, -5, 500, "20", 1.5, [], ["a"],
    Array.from({ length: 200 }, () => "a"), { nested: true }, true, "prefer_tex", "zzz", "a/b", "con"];
  for (const tool of TOOL_NAMES) {
    const spec = TOOL_CATALOGUE.find(item => item.name === tool)!;
    const keys = [...new Set(["tool", "name", "arguments", "unknown_key", ...spec.params.flatMap(param => [param.key, ...param.aliases])])];
    const required = Object.fromEntries(spec.params.filter(param => param.required).map(param => [param.key,
      param.kind === "path" ? (tool === "python" ? "working/a.py" : tool === "write_file" ? "working/a.txt" : "sources/a.txt") : param.kind === "url" ? "https://example.org/x" : "x"]));
    const entries: unknown[] = [];
    for (const key of keys) for (const value of values) {
      entries.push({ tool, [key]: value });
      entries.push({ tool, ...required, [key]: value });
    }
    entries.push("not an object", 42, { tool: "teleport" });
    const triggered = new Set<string>(["tool-parameter-unexecutable", "tool-block-lenient-reading"]); // an unreadable block; the lenient reading of any block
    for (const limits of [DEFAULT_TOOL_LIMITS, badLimits])
      for (const entry of checkToolEntries(entries, [tool], limits))
        for (const item of [...entry.problems, ...entry.adjustments, ...entry.defects]) triggered.add(item.checkId);
    const listed = new Set<string>(checksForTool(tool));
    for (const checkId of triggered) assert.ok(listed.has(checkId), `${tool}: ${checkId} can be triggered, so its rule must be listed for the tool`);
    const composed = await composeRequest(store, state, "call-00000000-0000-4000-8000-000000000003", "0.0.2", {
      plan: { purpose: "stage" }, offeredTools: [tool], withheld: null, roundsUsed: 0, roundCap: 8, answerSoFar: [], continuation: null, toolRounds: [],
    });
    for (const checkId of triggered) assert.ok(composed.text.includes(registryEntry(checkId as Parameters<typeof registryEntry>[0]).promptText), `${tool}: the rule of ${checkId} is quoted`);
  }
});
