// The current manuscript (implementation plan M13a item 1 and acceptance V1; charter 6; design M13a Part A, R2-R4, decisions D2-D6):
// one rule (researchRecords.ts currentManuscriptOf) for the requests, the task view and the registry: the manuscript the latest
// manuscript-stage delivery of this run registered (a Manuscript Draft without manuscript files registers its body; Manuscript Review
// and Journal-Fit Review only with manuscript-file blocks; Final Report never), and after it the user's version of its files. Each
// step is checked in the judgement, run/registry.json (its structure unchanged, decision D3), the labels and inventories of the next
// requests, the versions/ chain and the task view (researchState.currentManuscript). Negative cases: ordinary file blocks named like a
// manuscript, an edit of a replaced manuscript (decision D2), an inherited manuscript (charter 11). Also: a change made outside the
// application (registered when a request is prepared, and after the Final Report by registerLocalChanges, decision D6), a delivery record
// that cannot be read (decision D4), an incomplete delivery and a block without its end (decision D5); and the shrink ladder's order
// within level two on a Manuscript Review request (decision D7; the rule itself in shrinkLadder.test.ts). Part A review: the judgement
// and run/registry.json cannot disagree (every combination of the manuscript stages' records, constructed), and latestEditOf says
// unknown for a file of a stage whose delivery record cannot be read (decision D4). Engineering fixtures only: synthetic text, no
// model call; the task at Manuscript Review is built once (helpers/manuscriptMatrix.ts) and copied by each test.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { callPaths, type InputInventory } from "../../src/lightweight/calls.js";
import { writeRegistry } from "../../src/lightweight/commit.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import { latestEditOf, type EditRecord } from "../../src/lightweight/edits.js";
import type { RunEvent } from "../../src/lightweight/events.js";
import { createLinkedRun } from "../../src/lightweight/linkedRun.js";
import type { ModelLimitsReading } from "../../src/lightweight/modelLimits.js";
import { generateRecordsSummary } from "../../src/lightweight/recordsSummary.js";
import { currentManuscriptOf, REGISTRY_PATH, type RegistryFile } from "../../src/lightweight/researchRecords.js";
import { LightweightService } from "../../src/lightweight/service/service.js";
import { LightweightTasks } from "../../src/lightweight/service/tasks.js";
import { LIGHTWEIGHT_STAGES, stageDirectory, type StageId } from "../../src/lightweight/stages.js";
import { FileRunStore, StorageIoError } from "../../src/lightweight/store.js";
import type { LocalNote } from "../../src/lightweight/types.js";
import {
  afterManuscriptReview, atManuscriptReview, DRAFT_BODY, draftBodyPath, FR, JFR, judged, MANUSCRIPT_FIXTURE, manuscriptAnswer, MD, MR, NEW_PAPER, PAPER, paperPath, REFS, refsPath,
} from "./helpers/manuscriptMatrix.js";
import { ScriptedProvider } from "./helpers/scriptedProvider.js";
import { ScriptedTools, structuredAnswer } from "./helpers/scriptedTools.js";
import {
  assertInvariants, assertRequestRecords, copyTask, isPause, readDelivery, readJson, readJsonLines, readState, readText, restart, snapshotChanges, snapshotTree, tempDirectory,
} from "./helpers/taskFixture.js";

const sha = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");
const viewOf = async (root: string) => (await new LightweightTasks(path.dirname(root)).view(path.basename(root))).researchState.currentManuscript;
const judgement = async (root: string) => {
  const state = await readState(root);
  return currentManuscriptOf(new FileRunStore(root), state.position.delivered, state.position.inherited ?? []);
};
const manuscriptEntries = async (root: string, callId: string) =>
  (await readJson<InputInventory>(root, callPaths(callId).inputs)).entries.filter(entry => entry.role === "manuscript_file").map(entry => [entry.path, entry.level, entry.delivery, entry.sha256]);

test("FP-MS07 each update stores a new manuscript version and keeps prior ones: the draft's body, then Manuscript Review's paper.tex and refs.bib, then the user's edit of paper.tex; each step's judgement, run/registry.json, the view, the labels of the next requests (Final Report gets Manuscript Review's manuscript, since Journal-Fit Review gave none) and the versions/ chain", async t => {
  const root = await copyTask(t, { root: await atManuscriptReview() });
  const draft = await readDelivery(root, MD);

  // Step 1: Manuscript Draft without manuscript files: its body is the manuscript. Ordinary file blocks named like a manuscript are not.
  assert.deepEqual([draft.manuscriptFiles, draft.files], [[], [`${stageDirectory(MD)}/files/manuscript.md`, `${stageDirectory(MD)}/files/paper.tex`]]);
  assert.deepEqual(await judgement(root), { kind: "determined", stageId: MD, deliveryPath: `${stageDirectory(MD)}/delivery.json`, deliveredAt: draft.deliveredAt, registeredAs: "stage_body",
    incomplete: false, editsUnreadable: null, files: [{ path: draftBodyPath, givenName: null, deliveredSha256: sha(DRAFT_BODY), terminated: null, lastEdit: null }] });
  assert.deepEqual((await readJson<RegistryFile>(root, "run/registry.json")).currentManuscript, { stageId: MD, files: [draftBodyPath] });
  assert.deepEqual(await viewOf(root), { stageId: MD, stageLabel: "Manuscript Draft", deliveredAt: draft.deliveredAt, registeredAs: "stage_body",
    files: [{ path: draftBodyPath, version: 1, changedByUser: false, changedBy: null, at: draft.deliveredAt, terminated: null }], incomplete: false, note: null });
  assert.match(await readText(root, "run/revision-record.md"), /body stages\/22-manuscript_draft\/body\.md \(sha256 [0-9a-f]{16}\), stage body registered as the manuscript; file stages\/22-manuscript_draft\/files\/manuscript\.md/);

  // Step 2: Manuscript Review gives paper.tex and refs.bib as manuscript files; its request carried the draft's body as the current manuscript.
  const provider = new ScriptedProvider(manuscriptAnswer);
  const engine = await restart(root, { provider });
  assert.equal((await engine.advance()).rejection, undefined);
  assert.ok(provider.requests[0].requestText.includes(`### Current manuscript (Stage 22 Manuscript Draft, registered ${draft.deliveredAt}), file: ${draftBodyPath}`));
  assert.deepEqual(await manuscriptEntries(root, provider.callIds[0]), [[draftBodyPath, 2, "provided", sha(DRAFT_BODY)]]);
  const review = await readDelivery(root, MR);
  const step2 = await judgement(root);
  assert.deepEqual(step2, { kind: "determined", stageId: MR, deliveryPath: `${stageDirectory(MR)}/delivery.json`, deliveredAt: review.deliveredAt, registeredAs: "manuscript_files", incomplete: false,
    editsUnreadable: null, files: [{ path: paperPath, givenName: "paper.tex", deliveredSha256: sha(PAPER), terminated: true, lastEdit: null },
      { path: refsPath, givenName: "refs.bib", deliveredSha256: sha(REFS), terminated: true, lastEdit: null }] });
  assert.deepEqual((await readJson<RegistryFile>(root, "run/registry.json")).currentManuscript, { stageId: MR, files: [paperPath, refsPath] });
  assert.deepEqual((await viewOf(root)).files.map(file => [file.path, file.version, file.changedByUser]), [[paperPath, 1, false], [refsPath, 1, false]]);

  // Step 3: the user edits paper.tex: version 2 is the current version; the bytes it replaced are kept as version 1; the registry is not rewritten.
  const registry = await fs.readFile(path.join(root, "run/registry.json"));
  const saved = await engine.editFile({ path: paperPath, content: NEW_PAPER });
  assert.equal(saved.edit?.kind, "saved");
  const edit = saved.edit!.kind === "saved" ? saved.edit!.record : assert.fail("saved");
  assert.deepEqual([edit.version, edit.versionPath, edit.editor], [2, `${stageDirectory(MR)}/versions/files/paper.v2.tex`, "user"]);
  assert.equal(await readText(root, `${stageDirectory(MR)}/versions/files/paper.v1.tex`), PAPER, "the delivered bytes are kept as version 1");
  assert.equal(await readText(root, `${stageDirectory(MR)}/versions/files/paper.v2.tex`), NEW_PAPER);
  assert.deepEqual((await readJsonLines<EditRecord>(root, "run/edits.jsonl")).filter(record => record.path === paperPath).map(record => [record.kind, record.version]), [["original", 1], ["edit", 2]]);
  assert.ok((await fs.readFile(path.join(root, "run/registry.json"))).equals(registry), "run/registry.json is not rewritten by an edit (decision D3)");
  const step3 = await judgement(root);
  assert.ok(step3.kind === "determined");
  assert.deepEqual(step3.files.map(file => [file.path, file.lastEdit && [file.lastEdit.kind, file.lastEdit.version, file.lastEdit.editor, file.lastEdit.sha256]]),
    [[paperPath, ["edit", 2, "user", sha(NEW_PAPER)]], [refsPath, null]]);
  assert.deepEqual((await viewOf(root)).files.map(file => [file.path, file.version, file.changedByUser, file.changedBy, file.at]),
    [[paperPath, 2, true, "user", edit.at], [refsPath, 1, false, null, review.deliveredAt]]);

  // Journal-Fit Review (no manuscript files) and Final Report both carry Manuscript Review's manuscript, paper.tex as the user's version.
  await engine.advance();
  assert.deepEqual((await engine.advance()).view.machine, { kind: "flow_complete" });
  for (const stageId of [JFR, FR]) {
    const request = provider.requests.find(item => item.stageId === stageId)!;
    assert.ok(request.requestText.includes(`### Current manuscript (Stage 23 Manuscript Review, registered ${review.deliveredAt}; user edit version 2 saved ${edit.at}), file: ${paperPath}`), stageId);
    assert.ok(request.requestText.includes(`### Current manuscript (Stage 23 Manuscript Review, registered ${review.deliveredAt}), file: ${refsPath}`), stageId);
    assert.deepEqual(await manuscriptEntries(root, request.callId), [[paperPath, 2, "provided", sha(NEW_PAPER)], [refsPath, 2, "provided", sha(REFS)]], stageId);
  }
  assert.deepEqual((await readJson<RegistryFile>(root, "run/registry.json")).currentManuscript, { stageId: MR, files: [paperPath, refsPath] }, "Journal-Fit Review registered none");
  // Decision D8: the review that received the user's version records it.
  const fit = (await readDelivery(root, JFR)).reviewMode;
  assert.ok(fit && "calls" in fit && fit.calls[0].received.some(item => item.path === paperPath && item.changedAfterDelivery === "changed after delivery (user edit v2)"));
  await assertInvariants(root);
  await assertRequestRecords(root, provider.requests.slice(1));
});

test("a Manuscript Review request under tiny declared capacity keeps summary-first/manuscript-last, protects authoritative stage bodies after ordinary files, and remains sendable after every step", async t => {
  const root = await copyTask(t, { root: await atManuscriptReview() });
  const provider = new ScriptedProvider(manuscriptAnswer);
  const limits: ModelLimitsReading = { limits: new Map([["tiny-model", { modelId: "tiny-model", inputTokens: 10 }]]), problems: [] };
  const engine = await restart(root, { provider, tools: new ScriptedTools(), recordsSummary: generateRecordsSummary, modelId: "tiny-model", modelLimits: limits });
  assert.equal((await engine.advance()).view.position?.delivered.at(-1), MR);
  const inventory = await readJson<InputInventory>(root, callPaths(provider.callIds[0]).inputs);
  const levelTwo = inventory.limitWalk!.steps.filter(step => step.startsWith("level2:")).map(step => step.slice("level2:".length));
  const roleOf = (file: string) => inventory.entries.find(entry => entry.path === file && entry.level === 2)?.role;
  assert.deepEqual(levelTwo.map(file => [file, roleOf(file)]), [
    [inventory.entries.find(entry => entry.role === "records_summary")!.path, "records_summary"],
    [`${stageDirectory(MD)}/files/paper.tex`, "previous_stage_file"], [`${stageDirectory(MD)}/files/manuscript.md`, "previous_stage_file"],
    [`${stageDirectory("research_target_contract")}/body.md`, "stage_material"],
    [`${stageDirectory("evidence_synthesis")}/body.md`, "stage_material"], [draftBodyPath, "manuscript_file"]]);
  assert.equal(inventory.limitWalk!.stillOver, true, "every step taken; the request is sent as it is");
  await assertRequestRecords(root, provider.requests);
});

test("decision D2: an edit of a file of a replaced manuscript (the draft's body, after Manuscript Review registered its own) does not bring it back; the edit is a version of that file and says so in the local record", async t => {
  const root = await copyTask(t, { root: await afterManuscriptReview() });
  const provider = new ScriptedProvider(manuscriptAnswer);
  const engine = await restart(root, { provider });
  assert.equal((await engine.editFile({ path: draftBodyPath, content: `${DRAFT_BODY}A sentence the user added.\n` })).edit?.kind, "saved");
  assert.equal(await judged(root), `${MR}: ${paperPath}@1, ${refsPath}@1`);
  assert.equal((await viewOf(root)).stageId, MR);
  await engine.advance();
  const request = provider.requests[0].requestText;
  assert.ok(!request.includes("### Current manuscript (Stage 22"), "the draft's body is not the current manuscript");
  assert.ok(!/### Current manuscript \([^)]*user edit/.test(request), "no file of the current manuscript was edited");
  assert.ok(request.includes(`- ${draftBodyPath} (the body of Manuscript Draft): version 2, saved by the user`), "the local record names the edit");
  await assertInvariants(root);
});

test("a change made outside the application: registered when the next request is prepared, which carries it labelled as such; after the Final Report the service registers it at the start of a local action (registerLocalChanges, decision D6) and only for such a task; opening the task registers nothing", async t => {
  const appData = await tempDirectory(t);
  const tasksRoot = path.join(appData, "lightweight", "tasks");
  const template = await afterManuscriptReview();
  const root = path.join(tasksRoot, path.basename(template));
  await fs.mkdir(tasksRoot, { recursive: true });
  await fs.cp(template, root, { recursive: true });
  const taskId = path.basename(root);
  const service = new LightweightService({ appDataRoot: appData, serviceLog: () => undefined });
  t.after(() => service.dispose());
  const changed = `${PAPER}% changed in another editor\n`;
  await fs.writeFile(path.join(root, paperPath), changed);
  // Before the Final Report, and when the task is opened: nothing is registered or written.
  const before = await snapshotTree(root);
  assert.equal(await service.registerLocalChanges(taskId), null);
  const shown = await viewOf(root);
  assert.deepEqual(snapshotChanges(before, await snapshotTree(root)), [], "neither registerLocalChanges before the Final Report nor the view writes");
  assert.deepEqual(shown.files.map(file => [file.path, file.version, file.changedByUser]), [[paperPath, 1, false], [refsPath, 1, false]], "an unregistered change is not a version yet");
  assert.equal((await new LightweightTasks(tasksRoot).view(taskId)).edits.find(item => item.path === paperPath)?.unregisteredChange, true);
  // The next request registers it and carries it.
  const provider = new ScriptedProvider(manuscriptAnswer);
  const engine = await restart(root, { provider });
  await engine.advance();
  const external = (await readJsonLines<EditRecord>(root, "run/edits.jsonl")).find(record => record.path === paperPath && record.kind === "external_edit")!;
  const review = await readDelivery(root, MR);
  assert.ok(provider.requests[0].requestText.includes(`### Current manuscript (Stage 23 Manuscript Review, registered ${review.deliveredAt}; changed outside the application, version 2 registered ${external.at}), file: ${paperPath}`));
  assert.deepEqual((await manuscriptEntries(root, provider.callIds[0]))[0], [paperPath, 2, "provided", sha(changed)]);
  assert.deepEqual((await viewOf(root)).files[0], { path: paperPath, version: 2, changedByUser: true, changedBy: "external", at: external.at, terminated: true });
  // After the Final Report no request is prepared: a later change is registered by registerLocalChanges.
  assert.deepEqual((await engine.advance()).view.machine, { kind: "flow_complete" });
  const again = `${changed}% changed once more\n`;
  await fs.writeFile(path.join(root, paperPath), again);
  const outcome = await service.registerLocalChanges(taskId);
  assert.deepEqual(outcome?.external.map(record => [record.path, record.version, record.sha256]), [[paperPath, 3, sha(again)]]);
  assert.equal(await judged(root), `${MR}: ${paperPath}@3, ${refsPath}@1`);
  assert.equal(await readText(root, `${stageDirectory(MR)}/versions/files/paper.v3.tex`), again);
  assert.ok((await readJsonLines<RunEvent>(root, "run/events.jsonl")).some(event => event.kind === "external_edit" && event.path === paperPath && event.detail.includes("version 3")));
  assert.deepEqual((await service.registerLocalChanges(taskId))?.external, [], "nothing new: nothing registered again");
  assert.deepEqual((await service.view(taskId)).researchState.currentManuscript.files[0], { path: paperPath, version: 3, changedByUser: true, changedBy: "external", at: outcome!.external[0].at, terminated: true },
    "the service's view (GET /tasks/:id) gives the new version");
  await assertInvariants(root);
  await assert.rejects(service.registerLocalChanges("lw-00000000-0000-4000-8000-000000000000"), /No lightweight task/);
});

test("decision D4: a Manuscript Review delivery record that cannot be read pauses the next request as a storage failure; after continue_with_limitation the current manuscript cannot be determined: the request says so and names each manuscript stage's body and files, the view says so, the draft is never taken for it, and the registry names none", async t => {
  const root = await copyTask(t, { root: await afterManuscriptReview() });
  const recordPath = `${stageDirectory(MR)}/delivery.json`;
  await fs.writeFile(path.join(root, recordPath), "{ not json");
  const provider = new ScriptedProvider(manuscriptAnswer);
  const engine = await restart(root, { provider });
  assert.ok(isPause((await engine.advance()).view, "storage_io"));
  assert.equal(provider.count, 0, "nothing was sent");
  assert.match((await viewOf(root)).note ?? "", /^cannot be determined: stages\/23-manuscript_review\/delivery\.json could not be read \(it is not JSON \(/);
  assert.equal((await viewOf(root)).stageId, null);
  const limited = await engine.executeExit("continue_with_limitation");
  assert.ok(limited.view.position?.delivered.includes(JFR), JSON.stringify(limited.view.machine));
  const request = provider.requests[0].requestText;
  assert.ok(!request.includes("### Current manuscript ("), "no file is given as the current manuscript");
  const sentence = "the current manuscript cannot be determined: stages/23-manuscript_review/delivery.json could not be read (it is not JSON (";
  const listing = request.slice(request.indexOf("## Materials not provided complete in this request"));
  for (const file of [paperPath, refsPath]) assert.ok(listing.includes(`- ${file} (The ${sentence.slice(4)}`), `${file} is listed by path as a candidate`);
  // Given by their own sources (the review's body at level two, the draft's body at level three), complete, with the sentence in their labels.
  for (const file of [draftBodyPath, `${stageDirectory(MR)}/body.md`])
    assert.ok(request.split("\n").some(line => line.startsWith("### ") && line.includes(`; ${sentence}`) && line.includes(`: ${file} (`) && line.endsWith("; complete)")), `${file} keeps its place and says so`);
  assert.deepEqual((await manuscriptEntries(root, provider.callIds[0])).map(([file, level, delivery]) => [file, level, delivery]), [[paperPath, 2, "path_only"], [refsPath, 2, "path_only"]]);
  assert.ok(!/\b[A-Za-z]:[\\/]/.test(request), "no absolute path of the machine");
  assert.equal((await readJson<RegistryFile>(root, "run/registry.json")).currentManuscript, null, "the registry names no manuscript rather than the draft");
  assert.ok((await readDelivery(root, JFR)).localNotes.some(note => note.kind === "limitation" && note.text.includes(recordPath)));
});

test("part A review: the requests and the view (currentManuscriptOf) and run/registry.json (writeRegistry) cannot disagree on the current manuscript: every combination of the three manuscript stages' records (no manuscript files, manuscript files, missing, not JSON) at each position from Evidence Synthesis to Final Report, after continue_with_limitation; without it the judgement throws exactly when the rule reaches a record that cannot be read", async t => {
  const root = await tempDirectory(t);
  const store = new FileRunStore(root);
  const stages = LIGHTWEIGHT_STAGES.map(stage => stage.id);
  const STATES = ["no manuscript files", "manuscript files", "missing", "not JSON"] as const;
  type RecordState = typeof STATES[number];
  const filesOf = (stageId: StageId) => [`${stageDirectory(stageId)}/files/main.tex`, `${stageDirectory(stageId)}/files/refs.bib`];
  // A constructed record with the fields writeRegistry and currentManuscriptOf read, written only when its state changes (plain writes:
  // the test is about reading them); Final Report lists manuscript files and still registers none.
  const written = new Map<StageId, RecordState>();
  const writeRecord = async (stageId: StageId, state: RecordState) => {
    if (written.get(stageId) === state) return;
    written.set(stageId, state);
    const recordPath = path.join(root, stageDirectory(stageId), "delivery.json");
    await fs.mkdir(path.dirname(recordPath), { recursive: true });
    if (state === "missing") return fs.rm(recordPath, { force: true });
    if (state === "not JSON") return fs.writeFile(recordPath, "{ not json");
    const files = state === "manuscript files" ? filesOf(stageId) : [`${stageDirectory(stageId)}/files/paper.tex`];
    const bodyPath = `${stageDirectory(stageId)}/body.md`;
    return fs.writeFile(recordPath, JSON.stringify({
      schemaVersion: 1, stageId, stageNumber: stages.indexOf(stageId) + 1, bodyPath, deliveredAt: `2026-10-04T10:${String(stages.indexOf(stageId)).padStart(2, "0")}:00.000Z`,
      researchNote: { givenSeparately: true, path: `${stageDirectory(stageId)}/research-note.md` }, issuesAndRevisions: { givenSeparately: false, path: null },
      files, manuscriptFiles: state === "manuscript files" ? files : [], fileSha256: Object.fromEntries([bodyPath, ...files].map(file => [file, sha(file)])),
      fileBlocks: files.map(file => ({ path: file, givenName: path.posix.basename(file), manuscript: state === "manuscript files", terminated: true })), incomplete: false,
    }));
  };
  const combinations = (count: number): RecordState[][] => (count ? combinations(count - 1).flatMap(rest => STATES.map(state => [...rest, state])) : [[]]);
  const kinds = new Set<string>();
  let cases = 0;
  for (const last of [stages[stages.indexOf(MD) - 1], MD, MR, JFR, FR]) {
    const delivered = stages.slice(0, stages.indexOf(last) + 1);
    const own = [MD, MR, JFR].filter(stageId => delivered.includes(stageId));
    if (last === FR) await writeRecord(FR, "manuscript files");
    for (const combination of combinations(own.length)) {
      for (const [index, stageId] of own.entries()) await writeRecord(stageId, combination[index]);
      const label = `${last}: ${combination.join(", ")}`;
      // Independently of both: walking back, the first manuscript stage that registered a manuscript or whose record cannot be read.
      let expected: RegistryFile["currentManuscript"] | "unreadable" = null;
      for (const [index, stageId] of [...own.entries()].reverse()) {
        const state = combination[index];
        if (state === "missing" || state === "not JSON") { expected = "unreadable"; break; }
        if (state === "manuscript files") { expected = { stageId, files: filesOf(stageId) }; break; }
        if (stageId === MD) { expected = { stageId, files: [`${stageDirectory(MD)}/body.md`] }; break; }
      }
      const notes: LocalNote[] = [];
      await writeRegistry(store, delivered, stages[delivered.length] ?? null, undefined, { notes, now: "2026-10-04T12:00:00.000Z" });
      const registry = (await store.readJson<RegistryFile>(REGISTRY_PATH)).currentManuscript;
      const manuscript = await currentManuscriptOf(store, delivered, [], { tolerant: true });
      const judgedAs = manuscript.kind === "determined" ? { stageId: manuscript.stageId, files: manuscript.files.map(file => file.path) } : null;
      assert.deepEqual(judgedAs, registry, `${label}: the judgement and the registry agree`);
      assert.equal(manuscript.kind, expected === null ? "none" : expected === "unreadable" ? "undetermined" : "determined", label);
      assert.deepEqual(registry, expected === "unreadable" ? null : expected, label);
      if (expected === "unreadable") await assert.rejects(currentManuscriptOf(store, delivered, []), StorageIoError, label);
      else assert.deepEqual(await currentManuscriptOf(store, delivered, []), manuscript, `${label}: a record the rule does not reach is never thrown`);
      kinds.add(manuscript.kind);
      cases++;
    }
  }
  assert.deepEqual([[...kinds].sort(), cases], [["determined", "none", "undetermined"], 1 + 4 + 16 + 64 + 64]);
});

test("M13a whole review: a parsed manuscript delivery without bodyPath or deliveredAt is unreadable for both the registry and current manuscript", async t => {
  const root = await tempDirectory(t);
  const store = new FileRunStore(root);
  const bodyPath = stageDirectory(MD) + "/body.md";
  const base = { schemaVersion: 1, stageId: MD, stageNumber: 22, bodyPath, deliveredAt: "2026-10-04T10:00:00.000Z",
    researchNote: { givenSeparately: true, path: stageDirectory(MD) + "/research-note.md" },
    issuesAndRevisions: { givenSeparately: false, path: null }, files: [], manuscriptFiles: [], incomplete: false };
  for (const field of ["bodyPath", "deliveredAt"] as const) {
    const damaged: Record<string, unknown> = { ...base };
    delete damaged[field];
    await store.writeJson(stageDirectory(MD) + "/delivery.json", damaged);
    const notes: LocalNote[] = [];
    await writeRegistry(store, [MD], MR, undefined, { notes, now: "2026-10-04T11:00:00.000Z" });
    assert.equal((await store.readJson<RegistryFile>(REGISTRY_PATH)).currentManuscript, null, field);
    assert.equal((await currentManuscriptOf(store, [MD], [], { tolerant: true })).kind, "undetermined", field);
    assert.ok(notes.some(note => note.text.includes("no bodyPath or deliveredAt")), field);
    await assert.rejects(writeRegistry(store, [MD], MR), StorageIoError, field);
    assert.deepEqual(await store.readJson(stageDirectory(MD) + "/delivery.json"), damaged, "the malformed original record is not rewritten");
  }
});

test("M13a whole review: the registry treats optional malformed manuscriptFiles exactly as the current-manuscript reader", async t => {
  const root = await tempDirectory(t);
  const store = new FileRunStore(root);
  const bodyPath = stageDirectory(MD) + "/body.md";
  const paper = stageDirectory(MD) + "/files/paper.tex";
  for (const manuscriptFiles of [undefined, null, "paper.tex", { path: paper }, [paper, 7, null]]) {
    await store.writeJson(stageDirectory(MD) + "/delivery.json", {
      schemaVersion: 1, stageId: MD, stageNumber: 22, bodyPath, deliveredAt: "2026-10-04T10:00:00.000Z",
      researchNote: { givenSeparately: true, path: stageDirectory(MD) + "/research-note.md" },
      issuesAndRevisions: { givenSeparately: false, path: null }, files: [], manuscriptFiles, incomplete: false,
    });
    await writeRegistry(store, [MD], MR);
    const current = await currentManuscriptOf(store, [MD], []);
    assert.ok(current.kind === "determined");
    assert.deepEqual((await store.readJson<RegistryFile>(REGISTRY_PATH)).currentManuscript,
      { stageId: current.stageId, files: current.files.map(file => file.path) });
  }
});

test("part A review, decision D4: latestEditOf says unknown, never not_editable, for a path in the directory of a delivered stage whose delivery record cannot be read (not JSON, missing, not a delivery record), naming the record and why; the record itself, a stage whose record can be read and a stage not delivered keep their answers", async t => {
  const root = await copyTask(t, { root: await afterManuscriptReview() });
  const store = new FileRunStore(root);
  const recordPath = `${stageDirectory(MR)}/delivery.json`;
  const original = await fs.readFile(path.join(root, recordPath));
  assert.deepEqual(await latestEditOf(store, paperPath), { kind: "none" });
  assert.deepEqual(await latestEditOf(store, `${stageDirectory(MR)}/files/not-delivered.tex`), { kind: "not_editable" }, "while the record can be read");
  for (const [damage, why] of [["{ not json", "it is not JSON ("], [null, "the file does not exist)"], ["{}", "it is not a delivery record)"]] as const) {
    if (damage === null) await fs.rm(path.join(root, recordPath)); else await fs.writeFile(path.join(root, recordPath), damage);
    for (const file of [paperPath, refsPath, `${stageDirectory(MR)}/body.md`, `${stageDirectory(MR)}/files/not-delivered.tex`]) {
      const answer = await latestEditOf(store, file);
      assert.ok(answer.kind === "unknown" && answer.reason.startsWith(`${recordPath} could not be read (${why}`), `${why} ${file}: ${JSON.stringify(answer)}`);
      assert.ok(!answer.reason.includes(root) && !/\b[A-Za-z]:[\\/]/.test(answer.reason), "no absolute path of the machine");
    }
    assert.deepEqual(await latestEditOf(store, recordPath), { kind: "not_editable" }, "the delivery record is never an authoritative file");
    assert.deepEqual(await latestEditOf(store, draftBodyPath), { kind: "none" }, "a stage whose record can be read");
    assert.deepEqual(await latestEditOf(store, `${stageDirectory(MD)}/files/not-delivered.tex`), { kind: "not_editable" });
    assert.deepEqual(await latestEditOf(store, `${stageDirectory(JFR)}/files/paper.tex`), { kind: "not_editable" }, "a stage not delivered");
  }
  await fs.writeFile(path.join(root, recordPath), original);
  assert.deepEqual(await latestEditOf(store, paperPath), { kind: "none" }, "readable again");
});

test("charter 11: in a linked run the inherited manuscript is not the current manuscript: the judgement is none, the view names whose it is, and Manuscript Review's request carries the inherited draft only as an inherited stage", async t => {
  const tasksRoot = await tempDirectory(t);
  const origin = path.join(tasksRoot, path.basename(await atManuscriptReview()));
  await fs.cp(await atManuscriptReview(), origin, { recursive: true });
  const created = await createLinkedRun(origin, { boundaryStageId: MD }, { tasksRoot });
  assert.ok("taskId" in created, JSON.stringify(created));
  const root = path.join(tasksRoot, created.taskId);
  assert.deepEqual(await judgement(root), { kind: "none", inheritedStage: MD });
  assert.equal((await viewOf(root)).note, `inherited manuscript of ${path.basename(origin)} is not the current manuscript`);
  const provider = new ScriptedProvider(request => (request.stageId === MR ? { text: structuredAnswer({ body: `${MANUSCRIPT_FIXTURE}\nReview without a new manuscript.\n` }), finishReason: "stop" } : manuscriptAnswer(request)));
  const engine = await LightweightEngine.open(root, { provider });
  await engine.advance();
  const request = provider.requests[0].requestText;
  assert.ok(!request.includes("### Current manuscript ("));
  assert.deepEqual(await manuscriptEntries(root, provider.callIds[0]), []);
  assert.match(request, /### Stage 22 Manuscript Draft \(manuscript_draft\), inherited \([^)]*\), body: inherited\/stages\/22-manuscript_draft\/body\.md/);
  assert.deepEqual(await judgement(root), { kind: "none", inheritedStage: MD }, "a review without manuscript files registers none");
  await assertInvariants(root);
});

test("decision D5: a Manuscript Review delivery recorded as incomplete whose manuscript-file block has no end line registers its manuscript as any other; the judgement, the next request's label and the view say both", async t => {
  const root = await copyTask(t, { root: await atManuscriptReview() });
  // Six truncated answers: the stage call, two continuations, the wrap-up and its two continuations; the wrap-up chain is the delivery.
  const segments = ["Cut ", "cut ", "cut ", `${MANUSCRIPT_FIXTURE}\nReview.\n=== AP:MANUSCRIPT-FILE paper.md ===\n# Revised draft\n`, "More of the revised draft.\n", "The last line, cut"];
  const provider = new ScriptedProvider((request, number) => (request.stageId === MR && number <= segments.length ? { text: segments[number - 1], finishReason: "length" } : manuscriptAnswer(request)));
  const engine = await restart(root, { provider });
  assert.ok(isPause((await engine.advance()).view, "incomplete_after_wrapup"));
  assert.equal((await engine.executeExit("register_incomplete_delivery")).rejection, undefined);
  const review = await readDelivery(root, MR);
  const paper = `${stageDirectory(MR)}/files/paper.md`;
  assert.deepEqual([review.incomplete, review.manuscriptFiles, review.fileBlocks?.map(block => block.terminated)], [true, [paper], [false]]);
  const manuscript = await judgement(root);
  assert.ok(manuscript.kind === "determined");
  assert.deepEqual([manuscript.stageId, manuscript.incomplete, manuscript.files.map(file => [file.path, file.terminated])], [MR, true, [[paper, false]]]);
  assert.deepEqual([(await viewOf(root)).incomplete, (await viewOf(root)).files[0].terminated], [true, false]);
  await engine.advance();
  assert.ok(provider.requests.at(-1)!.requestText.includes(`### Current manuscript (Stage 23 Manuscript Review, registered ${review.deliveredAt}; registered by a delivery recorded as incomplete; file block not terminated), file: ${paper}`));
  await assertInvariants(root);
});
