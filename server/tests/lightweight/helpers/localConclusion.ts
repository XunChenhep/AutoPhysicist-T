// Fixtures of the local part of the Final Report (M13a part D; localConclusion.ts): a flow-complete task written directly (25 delivery
// records, their bodies, calls and answers; no engine run, so the engine-layer tests are fast and their times fixed), a service-built
// flow-complete task whose PDFs are compiled and whose version 1 is written (built once per process and copied), the three triggers
// of a new version through the service (an edit, the end of a PDF job, the startup scan), each with a change made outside the application
// planted before it, and the injection matrix of their writes (decision D32). Engineering fixtures only: synthetic text, no model call.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, type TestContext } from "node:test";
import { callPaths } from "../../../src/lightweight/calls.js";
import type { DeliveryRecord } from "../../../src/lightweight/commit.js";
import { LightweightEngine } from "../../../src/lightweight/engine.js";
import { LOCAL_CONCLUSIONS_INDEX, localConclusionPath, readLocalConclusionIndex, type LocalConclusionLine } from "../../../src/lightweight/localConclusionIndex.js";
import type { ReviewMode } from "../../../src/lightweight/reviewMode.js";
import { REVIEW_STAGES } from "../../../src/lightweight/reviewer.js";
import { LightweightService } from "../../../src/lightweight/service/service.js";
import { initialRunState } from "../../../src/lightweight/state.js";
import { LIGHTWEIGHT_STAGES, stageDirectory, type StageId } from "../../../src/lightweight/stages.js";
import { FileRunStore, type StoreMutation } from "../../../src/lightweight/store.js";
import type { CallMeta } from "../../../src/lightweight/types.js";
import { armedInjector } from "./armedInjector.js";
import { startHarness, type Harness } from "./lightweightHttp.js";
import { AUTHOR_A, afterFinalReport, normalizePdfWrite, RecordingCompiler } from "./manuscriptPdf.js";
import { removeTempDirectory, tempDirectory, TEMP_PREFIX } from "./taskFixture.js";
import { sharedRealTemplate } from "./sharedRealTemplates.js";
import { copyPlainFixture } from "./plainFixtureCopy.js";

export const LOCAL_FIXTURE = "SYNTHETIC LOCAL CONCLUSION FIXTURE - NOT RESEARCH";
const sha256 = (bytes: string | Uint8Array) => createHash("sha256").update(bytes).digest("hex");
/** A fixed time: minute n of the fixture's hour. */
export const minute = (n: number) => `2026-10-04T10:${String(n).padStart(2, "0")}:00.000Z`;
const callIdOf = (index: number) => `call-00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`;
const STAMP = { definitionVersion: "0.7.0", definitionContentSha256: "0".repeat(64), releaseFingerprint: "0".repeat(64) };

export interface ConstructedFlow {
  taskId?: string;
  /** How many stages are delivered (default all 25: flow_complete). */
  delivered?: number;
  /** The text of every stage's issues-and-revisions.md (none when absent). */
  issues?: string;
  /** run/revision-record.md (none when absent). */
  revisionRecord?: string;
  /** Files of a stage's delivery (manuscript files when manuscript is true). */
  files?: Partial<Record<StageId, { name: string; content: string; manuscript?: boolean; terminated?: boolean }[]>>;
  /** The delivery time of stage i (1-based; default minute(i)). */
  deliveredAt?: (number: number) => string;
}

/**
 * A task whose stages are delivered as the engine records them, written directly: per stage its body, research note, raw answer, one
 * received call (meta.json and inputs.json) and delivery.json with fileSha256 and fileBlocks; a review stage's record carries a review
 * mode. Times are fixed (minute(i)), so two such tasks differ only where a test makes them differ.
 */
export async function constructedFlow(t: TestContext, options: ConstructedFlow = {}): Promise<string> {
  const root = await LightweightEngine.createTask(await tempDirectory(t), { ...(options.taskId ? { taskId: options.taskId } : {}), researchNote: `${LOCAL_FIXTURE}\n`,
    clock: () => new Date(minute(0)) });
  const store = new FileRunStore(root);
  const count = options.delivered ?? LIGHTWEIGHT_STAGES.length;
  const delivered: StageId[] = [];
  for (const [index, stage] of LIGHTWEIGHT_STAGES.slice(0, count).entries()) {
    const deliveredAt = (options.deliveredAt ?? minute)(index + 1);
    const directory = stageDirectory(stage.id);
    const callId = callIdOf(index);
    const body = `${LOCAL_FIXTURE}\nBody of ${stage.id}.\n`;
    const fileSha256: Record<string, string> = { [`${directory}/body.md`]: sha256(body) };
    await store.writeText(`${directory}/body.md`, body);
    await store.writeText(`${directory}/research-note.md`, `${LOCAL_FIXTURE}\n`);
    await store.writeText(callPaths(callId).answer, body);
    if (options.issues !== undefined) await store.writeText(`${directory}/issues-and-revisions.md`, options.issues);
    const blocks: NonNullable<DeliveryRecord["fileBlocks"]> = [];
    for (const file of options.files?.[stage.id] ?? []) {
      const saved = `${directory}/files/${file.name}`;
      await store.writeText(saved, file.content);
      fileSha256[saved] = sha256(file.content);
      blocks.push({ path: saved, givenName: file.name, manuscript: file.manuscript ?? false, terminated: file.terminated ?? true });
    }
    const meta: CallMeta = { schemaVersion: 1, callId, stageId: stage.id, channel: "api", status: "received",
      history: [{ status: "prepared", at: deliveredAt }, { status: "sent", at: deliveredAt }, { status: "received", at: deliveredAt }], model: { id: "fixture-model" }, modelRole: "author",
      author: { kind: "api", declared: false }, requestShape: "full", preparedAt: deliveredAt, receipt: { finishReason: "stop", usage: { inputTokens: 2, outputTokens: 3 }, receivedAt: deliveredAt },
      endedAt: deliveredAt, ...STAMP };
    await store.writeJson(callPaths(callId).meta, meta);
    await store.writeJson(callPaths(callId).inputs, { schemaVersion: 1, callId, stageId: stage.id, requestShape: "full", entries: [] });
    const reviewMode: ReviewMode | undefined = REVIEW_STAGES.includes(stage.id) ? { schemaVersion: 1, stageId: stage.id, reviewerModelChosen: null, calls: [], models: ["fixture-model"],
      authorModels: ["fixture-model"], sameAsAuthor: "same", text: `Review mode (constructed): ${stage.id} answered by fixture-model, the model that wrote the material.` } : undefined;
    const record: DeliveryRecord = { schemaVersion: 1, stageId: stage.id, stageNumber: index + 1, callIds: [callId], stageCallIds: [callId], rawAnswerPaths: [callPaths(callId).answer],
      bodyPath: `${directory}/body.md`, researchNote: { givenSeparately: false, path: `${directory}/research-note.md` },
      issuesAndRevisions: options.issues !== undefined ? { givenSeparately: true, path: `${directory}/issues-and-revisions.md`, sections: 1 } : { givenSeparately: false, path: null },
      files: blocks.map(block => block.path), fileSha256, fileBlocks: blocks, manuscriptFiles: blocks.filter(block => block.manuscript).map(block => block.path),
      incomplete: false, author: { kind: "api", declared: false }, model: { id: "fixture-model" }, localNotes: [], pdf: { status: "pending" }, deliveredAt, ...STAMP,
      ...(reviewMode ? { reviewMode } : {}) };
    await store.writeJson(`${directory}/delivery.json`, record);
    delivered.push(stage.id);
  }
  if (options.revisionRecord !== undefined) await store.writeText("run/revision-record.md", options.revisionRecord);
  const state = initialRunState(minute(0));
  state.position = { stageId: LIGHTWEIGHT_STAGES[count]?.id ?? null, delivered };
  state.machine = count === LIGHTWEIGHT_STAGES.length ? { kind: "flow_complete" } : { kind: "waiting_user", reason: "between_stages" };
  await store.writeState(state);
  return root;
}

/** The lines of final/local-conclusions.jsonl. */
export const indexOf = async (root: string): Promise<LocalConclusionLine[]> => (await readLocalConclusionIndex(new FileRunStore(root))).lines;
/** The Markdown of version n. */
export const versionText = (root: string, n: number) => fs.readFile(path.join(root, ...localConclusionPath(n).split("/")), "utf8");
/** The files under final/ (names). */
export const finalFiles = async (root: string) => (await fs.readdir(path.join(root, "final")).catch(() => [] as string[])).sort();
/** The text of one section of the Markdown: from its heading to the next "## " heading. */
export function sectionOf(markdown: string, heading: string): string {
  const start = markdown.indexOf(`\n${heading}\n`);
  assert.ok(start >= 0, `the section ${heading} is there`);
  const next = markdown.indexOf("\n## ", start + heading.length + 2);
  return markdown.slice(start + 1, next < 0 ? undefined : next + 1);
}

/** Every version the index lists is on disk with its sha256, the numbers run 1..k, and final/ holds nothing else (no orphan). */
export async function assertVersions(root: string, count: number): Promise<LocalConclusionLine[]> {
  const lines = await indexOf(root);
  assert.deepEqual(lines.map(line => line.n), Array.from({ length: count }, (_, index) => index + 1), "the versions run 1..k, each once");
  for (const line of lines) assert.equal(sha256(await fs.readFile(path.join(root, ...line.path.split("/")))), line.sha256, `${line.path} holds the bytes its line names`);
  assert.deepEqual(await finalFiles(root), [...lines.map(line => line.path.slice("final/".length)), path.basename(LOCAL_CONCLUSIONS_INDEX)].sort(), "final/ holds the versions and the index only");
  return lines;
}

// ---- A service-built flow-complete task with its PDFs compiled and version 1 written (built once per process, copied by each test) ----

let baseTemplate: Promise<{ parent: string; appData: string; taskId: string }> | null = null;
after(async () => { if (baseTemplate) await removeTempDirectory((await baseTemplate).parent); });

/** The part A manuscript fixture driven to flow_complete (helpers/manuscriptPdf.ts afterFinalReport), started once in a service: every PDF compiled, version 1 written. */
export function serviceBase(): Promise<{ appData: string; taskId: string }> {
  baseTemplate ??= (async () => {
    const parent = await fs.mkdtemp(path.join(os.tmpdir(), TEMP_PREFIX));
    const pooled = await sharedRealTemplate("service-base", parent);
    if (pooled) return { parent, appData: pooled.root, taskId: pooled.taskId };
    const appData = path.join(parent, "app-data");
    const template = await afterFinalReport();
    const taskId = path.basename(template);
    const root = path.join(appData, "lightweight", "tasks", taskId);
    await fs.mkdir(path.dirname(root), { recursive: true });
    await fs.cp(template, root, { recursive: true });
    await new FileRunStore(root).writeJson("service/authors/authors-0001.json", { schemaVersion: 1, version: 1, savedAt: minute(0), source: "defaults_at_creation", authors: [AUTHOR_A] });
    const service = new LightweightService({ appDataRoot: appData, compiler: new RecordingCompiler().compile, serviceLog: () => undefined });
    await service.start();
    await service.idle();
    service.dispose();
    await service.forgetRuntime();
    assert.equal((await indexOf(root)).length, 1, "the base task has version 1");
    return { parent, appData, taskId };
  })();
  return baseTemplate.then(({ appData, taskId }) => ({ appData, taskId }));
}

/** A copy of the service base's app-data (the task keeps its id). */
export async function copyServiceBase(t: TestContext): Promise<{ appData: string; taskId: string; root: string }> {
  const base = await serviceBase();
  const appData = path.join(await tempDirectory(t), "app-data");
  await copyPlainFixture(base.appData, appData);
  return { appData, taskId: base.taskId, root: path.join(appData, "lightweight", "tasks", base.taskId) };
}

// ---- The three triggers of a new version, and the injection matrix of their writes (decision D32) ----

export type LocalTrigger = "edit" | "pdf" | "startup";
/** The body changed outside the application before each trigger (registered by registerLocalChanges, decision D6). */
export const PLANTED_PATH = `${stageDirectory("source_resolution_digest")}/body.md`;
export const PLANTED = `${LOCAL_FIXTURE}\nThis body was changed outside the application after the Final Report.\n`;
export const NOTE_EDIT = `${LOCAL_FIXTURE}\nThe research note as the user edited it after the Final Report.\n`;

/**
 * Which stores a hook watches: the service's own (its writes, registerLocalChanges and the local part; the quick layer), or also the
 * engines' and the PDF queue's (every write of the trigger; the V2 layer).
 */
export type WatchedStores = "service" | "all";

/**
 * Runs a trigger on a copy of the service base: the startup scan of a service started after the change was planted, a user edit of the
 * research note, or a regenerate of the first stage's reading version (its job's end). beforeWrite sees every write through the watched
 * stores from the trigger on (arm: called just before the trigger; the service is started before for edit and pdf).
 */
export async function runTrigger(t: TestContext, trigger: LocalTrigger, hooks: { beforeWrite: (relative: string, mutation: StoreMutation) => void; arm: () => void },
  copy: { appData: string; taskId: string; root: string }, stores: WatchedStores = "service"): Promise<Harness> {
  const compiler = new RecordingCompiler();
  const watched = { beforeWrite: hooks.beforeWrite };
  const options = { appData: copy.appData, texCompiler: compiler.compile, store: watched,
    ...(stores === "all" ? { pdfStore: watched, engine: { runtime: { technicalRetryDelaysMs: [5, 5, 5] }, stopGraceMs: 50, store: watched } } : {}) };
  if (trigger === "startup") {
    await fs.writeFile(path.join(copy.root, ...PLANTED_PATH.split("/")), PLANTED);
    return startHarness(t, { ...options, beforeStart: () => hooks.arm() });
  }
  // The base is as a started service left it (every PDF compiled, version 1 written), so this service's startup scan is left out (it would
  // find nothing to do; the startup trigger and every recovery run it).
  const h = await startHarness(t, { ...options, skipStart: true });
  assert.equal((await indexOf(copy.root)).length, 1, "nothing new before the trigger");
  await fs.writeFile(path.join(copy.root, ...PLANTED_PATH.split("/")), PLANTED);
  hooks.arm();
  if (trigger === "edit") await h.service.edit(copy.taskId, { path: "run/current-research.md", content: NOTE_EDIT }).catch(() => undefined);
  else await h.service.renderAgain(copy.taskId, "reference_intake", "regenerate").catch(() => undefined);
  await h.service.idle();
  return h;
}

/** The writes through the watched stores a trigger makes (no injection), in order. */
export async function triggerWrites(t: TestContext, trigger: LocalTrigger, stores: WatchedStores = "service"): Promise<string[]> {
  const copy = await copyServiceBase(t);
  const writes: string[] = [];
  let recording = false;
  const h = await runTrigger(t, trigger, { beforeWrite: (relative, mutation) => { if (recording && mutation !== "unlock") writes.push(`${mutation}:${relative}`); }, arm: () => { recording = true; } },
    copy, stores);
  await h.service.idle();
  await h.close();
  await assertVersions(copy.root, 2);
  // A PDF attempt's directory has a new id each time.
  return writes.map(normalizePdfWrite);
}

/** The facts every cell checks after its recovery (see localCell). */
export interface CellBaseline { finalReport: Record<string, string>; version1: string; state: string }

async function baseline(root: string): Promise<CellBaseline> {
  const read = (relative: string) => fs.readFile(path.join(root, ...relative.split("/"))).then(bytes => sha256(bytes));
  const delivery = JSON.parse(await fs.readFile(path.join(root, "stages", "25-final_report", "delivery.json"), "utf8")) as DeliveryRecord;
  const finalReport: Record<string, string> = {};
  for (const relative of [delivery.bodyPath, `${stageDirectory("final_report")}/delivery.json`, ...delivery.rawAnswerPaths, "presentations/25-final_report/status.json"]) finalReport[relative] = await read(relative);
  assert.equal(finalReport[delivery.bodyPath], delivery.fileSha256?.[delivery.bodyPath], "the Final Report's body is the bytes its delivery recorded");
  return { finalReport, version1: await read(localConclusionPath(1)), state: await read("run/state.json") };
}

/**
 * One cell: the trigger with write #index (of the watched stores' writes from the trigger on) failed or crashed, then a restart of the
 * service (a failure: the process went on, and the next local action is the restart's scan; a crash: the runtime is forgotten too).
 * Then: the injected write is the one named; exactly versions 1 and 2 exist, each with the bytes its line names and nothing else in
 * final/ (the versions run on; a crash after the file and before its line reused its number); version 1 is unchanged; version 2 lists
 * the change made outside the application (registered once: one event, one record, one version file) and, for the edit, the edit once it
 * is registered (an injection in the engine's own writes of the edit may leave it unregistered; the page then reports the failure); the
 * Final Report's body, delivery record, raw answer and reading-version status are byte for byte as before; the run state is unchanged;
 * no model was called.
 */
export async function localCell(t: TestContext, trigger: LocalTrigger, index: number, mode: "fail" | "crash", label: string, stores: WatchedStores = "service"): Promise<void> {
  const copy = await copyServiceBase(t);
  const before = await baseline(copy.root);
  const inject = armedInjector();
  const h = await runTrigger(t, trigger, { beforeWrite: inject.hook, arm: () => inject.arm(index, mode) }, copy, stores);
  await h.service.idle().catch(() => undefined);
  assert.equal(normalizePdfWrite(inject.state.writes[index] ?? "(no such write)"), label, "the injected write is the one the cell names");
  assert.ok(inject.state.fired);
  inject.disarm();
  const calls = h.fetch.count;
  await h.close();
  if (mode === "crash") await h.service.forgetRuntime();
  const again = await startHarness(t, { appData: copy.appData, texCompiler: new RecordingCompiler().compile });
  await again.service.idle();
  const lines = await assertVersions(copy.root, 2);
  const after = await baseline(copy.root);
  assert.deepEqual(after.finalReport, before.finalReport, "the Final Report's files are byte for byte as before");
  assert.equal(after.version1, before.version1, "version 1 is unchanged");
  assert.equal(after.state, before.state, "the run state is unchanged");
  const second = await versionText(copy.root, 2);
  assert.match(second, new RegExp(`\\| ${PLANTED_PATH.replaceAll("/", "\\/").replaceAll(".", "\\.")} \\| changed outside the application \\| 2 \\|`), "version 2 lists the change made outside");
  const store = new FileRunStore(copy.root);
  const edited = (await store.readText("run/edits.jsonl")).split("\n").some(line => line.includes("\"kind\":\"edit\"") && line.includes("run/current-research.md"));
  if (trigger === "edit" && stores === "service") assert.ok(edited, "the edit itself is not injected here");
  assert.equal(/\| run\/current-research\.md \| user edit \| 2 \|/.test(second), edited, "version 2 lists the edit when it is registered");
  const events = (await store.readText("run/events.jsonl")).split("\n").filter(line => line.includes("\"external_edit\"") && line.includes(PLANTED_PATH));
  assert.equal(events.length, 1, "the change made outside is one event");
  const records = (await store.readText("run/edits.jsonl")).split("\n").filter(line => line.includes("\"external_edit\"") && line.includes(PLANTED_PATH));
  assert.equal(records.length, 1, "and one record");
  assert.equal(lines[1].frDelivery.deliveredAt, lines[0].frDelivery.deliveredAt);
  assert.equal(calls + again.fetch.count, 0, "no model call");
}

/** The quick layer's cells: every write through the service store of each trigger (the registration's four, the file, its line, its activity entry). */
export const QUICK_LOCAL_WRITES: readonly string[] = [
  "append:run/events.jsonl", `write:${stageDirectory("source_resolution_digest")}/versions/body.v2.md`, "append:run/edits.jsonl", "append:run/activity.jsonl",
  `write:${localConclusionPath(2)}`, `append:${LOCAL_CONCLUSIONS_INDEX}`, "append:run/activity.jsonl",
];
