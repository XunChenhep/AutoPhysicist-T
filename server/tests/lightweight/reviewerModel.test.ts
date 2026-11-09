// The reviewer model (implementation plan M11a item 4; charter 7.1, 8.1): the run configuration may choose a model for the
// review stages (Derivation Review, Computation Review, Manuscript Review, Journal-Fit Review); without one the author model
// reviews. A chosen model that cannot be used pauses the run (provider_unavailable) and is never replaced by the author model;
// a run configuration that cannot be read is a storage failure, never "none chosen". The review mode of each review delivery
// is filled locally from the call records (the model that answered, whether it wrote the reviewed material, the versions
// received) and agrees with the calls actually made and the inputs actually sent.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { callPaths, type InputInventory } from "../../src/lightweight/calls.js";
import type { DeliveryRecord } from "../../src/lightweight/commit.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import { readReviewerModel, REVIEW_STAGES, RUN_CONFIG_PATH, writeReviewerModel } from "../../src/lightweight/reviewer.js";
import { LightweightTasks } from "../../src/lightweight/service/tasks.js";
import type { ReviewMode } from "../../src/lightweight/reviewMode.js";
import { LIGHTWEIGHT_STAGES, stageDirectory } from "../../src/lightweight/stages.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import { ProviderFailure, type CallMeta, type LightweightProvider } from "../../src/lightweight/types.js";
import { ScriptedProvider } from "./helpers/scriptedProvider.js";
import { callIdsOnDisk, copyTask, newTask, readDelivery, readJson, readMeta, restart } from "./helpers/taskFixture.js";

const AUTHOR = "author-model";
const REVIEWER = "reviewer-model";

function providersByModel(models: string[]) {
  const providers = new Map(models.map(id => [id, new ScriptedProvider()]));
  const unavailable: LightweightProvider = { send: async () => { throw new ProviderFailure("model_unavailable", "The model unavailable-model is not in the model registry; the request was not sent.", undefined, { localRefusal: true }); } };
  return { providers, providerFor: (modelId: string | null) => (modelId === "unavailable-model" ? unavailable : modelId ? providers.get(modelId) : undefined) };
}

test("a reviewer model chosen in the run configuration answers the four review stages and the author model every other stage; each review delivery records its review mode from the call records: the model that answered, that it did not write the reviewed material, and the versions received as the request carried them", async t => {
  const { root } = await newTask(t, { modelId: AUTHOR });
  await writeReviewerModel(new FileRunStore(root), REVIEWER, "2026-09-29T10:00:00.000Z");
  const { providers, providerFor } = providersByModel([AUTHOR, REVIEWER]);
  const engine = await LightweightEngine.open(root, { providerFor });
  await engine.setAuto(true);
  assert.deepEqual((await engine.runAuto(80)).view.machine, { kind: "flow_complete" });
  for (const callId of await callIdsOnDisk(root)) {
    const meta = await readMeta(root, callId);
    const review = REVIEW_STAGES.includes(meta.stageId);
    assert.deepEqual([meta.model.id, meta.modelRole], review ? [REVIEWER, "reviewer"] : [AUTHOR, "author"], `${meta.stageId} ${callId}`);
  }
  assert.deepEqual(providers.get(REVIEWER)!.requests.map(request => request.stageId), [...REVIEW_STAGES]);
  assert.equal(providers.get(AUTHOR)!.count, LIGHTWEIGHT_STAGES.length - REVIEW_STAGES.length);
  for (const stageId of REVIEW_STAGES) {
    const delivery = await readDelivery(root, stageId);
    const mode = delivery.reviewMode as ReviewMode;
    assert.ok(mode && !("unavailable" in mode), stageId);
    assert.equal(mode.reviewerModelChosen, REVIEWER);
    assert.deepEqual(mode.models, [REVIEWER]);
    // Lightweight20 receives only author-written delivery/plan/contracts at level two;
    // the earlier review is path-only. Journal-Fit Review still receives the reviewer-revised manuscript.
    const revisedByReviewer = stageId === "journal_fit_review";
    assert.deepEqual(mode.authorModels, revisedByReviewer ? [AUTHOR, REVIEWER] : [AUTHOR]);
    assert.equal(mode.sameAsAuthor, revisedByReviewer ? "mixed" : "different");
    assert.match(mode.text, revisedByReviewer ? /partly the model that wrote the reviewed material \(author-model, reviewer-model\)/
      : /the reviewer model chosen in the run configuration is reviewer-model; .* a model other than the one that wrote the reviewed material \(author-model\)/);
    assert.match(mode.text, /not an external or independent peer review/);
    // The versions received are those the request carried (its input inventory), and those are the bytes on disk.
    const [call] = mode.calls;
    const inventory = await readJson<InputInventory>(root, callPaths(call.callId).inputs);
    assert.ok(call.received.length > 0, `${stageId} received reviewed material`);
    if (stageId === "computation_review") assert.ok(!call.received.some(version => version.deliveredIn === "derivation_review"),
      "a level-three path must not be counted as reviewed material or lend its writer to lightweight20");
    for (const version of call.received) {
      const entry = inventory.entries.find(item => item.path === version.path)!;
      assert.equal(version.sha256, entry.sha256, version.path);
      if (version.delivery === "provided") assert.equal(version.sha256, createHash("sha256").update(await fs.readFile(path.join(root, version.path))).digest("hex"));
      assert.deepEqual(version.writtenBy, [version.deliveredIn && REVIEW_STAGES.includes(version.deliveredIn) ? REVIEWER : AUTHOR], version.path);
    }
  }
  const dr = (await readDelivery(root, "derivation_review")).reviewMode as ReviewMode;
  assert.ok(dr.calls[0].received.some(item => item.path === `${stageDirectory("derivation_execution")}/body.md` && item.deliveredIn === "derivation_execution"),
    "Derivation Review received the Derivation Execution body");
  const nonReview = await readDelivery(root, "derivation_execution");
  assert.equal(nonReview.reviewMode, undefined, "only review stages record a review mode");
});

test("M13a part A (decision D8): a review that receives a file with other bytes than its delivery wrote (the user's edit) records it as changed after delivery with the edit's version: the author model reviewing is then partly the writer (mixed), a reviewer model still a model other than the writer (different)", async t => {
  const template = await newTask(t, { modelId: AUTHOR });
  const engine = await LightweightEngine.open(template.root, { providerFor: providersByModel([AUTHOR]).providerFor });
  await engine.setStopBoundary("derivation_execution");
  await engine.setAuto(true);
  await engine.runAuto(40);
  await engine.setAuto(false);
  const body = `${stageDirectory("derivation_execution")}/body.md`;
  for (const reviewer of [null, REVIEWER]) {
    const root = await copyTask(t, template);
    if (reviewer) await writeReviewerModel(new FileRunStore(root), reviewer, "2026-10-03T10:00:00.000Z");
    const copy = await restart(root, { providerFor: providersByModel([AUTHOR, REVIEWER]).providerFor });
    const saved = await copy.editFile({ path: body, content: "SYNTHETIC LIGHTWEIGHT ENGINE FIXTURE - NOT RESEARCH\n\nThe user's version of the body.\n" });
    assert.equal(saved.edit?.kind, "saved");
    await copy.setStopBoundary("derivation_review");
    assert.ok((await copy.advance()).view.position?.delivered.includes("derivation_review"));
    const mode = (await readDelivery(root, "derivation_review")).reviewMode as ReviewMode;
    const version = mode.calls[0].received.find(item => item.path === body)!;
    assert.notEqual(version.sha256, (await readDelivery(root, "derivation_execution")).fileSha256?.[body], "the bytes received are not those delivered");
    assert.equal(version.changedAfterDelivery, "changed after delivery (user edit v2)", `${reviewer}: the version received is the user's edit`);
    assert.deepEqual(version.writtenBy, [AUTHOR, "changed after delivery (user edit v2)"]);
    assert.deepEqual([mode.sameAsAuthor, mode.authorModels], [reviewer ? "different" : "mixed", [AUTHOR]], "a change after delivery is not a model");
    assert.ok(mode.text.includes(`Inventory identities with other hashes than their delivery wrote: ${body} (changed after delivery (user edit v2)).`), mode.text);
    assert.match(mode.text, reviewer ? /a model other than the one that wrote the reviewed material \(author-model\)/ : /partly the model that wrote the reviewed material \(author-model\)/);
  }
});

test("without a reviewer model the author model reviews, and the review mode says the reviewer is the model that wrote the material", async t => {
  const { root } = await newTask(t, { modelId: AUTHOR });
  const { providers, providerFor } = providersByModel([AUTHOR]);
  const engine = await LightweightEngine.open(root, { providerFor });
  await engine.setStopBoundary("derivation_review");
  await engine.setAuto(true);
  await engine.runAuto(40);
  const mode = (await readDelivery(root, "derivation_review")).reviewMode as ReviewMode;
  assert.deepEqual([mode.reviewerModelChosen, mode.models, mode.sameAsAuthor], [null, [AUTHOR], "same"]);
  assert.match(mode.text, /no reviewer model is chosen in the run configuration, so the author model reviews; .* the same model that wrote the reviewed material/);
  assert.equal(providers.get(AUTHOR)!.requests.at(-1)!.stageId, "derivation_review");
});

test("a chosen reviewer model that cannot be used pauses the run in the review stage (provider_unavailable) and the call is never sent to the author model; a model given with the exit replaces the reviewer model only; an unreadable run configuration is a storage failure, never the author model", async t => {
  const { root } = await newTask(t, { modelId: AUTHOR });
  const store = new FileRunStore(root);
  await writeReviewerModel(store, "unavailable-model", "2026-09-29T10:00:00.000Z");
  const { providers, providerFor } = providersByModel([AUTHOR, "second-reviewer"]);
  const engine = await LightweightEngine.open(root, { providerFor });
  await engine.setAuto(true);
  const paused = await engine.runAuto(40);
  assert.equal(paused.view.machine.kind, "technical_pause");
  const pause = paused.view.machine as Extract<typeof paused.view.machine, { kind: "technical_pause" }>;
  assert.equal(pause.cause, "provider_unavailable");
  assert.match(pause.detail, /^The reviewer model unavailable-model chosen for the review stages in the run configuration cannot be used now; the call was not sent to the author model instead\./);
  assert.equal(paused.view.position?.stageId, "derivation_review");
  assert.ok(!providers.get(AUTHOR)!.requests.some(request => request.stageId === "derivation_review"), "the author model got no review call");
  const refused = await readMeta(root, paused.view.openCall!.callId);
  assert.deepEqual([refused.model.id, refused.modelRole, refused.status], ["unavailable-model", "reviewer", "no_response_confirmed"]);
  const exit = await engine.executeExit("retry_after_config_change", { modelId: "second-reviewer" });
  assert.equal(exit.rejection, undefined);
  assert.equal((await readJson<{ reviewerModelId: string }>(root, RUN_CONFIG_PATH)).reviewerModelId, "second-reviewer");
  assert.equal(exit.view.control.modelId, AUTHOR, "the author model is unchanged");
  assert.ok(exit.view.position?.delivered.includes("derivation_review"), JSON.stringify(exit.view.machine));
  assert.equal(providers.get("second-reviewer")!.requests[0].stageId, "derivation_review");
  // An unreadable run configuration: the next review call pauses as storage_io; nothing is sent to any model.
  await engine.setAuto(false);
  const before = providers.get(AUTHOR)!.count + providers.get("second-reviewer")!.count;
  await fs.writeFile(path.join(root, RUN_CONFIG_PATH), "{ not json");
  await engine.setStopBoundary(null);
  let view = (await engine.advance()).view;
  for (let step = 0; step < 6 && view.machine.kind !== "technical_pause"; step++) view = (await engine.advance()).view;
  assert.equal(view.machine.kind, "technical_pause");
  assert.equal((view.machine as { cause: string }).cause, "storage_io");
  assert.equal(view.position?.stageId, "computation_review");
  const reviewCalls = (await Promise.all((await callIdsOnDisk(root)).map(callId => readMeta(root, callId)))).filter((meta: CallMeta) => meta.stageId === "computation_review");
  assert.equal(reviewCalls.length, 0, "no call of the review stage was prepared");
  assert.ok(providers.get(AUTHOR)!.count + providers.get("second-reviewer")!.count > before, "the stages before it ran with the author model");
  const registry = await readJson<DeliveryRecord>(root, `${stageDirectory("derivation_review")}/delivery.json`);
  assert.equal((registry.reviewMode as ReviewMode).models[0], "second-reviewer", "the review mode names the model that actually answered");
});

// M11a review, chunk 5: the task view read service/run-config.json with `.catch(() => null) ?? { reviewerModelId: null }` and no
// check of its content, so a file the engine refuses (a review call then pauses as storage_io) was shown as "none chosen" (the page
// then showed "Same as the author model"), and an invalid value was shown as chosen. The view now reads it by the engine's own rule
// (readReviewerModel) and says why it cannot be used (reviewerModelUnreadable); for every content the two agree.
test("M11a review (chunk 5): the task view reads the reviewer model by the engine's rule — a run configuration the engine cannot use is shown as unreadable with its reason, never as none chosen or as an invalid choice; a missing file is none chosen", async t => {
  const { tasksRoot, root } = await newTask(t, { modelId: AUTHOR });
  const tasks = new LightweightTasks(tasksRoot);
  const taskId = path.basename(root);
  const cases: { label: string; content: string | null; chosen: string | null; unreadable: boolean }[] = [
    { label: "missing file", content: null, chosen: null, unreadable: false },
    { label: "none chosen", content: JSON.stringify({ schemaVersion: 1, reviewerModelId: null, savedAt: "2026-09-29T10:00:00.000Z" }), chosen: null, unreadable: false },
    { label: "a chosen model", content: JSON.stringify({ schemaVersion: 1, reviewerModelId: REVIEWER, savedAt: "2026-09-29T10:00:00.000Z" }), chosen: REVIEWER, unreadable: false },
    { label: "not JSON", content: "{ not json", chosen: null, unreadable: true },
    { label: "a number", content: JSON.stringify({ schemaVersion: 1, reviewerModelId: 5, savedAt: "" }), chosen: null, unreadable: true },
    { label: "empty text", content: JSON.stringify({ schemaVersion: 1, reviewerModelId: "", savedAt: "" }), chosen: null, unreadable: true },
    { label: "an array", content: "[]", chosen: null, unreadable: true },
    { label: "another schema version", content: JSON.stringify({ schemaVersion: 2, reviewerModelId: REVIEWER, savedAt: "" }), chosen: null, unreadable: true },
  ];
  // Every disagreement is collected first, so a failure lists each content the view shows differently from the engine.
  const disagreements: string[] = [];
  await fs.mkdir(path.join(root, "service"), { recursive: true });
  for (const item of cases) {
    await fs.rm(path.join(root, RUN_CONFIG_PATH), { force: true });
    if (item.content !== null) await fs.writeFile(path.join(root, RUN_CONFIG_PATH), item.content);
    const engineRule = await readReviewerModel(new FileRunStore(root)).then(id => ({ id, refused: false }), () => ({ id: null, refused: true }));
    assert.deepEqual([engineRule.id, engineRule.refused], [item.chosen, item.unreadable], `${item.label}: the engine's rule`);
    const { runConfig } = await tasks.view(taskId);
    const shown = { reviewerModelId: runConfig.reviewerModelId, unreadable: typeof runConfig.reviewerModelUnreadable === "string" && /service\/run-config\.json/.test(runConfig.reviewerModelUnreadable) };
    if (shown.reviewerModelId !== item.chosen || shown.unreadable !== item.unreadable)
      disagreements.push(`${item.label}: the view shows ${shown.unreadable ? "unreadable" : shown.reviewerModelId === null ? "none chosen" : `the choice ${JSON.stringify(shown.reviewerModelId)}`}, the engine ${item.unreadable ? "refuses it (storage_io)" : item.chosen === null ? "reads none chosen" : `reads ${item.chosen}`}`);
    if (!item.unreadable && runConfig.reviewerModelUnreadable) disagreements.push(`${item.label}: a reason is given although it can be read (${runConfig.reviewerModelUnreadable})`);
  }
  assert.deepEqual(disagreements, [], "the view agrees with the engine for every content");
});
