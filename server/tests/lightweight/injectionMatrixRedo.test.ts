// Injection matrix of the redo intent (implementation plan M10a acceptance: "在 redo-intent ... 的每一步之前注入崩溃和
// 写失败。重启后要么完成、要么回滚，不留半重做状态"). The redo of Research Contract at its stop boundary is recorded once;
// then every write it makes (the intent, the kept research note, the moves into history/, the anchor, the restored note,
// the revision-record entry and its index line, the edits record (after the entry since M10a review batch 2), rounds.json,
// redo-history.jsonl, registry.json, state.json, the completed intent, the event and activity lines) is made to fail once
// and to crash the process. After a restart (a crash) or the next operation (a failure in the same process), the task is
// either fully redone or fully as before (no restore of the research note left in run/edits.jsonl), and it can be driven
// on: a completed redo delivers the stage again; a rolled-back one can be redone.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import type { DeliveryRecord } from "../../src/lightweight/commit.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import { REDO_INTENT_PATH, type RedoIntent } from "../../src/lightweight/redo.js";
import { REDO_HISTORY_PATH } from "../../src/lightweight/redoHistory.js";
import { ANCHOR_PATH } from "../../src/lightweight/researchRecords.js";
import { readRevisionIndex } from "../../src/lightweight/revisionRecord.js";
import type { RoundsFile } from "../../src/lightweight/rounds.js";
import { LIGHTWEIGHT_STAGES, stageDirectory, stageIndex, type StageId } from "../../src/lightweight/stages.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import type { ProviderRequest } from "../../src/lightweight/types.js";
import { constructedAnswer, constructedNote } from "./helpers/constructed.js";
import { ScriptedProvider } from "./helpers/scriptedProvider.js";
import { ScriptedTools, structuredAnswer, toolBlock } from "./helpers/scriptedTools.js";
import {
  assertInvariants, copyTask, crashingStore, exists, injector, newTask, normalizeWrite, readJson, readJsonLines, readState, readText, restart, restartedStore,
} from "./helpers/taskFixture.js";

const RC: StageId = "research_target_contract";
/** Write labels without call ids and times (the history folder and the kept anchor are named by the redo's time). */
const label = (write: string) => normalizeWrite(write).replace(/\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z/g, "<time>");
const RC_DIR = stageDirectory(RC);
const STAGES = LIGHTWEIGHT_STAGES.map(stage => stage.id);

function author() {
  let rcCalls = 0;
  return new ScriptedProvider((request: ProviderRequest) => {
    if (request.stageId !== RC) return constructedAnswer(request);
    rcCalls++;
    if (rcCalls === 1) return { text: toolBlock([{ tool: "search", query: "earlier results" }]), finishReason: "stop" };
    return { text: structuredAnswer({ body: `Research Contract ${rcCalls}.\n`, note: `Note of pass ${rcCalls}.\n`, issues: [`Issues of pass ${rcCalls}.\n`] }), finishReason: "stop" };
  });
}

async function template(t: TestContext): Promise<{ root: string }> {
  const { root } = await newTask(t);
  const engine = await LightweightEngine.open(root, { provider: author(), tools: new ScriptedTools() });
  await engine.setStopBoundary(RC);
  for (let step = 0; step < 20 && !(await readState(root)).position.delivered.includes(RC); step++) await engine.advance();
  assert.deepEqual((await readState(root)).machine, { kind: "waiting_user", reason: "stop_boundary" });
  return { root };
}

/** Either the redo is complete in every part, or nothing of it is in effect (the task as the template left it). */
async function assertWholeOrNone(root: string, base: string): Promise<"completed" | "none"> {
  const intent = await exists(root, REDO_INTENT_PATH) ? await readJson<RedoIntent>(root, REDO_INTENT_PATH) : null;
  assert.notEqual(intent?.status, "pending", "no pending intent is left after the restart or the next operation");
  const state = await readState(root);
  const store = new FileRunStore(root);
  const entries = (await readRevisionIndex(store)).filter(entry => entry.key.startsWith("entry:redo:"));
  const rounds = await readJson<RoundsFile>(root, "run/rounds.json");
  const redoLines = await readJsonLines<unknown>(root, REDO_HISTORY_PATH);
  // M10a review, batch 2 (findings idx 4, idx 14): the research note's restore is a version only when the redo took effect.
  const restores = (await readJsonLines<{ kind: string }>(root, "run/edits.jsonl")).filter(record => record.kind === "redo_restore").length;
  if (intent?.status === "completed") {
    assert.deepEqual(state.position, { stageId: RC, delivered: STAGES.slice(0, stageIndex(RC)) });
    assert.equal(await exists(root, RC_DIR), false);
    assert.deepEqual(await readJson<DeliveryRecord>(root, `${intent.historyDirectory}/${RC_DIR}/delivery.json`), await readJson<DeliveryRecord>(base, `${RC_DIR}/delivery.json`));
    assert.equal(await readText(root, "run/current-research.md"), constructedNote("idea_confirmation"));
    assert.equal(await exists(root, ANCHOR_PATH), false);
    assert.equal(await readText(root, intent.anchor!.keptAs), await readText(base, ANCHOR_PATH));
    assert.equal(entries.length, 1, "one redo entry");
    assert.deepEqual(rounds.byStage[RC]?.answers, []);
    assert.equal(redoLines.length, 1);
    assert.equal(restores, 1, "one restore of the research note");
    assert.equal((await readJson<{ position: { stageId: string } }>(root, "run/registry.json")).position.stageId, RC);
    await assertInvariants(root);
    return "completed";
  }
  assert.deepEqual(state.position, (await readState(base)).position, "the stage is still delivered");
  assert.deepEqual(await readJson<DeliveryRecord>(root, `${RC_DIR}/delivery.json`), await readJson<DeliveryRecord>(base, `${RC_DIR}/delivery.json`));
  assert.equal(await readText(root, `${RC_DIR}/body.md`), await readText(base, `${RC_DIR}/body.md`));
  assert.equal(await readText(root, "run/current-research.md"), await readText(base, "run/current-research.md"));
  assert.equal(await readText(root, ANCHOR_PATH), await readText(base, ANCHOR_PATH));
  assert.equal(entries.length, 0, "no redo entry");
  assert.deepEqual(rounds, await readJson<RoundsFile>(base, "run/rounds.json"));
  assert.equal(redoLines.length, 0);
  assert.equal(restores, 0, "no restore of the research note is recorded (before: the rolled-back restore stayed in run/edits.jsonl)");
  // M10a review, batch 3: run/edits.jsonl as it was, byte for byte; run/versions/ as it was, except the research note kept
  // at the redo (step 1), which the rolled-back intent names and which holds the note written back.
  assert.equal(await exists(root, "run/edits.jsonl") ? await readText(root, "run/edits.jsonl") : null, await exists(base, "run/edits.jsonl") ? await readText(base, "run/edits.jsonl") : null,
    "run/edits.jsonl is as it was");
  const versions = async (task: string) => (await fs.readdir(path.join(task, "run", "versions")).catch(() => [] as string[])).sort();
  const before = await versions(base);
  const added = (await versions(root)).filter(name => !before.includes(name));
  const kept = intent?.status === "rolled_back" ? intent.researchNote.keptAtRedo : null;
  assert.ok(added.every(name => `run/versions/${name}` === kept), `run/versions/ gained only the note the rolled-back intent names (${added.join(", ")}; named: ${kept})`);
  if (added.length) assert.equal(await readText(root, kept!), await readText(root, "run/current-research.md"), "it holds the research note written back");
  await assertInvariants(root);
  return "none";
}

test("injection matrix (M10a): redo intent, every write failed once and crashed; the restart completes or rolls back", async t => {
  const base = await template(t);
  const probe = await copyTask(t, base);
  const record = injector();
  const recorder = new LightweightEngine(probe, { provider: author(), tools: new ScriptedTools(), store: { ...restartedStore(), beforeWrite: record.hook } });
  const probed = await recorder.redoStage(RC);
  assert.equal(probed.redo?.status, "completed", probed.redo?.detail);
  const labels = record.writes.map(label);
  for (const point of ["write:run/redo-intent.json", `write:history/`, "write:run/current-research.md", "append:run/edits.jsonl", "append:run/revision-record.md",
    "append:run/revision-record-index.jsonl", "write:run/rounds.json", "append:run/redo-history.jsonl", "write:run/registry.json", "write:run/state.json", "write:run/versions/anchor-research-note-before-redo"])
    assert.ok(labels.some(label => label.startsWith(point)), `the redo writes ${point} (${labels.join(", ")})`);
  const outcomes = { completed: 0, none: 0 };
  for (const [index, cell] of labels.entries()) for (const mode of ["fail", "crash"] as const) {
    await t.test(`${mode} before write #${index + 1} (${cell})`, async sub => {
      const root = await copyTask(sub, base);
      const inject = injector({ index, mode });
      const crashing = new LightweightEngine(root, { provider: author(), tools: new ScriptedTools(), store: crashingStore(inject) });
      const result = await crashing.redoStage(RC).catch((error: unknown) => ({ thrown: error }));
      assert.equal(label(inject.writes[index] ?? "(no such write)"), cell, "the injected write is the one the cell names");
      let engine: LightweightEngine;
      if (mode === "crash") engine = await restart(root, { provider: author(), tools: new ScriptedTools(), store: restartedStore() });
      else {
        // A failure in this process: the redo reports what happened; the next operation of the same engine finishes a pending intent.
        const status = "redo" in result ? result.redo?.status : undefined;
        assert.ok(status === undefined || ["completed", "rolled_back", "pending", "not_started"].includes(status), JSON.stringify(result));
        engine = crashing;
        await engine.applySavedDelivery("driver");
      }
      const outcome = await assertWholeOrNone(root, base.root);
      outcomes[outcome]++;
      // Driven on (crash cells; the fail cells stop at the check above, which is what differs between the modes): a
      // completed redo delivers the stage again; after a rollback the redo can be made.
      if (mode === "fail") return;
      if (outcome === "completed") {
        for (let step = 0; step < 6 && !(await readState(root)).position.delivered.includes(RC); step++) assert.equal((await engine.advance()).rejection, undefined);
        assert.ok((await readState(root)).position.delivered.includes(RC));
        assert.match(await readText(root, `${RC_DIR}/body.md`), /^Research Contract \d\.\n$/);
      } else {
        const again = await engine.redoStage(RC);
        assert.equal(again.redo?.status, "completed", again.redo?.detail ?? JSON.stringify(again.rejection));
        // The research note's chain has the one restore that took effect, version 2 (M10a review, batch 3; before batch 2
        // the rolled-back restore stayed and this one became version 3).
        const restores = (await readJsonLines<{ kind: string; version: number }>(root, "run/edits.jsonl")).filter(record => record.kind === "redo_restore");
        assert.deepEqual(restores.map(record => record.version), [2]);
      }
      await assertInvariants(root);
    });
  }
  assert.ok(outcomes.completed > 0 && outcomes.none > 0, `both outcomes occur (${JSON.stringify(outcomes)})`);
});

test("injection matrix (M10a): a pending intent found at startup is resolved before anything reads the position; a rolled-back intent never comes back", async t => {
  const base = await template(t);
  // A crash right after the revision entry (the point of no return): the restart completes the redo.
  for (const before of [6, 7, 9, 10]) {
    const root = await copyTask(t, base);
    const crashing = new LightweightEngine(root, { provider: author(), tools: new ScriptedTools(), store: crashingStore(injector()),
      hooks: { beforeRedoStep: number => { if (number === before) throw new Error(`simulated stop before step ${number}`); } } });
    const result = await crashing.redoStage(RC);
    assert.equal(result.redo?.status, "pending", `before step ${before}: ${result.redo?.detail}`);
    const intent = await readJson<RedoIntent>(root, REDO_INTENT_PATH);
    assert.equal(intent.status, "pending");
    await restart(root, { provider: author(), store: restartedStore() });
    assert.equal(await assertWholeOrNone(root, base.root), "completed", `stopped before step ${before}`);
  }
  // Before the point of no return: rolled back, and the rolled-back intent stays rolled back.
  const root = await copyTask(t, base);
  const stopped = new LightweightEngine(root, { provider: author(), store: crashingStore(injector()),
    hooks: { beforeRedoStep: number => { if (number === 4) throw new Error("simulated failure before step 4"); } } });
  assert.equal((await stopped.redoStage(RC)).redo?.status, "rolled_back");
  const again = await restart(root, { provider: author(), store: restartedStore() });
  assert.equal(await assertWholeOrNone(root, base.root), "none");
  assert.equal((await readJson<RedoIntent>(root, REDO_INTENT_PATH)).status, "rolled_back");
  await again.getState();
  assert.equal((await readJson<RedoIntent>(root, REDO_INTENT_PATH)).status, "rolled_back");
  assert.deepEqual(await fs.readdir(path.join(root, "stages")).then(names => names.includes(path.basename(RC_DIR))), true);
});
