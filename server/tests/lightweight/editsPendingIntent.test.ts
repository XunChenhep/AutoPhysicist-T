// M10a gate K8, fixed in the M10b preparation: a user edit while a redo intent (run/redo-intent.json) or a link intent
// (run/link-intent.json) of the task is pending. The redo is then half done (the research note already restored, the stage
// still listed as delivered), so the edit's own check of the research note compared the restored note with the chain of the
// delivery being redone and registered the redo's restore as an edit made outside the application; the edit was saved into
// that chain and, once the redo completed, taken for an outside edit again. The edit is now refused with the registered
// check operation-input-invalid (nothing written); after the intent is completed the edit is accepted, and no outside edit
// is ever registered.
// M10b preparation review, batch 1: the refusal pointed to Continue, which re-sends the redone stage at once (idx 5; it now
// points to a restart, which sends nothing); a link intent that is read but unusable held every edit back for good, with a
// remedy (Continue or a restart) that never touches it (idx 6; it no longer holds edits back, and a pending one names a
// remedy that exists); a real I/O failure of either read was recorded as a rejection of the user's operation (idx 16; it is
// now the storage failure it is). Constructed tasks, scripted answers.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { EDITS_PATH, type EditRecord } from "../../src/lightweight/edits.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import type { RunEvent } from "../../src/lightweight/events.js";
import { linkBoundaries } from "../../src/lightweight/linkedRun.js";
import { REDO_INTENT_PATH, type RedoIntent } from "../../src/lightweight/redo.js";
import { LIGHTWEIGHT_STAGES, stageDirectory } from "../../src/lightweight/stages.js";
import { FileRunStore, StorageIoError } from "../../src/lightweight/store.js";
import { constructedAnswer } from "./helpers/constructed.js";
import { LW, startHarness } from "./helpers/lightweightHttp.js";
import { ScriptedProvider } from "./helpers/scriptedProvider.js";
import { copyTask, exists, newTask, readJson, readJsonLines, readText, restart } from "./helpers/taskFixture.js";

const [FIRST, SECOND] = LIGHTWEIGHT_STAGES.map(stage => stage.id);
const NOTE = "run/current-research.md";
const BODY = `${stageDirectory(FIRST)}/body.md`;
const LINK_INTENT = "run/link-intent.json";
const MARK = "K8-USER-EDIT-MARK-7f3a";
const constructed = () => new ScriptedProvider(request => constructedAnswer(request));
const outsideEdits = async (root: string) => [
  ...(await readJsonLines<EditRecord>(root, EDITS_PATH).catch(() => [] as EditRecord[])).filter(record => record.kind === "external_edit"),
  ...(await readJsonLines<RunEvent>(root, "run/events.jsonl").catch(() => [] as RunEvent[])).filter(event => event.kind === "external_edit"),
];
const rejectionEvents = async (root: string) => (await readJsonLines<RunEvent>(root, "run/events.jsonl").catch(() => [] as RunEvent[])).filter(event => event.kind === "rejection");
const redoStatus = async (root: string) => (await readJson<RedoIntent>(root, REDO_INTENT_PATH)).status;
const savedEdits = async (root: string) => (await exists(root, EDITS_PATH) ? (await readJsonLines<EditRecord>(root, EDITS_PATH)).filter(record => record.kind === "edit").length : 0);

/** The first two stages delivered, the run set to stop after the second. */
async function twoStagesDelivered(t: TestContext): Promise<string> {
  const { root } = await newTask(t);
  const engine = await LightweightEngine.open(root, { provider: constructed() });
  await engine.setStopBoundary(SECOND);
  await engine.advance();
  await engine.advance();
  return root;
}

/**
 * The redo of the second stage fails once after its point of no return (the revision-record entry, step 5), in a process
 * that has already recovered: its intent stays pending, and this engine's later operations do not fail again.
 */
async function redoLeftPending(root: string, provider: ScriptedProvider): Promise<LightweightEngine> {
  let failed = false;
  const engine = await restart(root, { provider, hooks: { beforeRedoStep: step => { if (step === 6 && !failed) { failed = true; throw new Error("injected failure before step 6"); } } } });
  assert.equal((await engine.redoStage(SECOND)).redo?.status, "pending");
  assert.equal(await redoStatus(root), "pending");
  return engine;
}

/** Makes every read of one task file fail with an operating-system error code until the returned function is called. */
function failReadsOf(t: TestContext, relative: string, code: string): () => void {
  const readFile = fs.readFile;
  const mocked = t.mock.method(fs, "readFile", async (...args: Parameters<typeof fs.readFile>) => {
    if (String(args[0]).replaceAll("\\", "/").endsWith(`/${relative}`)) throw Object.assign(new Error(`${code}: injected, read '${String(args[0])}'`), { code });
    return readFile(...args);
  });
  return () => mocked.mock.restore();
}

test("K8: while a redo intent is pending, a user edit (research note or stage file) is refused with operation-input-invalid and writes nothing; the refusal points to a restart, which completes the redo and sends nothing, after which the edit is saved and the redone stage's request carries it; no outside edit is ever registered (before: saved, and the redo's restore registered as an outside edit; review batch 1 idx 5: the refusal pointed to Continue)", async t => {
  const root = await twoStagesDelivered(t);
  const provider = constructed();
  const failing = await redoLeftPending(root, provider);
  const noteBefore = await readText(root, NOTE);
  const editsBefore = await readText(root, EDITS_PATH);

  const refused = await failing.editFile({ path: NOTE, content: "The user's note while the redo is pending.\n" });
  assert.equal(refused.rejection?.checkId, "operation-input-invalid", JSON.stringify(refused.edit ?? null));
  assert.match(refused.rejection!.value, /redo of .*is pending/);
  // Review batch 1 idx 5: the restart is named as the way to edit before the stage runs again, and Continue's effect is said.
  assert.match(refused.rejection!.acceptable, /restart the application first: its recovery completes or rolls back the redo and sends nothing; then edit/);
  assert.match(refused.rejection!.acceptable, /Continue \(or Resume\) also completes or rolls back the redo, but then goes on at once/);
  assert.doesNotMatch(refused.rejection!.acceptable, /next operation \(Continue, or a restart/);
  assert.equal(refused.edit, undefined);
  const refusedBody = await failing.editFile({ path: BODY, content: "A body edit while the redo is pending.\n", editor: "test-driver" });
  assert.equal(refusedBody.rejection?.checkId, "operation-input-invalid", "every user edit waits for the intent");
  assert.equal(await readText(root, NOTE), noteBefore, "the research note is untouched");
  assert.equal(await readText(root, EDITS_PATH), editsBefore, "nothing is registered");
  assert.deepEqual(await outsideEdits(root), [], "the redo's restore is not taken for an outside edit");

  // The restart the refusal points to completes the redo and sends nothing; the edit is then accepted and reaches the redone stage.
  const sent = provider.count;
  const next = await restart(root, { provider });
  assert.equal(await redoStatus(root), "completed");
  assert.equal(provider.count, sent, "the restart sent nothing");
  const saved = await next.editFile({ path: NOTE, content: `The user's note after the redo. ${MARK}\n` });
  assert.equal(saved.rejection, undefined);
  assert.equal(saved.edit?.kind, "saved");
  assert.equal((await next.advance()).rejection, undefined);
  const redone = provider.requests.slice(sent);
  assert.ok(redone.length >= 1 && redone.every(request => request.stageId === SECOND), JSON.stringify(redone.map(request => request.stageId)));
  assert.ok(redone[0].requestText.includes(MARK), "the redone stage's first request carries the edit");
  assert.deepEqual(await outsideEdits(root), []);
});

test("K8 (review batch 1 idx 5): what the refusal says of Continue holds, and Pause alone leaves the redo pending: Continue in the same process completes the redo and at once sends the redone stage's request, composed with the research note as restored; the linked-run boundary reason no longer names Pause among the operations that complete it (before: \"Continue, Pause or Resume\")", async t => {
  const root = await twoStagesDelivered(t);
  const pausedRoot = await copyTask(t, { root });

  const provider = constructed();
  const engine = await redoLeftPending(root, provider);
  const restored = (await readText(root, NOTE)).trim();
  const sent = provider.count;
  assert.equal((await engine.advance()).rejection, undefined);
  assert.equal(await redoStatus(root), "completed");
  const redone = provider.requests.slice(sent);
  assert.ok(redone.length >= 1 && redone.every(request => request.stageId === SECOND), "Continue sent the redone stage's request at once");
  assert.ok(restored.length > 0 && redone[0].requestText.includes(restored), "composed with the research note as restored");
  assert.equal((await engine.getState()).position?.delivered.at(-1), SECOND, "the redone stage is delivered again before any edit could reach it");

  const pauseProvider = constructed();
  const paused = await redoLeftPending(pausedRoot, pauseProvider);
  await paused.pause();
  assert.equal(await redoStatus(pausedRoot), "pending", "Pause alone does not complete or roll back the redo");
  assert.equal(pauseProvider.count, 0);
  const reason = (await linkBoundaries(new FileRunStore(pausedRoot))).find(boundary => boundary.stageId === SECOND)?.reason ?? "";
  assert.match(reason, /\(Continue or Resume; Pause alone does not\) or at a restart/);
  assert.doesNotMatch(reason, /Continue, Pause or Resume/);
});

test("K8: a link intent of the task that is read and not completed refuses a user edit with operation-input-invalid and writes nothing, naming a remedy that exists; one that is read but unusable (not JSON, no status) does not hold edits back and is named in an activity entry; a completed one does not either (before: all but completed refused, the unusable one for good, with Continue or a restart as the remedy; review batch 1 idx 6)", async t => {
  const { root } = await newTask(t);
  const engine = await LightweightEngine.open(root, { provider: constructed() });
  await engine.setStopBoundary(FIRST);
  await engine.advance();
  const store = new FileRunStore(root);
  const intent = { schemaVersion: 1, linkId: "00000000-0000-4000-8000-000000000000", status: "pending", taskId: "lw-00000000-0000-4000-8000-000000000001",
    originTaskId: "lw-00000000-0000-4000-8000-000000000002", boundaryStageId: FIRST, requestedAt: new Date().toISOString() };

  // Read but unusable: the application completes the intent before the task directory appears, so it cannot be pending.
  const limitations = async () => (await readJsonLines<{ kind: string; detail: string }>(root, "run/activity.jsonl")).filter(entry => entry.kind === "limitation" && entry.detail.startsWith(LINK_INTENT));
  for (const [content, what] of [["{ not json", /cannot be used \(/], ["42\n", /is not a record with a status/], [JSON.stringify({ ...intent, status: undefined }), /is not a record with a status/]] as const) {
    await store.writeText(LINK_INTENT, content);
    const before = (await limitations()).length;
    const saved = await engine.editFile({ path: NOTE, content: `The user's note with an unusable link intent ${JSON.stringify(content)}.\n` });
    assert.equal(saved.rejection, undefined, `${content}: an unusable intent cannot be pending`);
    assert.equal(saved.edit?.kind, "saved");
    const added = (await limitations()).slice(before);
    assert.equal(added.length, 1, `${content}: one activity entry names the file`);
    assert.match(added[0].detail, what);
    assert.match(added[0].detail, /cannot be pending, and it does not hold user edits back/);
  }

  // A pending intent in a task directory cannot come from the application (it completes the intent before the task appears); written here by hand.
  await store.writeJson(LINK_INTENT, intent);
  const noteBefore = await readText(root, NOTE);
  const editsBefore = await savedEdits(root);
  const refused = await engine.editFile({ path: NOTE, content: "The user's note while the link intent is pending.\n" });
  assert.equal(refused.rejection?.checkId, "operation-input-invalid");
  assert.match(refused.rejection!.value, /link intent .*"pending" \(not completed\)/);
  assert.match(refused.rejection!.acceptable, /no operation of the application completes it \(neither Continue nor a restart\): create the linked run again from its origin task/);
  assert.doesNotMatch(refused.rejection!.acceptable, /next operation \(Continue, or a restart/);
  assert.equal(await readText(root, NOTE), noteBefore);
  assert.equal(await savedEdits(root), editsBefore);

  await store.writeJson(LINK_INTENT, { ...intent, status: "completed", completedAt: new Date().toISOString() });
  const saved = await engine.editFile({ path: NOTE, content: "The user's note after the link intent completed.\n" });
  assert.equal(saved.rejection, undefined);
  assert.equal(saved.edit?.kind, "saved");
});

test("K8 (review batch 1 idx 16): an intent read that fails with an operating-system error (EIO, EBUSY), or a redo intent that is not JSON, is the storage failure it is: the edit throws StorageIoError (the route answers 500 storage_io), writes nothing and records no rejection of the user's operation (before: rejected as operation-input-invalid, class user_action); readable again, the edit is saved", async t => {
  const { root } = await newTask(t);
  const engine = await LightweightEngine.open(root, { provider: constructed() });
  await engine.setStopBoundary(FIRST);
  await engine.advance();
  const store = new FileRunStore(root);
  // Both records exist, so their reads reach the file system.
  const completedRedo = { schemaVersion: 1, redoId: "redo-00000000-0000-4000-8000-000000000000", stageId: FIRST, status: "completed" };
  await store.writeJson(REDO_INTENT_PATH, completedRedo);
  await store.writeJson(LINK_INTENT, { schemaVersion: 1, status: "completed" });
  const noteBefore = await readText(root, NOTE);
  const rejectionsBefore = (await rejectionEvents(root)).length;

  for (const [relative, code] of [[REDO_INTENT_PATH, "EIO"], [REDO_INTENT_PATH, "EBUSY"], [LINK_INTENT, "EIO"]] as const) {
    const restore = failReadsOf(t, relative, code);
    try {
      await assert.rejects(engine.editFile({ path: NOTE, content: `An edit while ${relative} cannot be read (${code}).\n` }),
        (error: unknown) => error instanceof StorageIoError && error.code === code && error.relativePath === relative, `${relative} ${code}`);
    } finally { restore(); }
  }
  await store.writeText(REDO_INTENT_PATH, "{ not json");
  await assert.rejects(engine.editFile({ path: NOTE, content: "An edit while the redo intent is not JSON.\n" }),
    (error: unknown) => error instanceof StorageIoError && error.relativePath === REDO_INTENT_PATH, "a redo intent that is not JSON");
  assert.equal(await readText(root, NOTE), noteBefore, "nothing is written");
  assert.equal(await savedEdits(root), 0);
  assert.equal((await rejectionEvents(root)).length, rejectionsBefore, "no rejection of the user's operation is recorded");

  await store.writeJson(REDO_INTENT_PATH, completedRedo);
  const saved = await engine.editFile({ path: NOTE, content: "The user's note once the intents can be read.\n" });
  assert.equal(saved.rejection, undefined);
  assert.equal(saved.edit?.kind, "saved");
});

test("K8 (review batch 1 idx 16) over HTTP: POST edits while the task's redo intent cannot be read answers 500 storage_io and writes no rejection event (before: 409 operation-input-invalid, class user_action)", async t => {
  const h = await startHarness(t);
  const taskId = (await h.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string;
  const root = path.join(h.appData, "lightweight", "tasks", taskId);
  await fs.writeFile(path.join(root, ...REDO_INTENT_PATH.split("/")), "{ not json");
  const rejectionsBefore = (await rejectionEvents(root)).length;
  const answer = await h.call("POST", `${LW}/tasks/${taskId}/edits`, { path: NOTE, content: "An edit while the redo intent cannot be read.\n" });
  assert.equal(answer.status, 500, JSON.stringify(answer.body));
  assert.equal(answer.body.cause, "storage_io");
  assert.match(answer.body.error, /run\/redo-intent\.json/);
  assert.equal((await rejectionEvents(root)).length, rejectionsBefore);
  assert.equal(await savedEdits(root), 0);
});
