// Crash and write-failure injection matrix, engine core M3 part two: the anchor and research note
// version at Research Contract, the continuation splice, a user goal addition, and the registration
// of an external edit of the revision record. Each M3 write is injected as a failed write and as a
// crash; after a restart the stage is driven to delivery and the records are checked.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { callPaths } from "../../src/lightweight/calls.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import type { RunEvent } from "../../src/lightweight/events.js";
import { ANCHOR_PATH } from "../../src/lightweight/researchRecords.js";
import { readRevisionIndex, REVISION_RECORD_PATH } from "../../src/lightweight/revisionRecord.js";
import { LIGHTWEIGHT_STAGES, stageIndex, type StageId } from "../../src/lightweight/stages.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import type { ProviderAnswer, ProviderRequest } from "../../src/lightweight/types.js";
import { constructedAnswer, constructedNote } from "./helpers/constructed.js";
import { ScriptedProvider } from "./helpers/scriptedProvider.js";
import { structuredAnswer } from "./helpers/scriptedTools.js";
import { assertInvariants, copyTask, crashingStore, injector, newTask, normalizeWrite, readJsonLines, readState, readText, restart, restartedStore } from "./helpers/taskFixture.js";
import { M3_WRITE } from "./helpers/matrix.js";
import { assertRecordsAgree } from "./helpers/m3WriteScenarios.js";

const RC: StageId = "research_target_contract";
const [FIRST, SECOND] = LIGHTWEIGHT_STAGES.map(stage => stage.id);

/** Drives until the stage is delivered, choosing the exit a user would for each pause. */
async function driveTo(engine: LightweightEngine, root: string, stageId: StageId, answer: (requestText: string, callId: string) => string): Promise<void> {
  for (let step = 0; step < 12; step++) {
    if ((await readState(root)).position.delivered.includes(stageId)) return;
    const view = await engine.getState();
    if (view.machine.kind === "technical_pause") {
      if (view.machine.cause === "storage_io") assert.equal((await engine.executeExit("retry")).rejection, undefined);
      else if (view.machine.cause === "call_outcome_unknown") {
        const callId = view.openCall!.callId;
        assert.equal((await engine.executeExit("import_manual_answer", { callId, text: answer(await readText(root, callPaths(callId).request), callId), declaredAuthorKind: "test-recovery" })).rejection, undefined);
      } else assert.fail(`unexpected pause ${view.machine.cause}: ${view.machine.detail}`);
    } else assert.equal((await engine.advance()).rejection, undefined);
  }
  assert.fail(`${stageId} was not delivered`);
}

interface Scenario {
  name: string;
  stageId: StageId;
  template(t: TestContext): Promise<{ root: string }>;
  provider(): ScriptedProvider;
  /** The answer a manual import uses for an unknown call (the same text the provider would give). */
  answer(requestText: string, callId: string, root: string): string;
  operation?(engine: LightweightEngine): Promise<unknown>;
  check(root: string): Promise<void>;
}

const constructed = () => new ScriptedProvider(request => constructedAnswer(request));
const SPLIT_ANSWER = structuredAnswer({ body: "Spliced body.\n", note: "Spliced note.\n", issues: ["Spliced issue.\n"] });
const CUT = SPLIT_ANSWER.indexOf("RESEARCH") + 4;
const splitAuthor = () => new ScriptedProvider((request: ProviderRequest): ProviderAnswer => (request.requestText.includes("## Continuation")
  ? { text: SPLIT_ANSWER.slice(CUT), finishReason: "stop" } : { text: SPLIT_ANSWER.slice(0, CUT), finishReason: "length" }));
const EDITED = "Edited by the user outside the engine.\n";

const scenarios: Scenario[] = [
  {
    name: "Research Contract: anchor, research note version, registry, revision record",
    stageId: RC,
    async template(t) {
      const { root } = await newTask(t);
      const engine = await LightweightEngine.open(root, { provider: constructed() });
      for (let index = 0; index < stageIndex(RC); index++) await engine.advance();
      assert.equal((await readState(root)).position.stageId, RC);
      return { root };
    },
    provider: constructed,
    answer: (_text, callId) => constructedAnswer({ stageId: RC, callId }).text,
    async check(root) {
      assert.equal(await readText(root, ANCHOR_PATH), constructedNote(RC));
      assert.equal(await readText(root, "run/versions/research-note-08-research_target_contract.md"), constructedNote(RC));
      const index = await readRevisionIndex(new FileRunStore(root));
      assert.equal(index.filter(entry => entry.stageId === RC).length, 1);
    },
  },
  {
    name: "continuation splice",
    stageId: FIRST,
    template: async t => newTask(t),
    provider: splitAuthor,
    answer: text => (text.includes("## Continuation") ? SPLIT_ANSWER.slice(CUT) : SPLIT_ANSWER.slice(0, CUT)),
    async check(root) {
      assert.equal(await readText(root, "stages/01-reference_intake/answer-spliced.txt"), SPLIT_ANSWER);
      assert.equal(await readText(root, "run/current-research.md"), "Spliced note.\n");
      assert.equal((await readText(root, REVISION_RECORD_PATH)).split("Spliced issue.").length, 2);
    },
  },
  {
    name: "a user goal addition",
    stageId: FIRST,
    template: async t => newTask(t),
    provider: () => new ScriptedProvider(),
    answer: () => "unused",
    operation: engine => engine.appendUserGoal("An addition by the user."),
    async check(root) {
      const goal = await readText(root, "run/user-goal.md");
      assert.equal(goal.split("An addition by the user.").length, 2, "appended exactly once (repeated by the user only after a reported failure)");
    },
  },
  {
    name: "an external edit of the revision record",
    stageId: SECOND,
    async template(t) {
      const { root } = await newTask(t);
      const engine = await LightweightEngine.open(root, { provider: new ScriptedProvider(() => ({ text: structuredAnswer({ body: "One.\n", issues: ["First issue.\n"] }), finishReason: "stop" })) });
      await engine.advance();
      await fs.writeFile(path.join(root, REVISION_RECORD_PATH), EDITED);
      return { root };
    },
    provider: () => new ScriptedProvider(() => ({ text: structuredAnswer({ body: "Two.\n", issues: ["Second issue.\n"] }), finishReason: "stop" })),
    answer: () => structuredAnswer({ body: "Two.\n", issues: ["Second issue.\n"] }),
    async check(root) {
      const index = await readRevisionIndex(new FileRunStore(root));
      assert.deepEqual(index.map(entry => entry.kind), ["entry", "external_edit", "file_started", "entry"], "registered once, then continued in one new file");
      assert.equal(await readText(root, "run/revision-record-external-edit-1.md"), EDITED);
      assert.ok((await readText(root, "run/revision-record-2.md")).includes("Second issue."));
      const events = await readJsonLines<RunEvent>(root, "run/events.jsonl");
      assert.equal(events.filter(event => event.kind === "external_edit" && event.class === "user_action").length, 1, "the event is written once, never lost");
    },
  },
];

for (const scenario of scenarios) {
  test(`injection matrix (M3): ${scenario.name}`, async t => {
    const template = await scenario.template(t);
    const probe = await copyTask(t, template);
    const record = injector();
    const recorder = new LightweightEngine(probe, { provider: scenario.provider(), store: { ...restartedStore(), beforeWrite: record.hook } });
    if (scenario.operation) await scenario.operation(recorder); else await recorder.advance();
    const labels = record.writes.map(normalizeWrite);
    const cells = labels.map((label, index) => ({ label, index })).filter(cell => M3_WRITE.test(cell.label));
    assert.ok(cells.length > 0, `${scenario.name}: M3 writes observed (${labels.join(", ")})`);
    for (const cell of cells) for (const mode of ["fail", "crash"] as const) {
      await t.test(`${mode} before write #${cell.index + 1} (${cell.label})`, async sub => {
        const root = await copyTask(sub, template);
        const provider = scenario.provider();
        const inject = injector({ index: cell.index, mode });
        const crashing = new LightweightEngine(root, { provider, store: crashingStore(inject) });
        let failed = false;
        if (scenario.operation) await scenario.operation(crashing).catch(() => { failed = true; }); else await crashing.advance().catch(() => undefined);
        assert.equal(normalizeWrite(inject.writes[cell.index] ?? "(no such write)"), cell.label, "the injected write is the one the cell names");
        const engine = await restart(root, { provider, store: restartedStore() });
        await assertInvariants(root);
        if (scenario.operation) {
          if (failed) await scenario.operation(engine); // the user repeats an addition that reported a failure
        } else await driveTo(engine, root, scenario.stageId, (text, callId) => scenario.answer(text, callId, root));
        await assertInvariants(root);
        await assertRecordsAgree(root); // review of M3: the registry, the state and the revision index agree
        await scenario.check(root);
      });
    }
  });
}

test("injection matrix (M3): task creation writes the user goal record, the initial research note version, rounds.json and registry.json in the staging directory; a failure at any of them leaves no task", async t => {
  const record = injector();
  const probeRoot = await copyTask(t, null);
  await LightweightEngine.createTask(path.dirname(probeRoot), { store: { beforeWrite: record.hook } });
  const labels = record.writes.map(normalizeWrite);
  for (const point of ["write:run/user-goal.md", "write:run/user-goal.json", "write:run/versions/research-note-00-initial.md", "write:run/rounds.json", "write:run/registry.json"])
    assert.ok(labels.includes(point), `task creation writes ${point}`);
  for (const [index, label] of labels.entries()) {
    const parent = path.dirname(await copyTask(t, null));
    const before = await fs.readdir(parent);
    const inject = injector({ index, mode: "fail" });
    await assert.rejects(LightweightEngine.createTask(parent, { store: { beforeWrite: inject.hook } }), /injected fail/, label);
    assert.deepEqual(await fs.readdir(parent), before, `${label}: neither a task nor its staging directory is left`);
  }
});
