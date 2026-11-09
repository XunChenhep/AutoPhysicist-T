// M6 part A: the page's client of the lightweight routes (src/lightweight/client.ts; plan M6 items 1 and 3)
// against the real service behind an in-process express app on 127.0.0.1 (the M5 HTTP harness: write-
// release guard, legacy guard, JSON limit, lightweight mount). Model calls go to the harness's scripted
// fetch, PDFs to its fake compiler; nothing leaves the process.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { FREE_TEXT_HINT } from "../../../src/lightweight/service/handoff.js";
import { FRONTEND_RELEASE_CONTRACT } from "../../../../shared/release-contract.generated.mjs";
import {
  createLightweightClient, LightweightInlineHint, LightweightReleaseMismatchError, LightweightRequestError, RELEASE_MISMATCH_STORAGE_KEY, type LightweightStorage,
} from "../../../../src/lightweight/client.js";
import { projectLightweightSession, type LightweightSession } from "../../../../src/lightweight/projection.js";
import type { LightweightEvents, LightweightEventsDelta, LightweightTaskView } from "../../../../src/lightweight/types.js";
import { deferred } from "../helpers/scriptedProvider.js";
import { LW, startHarness, type Harness } from "../helpers/lightweightHttp.js";

const RELEASE_HEADER = "x-autophysicist-release";
const taskRoot = (h: Harness, taskId: string) => path.join(h.appData, "lightweight", "tasks", taskId);

function memoryStorage(): LightweightStorage & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return { map, getItem: key => map.get(key) ?? null, setItem: (key, value) => { map.set(key, String(value)); }, removeItem: key => { map.delete(key); } };
}

/** The page's fetch against the harness; tamper() makes a write carry another release, as a stale page would. */
function pageFetch(h: Harness, tamper: () => boolean = () => false) {
  const sent: Array<{ method: string; url: string; release: string | null }> = [];
  const fetch = async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? "GET";
    const headers = new Headers(init.headers);
    if (tamper() && method !== "GET") headers.set(RELEASE_HEADER, "0".repeat(64));
    sent.push({ method, url, release: headers.get(RELEASE_HEADER) });
    return globalThis.fetch(`${h.base}${url}`, { ...init, headers });
  };
  return { fetch, sent };
}

async function eventsOf(h: Harness, taskId: string): Promise<LightweightEvents> { return (await h.call("GET", `${LW}/tasks/${taskId}/events`)).body; }

test("every write carries the page's release identity; create, list, continue, upload, file no longer used, authors, rename and archive reach the M5 routes", async t => {
  const saved: unknown[][] = [];
  const h = await startHarness(t, { saveDefaultAuthors: async authors => { saved.push(authors); } });
  const page = pageFetch(h);
  const client = createLightweightClient({ fetch: page.fetch, storage: memoryStorage() });
  const created = await client.create({ title: "Client task" });
  const taskId = created.id;
  assert.match(taskId, /^lw-/);
  assert.equal(created.title, "Client task");
  assert.equal(created.lwProjection.stateLabel, "Waiting for you · not started");
  assert.equal(created.autoResearchEnabled, false);
  assert.deepEqual((await client.list()).items.map(item => item.id), [taskId]);
  assert.equal(h.fetch.count, 0, "creating and listing send nothing to a model");

  const turned = await client.turn(taskId, "continue", { modelId: "route-model" });
  assert.equal(turned.id, taskId);
  await h.service.idle(taskId);
  const delivered = await client.get(taskId);
  assert.deepEqual(delivered.lwProjection.stages.slice(0, 2).map(stage => stage.statusLabel), ["Delivered", "Waiting for you · between stages"]);
  assert.equal(h.fetch.count, 1);

  const uploaded = await client.upload(taskId, new File(["exact bytes\n"], "notes.txt", { type: "text/plain" }));
  const file = uploaded.documents.find(item => item.name === "notes.txt")!;
  assert.deepEqual([file.lwFile.origin, file.lwFile.originLabel, file.lwFile.status], ["user_provided", "User provided", "in_use"]);
  assert.equal(await fs.readFile(path.join(taskRoot(h, taskId), ...file.lwFile.path.split("/")), "utf8"), "exact bytes\n");
  const unused = await client.markFileUnused(taskId, file.id);
  assert.equal(unused.documents.find(item => item.id === file.id)!.lwFile.status, "unused");
  assert.equal(await fs.readFile(path.join(taskRoot(h, taskId), ...file.lwFile.path.split("/")), "utf8"), "exact bytes\n", "the original is kept");

  const author = { id: "author-9", name: "Ada", affiliation: "Lab", address: "Street", email: "ada@example.invalid", orcid: "0000-0000-0000-0001", fund: "Grant" };
  const withAuthors = await client.saveAuthors(taskId, [author]);
  assert.deepEqual(withAuthors.authors, [author]);
  assert.match(withAuthors.lwProjection.authors.description, /^Task author snapshot v2 · saved /);
  assert.deepEqual(saved, [[author]], "an explicit save of the task's authors also sets the defaults for new tasks (FP-AU04)");
  assert.equal((await client.patch(taskId, { title: "Renamed" })).title, "Renamed");
  assert.deepEqual(await client.archive(taskId), { ok: true });
  assert.deepEqual((await client.list()).items, [], "an archived task that is not running is not listed");
  assert.ok(await fs.stat(taskRoot(h, taskId)), "archiving keeps the task directory");

  const writes = page.sent.filter(item => item.method !== "GET");
  assert.deepEqual(writes.map(item => `${item.method} ${item.url.replace(taskId, ":id").replace(file.id, ":fileId")}`), [`POST ${LW}/tasks`, `POST ${LW}/tasks/:id/messages`,
    `POST ${LW}/tasks/:id/files`, `DELETE ${LW}/tasks/:id/files/:fileId`, `PUT ${LW}/tasks/:id/authors`, `PATCH ${LW}/tasks/:id`, `DELETE ${LW}/tasks/:id`]);
  for (const write of writes) assert.equal(write.release, FRONTEND_RELEASE_CONTRACT.fingerprint, `${write.method} ${write.url}`);
  for (const read of page.sent.filter(item => item.method === "GET")) assert.equal(read.release, null, "reads carry no identity");
  assert.ok(page.sent.every(item => item.url.startsWith(`${LW}/`)), "only lightweight routes");
});

test("answers are kept in request order: an earlier request answered later never replaces a newer view; one primary operation per task at a time", async t => {
  const h = await startHarness(t);
  const taskId = (await h.call("POST", `${LW}/tasks`, {})).body.task.taskId as string;
  const older = (await h.call("GET", `${LW}/tasks/${taskId}`)).body as LightweightTaskView;
  const newer = structuredClone(older);
  newer.engine.machine = { kind: "waiting_user", reason: "user_paused" };
  const release = deferred<void>();
  let reads = 0;
  const events: LightweightEvents = { events: [], activity: [], unreadableLines: 0, countsByClass: {} };
  const client = createLightweightClient({ storage: null, fetch: async (url, init = {}) => {
    if (url.includes("/events")) return new Response(JSON.stringify(events));
    if ((init.method ?? "GET") === "GET") {
      const index = ++reads;
      if (index === 1) { await release.promise; return new Response(JSON.stringify(older)); }
      return new Response(JSON.stringify(newer));
    }
    await release.promise;
    return new Response(JSON.stringify({ started: true, view: newer }), { status: 202 });
  } });
  const first = client.get(taskId);
  const second = await client.get(taskId);
  assert.equal(second.lwProjection.stateLabel, "Waiting for you · paused");
  release.resolve();
  const late = await first;
  assert.equal(late.lwProjection.stateLabel, "Waiting for you · paused", "the late answer to the earlier read did not replace the newer view");
  assert.equal(client.projected(taskId)!.lwProjection.stateLabel, "Waiting for you · paused");
  const held = deferred<void>();
  const blocking = createLightweightClient({ storage: null, fetch: async (url, init = {}) => {
    if ((init.method ?? "GET") === "GET") return new Response(JSON.stringify(url.includes("/events") ? events : newer));
    await held.promise;
    return new Response(JSON.stringify({ started: true, view: newer }), { status: 202 });
  } });
  const pending = blocking.advance(taskId);
  await assert.rejects(blocking.turn(taskId, "continue"), /already has an operation in flight/);
  await assert.doesNotReject(async () => { held.resolve(); await pending; });
});

test("M6 review: a write's answer counts from when it arrived: a poll sent while the write was on its way, served before it, never replaces the write's view", async t => {
  const h = await startHarness(t);
  const taskId = (await h.call("POST", `${LW}/tasks`, {})).body.task.taskId as string;
  const older = (await h.call("GET", `${LW}/tasks/${taskId}`)).body as LightweightTaskView;
  assert.equal(older.runConfig.stopAfterStageId, null);
  const newer = structuredClone(older);
  newer.runConfig.stopAfterStageId = "literature_survey";
  const range = { from: 0, to: 0, unreadableLines: 0, restarted: false };
  const events: LightweightEventsDelta = { events: [], activity: [], unreadableLines: 0, countsByClass: {}, range: { events: range, activity: range } };
  const writeHeld = deferred<void>(), secondPollHeld = deferred<void>();
  const methods: string[] = [];
  let reads = 0;
  const client = createLightweightClient({ storage: null, fetch: async (url, init = {}) => {
    if (url.includes("/events")) return new Response(JSON.stringify(events));
    methods.push(init.method ?? "GET");
    if ((init.method ?? "GET") === "GET") {
      const index = ++reads;
      // Polls 1 and 2 were served before the write took effect (the older view); poll 2's answer arrives after the write's.
      if (index === 2) await secondPollHeld.promise;
      return new Response(JSON.stringify(index <= 2 ? older : newer));
    }
    await writeHeld.promise;
    return new Response(JSON.stringify(newer));
  } });
  const writing = client.setBoundary(taskId, "literature_survey");
  const first = await client.get(taskId);
  assert.equal(first.lwProjection.runConfig.stopAfterStageId, null, "the poll answered first shows the older state");
  const second = client.get(taskId);
  writeHeld.resolve();
  const written = await writing;
  assert.deepEqual(methods, ["PUT", "GET", "GET"], "the write was sent before both polls");
  assert.equal(written.lwProjection.runConfig.stopAfterStageId, "literature_survey", "Pause after shows the saved boundary, not the older poll answer");
  secondPollHeld.resolve();
  assert.equal((await second).lwProjection.runConfig.stopAfterStageId, "literature_survey", "a poll answered after the write's answer does not bring back the older view");
  assert.equal(client.projected(taskId)!.lwProjection.runConfig.stopAfterStageId, "literature_survey");
  assert.equal((await client.get(taskId)).lwProjection.runConfig.stopAfterStageId, "literature_survey", "a poll sent after the write's answer arrived is served after the write");
});

test("M6 review: polls read the run records from the line counts the page holds: nothing is sent again, appended lines arrive once, a torn last line waits for its newline, a shorter file starts over", async t => {
  const h = await startHarness(t);
  const sent: Array<{ url: string; body: LightweightEventsDelta }> = [];
  const client = createLightweightClient({ storage: null, fetch: async (url, init = {}) => {
    const response = await globalThis.fetch(`${h.base}${url}`, init);
    if (url.includes("/events")) sent.push({ url, body: await response.clone().json() as LightweightEventsDelta });
    return response;
  } });
  const taskId = (await client.create()).id;
  await client.turn(taskId, "continue", { modelId: "route-model" });
  await h.service.idle(taskId);
  await client.pause(taskId);
  const activityPath = path.join(taskRoot(h, taskId), "run", "activity.jsonl");
  const lineCount = async (name: string) => (await fs.readFile(path.join(taskRoot(h, taskId), "run", name), "utf8").catch(() => "")).split("\n").length - 1;
  const tool = (index: number) => JSON.stringify({ at: `2026-09-25T10:00:${String(index).padStart(2, "0")}.000Z`, kind: "tool_round", stageId: "source_resolution_digest",
    detail: `synthetic tool round ${index}` });
  // The page's projection is the one it would make from the whole record.
  const sameAsWhole = async (session: LightweightSession, what: string) => {
    const reference = projectLightweightSession((await h.call("GET", `${LW}/tasks/${taskId}`)).body as LightweightTaskView, await eventsOf(h, taskId), { displayOrder: 0 });
    assert.deepEqual(session.messages.map(message => [message.id, message.role, message.content]), reference.messages.map(message => [message.id, message.role, message.content]), what);
    assert.deepEqual(session.lwProjection.counts, reference.lwProjection.counts, what);
  };
  await sameAsWhole(await client.get(taskId), "after create, continue and pause");
  assert.ok(sent.length >= 4 && sent.every(item => /\/events\?eventsFrom=\d+&activityFrom=\d+$/.test(item.url)), sent.map(item => item.url).join("\n"));
  assert.ok((await eventsOf(h, taskId)).events.some(event => event.kind === "user_control"), "the pause is in events.jsonl");

  // Nothing appended: the poll asks from the file's line counts and gets no record again.
  let mark = sent.length;
  await client.get(taskId);
  assert.equal(sent.length, mark + 1);
  assert.match(sent[mark].url, new RegExp(`eventsFrom=${await lineCount("events.jsonl")}&activityFrom=${await lineCount("activity.jsonl")}$`));
  assert.deepEqual([sent[mark].body.events, sent[mark].body.activity], [[], []], "an unchanged record is not sent again");

  // Two tool rounds and a last line without its newline: the two arrive once; the torn line waits.
  const activityBefore = await lineCount("activity.jsonl");
  await fs.appendFile(activityPath, `${tool(1)}\n${tool(2)}\n{"at":"2026-09-25T10:00:03.000Z","kind":"tool_ro`);
  mark = sent.length;
  const appended = await client.get(taskId);
  assert.deepEqual(sent[mark].body.activity.map(item => item.detail), ["synthetic tool round 1", "synthetic tool round 2"]);
  assert.equal(appended.messages.filter(message => /synthetic tool round/.test(message.content)).length, 2);
  assert.equal(appended.lwProjection.counts.unreadableLines, 0, "the torn line is not read yet");
  // The next append ends the torn line (FileRunStore.appendLine); both arrive once, the torn line as unreadable.
  await fs.appendFile(activityPath, `\n${tool(4)}\n`);
  mark = sent.length;
  await sameAsWhole(await client.get(taskId), "after the torn line was ended");
  assert.match(sent[mark].url, new RegExp(`activityFrom=${activityBefore + 2}$`));
  assert.equal(client.projected(taskId)!.lwProjection.counts.unreadableLines, 1);

  // Two polls with the same counts: the records are held once.
  await fs.appendFile(activityPath, `${tool(5)}\n${tool(6)}\n`);
  await Promise.all([client.get(taskId), client.get(taskId)]);
  await sameAsWhole(client.projected(taskId)!, "after two polls from the same counts");
  assert.equal(client.projected(taskId)!.messages.filter(message => /synthetic tool round [56]/.test(message.content)).length, 2);

  // A write reads the records from the held counts as well.
  mark = sent.length;
  await client.resume(taskId);
  await h.service.idle(taskId);
  assert.match(sent[mark].url, new RegExp(`activityFrom=${activityBefore + 6}$`));
  await sameAsWhole(await client.get(taskId), "after resume");

  // The file replaced by a shorter one: the page starts over from its first line.
  const kept = (await fs.readFile(activityPath, "utf8")).split("\n").slice(0, 1).join("\n");
  await fs.writeFile(activityPath, `${kept}\n`);
  mark = sent.length;
  await sameAsWhole(await client.get(taskId), "after the activity file was replaced by a shorter one");
  assert.equal(sent[mark].body.range.activity.restarted, true);
});

test("refusals keep the answer's view and throw the backend's text; run-config lists every problem; free text is an inline hint; external data off is refused", async t => {
  const h = await startHarness(t);
  const page = pageFetch(h);
  const client = createLightweightClient({ fetch: page.fetch, storage: null });
  const taskId = (await client.create()).id;
  const root = taskRoot(h, taskId);
  const config = await client.setRunConfig(taskId, { roundCap: -1, requestLimit: "many" }).then(() => null, (error: unknown) => error);
  assert.ok(config instanceof LightweightRequestError);
  assert.equal(config.status, 409);
  assert.ok(((config.body as { problems: unknown[] }).problems).length >= 2, "every problem is listed");
  assert.equal(config.rejection?.checkId, "operation-input-invalid");
  const control = JSON.parse(await fs.readFile(path.join(root, "control.json"), "utf8")) as { roundCap: number };
  assert.notEqual(control.roundCap, -1, "nothing was saved");
  const hint = await client.turn(taskId, "Could you also look at the low-temperature limit?").then(() => null, (error: unknown) => error);
  assert.ok(hint instanceof LightweightInlineHint);
  assert.equal(hint.hint, FREE_TEXT_HINT);
  assert.equal(hint.session.id, taskId);
  const external = await client.externalData(taskId, false).then(() => null, (error: unknown) => error);
  assert.ok(external instanceof LightweightRequestError);
  assert.equal(external.status, 409);
  assert.equal(external.session?.id, taskId, "the refusal's view is kept");
  assert.equal((await client.externalData(taskId, true)).lwProjection.notice, "Retrieval and acquisition follow the tools each request offers and the run configuration; nothing was changed.");
  // M11a: +30m/+1h of a program run goes to executions/:execId/extend; a run that is not running now is refused (409), the view is kept.
  const notRunning = await client.extendExecution(taskId, "run-1", 1800).then(() => null, (error: unknown) => error);
  assert.ok(notRunning instanceof LightweightRequestError);
  assert.equal(notRunning.status, 409);
  assert.equal(notRunning.session?.id, taskId, "the refusal's view is kept");
  assert.match(notRunning.rejection?.acceptable ?? "", /a program run that is running now/);
  assert.equal(page.sent.filter(item => item.url.includes("/executions/run-1/extend")).length, 1);
  assert.equal(h.fetch.count, 0);
});

test("stop and pause that could not be saved (500 ControlNotSaved) are errors with the backend's words, never a success", async () => {
  const body = { error: "Pause took effect in this process but could not be saved: EPERM. Nothing more is sent in this process until the run is resumed; control.json still says the run is not paused; send Pause again to save it.",
    cause: "storage_io", appliedInThisProcess: true };
  const client = createLightweightClient({ storage: null, fetch: async () => new Response(JSON.stringify(body), { status: 500 }) });
  const error = await client.pause("lw-00000000-0000-4000-8000-000000000001").then(() => null, (caught: unknown) => caught);
  assert.ok(error instanceof LightweightRequestError);
  assert.equal(error.status, 500);
  assert.equal(error.message, body.error);
  assert.equal((error.body as typeof body).appliedInThisProcess, true);
});

test("FP-A02 / M5 decision: an available reading version offers Regenerate; Retry answers 409; Regenerate makes a new attempt without a model call", async t => {
  const h = await startHarness(t);
  const client = createLightweightClient({ fetch: pageFetch(h).fetch, storage: null });
  const taskId = (await client.create()).id;
  await client.advance(taskId, "route-model");
  await h.service.idle(taskId);
  const session = await client.get(taskId);
  assert.equal(session.lwProjection.deliveries[0].pdfAction, "regenerate");
  assert.equal(session.lwProjection.deliveries[0].pdfStatusLine, "Reading version: available");
  const retry = await client.renderAgain(taskId, "reference_intake", "retry").then(() => null, (error: unknown) => error);
  assert.ok(retry instanceof LightweightRequestError && retry.status === 409);
  const calls = h.fetch.count;
  await client.renderAgain(taskId, "reference_intake", "regenerate");
  await h.service.idle(taskId);
  const after = await client.get(taskId);
  assert.equal(after.lwProjection.deliveries[0].pdf.attempts, 2);
  assert.equal(h.fetch.count, calls, "no model call");
});

test("FP-E04 a write refused by the write-release guard shows identity_mismatch on the task; the next accepted write records it once (technical_condition); the retry exit resends the refused write", async t => {
  const h = await startHarness(t);
  let stale = false;
  const storage = memoryStorage();
  const client = createLightweightClient({ fetch: pageFetch(h, () => stale).fetch, storage });
  const taskId = (await client.create()).id;
  await client.get(taskId);
  stale = true;
  const refused = await client.advance(taskId, "route-model").then(() => null, (error: unknown) => error);
  assert.ok(refused instanceof LightweightReleaseMismatchError);
  assert.equal(refused.status, 409);
  assert.equal(refused.mismatch.source, "write_guard");
  assert.equal(refused.mismatch.backendRelease, FRONTEND_RELEASE_CONTRACT.fingerprint, "the backend's release is taken from the guard's answer");
  assert.equal(refused.session!.lwProjection.pause!.scope, "frontend");
  assert.deepEqual(refused.session!.lwProjection.pause!.exits.map(exit => exit.action), ["retry_last_write", "reload_page"]);
  assert.equal(refused.session!.lwProjection.counts.releaseMismatchesNotYetRecorded, 1);
  assert.equal(h.fetch.count, 0, "no call was made");
  assert.equal(JSON.parse(storage.map.get(RELEASE_MISMATCH_STORAGE_KEY)!).length, 1, "kept for a reload");
  assert.equal((await eventsOf(h, taskId)).countsByClass.technical_condition ?? 0, 0, "nothing is written while the pair does not match");
  // The matching backend again (or a matching page): the retry exit resends the refused write unchanged, and the record is written.
  stale = false;
  const retried = await client.retryRefusedWrite(taskId);
  assert.equal(retried.lwProjection.releaseMismatch, null);
  // Recorded by the page itself after the accepted write (no explicit flush here).
  for (const started = Date.now(); storage.map.has(RELEASE_MISMATCH_STORAGE_KEY);) {
    assert.ok(Date.now() - started < 5000, "the accepted write recorded the kept mismatch");
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  await h.service.idle(taskId);
  const events = await eventsOf(h, taskId);
  const recorded = events.events.filter(event => event.kind === "technical_pause");
  assert.equal(recorded.length, 1);
  assert.ok(recorded.every(event => event.cause === "identity_mismatch" && event.scope === "frontend" && event.source === "write_guard" && event.class === "technical_condition"));
  assert.match(recorded[0].detail!, /the write-release guard refused POST \/tasks\/lw-[0-9a-f-]+\/advance/);
  assert.equal(events.countsByClass.technical_condition, 1);
  assert.equal(storage.map.has(RELEASE_MISMATCH_STORAGE_KEY), false, "nothing left to record");
  const view = (await h.call("GET", `${LW}/tasks/${taskId}`)).body as LightweightTaskView;
  assert.deepEqual(view.engine.position?.delivered, ["reference_intake"], "the retried Continue ran the stage once");
  assert.equal(h.fetch.count, 1);
  const shown = await client.get(taskId);
  assert.deepEqual([shown.lwProjection.counts.technicalPauses, shown.lwProjection.counts.releaseMismatchesNotYetRecorded, shown.lwProjection.pause], [1, 0, null]);
  await assert.rejects(client.retryRefusedWrite(taskId), /No refused write/);
  // The same record sent again (a lost answer) adds nothing.
  const again = await h.call("POST", `${LW}/tasks/${taskId}/release-mismatch`, { recordId: recorded[0].recordId, observedAt: recorded[0].observedAt, source: "write_guard",
    pageRelease: FRONTEND_RELEASE_CONTRACT.fingerprint, backendRelease: null, operation: null });
  assert.equal(again.status, 200, JSON.stringify(again.body));
  assert.equal(again.body.recorded, false);
  assert.equal((await eventsOf(h, taskId)).countsByClass.technical_condition, 1);
  // A malformed record is refused through the registry and changes no count.
  const bad = await h.call("POST", `${LW}/tasks/${taskId}/release-mismatch`, { recordId: "x", observedAt: "never", source: "guess", pageRelease: "short" });
  assert.equal(bad.status, 409);
  assert.equal(bad.body.rejection.checkId, "operation-input-invalid");
  assert.equal((await eventsOf(h, taskId)).countsByClass.technical_condition, 1);
});

test("FP-E04 a failed release handshake is kept across a reload and recorded after the next successful handshake; a record of a task that no longer exists is dropped", async t => {
  const h = await startHarness(t);
  const storage = memoryStorage();
  const taskId = (await h.call("POST", `${LW}/tasks`, {})).body.task.taskId as string;
  const before = createLightweightClient({ fetch: pageFetch(h).fetch, storage });
  const noted = before.noteHandshakeMismatch(taskId, "a".repeat(64));
  assert.equal(noted.source, "handshake");
  assert.match(noted.message, /^This page was built for release [a-f0-9]{8}…; the local server reports aaaaaaaa…/);
  before.noteHandshakeMismatch("lw-00000000-0000-4000-8000-0000000000ff", null);
  before.noteHandshakeMismatch(null, null);
  assert.equal(JSON.parse(storage.map.get(RELEASE_MISMATCH_STORAGE_KEY)!).length, 2, "only records bound to a task are kept");
  // A reload: a new page with the same storage passes the handshake.
  const after = createLightweightClient({ fetch: pageFetch(h).fetch, storage });
  assert.deepEqual(await after.handshakePassed(), { recorded: 1, kept: 0, dropped: 1 });
  const events = await eventsOf(h, taskId);
  const recorded = events.events.filter(event => event.kind === "technical_pause");
  assert.deepEqual(recorded.map(event => [event.cause, event.scope, event.source]), [["identity_mismatch", "frontend", "handshake"]]);
  assert.match(recorded[0].detail!, /the release handshake failed/);
  assert.equal(storage.map.has(RELEASE_MISMATCH_STORAGE_KEY), false);
  const state = JSON.parse(await fs.readFile(path.join(taskRoot(h, taskId), "run", "state.json"), "utf8")) as { machine: { kind: string } };
  assert.equal(state.machine.kind, "waiting_user", "recording the mismatch changes nothing of the run");
});

// M12a part C (UI-02, decision D24; UI-10): exit adjust_budget carries the three budgets the page sends (null: not set; text that is not a
// number goes as typed, so the engine names the problem and nothing changes); the calls list rows carry the M12a columns.
test("M12a part C: exit adjust_budget sends the page's three budgets (null clears, text goes as typed and is refused by the engine with every problem); the calls rows carry the received time, active time, cost and not-sent", async t => {
  const h = await startHarness(t);
  const bodies: unknown[] = [];
  const fetch = async (url: string, init: RequestInit = {}) => {
    if (url.endsWith("/exit")) bodies.push(JSON.parse(String(init.body)));
    return globalThis.fetch(`${h.base}${url}`, init);
  };
  const client = createLightweightClient({ fetch: fetch as typeof globalThis.fetch, storage: null });
  const taskId = (await h.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string;
  assert.equal((await h.call("PUT", `${LW}/tasks/${taskId}/run-config`, { requestLimit: 0 })).status, 200);
  await client.advance(taskId);
  await h.service.idle(taskId);
  assert.equal((await client.get(taskId)).lwProjection.machine.kind, "technical_pause");
  assert.equal(h.fetch.count, 0, "the hard budget is checked before a call is prepared");
  const refused = await client.exit(taskId, "adjust_budget", { requestLimit: "many", costLimit: -1, timeLimitMs: null }).then(() => null, (error: unknown) => error);
  assert.ok(refused instanceof LightweightRequestError);
  assert.equal(refused.status, 409);
  assert.match(refused.rejection?.location ?? "", /exit adjust_budget: requestLimit; exit adjust_budget: costLimit/, "both problems at once");
  assert.equal((await client.get(taskId)).lwProjection.machine.kind, "technical_pause", "nothing changed");
  const resumed = await client.exit(taskId, "adjust_budget", { requestLimit: null, costLimit: null, timeLimitMs: 7_200_000 });
  assert.notEqual(resumed.lwProjection.machine.kind, "technical_pause");
  await h.service.idle(taskId);
  assert.deepEqual(bodies, [{ exitId: "adjust_budget", requestLimit: "many", costLimit: -1, timeLimitMs: null }, { exitId: "adjust_budget", requestLimit: null, costLimit: null, timeLimitMs: 7_200_000 }]);
  const [row] = await client.calls(taskId);
  assert.deepEqual([typeof row.receivedAt, typeof row.elapsedMs, row.cost, row.currency, row.notSent], ["string", "number", null, null, false], "no price declared: the cost is not known");
});

test("UI-23 / FP-G06 the calls list gives each call's record and sizes; the request package and Copy Path read the exact files", async t => {
  const h = await startHarness(t);
  const client = createLightweightClient({ fetch: pageFetch(h).fetch, storage: null });
  const taskId = (await client.create()).id;
  await client.advance(taskId, "route-model");
  await h.service.idle(taskId);
  const root = taskRoot(h, taskId);
  const calls = await client.calls(taskId);
  assert.equal(calls.length, 1);
  const [call] = calls;
  assert.deepEqual([call.stageId, call.purpose, call.channel, call.status, call.finishReason, call.model, call.readable], ["reference_intake", "stage", "api", "received", "stop", "route-model", true]);
  const request = await fs.readFile(path.join(root, "calls", call.callId, "request.md"));
  assert.equal(call.requestBytes, request.length);
  assert.equal(call.answerBytes, (await fs.stat(path.join(root, "calls", call.callId, "answer.txt"))).size);
  assert.equal(call.partialAnswerBytes, null);
  const pkg = await client.requestPackage(taskId, call.callId);
  const requestFile = pkg.files.find(item => item.name === "request.md")!;
  assert.equal(requestFile.sha256, createHash("sha256").update(request).digest("hex"));
  assert.equal(requestFile.text, request.toString("utf8"));
  const location = await client.fileLocation(taskId, call.paths.request);
  assert.equal(path.resolve(location.absolutePath), path.resolve(root, "calls", call.callId, "request.md"));
  const presentation = await client.stagePresentation(taskId, "reference_intake");
  assert.deepEqual([presentation.primaryArtifact.identity, presentation.formats.markdown.path, presentation.formats.text.path],
    ["reference_intake", presentation.body.path, presentation.body.path]);
});

test("UI-16 / FP-AU04 / FP-AU06 default authors are edited without creating a task; new tasks start from them; existing snapshots stay", async t => {
  let defaults: unknown[] = [];
  const h = await startHarness(t, { readDefaultAuthors: async () => defaults, saveDefaultAuthors: async authors => { defaults = structuredClone(authors); } });
  const client = createLightweightClient({ fetch: pageFetch(h).fetch, storage: null });
  const ada = { id: "a1", name: "Ada", affiliation: "Lab", address: "", email: "", orcid: "", fund: "" };
  const bo = { id: "b1", name: "Bo", affiliation: "Institute", address: "", email: "", orcid: "", fund: "" };
  assert.deepEqual(await client.authorDefaults(), []);
  assert.deepEqual(await client.saveAuthorDefaults([ada]), [ada]);
  assert.deepEqual((await h.call("GET", `${LW}/tasks?includeArchived=1`)).body, [], "no task was created");
  const first = await client.create();
  assert.deepEqual(first.authors, [ada]);
  const firstSnapshot = await fs.readFile(path.join(taskRoot(h, first.id), "service", "authors", "authors-0001.json"));
  await client.saveAuthors(first.id, [bo]);
  assert.deepEqual(defaults, [bo]);
  const second = await client.create();
  assert.deepEqual(second.authors, [bo]);
  assert.deepEqual(await fs.readFile(path.join(taskRoot(h, first.id), "service", "authors", "authors-0001.json")), firstSnapshot, "version 1 is kept byte for byte");
  await assert.rejects(client.saveAuthorDefaults([{ ...ada, id: "" }]), (error: unknown) => error instanceof LightweightRequestError && error.status === 409);
  assert.deepEqual(defaults, [bo], "a refused save changes nothing");
});
