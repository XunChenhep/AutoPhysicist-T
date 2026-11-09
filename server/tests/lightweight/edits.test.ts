// Edits of the authoritative files (implementation plan M10a item 4; charter 4, 5; file-handoff.md section 27): a user
// edit is a new version kept under versions/ with its editor (user or test-driver), and later requests say which files
// the user changed; a change made outside the application is detected only while a request is prepared ((size, mtime)
// first, then sha256) and registered then; opening a task and every read only report it and never write.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { callPaths, type InputInventory } from "../../src/lightweight/calls.js";
import type { DeliveryRecord } from "../../src/lightweight/commit.js";
import { discardTaskRuntime } from "../../src/lightweight/control.js";
import { EDITS_APPLIED_PATH, EDITS_PATH, editsView, type EditRecord } from "../../src/lightweight/edits.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import type { RunEvent } from "../../src/lightweight/events.js";
import { LIGHTWEIGHT_STAGES, stageDirectory, stageLabel, type StageId } from "../../src/lightweight/stages.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import { constructedAnswer } from "./helpers/constructed.js";
import { deferred, ScriptedProvider, waitFor } from "./helpers/scriptedProvider.js";
import { crashingStore, exists, injector, newTask, normalizeWrite, readJson, readJsonLines, readState, readText, restart, restartedStore, snapshotTask } from "./helpers/taskFixture.js";

const [FIRST, SECOND, THIRD] = LIGHTWEIGHT_STAGES.map(stage => stage.id);
const BODY = (stageId: StageId) => `${stageDirectory(stageId)}/body.md`;
const NOTE = "run/current-research.md";
const constructed = () => new ScriptedProvider(request => constructedAnswer(request));

async function deliveredTwo(t: Parameters<typeof newTask>[0]) {
  const { root } = await newTask(t);
  const provider = constructed();
  const engine = await LightweightEngine.open(root, { provider });
  await engine.advance();
  await engine.advance();
  return { root, provider, engine };
}

test("a user edit of a stage body is a new version: the original and the edit are kept, the editor is recorded, the next request says so", async t => {
  const { root, provider, engine } = await deliveredTwo(t);
  const original = await readText(root, BODY(FIRST));
  const delivery = await readJson<DeliveryRecord>(root, `${stageDirectory(FIRST)}/delivery.json`);
  assert.equal(delivery.fileSha256?.[BODY(FIRST)], (await import("node:crypto")).createHash("sha256").update(original).digest("hex"), "the delivery records the body's sha256");

  const result = await engine.editFile({ path: BODY(FIRST), content: "Edited body of stage one.\n" });
  assert.equal(result.rejection, undefined);
  assert.equal(result.edit?.kind, "saved");
  assert.equal(await readText(root, BODY(FIRST)), "Edited body of stage one.\n");
  assert.equal(await readText(root, `${stageDirectory(FIRST)}/versions/body.v1.md`), original, "the original is kept");
  assert.equal(await readText(root, `${stageDirectory(FIRST)}/versions/body.v2.md`), "Edited body of stage one.\n");
  const records = await readJsonLines<EditRecord>(root, EDITS_PATH);
  assert.deepEqual(records.map(record => [record.kind, record.version, record.editor]), [["original", 1, "engine"], ["edit", 2, "user"]]);
  assert.equal(records[1].scope, `${FIRST}@${delivery.deliveredAt}`);

  // A test driver's edit is recorded as such; the same content again saves nothing.
  assert.equal((await engine.editFile({ path: BODY(FIRST), content: "Edited body of stage one.\n" })).edit?.kind, "unchanged");
  assert.equal((await engine.editFile({ path: BODY(FIRST), content: "Driver edit.\n", editor: "test-driver" })).edit?.kind, "saved");
  assert.deepEqual((await readJsonLines<EditRecord>(root, EDITS_PATH)).map(record => record.editor), ["engine", "user", "test-driver"]);

  // The next request carries the edited body and the local record of the change.
  await engine.advance();
  const request = provider.requests.at(-1)!;
  assert.equal(request.stageId, THIRD);
  assert.ok(request.requestText.includes("## Files changed by the user (local record)"));
  assert.ok(request.requestText.includes(`- ${BODY(FIRST)} (the body of Reference Intake): version 3, saved by the test driver at `), request.requestText.slice(0, 3000));
  assert.ok(request.requestText.includes(`the version before it is kept at ${stageDirectory(FIRST)}/versions/body.v2.md`));
  const inventory = await readJson<InputInventory>(root, callPaths(request.callId).inputs);
  const entry = inventory.entries.find(item => item.path === BODY(FIRST));
  assert.equal(entry?.sha256, (await import("node:crypto")).createHash("sha256").update("Driver edit.\n").digest("hex"));
});

test("edit parameters are checked together; a file changed since the edit started is not overwritten; nothing is written for a refusal", async t => {
  const { root, engine } = await deliveredTwo(t);
  const before = await snapshotTask(root);
  const refused = await engine.editFile({ path: "stages/09-data_need_check/body.md", content: 7, editor: "robot", baseSha256: "xyz" });
  assert.equal(refused.rejection?.checkId, "operation-input-invalid");
  for (const location of ["edit: path", "edit: content", "edit: editor", "edit: baseSha256"]) assert.ok(refused.rejection!.location.includes(location), location);
  const stale = await engine.editFile({ path: BODY(SECOND), content: "New.\n", baseSha256: "0".repeat(64) });
  assert.equal(stale.rejection?.checkId, "operation-input-invalid");
  assert.match(stale.rejection!.acceptable, /it changed after the edit was started/);
  const after = await snapshotTask(root);
  for (const file of Object.keys(after)) if (file !== "run/events.jsonl") assert.equal(after[file], before[file], file);
  assert.ok(!Object.keys(after).some(file => file.includes("/versions/") && !before[file]));
});

test("a research-note edit is a version file; the next request carries it and names that version", async t => {
  const { root, provider, engine } = await deliveredTwo(t);
  assert.equal((await engine.editFile({ path: NOTE, content: "The user's research note.\n" })).rejection, undefined);
  const records = await readJsonLines<EditRecord>(root, EDITS_PATH);
  assert.deepEqual(records.map(record => record.kind), ["original", "edit"]);
  assert.match(records[0].versionPath!, /^run\/versions\/research-note-02-source_resolution_digest\.md$/, "the version file of the delivery is reused as the original");
  assert.equal(records[1].versionPath, "run/versions/research-note-user-edit-001.md");
  await engine.advance();
  const request = provider.requests.at(-1)!;
  assert.ok(request.requestText.includes("The user's research note."));
  const inventory = await readJson<InputInventory>(root, callPaths(request.callId).inputs);
  assert.equal(inventory.entries.find(item => item.role === "research_note")?.path, "run/versions/research-note-user-edit-001.md");
  assert.ok(request.requestText.includes(`- ${NOTE} (the current research note): version 2, saved by the user at `));
});

test("an external edit is detected only while a request is prepared: opening the task and reads write nothing; then it is kept, registered and said", async t => {
  const { root, provider } = await deliveredTwo(t);
  discardTaskRuntime(root);
  await fs.writeFile(path.join(root, BODY(SECOND)), "Changed in an editor outside the application.\n");
  const before = await snapshotTask(root);
  // Opening the task (restart recovery) and a read of the view: the change is reported, nothing is written.
  const engine = await LightweightEngine.open(root, { provider });
  await engine.getState();
  const view = await editsView(new FileRunStore(root), [FIRST, SECOND]);
  assert.equal(view.find(file => file.path === BODY(SECOND))?.unregisteredChange, true);
  assert.equal(view.find(file => file.path === BODY(FIRST))?.unregisteredChange, false);
  const after = await snapshotTask(root);
  assert.deepEqual(Object.keys(after).sort(), Object.keys(before).sort());
  for (const file of Object.keys(after)) assert.equal(after[file], before[file], `${file} is unchanged by opening and reading`);

  await engine.advance();
  const records = await readJsonLines<EditRecord>(root, EDITS_PATH);
  assert.deepEqual(records.map(record => [record.kind, record.editor, record.path]), [["external_edit", "external", BODY(SECOND)]]);
  assert.equal(await readText(root, records[0].versionPath!), "Changed in an editor outside the application.\n");
  const events = await readJsonLines<RunEvent>(root, "run/events.jsonl");
  assert.equal(events.filter(event => event.kind === "external_edit" && event.class === "user_action").length, 1);
  assert.ok(provider.requests.at(-1)!.requestText.includes(`- ${BODY(SECOND)} (the body of Source Resolution / Source Digest): version 2, changed outside the application, registered at `),
    provider.requests.at(-1)!.requestText.slice(0, 2000));
  // Checked again at the next request: nothing new to register.
  await engine.advance();
  assert.equal((await readJsonLines<EditRecord>(root, EDITS_PATH)).length, 1);
  assert.equal((await readJsonLines<RunEvent>(root, "run/events.jsonl")).filter(event => event.kind === "external_edit").length, 1);
});

test("the (size, mtime) prefilter: a same-size change with the modification time put back is not hashed until size or time differ", async t => {
  const { root, engine } = await deliveredTwo(t);
  const file = path.join(root, BODY(FIRST));
  // A whole-second modification time, which utimes can put back exactly (the file system keeps finer times otherwise).
  const round = new Date(Math.floor(Date.now() / 1000) * 1000 - 60_000);
  await fs.utimes(file, round, round);
  await engine.advance(); // the files are hashed once while this request is prepared
  const stat = await fs.stat(file);
  const text = await fs.readFile(file, "utf8");
  const same = text.replace(/[a-z]/, character => (character === "z" ? "y" : "z"));
  assert.equal(Buffer.byteLength(same), Buffer.byteLength(text));
  await fs.writeFile(file, same);
  await fs.utimes(file, stat.atime, stat.mtime);
  await engine.advance();
  assert.equal((await readJsonLines<EditRecord>(root, EDITS_PATH)).filter(record => record.kind === "external_edit").length, 0, "prefiltered: not hashed");
  const later = new Date(stat.mtime.getTime() + 5_000);
  await fs.utimes(file, later, later);
  await engine.advance();
  assert.equal((await readJsonLines<EditRecord>(root, EDITS_PATH)).filter(record => record.kind === "external_edit").length, 1, "the time differs: hashed and registered");
});

test("a delivery written before M10a (no checksums) gets a baseline at the first check, without an event", async t => {
  const { root, engine } = await deliveredTwo(t);
  const recordPath = `${stageDirectory(FIRST)}/delivery.json`;
  const record = await readJson<DeliveryRecord>(root, recordPath);
  delete record.fileSha256;
  await fs.writeFile(path.join(root, recordPath), `${JSON.stringify(record, null, 2)}\n`);
  await engine.advance();
  const records = await readJsonLines<EditRecord>(root, EDITS_PATH);
  assert.deepEqual(records.map(item => [item.kind, item.path]), [["baseline", BODY(FIRST)]]);
  assert.equal((await readJsonLines<RunEvent>(root, "run/events.jsonl")).filter(event => event.kind === "external_edit").length, 0);
  await fs.writeFile(path.join(root, BODY(FIRST)), "Changed after the baseline.\n");
  await engine.advance();
  assert.deepEqual((await readJsonLines<EditRecord>(root, EDITS_PATH)).map(item => item.kind), ["baseline", "external_edit"]);
});

// M10a review, batch 4 (finding idx 26): M10b continues the M9 task, whose Source deliveries were written by the 0.4.0
// build (no fileSha256; rounds.json without redone). Only the baseline of such a delivery was tested; a user edit of it
// (baseline, then the replaced bytes kept as original, then the edit) and a redo of it were not, here or in the
// cross-version script. Here with a record of exactly that shape; the cross-version (g) does the same on task M.
test("M10a review: a delivery written before M10a (no checksums): a user edit keeps the bytes it replaces (baseline, original, edit), and a redo of it completes and delivers the stage again with checksums; nothing is taken for an outside change (before: only the baseline was tested)", async t => {
  const { root, engine } = await deliveredTwo(t);
  const recordPath = `${stageDirectory(SECOND)}/delivery.json`;
  const record = await readJson<DeliveryRecord>(root, recordPath);
  delete record.fileSha256;
  await fs.writeFile(path.join(root, recordPath), `${JSON.stringify(record, null, 2)}\n`);
  assert.equal((await readJson<{ byStage: Record<string, { redone?: unknown } | undefined> }>(root, "run/rounds.json")).byStage[SECOND]?.redone, undefined, "no redone list, as before M10a");
  const original = await readText(root, BODY(SECOND));

  const saved = await engine.editFile({ path: BODY(SECOND), content: "Edited by the user.\n" });
  assert.equal(saved.edit?.kind, "saved");
  const chain = (await readJsonLines<EditRecord>(root, EDITS_PATH)).filter(item => item.path === BODY(SECOND));
  assert.deepEqual(chain.map(item => [item.kind, item.editor]), [["baseline", null], ["original", "engine"], ["edit", "user"]]);
  assert.equal(chain[1].versionPath, `${stageDirectory(SECOND)}/versions/body.v1.md`);
  assert.equal(await readText(root, chain[1].versionPath!), original, "the bytes the edit replaced are kept");
  assert.equal(await readText(root, BODY(SECOND)), "Edited by the user.\n");

  const redone = await engine.redoStage(SECOND);
  assert.equal(redone.redo?.status, "completed", redone.redo?.detail);
  const intent = await readJson<{ historyDirectory: string; researchNote: { restoreFrom: string } }>(root, "run/redo-intent.json");
  assert.equal(await readText(root, `${intent.historyDirectory}/${BODY(SECOND)}`), "Edited by the user.\n", "the edited delivery is kept as history");
  assert.equal(await readText(root, NOTE), await readText(root, intent.researchNote.restoreFrom));
  assert.equal((await engine.advance()).rejection, undefined);
  assert.deepEqual((await readState(root)).position.delivered, [FIRST, SECOND], "delivered again");
  const again = await readJson<DeliveryRecord>(root, recordPath);
  assert.ok(again.fileSha256?.[BODY(SECOND)], "the delivery made now records its checksums");
  assert.equal((await readJsonLines<EditRecord>(root, EDITS_PATH)).filter(item => item.kind === "external_edit").length, 0);
  assert.equal((await readJsonLines<RunEvent>(root, "run/events.jsonl")).filter(event => event.kind === "external_edit").length, 0);
});

test("a registered edit whose bytes did not reach the file is written when the next request is prepared (never taken for an outside change)", async t => {
  const { root } = await deliveredTwo(t);
  // Crash at the write of the body itself (after the edit record was appended).
  const crash = injector(null, (relative, index) => { if (relative === BODY(FIRST) && index > 0) throw Object.assign(new Error("simulated crash"), { code: "EIO" }); });
  const crashing = new LightweightEngine(root, { store: crashingStore(crash) });
  await assert.rejects(crashing.editFile({ path: BODY(FIRST), content: "Registered, not written.\n" }), /registered and kept as/);
  assert.notEqual(await readText(root, BODY(FIRST)), "Registered, not written.\n");
  const provider = constructed();
  const engine = await restart(root, { provider, store: restartedStore() });
  await engine.advance();
  assert.equal(await readText(root, BODY(FIRST)), "Registered, not written.\n");
  assert.deepEqual((await readJsonLines<EditRecord>(root, EDITS_PATH)).map(record => record.kind), ["original", "edit"]);
  assert.equal((await readJsonLines<RunEvent>(root, "run/events.jsonl")).filter(event => event.kind === "external_edit").length, 0);
  assert.ok(provider.requests.at(-1)!.requestText.includes(`- ${BODY(FIRST)} (the body of Reference Intake): version 2, saved by the user at `));
});

test("injection matrix (M10a): a user edit, every write failed once and crashed; the file and its chain agree afterwards and no outside change is claimed", async t => {
  const { root: base } = await deliveredTwo(t);
  const probeRoot = path.join(path.dirname(base), "probe");
  await fs.cp(base, path.join(probeRoot, path.basename(base)), { recursive: true });
  const probe = injector();
  const recorder = new LightweightEngine(path.join(probeRoot, path.basename(base)), { store: { ...restartedStore(), beforeWrite: probe.hook } });
  assert.equal((await recorder.editFile({ path: BODY(FIRST), content: "Matrix edit.\n" })).edit?.kind, "saved");
  const labels = probe.writes.map(normalizeWrite);
  assert.deepEqual(labels.slice(0, 4), [`write:${stageDirectory(FIRST)}/versions/body.v1.md`, "append:run/edits.jsonl", `write:${stageDirectory(FIRST)}/versions/body.v2.md`, "append:run/edits.jsonl"]);
  for (const [index, label] of labels.entries()) for (const mode of ["fail", "crash"] as const) {
    await t.test(`${mode} before write #${index + 1} (${label})`, async sub => {
      const parent = await fs.mkdtemp(path.join(path.dirname(base), `cell-${index}-${mode}-`));
      const root = path.join(parent, path.basename(base));
      await fs.cp(base, root, { recursive: true });
      sub.after(() => fs.rm(parent, { recursive: true, force: true }));
      const inject = injector({ index, mode });
      const crashing = new LightweightEngine(root, { store: crashingStore(inject) });
      await crashing.editFile({ path: BODY(FIRST), content: "Matrix edit.\n" }).catch(() => undefined);
      const provider = constructed();
      const engine = await restart(root, { provider, store: restartedStore() });
      await engine.advance(); // a request is prepared: a registered edit is completed, nothing is taken for an outside change
      const body = await readText(root, BODY(FIRST));
      const records = await readJsonLines<EditRecord>(root, EDITS_PATH);
      const last = records.filter(record => record.path === BODY(FIRST)).at(-1);
      if (body === "Matrix edit.\n") assert.equal(last?.kind, "edit", "the new bytes are in effect only as a registered edit");
      else if (last) assert.equal(last.sha256, (await import("node:crypto")).createHash("sha256").update(body).digest("hex"), "the chain ends with the bytes in effect");
      assert.equal(records.filter(record => record.kind === "external_edit").length, 0, "no outside change is claimed");
      assert.equal((await readJsonLines<RunEvent>(root, "run/events.jsonl")).filter(event => event.kind === "external_edit").length, 0);
      assert.ok(await exists(root, BODY(FIRST)));
      if (records.some(record => record.kind === "edit")) assert.equal(body, "Matrix edit.\n", "a registered edit is in effect after the next request");
      // The user can save the edit again and it holds.
      await engine.editFile({ path: BODY(FIRST), content: "Matrix edit.\n" });
      assert.equal(await readText(root, BODY(FIRST)), "Matrix edit.\n");
    });
  }
});

// M10a review, batch 1 (finding: a user edit of the research note saved while a call of the stage ran was replaced by
// that stage's delivery, and no later request said so; an edit saved during the delivery was later taken for an outside change).
test("M10a review: the research note cannot be edited while a call of the current stage is open (its delivery would replace the edit unseen); other files can; after the delivery the note edit is saved and said (before: saved, then lost)", async t => {
  const { root } = await newTask(t);
  const gate = deferred<void>();
  let held = false;
  const provider = new ScriptedProvider(async request => {
    if (request.stageId === THIRD && !held) { held = true; await gate.promise; }
    return constructedAnswer(request);
  });
  const engine = await LightweightEngine.open(root, { provider });
  await engine.advance();
  await engine.advance();
  const running = engine.advance();
  await waitFor(() => held);
  const before = await snapshotTask(root);
  const refused = await engine.editFile({ path: NOTE, content: "Edited while the call runs.\n" });
  assert.equal(refused.rejection?.checkId, "operation-input-invalid");
  assert.match(refused.rejection!.value, /while call call-[0-9a-f-]+ of Source Formula Ledger is open/);
  assert.match(refused.rejection!.acceptable, /its delivery replaces the research note, so an edit saved now would be lost; edit it after Source Formula Ledger is delivered, or append to the user goal record/);
  const after = await snapshotTask(root);
  for (const file of Object.keys(after)) if (file !== "run/events.jsonl") assert.equal(after[file], before[file], `${file}: nothing is written for the refusal`);
  assert.equal((await engine.editFile({ path: BODY(FIRST), content: "Body edited while the call runs.\n" })).edit?.kind, "saved", "a delivered stage's body can be edited meanwhile");
  gate.resolve();
  await running;
  assert.equal((await readState(root)).openCall, null);
  assert.equal((await engine.editFile({ path: NOTE, content: "The user's note after the delivery.\n" })).edit?.kind, "saved");
  await engine.advance();
  const request = provider.requests.at(-1)!;
  assert.ok(request.requestText.includes("The user's note after the delivery."));
  assert.ok(request.requestText.includes(`- ${NOTE} (the current research note): version 2, saved by the `));
});

test("M10a review: an edit of the research note arriving while the delivery is applied (no baseSha256) is refused, so it is never registered later as an outside change (before: saved, then taken for an outside change)", async t => {
  const { root } = await deliveredTwo(t);
  const holder: { engine?: LightweightEngine; outcome?: Awaited<ReturnType<LightweightEngine["editFile"]>> } = {};
  // Between the delivery's write of the research note and run/state.json: the registry is rebuilt then.
  const hook = injector(null, async relative => {
    if (relative === "run/registry.json" && !holder.outcome) holder.outcome = await holder.engine!.editFile({ path: NOTE, content: "Test driver edit during the delivery.\n", editor: "test-driver" });
  });
  const provider = constructed();
  const engine = holder.engine = await LightweightEngine.open(root, { provider, store: { beforeWrite: hook.hook } });
  await engine.advance();
  assert.equal(holder.outcome?.rejection?.checkId, "operation-input-invalid");
  await engine.advance();
  assert.equal((await readJsonLines<EditRecord>(root, EDITS_PATH)).filter(record => record.kind === "external_edit").length, 0);
  assert.equal((await readJsonLines<RunEvent>(root, "run/events.jsonl")).filter(event => event.kind === "external_edit").length, 0);
  assert.ok(!provider.requests.at(-1)!.requestText.includes("changed outside the application"));
});

// M10a review, batch 1 (finding: bytes put back outside the application were taken for an edit whose bytes had not been
// written, and the edit was written again over the user's restore).
test("M10a review: an applied edit is recorded; the bytes before it put back outside the application are registered as an outside change and kept, never written over (before: the edit was written again)", async t => {
  const { root, provider, engine } = await deliveredTwo(t);
  const original = await readText(root, BODY(SECOND));
  assert.equal((await engine.editFile({ path: BODY(SECOND), content: "USER EDIT\n" })).edit?.kind, "saved");
  const edit = (await readJsonLines<EditRecord>(root, EDITS_PATH)).at(-1)!;
  assert.deepEqual((await readJsonLines<{ editId: string; path: string }>(root, EDITS_APPLIED_PATH)).map(line => [line.editId, line.path]), [[edit.editId, BODY(SECOND)]]);
  await fs.writeFile(path.join(root, BODY(SECOND)), original); // an editor's undo, a git checkout, a restore from a backup
  const view = (await editsView(new FileRunStore(root), [FIRST, SECOND])).find(file => file.path === BODY(SECOND))!;
  assert.equal(view.unregisteredChange, true, "the page reports a change not registered yet");
  await engine.advance();
  assert.equal(await readText(root, BODY(SECOND)), original, "the restore stands");
  const records = await readJsonLines<EditRecord>(root, EDITS_PATH);
  assert.deepEqual(records.map(record => [record.kind, record.editor]), [["original", "engine"], ["edit", "user"], ["external_edit", "external"]]);
  assert.equal(await readText(root, records[2].versionPath!), original);
  const activity = await readJsonLines<{ detail?: string }>(root, "run/activity.jsonl");
  assert.ok(!activity.some(line => /registered before its bytes were written/.test(line.detail ?? "")));
  assert.ok(provider.requests.at(-1)!.requestText.includes(`- ${BODY(SECOND)} (the body of Source Resolution / Source Digest): version 3, changed outside the application, registered at `));
});

test("M10a review: after the bytes before an applied edit are put back outside the application, an edit started from what the page shows is saved (before: refused, and the old edit written back)", async t => {
  const { root, engine } = await deliveredTwo(t);
  const original = await readText(root, BODY(SECOND));
  await engine.editFile({ path: BODY(SECOND), content: "USER EDIT\n" });
  await fs.writeFile(path.join(root, BODY(SECOND)), original);
  const view = (await editsView(new FileRunStore(root), [FIRST, SECOND])).find(file => file.path === BODY(SECOND))!;
  const saved = await engine.editFile({ path: BODY(SECOND), content: "A new edit from the restored text.\n", baseSha256: view.sha256 });
  assert.equal(saved.rejection, undefined);
  assert.equal(saved.edit?.kind, "saved");
  assert.equal(await readText(root, BODY(SECOND)), "A new edit from the restored text.\n");
  assert.deepEqual((await readJsonLines<EditRecord>(root, EDITS_PATH)).map(record => record.kind), ["original", "edit", "external_edit", "edit"]);
});

// M10a review, batch 3 (finding: the tests edited only stage bodies and the research note, and registered outside changes
// only for a body; a stage file under files/ (R11), an outside change of the research note, and the registration's own
// writes had no test, so a regression there would leave every test green).
test("M10a review: a stage file under files/ is edited like a body; its versions keep the sub-path (versions/files/<path>.v<n>.<ext>) and the next request says so", async t => {
  const { root } = await newTask(t);
  const provider = constructed();
  const engine = await LightweightEngine.open(root, { provider });
  const survey = LIGHTWEIGHT_STAGES[3].id;
  for (let step = 0; step < 4; step++) await engine.advance();
  const file = `${stageDirectory(survey)}/files/stage-4/table.csv`;
  const original = await readText(root, file);
  assert.equal((await engine.editFile({ path: file, content: "x,y\n4,17\n" })).edit?.kind, "saved");
  assert.equal(await readText(root, file), "x,y\n4,17\n");
  assert.equal(await readText(root, `${stageDirectory(survey)}/versions/files/stage-4/table.v1.csv`), original, "the original, under its sub-path");
  assert.equal(await readText(root, `${stageDirectory(survey)}/versions/files/stage-4/table.v2.csv`), "x,y\n4,17\n");
  assert.deepEqual((await readJsonLines<EditRecord>(root, EDITS_PATH)).map(record => [record.kind, record.path, record.version]), [["original", file, 1], ["edit", file, 2]]);
  await engine.advance();
  const request = provider.requests.at(-1)!;
  assert.ok(request.requestText.includes(`- ${file} (a file of ${stageLabel(survey)}): version 2, saved by the user at `), request.requestText.slice(0, 3000));
  assert.ok(request.requestText.includes(`the version before it is kept at ${stageDirectory(survey)}/versions/files/stage-4/table.v1.csv`));
});

test("M10a review: a research note changed outside the application is registered once while a request is prepared, kept as a version and said; a later stage that carries the note on (gives none of its own) does not take it for a change again", async t => {
  const { root } = await newTask(t);
  const provider = constructed();
  const engine = await LightweightEngine.open(root, { provider });
  for (let step = 0; step < 4; step++) await engine.advance(); // stage 5 (Idea Generation) gives no research note of its own
  await fs.writeFile(path.join(root, NOTE), "The research note, changed in an editor outside the application.\n");
  await engine.advance();
  const external = () => readJsonLines<EditRecord>(root, EDITS_PATH).then(records => records.filter(record => record.kind === "external_edit"));
  const events = () => readJsonLines<RunEvent>(root, "run/events.jsonl").then(lines => lines.filter(event => event.kind === "external_edit"));
  assert.deepEqual((await external()).map(record => [record.path, record.editor, record.version, record.versionPath]), [[NOTE, "external", 2, "run/versions/research-note-external-edit-001.md"]]);
  assert.equal(await readText(root, "run/versions/research-note-external-edit-001.md"), "The research note, changed in an editor outside the application.\n");
  assert.equal((await events()).length, 1);
  assert.ok(provider.requests.at(-1)!.requestText.includes(`- ${NOTE} (the current research note): version 2, changed outside the application, registered at `), provider.requests.at(-1)!.requestText.slice(0, 3000));
  assert.ok(provider.requests.at(-1)!.requestText.includes("The research note, changed in an editor outside the application."));
  assert.equal((await readState(root)).position.delivered.length, 5);
  await engine.advance();
  assert.equal((await external()).length, 1, "the note Idea Generation carried on is not a change made outside");
  assert.equal((await events()).length, 1);
});

test("M10a review: the registration of an outside change, a failure or a crash before each of its writes (event, version file, record, activity): after a restart and the next request it is registered once, with one event and the right version bytes", async t => {
  const { root: base } = await deliveredTwo(t);
  const changed = "Changed in an editor outside the application (matrix).\n";
  await fs.writeFile(path.join(base, BODY(SECOND)), changed);
  const copy = async (name: string) => {
    const parent = await fs.mkdtemp(path.join(path.dirname(base), `${name}-`));
    const root = path.join(parent, path.basename(base));
    await fs.cp(base, root, { recursive: true });
    t.after(() => fs.rm(parent, { recursive: true, force: true }));
    return root;
  };
  const probeRoot = await copy("probe");
  const probe = injector();
  await (await restart(probeRoot, { provider: constructed(), store: { ...restartedStore(), beforeWrite: probe.hook } })).advance();
  const labels = probe.writes.map(normalizeWrite);
  const version = `${stageDirectory(SECOND)}/versions/body.v2.md`;
  const targets = ["append:run/events.jsonl", `write:${version}`, "append:run/edits.jsonl", "append:run/activity.jsonl"].map(label => labels.indexOf(label));
  assert.ok(targets.every(index => index >= 0) && targets.every((index, position) => position === 0 || index > targets[position - 1]), labels.join(", "));
  for (const index of targets) for (const mode of ["fail", "crash"] as const) {
    await t.test(`${mode} before write #${index + 1} (${labels[index]})`, async () => {
      const root = await copy(`external-${index}-${mode}`);
      const crashing = new LightweightEngine(root, { provider: constructed(), store: crashingStore(injector({ index, mode })) });
      await crashing.advance().catch(() => undefined);
      const engine = await restart(root, { provider: constructed(), store: restartedStore() });
      // A failed write pauses the run (storage_io; its exit retry prepares the request again); after a crash the run waits.
      const paused = (await readState(root)).machine.kind === "technical_pause";
      const next = paused ? await engine.executeExit("retry") : await engine.advance(); // a request is prepared: the registration is made or completed
      assert.equal(next.rejection, undefined, JSON.stringify(next.rejection));
      assert.notEqual((await readState(root)).machine.kind, "technical_pause", mode === "fail" ? "the retry went on" : "the restart went on");
      const records = (await readJsonLines<EditRecord>(root, EDITS_PATH)).filter(record => record.kind === "external_edit");
      assert.deepEqual(records.map(record => [record.path, record.versionPath]), [[BODY(SECOND), version]], "registered once");
      assert.equal((await readJsonLines<RunEvent>(root, "run/events.jsonl")).filter(event => event.kind === "external_edit").length, 1, "one event");
      assert.equal(await readText(root, version), changed, "the version file holds the changed bytes");
      assert.equal(await readText(root, BODY(SECOND)), changed, "the change stands");
    });
  }
});
