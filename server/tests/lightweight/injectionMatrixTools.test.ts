// Crash and write-failure injection matrix, engine core M3 part one (standing rule: every new
// persistent write joins the matrix): a stage with a tool round (one rejected entry, two operations)
// and a structured delivery (research note, two issues sections, a file block). Each write that M3
// added is injected twice, as a failed write and as a crash; the task is then reopened as after a
// restart and driven to delivery. No round is lost or counted twice, no operation runs twice, the
// rejection event is written once, and the revision record holds the stage's entry exactly once.
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { callPaths } from "../../src/lightweight/calls.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import type { RunEvent } from "../../src/lightweight/events.js";
import { readRevisionIndex } from "../../src/lightweight/revisionRecord.js";
import type { RoundsFile } from "../../src/lightweight/rounds.js";
import { LIGHTWEIGHT_STAGES, stageDirectory } from "../../src/lightweight/stages.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import { toolRoundPaths, type ToolOpRecord } from "../../src/lightweight/toolRounds.js";
import type { ProviderRequest } from "../../src/lightweight/types.js";
import { M3_WRITE } from "./helpers/matrix.js";
import { assertRecordsAgree } from "./helpers/m3WriteScenarios.js";
import { ScriptedProvider } from "./helpers/scriptedProvider.js";
import { ScriptedTools, structuredAnswer, toolBlock } from "./helpers/scriptedTools.js";
import { assertInvariants, copyTask, crashingStore, injector, normalizeWrite, readDelivery, readJson, readJsonLines, readState, readText, restart, restartedStore } from "./helpers/taskFixture.js";

const FIRST = LIGHTWEIGHT_STAGES[0].id;
const TOOL_ANSWER = toolBlock([{ tool: "read_file", path: "sources/a.txt" }, { tool: "read_file", path: "../escape.txt" }, { tool: "list_files", path: "sources" }], "Before the tools.\n");
const DELIVERY = structuredAnswer({ body: "Tool stage body.\n", note: "Note after the tool stage.\n", issues: ["Issue one.\n", "Issue two.\n"], files: [{ name: "result.csv", content: "a\n1\n" }] });
/** The answer depends only on the request: a request that returns tool results gets the delivery. */
const answerFor = (requestText: string) => (requestText.includes("## Tool rounds of this stage") ? DELIVERY : TOOL_ANSWER);
const author = () => new ScriptedProvider((request: ProviderRequest) => ({ text: answerFor(request.requestText), finishReason: "stop" }));

async function driveToDelivery(engine: LightweightEngine, root: string): Promise<void> {
  for (let step = 0; step < 12; step++) {
    const state = await readState(root);
    if (state.position.delivered.includes(FIRST)) return;
    const view = await engine.getState();
    if (view.machine.kind === "technical_pause") {
      if (view.machine.cause === "storage_io") assert.equal((await engine.executeExit("retry")).rejection, undefined);
      else if (view.machine.cause === "call_outcome_unknown") {
        const callId = view.openCall!.callId;
        const text = answerFor(await readText(root, callPaths(callId).request));
        assert.equal((await engine.executeExit("import_manual_answer", { callId, text, declaredAuthorKind: "test-recovery" })).rejection, undefined);
      } else assert.fail(`unexpected pause ${view.machine.cause}: ${view.machine.detail}`);
    } else assert.equal((await engine.advance()).rejection, undefined);
  }
  assert.fail("the stage was not delivered");
}

async function runCell(t: TestContext, index: number, mode: "fail" | "crash", label: string): Promise<void> {
  const root = await copyTask(t, null);
  const provider = author();
  const tools = new ScriptedTools();
  const inject = injector({ index, mode });
  await new LightweightEngine(root, { provider, tools, store: crashingStore(inject) }).advance().catch(() => undefined);
  assert.equal(normalizeWrite(inject.writes[index] ?? "(no such write)"), label, "the injected write is the one the cell names");
  const engine = await restart(root, { provider, tools, store: restartedStore() });
  await assertInvariants(root);
  await driveToDelivery(engine, root);
  await assertInvariants(root);
  await assertRecordsAgree(root); // review of M3: the registry, the state and the revision index agree

  const answers = (await readJson<RoundsFile>(root, "run/rounds.json")).byStage[FIRST]?.answers ?? [];
  assert.equal(answers.length, 1, "the tool round is counted once: never lost, never twice");
  assert.equal(answers[0].refunded, null);
  const positions: number[] = tools.operations.map(op => op.position);
  assert.ok(positions.every(position => position === 1 || position === 3), "the rejected entry never runs");
  assert.equal(new Set(positions).size, positions.length, "no operation runs twice");
  for (const position of [1, 3]) {
    const op = await readJson<ToolOpRecord>(root, toolRoundPaths(answers[0].callId).op(position));
    assert.equal(op.status, "result_saved");
    if (!tools.operations.some(op => op.position === position)) assert.equal(op.result?.outcome, "interrupted", "an operation that never ran after a crash cannot be completed");
  }
  const events = await readJsonLines<RunEvent>(root, "run/events.jsonl");
  assert.equal(events.filter(event => event.kind === "rejection" && event.origin === "model").length, 1, "the rejection is recorded once");
  const revisionIndex = await readRevisionIndex(new FileRunStore(root));
  assert.equal(revisionIndex.filter(entry => entry.kind === "entry" && entry.stageId === FIRST).length, 1, "the revision record holds the stage's entry once");
  const record = await readText(root, "run/revision-record.md");
  assert.equal(record.split("Issue one.").length, 2, "and its text once");
  assert.equal(await readText(root, "run/current-research.md"), "Note after the tool stage.\n");
  assert.equal(await readText(root, "run/versions/research-note-01-reference_intake.md"), "Note after the tool stage.\n");
  const delivery = await readDelivery(root, FIRST);
  assert.deepEqual(delivery.files, [`${stageDirectory(FIRST)}/files/result.csv`]);
  assert.equal(await readText(root, delivery.bodyPath), "Tool stage body.\n");
  assert.equal(new Set(provider.callIds).size, provider.callIds.length);
  assert.ok(provider.count <= 2, "no call is sent twice");
}

test("injection matrix (M3): tool round, operations, research note version, issues, file block, revision record, registry", async t => {
  const probe = await copyTask(t, null);
  const record = injector();
  const result = await new LightweightEngine(probe, { provider: author(), tools: new ScriptedTools(), store: { beforeWrite: record.hook } }).advance();
  assert.deepEqual(result.view.position?.delivered, [FIRST]);
  const labels = record.writes.map(normalizeWrite);
  for (const point of ["run/rounds.json", "tool-round.json", "outside-text.md", "/ops/01.json", "/ops/03.json", "versions/research-note-01", "issues-and-revisions.md",
    "/files/result.csv", "append:run/revision-record.md", "append:run/revision-record-index.jsonl", "run/registry.json", "append:run/events.jsonl"])
    assert.ok(labels.some(label => label.includes(point)), `write point ${point} was observed`);
  const cells = labels.map((label, index) => ({ label, index })).filter(cell => M3_WRITE.test(cell.label));
  assert.ok(cells.length >= 15, `${cells.length} M3 write points`);
  for (const cell of cells) for (const mode of ["fail", "crash"] as const)
    await t.test(`${mode} before write #${cell.index + 1} (${cell.label})`, async sub => { await runCell(sub, cell.index, mode, cell.label); });
});
