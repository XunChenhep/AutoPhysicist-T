// SYNTHETIC / NOT RESEARCH. Real engine requests transport constructed checkpoint
// material and raw scripted answers; these assertions do not judge novelty, prove
// scientific reading or add scientific fields, validators or forward conditions.
import "../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { LIGHTWEIGHT_FLOW } from "../../src/generated/lightweightFlow.generated.js";
import { readUsage } from "../../src/lightweight/budget.js";
import { callPaths, type InputInventory } from "../../src/lightweight/calls.js";
import { writeRegistry, type DeliveryRecord } from "../../src/lightweight/commit.js";
import type { RunEvent } from "../../src/lightweight/events.js";
import { buildStamp, currentBuildIdentity } from "../../src/lightweight/identity.js";
import { sha256 } from "../../src/lightweight/materials.js";
import { LIGHTWEIGHT_STAGES, stageDirectory, stageIndex, type StageId } from "../../src/lightweight/stages.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import type { ProviderRequest } from "../../src/lightweight/types.js";
import { ScriptedProvider } from "./helpers/scriptedProvider.js";
import { ScriptedTools } from "./helpers/scriptedTools.js";
import { assertInvariants, assertRequestRecords, callIdsOnDisk, exists, newTask, readDelivery,
  readJson, readJsonLines, readState, readText, restart } from "./helpers/taskFixture.js";

const LABEL = "SYNTHETIC M138 CONTRIBUTION / EVIDENCE HANDOFF - NOT RESEARCH";
const text = (body: string) => `${LABEL}\n${body}\n`;
const ORIGINAL = text("ORIGINAL TOY CRITERION: analytical identity on the original finite domain; a separate numerical claim needs the original error tolerance, and an optional statistical claim needs its own validation. No work was performed by this fixture.");
const COMPARISON = text("CLOSEST RESULT LOCATION: supplied synthetic comparator section B, not independently read. Its elementary identity may be reused. The candidate addition is an explanatory application, not a new identity. The smallest deciding comparison is applicability of section B on the original domain; that comparison remains unperformed, rather than disproved. Its analytical part belongs in Derivation Execution; no compulsory numerical campaign is planned.");
const REVISION = text("POST-OBSERVATION REVISION: a proposed looser toy tolerance cannot make the original numerical test pass. No successful original test is supplied. The separate statistical check is unrun, not inapplicable. Retain the analytical application as a research report; the new-method claim is withdrawn.");

const guidance: Partial<Record<StageId, RegExp[]>> = {
  novelty_context_check: [/a compact comparison handoff/i, /a reading task is not the comparison itself/i],
  research_target_contract: [/an existing later stage/i, /not an extra stage or a forward condition/i],
  derivation_plan: [/unresolved comparison.*increment statement/i, /reusing an applicable result/i],
  calculation_need_check: [/whether the closest-result comparison was actually completed/i, /needed but not done/i],
  evidence_synthesis: [/each retained claim actually requires/i, /completion of the research plan/i],
};

async function checkpoint(t: TestContext, first: StageId, overrides: Partial<Record<StageId, string>> = {}) {
  const researchNote = text("Constructed initial note with no newly established increment; the previous note may legitimately remain unchanged.");
  const { root } = await newTask(t, { researchNote, modelId: "synthetic-m138-author" });
  const store = new FileRunStore(root), state = await readState(root);
  const prefix = LIGHTWEIGHT_STAGES.slice(0, stageIndex(first));
  const originalBodies = new Map<string, string>();
  for (const [index, stage] of prefix.entries()) {
    const bodyPath = `${stageDirectory(stage.id)}/body.md`;
    const body = overrides[stage.id] ?? text(`Constructed upstream ${stage.id}; no source read, model request or scientific execution.`);
    await store.writeText(bodyPath, body); originalBodies.set(bodyPath, body);
    const delivery: DeliveryRecord = {
      schemaVersion: 1, stageId: stage.id, stageNumber: index + 1, callIds: [], stageCallIds: [], rawAnswerPaths: [], bodyPath,
      researchNote: { givenSeparately: false, path: "run/current-research.md" }, issuesAndRevisions: { givenSeparately: false, path: null },
      files: [], fileSha256: { [bodyPath]: sha256(body) }, fileBlocks: [], manuscriptFiles: [], incomplete: false,
      author: null, model: { id: "constructed-upstream-not-a-model-call" }, localNotes: [], pdf: { status: "pending" },
      deliveredAt: state.updatedAt, ...buildStamp(currentBuildIdentity()),
    };
    await store.writeJson(`${stageDirectory(stage.id)}/delivery.json`, delivery);
  }
  const delivered = prefix.map(stage => stage.id);
  await writeRegistry(store, delivered, first);
  await store.writeState({ ...state, position: { stageId: first, delivered }, machine: { kind: "waiting_user", reason: "between_stages" } });
  assert.equal((await readUsage(store)).calls.sent, 0);
  assert.deepEqual(await callIdsOnDisk(root), [], "constructed prefixes are not disguised upstream model calls");
  return { root, originalBodies, researchNote };
}

function assertGuidance(request: ProviderRequest) {
  const task = LIGHTWEIGHT_FLOW.stageTexts[request.stageId].trimEnd();
  assert.ok(request.requestText.includes(task), "actual provider receives the complete current production task");
  for (const expected of guidance[request.stageId] ?? []) assert.match(task, expected);
}

async function assertProvided(root: string, request: ProviderRequest, stage: StageId, body: string) {
  const relative = `${stageDirectory(stage)}/body.md`;
  const entries = (await readJson<InputInventory>(root, callPaths(request.callId).inputs)).entries.filter(entry => entry.path === relative);
  assert.equal(entries.length, 1, "each original comparison/criterion/review material keeps its own identity");
  assert.deepEqual([entries[0].delivery, entries[0].bytes, entries[0].sha256], ["provided", Buffer.byteLength(body), sha256(body)]);
  assert.ok(request.requestText.includes(body), `${stage}: full original body bytes actually reach the provider`);
}

async function assertFinished(root: string, provider: ScriptedProvider, tools: ScriptedTools, first: StageId, last: StageId,
  originals: ReadonlyMap<string, string>) {
  const expected = LIGHTWEIGHT_STAGES.slice(stageIndex(first), stageIndex(last) + 1);
  assert.deepEqual(provider.requests.map(request => request.stageId), expected.map(stage => stage.id));
  assert.equal((await readUsage(new FileRunStore(root))).calls.sent, expected.length);
  assert.deepEqual(await callIdsOnDisk(root), [...provider.callIds].sort());
  assert.equal(tools.count, 0, "no local scientific action, extra comparison call or implicit Python run");
  assert.equal(await exists(root, "run/executions"), false, "no execution receipt is fabricated for the scripted narrative");
  const state = await readState(root);
  assert.deepEqual(state.machine, { kind: "waiting_user", reason: "stop_boundary" });
  assert.equal(state.position.stageId, LIGHTWEIGHT_STAGES[stageIndex(last) + 1].id);
  assert.deepEqual(state.position.delivered, LIGHTWEIGHT_STAGES.slice(0, stageIndex(last) + 1).map(stage => stage.id));
  assert.deepEqual((await readJsonLines<RunEvent>(root, "run/events.jsonl"))
    .filter(event => ["rejection", "technical_pause", "local_defect"].includes(event.kind)), []);
  for (const [relative, body] of originals) assert.equal(await readText(root, relative), body, "constructed originals are not rewritten");
  await assertInvariants(root); await assertRequestRecords(root, provider.requests);
}

test("M138 checkpoint04-08: unread original and applicable known method both remain ordinary free-form forward deliveries (SYNTHETIC)", async t => {
  for (const scenario of [
    { name: "closest argument remains unread", comparison: text("Only the synthetic comparator identifier and directory were supplied. The relevant argument is unread, so the addition and its deciding comparison remain open; absence of a comparison does not establish novelty or duplication."), note: null },
    { name: "known method is reused without relabelling it new", comparison: COMPARISON, note: text("The retained contribution is a provisional explanatory application. Comparator section B and the original-domain comparison remain the next analytical task; no new method, executed proof or statistical success is asserted.") },
  ]) await t.test(scenario.name, async subtest => {
    const { root, originalBodies, researchNote } = await checkpoint(subtest, "literature_survey");
    const bodies = new Map<StageId, string>([
      ["literature_survey", text("A constructed comparator is identifiable; no real search, acquisition or source reading took place in this fixture.")],
      ["idea_generation", text("A toy explanatory application is only a candidate. A different setting alone is not an established increment.")],
      ["novelty_context_check", scenario.comparison],
      ["idea_confirmation", text("Retain the provisional toy application with its modest expected position and unresolved comparison, not a claim of a new method.")],
      ["research_target_contract", text("The original-domain applicability comparison is assigned to the existing analytical work; retain only the supported narrow report if the proposed addition is already known or cannot be checked.")],
    ]);
    const provider = new ScriptedProvider(request => ({ text: `${bodies.get(request.stageId) ?? assert.fail("unexpected stage")}${request.stageId === "research_target_contract" && scenario.note ? `=== AP:RESEARCH-NOTE ===\n${scenario.note}` : ""}`, finishReason: "stop" }));
    const tools = new ScriptedTools(), engine = await restart(root, { provider, tools, offeredTools: ["read_file", "python"] });
    assert.equal((await engine.setStopBoundary("research_target_contract")).rejection, undefined);
    for (const stage of LIGHTWEIGHT_STAGES.slice(stageIndex("literature_survey"), stageIndex("data_need_check"))) {
      assert.equal((await engine.advance()).rejection, undefined); assertGuidance(provider.requests.at(-1)!);
      const delivery = await readDelivery(root, stage.id);
      assert.equal(delivery.incomplete, false); assert.equal(delivery.callIds.length, 1);
      assert.deepEqual(delivery.files, []); assert.deepEqual(delivery.toolRoundCallIds, []);
      assert.equal(await readText(root, `${stageDirectory(stage.id)}/body.md`), bodies.get(stage.id));
      assert.equal(await readText(root, callPaths(delivery.callIds[0]).answer), provider.requests.at(-1)!.stageId === "research_target_contract" && scenario.note
        ? `${bodies.get(stage.id)}=== AP:RESEARCH-NOTE ===\n${scenario.note}` : bodies.get(stage.id));
      if (stage.id === "research_target_contract") await assertProvided(root, provider.requests.at(-1)!, "novelty_context_check", scenario.comparison);
    }
    assert.equal(await readText(root, "run/current-research.md"), scenario.note ?? researchNote,
      "an omitted optional research note remains unchanged instead of being locally synthesised");
    await assertFinished(root, provider, tools, "literature_survey", "research_target_contract", originalBodies);
  });
});

test("M138 analytical and evidence checkpoints preserve source-located comparison, original criteria and adverse revisions without compulsory computation (SYNTHETIC)", async t => {
  for (const stage of ["derivation_plan", "calculation_need_check", "evidence_synthesis"] as const) await t.test(stage, async subtest => {
    const review = text("A supplied toy analytical argument is conditionally useful, not an original theorem. The main numerical method is unrun and its required statistics are unfinished; no unseen document, program output or adverse scientific observation is invented.");
    const first = stage === "evidence_synthesis" ? "computation_review" : stage;
    const { root, originalBodies, researchNote } = await checkpoint(subtest, first, {
      novelty_context_check: COMPARISON, research_target_contract: ORIGINAL,
      derivation_review: review,
    });
    const body = text("This free-form research report keeps the known analytical application and missing closest-result comparison distinct. The original numerical criterion is not met by the post-observation proposal; the required statistical work remains unrun. No unrelated experiment or compulsory tool use is requested, and no new-method claim or submission readiness is asserted.");
    const provider = new ScriptedProvider(request => ({ text: request.stageId === "computation_review"
      ? `${review}=== AP:ISSUES-AND-REVISIONS ===\n${REVISION}` : body, finishReason: "stop" }));
    const tools = new ScriptedTools(), engine = await restart(root, { provider, tools, offeredTools: ["read_file", "python"] });
    assert.equal((await engine.setStopBoundary(stage)).rejection, undefined);
    for (const step of LIGHTWEIGHT_STAGES.slice(stageIndex(first), stageIndex(stage) + 1))
      assert.equal((await engine.advance()).rejection, undefined, step.id);
    const request = provider.requests.at(-1)!; assertGuidance(request);
    await assertProvided(root, request, "novelty_context_check", COMPARISON);
    await assertProvided(root, request, "research_target_contract", ORIGINAL);
    if (stage === "calculation_need_check") await assertProvided(root, request, "derivation_review", review);
    if (stage === "evidence_synthesis") {
      await assertProvided(root, request, "computation_review", review);
      const adverseDelivery = await readDelivery(root, "computation_review");
      assert.equal(adverseDelivery.issuesAndRevisions.givenSeparately, true);
      assert.ok(adverseDelivery.issuesAndRevisions.path);
      assert.ok((await readText(root, adverseDelivery.issuesAndRevisions.path)).includes(REVISION));
      assert.ok(request.requestText.includes(REVISION), "the actual preceding review revision reaches synthesis through normal saved history");
      assert.equal(await readText(root, callPaths(adverseDelivery.callIds[0]).answer), `${review}=== AP:ISSUES-AND-REVISIONS ===\n${REVISION}`);
    }
    const delivery = await readDelivery(root, stage);
    assert.equal(delivery.incomplete, false); assert.equal(delivery.callIds.length, 1);
    assert.deepEqual(delivery.files, []); assert.deepEqual(delivery.toolRoundCallIds, []);
    assert.equal(delivery.researchNote.givenSeparately, false); assert.equal(delivery.issuesAndRevisions.givenSeparately, false);
    assert.equal(await readText(root, callPaths(delivery.callIds[0]).answer), body);
    assert.equal(await readText(root, `${stageDirectory(stage)}/body.md`), body);
    assert.equal(await readText(root, "run/current-research.md"), researchNote);
    await assertFinished(root, provider, tools, first, stage, originalBodies);
  });
});
