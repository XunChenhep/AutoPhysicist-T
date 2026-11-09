// lw -> lw linked runs (implementation plan M10a item 5; charter 11; file-handoff.md section 29; feature list FP-G05):
// constructed origin tasks, the real engine and scripted answers. A linked run is created from any saved stage
// boundary but the last (M13a, ruling on N15: the plan refuses the Final Report as a boundary; ruling on T14: the view lists it as not
// available, with the same reason): the preview lists the
// inherited stages, the historical judgements and the limits, the consumption so far and the new run's configuration; the
// new task waits for the user in linked_run_created with Auto off and no call; inherited/ is read-only; verification
// inconsistencies are limits, never refusals; only a real read failure blocks. The origin is never changed. Engineering
// fixtures only: synthetic text, no research.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { budgetMargin, readUsage, remainingOf, type ModelPricesReading } from "../../src/lightweight/budget.js";
import { CallRecords, callPaths, type InputInventory } from "../../src/lightweight/calls.js";
import { deliveryPaths, type DeliveryRecord } from "../../src/lightweight/commit.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import { taskArchive } from "../../src/lightweight/exports.js";
import { createLinkedRun, linkBoundaries, LinkReadFailure, planLinkedRun, previewOf, recoverLinkStaging } from "../../src/lightweight/linkedRun.js";
import {
  consumptionCost, consumptionElapsed, HISTORICAL_JUDGEMENT, INHERITANCE_LIST_PATH, INHERITANCE_RECORD_PATH, LINEAGE_PATH, MANIFEST_PATH, type InheritanceRecord,
} from "../../src/lightweight/linkedRunRecords.js";
import { sha256 } from "../../src/lightweight/materials.js";
import { REDO_HISTORY_PATH, REDO_INTENT_PATH } from "../../src/lightweight/redoHistory.js";
import { composeRequest } from "../../src/lightweight/request.js";
import { ANCHOR_PATH, INITIAL_RESEARCH_NOTE_VERSION, USER_GOAL_PATH } from "../../src/lightweight/researchRecords.js";
import { REVISION_RECORD_PATH } from "../../src/lightweight/revisionRecord.js";
import { LightweightService } from "../../src/lightweight/service/service.js";
import { LIGHTWEIGHT_STAGES, stageDirectory, stageIndex, type StageId } from "../../src/lightweight/stages.js";
import { FileRunStore, InheritedReadOnlyError, StorageIoError } from "../../src/lightweight/store.js";
import { ProviderFailure, type ProviderRequest } from "../../src/lightweight/types.js";
import { constructedAnswer } from "./helpers/constructed.js";
import { constructedFlow } from "./helpers/localConclusion.js";
import { ScriptedProvider } from "./helpers/scriptedProvider.js";
import { ScriptedTools, toolBlock } from "./helpers/scriptedTools.js";
import { LW, startHarness } from "./helpers/lightweightHttp.js";
import { toolsFixture } from "./helpers/sourceFixtures.js";
import { assertInvariants, assertRequestRecords, callIdsOnDisk, exists, injector, readBytes, readJson, readState, readText, restart, snapshotChanges, snapshotTree, tempDirectory } from "./helpers/taskFixture.js";

const STAGES = LIGHTWEIGHT_STAGES.map(stage => stage.id);
const CONFIRMATION: StageId = "idea_confirmation";
const RC: StageId = "research_target_contract";

/**
 * An origin delivered up to `through` (tool rounds in stages 2 and 4), waiting at its stop boundary; optionally a hard budget.
 * usage (M12a part B2): the provider reports 1 input and 1 output token for every call.
 */
async function origin(t: TestContext, through: StageId, options: { requestLimit?: number; tasksRoot?: string; usage?: boolean; answer?: (request: ProviderRequest) => ReturnType<typeof constructedAnswer> } = {}) {
  const tasksRoot = options.tasksRoot ?? await tempDirectory(t);
  const root = await LightweightEngine.createTask(tasksRoot, { researchNote: "", userGoal: { focusOrExclusions: "Linked-run fixture: no research." } });
  const usage = options.usage ? { usage: { inputTokens: 1, outputTokens: 1 } } : {};
  const provider = new ScriptedProvider((request: ProviderRequest) => {
    const number = stageIndex(request.stageId) + 1;
    if ((number === 2 || number === 4) && !request.requestText.includes("## Tool rounds of this stage") && /\n- read_file: /.test(request.requestText))
      return { text: toolBlock([{ tool: "read_file", path: "run/user-goal.md" }]), finishReason: "stop", ...usage };
    return { ...(options.answer ?? constructedAnswer)(request), ...usage };
  });
  const engine = await LightweightEngine.open(root, { provider, tools: new ScriptedTools() });
  if (options.requestLimit !== undefined) await engine.setRequestLimit(options.requestLimit);
  await engine.setStopBoundary(through);
  for (let step = 0; step < 40 && !(await readState(root)).position.delivered.includes(through); step++) assert.equal((await engine.advance()).rejection, undefined);
  assert.equal((await readState(root)).machine.kind, "waiting_user");
  return { tasksRoot, root, provider, engine };
}

async function create(originRoot: string, tasksRoot: string, input: Record<string, unknown>) {
  const created = await createLinkedRun(originRoot, input, { tasksRoot });
  assert.ok(!("problems" in created), JSON.stringify("problems" in created ? created.problems : null));
  return { ...created, root: path.join(tasksRoot, created.taskId) };
}

test("FP-G05 restore creates a linked run in waiting_user with zero calls: after idea_confirmation, preview and creation; inherited/ is read-only; the origin is unchanged", async t => {
  const { tasksRoot, root } = await origin(t, CONFIRMATION, { requestLimit: 30 });
  const before = await snapshotTree(root);
  const planned = await planLinkedRun(root, { boundaryStageId: CONFIRMATION }, { now: new Date().toISOString() });
  assert.ok("plan" in planned);
  const preview = previewOf(planned.plan);
  assert.deepEqual(preview.inheritedStages.map(stage => stage.stageId), STAGES.slice(0, 7));
  assert.ok(preview.inheritedStages.every(stage => stage.status === HISTORICAL_JUDGEMENT && stage.deliveredInTask === path.basename(root)));
  assert.equal(preview.consumption.origin.requestsSent, 9, "7 deliveries and 2 tool rounds");
  assert.equal(preview.consumption.cumulative.requestsSent, 9);
  assert.equal(preview.newRun.requestLimit, 21, "the origin's budget minus what it used");
  assert.equal(preview.newRun.auto, false);
  assert.equal(preview.limits.filter(limit => limit.kind === "sha_mismatch" || limit.kind === "broken_chain").length, 0, JSON.stringify(preview.limits));
  assert.match(preview.afterCreation, /Auto off; nothing is sent/);

  const created = await create(root, tasksRoot, { boundaryStageId: CONFIRMATION });
  assert.deepEqual(snapshotChanges(before, await snapshotTree(root)), [], "the origin is not changed by the preview or the creation");
  const state = await readState(created.root);
  assert.deepEqual(state.machine, { kind: "waiting_user", reason: "linked_run_created" });
  assert.deepEqual(state.position, { stageId: RC, delivered: [], inherited: STAGES.slice(0, 7) });
  assert.deepEqual(await callIdsOnDisk(created.root), [], "no call");
  const control = await readJson<{ auto: boolean; requestLimit: number | null }>(created.root, "control.json");
  assert.equal(control.auto, false);
  assert.equal(control.requestLimit, 21);
  for (const file of [INHERITANCE_LIST_PATH, INHERITANCE_RECORD_PATH, LINEAGE_PATH, MANIFEST_PATH]) assert.ok(await exists(created.root, file), file);
  assert.ok(!await exists(created.root, "stages"), "no stage is delivered in the new run");
  for (const stageId of STAGES.slice(0, 7)) assert.ok(await exists(created.root, `inherited/${stageDirectory(stageId)}/delivery.json`), stageId);
  // Byte for byte: every inherited stage body and every exported call.
  for (const stageId of STAGES.slice(0, 7)) {
    const record = await readJson<DeliveryRecord>(root, deliveryPaths(stageId).delivery);
    assert.equal(await readText(created.root, `inherited/${record.bodyPath}`), await readText(root, record.bodyPath));
  }
  for (const callId of await callIdsOnDisk(root)) assert.equal(await readText(created.root, `inherited/${callPaths(callId).request}`), await readText(root, callPaths(callId).request));
  const record = await readJson<InheritanceRecord>(created.root, INHERITANCE_RECORD_PATH);
  assert.equal(record.origin.taskId, path.basename(root));
  assert.equal(record.boundary.stageId, CONFIRMATION);
  assert.equal(record.researchNoteAtBoundary, `inherited/${stageDirectory(CONFIRMATION)}/research-note.md`);
  const list = await readText(created.root, INHERITANCE_LIST_PATH);
  assert.match(list, new RegExp(`Every judgement of the inherited stages .* is a ${HISTORICAL_JUDGEMENT}`));
  assert.match(list, /^### 07 Idea Selection \(idea_confirmation\)$/m);
  // The revision record starts with the locally generated creation record; the user goal record is prefilled from the origin.
  const revision = await readText(created.root, REVISION_RECORD_PATH);
  assert.ok(revision.startsWith("## Linked-run creation record (generated locally; mechanical facts only)"), revision.slice(0, 120));
  assert.ok((await readText(created.root, "run/user-goal.md")).startsWith(await readText(root, "run/user-goal.md")));
  assert.match(await readText(created.root, "run/user-goal.md"), /## Linked run \(recorded locally, /);
  assert.equal(await readText(created.root, "run/current-research.md"), "", "the model writes the first research note of the run");
  assert.deepEqual((await readJson<{ linkedFrom?: unknown }>(created.root, "task.json")).linkedFrom, { taskId: path.basename(root), boundaryStageId: CONFIRMATION });

  // inherited/ is read-only: every mutation of the store is refused there.
  const store = new FileRunStore(created.root);
  const inheritedBody = `inherited/${stageDirectory(CONFIRMATION)}/body.md`;
  await assert.rejects(store.writeText(inheritedBody, "changed"), InheritedReadOnlyError);
  await assert.rejects(store.writeText("inherited/new-file.md", "new"), InheritedReadOnlyError);
  await assert.rejects(store.appendLine("inherited/run/events.jsonl", "{}"), InheritedReadOnlyError);
  await assert.rejects(store.appendText(inheritedBody, "more"), InheritedReadOnlyError);
  await assert.rejects(store.moveEntry(inheritedBody, "working/moved.md"), InheritedReadOnlyError);
  await assert.rejects(store.moveEntry("run/user-goal.md", "inherited/goal.md"), InheritedReadOnlyError);
  await assert.rejects(store.moveAside(inheritedBody, "2026"), InheritedReadOnlyError);
  await assert.rejects(store.removeEmptyDirectories("inherited/stages"), InheritedReadOnlyError);
  assert.equal(await readText(created.root, inheritedBody), await readText(root, `${stageDirectory(CONFIRMATION)}/body.md`));

  // A redo is refused while the run waits in linked_run_created; an edit of an inherited file is refused.
  const engine = await LightweightEngine.open(created.root, { provider: new ScriptedProvider() });
  const redo = await engine.redoStage(CONFIRMATION);
  assert.equal(redo.rejection?.checkId, "operation-input-invalid");
  const edit = await engine.editFile({ path: inheritedBody, content: "edited" });
  assert.equal(edit.rejection?.checkId, "operation-input-invalid");
  assert.deepEqual(await callIdsOnDisk(created.root), []);
  await assertInvariants(created.root);
});

test("the first linked request carries the verifiable mechanical inheritance directory, goal and boundary note; originals stay readable and later requests list inheritance by path", async t => {
  const { tasksRoot, root } = await origin(t, CONFIRMATION);
  const created = await create(root, tasksRoot, { boundaryStageId: CONFIRMATION, userGoalAddition: "Pursue the second candidate this time." });
  const provider = new ScriptedProvider(constructedAnswer);
  const engine = await LightweightEngine.open(created.root, { provider, tools: new ScriptedTools() });
  await engine.setStopBoundary("data_need_check");
  for (let step = 0; step < 8 && !(await readState(created.root)).position.delivered.includes("data_need_check"); step++) assert.equal((await engine.advance()).rejection, undefined);
  const first = provider.requests[0];
  assert.equal(first.stageId, RC);
  assert.match(first.requestText, /^## Linked run$/m);
  assert.match(first.requestText, /stages 1 to 7 \(up to Idea Selection\) are inherited from task lw-/);
  assert.match(first.requestText, /^## Inheritance list \(inherited\/INHERITANCE\.md\)$/m);
  const originalInheritance = await readText(created.root, INHERITANCE_LIST_PATH);
  assert.ok(!first.requestText.includes(originalInheritance), "mechanical directory is not the original inheritance text");
  assert.match(first.requestText, /Its original text is not supplied or claimed read/);
  assert.match(first.requestText, /Pursue the second candidate this time\./);
  assert.match(first.requestText, /## Linked run \(recorded locally, /);
  assert.match(first.requestText, /Stage 07 Idea Selection \(idea_confirmation\), inherited \(historical judgement, to be re-checked\), body: inherited\/stages\/07-idea_confirmation\/body\.md/);
  assert.match(first.requestText, /Research note in effect at the boundary, inherited from lw-[^:]*: inherited\/stages\/07-idea_confirmation\/research-note\.md/);
  assert.match(first.requestText, /## Linked-run creation record \(generated locally; mechanical facts only\)/);
  const inventory = await readJson<{ entries: { role: string; path: string; level?: number; delivery?: string; bytes?: number; sha256?: string }[] }>(created.root, callPaths(first.callId).inputs);
  const inheritanceInput = inventory.entries.find(entry => entry.role === "inheritance" && entry.path === INHERITANCE_LIST_PATH && entry.level === 1)!;
  assert.equal(inheritanceInput.delivery, "path_only");
  assert.equal(inheritanceInput.bytes, Buffer.byteLength(originalInheritance)); assert.equal(inheritanceInput.sha256, sha256(originalInheritance));
  // The Research Contract delivered in this run: the research note is the model's; the anchor is this run's own.
  const state = await readState(created.root);
  assert.deepEqual(state.position.inherited, STAGES.slice(0, 7));
  assert.deepEqual(state.position.delivered, [RC, "data_need_check"]);
  assert.match(await readText(created.root, "run/current-research.md"), /Research note after data_need_check/);
  assert.ok(await exists(created.root, "run/anchor-research-note.md"));
  const second = provider.requests.find(request => request.stageId === "data_need_check")!;
  assert.doesNotMatch(second.requestText, /^## Linked run$/m);
  assert.match(second.requestText, /- inherited\/INHERITANCE\.md \(Inheritance list of this linked run; level three, listed by path/);
  assert.match(first.requestText, /### Revision record of lw-[0-9a-f-]+ up to the boundary \(historical judgement, to be re-checked\): inherited\/run\/revision-record\.md/, "the origin's revision record in the first request");
  assert.match(second.requestText, /- inherited\/run\/revision-record\.md \(Revision record of lw-[0-9a-f-]+ up to the boundary \(historical judgement, to be re-checked\); level three, listed by path/);
  const registry = await readJson<{ linkedRun?: { originTaskId: string; inheritedStages: string[] }; position: { inherited?: string[] } }>(created.root, "run/registry.json");
  assert.equal(registry.linkedRun?.originTaskId, path.basename(root));
  assert.deepEqual(registry.position.inherited, STAGES.slice(0, 7));
  await assertInvariants(created.root);
});

test("a linked08 warehouse request and reopened15 carry explicit current user criteria, never the origin's post-cut generated08; absent criteria are not invented", async t => {
  const { tasksRoot, root, engine: sourceEngine } = await origin(t, RC, { answer: request => request.stageId === RC
    ? { text: "SYNTHETIC WAREHOUSE GENERATED08 AFTER-CUT BODY: this is a generated proposal, not a caller criterion.\n=== AP:RESEARCH-NOTE ===\nSYNTHETIC WAREHOUSE GENERATED08 AFTER-CUT NOTE: never transfer this note backward as user authority.\n", finishReason: "stop" }
    : constructedAnswer(request) });
  const sourceGeneratedContract = await readText(root, deliveryPaths(RC).body);
  const sourceGeneratedAnchor = await readText(root, ANCHOR_PATH);
  const sourceGoalBeforeAddition = await readText(root, USER_GOAL_PATH);
  const sourceMeta = await readBytes(root, "run/user-goal.json");

  // No numerical criterion was supplied in this fresh fixture. A post-cut generated contract is not a source of new user criteria.
  const absentBefore = await snapshotTree(root);
  const absentPlan = await planLinkedRun(root, { boundaryStageId: CONFIRMATION }, { now: new Date().toISOString() });
  assert.ok("plan" in absentPlan);
  assert.equal(absentPlan.plan.userGoalAddition, null);
  assert.equal(absentPlan.plan.anchor, null);
  const absent = await create(root, tasksRoot, { boundaryStageId: CONFIRMATION });
  const absentGoal = await readText(absent.root, USER_GOAL_PATH);
  assert.ok(absentGoal.startsWith(sourceGoalBeforeAddition));
  assert.doesNotMatch(absentGoal, /## Addition by the user \(/, "creation invents no approved criterion or user addition");
  assert.ok(!await exists(absent.root, ANCHOR_PATH));
  assert.ok(!await exists(absent.root, `inherited/${stageDirectory(RC)}/body.md`));
  const absentProvider = new ScriptedProvider(constructedAnswer);
  const absentEngine = await LightweightEngine.open(absent.root, { provider: absentProvider });
  assert.equal((await absentEngine.advance()).rejection, undefined);
  assert.equal(absentProvider.requests[0].stageId, RC);
  assert.ok(absentProvider.requests[0].requestText.includes(absentGoal));
  assert.ok(!absentProvider.requests[0].requestText.includes(sourceGeneratedContract));
  assert.ok(!absentProvider.requests[0].requestText.includes(sourceGeneratedAnchor));
  assert.deepEqual(snapshotChanges(absentBefore, await snapshotTree(root)), [], "even the no-addition branch leaves the whole origin unchanged");

  const sourceInstruction = "SYNTHETIC WAREHOUSE SOURCE USER INSTRUCTION W-23: supplied by the caller after the origin's stage08, for current linked-run input, not as an inherited scientific result. Keep 23 ledger rows and maximum discrepancy 0.0007.";
  const newAddition = "SYNTHETIC WAREHOUSE NEW LINKED USER INSTRUCTION W-31: supplied at this linked-run creation. Keep 31 ledger rows and maximum discrepancy 0.0009. This conflicts with W-23; preserve both records, with no caller-approved resolution inferred by the engine.";
  assert.equal((await sourceEngine.appendUserGoal(sourceInstruction)).rejection, undefined);
  const sourceGoal = await readText(root, USER_GOAL_PATH);
  assert.ok(sourceGoal.startsWith(sourceGoalBeforeAddition));
  assert.ok(sourceGoal.includes(sourceInstruction));
  const before = await snapshotTree(root);
  const created = await createLinkedRun(root, { boundaryStageId: CONFIRMATION, userGoalAddition: newAddition, stopAfterStageId: "derivation_execution" }, {
    tasksRoot,
    originStore: new FileRunStore(root, { beforeWrite: () => { throw new Error("the warehouse origin must remain read-only"); } }),
  });
  assert.ok(!("problems" in created));
  const branchRoot = path.join(tasksRoot, created.taskId);
  const branchGoal = await readBytes(branchRoot, USER_GOAL_PATH);
  assert.ok(branchGoal.toString("utf8").startsWith(sourceGoal), "the current source user record is kept, even when its actual instruction was supplied after the scientific cutoff");
  assert.ok(branchGoal.toString("utf8").includes(`## Linked run (recorded locally, `));
  assert.ok(branchGoal.toString("utf8").includes(newAddition));
  assert.equal(branchGoal.toString("utf8").split("## Addition by the user (").length - 1, 2, "source and new user additions keep separate provenance sections");
  assert.ok(!await exists(branchRoot, ANCHOR_PATH), "the origin's generated08 anchor is after the boundary, not inherited user authority");
  assert.ok(!await exists(branchRoot, `inherited/${stageDirectory(RC)}/body.md`));
  assert.deepEqual(created.record.inheritedStages.map(stage => [stage.stageId, stage.deliveredInTask]), STAGES.slice(0, 7).map(stageId => [stageId, path.basename(root)]));
  const provider = new ScriptedProvider(constructedAnswer);
  let branch = await restart(branchRoot, { provider });
  assert.equal(provider.count, 0, "creation and reopen send nothing");
  for (let step = 0; step < 7; step++) assert.equal((await branch.advance()).rejection, undefined);
  assert.deepEqual((await readState(branchRoot)).position.delivered, STAGES.slice(7, 14));
  await branch.setStopBoundary("derivation_review");
  branch = await restart(branchRoot, { provider });
  assert.equal(provider.count, 7, "reopen after14 does not retry or send a request");
  assert.equal((await branch.advance()).rejection, undefined);
  const selected = [RC, "derivation_review"].map(stageId => provider.requests.find(request => request.stageId === stageId)!);
  for (const request of selected) {
    assert.ok(request.requestText.includes(branchGoal.toString("utf8")), `${request.stageId}: the whole level-one record is actually sent`);
    assert.ok(request.requestText.includes(sourceInstruction));
    assert.ok(request.requestText.includes(newAddition), "exact caller numbers and provenance, not a generated summary");
    assert.ok(request.requestText.indexOf(sourceInstruction) < request.requestText.indexOf(newAddition));
    assert.ok(!request.requestText.includes(sourceGeneratedContract), "no post-cut source08 body is backfilled");
    assert.ok(!request.requestText.includes(sourceGeneratedAnchor), "no post-cut source08 note is backfilled");
    const inventory = await readJson<InputInventory>(branchRoot, callPaths(request.callId).inputs);
    const goal = inventory.entries.find(entry => entry.role === "user_goal")!;
    assert.deepEqual([goal.level, goal.delivery, goal.range?.start, goal.range?.end, goal.bytes, goal.sha256], [1, "provided", 0, branchGoal.length, branchGoal.length, sha256(branchGoal)]);
    const evidence = process.env.LW_PROMPT_EVIDENCE;
    if (evidence) {
      await fs.mkdir(evidence, { recursive: true });
      await fs.writeFile(path.join(evidence, `constraint-warehouse-${request.stageId}-${request.callId}.md`), request.requestText, { flag: "wx" });
      await fs.writeFile(path.join(evidence, `constraint-warehouse-${request.stageId}-${request.callId}.inputs.json`), JSON.stringify(inventory, null, 2), { flag: "wx" });
    }
  }
  assert.deepEqual(await readBytes(root, "run/user-goal.json"), sourceMeta, "no numerical criterion schema or approval is inferred in source metadata");
  assert.deepEqual(await readBytes(branchRoot, USER_GOAL_PATH), branchGoal, "scripted delivery leaves both conflicting instructions intact, not semantically resolved");
  assert.deepEqual((await readState(branchRoot)).position.inherited, STAGES.slice(0, 7));
  assert.deepEqual((await readState(branchRoot)).position.delivered, STAGES.slice(7, 15));
  assert.deepEqual((await readState(branchRoot)).machine, { kind: "waiting_user", reason: "stop_boundary" });
  assert.equal((await readState(branchRoot)).openCall, null);
  assert.deepEqual(snapshotChanges(before, await snapshotTree(root)), [], "all origin files, including its later generated08, retain hashes, identities and modification times");
  await assertRequestRecords(branchRoot, selected);
  await assertInvariants(branchRoot);
});

test("a linked run from a boundary whose origin is in a technical pause at the next stage, and from an incomplete delivery, is created with its limits visible", async t => {
  const { tasksRoot, root } = await origin(t, "literature_survey");
  // The next stage's call fails: the origin is in a technical pause at idea_generation.
  const engine = await LightweightEngine.open(root, { provider: new ScriptedProvider(() => { throw new ProviderFailure("model_unavailable", "model unavailable (fixture)"); }) });
  await engine.setStopBoundary(null);
  await engine.advance();
  assert.equal((await readState(root)).machine.kind, "technical_pause");
  // Stage 04 marked incomplete in the origin (as an incomplete delivery is recorded).
  const recordPath = deliveryPaths("literature_survey").delivery;
  const record = await readJson<DeliveryRecord>(root, recordPath);
  await fs.writeFile(path.join(root, recordPath), `${JSON.stringify({ ...record, incomplete: true }, null, 2)}\n`);
  const created = await create(root, tasksRoot, { boundaryStageId: "literature_survey" });
  const inheritance = await readJson<InheritanceRecord>(created.root, INHERITANCE_RECORD_PATH);
  assert.ok(inheritance.limits.some(limit => limit.kind === "origin_state" && /technical pause \([a-z_]+\) at idea_generation/.test(limit.detail)), JSON.stringify(inheritance.limits));
  assert.ok(inheritance.limits.some(limit => limit.kind === "records_after_boundary" && /1 call/.test(limit.detail)));
  assert.equal(inheritance.inheritedStages.at(-1)?.incomplete, true);
  assert.match(await readText(created.root, INHERITANCE_LIST_PATH), /registered there as an incomplete delivery/);
  assert.equal(inheritance.cutoff !== null, true, "the first call of idea_generation cuts the records");
  assert.deepEqual((await readState(created.root)).machine, { kind: "waiting_user", reason: "linked_run_created" });
});

test("verification inconsistencies are limits: a body changed outside the engine (sha256), a missing call and a revision record that does not hold are exported as they are", async t => {
  const { tasksRoot, root } = await origin(t, "literature_survey");
  const body = (await readJson<DeliveryRecord>(root, deliveryPaths("source_formula_ledger").delivery)).bodyPath;
  await fs.writeFile(path.join(root, body), "Changed outside the engine.\n");
  const reference = await readJson<DeliveryRecord>(root, deliveryPaths("reference_intake").delivery);
  await fs.rm(path.join(root, "calls", reference.callIds[0]), { recursive: true });
  const revision = await fs.readFile(path.join(root, REVISION_RECORD_PATH));
  await fs.writeFile(path.join(root, REVISION_RECORD_PATH), Buffer.concat([Buffer.from("X"), revision.subarray(1)]));
  const planned = await planLinkedRun(root, { boundaryStageId: "literature_survey" }, { now: new Date().toISOString() });
  assert.ok("plan" in planned);
  const kinds = planned.plan.limits.map(limit => `${limit.kind}:${limit.path}`);
  assert.ok(kinds.includes(`sha_mismatch:${body}`), kinds.join(", "));
  assert.ok(kinds.includes(`broken_chain:calls/${reference.callIds[0]}`), kinds.join(", "));
  assert.ok(kinds.includes(`broken_chain:${REVISION_RECORD_PATH}`), kinds.join(", "));
  const created = await create(root, tasksRoot, { boundaryStageId: "literature_survey" });
  assert.equal(await readText(created.root, `inherited/${body}`), "Changed outside the engine.\n", "exported byte for byte");
  const manifest = await readJson<{ files: { path: string; verification: string }[] }>(created.root, MANIFEST_PATH);
  assert.equal(manifest.files.find(file => file.path === `inherited/${body}`)?.verification, "sha_mismatch");
  const list = await readText(created.root, INHERITANCE_LIST_PATH);
  assert.match(list, /sha_mismatch \(stages\/03-source_formula_ledger\/body\.md\)/);
  assert.match(list, /broken_chain \(run\/revision-record\.md\)/);
});

test("only a real read failure of the origin keeps a linked run from being created; nothing is created and no staging directory is left", async t => {
  const { tasksRoot, root } = await origin(t, "source_resolution_digest");
  const failing = new (class extends FileRunStore {
    async readBytes(relative: string): Promise<Buffer> {
      if (relative.endsWith("body.md")) throw new StorageIoError("read", relative, Object.assign(new Error("injected I/O failure"), { code: "EIO" }));
      return super.readBytes(relative);
    }
  })(root);
  const before = (await fs.readdir(tasksRoot)).sort();
  await assert.rejects(createLinkedRun(root, { boundaryStageId: "source_resolution_digest" }, { tasksRoot, originStore: failing }), LinkReadFailure);
  assert.deepEqual((await fs.readdir(tasksRoot)).sort(), before, "no task and no staging directory");
});

test("the boundary must be a saved stage boundary; settings are checked together; a budget override and a stop boundary are kept", async t => {
  const { tasksRoot, root } = await origin(t, "source_formula_ledger", { requestLimit: 10 });
  const refused = await createLinkedRun(root, { boundaryStageId: "literature_survey", requestLimit: -1, extra: 1, reviewerModelId: " " } as never, { tasksRoot });
  assert.ok("problems" in refused);
  assert.deepEqual(refused.problems.map(problem => problem.location).sort(), ["linked run: boundaryStageId", "linked run: extra", "linked run: requestLimit", "linked run: reviewerModelId"]);
  const created = await create(root, tasksRoot, { boundaryStageId: "reference_intake", requestLimit: 50, stopAfterStageId: "literature_survey" });
  const control = await readJson<{ requestLimit: number; stopAfterStageId: string; auto: boolean }>(created.root, "control.json");
  assert.deepEqual([control.requestLimit, control.stopAfterStageId, control.auto], [50, "literature_survey", false]);
  assert.deepEqual((await readState(created.root)).position, { stageId: "source_resolution_digest", delivered: [], inherited: ["reference_intake"] });
  // M11a review (chunk 4): no reviewer model and no execution configuration in the origin: the new run has neither (preview
  // null, no file); origin settings that cannot be used are limits named in the plan, and fall back to none.
  assert.deepEqual([created.record.newRun.reviewerModelId, created.record.newRun.execution], [null, null]);
  assert.deepEqual([await exists(created.root, "service/run-config.json"), await exists(created.root, "service/execution-config.json")], [false, false]);
  await fs.mkdir(path.join(root, "service"), { recursive: true });
  await fs.writeFile(path.join(root, "service", "run-config.json"), "{ not json");
  await fs.writeFile(path.join(root, "service", "execution-config.json"), JSON.stringify({ schemaVersion: 1, pythonExecutable: null, workingDirectory: "working", timeoutMs: 5 }));
  const unusable = await create(root, tasksRoot, { boundaryStageId: "reference_intake" });
  assert.deepEqual([unusable.record.newRun.reviewerModelId, unusable.record.newRun.execution], [null, null]);
  assert.deepEqual(unusable.record.limits.filter(limit => limit.path?.startsWith("service/")).map(limit => [limit.kind, limit.path]),
    [["broken_chain", "service/run-config.json"], ["broken_chain", "service/execution-config.json"]]);
  assert.deepEqual([await exists(unusable.root, "service/run-config.json"), await exists(unusable.root, "service/execution-config.json")], [false, false]);
});

test("a linked run of a linked run: the chain is inherited (stages, calls and files at their paths, the rest under earlier/<task>/), the lineage has both links, and a boundary inside the inherited stages names the task to create it from", async t => {
  const { tasksRoot, root } = await origin(t, "source_formula_ledger");
  const first = await create(root, tasksRoot, { boundaryStageId: "source_formula_ledger" });
  const engine = await LightweightEngine.open(first.root, { provider: new ScriptedProvider(constructedAnswer) });
  await engine.setStopBoundary("literature_survey");
  assert.equal((await engine.advance()).rejection, undefined);
  assert.deepEqual((await readState(first.root)).position.delivered, ["literature_survey"]);
  const inside = await createLinkedRun(first.root, { boundaryStageId: "source_resolution_digest" }, { tasksRoot });
  assert.ok("problems" in inside);
  assert.match(inside.problems[0].acceptable, new RegExp(`inherited by this task; source_resolution_digest was delivered in ${path.basename(root)}, and inherited from it`));
  const second = await create(first.root, tasksRoot, { boundaryStageId: "literature_survey" });
  assert.deepEqual((await readState(second.root)).position.inherited, STAGES.slice(0, 4));
  for (const stageId of STAGES.slice(0, 4)) assert.ok(await exists(second.root, `inherited/${stageDirectory(stageId)}/delivery.json`), stageId);
  assert.ok(await exists(second.root, `inherited/earlier/${path.basename(first.root)}/INHERITANCE.md`));
  assert.ok(await exists(second.root, `inherited/earlier/${path.basename(first.root)}/run/revision-record.md`));
  const lineage = await readJson<{ links: { taskId: string; originTaskId: string }[] }>(second.root, LINEAGE_PATH);
  assert.deepEqual(lineage.links.map(link => [link.originTaskId, link.taskId]), [[path.basename(root), path.basename(first.root)], [path.basename(first.root), path.basename(second.root)]]);
  const record = await readJson<InheritanceRecord>(second.root, INHERITANCE_RECORD_PATH);
  assert.deepEqual(record.inheritedStages.map(stage => stage.deliveredInTask), [...Array(3).fill(path.basename(root)), path.basename(first.root)]);
  assert.ok(typeof record.consumption.origin.requestsSent === "number");
  assert.ok(typeof record.consumption.originInherited?.requestsSent === "number");
  assert.equal(record.consumption.cumulative.requestsSent, record.consumption.origin.requestsSent + record.consumption.originInherited.requestsSent);
  assert.equal(record.consumption.originInherited?.requestsSent, 4, "3 deliveries and 1 tool round in the first origin");
  // M10a review, batch 1: in a chain, a boundary inside the inherited stages names the task that delivered the stage (the
  // first origin), not only the direct origin, which refuses the same boundary in turn (before: the direct origin only).
  const deep = await createLinkedRun(second.root, { boundaryStageId: "reference_intake" }, { tasksRoot });
  assert.ok("problems" in deep);
  assert.ok(deep.problems[0].acceptable.includes(`reference_intake was delivered in ${path.basename(root)} (inherited from it through ${path.basename(first.root)}); create a linked run after reference_intake from that task`),
    deep.problems[0].acceptable);
  const reason = (await linkBoundaries(new FileRunStore(second.root))).find(item => item.stageId === "reference_intake")!.reason;
  assert.ok(reason.startsWith(`delivered in ${path.basename(root)} (inherited from it through ${path.basename(first.root)})`), reason);
});

test("recovery: a linked-run staging directory whose intent is completed becomes its task; any other is removed", async t => {
  const tasksRoot = await tempDirectory(t);
  const completed = path.join(tasksRoot, ".lw-00000000-0000-4000-8000-000000000001.linking-11111111-1111-4111-8111-111111111111");
  const pending = path.join(tasksRoot, ".lw-00000000-0000-4000-8000-000000000002.linking-22222222-2222-4222-8222-222222222222");
  for (const [dir, status, id] of [[completed, "completed", "lw-00000000-0000-4000-8000-000000000001"], [pending, "pending", "lw-00000000-0000-4000-8000-000000000002"]] as const) {
    await fs.mkdir(path.join(dir, "run"), { recursive: true });
    await fs.writeFile(path.join(dir, "run", "link-intent.json"), JSON.stringify({ schemaVersion: 1, status, taskId: id }));
  }
  const outcome = await recoverLinkStaging(tasksRoot);
  assert.deepEqual(outcome.completed, ["lw-00000000-0000-4000-8000-000000000001"]);
  assert.equal(outcome.rolledBack.length, 1);
  assert.deepEqual((await fs.readdir(tasksRoot)).sort(), ["lw-00000000-0000-4000-8000-000000000001"]);
});

test("inherited files are readable with the file tools and never writable: read_file reads inherited/, write_file stays beneath working/", async t => {
  const { tasksRoot, root } = await origin(t, "reference_intake");
  const created = await create(root, tasksRoot, { boundaryStageId: "reference_intake" });
  const f = await toolsFixture(t, () => ({ status: 404, body: "" }));
  const read = await f.run(created.root, "read_file", { path: INHERITANCE_LIST_PATH, startLine: 1, endLine: 2 });
  assert.equal(read.outcome, "completed");
  assert.match(read.output ?? "", /^1\| # Inheritance list of this linked run$/m);
  const listed = await f.run(created.root, "list_files", { path: "inherited" });
  assert.match(listed.output ?? "", /inherited\/INHERITANCE\.md/);
  const written = await f.run(created.root, "write_file", { path: "inherited/INHERITANCE.md", content: "changed" });
  assert.equal(written.outcome, "failed");
  assert.ok((await readText(created.root, INHERITANCE_LIST_PATH)).startsWith("# Inheritance list of this linked run"));
  await assert.rejects(new FileRunStore(created.root).writeText(INHERITANCE_LIST_PATH, "x"), InheritedReadOnlyError);
});

// M10a review, batch 1 (finding: the cutoff took a prepared call of the next stage that a redo of the boundary stage had
// superseded, so the boundary stage's redo and its new delivery were cut out of the inherited records).
test("M10a review: a prepared call of the next stage superseded by a redo of the boundary stage does not mark the cutoff; the redo entry, the new delivery and their records are inherited (before: cut before them)", async t => {
  const tasksRoot = await tempDirectory(t);
  const root = await LightweightEngine.createTask(tasksRoot, { researchNote: "", userGoal: { focusOrExclusions: "Linked-run fixture: no research." } });
  const provider = new ScriptedProvider(constructedAnswer);
  const holder: { engine?: LightweightEngine; armed: boolean } = { armed: false };
  // The user pauses while the next stage's request is written: its call stays prepared and is never sent.
  const hook = injector(null, async relative => { if (holder.armed && /^calls\/[^/]+\/meta\.json$/.test(relative)) { holder.armed = false; await holder.engine!.pause(); } });
  const engine = holder.engine = await LightweightEngine.open(root, { provider, store: { beforeWrite: hook.hook } });
  const FIRST = STAGES[0], SECOND = STAGES[1];
  await engine.setStopBoundary(FIRST);
  await engine.advance();
  await engine.setStopBoundary(null);
  holder.armed = true;
  const paused = await engine.advance();
  assert.deepEqual(paused.view.machine, { kind: "waiting_user", reason: "user_paused" });
  const superseded = paused.view.openCall!.callId;
  assert.equal((await readJson<{ status: string; stageId: string }>(root, callPaths(superseded).meta)).status, "prepared");
  assert.equal((await engine.redoStage(FIRST)).rejection, undefined);
  await engine.setStopBoundary(FIRST);
  await engine.resume();
  const again = await readJson<DeliveryRecord>(root, deliveryPaths(FIRST).delivery);
  assert.deepEqual((await readState(root)).position.delivered, [FIRST], "delivered again after the redo");
  // The next stage's current pass: a new call, prepared after the new delivery.
  await engine.setStopBoundary(null);
  holder.armed = true;
  const current = (await engine.advance()).view.openCall!.callId;
  assert.notEqual(current, superseded);
  const currentMeta = await readJson<{ preparedAt: string; stageId: string }>(root, callPaths(current).meta);
  assert.equal(currentMeta.stageId, SECOND);

  const planned = await planLinkedRun(root, { boundaryStageId: FIRST }, { now: new Date().toISOString() });
  assert.ok("plan" in planned);
  assert.equal(planned.plan.cutoff, currentMeta.preparedAt, "the cutoff is the first call of the next stage's current pass");
  assert.ok(planned.plan.cutoff! > again.deliveredAt);
  const created = await create(root, tasksRoot, { boundaryStageId: FIRST });
  const revision = await readText(created.root, "inherited/run/revision-record.md");
  assert.match(revision, /^## Redo of stage 01 /m, "the redo entry is inherited");
  assert.ok(revision.includes(`delivered ${again.deliveredAt}`), "the new delivery's entry is inherited");
  assert.equal((await readText(created.root, "inherited/run/redo-history.jsonl")).trim().split("\n").length, 1, "the redo's line is inherited with its history directory");
  assert.ok((await fs.readdir(path.join(created.root, "inherited", "history"))).some(name => name.startsWith(`redo-01-${FIRST}-`)));
  assert.equal((await readJson<DeliveryRecord>(created.root, `inherited/${deliveryPaths(FIRST).delivery}`)).deliveredAt, again.deliveredAt);
  assert.equal(planned.plan.afterBoundary.calls, 2, "both calls of the next stage are after the boundary (listed, not inherited)");

  // M10a review, batch 2 (finding idx 9): a call of the next stage prepared before the boundary stage's current delivery
  // belongs to an earlier pass whatever run/redo-history.jsonl says; with that record emptied outside the engine, the
  // cutoff is still the first call of the next stage's current pass (before: the superseded call's preparedAt again).
  await fs.writeFile(path.join(root, "run/redo-history.jsonl"), "");
  const withoutHistory = await planLinkedRun(root, { boundaryStageId: FIRST }, { now: new Date().toISOString() });
  assert.ok("plan" in withoutHistory);
  assert.equal(withoutHistory.plan.cutoff, currentMeta.preparedAt, "a call prepared before the current delivery never marks the cutoff");
});

// M10a review, batch 2 (finding idx 15): a redo of the boundary stage whose intent is pending (the stage is still listed as
// delivered, its directory already in history/) was offered as a boundary, and a linked run inherited a stage without its
// body; a boundary stage redone and delivered again between the preview and the creation was inherited unannounced.
test("M10a review: a boundary whose redo is pending is not offered (plan, boundaries, checkpoint); a creation bound to the preview's delivery is refused once the stage was delivered again (before: created from either)", async t => {
  const { tasksRoot, root, provider } = await origin(t, "source_resolution_digest");
  const SECOND = STAGES[1];
  const previewed = await planLinkedRun(root, { boundaryStageId: SECOND }, { now: new Date().toISOString() });
  assert.ok("plan" in previewed);
  const previewedAt = previewOf(previewed.plan).boundaryDeliveredAt;
  assert.equal(previewedAt, (await readJson<DeliveryRecord>(root, deliveryPaths(SECOND).delivery)).deliveredAt, "the preview names the delivery it shows");
  // A write failure after the redo's point of no return: the intent stays pending, the state still lists the stage.
  const failing = await LightweightEngine.open(root, { provider, tools: new ScriptedTools(), hooks: { beforeRedoStep: step => { if (step === 7) throw new Error("injected failure before step 7"); } } });
  assert.equal((await failing.redoStage(SECOND)).redo?.status, "pending");
  assert.ok((await readState(root)).position.delivered.includes(SECOND));
  assert.equal(await exists(root, stageDirectory(SECOND)), false);
  const refused = await planLinkedRun(root, { boundaryStageId: SECOND }, { now: new Date().toISOString() });
  assert.ok("problems" in refused, "a boundary whose redo is pending is refused");
  assert.match(refused.problems[0].value, /a redo of Source Resolution \/ Source Digest is pending/i);
  const boundaries = await linkBoundaries(new FileRunStore(root));
  assert.deepEqual(boundaries.map(item => [item.stageId, item.available]), [[STAGES[0], true], [SECOND, false]]);
  assert.match(boundaries[1].reason, /redo .* pending/i);
  assert.ok("plan" in await planLinkedRun(root, { boundaryStageId: STAGES[0] }, { now: new Date().toISOString() }), "an earlier boundary stays available");
  assert.ok("problems" in await taskArchive(root, { boundary: SECOND, now: new Date().toISOString() }), "the checkpoint is refused as well");
  // The next operation completes the redo and delivers the stage again (its stop boundary): the preview is outdated.
  const next = await LightweightEngine.open(root, { provider, tools: new ScriptedTools() });
  const redoing = async () => (await readJson<{ status: string }>(root, "run/redo-intent.json")).status === "pending" || !(await readState(root)).position.delivered.includes(SECOND);
  for (let step = 0; step < 6 && await redoing(); step++) assert.equal((await next.advance()).rejection, undefined);
  assert.equal((await readJson<{ status: string }>(root, "run/redo-intent.json")).status, "completed");
  const again = (await readJson<DeliveryRecord>(root, deliveryPaths(SECOND).delivery)).deliveredAt;
  assert.notEqual(again, previewedAt);
  const stale = await createLinkedRun(root, { boundaryStageId: SECOND, boundaryDeliveredAt: previewedAt }, { tasksRoot });
  assert.ok("problems" in stale, "a creation bound to the preview's delivery is refused once the stage was delivered again");
  assert.equal(stale.problems[0].location, "linked run: boundaryDeliveredAt");
  assert.match(stale.problems[0].acceptable, /preview again/);
  const created = await create(root, tasksRoot, { boundaryStageId: SECOND, boundaryDeliveredAt: again });
  assert.equal((await readJson<InheritanceRecord>(created.root, INHERITANCE_RECORD_PATH)).inheritedStages.at(-1)?.deliveredAt, again);
  assert.ok(await exists(created.root, `inherited/${stageDirectory(SECOND)}/body.md`));
});

// M10a review, batch 2 (finding idx 12): a staging directory that cannot be removed at startup kept the service from starting.
test("M10a review: recovery leaves a staging directory it cannot remove and reports it; the service starts, and the next start removes it (before: the startup failed)", async t => {
  const appData = await tempDirectory(t);
  const tasksRoot = path.join(appData, "lightweight", "tasks");
  const name = ".lw-00000000-0000-4000-8000-000000000003.linking-33333333-3333-4333-8333-333333333333";
  await fs.mkdir(path.join(tasksRoot, name, "run"), { recursive: true });
  await fs.writeFile(path.join(tasksRoot, name, "run", "link-intent.json"), JSON.stringify({ schemaVersion: 1, status: "pending", taskId: "lw-00000000-0000-4000-8000-000000000003" }));
  const busy = (relative: string) => { if (relative === name) throw Object.assign(new Error(`EBUSY: resource busy or locked, rmdir '${relative}'`), { code: "EBUSY" }); };
  const direct = await recoverLinkStaging(tasksRoot, { beforeWrite: busy });
  assert.deepEqual([direct.completed, direct.rolledBack, direct.left.map(item => item.name)], [[], [], [name]]);
  assert.match(direct.left[0].error, /EBUSY/);
  const logged: string[] = [];
  const noNetwork = async (): Promise<Response> => { throw new Error("no network in this test"); };
  const service = new LightweightService({ appDataRoot: appData, models: [], fetch: noNetwork, serviceLog: line => logged.push(line), store: { beforeWrite: busy } });
  t.after(() => service.dispose());
  const started = await service.start();
  assert.deepEqual(started.linkStaging.left.map(item => item.name), [name], "the service starts and names what it left");
  assert.ok(service.serviceErrors.all().some(record => record.taskId === null && record.error.includes(name) && /EBUSY/.test(record.error)), JSON.stringify(service.serviceErrors.all()));
  assert.ok(logged.some(line => line.includes(name)), "reported in the service log (no task holds it)");
  assert.ok(await exists(tasksRoot, name), "left for the next start");
  const next = new LightweightService({ appDataRoot: appData, models: [], fetch: noNetwork, serviceLog: () => undefined });
  t.after(() => next.dispose());
  assert.deepEqual((await next.start()).linkStaging.rolledBack, [name]);
  assert.equal(await exists(tasksRoot, name), false);
});

// M10a review, batch 3 (finding: the link tests called recoverLinkStaging directly; replacing the service start's call with
// an empty outcome left every test green, so the restart path of "completed or rolled back" had no test of its own).
test("M10a review: at the service's start, a linked run that crashed before its final rename is completed and listed; one that crashed earlier is removed; start() names both (the restart path itself)", async t => {
  const first = await startHarness(t);
  const originId = (await first.call("POST", `${LW}/tasks`, { modelId: "route-model", title: "Origin" })).body.task.taskId as string;
  assert.equal((await first.call("PUT", `${LW}/tasks/${originId}/boundary`, { stopAfterStageId: STAGES[0] })).status, 200);
  assert.equal((await first.call("POST", `${LW}/tasks/${originId}/advance`, {})).status, 202);
  await first.service.idle(originId);
  const tasksRoot = first.service.paths.tasks;
  const originRoot = first.service.tasks.root(originId);
  /** A creation that dies (the process gone) before the given step: every later mutation, the staging removal included, fails. */
  const crashBefore = async (at: number, taskId: string) => {
    let dead = false;
    await assert.rejects(createLinkedRun(originRoot, { boundaryStageId: STAGES[0] }, { tasksRoot, taskId, title: "Origin",
      store: { beforeWrite: (relative, mutation) => { if (dead && mutation !== "unlock") throw new Error(`simulated crash (${mutation} ${relative})`); } },
      beforeStep: step => { if (step === at) { dead = true; throw new Error(`simulated crash before step ${step}`); } } }), /simulated crash/);
  };
  const completed = "lw-00000000-0000-4000-8000-00000000c010", pending = "lw-00000000-0000-4000-8000-00000000c005";
  await crashBefore(10, completed); // its intent is completed: only the rename is missing
  await crashBefore(5, pending); // its intent is pending
  const staged = (await fs.readdir(tasksRoot)).filter(name => name.includes(".linking-"));
  assert.equal(staged.length, 2, staged.join(", "));
  await first.close();
  const restarted = await startHarness(t, { appData: first.appData, skipStart: true });
  const started = await restarted.service.start();
  assert.deepEqual(started.linkStaging.completed, [completed]);
  assert.deepEqual(started.linkStaging.rolledBack, staged.filter(name => name.startsWith(`.${pending}.`)));
  assert.deepEqual(started.linkStaging.left, []);
  assert.deepEqual((await fs.readdir(tasksRoot)).filter(name => name.startsWith(".")), [], "no staging directory is left");
  const listed = ((await restarted.call("GET", `${LW}/tasks`)).body as { taskId: string }[]).map(item => item.taskId);
  assert.deepEqual(new Set(listed), new Set([originId, completed]), "the completed linked run is listed; the rolled-back one is not");
  const view = (await restarted.call("GET", `${LW}/tasks/${completed}`)).body;
  assert.deepEqual(view.engine.machine, { kind: "waiting_user", reason: "linked_run_created" });
  assert.deepEqual(view.task.linkedFrom, { taskId: originId, boundaryStageId: STAGES[0] });
});

// M10a review, batch 4 (findings idx 21 and idx 22): no test took a linked run from an origin that had redone a stage, nor
// redid a stage inside a linked run. The M10b path: Research Contract redone at its decision point and delivered again,
// then a linked run (from Research Contract, or after idea_confirmation to pick another candidate), in which Research
// Contract is delivered and redone in turn. The consumption so far counts every call in calls/ (a superseded one too, so
// the default budget of the new run is not larger than what the origin's budget leaves); the redo's history/ is inherited
// from the redone stage's boundary; inside the linked run the redo keeps the inherited stages, restores the research note
// to the run's initial (empty) version and moves the anchor aside, and the stage delivered again sets it anew.
test("M10a review: a linked run from an origin that redid Research Contract counts the superseded calls and inherits the redo's history; a redo inside a linked run keeps the inherited stages and restores the initial research note (before: no test of either)", async t => {
  const { tasksRoot, root, engine } = await origin(t, RC, { requestLimit: 30 });
  const redone = await engine.redoStage(RC);
  assert.equal(redone.redo?.status, "completed", redone.redo?.detail);
  for (let step = 0; step < 4 && !(await readState(root)).position.delivered.includes(RC); step++) assert.equal((await engine.advance()).rejection, undefined);
  assert.deepEqual((await readState(root)).machine, { kind: "waiting_user", reason: "stop_boundary" }, "Research Contract delivered again");
  const calls = await callIdsOnDisk(root);
  const [line] = (await readText(root, REDO_HISTORY_PATH)).trim().split("\n").map(text => JSON.parse(text) as { supersededCallIds: string[]; historyDirectory: string });
  assert.equal(line.supersededCallIds.length, 1, "the earlier pass of Research Contract");
  assert.equal(calls.length, 11, "9 up to idea_confirmation, the earlier and the current Research Contract");
  assert.equal(await new CallRecords(new FileRunStore(root), () => new Date().toISOString()).countSent(), calls.length);
  const plan = async (boundaryStageId: StageId) => {
    const planned = await planLinkedRun(root, { boundaryStageId }, { now: new Date().toISOString() });
    assert.ok("plan" in planned, JSON.stringify("problems" in planned ? planned.problems : null));
    return planned.plan;
  };

  // From Research Contract: every call is inherited (the superseded one too), the redo's history as well; no limit.
  const fromRc = await plan(RC);
  assert.equal(fromRc.consumption.origin.requestsSent, calls.length, "every sent call in calls/, the superseded one included");
  assert.equal(fromRc.consumption.origin.callRecords, calls.length);
  assert.equal(fromRc.newRun.requestLimit, 30 - calls.length, "the origin's budget minus every request it sent");
  assert.deepEqual(fromRc.limits, []);
  const planned = (kind: string) => fromRc.files.filter(file => file.kind === kind).map(file => file.target);
  const history = planned("history");
  assert.ok(history.length > 0 && history.every(target => target.startsWith(`inherited/${line.historyDirectory}/`)), JSON.stringify(history));
  assert.ok(history.includes(`inherited/${line.historyDirectory}/${stageDirectory(RC)}/body.md`), "the redone delivery's body");
  for (const callId of calls) assert.ok(planned("call").includes(`inherited/${callPaths(callId).meta}`), `call ${callId} exported (superseded: ${line.supersededCallIds.includes(callId)})`);
  const fromRcRun = await create(root, tasksRoot, { boundaryStageId: RC });
  const manifest = await readJson<{ files: { path: string }[] }>(fromRcRun.root, MANIFEST_PATH);
  for (const target of history) assert.ok(manifest.files.some(file => file.path === target), `${target} in the manifest`);
  for (const callId of calls) assert.ok(await exists(fromRcRun.root, `inherited/${callPaths(callId).request}`), callId);
  assert.equal((await readJson<{ requestLimit: number | null }>(fromRcRun.root, "control.json")).requestLimit, 30 - calls.length);
  const next = new ScriptedProvider(constructedAnswer);
  const nextEngine = await LightweightEngine.open(fromRcRun.root, { provider: next, tools: new ScriptedTools() });
  await nextEngine.setStopBoundary("data_need_check");
  assert.equal((await nextEngine.advance()).rejection, undefined);
  assert.deepEqual([next.count, next.requests[0]?.stageId], [1, "data_need_check"], "the linked run sends its first request within its budget");

  // After idea_confirmation: the calls of Research Contract (both passes) are after the boundary; no history is inherited.
  const fromConfirmation = await plan(CONFIRMATION);
  assert.deepEqual(fromConfirmation.limits.map(limit => limit.kind), ["records_after_boundary"]);
  assert.deepEqual(fromConfirmation.files.filter(file => file.kind === "history"), []);
  assert.equal(fromConfirmation.afterBoundary.calls, 2);
  assert.equal(fromConfirmation.consumption.origin.requestsSent, calls.length);

  // A redo inside the linked run: Research Contract delivered in it, then redone.
  const linked = await create(root, tasksRoot, { boundaryStageId: CONFIRMATION, stopAfterStageId: RC, requestLimit: null });
  const inherited = STAGES.slice(0, 7);
  const linkedEngine = await LightweightEngine.open(linked.root, { provider: new ScriptedProvider(constructedAnswer), tools: new ScriptedTools() });
  for (let step = 0; step < 4 && !(await readState(linked.root)).position.delivered.includes(RC); step++) assert.equal((await linkedEngine.advance()).rejection, undefined);
  assert.deepEqual((await readState(linked.root)).position, { stageId: "data_need_check", delivered: [RC], inherited });
  const anchor = await readText(linked.root, ANCHOR_PATH);
  assert.equal(anchor, await readText(linked.root, "run/current-research.md"));
  const redo = await linkedEngine.redoStage(RC);
  assert.equal(redo.rejection, undefined, redo.rejection?.value);
  assert.equal(redo.redo?.status, "completed", redo.redo?.detail);
  const afterRedo = await readState(linked.root);
  assert.deepEqual(afterRedo.position, { stageId: RC, delivered: [], inherited }, "the inherited stages stay inherited");
  assert.deepEqual(afterRedo.machine, { kind: "waiting_user", reason: "between_stages" });
  const intent = await readJson<{ researchNote: { restoreFrom: string }; anchor: { keptAs: string } | null }>(linked.root, REDO_INTENT_PATH);
  assert.equal(intent.researchNote.restoreFrom, INITIAL_RESEARCH_NOTE_VERSION, "no stage of this run was delivered before: the initial version");
  assert.equal(await readText(linked.root, "run/current-research.md"), "", "the model writes the first research note of the run again");
  assert.equal(await exists(linked.root, ANCHOR_PATH), false, "the anchor of that delivery is kept aside");
  assert.equal(await readText(linked.root, intent.anchor!.keptAs), anchor);
  await assertInvariants(linked.root);
  for (let step = 0; step < 4 && !(await readState(linked.root)).position.delivered.includes(RC); step++) assert.equal((await linkedEngine.advance()).rejection, undefined);
  assert.deepEqual((await readState(linked.root)).position, { stageId: "data_need_check", delivered: [RC], inherited });
  const note = await readText(linked.root, "run/current-research.md");
  assert.match(note, /Research note after research_target_contract/);
  assert.equal(await readText(linked.root, ANCHOR_PATH), note, "the anchor follows the delivery after the redo");
  await assertInvariants(linked.root);
});

// M10a review, batch 1 (finding: every linked run from the same task got the whole of what its budget left by default).
test("M10a review: a linked run's default budget is what the origin's budget leaves after its own requests and what its other linked runs hold (their budget, or what they sent without one)", async t => {
  const { tasksRoot, root } = await origin(t, CONFIRMATION, { requestLimit: 30 });
  const preview = async () => {
    const planned = await planLinkedRun(root, { boundaryStageId: CONFIRMATION }, { now: new Date().toISOString() });
    assert.ok("plan" in planned);
    return planned.plan;
  };
  assert.equal((await preview()).newRun.requestLimit, 21, "no linked run yet: the origin's budget minus its 9 requests");
  const b = await create(root, tasksRoot, { boundaryStageId: CONFIRMATION, requestLimit: 5 });
  const afterB = await preview();
  assert.equal(afterB.newRun.requestLimit, 16, "30 - 9 - 5 held by the first linked run (before: 21 again)");
  // M12a part B2 (decision D18): with the cost and the active time it holds (none set; nothing used yet, so known as 0).
  assert.deepEqual(afterB.consumption.linkedRuns, [{ taskId: b.taskId, requestLimit: 5, requestsSent: 0, charged: 5,
    costLimit: null, costUsed: 0, costCharged: 0, timeLimitMs: null, timeUsedMs: 0, timeChargedMs: 0 }]);
  const c = await create(root, tasksRoot, { boundaryStageId: CONFIRMATION, requestLimit: 6 });
  const d = await create(root, tasksRoot, { boundaryStageId: CONFIRMATION, requestLimit: null });
  const engine = await LightweightEngine.open(d.root, { provider: new ScriptedProvider(constructedAnswer) });
  assert.equal((await engine.advance()).rejection, undefined);
  const afterD = await preview();
  assert.equal(afterD.newRun.requestLimit, 30 - 9 - 5 - 6 - 1, "a linked run without a budget holds what it sent");
  assert.deepEqual(new Map(afterD.consumption.linkedRuns!.map(run => [run.taskId, run.charged])), new Map([[b.taskId, 5], [c.taskId, 6], [d.taskId, 1]]));
  const e = await create(root, tasksRoot, { boundaryStageId: CONFIRMATION });
  assert.equal((await readJson<{ requestLimit: number | null }>(e.root, "control.json")).requestLimit, 9);
  assert.equal((await preview()).newRun.requestLimit, 0, "the origin's budget is held in full; a later linked run needs an explicit budget");
  const explicit = await create(root, tasksRoot, { boundaryStageId: CONFIRMATION, requestLimit: 12 });
  assert.equal((await readJson<{ requestLimit: number | null }>(explicit.root, "control.json")).requestLimit, 12, "an explicit budget is the user's configuration");
});

// M12a part B2 (decision D18; charter 11: a linked run does not get round a budget the user set; design C4).
test("decision D18: a linked run's default cost and time budgets are what the origin's leave after its own use and what its other linked runs hold; when that use is not known the default is 0 and the preview says why; the writing reserves are the origin's", async t => {
  const { tasksRoot, root, engine } = await origin(t, CONFIRMATION, { usage: true });
  assert.equal((await engine.setRunSettings({ costLimit: 100, timeLimitMs: 3_600_000, writingReserveCost: 0.4, writingReserveTimeMs: 60_000 })).rejection, undefined);
  const modelId = (await readJson<{ model: { id: string } }>(root, callPaths((await callIdsOnDisk(root))[0]).meta)).model.id;
  const prices: ModelPricesReading = { currency: "USD", prices: new Map([[modelId, { inputPerMillionTokens: 1_000_000, outputPerMillionTokens: 1_000_000 }]]), problems: [] };
  const used = await readUsage(new FileRunStore(root), prices);
  assert.equal(used.cost.amount, 2 * used.calls.sent, "each call 1 + 1 tokens at 1 USD each");
  assert.equal(typeof used.time.activeMs, "number");
  const plan = async (withPrices: ModelPricesReading | undefined, input: Record<string, unknown> = {}) => {
    const planned = await planLinkedRun(root, { boundaryStageId: CONFIRMATION, ...input }, { now: new Date().toISOString(), ...(withPrices ? { prices: withPrices } : {}) });
    assert.ok("plan" in planned);
    return planned.plan;
  };
  const first = await plan(prices);
  assert.deepEqual([first.newRun.costLimit, first.newRun.timeLimitMs], [100 - used.cost.amount!, 3_600_000 - used.time.activeMs!]);
  assert.deepEqual([first.newRun.writingReserveCost, first.newRun.writingReserveTimeMs], [0.4, 60_000], "the origin's writing reserves");
  assert.deepEqual([first.consumption.origin.costLimit, first.consumption.origin.cost, first.consumption.origin.currency, first.consumption.origin.elapsedMs],
    [100, used.cost.amount, "USD", used.time.activeMs]);
  assert.match(first.newRun.budgetNotes!.join(" | "), new RegExp(`^cost budget: ${100 - used.cost.amount!} USD by default: \\S+'s cost budget is 100 USD, less the ${used.cost.amount} USD it used \\(at the prices declared now\\)\\. \\| time budget \\(active time\\): `));
  // Without a declared price the origin's cost is not known: the default is 0 and the preview says why; the time still derives.
  const unpriced = await plan(undefined);
  assert.equal(unpriced.newRun.costLimit, 0);
  assert.match(unpriced.newRun.budgetNotes![0], /^cost budget: 0 by default: \S+'s cost budget is 100, but what it used is not known \(no price is declared for model \S+ \(\d+ API calls\) .*\); give the linked run's cost budget explicitly\.$/);
  assert.equal(unpriced.newRun.timeLimitMs, first.newRun.timeLimitMs);
  // A linked run with its own cost budget holds it; one without holds what it used, and one whose use is not known makes the default 0.
  const b = await create(root, tasksRoot, { boundaryStageId: CONFIRMATION, costLimit: 3, timeLimitMs: 1_000 });
  const control = await readJson<Record<string, unknown>>(b.root, "control.json");
  assert.deepEqual([control.costLimit, control.timeLimitMs, control.writingReserveCost, control.writingReserveTimeMs], [3, 1_000, 0.4, 60_000], "the new task's controls");
  const afterB = await plan(prices);
  assert.deepEqual([afterB.newRun.costLimit, afterB.newRun.timeLimitMs], [100 - used.cost.amount! - 3, 3_600_000 - used.time.activeMs! - 1_000]);
  const c = await create(root, tasksRoot, { boundaryStageId: CONFIRMATION, costLimit: null, timeLimitMs: null });
  const cEngine = await LightweightEngine.open(c.root, { provider: new ScriptedProvider(request => ({ text: constructedAnswer(request).text, finishReason: "stop" })) });
  assert.equal((await cEngine.advance()).rejection, undefined);
  const afterC = await plan(prices);
  const cCharge = afterC.consumption.linkedRuns!.find(run => run.taskId === c.taskId)!;
  assert.deepEqual([cCharge.costLimit, cCharge.costUsed, cCharge.costCharged], [null, null, null], "c's provider reported no usage: what it holds is not known");
  assert.equal(afterC.newRun.costLimit, 0);
  assert.match(afterC.newRun.budgetNotes![0], new RegExp(`^cost budget: 0 by default: .* but what its linked run ${c.taskId} used is not known; give the linked run's cost budget explicitly\\.$`));
  assert.equal(typeof cCharge.timeChargedMs, "number", "c's active time is known: it holds what it used");
  assert.equal(afterC.newRun.timeLimitMs, Math.max(0, 3_600_000 - used.time.activeMs! - 1_000 - cCharge.timeChargedMs!));
  // An explicit value is the user's configuration; values that cannot be used are refused with every problem.
  assert.equal((await plan(prices, { costLimit: 7.5 })).newRun.costLimit, 7.5);
  const refused = await planLinkedRun(root, { boundaryStageId: CONFIRMATION, costLimit: -1, timeLimitMs: 0.5, writingReserveCost: "x", writingReserveTimeMs: -1 }, { now: new Date().toISOString() });
  assert.deepEqual("problems" in refused ? refused.problems.map(problem => problem.location) : [],
    ["linked run: costLimit", "linked run: timeLimitMs", "linked run: writingReserveCost", "linked run: writingReserveTimeMs"]);
  // Figures recorded before M12a part B (an inheritance record of an earlier build) give no cost or active time: read as not known.
  const old = { requestsSent: 4, callRecords: 4, inputTokens: 0, outputTokens: 0, callsWithoutUsage: 4 };
  assert.deepEqual([consumptionCost(old), consumptionElapsed(old)], [null, null]);
  // No origin budget: no default, no note.
  const { root: free } = await origin(t, CONFIRMATION);
  const none = await planLinkedRun(free, { boundaryStageId: CONFIRMATION }, { now: new Date().toISOString() });
  assert.ok("plan" in none);
  assert.deepEqual([none.plan.newRun.costLimit, none.plan.newRun.timeLimitMs, none.plan.newRun.budgetNotes], [null, null, []]);
});

test("M12a review fix batch 2 (findings 9 and 12): a linked run's cost values keep their currency: a cost budget given or derived now is in the currency declared now, the origin's writing reserve of cost keeps the one it was given in, and an origin or linked run whose cost budget was given in another currency than the prices are declared in now gives a default of 0 with a note that says why", async t => {
  const { tasksRoot, root } = await origin(t, CONFIRMATION, { usage: true });
  const originId = path.basename(root);
  const modelId = (await readJson<{ model: { id: string } }>(root, callPaths((await callIdsOnDisk(root))[0]).meta)).model.id;
  const priced = (currency: string, firstCurrency?: string): ModelPricesReading =>
    ({ currency, ...(firstCurrency ? { firstCurrency } : {}), prices: new Map([[modelId, { inputPerMillionTokens: 1_000_000, outputPerMillionTokens: 1_000_000 }]]), problems: [] });
  // The origin's cost values were given while the prices were declared in JPY.
  let engine = await LightweightEngine.open(root, { provider: new ScriptedProvider(), modelPrices: priced("JPY") });
  assert.equal((await engine.setRunSettings({ costLimit: 100, writingReserveCost: 0.4 })).rejection, undefined);
  const used = (await readUsage(new FileRunStore(root), priced("JPY"))).cost.amount!;
  const plan = async (prices: ModelPricesReading, input: Record<string, unknown> = {}) => {
    const planned = await planLinkedRun(root, { boundaryStageId: CONFIRMATION, ...input }, { now: new Date().toISOString(), prices });
    assert.ok("plan" in planned);
    return planned.plan;
  };
  const same = await plan(priced("JPY"));
  assert.deepEqual([same.newRun.costLimit, same.newRun.costCurrency, same.newRun.writingReserveCost, same.newRun.writingReserveCostCurrency], [100 - used, "JPY", 0.4, "JPY"]);
  assert.deepEqual([same.consumption.origin.costCurrency, same.consumption.origin.writingReserveCostCurrency], ["JPY", "JPY"]);
  // Declared in USD now: nothing is subtracted from a budget given in JPY (before: 100 - used, read as USD); the reserve keeps its JPY.
  const switched = await plan(priced("USD", "JPY"));
  assert.deepEqual([switched.newRun.costLimit, switched.newRun.costCurrency, switched.newRun.writingReserveCost, switched.newRun.writingReserveCostCurrency], [0, "USD", 0.4, "JPY"]);
  assert.equal(switched.newRun.budgetNotes![0], `cost budget: 0 by default: ${originId}'s cost budget is 100 JPY, but it was given in JPY, and the prices are now declared in USD; give the linked run's cost budget explicitly.`);
  // Created with an explicit cost budget: the new task's control.json keeps each value with its currency.
  const created = await createLinkedRun(root, { boundaryStageId: CONFIRMATION, costLimit: 3 }, { tasksRoot, prices: priced("USD", "JPY") });
  assert.ok(!("problems" in created));
  const childRoot = path.join(tasksRoot, created.taskId);
  const child = await readJson<Record<string, unknown>>(childRoot, "control.json");
  assert.deepEqual([child.costLimit, child.costCurrency, child.writingReserveCost, child.writingReserveCostCurrency], [3, "USD", 0.4, "JPY"]);
  // The origin restated in USD; the linked run's cost budget is now read in JPY (as if it had been given then): what it holds is not
  // known, so the default is 0 and the note names it and why (before: its 3 was compared with a cost in USD).
  engine = await LightweightEngine.open(root, { provider: new ScriptedProvider(), modelPrices: priced("USD", "JPY") });
  assert.equal((await engine.setRunSettings({ costLimit: 100 })).rejection, undefined);
  await fs.writeFile(path.join(childRoot, "control.json"), JSON.stringify({ ...child, costCurrency: "JPY" }));
  const held = await plan(priced("USD", "JPY"));
  const charge = held.consumption.linkedRuns!.find(run => run.taskId === created.taskId)!;
  assert.deepEqual([charge.costLimit, charge.costCharged, charge.costCurrencyMismatch], [3, null, "given in JPY, and the prices are now declared in USD"]);
  assert.equal(held.newRun.costLimit, 0);
  assert.equal(held.newRun.budgetNotes![0], `cost budget: 0 by default: ${originId}'s cost budget is 100 USD, but the cost budget of its linked run ${created.taskId} was given in JPY, and the prices are now declared in USD; give the linked run's cost budget explicitly.`);
});

test("M12a review fix batch 10 (recheck of findings 9 and 12): while model-prices.json exists and cannot be read, a linked run whose cost budget or writing reserve of cost is given or derived is not created (a storage error before anything is staged), never kept with a currency guessed; one with no cost value is created; the preview's default says why the currency is not known", async t => {
  const { tasksRoot, root } = await origin(t, CONFIRMATION, { usage: true });
  const originId = path.basename(root);
  const modelId = (await readJson<{ model: { id: string } }>(root, callPaths((await callIdsOnDisk(root))[0]).meta)).model.id;
  const usd: ModelPricesReading = { currency: "USD", prices: new Map([[modelId, { inputPerMillionTokens: 1, outputPerMillionTokens: 1 }]]), problems: [] };
  // As readModelPrices answers a price file that exists and cannot be read (EISDIR: it is a directory).
  const unreadable: ModelPricesReading = { currency: null, prices: new Map(), problems: ["model-prices.json could not be read (EISDIR); no price is declared."], unreadable: "EISDIR" };
  const engine = await LightweightEngine.open(root, { provider: new ScriptedProvider(), modelPrices: usd });
  assert.equal((await engine.setRunSettings({ costLimit: 100 })).rejection, undefined);
  // The preview (a read) still answers; the derived default is 0 and its note names the read failure, not "no currency is declared now".
  // M12a review fix batch 11: and it says that the creation fails until the file can be read again (before: "give the linked run's cost
  // budget explicitly", which fails too: any cost value given needs the currency; only costLimit: null, through the API, is created).
  const preview = await planLinkedRun(root, { boundaryStageId: CONFIRMATION }, { now: new Date().toISOString(), prices: unreadable });
  assert.ok("plan" in preview);
  assert.deepEqual([preview.plan.newRun.costLimit, preview.plan.newRun.budgetNotes![0]], [0, `cost budget: 0 by default: ${originId}'s cost budget is 100 USD, but it was given in USD, `
    + "and the currency the prices are declared in now is not known: model-prices.json could not be read (EISDIR); creating this linked run fails until model-prices.json can be read again "
    + "(or, through the API only, with an explicit costLimit: null, no cost budget, and no writingReserveCost value): no cost value can be saved while the currency the prices are declared in is not known."]);
  assert.ok(!preview.plan.newRun.budgetNotes!.join(" ").includes("explicitly"), "the note never asks for a cost budget that would fail");
  const listing = async () => (await fs.readdir(tasksRoot)).sort();
  const before = await listing();
  // An explicit cost budget, a derived one (the origin has one) and an explicit writing reserve of cost: each a storage error, nothing staged.
  for (const input of [{ costLimit: 3 }, {}, { costLimit: null, writingReserveCost: 1 }]) {
    await assert.rejects(createLinkedRun(root, { boundaryStageId: CONFIRMATION, ...input }, { tasksRoot, prices: unreadable }),
      (error: unknown) => error instanceof StorageIoError && /model-prices\.json/.test(error.message) && /EISDIR/.test(error.message), JSON.stringify(input));
    assert.deepEqual(await listing(), before, `${JSON.stringify(input)}: no task and no staging directory`);
  }
  // No cost value given or derived: nothing needs the currency, so the linked run is created.
  const created = await createLinkedRun(root, { boundaryStageId: CONFIRMATION, costLimit: null }, { tasksRoot, prices: unreadable });
  assert.ok(!("problems" in created));
  const child = await readJson<Record<string, unknown>>(path.join(tasksRoot, created.taskId), "control.json");
  assert.deepEqual([child.costLimit, child.costCurrency, child.writingReserveCost, child.writingReserveCostCurrency], [null, null, null, null]);
  // Readable again: the explicit cost budget is kept with the currency declared.
  const later = await createLinkedRun(root, { boundaryStageId: CONFIRMATION, costLimit: 3 }, { tasksRoot, prices: usd });
  assert.ok(!("problems" in later));
  const laterControl = await readJson<Record<string, unknown>>(path.join(tasksRoot, later.taskId), "control.json");
  assert.deepEqual([laterControl.costLimit, laterControl.costCurrency], [3, "USD"]);
});

test("M12a review fix batch 10 (recheck of findings 4 and 19): in a linked run's first stage whose level two asks for the programs of an inherited stage, an inheritance record that cannot be read is listed once among the inputs missing after continue_with_limitation (read once for the label of the inherited body and the first stage's related files)", async t => {
  const FIRST = STAGES[0];
  const { tasksRoot, root } = await origin(t, FIRST);
  const created = await create(root, tasksRoot, { boundaryStageId: FIRST });
  const record = path.join(created.root, INHERITANCE_RECORD_PATH);
  await fs.chmod(record, 0o644).catch(() => undefined);
  await fs.writeFile(record, "{ not json");
  // The linked run's first stage asks for the programs of the inherited first stage (an engine override of the definition's materials),
  // composed as after continue_with_limitation (inputs that cannot be read are listed as missing).
  const materialOverrides = { [STAGES[1]]: { level2: [{ stage: FIRST, parts: ["body", "programs"] }] } };
  const base = { plan: { purpose: "stage" as const }, offeredTools: [], withheld: null, roundsUsed: 0, roundCap: 8, answerSoFar: [], continuation: null, toolRounds: [] };
  const context = { ...base, materialOverrides };
  const composed = await composeRequest(new FileRunStore(created.root), await readState(created.root), "call-00000000-0000-4000-8000-0000000000aa", "0.7.0", context, { tolerateMissingInputs: true });
  assert.ok(composed.text.includes("any program runs started in this stage were made in the origin task named in the inheritance list"), "the label of the inherited body");
  assert.equal(composed.missing.filter(item => item.path === INHERITANCE_RECORD_PATH).length, 1, JSON.stringify(composed.missing));
  // M12a review fix batch 11 (the mechanism): no override is needed. The record is read first by the level-one part "Linked run" of
  // the first stage and then by its related files; before batch 10 each listed it, with the same detail, so the missing inputs of every
  // first-stage request of a linked run held it twice (the engine's mergeNotes showed one in the delivery's notes).
  const plain = await composeRequest(new FileRunStore(created.root), await readState(created.root), "call-00000000-0000-4000-8000-0000000000ab", "0.7.0",
    base, { tolerateMissingInputs: true });
  assert.equal(plain.missing.filter(item => item.path === INHERITANCE_RECORD_PATH).length, 1, JSON.stringify(plain.missing));
});

// M12a review fix batch 11 (recheck of batch 10, item 2): a linked run's default cost budget is what the origin's budget leaves as the
// budget judges it (budget.ts budgetMargin: the limit, the use and what the linked runs hold each to 10 decimals, then subtracted), so an
// origin whose cost budget is reached leaves 0 at any limit. Before, the difference was taken first and rounded after: 1e-10 here.
test("M12a review fix batch 11: a linked run's default cost budget is what the origin's cost budget leaves as the budget judges it; an origin reached at a half-step limit (0.30000000005 of 0.3 used) gives a default of 0, never 1e-10", async t => {
  // The origin's first stage is one call reporting 1 + 1 tokens: at 0.15 USD a token it used 0.3 USD.
  const FIRST = STAGES[0];
  const { root, engine } = await origin(t, FIRST, { usage: true });
  const modelId = (await readJson<{ model: { id: string } }>(root, callPaths((await callIdsOnDisk(root))[0]).meta)).model.id;
  const prices: ModelPricesReading = { currency: "USD", prices: new Map([[modelId, { inputPerMillionTokens: 150_000, outputPerMillionTokens: 150_000 }]]), problems: [] };
  const usage = await readUsage(new FileRunStore(root), prices);
  assert.deepEqual([usage.calls.sent, usage.cost.amount], [1, 0.3]);
  assert.equal((await engine.setRunSettings({ costLimit: 0.30000000005 })).rejection, undefined);
  // The budget judges the origin's cost budget reached: nothing remains of it.
  assert.equal(remainingOf("cost", { limit: 0.30000000005, used: 0.3 }), 0);
  assert.equal(budgetMargin("cost", 0.30000000005, 0.3, 0), 0);
  assert.equal(Number(Math.max(0, 0.30000000005 - 0.3 - 0).toFixed(10)), 1e-10, "the difference rounded after: what the default was before");
  const planned = await planLinkedRun(root, { boundaryStageId: FIRST }, { now: new Date().toISOString(), prices });
  assert.ok("plan" in planned);
  assert.equal(planned.plan.newRun.costLimit, 0, "what the origin's budget leaves as the budget judges it");
  assert.match(planned.plan.newRun.budgetNotes![0], /^cost budget: 0 USD by default: \S+'s cost budget is 0\.3 USD, less the 0\.3 USD it used \(at the prices declared now\)\.$/);
  // Not reached: the default is what remains, as the budget states it (here 1e-10: the limit to 10 decimals is 0.3000000001).
  assert.equal((await engine.setRunSettings({ costLimit: 0.30000000006 })).rejection, undefined);
  const below = await planLinkedRun(root, { boundaryStageId: FIRST }, { now: new Date().toISOString(), prices });
  assert.ok("plan" in below);
  assert.equal(below.plan.newRun.costLimit, remainingOf("cost", { limit: 0.30000000006, used: 0.3 }));
  assert.equal(below.plan.newRun.costLimit, 1e-10);
});

test("M13a (the coordinator's ruling on part D's N15): a linked run whose boundary is the Final Report is refused by its plan, as any other problem of the input, and nothing is created (before: the creation threw while writing its run state, since a run with every stage delivered is flow_complete); the Journal-Fit Review of the same task is still a boundary", async t => {
  const root = await constructedFlow(t);
  const tasksRoot = path.dirname(root);
  const before = (await fs.readdir(tasksRoot)).sort();
  const origin = await snapshotTree(root);
  const planned = await planLinkedRun(root, { boundaryStageId: "final_report" }, { now: new Date().toISOString() });
  assert.ok("problems" in planned, "the plan refuses it");
  assert.deepEqual(planned.problems.map(problem => [problem.location, problem.value]), [["linked run: boundaryStageId", "\"final_report\""]]);
  assert.equal(planned.problems[0].acceptable, "a saved stage boundary before Final Report: a linked run goes on with the stage after its boundary, and no stage follows Final Report "
    + `(one of ${STAGES.slice(0, -1).join(", ")})`);
  const created = await createLinkedRun(root, { boundaryStageId: "final_report" }, { tasksRoot });
  assert.deepEqual(created, { problems: planned.problems }, "the creation returns the same refusal, never throws");
  assert.deepEqual((await fs.readdir(tasksRoot)).sort(), before, "no task and no staging directory");
  assert.deepEqual(snapshotChanges(origin, await snapshotTree(root)), [], "the origin is unchanged");
  const journalFit = await planLinkedRun(root, { boundaryStageId: "journal_fit_review" }, { now: new Date().toISOString() });
  assert.ok("plan" in journalFit, JSON.stringify("problems" in journalFit ? journalFit.problems : null));
});

test("M13a (the coordinator's ruling on part E's T14): the view's boundaries list the Final Report as not available, with the reason the plan gives when it refuses it, so the page disables its Create linked run from here…; every earlier delivered stage stays available, and a pending redo of the Final Report does not replace the reason (before: the Final Report was listed as available and its preview was refused)", async t => {
  const root = await constructedFlow(t);
  const store = new FileRunStore(root);
  const boundaries = await linkBoundaries(store);
  assert.deepEqual(boundaries.map(item => [item.stageId, item.inherited, item.available]), STAGES.map((stageId, index) => [stageId, false, index < STAGES.length - 1]));
  assert.ok(boundaries.slice(0, -1).every(item => item.reason === "a saved stage boundary of this task"));
  const reason = "a linked run goes on with the stage after its boundary, and no stage follows Final Report; create one after an earlier stage";
  assert.equal(boundaries.at(-1)?.reason, reason);
  const planned = await planLinkedRun(root, { boundaryStageId: "final_report" }, { now: new Date().toISOString() });
  assert.ok("problems" in planned, "the plan still refuses it");
  assert.ok(planned.problems[0].acceptable.includes(": a linked run goes on with the stage after its boundary, and no stage follows Final Report ("), "the plan's refusal says it in the same words");
  // A pending redo of the Final Report: its boundary keeps this reason (it does not pass with the redo); the earlier ones stay available.
  await fs.writeFile(path.join(root, REDO_INTENT_PATH), `${JSON.stringify({ schemaVersion: 1, status: "pending", redoId: "redo-constructed", stageId: "final_report" })}\n`);
  const redoing = await linkBoundaries(store);
  assert.deepEqual(redoing.map(item => [item.available, item.reason]), boundaries.map(item => [item.available, item.reason]));
});
