// Scenarios for the injection matrix of the writes that engine core M3 code makes to engine core M2
// paths (review of M3: the M3 matrices chose cells by path, so state.json and call files written by
// tool rounds, continuations, technical retries, shrink resends, wrap-ups and the retry_wrapup exit
// were never injected). Each scenario runs one operation; a cell fails or crashes one write of it,
// restarts, drives the stage to delivery and checks the records. The quick layer injects the M2-path
// writes after the M3 code takes over (injectionMatrixM3Paths*.test.ts); the V2 layer injects every
// write (v2/m3FullMatrix.v2.ts).
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import type { TestContext } from "node:test";
import { callPaths } from "../../../src/lightweight/calls.js";
import { LightweightEngine, type EngineOptions } from "../../../src/lightweight/engine.js";
import type { RunEvent } from "../../../src/lightweight/events.js";
import type { RegistryFile } from "../../../src/lightweight/researchRecords.js";
import { readRevisionIndex } from "../../../src/lightweight/revisionRecord.js";
import type { RoundsFile } from "../../../src/lightweight/rounds.js";
import { LIGHTWEIGHT_STAGES, type StageId } from "../../../src/lightweight/stages.js";
import { FileRunStore } from "../../../src/lightweight/store.js";
import { ProviderFailure, type ProviderAnswer, type ProviderRequest } from "../../../src/lightweight/types.js";
import { ScriptedProvider } from "./scriptedProvider.js";
import { ScriptedTools, structuredAnswer, toolBlock } from "./scriptedTools.js";
import {
  assertInvariants, copyTask, crashingStore, exists, injector, newTask, normalizeWrite, readBytes, readJson, readJsonLines, readState, readText, restart, restartedStore,
} from "./taskFixture.js";

export const FIRST: StageId = LIGHTWEIGHT_STAGES[0].id;
const THIRD: StageId = LIGHTWEIGHT_STAGES[2].id;
const DELIVERY = structuredAnswer({ body: "Scenario body.\n", note: "Scenario note.\n", issues: ["Scenario issue.\n"] });
const CUT = "Truncated part of the answer. ";

/** Paths written by engine core M2 code; the M3 code points that write them are the cells of the quick layer. */
export const M2_PATH = /^(write|append):(run\/state\.json|calls\/<call>\/(request\.md|inputs\.json|meta\.json|answer\.txt|partial-answer\.txt))$/;

export interface WriteScenario {
  name: string;
  /** Stage the scenario delivers. */
  stageId: StageId;
  /** A task ready for the operation (a pause to exit from, for example). */
  template(t: TestContext): Promise<string>;
  /** The provider and tools of every engine of one cell; the answer depends only on the request text. */
  actors(): { provider: ScriptedProvider; tools?: ScriptedTools; options?: Partial<EngineOptions> };
  /** The operation whose writes are injected (default: one advance). */
  operation?(engine: LightweightEngine): Promise<unknown>;
  /** The provider call at which the M3 code takes over: writes before it are engine core M2's. */
  m3From: number;
  /** Most provider calls the whole cell may make. */
  maxCalls: number;
  /** The answer a user imports for a call whose outcome became unknown (the text the author would have sent, as a whole answer). */
  manual(requestText: string): string;
  check(root: string): Promise<void>;
}

const answerFor = (text: string): ProviderAnswer => (text.includes("## Tool rounds of this stage") || !text.includes("## Tools offered")
  ? { text: DELIVERY, finishReason: "stop" } : { text: toolBlock([{ tool: "list_files" }, { tool: "read_file", path: "task.json" }]), finishReason: "stop" });
/** Truncated until a wrap-up request (after the continuations, or sent again by retry_wrapup), which gets the delivery. */
const truncatedUntilWrapUp = (request: ProviderRequest): ProviderAnswer => (request.requestText.includes("## Wrap-up") ? { text: DELIVERY, finishReason: "stop" } : { text: CUT, finishReason: "length" });

export const WRITE_SCENARIOS: WriteScenario[] = [
  {
    name: "tool round: the state after the round and the next call",
    stageId: FIRST, m3From: 1, maxCalls: 2,
    template: async t => (await newTask(t)).root,
    actors: () => ({ provider: new ScriptedProvider(request => answerFor(request.requestText)), tools: new ScriptedTools() }),
    manual: text => answerFor(text).text,
    async check(root) {
      const answers = (await readJson<RoundsFile>(root, "run/rounds.json")).byStage[FIRST]?.answers ?? [];
      assert.equal(answers.length, 1, "the tool round is counted once");
    },
  },
  {
    name: "continuation: the continuation call opened after a truncated answer",
    stageId: FIRST, m3From: 1, maxCalls: 2,
    template: async t => (await newTask(t)).root,
    actors: () => ({ provider: new ScriptedProvider(request => (request.requestText.includes("## Continuation") ? { text: DELIVERY, finishReason: "stop" } : { text: CUT, finishReason: "length" })) }),
    manual: text => (text.includes("## Continuation") ? DELIVERY : CUT + DELIVERY),
    async check(root) {
      // Joined from its two segments, or imported whole when the first call's outcome became unknown.
      if (await exists(root, "stages/01-reference_intake/answer-spliced.txt")) assert.equal(await readText(root, "stages/01-reference_intake/answer-spliced.txt"), CUT + DELIVERY);
      assert.equal(await readText(root, "run/current-research.md"), "Scenario note.\n");
    },
  },
  {
    name: "technical retry: the call not delivered and its resend",
    stageId: FIRST, m3From: 1, maxCalls: 3,
    template: async t => (await newTask(t)).root,
    actors: () => {
      let failed = false;
      return { provider: new ScriptedProvider(request => { if (!failed) { failed = true; throw new ProviderFailure("not_sent", "HTTP 429 rate limited", 429); } return answerFor(request.requestText); }),
        options: { runtime: { technicalRetryDelaysMs: [0, 0, 0] } } };
    },
    manual: text => answerFor(text).text,
    async check() { /* delivered once: the common checks */ },
  },
  {
    // The third stage: the first has nothing the ladder could shrink (M4 review: such a rejection pauses at
    // once). Here level three (the first stage's body) and the older revision entry go by path at reduced.
    name: "shrink resend: the reduced state and the resend",
    stageId: THIRD, m3From: 1, maxCalls: 3,
    async template(t) {
      const { root } = await newTask(t);
      const engine = await LightweightEngine.open(root, { provider: new ScriptedProvider(() => ({ text: DELIVERY, finishReason: "stop" })) });
      for (let index = 0; index < 2; index++) assert.equal((await engine.advance()).rejection, undefined);
      return root;
    },
    actors: () => {
      let failed = false;
      return { provider: new ScriptedProvider(request => { if (!failed) { failed = true; throw new ProviderFailure("context_rejected", "HTTP 413 request too large", 413); } return answerFor(request.requestText); }) };
    },
    manual: text => answerFor(text).text,
    async check(root) { assert.equal((await readState(root)).requestShape, "full", "the shape is full again after the delivery"); },
  },
  {
    name: "wrap-up: the wrap-up call after the continuations",
    stageId: FIRST, m3From: 3, maxCalls: 4,
    template: async t => (await newTask(t)).root,
    actors: () => ({ provider: new ScriptedProvider(truncatedUntilWrapUp) }),
    manual: text => (text.includes("## Wrap-up") ? DELIVERY : CUT + DELIVERY),
    async check() { /* delivered once: the common checks */ },
  },
  {
    name: "retry_wrapup exit: the new wrap-up call",
    stageId: FIRST, m3From: 0, maxCalls: 1,
    async template(t) {
      const { root } = await newTask(t);
      const engine = await LightweightEngine.open(root, { provider: new ScriptedProvider(() => ({ text: CUT, finishReason: "length" })) });
      const paused = await engine.advance();
      assert.equal(paused.view.machine.kind === "technical_pause" && paused.view.machine.cause, "incomplete_after_wrapup");
      return root;
    },
    actors: () => ({ provider: new ScriptedProvider(truncatedUntilWrapUp) }),
    manual: () => DELIVERY,
    operation: engine => engine.executeExit("retry_wrapup"),
    async check() { /* delivered once: the common checks */ },
  },
];

/**
 * M4 writes to engine core M2 paths (standing rule; M4 review): the local notes about a request's
 * composition (problems of model-limits.json, the declared-limit walk, inputs left out) are written to
 * run/state.json before the call's files, so a crash or a failed write never loses them.
 */
export const M4_WRITE_SCENARIOS: WriteScenario[] = [
  {
    name: "declared limit: the notes about the composition, written before the call's files",
    stageId: FIRST, m3From: 0, maxCalls: 2,
    template: async t => (await newTask(t)).root,
    actors: () => ({ provider: new ScriptedProvider(request => answerFor(request.requestText)), options: { modelId: "tiny-model", modelLimits: {
      limits: new Map([["tiny-model", { modelId: "tiny-model", inputTokens: 10 }]]),
      problems: ["model-limits.json models.other-model declares no positive integer inputTokens or contextTokens (received \"big\"); it is not used."],
    } } }),
    manual: text => answerFor(text).text,
    async check(root) {
      const notes = (await readJson<{ localNotes: { kind: string }[] }>(root, "stages/01-reference_intake/delivery.json")).localNotes;
      for (const kind of ["model_limits", "declared_limit"]) assert.equal(notes.filter(note => note.kind === kind).length, 1, `the delivery carries one ${kind} note`);
      assert.deepEqual((await readState(root)).pendingNotes, [], "no note waits for a later delivery");
    },
  },
];

/**
 * The three writes of saving a received answer (receipt in meta.json, answer.txt, status received) are
 * engine core M2 code (calls.ts saveAnswer), injected by injectionMatrix*.test.ts and by the V2 full matrix;
 * the quick-layer M3 matrix leaves them out.
 */
export function isAnswerSave(writes: readonly { label: string }[], index: number): boolean {
  const answer = (at: number) => writes[at]?.label === "write:calls/<call>/answer.txt";
  const meta = writes[index].label === "write:calls/<call>/meta.json";
  return answer(index) || (meta && (answer(index + 1) || answer(index - 1)));
}

/** The writes of the scenario's operation, labelled, with the number of provider calls made before each. */
export async function probeWrites(t: TestContext, scenario: WriteScenario): Promise<{ template: string; writes: { label: string; index: number; calls: number }[] }> {
  const template = await scenario.template(t);
  const probe = await copyTask(t, { root: template });
  const actors = scenario.actors();
  const counts: number[] = [];
  const record = injector(null, () => { counts.push(actors.provider.count); });
  const engine = new LightweightEngine(probe, { provider: actors.provider, tools: actors.tools, ...actors.options, store: { ...restartedStore(), beforeWrite: record.hook } });
  await (scenario.operation ? scenario.operation(engine) : engine.advance());
  assert.ok((await readState(probe)).position.delivered.includes(scenario.stageId), `${scenario.name}: the probe delivers the stage`);
  return { template, writes: record.writes.map((write, index) => ({ label: normalizeWrite(write), index, calls: counts[index] ?? 0 })) };
}

/** Drives until the stage is delivered, choosing the exit a user would for each pause. */
async function drive(engine: LightweightEngine, root: string, scenario: WriteScenario): Promise<void> {
  const { stageId } = scenario;
  for (let step = 0; step < 16; step++) {
    if ((await readState(root)).position.delivered.includes(stageId)) return;
    const view = await engine.getState();
    if (view.machine.kind !== "technical_pause") { assert.equal((await engine.advance()).rejection, undefined); continue; }
    const { cause } = view.machine;
    if (cause === "storage_io") assert.equal((await engine.executeExit("retry")).rejection, undefined);
    else if (cause === "incomplete_after_wrapup") assert.equal((await engine.executeExit("retry_wrapup")).rejection, undefined);
    else if (cause === "call_outcome_unknown") {
      const callId = view.openCall!.callId;
      const answer = scenario.manual(await readText(root, callPaths(callId).request));
      assert.equal((await engine.executeExit("import_manual_answer", { callId, text: answer, declaredAuthorKind: "test-recovery" })).rejection, undefined);
    } else assert.fail(`unexpected pause ${cause}: ${view.machine.detail}`);
  }
  assert.fail(`${stageId} was not delivered`);
}

/** Records derived from each other agree after a delivery: the registry and the state; the revision index and its files. */
export async function assertRecordsAgree(root: string): Promise<void> {
  const state = await readState(root);
  const registry = await readJson<RegistryFile>(root, "run/registry.json");
  assert.deepEqual(registry.position, state.position, "run/registry.json names the stage position of run/state.json");
  assert.equal(registry.deliveries.length, state.position.delivered.length, "one registry entry per delivered stage");
  const store = new FileRunStore(root);
  const index = await readRevisionIndex(store);
  const edited = new Set(index.filter(entry => entry.kind === "external_edit").map(entry => entry.originalPath));
  for (const entry of index) {
    if (entry.kind === "external_edit" ? !(await exists(root, entry.path)) : edited.has(entry.path)) continue;
    const bytes = (await readBytes(root, entry.path)).subarray(0, entry.end);
    assert.equal(createHash("sha256").update(bytes).digest("hex"), entry.prefixSha256, `the index entry ${entry.key} matches the bytes of ${entry.path}`);
  }
}

/** One cell: inject, restart, drive to delivery, check. */
export async function runWriteCell(t: TestContext, scenario: WriteScenario, template: string, index: number, mode: "fail" | "crash", label: string): Promise<void> {
  const root = await copyTask(t, { root: template });
  const actors = scenario.actors();
  const inject = injector({ index, mode });
  const crashing = new LightweightEngine(root, { provider: actors.provider, tools: actors.tools, ...actors.options, store: crashingStore(inject) });
  await (scenario.operation ? scenario.operation(crashing) : crashing.advance()).catch(() => undefined);
  assert.equal(normalizeWrite(inject.writes[index] ?? "(no such write)"), label, "the injected write is the one the cell names");
  const engine = await restart(root, { provider: actors.provider, tools: actors.tools, ...actors.options, store: restartedStore() });
  await assertInvariants(root);
  await drive(engine, root, scenario);
  await assertInvariants(root);
  await assertRecordsAgree(root);
  const state = await readState(root);
  assert.equal(state.position.delivered.at(-1), scenario.stageId, "the scenario's stage is the last delivered");
  assert.equal(state.position.delivered.filter(stageId => stageId === scenario.stageId).length, 1, "delivered once");
  assert.ok(actors.provider.count <= scenario.maxCalls, `at most ${scenario.maxCalls} provider calls (${actors.provider.count})`);
  assert.equal(new Set(actors.provider.callIds).size, actors.provider.callIds.length, "no call is sent twice");
  const revisionIndex = await readRevisionIndex(new FileRunStore(root));
  assert.equal(revisionIndex.filter(entry => entry.kind === "entry" && entry.stageId === scenario.stageId).length, 1, "the revision record holds the stage's entry once");
  const events = await readJsonLines<RunEvent>(root, "run/events.jsonl");
  assert.ok(events.every(event => event.kind !== "technical_pause" || ["storage_io", "call_outcome_unknown", "incomplete_after_wrapup"].includes(event.cause)), "only the pauses the injection can cause");
  if (actors.tools) assert.equal(new Set(actors.tools.operations.map(op => op.position)).size, actors.tools.operations.length, "no operation runs twice");
  await scenario.check(root);
}
