// M5 task routes over HTTP (in-process express on 127.0.0.1:0): creation with the immutable flow identity
// and the author snapshot, list and view, archive, restore and rename (and the legacy interface's PATCH,
// DELETE and batch DELETE mapping), author snapshot versions, derived presentation JSON, and pure reads.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { LIGHTWEIGHT_FLOW } from "../../src/generated/lightweightFlow.generated.js";
import { RUNTIME_DEFAULTS } from "../../src/lightweight/runtimeDefaults.js";
import type { StageId } from "../../src/lightweight/stages.js";
import { artifactKindsByStage } from "../../src/lightweight/service/tasks.js";
import { DEFAULT_AUTHORS, LW, startHarness, TEST_EMAIL } from "./helpers/lightweightHttp.js";
import { constructedFlow } from "./helpers/localConclusion.js";
import { readJson, readJsonLines, snapshotChanges, snapshotTask, snapshotTree } from "./helpers/taskFixture.js";

const taskRoot = (appData: string, taskId: string) => path.join(appData, "lightweight", "tasks", taskId);

test("FP-P01 create writes immutable flow identity and author snapshot; the run waits for the user, Auto off, nothing sent", async t => {
  const h = await startHarness(t);
  const created = await h.call("POST", `${LW}/tasks`, { title: "Route test task", userGoal: { researchQuestion: "Does the synthetic fixture hold?", resources: "one laptop" },
    source: { reference: "Synthetic source reference 0000", files: [{ fileName: "notes.md", mediaType: "text/markdown", contentBase64: Buffer.from("# Notes\n").toString("base64") }] } });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const taskId = created.body.task.taskId as string;
  assert.match(taskId, /^lw-[0-9a-f-]{36}$/);
  const root = taskRoot(h.appData, taskId);
  const identity = await readJson<Record<string, string>>(root, "task.json");
  assert.equal(identity.flowId, "autophysicist-lightweight");
  assert.equal(identity.taskId, taskId);
  assert.equal(identity.createdDefinitionVersion, LIGHTWEIGHT_FLOW.version);
  const authors = await readJson<{ version: number; source: string; authors: unknown[] }>(root, "service/authors/authors-0001.json");
  assert.deepEqual([authors.version, authors.source], [1, "defaults_at_creation"]);
  assert.deepEqual(authors.authors, DEFAULT_AUTHORS);
  assert.equal(created.body.task.title, "Route test task");
  assert.deepEqual(created.body.engine.machine, { kind: "waiting_user", reason: "not_started" });
  assert.equal(created.body.engine.control.auto, false);
  assert.equal(h.fetch.count, 0);
  assert.equal(await fs.stat(path.join(root, "calls")).then(() => true, () => false), false, "no call was prepared");
  const goal = await fs.readFile(path.join(root, "run/user-goal.md"), "utf8");
  assert.match(goal, /Does the synthetic fixture hold\?/);
  const files = await readJsonLines<{ event: string; origin: string; originalName: string; path: string }>(root, "run/files.jsonl");
  assert.deepEqual(files.map(file => [file.event, file.origin, file.originalName]), [["registered", "user_provided", "source-reference.txt"], ["registered", "user_provided", "notes.md"]]);
  for (const file of files) assert.ok(await fs.stat(path.join(root, file.path)).then(() => true, () => false), `${file.path} is saved`);
  // task.json is never rewritten by later operations.
  const before = await fs.readFile(path.join(root, "task.json"));
  await h.call("POST", `${LW}/tasks/${taskId}/rename`, { title: "Renamed" });
  await h.call("PUT", `${LW}/tasks/${taskId}/authors`, { authors: DEFAULT_AUTHORS });
  assert.deepEqual(await fs.readFile(path.join(root, "task.json")), before);
});

test("first launch prepares exactly one idle project and recycling does not recreate it", async t => {
  const h = await startHarness(t, { recycleDirectory: root => fs.rename(root, `${root}.recycled`) });
  await h.service.prepareFirstProject(async () => false);
  const list = await h.call("GET", `${LW}/tasks`);
  assert.equal(list.body.length, 1);
  const { taskId } = list.body[0];
  const { body: view } = await h.call("GET", `${LW}/tasks/${taskId}`);
  assert.equal(view.task.title, "New Project");
  assert.deepEqual(view.engine.machine, { kind: "waiting_user", reason: "not_started" });
  assert.equal(view.engine.control.auto, false);
  assert.equal(view.engine.control.modelId, null);
  assert.equal(view.openCall, null);
  assert.deepEqual(view.files, []);
  assert.deepEqual(view.deliveries, []);
  assert.equal(h.fetch.count, 0);
  assert.deepEqual(await readJson(h.service.paths.root, "first-project.json"), { schemaVersion: 1, taskId });

  await h.service.prepareFirstProject(async () => { throw new Error("The marker should skip discovery."); });
  assert.deepEqual((await h.call("GET", `${LW}/tasks`)).body.map((item: { taskId: string }) => item.taskId), [taskId]);
  assert.equal((await h.call("DELETE", `${LW}/tasks/${taskId}?disposition=recycle`)).status, 200);
  await h.service.prepareFirstProject(async () => false);
  assert.deepEqual((await h.call("GET", `${LW}/tasks`)).body, []);
  assert.equal(h.fetch.count, 0);
});

test("first launch leaves existing, historical and unreadable workspaces alone", async t => {
  await t.test("archived lightweight project", async sub => {
    const h = await startHarness(sub);
    const { body: { task: { taskId } } } = await h.call("POST", `${LW}/tasks`, { title: "Existing project" });
    await h.call("PATCH", `${LW}/tasks/${taskId}`, { archived: true });
    const root = h.service.tasks.root(taskId);
    const before = await snapshotTree(root);
    await h.service.prepareFirstProject(async () => false);
    assert.deepEqual(await h.service.tasks.ids(), [taskId]);
    assert.deepEqual(snapshotChanges(before, await snapshotTree(root)), []);
    assert.deepEqual(await readJson(h.service.paths.root, "first-project.json"), { schemaVersion: 1, taskId: null });
    assert.equal(h.fetch.count, 0);
  });
  await t.test("historical project or failed discovery", async sub => {
    const h = await startHarness(sub);
    await assert.rejects(h.service.prepareFirstProject(async () => { throw new Error("History unavailable."); }), /History unavailable/);
    assert.deepEqual(await h.service.tasks.ids(), []);
    await h.service.prepareFirstProject(async () => true);
    assert.deepEqual(await h.service.tasks.ids(), []);
    assert.deepEqual(await readJson(h.service.paths.root, "first-project.json"), { schemaVersion: 1, taskId: null });
    assert.equal(h.fetch.count, 0);
  });
});

test("creation input that cannot be used is rejected through the registry and creates nothing", async t => {
  const h = await startHarness(t);
  for (const body of [{ title: "" }, { userGoal: { researchQuestion: 5 } }, { source: { files: [{ fileName: "x.txt", contentBase64: "not base64!" }] } }, { modelId: "" }]) {
    const answer = await h.call("POST", `${LW}/tasks`, body);
    assert.equal(answer.status, 409, JSON.stringify(body));
    assert.equal(answer.body.rejection.checkId, "operation-input-invalid");
    assert.ok(answer.body.rejection.location && answer.body.rejection.acceptable);
  }
  assert.deepEqual((await fs.readdir(path.join(h.appData, "lightweight", "tasks"))).filter(name => !name.startsWith(".")), []);
});

test("list and view; unknown and non-lightweight ids are not found", async t => {
  const h = await startHarness(t);
  const a = (await h.call("POST", `${LW}/tasks`, { title: "A" })).body.task.taskId;
  const b = (await h.call("POST", `${LW}/tasks`, { title: "B" })).body.task.taskId;
  const list = await h.call("GET", `${LW}/tasks`);
  assert.equal(list.status, 200);
  assert.deepEqual(new Set(list.body.map((item: { taskId: string }) => item.taskId)), new Set([a, b]));
  for (const item of list.body) {
    assert.equal(item.flowLabel, "lightweight");
    assert.equal(item.stateClass, "waiting_user");
    assert.deepEqual(item.position, { stageId: "reference_intake", stageLabel: "Reference Intake", delivered: 0, total: 25 });
  }
  const view = (await h.call("GET", `${LW}/tasks/${a}`)).body;
  assert.equal(view.task.title, "A");
  // M13a part A (design R6; UI-07's data): before a manuscript stage the current manuscript is "none yet" (manuscriptRegistry.test.ts has the other states).
  assert.deepEqual(view.researchState.currentManuscript, { stageId: null, stageLabel: null, deliveredAt: null, registeredAs: null, files: [], incomplete: false, note: "none yet" });
  // M13a B3: so is its manuscript PDF (manuscriptPdfQueue.test.ts has the others), and no delivery has one.
  assert.equal(view.researchState.currentManuscriptPdf, null);
  // M13a part D (UI-26's data): no local part of the Final Report before it is delivered (localConclusion.test.ts has the others).
  assert.deepEqual(view.localConclusion, { current: null, versions: [], pendingReason: "the Final Report is not delivered", unreadable: null });
  assert.equal((await h.call("GET", `${LW}/tasks/lw-00000000-0000-4000-8000-000000000000`)).status, 404);
  assert.equal((await h.call("GET", `${LW}/tasks/v4-0f2e44eb-3f61-49d9-960b-6a6c105df75d`)).status, 404);
  assert.equal((await h.call("POST", `${LW}/tasks/lw-00000000-0000-4000-8000-000000000000/advance`, {})).status, 404);
});

test("M13a T14: GET of a flow-complete task disables the Final Report boundary with its permanent reason, keeps Journal-Fit Review available and writes nothing", async t => {
  // Records only: reuse the synthetic full-flow fixture without driving another 25-stage run or starting its PDF scan.
  const fixture = await constructedFlow(t);
  const taskId = path.basename(fixture);
  const h = await startHarness(t, { skipStart: true });
  const root = taskRoot(h.appData, taskId);
  await fs.mkdir(path.dirname(root), { recursive: true });
  await fs.cp(fixture, root, { recursive: true });
  const before = await snapshotTree(root);
  const answer = await h.call("GET", `${LW}/tasks/${taskId}`);
  assert.equal(answer.status, 200);
  assert.equal(answer.body.engine.machine.kind, "flow_complete");
  assert.equal(answer.body.boundaries.length, 25);
  assert.deepEqual(answer.body.boundaries.at(-1), { stageId: "final_report", inherited: false, available: false,
    reason: "a linked run goes on with the stage after its boundary, and no stage follows Final Report; create one after an earlier stage" });
  assert.deepEqual(answer.body.boundaries.at(-2), { stageId: "journal_fit_review", inherited: false, available: true,
    reason: "a saved stage boundary of this task" });
  assert.deepEqual(snapshotChanges(before, await snapshotTree(root)), [], "GET changes no task file or directory");
  assert.equal(h.fetch.count, 0, "no model request");
});

test("FP-P08 archive then restore round-trips without data loss; rename, PATCH and DELETE use the same metadata; nothing else changes", async t => {
  const h = await startHarness(t);
  const taskId = (await h.call("POST", `${LW}/tasks`, { title: "Archive me" })).body.task.taskId as string;
  const root = taskRoot(h.appData, taskId);
  const before = await snapshotTask(root);
  assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/archive`)).status, 200);
  assert.deepEqual((await h.call("GET", `${LW}/tasks`)).body, [], "an archived idle task is not listed");
  assert.equal((await h.call("GET", `${LW}/tasks?includeArchived=1`)).body[0].archived, true);
  assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/restore`)).body.task.archived, false);
  assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/rename`, { title: "Renamed task" })).body.task.title, "Renamed task");
  assert.equal((await h.call("PATCH", `${LW}/tasks/${taskId}`, { title: "Patched title" })).body.task.title, "Patched title");
  const deleted = await h.call("DELETE", `${LW}/tasks/${taskId}`);
  assert.equal(deleted.status, 200);
  assert.equal(deleted.body.task.archived, true, "DELETE archives, as the legacy interface's delete does");
  assert.ok(await fs.stat(root).then(() => true, () => false), "the task directory stays");
  assert.deepEqual(snapshotChanges(before, await snapshotTask(root)), ["service/metadata.json"], "only the display metadata changed");
  const metadata = await readJson<{ revision: number; title: string; archived: boolean }>(root, "service/metadata.json");
  assert.deepEqual([metadata.revision, metadata.title, metadata.archived], [5, "Patched title", true]);
  const invalid = await h.call("PATCH", `${LW}/tasks/${taskId}`, { title: " " });
  assert.equal(invalid.status, 409);
  assert.equal(invalid.body.rejection.checkId, "operation-input-invalid");
  const events = await readJsonLines<{ kind: string; class: string; checkId: string }>(root, "run/events.jsonl");
  assert.deepEqual(events.map(event => [event.kind, event.class, event.checkId]), [["rejection", "user_action", "operation-input-invalid"]]);
});

test("FP-P07 batch DELETE archives each lightweight task and sends legacy ids to the legacy overlay only", async t => {
  const legacy: string[][] = [];
  const legacyId = "v4-0f2e44eb-3f61-49d9-960b-6a6c105df75d", missingId = "v4-00000000-0000-4000-8000-00000000dead";
  // The legacy archive reports what it archived and what not (routes.legacyGuard.test.ts runs the real one).
  const h = await startHarness(t, { legacy: { archive: async ids => { legacy.push(ids); return { archived: ids.filter(id => id === legacyId), notArchived: ids.filter(id => id !== legacyId).map(id => ({ id, reason: "no legacy session with this id" })) }; } } });
  const a = (await h.call("POST", `${LW}/tasks`, { title: "A" })).body.task.taskId;
  const b = (await h.call("POST", `${LW}/tasks`, { title: "B" })).body.task.taskId;
  const unknownTask = "lw-00000000-0000-4000-8000-000000000000";
  const answer = await h.call("DELETE", `${LW}/tasks`, { taskIds: [a, legacyId, b, missingId, unknownTask] });
  assert.equal(answer.status, 200);
  assert.deepEqual(answer.body.archived, { lightweight: [a, b], legacy: [legacyId] });
  assert.deepEqual(answer.body.notArchived.sort(), [missingId, unknownTask].sort(), "an id that was not archived is not reported as archived");
  assert.deepEqual(answer.body.notArchivedReasons.map((item: { id: string }) => item.id).sort(), [missingId, unknownTask].sort());
  assert.deepEqual(legacy, [[legacyId, missingId]], "no lw- id reaches the legacy archive");
  assert.deepEqual((await h.call("GET", `${LW}/tasks`)).body, []);
  for (const id of [a, b]) assert.ok(await fs.stat(taskRoot(h.appData, id)).then(() => true, () => false));
  assert.equal((await h.call("DELETE", `${LW}/tasks`, { taskIds: [] })).status, 409);
});

test("FP-AU01 author snapshot versions increment; earlier versions are kept; invalid authors are rejected", async t => {
  const h = await startHarness(t);
  const taskId = (await h.call("POST", `${LW}/tasks`, {})).body.task.taskId as string;
  const root = taskRoot(h.appData, taskId);
  const first = await fs.readFile(path.join(root, "service/authors/authors-0001.json"));
  const edited = [{ ...DEFAULT_AUTHORS[0], name: "Edited Author" }, { id: "author-2", name: "Second", affiliation: "", address: "", email: "", orcid: "", fund: "" }];
  const second = await h.call("PUT", `${LW}/tasks/${taskId}/authors`, { authors: edited });
  assert.equal(second.status, 200);
  assert.equal(second.body.snapshot.version, 2);
  const third = await h.call("PUT", `${LW}/tasks/${taskId}/authors`, { authors: [] });
  assert.equal(third.body.snapshot.version, 3);
  const listed = await h.call("GET", `${LW}/tasks/${taskId}/authors`);
  assert.deepEqual(listed.body.versions, [1, 2, 3]);
  assert.deepEqual(listed.body.snapshot.authors, []);
  assert.deepEqual(await fs.readFile(path.join(root, "service/authors/authors-0001.json")), first, "version 1 is never rewritten");
  assert.deepEqual((await readJson<{ authors: unknown }>(root, "service/authors/authors-0002.json")).authors, edited);
  const invalid = await h.call("PUT", `${LW}/tasks/${taskId}/authors`, { authors: [{ id: "x", name: 3 }] });
  assert.equal(invalid.status, 409);
  assert.equal(invalid.body.rejection.checkId, "operation-input-invalid");
  assert.deepEqual((await h.call("GET", `${LW}/tasks/${taskId}/authors`)).body.versions, [1, 2, 3]);
});

test("FP-A01 derived presentation JSON is generated from the stage body and local records, with no legacy session fields", async t => {
  const h = await startHarness(t);
  h.fetch.script = () => ({ content: "# Reference Intake\n\nBody of the delivery.\n=== AP:ISSUES-AND-REVISIONS ===\nNothing yet.\n=== AP:FILE table.csv ===\na,b\n1,2\n=== AP:END-FILE ===\n" });
  const taskId = (await h.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string;
  assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/advance`, {})).status, 202);
  await h.service.idle(taskId);
  const derived = await h.call("GET", `${LW}/tasks/${taskId}/stages/reference_intake`);
  assert.equal(derived.status, 200);
  assert.equal(derived.body.schemaVersion, "autophysicist-lightweight-stage-presentation-v1");
  assert.deepEqual(derived.body.primaryArtifact, { identity: "reference_intake", label: "Reference Intake", kind: "stage_body", format: "markdown", path: "stages/01-reference_intake/body.md",
    legacyArtifactKinds: ["reference_intake"] });
  // The existing primary artifact kinds come from shared/release-capabilities.json; three stages differ from their ids.
  const kinds = await artifactKindsByStage();
  assert.deepEqual([kinds?.get("idea_generation"), kinds?.get("idea_confirmation"), kinds?.get("research_target_contract")], [["idea_board"], ["idea_selection"], ["research_contract_bundle"]]);
  // FP-A02: MD and TXT are the stage body (plain text), TeX and PDF the current reading version, and this JSON.
  const pdf = (await h.call("GET", `${LW}/tasks/${taskId}/pdf/reference_intake`)).body.status;
  assert.deepEqual(derived.body.formats.markdown, { path: "stages/01-reference_intake/body.md" });
  assert.equal(derived.body.formats.text.path, "stages/01-reference_intake/body.md");
  assert.deepEqual(derived.body.formats.pdf, { path: pdf.current.pdfPath, attemptId: pdf.current.attemptId });
  assert.equal(derived.body.formats.tex.path, pdf.attempts[0].texPath);
  assert.equal(derived.body.formats.json.route, `/api/v4/lightweight/tasks/${taskId}/stages/reference_intake`);
  const txt = await h.call("GET", `${LW}/tasks/${taskId}/files/content?path=${encodeURIComponent(derived.body.formats.text.path)}`);
  assert.equal(txt.status, 200);
  assert.match(String(txt.headers.get("content-type")), /^text\/plain/);
  assert.equal(txt.headers.get("content-length"), String(txt.raw.length), "the file is streamed with its length");
  const body = await fs.readFile(path.join(taskRoot(h.appData, taskId), "stages/01-reference_intake/body.md"), "utf8");
  assert.equal(derived.body.body.text, body);
  assert.equal(derived.body.issuesAndRevisions.text, "Nothing yet.\n");
  assert.deepEqual(derived.body.files.map((file: { name: string }) => file.name), ["table.csv"]);
  const text = JSON.stringify(derived.body);
  for (const forbidden of ["acceptedArtifactIds", "stageProtocolId", "\"attempts\":[{\"status\":\"accepted\"", "inputFingerprint", "\"session\"", "\"artifacts\""])
    assert.ok(!text.includes(forbidden), `derived JSON carries no ${forbidden}`);
  assert.equal((await h.call("GET", `${LW}/tasks/${taskId}/stages/source_resolution_digest`)).status, 404, "an undelivered stage has no derived JSON");
  assert.ok(!text.includes(TEST_EMAIL));
});

test("FP-A01/FP-A02 the derived JSON of every delivered stage names the existing primary artifact kinds (three differ from the stage id) and its MD, TXT, TeX, PDF and JSON; the TXT opens as plain text", async t => {
  const h = await startHarness(t);
  const taskId = (await h.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string;
  await h.call("PUT", `${LW}/tasks/${taskId}/boundary`, { stopAfterStageId: "research_target_contract" });
  await h.call("POST", `${LW}/tasks/${taskId}/auto`, { enabled: true });
  await h.service.idle();
  const delivered = (await h.call("GET", `${LW}/tasks/${taskId}`)).body.engine.position.delivered as string[];
  assert.equal(delivered.length, 8);
  const kinds: Record<string, string[]> = {};
  for (const stageId of delivered) {
    const derived = (await h.call("GET", `${LW}/tasks/${taskId}/stages/${stageId}`)).body;
    assert.equal(derived.primaryArtifact.identity, stageId, "the card is the navigator stage");
    kinds[stageId] = derived.primaryArtifact.legacyArtifactKinds;
    assert.equal(derived.formats.markdown.path, derived.body.path);
    assert.equal(derived.formats.text.path, derived.body.path, "the TXT is the plain-text stage body");
    assert.equal(derived.formats.pdf.path, derived.pdf.current.pdfPath);
    assert.equal(derived.formats.tex.path, derived.pdf.attempts.find((attempt: { attemptId: string }) => attempt.attemptId === derived.pdf.current.attemptId).texPath);
    const txt = await h.call("GET", `${LW}/tasks/${taskId}/files/content?path=${encodeURIComponent(derived.formats.text.path)}`);
    assert.match(String(txt.headers.get("content-type")), /^text\/plain; charset=utf-8/);
    assert.equal(txt.raw.toString("utf8"), derived.body.text);
    for (const format of ["pdf", "tex"]) assert.equal((await h.call("GET", `${LW}/tasks/${taskId}/pdf/${stageId}/${derived.formats[format].attemptId}/${format}`)).status, 200);
  }
  assert.deepEqual(kinds, {
    reference_intake: ["reference_intake"], source_resolution_digest: ["source_resolution_digest"], source_formula_ledger: ["source_formula_ledger"], literature_survey: ["literature_survey"],
    idea_generation: ["idea_board"], novelty_context_check: ["novelty_context_check"], idea_confirmation: ["idea_selection"], research_target_contract: ["research_contract_bundle"],
  });
});

// ---------------------------------------------------------------- M12a part B2: usage, budget and limits in the view

/** The call ids of a stage in preparation order (GET calls). */
async function stageCallIds(h: Awaited<ReturnType<typeof startHarness>>, taskId: string, stageId: string): Promise<string[]> {
  return ((await h.call("GET", `${LW}/tasks/${taskId}/calls`)).body as { callId: string; stageId: string }[]).filter(row => row.stageId === stageId).map(row => row.callId);
}

/**
 * The view's budget equals the engine's judgement for the same records (design risk 10). releaseStages: an engine runtime override
 * of the stages that release the writing reserve (review ruling F1: the view judges with the engine's effective list).
 */
async function viewEqualsEngine(t: TestContext, releaseStages?: string[]) {
  const h = await startHarness(t, releaseStages
    ? { engine: { runtime: { technicalRetryDelaysMs: [5, 5, 5], budget: { ...RUNTIME_DEFAULTS.budget, reserveReleaseStages: releaseStages as StageId[] } }, stopGraceMs: 50 } } : {});
  const taskId = (await h.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string;
  assert.equal((await h.call("PUT", `${LW}/tasks/${taskId}/run-config`, { requestLimit: 10, costLimit: 5, timeLimitMs: 3_600_000, writingReserveRequests: 4,
    writingReserveCost: 1, writingReserveTimeMs: 60_000 })).status, 200);
  await h.call("POST", `${LW}/tasks/${taskId}/advance`, {});
  await h.service.idle(taskId);
  // Between the stages: the view judges the records as they are; the next request is judged by the engine on the same records.
  const viewed = (await h.call("GET", `${LW}/tasks/${taskId}`)).body.usage;
  await h.call("POST", `${LW}/tasks/${taskId}/advance`, {});
  await h.service.idle(taskId);
  const [next] = await stageCallIds(h, taskId, "source_resolution_digest");
  const recorded = (await readJson<{ budget: Record<string, unknown> }>(taskRoot(h.appData, taskId), `calls/${next}/inputs.json`)).budget;
  assert.equal(viewed.stageId, recorded.stageId);
  for (const item of ["requests", "cost", "time"]) {
    const { remaining, ...judged } = viewed.budget[item];
    const { reserve, ...engine } = recorded[item] as Record<string, unknown>;
    assert.deepEqual(judged, engine, `${item}: the view's judgement is the engine's`);
    assert.deepEqual(viewed.reserve[item], reserve, `${item}: the reserve`);
    assert.equal(remaining, judged.applies ? Math.max(0, (judged.limit as number) - (judged.used as number)) : null);
  }
  assert.deepEqual([viewed.text, viewed.reserveDetail], [recorded.text, recorded.reserveDetail], "the wording the request states");
  // No price is declared: the cost is not known, so the cost budget is not applied (decision D11), and the view says why.
  assert.deepEqual([viewed.budget.cost.applies, viewed.budget.cost.used, viewed.budget.time.applies, viewed.budget.requests.applies], [false, null, true, true]);
  assert.match(viewed.budget.cost.reason, /^the cost is not known: no price is declared for model route-model \(1 API call\)/);
  assert.equal(viewed.budgetUnreadable, null);
  return viewed;
}

test("M12a part B2 (design risk 10; decision D11): the view's budget is the engine's judgement for the same records: applies, reason, reached, the reserve and the request's wording equal what the next request records in its inputs.json", async t => {
  const viewed = await viewEqualsEngine(t);
  assert.ok(viewed.reserve.requests.items.every((item: { released: boolean }) => !item.released), "the definition's release stages: nothing released at the second stage");
});

test("M12a part C (review ruling F1): with the engine's release stages overridden, the view's reserve is still the engine's (the effective list, not the definition's)", async t => {
  const viewed = await viewEqualsEngine(t, ["source_resolution_digest", "manuscript_draft"]);
  assert.deepEqual(viewed.reserve.requests.items, [{ stageId: "source_resolution_digest", amount: 2, released: true }, { stageId: "manuscript_draft", amount: 2, released: false }],
    "the overridden list: the second stage's part is released when the run reaches it");
});

test("M12a part B2 (charter 9.2; design C2, R15): usage is what the records give, never an estimate: the provider's tokens, a manual answer as a manual call with no API charge (never a cost of 0); GET calls rows give the received time, the duration the engine saw and the cost at the prices declared now", async t => {
  const h = await startHarness(t);
  const taskId = (await h.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string;
  // A declared input limit makes every request record the local estimate (inputs.json limitWalk).
  assert.equal((await h.call("PUT", `${LW}/tasks/${taskId}/run-config`, { costLimit: 100, modelLimits: { "route-model": { inputTokens: 100_000 } },
    modelPrices: { currency: "USD", models: { "route-model": { inputPerMillionTokens: 1_000_000, outputPerMillionTokens: 1_000_000 } } } })).status, 200);
  await h.call("POST", `${LW}/tasks/${taskId}/advance`, {});
  await h.service.idle(taskId);
  const [first] = await stageCallIds(h, taskId, "reference_intake");
  const estimate = (await readJson<{ limitWalk: { estimatedTokens: number } }>(taskRoot(h.appData, taskId), `calls/${first}/inputs.json`)).limitWalk.estimatedTokens;
  assert.ok(estimate > 8, `the estimate (${estimate} tokens) differs from the provider's 3 + 5`);
  // The next stage through the manual channel: the answer is imported by the user.
  assert.equal((await h.call("PUT", `${LW}/tasks/${taskId}/run-config`, { modelId: null })).status, 200);
  await h.call("POST", `${LW}/tasks/${taskId}/advance`, {});
  await h.service.idle(taskId);
  const waiting = (await h.call("GET", `${LW}/tasks/${taskId}`)).body;
  assert.equal(waiting.engine.machine.activity, "awaiting_manual");
  const imported = await h.call("POST", `${LW}/tasks/${taskId}/messages`, { callId: waiting.manualWait.callId, content: "# Source Resolution Digest\n\nA manual answer.\n" });
  assert.ok(imported.status < 300, JSON.stringify(imported.body));
  await h.service.idle(taskId);
  const view = (await h.call("GET", `${LW}/tasks/${taskId}`)).body;
  assert.deepEqual(view.engine.position.delivered, ["reference_intake", "source_resolution_digest"]);
  const { usage } = view;
  assert.deepEqual(usage.calls.byChannel, { api: 1, manual: 1 });
  assert.deepEqual(usage.tokens, { input: 3, output: 5, callsWithUsage: 1, callsWithoutUsage: 1, partial: true }, "the provider's counts only; the manual call's are not known, never estimated");
  assert.deepEqual([usage.cost.amount, usage.cost.apiCalls, usage.cost.manualCalls, usage.cost.reasons], [8, 1, 1, []], "the manual call does not make the cost unknown, and costs nothing here");
  assert.match(usage.text.remainingBudget, /cost: 92 USD of 100 USD remain \(8 USD used, at the prices declared now; 1 manual call with no API charge recorded by this application\)/);
  assert.equal(typeof usage.time.manualWaitMs, "number");
  assert.equal(typeof usage.time.activeMs, "number", "the manual wait is not active time");
  assert.deepEqual(usage.time.programRuns, { ms: 0, runs: 0, unmeasured: 0 });
  assert.deepEqual(view.consumption.thisRun, { requestsSent: 2, callRecords: 2, inputTokens: 3, outputTokens: 5, callsWithoutUsage: 1, cost: 8, currency: "USD", manualCalls: 1,
    elapsedMs: usage.time.activeMs, unknown: { cost: [], time: [] } }, "this run's account is the same reading");
  const shown = JSON.stringify({ usage, consumption: view.consumption });
  assert.ok(![`:${estimate},`, `:${estimate}}`].some(text => shown.includes(text)), "the estimate is nowhere in the usage");
  const rows = (await h.call("GET", `${LW}/tasks/${taskId}/calls`)).body as Record<string, unknown>[];
  const api = rows.find(row => row.channel === "api")!, manual = rows.find(row => row.channel === "manual")!;
  assert.deepEqual([api.cost, api.currency, typeof api.receivedAt, typeof api.elapsedMs, api.notSent], [8, "USD", "string", "number", false]);
  assert.deepEqual([manual.cost, typeof manual.receivedAt, manual.elapsedMs], [null, "string", null], "a manual call: no API charge, no active time");
});

test("M12a review fix batch 9 (finding 28): in GET calls a record this engine did not write has no received time, duration or cost and is not marked as never sent (the usage counts it as sent, its cost and time not known); the currency is the declared prices' on every row", async t => {
  const h = await startHarness(t);
  const taskId = (await h.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string;
  assert.equal((await h.call("PUT", `${LW}/tasks/${taskId}/run-config`, {
    modelPrices: { currency: "USD", models: { "route-model": { inputPerMillionTokens: 1_000_000, outputPerMillionTokens: 1_000_000 } } } })).status, 200);
  await h.call("POST", `${LW}/tasks/${taskId}/advance`, {});
  await h.service.idle(taskId);
  const [own] = await stageCallIds(h, taskId, "reference_intake");
  const root = taskRoot(h.appData, taskId);
  const ownMeta = await readJson<{ receipt: { receivedAt: string } } & Record<string, unknown>>(root, `calls/${own}/meta.json`);
  assert.equal(typeof ownMeta.receipt.receivedAt, "string");
  // Two records this engine did not write: its own record without the history (with a received time, an end time, usage and
  // notSent), and one that is not JSON.
  const foreign = "call-00000000-0000-4000-8000-000000000001", broken = "call-00000000-0000-4000-8000-000000000002";
  for (const [callId, text] of [[foreign, JSON.stringify({ ...ownMeta, callId: foreign, history: undefined, notSent: true })], [broken, "{ not json"]] as const) {
    await fs.mkdir(path.join(root, "calls", callId), { recursive: true });
    await fs.writeFile(path.join(root, "calls", callId, "meta.json"), text);
  }
  const rows = new Map(((await h.call("GET", `${LW}/tasks/${taskId}/calls`)).body as Record<string, unknown>[]).map(row => [row.callId, row]));
  const columns = (row: Record<string, unknown> | undefined) => [row?.readable, row?.receivedAt, row?.elapsedMs, row?.cost, row?.currency, row?.notSent];
  assert.deepEqual(columns(rows.get(foreign)), [true, null, null, null, "USD", false], "read, but not a record this engine wrote: no received time, duration or cost; counted as sent");
  assert.deepEqual(columns(rows.get(broken)), [false, null, null, null, "USD", false], "not readable at all");
  const mine = rows.get(own)!;
  assert.deepEqual([mine.receivedAt, typeof mine.elapsedMs, mine.cost, mine.currency, mine.notSent], [ownMeta.receipt.receivedAt, "number", 8, "USD", false], "the engine's own record keeps its columns");
  // The usage reads both the same way: sent, never "not sent", with their cost and time not known.
  const { usage } = (await h.call("GET", `${LW}/tasks/${taskId}`)).body;
  assert.deepEqual([usage.calls.records, usage.calls.sent, usage.calls.notSent, usage.cost.amount], [3, 3, 0, null]);
  assert.ok((usage.cost.reasons as string[]).some(reason => reason.startsWith("the record of 2 calls could not be read")), JSON.stringify(usage.cost.reasons));
});

test("M12a review fix batch 1 (finding 2): the view's remaining cost is the decimal amount the request states, kept to 10 decimals (0.4 - 0.3 is 0.1, not 0.10000000000000003)", async t => {
  const h = await startHarness(t);
  const taskId = (await h.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string;
  // 0.1 USD per input token, output free: the first request (3 input tokens) costs 0.3 USD.
  assert.equal((await h.call("PUT", `${LW}/tasks/${taskId}/run-config`, { costLimit: 0.4,
    modelPrices: { currency: "USD", models: { "route-model": { inputPerMillionTokens: 100_000, outputPerMillionTokens: 0 } } } })).status, 200);
  await h.call("POST", `${LW}/tasks/${taskId}/advance`, {});
  await h.service.idle(taskId);
  const { usage } = (await h.call("GET", `${LW}/tasks/${taskId}`)).body;
  assert.deepEqual([usage.cost.amount, usage.budget.cost.used, usage.budget.cost.applies, usage.budget.cost.remaining], [0.3, 0.3, true, 0.1]);
  assert.match(usage.text.remainingBudget, /; cost: 0\.1 USD of 0\.4 USD remain \(0\.3 USD used, at the prices declared now\); /);
});

test("M12a part B2 (charter 9.1; design R16, decision D23): the view gives the output setting, the transport guards in bytes and the call deadline in effect, apart from the budget", async t => {
  const h = await startHarness(t, { transportLimits: { requestBytes: 123_456, httpJsonBytes: 234_567, responseBytes: 345_678 }, callTimeoutMs: 456_789 });
  const taskId = (await h.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string;
  const { limits, runConfig } = (await h.call("GET", `${LW}/tasks/${taskId}`)).body;
  assert.deepEqual(limits, {
    outputTokens: { sent: false, value: null, note: "No output token setting is sent with a request: the provider's default output limit applies." },
    transportGuard: { requestBytes: 123_456, httpJsonBytes: 234_567, responseBytes: 345_678 }, callDeadlineMs: 456_789,
  });
  assert.ok(!/token/i.test(JSON.stringify(limits.transportGuard)), "the transport guard is in bytes, never tokens");
  assert.deepEqual([runConfig.requestLimit, runConfig.costLimit, runConfig.timeLimitMs], [null, null, null], "the budget is a separate thing, not set by default");
});
