// M5 legacy read-only layer (review fixes), on the actual legacy routers over HTTP (127.0.0.1:0) with a
// temporary legacy data root: legacy drafts and ids without a legacy session, the overlay's
// compare-and-set under concurrency and across processes, the author snapshot of a legacy manuscript
// reading version over both presentation roots, the legacy presentation guards across both roots with
// the real services, and the read-only guard's place before the JSON parser. Presentations compile with
// an injected compiler; no model call, no network. Nothing in server/src/v4 is changed (freeze.test.ts).
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { MODEL_CAPACITY_HTTP_JSON_BYTES } from "../../../shared/model-capacity.mjs";
import { createLegacyPresentationService } from "../../src/lightweight/legacy/presentations.js";
import { LEGACY_ACCEPTABLE, LEGACY_DRAFT_ACCEPTABLE } from "../../src/lightweight/legacy/readOnlyGuard.js";
import { mockStageSuccess } from "../../src/v4/mockProvider.js";
import type { V4PresentationCompiler } from "../../src/v4/presentation.js";
import type { V4Session } from "../../src/v4/types.js";
import { flowFor, legacyApp, legacyFixture, manifest, manualProvider, overlayLines, sourcePackage } from "./helpers/legacyApp.js";
import { listen, oversizedJsonBody, rawRequest, request } from "./helpers/lightweightHttp.js";

// Fake PDF bytes test the attempt mechanics only, never PDF appearance.
const fakePdf = Buffer.from(`%PDF-1.7\n% LEGACY WRITES TEST BYTES, NOT A VISUAL QA ARTIFACT\n${" ".repeat(600)}\n%%EOF\n`);
const author = (name: string) => ({ id: "legacy-author-1", name, affiliation: "Synthetic Institute", address: "Synthetic address", email: "legacy.author@example.invalid", orcid: "", fund: "" });
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const within = (root: string, file: string) => path.resolve(file).startsWith(`${path.resolve(root)}${path.sep}`);

test("legacy drafts are only listed: a draft write is refused naming what a draft allows; the batch archive archives only legacy sessions that exist and are idle, and lists every other id as not archived", async t => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  const legacy = await legacyFixture(t, { provider: { mode: "simulation", complete: async input => { await held; return JSON.stringify(mockStageSuccess(input)); } } });
  const plain = await listen(t, legacyApp(legacy, null));
  // Legacy data made before the flag: a draft (no session), an idle session, and a session whose request is in flight.
  const draftId = (await request(plain.base, "POST", "/api/v4/workspace/projects", {})).body.draft.id as string;
  const idleId = (await request(plain.base, "POST", "/api/v4/manual-research/sessions", { mode: "simulation", sourcePackage, manualProvider })).body.id as string;
  const running = await legacy.controller.create({ seed: { simulation: true, source: "legacy writes test, no real paper" } });
  const inFlight = legacy.controller.command(running.id, { requestId: "held", action: "continue" });
  try {
    for (let wait = 0; !(await legacy.controller.read(running.id))?.activeAttemptId; wait++) { assert.ok(wait < 300, "the held request became active"); await pause(10); }
    const deadId = "v4-00000000-0000-4000-8000-00000000dead", malformedId = "v4-a.b";
    const flow = flowFor(legacy);
    t.after(() => flow.dispose());
    const guarded = await listen(t, legacyApp(legacy, flow));
    const v4Root = path.join(legacy.appData, "v4");
    // The held request's own files are the legacy controller's (a request started before the flag); every other legacy file is compared.
    const legacyFiles = async () => Object.fromEntries(Object.entries(await manifest(v4Root)).filter(([file]) => !file.includes(running.id)));
    const before = await legacyFiles();

    // A draft write is refused, and the refusal names what a draft allows: it is only listed (no rename, no archive).
    for (const [method, url, body] of [["PATCH", `/api/v4/workspace/projects/${draftId}`, { title: "Renamed draft" }],
      ["PATCH", `/api/v4/workspace/projects/${draftId}`, { archived: true }], ["POST", "/api/v4/workspace/projects", {}]] as const) {
      const answer = await request(guarded.base, method, url, body);
      assert.equal(answer.status, 409, `${method} ${url}`);
      assert.equal(answer.body.code, "legacy_task_read_only");
      assert.equal(answer.body.rejection.acceptable, LEGACY_DRAFT_ACCEPTABLE);
      assert.doesNotMatch(answer.body.rejection.acceptable, /rename, archive/);
      assert.match(answer.body.message, /A legacy task with a session can be opened/);
      assert.match(answer.body.message, /A legacy draft without a session is only listed\./);
    }
    // A write to a legacy task with a session names what such a task allows (rename, archive, PDF, linked run).
    const sessionWrite = await request(guarded.base, "POST", `/api/v4/workspace/projects/${idleId}/action`, { action: "continue" });
    assert.equal(sessionWrite.status, 409);
    assert.equal(sessionWrite.body.rejection.acceptable, LEGACY_ACCEPTABLE);
    // The overlay routes need a legacy session: a draft has none (the legacy answer, 404), and an active session is not archived (409).
    assert.equal((await request(guarded.base, "PATCH", `/api/v4/workspace/metadata/${draftId}`, { title: "x", expectedRevision: 0 })).status, 404);
    assert.equal((await request(guarded.base, "POST", "/api/v4/workspace/archive", { sessionIds: [draftId], archived: true, expectedRevision: 0 })).status, 404);
    assert.equal((await request(guarded.base, "POST", "/api/v4/workspace/archive", { sessionIds: [running.id], archived: true, expectedRevision: 0 })).status, 409);

    // The batch archive (the legacy Delete All): only the idle legacy session is archived; every other id is listed with its reason.
    const batch = await request(guarded.base, "DELETE", "/api/v4/lightweight/tasks", { taskIds: [draftId, idleId, deadId, running.id, malformedId] });
    assert.equal(batch.status, 200, JSON.stringify(batch.body));
    assert.deepEqual(batch.body.archived, { lightweight: [], legacy: [idleId] });
    assert.deepEqual([...batch.body.notArchived].sort(), [draftId, deadId, running.id, malformedId].sort());
    const reason = (id: string) => String(batch.body.notArchivedReasons.find((item: { id: string }) => item.id === id)?.reason);
    assert.match(reason(draftId), /no legacy session with this id/);
    assert.match(reason(deadId), /no legacy session with this id/);
    assert.match(reason(running.id), /active request/);
    assert.match(reason(malformedId), /not a legacy session id/);
    assert.deepEqual((await overlayLines(legacy.appData)).map(entry => [entry.action, entry.sessionIds]), [["archive", [idleId]]], "the overlay records only what was archived");
    const merged = (await request(guarded.base, "GET", "/api/v4/workspace/metadata")).body;
    assert.deepEqual(merged.items.map((item: { sessionId: string; archived: boolean }) => [item.sessionId, item.archived]), [[idleId, true]], "no metadata item for a draft or an unknown id");
    // The draft is still listed as it was.
    const listed = (await request(guarded.base, "GET", "/api/v4/workspace/projects")).body.drafts as Array<{ id: string; archived: boolean }>;
    assert.deepEqual(listed.filter(item => item.id === draftId).map(item => item.archived), [false]);
    assert.deepEqual(await legacyFiles(), before, "no legacy file was written");
  } finally {
    release();
    await inFlight.catch(() => undefined);
  }
});

test("a verified legacy draft can be archived and restored through the overlay without editing its frozen journal", async t => {
  const legacy = await legacyFixture(t);
  const plain = await listen(t, legacyApp(legacy, null));
  const draftId = (await request(plain.base, "POST", "/api/v4/workspace/projects", {})).body.draft.id as string;
  const missingId = "v4-00000000-0000-4000-8000-00000000dead";
  const v4Root = path.join(legacy.appData, "v4");
  const before = await manifest(v4Root);
  const flow = flowFor(legacy, { readLegacyDraft: async id => Boolean(await legacy.runtime.options.projects.read(id)) });
  t.after(() => flow.dispose());
  const guarded = await listen(t, legacyApp(legacy, flow));

  const batch = await request(guarded.base, "DELETE", "/api/v4/lightweight/tasks", { taskIds: [draftId, missingId] });
  assert.equal(batch.status, 200, JSON.stringify(batch.body));
  assert.deepEqual(batch.body.archived, { lightweight: [], legacy: [draftId] });
  assert.deepEqual(batch.body.notArchived, [missingId]);
  assert.deepEqual((await overlayLines(legacy.appData)).map(entry => [entry.action, entry.sessionIds]), [["archive", [draftId]]]);

  const metadata = () => request(guarded.base, "GET", "/api/v4/workspace/metadata");
  const archived = (await metadata()).body;
  assert.equal(archived.items.find((item: { sessionId: string }) => item.sessionId === draftId).archived, true);
  const restore = await request(guarded.base, "POST", "/api/v4/workspace/archive", { sessionIds: [draftId], archived: false, expectedRevision: archived.revision });
  assert.equal(restore.status, 200, JSON.stringify(restore.body));
  assert.equal(restore.body.items.find((item: { sessionId: string }) => item.sessionId === draftId).archived, false);
  const archive = await request(guarded.base, "POST", "/api/v4/workspace/archive", { sessionIds: [draftId], archived: true, expectedRevision: restore.body.revision });
  assert.equal(archive.status, 200, JSON.stringify(archive.body));
  assert.deepEqual((await overlayLines(legacy.appData)).map(entry => [entry.action, entry.sessionIds]), [["archive", [draftId]], ["restore", [draftId]], ["archive", [draftId]]]);
  assert.deepEqual(await manifest(v4Root), before);
});

test("the batch archive answers 200 when a legacy session cannot be read or an id is longer than the legacy store accepts: those ids are listed as not archived with the reason, the lightweight task and the idle legacy session of the same batch are listed as archived", async t => {
  const legacy = await legacyFixture(t);
  const plain = await listen(t, legacyApp(legacy, null));
  const idleId = (await request(plain.base, "POST", "/api/v4/manual-research/sessions", { mode: "simulation", sourcePackage, manualProvider })).body.id as string;
  const broken = await legacy.controller.create({ seed: { simulation: true, source: "legacy writes test, a session damaged from outside" } });
  // An id the legacy session store refuses (more than 128 characters): the legacy archive answers it as an input error.
  const longId = `v4-${"a".repeat(140)}`;
  const legacyLong = await request(plain.base, "POST", "/api/v4/workspace/archive", { sessionIds: [longId], archived: true, expectedRevision: 0 });
  // The session's largest snapshot file is damaged from outside: reading the session fails its integrity check.
  const sessionDirectory = path.join(legacy.appData, "v4", "sessions", broken.id);
  let largest = "", size = -1;
  for (const entry of await fs.readdir(sessionDirectory, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = path.join(entry.parentPath, entry.name), bytes = (await fs.stat(file)).size;
    if (bytes > size) { largest = file; size = bytes; }
  }
  const original = await fs.readFile(largest, "utf8");
  assert.match(original, /"source"/);
  await fs.writeFile(largest, original.replace(/"source"/, "\"sourcX\""));
  await assert.rejects(legacy.controller.read(broken.id), "the damaged session cannot be read");

  const flow = flowFor(legacy);
  t.after(() => flow.dispose());
  const guarded = await listen(t, legacyApp(legacy, flow));
  const taskId = (await request(guarded.base, "POST", "/api/v4/lightweight/tasks", { title: "Batch archive with unreadable legacy ids" })).body.task.taskId as string;
  const batch = await request(guarded.base, "DELETE", "/api/v4/lightweight/tasks", { taskIds: [taskId, broken.id, longId, idleId] });
  assert.equal(batch.status, 200, JSON.stringify(batch.body));
  assert.deepEqual(batch.body.archived, { lightweight: [taskId], legacy: [idleId] });
  assert.deepEqual([...batch.body.notArchived].sort(), [broken.id, longId].sort());
  const reason = (id: string) => String(batch.body.notArchivedReasons.find((item: { id: string }) => item.id === id)?.reason);
  assert.match(reason(broken.id), /the legacy session could not be read \(.+\); it is not archived/);
  assert.match(reason(longId), /not a legacy session id/);
  assert.equal((await request(guarded.base, "GET", `/api/v4/lightweight/tasks/${taskId}`)).body.task.archived, true, "the answer lists what was archived");
  assert.deepEqual((await overlayLines(legacy.appData)).map(entry => [entry.action, entry.sessionIds]), [["archive", [idleId]]], "the overlay records only what was archived");
  // The overlay's legacy archive answers an over-long id as the legacy store does (the same status and message), without reading a session.
  const overlayLong = await request(guarded.base, "POST", "/api/v4/workspace/archive", { sessionIds: [longId], archived: true, expectedRevision: 1 });
  assert.deepEqual([overlayLong.status, overlayLong.body.error], [legacyLong.status, legacyLong.body.error]);
  assert.equal(legacyLong.status, 400);
});

test("the batch archive answers 200 when the legacy archive itself fails: the legacy ids are listed as not archived with the failure, the lightweight tasks archived before are listed as archived", async t => {
  const legacy = await legacyFixture(t);
  const plain = await listen(t, legacyApp(legacy, null));
  const idleId = (await request(plain.base, "POST", "/api/v4/manual-research/sessions", { mode: "simulation", sourcePackage, manualProvider })).body.id as string;
  const flow = flowFor(legacy);
  t.after(() => flow.dispose());
  const guarded = await listen(t, legacyApp(legacy, flow));
  const taskId = (await request(guarded.base, "POST", "/api/v4/lightweight/tasks", { title: "Batch archive with a failing overlay" })).body.task.taskId as string;
  // The overlay file cannot be written: its path is taken by a directory.
  await fs.mkdir(path.join(legacy.appData, "lightweight", "legacy", "overlay.jsonl"), { recursive: true });
  const batch = await request(guarded.base, "DELETE", "/api/v4/lightweight/tasks", { taskIds: [taskId, idleId] });
  assert.equal(batch.status, 200, JSON.stringify(batch.body));
  assert.deepEqual(batch.body.archived, { lightweight: [taskId], legacy: [] });
  assert.deepEqual(batch.body.notArchived, [idleId]);
  assert.match(String(batch.body.notArchivedReasons[0].reason), /the legacy archive failed \(.+\); it is not archived/);
  assert.equal((await request(guarded.base, "GET", `/api/v4/lightweight/tasks/${taskId}`)).body.task.archived, true);
});

test("legacy metadata compare-and-set holds under concurrency: of two edits (or an archive and a restore) with the same expected revision exactly one is saved and the other answers 409; while another process holds the overlay, 409 and nothing appended", async t => {
  const legacy = await legacyFixture(t);
  const plain = await listen(t, legacyApp(legacy, null));
  const sessionId = (await request(plain.base, "POST", "/api/v4/manual-research/sessions", { mode: "simulation", sourcePackage, manualProvider })).body.id as string;
  const flow = flowFor(legacy);
  t.after(() => flow.dispose());
  const guarded = await listen(t, legacyApp(legacy, flow));
  const snapshot = async () => (await request(guarded.base, "GET", "/api/v4/workspace/metadata")).body;
  const edit = (title: string, expectedRevision: number) => request(guarded.base, "PATCH", `/api/v4/workspace/metadata/${sessionId}`, { title, expectedRevision });
  for (let round = 0; round < 6; round++) {
    const expectedRevision = (await snapshot()).revision as number;
    const answers = await Promise.all(["A", "B"].map(tab => edit(`Tab ${tab} ${round}`, expectedRevision)));
    assert.deepEqual(answers.map(answer => answer.status).sort(), [200, 409], `round ${round}: one edit is saved, the other refused`);
    const saved = answers.find(answer => answer.status === 200)!, refused = answers.find(answer => answer.status === 409)!;
    assert.match(refused.body.error, /changed/);
    const after = await snapshot();
    assert.equal(after.revision, expectedRevision + 1, "one line appended");
    assert.equal(after.items.find((item: { sessionId: string }) => item.sessionId === sessionId).title, saved.body.items.find((item: { sessionId: string }) => item.sessionId === sessionId).title);
  }
  for (let round = 0; round < 4; round++) {
    const expectedRevision = (await snapshot()).revision as number;
    const answers = await Promise.all([true, false].map(archived => request(guarded.base, "POST", "/api/v4/workspace/archive", { sessionIds: [sessionId], archived, expectedRevision })));
    assert.deepEqual(answers.map(answer => answer.status).sort(), [200, 409], `archive round ${round}`);
    assert.equal((await snapshot()).revision, expectedRevision + 1);
  }
  assert.equal((await overlayLines(legacy.appData)).length, 10);

  // Another process holds the overlay's lock file (a live process id): the edit and the batch archive are refused and append nothing; the lock is left alone.
  const lock = path.join(legacy.appData, "lightweight", "legacy", ".engine-lock");
  const record = JSON.stringify({ pid: process.ppid, nonce: randomUUID() });
  assert.notEqual(process.ppid, process.pid);
  await fs.writeFile(lock, record);
  const busy = await edit("While another process writes", (await snapshot()).revision);
  assert.equal(busy.status, 409);
  assert.match(busy.body.error, /concurrently/);
  const batch = await request(guarded.base, "DELETE", "/api/v4/lightweight/tasks", { taskIds: [sessionId] });
  assert.deepEqual([batch.body.archived.legacy, batch.body.notArchived], [[], [sessionId]]);
  assert.match(batch.body.notArchivedReasons[0].reason, /another process/);
  assert.equal((await overlayLines(legacy.appData)).length, 10);
  assert.equal(await fs.readFile(lock, "utf8"), record);
  await fs.rm(lock);
  assert.equal((await edit("After the other process", (await snapshot()).revision)).status, 200);
  assert.equal((await overlayLines(legacy.appData)).length, 11);
});

/** The manuscript of the legacy manuscript presentation tests (tests/v4ManuscriptArticlePresentation.test.ts), accepted in a synthetic session. */
function manuscriptSession(initial: V4Session): V4Session {
  const canonical = (value: unknown): string => Array.isArray(value) ? `[${value.map(canonical).join(",")}]`
    : value && typeof value === "object" ? `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(",")}}`
      : JSON.stringify(value) ?? "null";
  const manuscript = { title: "Bounded analytical study", abstract: String.raw`We retain the accepted relation \(x=\frac{1}{2}\).`,
    sections: [{ id: "s1", heading: "Introduction", text: "Complete introduction paragraph.", claimIds: ["c0"], evidenceIds: ["e0"] },
      { id: "s2", heading: "Results", text: String.raw`The derived relation is $q=2r$.`, claimIds: ["c1"], evidenceIds: ["e1"] }],
    bibliography: [{ id: "b1", citation: "Source Writer, Recorded source title (2020).", evidenceArtifactId: "internal-bibliography-evidence", locator: "/text" }],
    figureTableReferences: [], summary: "Internal summary.", limitations: ["Accepted limitation remains visible."], scopeChanges: [], retainedClaimIds: ["c1"] };
  const session = structuredClone(initial);
  session.stageProtocolId = "manual-research-v1";
  for (const [stageId, value] of [["manuscript_draft", manuscript], ["final_report", { outcome: "manuscript_candidate", report: "Accepted final report text.", publicationReady: false }]] as const) {
    const id = `${stageId}:${stageId}`;
    session.artifacts.push({ id, kind: stageId, stageId, content: value, sha256: createHash("sha256").update(canonical(value)).digest("hex"), author: "externally_supplied" });
    session.stages[stageId].status = "accepted";
    session.stages[stageId].acceptedArtifactIds = [id];
  }
  return session;
}

test("legacy manuscript reading version: after Save Authors in the overlay the frozen PDF is an earlier recipe; Generate PDF makes the current one under app-data/lightweight/legacy with the merged authors; one view is current", async t => {
  let manuscript: V4Session | null = null;
  let compiles = 0;
  const compiler: V4PresentationCompiler = async () => { compiles++; return { pdf: fakePdf, log: "Injected compile." }; };
  const legacy = await legacyFixture(t, { compiler,
    readPresentationSession: async id => (manuscript && id === manuscript.id ? structuredClone(manuscript) : legacy.controller.read(id)) });
  manuscript = manuscriptSession(await legacy.controller.create({ seed: { syntheticPresentationFixtureOnly: true } }));
  const sessionId = manuscript.id;
  const url = `/api/v4/sessions/${sessionId}/presentations/manuscript_draft`;
  const metadataUrl = `/api/v4/workspace/metadata/${sessionId}`;
  // Before the flag: Save Authors in the legacy journal, then a PDF with those authors.
  const plain = await listen(t, legacyApp(legacy, null));
  assert.equal((await request(plain.base, "PATCH", metadataUrl, { authors: [author("Frozen Author")], expectedRevision: 0 })).status, 200);
  const first = (await request(plain.base, "POST", url, { requestId: "first" })).body;
  assert.deepEqual([first.status, first.isCurrentRecipe], ["succeeded", true]);

  const flow = flowFor(legacy);
  t.after(() => flow.dispose());
  const guarded = await listen(t, legacyApp(legacy, flow));
  const v4Root = path.join(legacy.appData, "v4");
  const before = await manifest(v4Root);
  const views = async () => ((await request(guarded.base, "GET", url)).body as Array<{ attemptId: string; isCurrentRecipe: boolean }>).map(view => [view.attemptId, view.isCurrentRecipe]);
  assert.deepEqual(await views(), [[first.attemptId, true]], "the authors are unchanged: the frozen PDF is the current recipe");

  // Save Authors goes to the overlay; the frozen PDF was made for the earlier authors, so the interface offers Generate PDF.
  assert.equal((await request(guarded.base, "PATCH", metadataUrl, { authors: [author("Overlay Author")], expectedRevision: 1 })).status, 200);
  assert.deepEqual(await views(), [[first.attemptId, false]], "the frozen root is read with the merged authors");
  // The frozen request id is bound to the earlier recipe: 409, as the legacy service answers after an author change.
  const replay = await request(guarded.base, "POST", url, { requestId: "first" });
  assert.equal(replay.status, 409);
  assert.match(replay.body.error, /already bound/);
  const second = (await request(guarded.base, "POST", url, { requestId: "second" })).body;
  assert.deepEqual([second.status, second.isCurrentRecipe, second.attemptNumber, second.authorSnapshot.map((entry: { name: string }) => entry.name)],
    ["succeeded", true, 1, ["Overlay Author"]]);
  assert.deepEqual(await views(), [[first.attemptId, false], [second.attemptId, true]], "exactly one view is the current recipe");
  const tex = async (attemptId: string) => (await request(guarded.base, "GET", `${url}/${attemptId}/tex`)).raw.toString("utf8");
  assert.match(await tex(first.attemptId), /Frozen Author/);
  assert.match(await tex(second.attemptId), /Overlay Author/);
  assert.ok(within(path.join(legacy.appData, "lightweight", "legacy", "presentations"), (await request(guarded.base, "GET", `${url}/${second.attemptId}/pdf/location`)).body.absolutePath));
  assert.ok(within(path.join(v4Root, "presentations"), (await request(guarded.base, "GET", `${url}/${first.attemptId}/pdf/location`)).body.absolutePath));
  // The current recipe has its successful presentation: no further attempt.
  assert.equal((await request(guarded.base, "POST", url, { requestId: "third", retry: true })).status, 409);
  // Back to the frozen authors: the frozen PDF is current again and is not generated a second time.
  assert.equal((await request(guarded.base, "PATCH", metadataUrl, { authors: [author("Frozen Author")], expectedRevision: 2 })).status, 200);
  assert.deepEqual((await views()).map(([, current]) => current), [true, false]);
  const again = await request(guarded.base, "POST", url, { requestId: "fourth", retry: true });
  assert.equal(again.status, 409);
  assert.match(again.body.error, /successful immutable presentation/);
  assert.equal(compiles, 2, "one compile before the flag, one after");
  assert.deepEqual(await manifest(v4Root), before, "nothing was written under app-data/v4");
});

test("legacy generate-PDF through the real services: the legacy guards hold across both roots (a frozen request id replays, a success is not generated again, retry:true after earlier attempts, three attempts over both roots); new attempts go to app-data/lightweight/legacy/presentations; both roots are listed and open", async t => {
  let failing = false, compiles = 0;
  const compiler: V4PresentationCompiler = async () => { compiles++; return failing ? { log: "Injected compile failure." } : { pdf: fakePdf, log: "Injected compile." }; };
  const legacy = await legacyFixture(t, { compiler, provider: { mode: "simulation", complete: async input => JSON.stringify(mockStageSuccess(input)) } });
  let session = await legacy.controller.create({ seed: { simulation: true, source: "legacy writes test, no real paper" } });
  for (let index = 0; index < 3; index++) session = await legacy.controller.command(session.id, { requestId: `accept-${index}`, action: "continue" });
  const plain = await listen(t, legacyApp(legacy, null));
  const base = `/api/v4/sessions/${session.id}/presentations`;
  const post = (server: string, stageId: string, body: Record<string, unknown>) => request(server, "POST", `${base}/${stageId}`, body);
  // Before the flag: the digest succeeded, the ledger failed once, reference intake failed twice.
  const digest = (await post(plain.base, "source_resolution_digest", { requestId: "digest-1" })).body;
  assert.equal(digest.status, "succeeded");
  failing = true;
  const ledger = (await post(plain.base, "source_formula_ledger", { requestId: "ledger-1" })).body;
  assert.equal(ledger.status, "failed");
  assert.equal((await post(plain.base, "reference_intake", { requestId: "intake-1" })).body.status, "failed");
  assert.equal((await post(plain.base, "reference_intake", { requestId: "intake-2", retry: true })).body.status, "failed");
  failing = false;
  assert.equal(compiles, 4);

  const flow = flowFor(legacy);
  t.after(() => flow.dispose());
  const guarded = await listen(t, legacyApp(legacy, flow));
  const v4Root = path.join(legacy.appData, "v4"), newRoot = path.join(legacy.appData, "lightweight", "legacy", "presentations");
  const before = await manifest(v4Root);
  // Digest: the frozen request id answers its receipt without compiling; a new request is refused (a success exists).
  const replayed = await post(guarded.base, "source_resolution_digest", { requestId: "digest-1" });
  assert.deepEqual([replayed.status, replayed.body.attemptId, replayed.body.status], [200, digest.attemptId, "succeeded"]);
  const refused = await post(guarded.base, "source_resolution_digest", { requestId: "digest-2", retry: true });
  assert.equal(refused.status, 409);
  assert.match(refused.body.error, /successful immutable presentation/);
  // Ledger: the frozen failure replays; a new attempt needs retry:true; it goes to the new root, replays there, and after its success there is no further attempt.
  const ledgerReplay = await post(guarded.base, "source_formula_ledger", { requestId: "ledger-1" });
  assert.deepEqual([ledgerReplay.status, ledgerReplay.body.attemptId, ledgerReplay.body.status], [200, ledger.attemptId, "failed"]);
  const noRetry = await post(guarded.base, "source_formula_ledger", { requestId: "ledger-2" });
  assert.equal(noRetry.status, 409);
  assert.match(noRetry.body.error, /retry:true/);
  const made = (await post(guarded.base, "source_formula_ledger", { requestId: "ledger-2", retry: true })).body;
  assert.equal(made.status, "succeeded", JSON.stringify(made));
  assert.equal((await post(guarded.base, "source_formula_ledger", { requestId: "ledger-2", retry: true })).body.attemptId, made.attemptId, "the new root's request id replays");
  assert.equal((await post(guarded.base, "source_formula_ledger", { requestId: "ledger-3", retry: true })).status, 409);
  // Reference intake: two frozen failures leave one attempt; it fails; a fourth is refused (three over both roots).
  failing = true;
  const third = await post(guarded.base, "reference_intake", { requestId: "intake-3", retry: true });
  assert.deepEqual([third.status, third.body.status], [200, "failed"]);
  const fourth = await post(guarded.base, "reference_intake", { requestId: "intake-4", retry: true });
  assert.equal(fourth.status, 409);
  assert.match(fourth.body.error, /three local presentation attempts/);
  failing = false;
  assert.equal(compiles, 6, "since the flag: the new ledger attempt and the third reference intake attempt");

  // Both roots are listed (frozen first) and every attempt opens from the root that holds it.
  const ledgerViews = (await request(guarded.base, "GET", `${base}/source_formula_ledger`)).body as Array<{ attemptId: string; status: string }>;
  assert.deepEqual(ledgerViews.map(view => [view.attemptId, view.status]), [[ledger.attemptId, "failed"], [made.attemptId, "succeeded"]]);
  const pdf = await request(guarded.base, "GET", `${base}/source_formula_ledger/${made.attemptId}/pdf`);
  assert.deepEqual([pdf.status, pdf.raw.subarray(0, 5).toString("latin1")], [200, "%PDF-"]);
  assert.equal((await request(guarded.base, "GET", `${base}/source_formula_ledger/${ledger.attemptId}/tex`)).status, 200);
  assert.equal((await request(guarded.base, "GET", `${base}/source_resolution_digest/${digest.attemptId}/pdf`)).status, 200);
  assert.ok(within(newRoot, (await request(guarded.base, "GET", `${base}/source_formula_ledger/${made.attemptId}/pdf/location`)).body.absolutePath));
  assert.ok(within(path.join(v4Root, "presentations"), (await request(guarded.base, "GET", `${base}/source_formula_ledger/${ledger.attemptId}/tex/location`)).body.absolutePath));
  assert.deepEqual((await request(guarded.base, "GET", `${base}/reference_intake`)).body.map((view: { status: string }) => view.status), ["failed", "failed", "failed"]);
  assert.deepEqual(await manifest(v4Root), before, "nothing was written under app-data/v4");
  assert.deepEqual(Object.keys(await manifest(newRoot)).filter(file => file.includes("/claims/")).sort(), [`${session.id}/claims/claim-1.json`, `${session.id}/claims/claim-2.json`],
    "the new root holds the two attempts made since the flag");
});

test("the presentation wrapper does not duplicate a live compile of the frozen root, and answers a request the legacy service refuses as input through that service", async () => {
  const calls: string[] = [];
  const port = (name: string, views: object[]) => ({
    read: async () => views as never[], readViews: async () => views as never[],
    render: async (_session: string, _stage: string, request: unknown) => { calls.push(`${name}.render ${JSON.stringify(request)}`); return { attemptId: `${name}-new` }; },
    readFileLocation: async () => ({}), readFile: async () => ({ bytes: Buffer.alloc(0), contentType: "text/plain" }), readSourcePackage: async () => ({}), dispose: () => undefined,
  });
  const conflict = (message: string) => new Error(message);
  const now = Date.now();
  // A pending attempt of another live process whose deadline has not passed: not duplicated.
  const live = createLegacyPresentationService(port("original", [{ attemptId: "frozen-1", status: "pending", deadlineAt: now + 60_000, ownerPid: process.ppid }]), port("legacy", []), { conflict }, { now: () => now });
  await assert.rejects(live.render("v4-x", "reference_intake", { requestId: "r", retry: true }), /still owns this authority/);
  // Once its deadline has passed it no longer owns the authority.
  const expired = createLegacyPresentationService(port("original", [{ attemptId: "frozen-1", status: "pending", deadlineAt: now - 1, ownerPid: process.ppid }]), port("legacy", []), { conflict }, { now: () => now });
  assert.deepEqual(await expired.render("v4-x", "reference_intake", { requestId: "r", retry: true }), { attemptId: "legacy-new" });
  // An unusable request is passed to the legacy service, which refuses it as input (it writes nothing).
  const input = createLegacyPresentationService(port("original", [{ attemptId: "frozen-1", status: "succeeded", isCurrentRecipe: true }]), port("legacy", []), { conflict }, { now: () => now });
  await input.render("v4-x", "reference_intake", { requestId: "x".repeat(161) });
  assert.deepEqual(calls, ["legacy.render {\"requestId\":\"r\",\"retry\":true}", `legacy.render {"requestId":"${"x".repeat(161)}"}`]);
});

test("the legacy guard answers before the JSON parser: a refused legacy write with a malformed or oversized body is 409 legacy_task_read_only, never a 500; nothing is written", async t => {
  const legacy = await legacyFixture(t);
  const flow = flowFor(legacy);
  t.after(() => flow.dispose());
  const guarded = await listen(t, legacyApp(legacy, flow));
  const before = await manifest(legacy.appData);
  for (const url of ["/api/v4/sessions/v4-abc/commands", "/api/v4/workspace/projects", "/api/v4/manual-research/sessions"]) {
    for (const [name, body] of [["malformed", "{bad"], ["oversized", oversizedJsonBody(MODEL_CAPACITY_HTTP_JSON_BYTES)]] as const) {
      const answer = await rawRequest(guarded.base, "POST", url, body);
      assert.equal(answer.status, 409, `${url} ${name}: ${answer.text.slice(0, 160)}`);
      assert.equal(answer.body.code, "legacy_task_read_only");
      assert.equal(answer.body.rejection.checkId, "legacy-task-read-only");
    }
  }
  assert.deepEqual(await manifest(legacy.appData), before);
});
