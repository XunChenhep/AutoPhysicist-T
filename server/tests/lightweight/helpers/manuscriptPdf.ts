// Constructed manuscript deliveries for the manuscript PDF tests of M13a B3-B5 (render/queue.ts kind "manuscript",
// render/manuscript/prepare.ts): a task whose run state lists the stages up to a manuscript stage as delivered, with only that stage's
// delivery record and files on disk (the queue reads nothing else of the others), so a test can enqueue the manuscript job directly
// without driving 22 stages; a compiler that records what it was given; a PNG made from scratch; a reader of the store-method ZIP of the
// source bundle. Engineering fixtures only: synthetic text, no model call.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, type TestContext } from "node:test";
import { deflateSync } from "node:zlib";
import type { DeliveryRecord } from "../../../src/lightweight/commit.js";
import { LightweightEngine } from "../../../src/lightweight/engine.js";
import type { CompileInput, CompileResult, TexCompiler } from "../../../src/lightweight/render/compile.js";
import { PdfQueue, readManuscriptPdfStatus } from "../../../src/lightweight/render/queue.js";
import { initialRunState } from "../../../src/lightweight/state.js";
import { LIGHTWEIGHT_STAGES, stageDirectory, stageIndex, type StageId } from "../../../src/lightweight/stages.js";
import { FileRunStore } from "../../../src/lightweight/store.js";
import { armedInjector } from "./armedInjector.js";
import { startHarness } from "./lightweightHttp.js";
import { afterManuscriptReview, manuscriptAnswer } from "./manuscriptMatrix.js";
import { ScriptedProvider } from "./scriptedProvider.js";
import { sharedRealTemplate } from "./sharedRealTemplates.js";
import { readState, removeTempDirectory, restart, snapshotChanges, snapshotTree, tempDirectory, TEMP_PREFIX } from "./taskFixture.js";
import { copyPlainFixture } from "./plainFixtureCopy.js";

export const MANUSCRIPT_PDF_FIXTURE = "SYNTHETIC MANUSCRIPT PDF FIXTURE - NOT RESEARCH";
export const sha256 = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
export const AUTHOR_A = { id: "author-a", name: "Fixture Author", affiliation: "Fixture Institute", address: "Fixture Street 1", email: "author-field-a", orcid: "", fund: "Fixture grant" };
export const AUTHOR_B = { id: "author-b", name: "Second Writer", affiliation: "", address: "", email: "", orcid: "", fund: "" };

/** A manuscript file of a constructed delivery: the name its block gave, the name it was saved under (default the given one), its content. */
export interface ConstructedFile { givenName: string; saved?: string; content: string | Buffer; manuscript?: boolean; terminated?: boolean }

export interface ConstructedDelivery {
  stageId: StageId;
  body?: string;
  files?: ConstructedFile[];
  deliveredAt?: string;
  /** Task files written as they are (working/…, uploads/…), and run/files.jsonl lines. */
  taskFiles?: { path: string; content: string | Buffer }[];
  registry?: Record<string, unknown>[];
}

/**
 * Writes a constructed delivery of a manuscript stage into a task: run/state.json lists every stage up to it as delivered (validated by
 * the store), and its stage directory holds the body, the files and delivery.json (with fileSha256 and fileBlocks, as the engine writes
 * them). Returns the delivery record.
 */
export async function constructManuscriptDelivery(root: string, input: ConstructedDelivery): Promise<DeliveryRecord> {
  const store = new FileRunStore(root);
  const index = stageIndex(input.stageId);
  const deliveredAt = input.deliveredAt ?? "2026-10-04T10:00:00.000Z";
  const directory = stageDirectory(input.stageId);
  const state = initialRunState(deliveredAt);
  state.position = { stageId: LIGHTWEIGHT_STAGES[index + 1]?.id ?? null, delivered: LIGHTWEIGHT_STAGES.slice(0, index + 1).map(stage => stage.id) };
  if (state.position.stageId === null) state.machine = { kind: "flow_complete" };
  await store.writeState(state);
  const body = input.body ?? `${MANUSCRIPT_PDF_FIXTURE}\nStage body of ${input.stageId}.\n`;
  await store.writeText(`${directory}/body.md`, body);
  const fileSha256: Record<string, string> = { [`${directory}/body.md`]: sha256(body) };
  const blocks: NonNullable<DeliveryRecord["fileBlocks"]> = [];
  for (const file of input.files ?? []) {
    const saved = `${directory}/files/${file.saved ?? file.givenName}`;
    await store.writeText(saved, file.content);
    fileSha256[saved] = sha256(file.content);
    blocks.push({ path: saved, givenName: file.givenName, manuscript: file.manuscript ?? true, terminated: file.terminated ?? true });
  }
  for (const file of input.taskFiles ?? []) await store.writeText(file.path, file.content);
  if (input.registry?.length) for (const line of input.registry) await store.appendLine("run/files.jsonl", JSON.stringify(line));
  const delivery: DeliveryRecord = {
    schemaVersion: 1, stageId: input.stageId, stageNumber: index + 1, callIds: [`call-00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`], rawAnswerPaths: [],
    bodyPath: `${directory}/body.md`, researchNote: { givenSeparately: false, path: "run/current-research.md" }, issuesAndRevisions: { givenSeparately: false, path: null },
    files: blocks.map(block => block.path), fileSha256, fileBlocks: blocks, manuscriptFiles: blocks.filter(block => block.manuscript).map(block => block.path),
    incomplete: false, author: { kind: "api", declared: false }, model: { id: "fixture-model" }, localNotes: [],
    pdf: { status: "pending" }, deliveredAt, definitionVersion: "0.7.0", definitionContentSha256: "0".repeat(64), releaseFingerprint: "0".repeat(64),
  };
  await store.writeJson(`${directory}/delivery.json`, delivery);
  return delivery;
}

/** A new task (LightweightEngine.createTask in a temporary directory) with an author snapshot (unless null) and a constructed delivery. */
export async function constructedManuscriptTask(t: TestContext, input: ConstructedDelivery & { authors?: unknown[] | null }): Promise<{ root: string; delivery: DeliveryRecord }> {
  const authors = input.authors === undefined ? [AUTHOR_A] : input.authors;
  const root = await LightweightEngine.createTask(await tempDirectory(t), {
    extraFiles: authors === null ? [] : [{ path: "service/authors/authors-0001.json",
      content: `${JSON.stringify({ schemaVersion: 1, version: 1, savedAt: "2026-10-04T09:00:00.000Z", source: "defaults_at_creation", authors }, null, 2)}\n` }],
  });
  return { root, delivery: await constructManuscriptDelivery(root, input) };
}

/** Writes another version of the task's author snapshot (as the service's Save Authors does: a new file, the earlier ones kept). */
export async function saveAuthorSnapshot(root: string, version: number, authors: unknown[]): Promise<void> {
  await new FileRunStore(root).writeJson(`service/authors/authors-${String(version).padStart(4, "0")}.json`,
    { schemaVersion: 1, version, savedAt: `2026-10-04T11:0${version}:00.000Z`, source: "user", authors });
}

/** A compiler that never runs TeX: it records each input (with the bytes of its files) and answers a tiny PDF, or fails when told to. */
export class RecordingCompiler {
  readonly inputs: CompileInput[] = [];
  /** Fails the compiles this returns true for. */
  failWhen: (input: CompileInput) => boolean = () => false;
  hold: Promise<void> | null = null;
  log = "recorded compile";
  warnings: string[] | undefined;
  readonly compile: TexCompiler = async input => {
    this.inputs.push(input);
    if (this.hold) await this.hold;
    if (input.signal.aborted) return { pdf: null, log: "aborted", timedOut: false, aborted: true, failure: "The compile was stopped." } satisfies CompileResult;
    if (this.failWhen(input)) return { pdf: null, log: "! Injected compile failure.", timedOut: false, aborted: false, failure: "XeLaTeX pass 1 ended with exit code 1." };
    return { pdf: Buffer.from(`%PDF-1.4\n% recorded ${input.main ?? "reading.tex"} ${this.inputs.length}\n%%EOF\n`), log: this.log, timedOut: false, aborted: false, failure: null,
      ...(this.warnings ? { warnings: [...this.warnings] } : {}) };
  };
  /** The manuscript compiles (they name a main file). */
  get manuscripts(): CompileInput[] { return this.inputs.filter(input => input.main !== undefined); }
}

function crc32(bytes: Buffer): number {
  let value = 0xffffffff;
  for (const byte of bytes) { value ^= byte; for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0); }
  return (value ^ 0xffffffff) >>> 0;
}

/** A complete RGB PNG of the given size, each pixel the given colour (made here, so tests have a real image without a file). */
export function syntheticPng(width = 4, height = 3, rgb: [number, number, number] = [200, 40, 40]): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4); length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 2;
  const rows = Buffer.concat(Array.from({ length: height }, () => Buffer.concat([Buffer.from([0]), ...Array.from({ length: width }, () => Buffer.from(rgb))])));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}

/** The entries of a store-method ZIP: name and bytes, each checked against its sizes (as exports.test.ts reads the task export). */
export function readStoreZip(zip: Buffer): Map<string, Buffer> {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.ok(end >= 0, "end of central directory");
  const count = zip.readUInt16LE(end + 10);
  let offset = zip.readUInt32LE(end + 16);
  const entries = new Map<string, Buffer>();
  for (let index = 0; index < count; index++) {
    assert.equal(zip.readUInt32LE(offset), 0x02014b50);
    const size = zip.readUInt32LE(offset + 20), nameLength = zip.readUInt16LE(offset + 28), local = zip.readUInt32LE(offset + 42);
    const name = zip.subarray(offset + 46, offset + 46 + nameLength).toString("utf8");
    assert.equal(zip.readUInt32LE(local), 0x04034b50);
    const dataStart = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    entries.set(name, Buffer.from(zip.subarray(dataStart, dataStart + size)));
    offset += 46 + nameLength + zip.readUInt16LE(offset + 30) + zip.readUInt16LE(offset + 32);
  }
  return entries;
}

/** Writes the entries of a bundle below a directory (the V2 layer compiles them again). */
export async function unpack(entries: Map<string, Buffer>, directory: string): Promise<void> {
  for (const [name, bytes] of entries) {
    const target = path.join(directory, ...name.split("/"));
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, bytes);
  }
}

// One directory for the flow-complete template of a test file, removed after its last test (built once per process, copied by each test).
let completeTemplate: Promise<{ parent: string; root: string }> | null = null;
after(async () => { if (completeTemplate) await removeTempDirectory((await completeTemplate).parent); });

/**
 * The manuscript fixture of part A (helpers/manuscriptMatrix.ts: Manuscript Draft's body registered, Manuscript Review with paper.tex and
 * refs.bib) driven on through Journal-Fit Review (no manuscript files) and the Final Report: flow_complete. Built once per process.
 */
export function afterFinalReport(): Promise<string> {
  completeTemplate ??= (async () => {
    const parent = await fs.mkdtemp(path.join(os.tmpdir(), TEMP_PREFIX));
    const pooled = await sharedRealTemplate("after-final-report", parent);
    if (pooled) return { parent, root: pooled.root };
    const root = path.join(parent, path.basename(await afterManuscriptReview()));
    await fs.cp(await afterManuscriptReview(), root, { recursive: true });
    const engine = await restart(root, { provider: new ScriptedProvider(manuscriptAnswer) });
    for (let step = 0; step < 2; step++) assert.equal((await engine.advance()).rejection, undefined);
    assert.equal((await readState(root)).machine.kind, "flow_complete");
    return { parent, root };
  })();
  return completeTemplate.then(template => template.root);
}

/**
 * A service (helpers/lightweightHttp.ts startHarness) whose app-data holds a copy of a template task with an author snapshot, started
 * after the copy, so its startup scan queues the task's PDFs. Returns the harness, the task id and its root.
 */
export async function serviceWithTask(t: TestContext, template: string, options: { compiler?: RecordingCompiler; authors?: unknown[] } & Omit<NonNullable<Parameters<typeof startHarness>[1]>, "compiler"> = {}) {
  const appData = await tempDirectory(t);
  const tasksRoot = path.join(appData, "lightweight", "tasks");
  const taskId = path.basename(template);
  const root = path.join(tasksRoot, taskId);
  await fs.mkdir(tasksRoot, { recursive: true });
  await copyPlainFixture(template, root);
  const { compiler, authors, ...rest } = options;
  await new FileRunStore(root).writeJson("service/authors/authors-0001.json",
    { schemaVersion: 1, version: 1, savedAt: "2026-10-04T09:00:00.000Z", source: "defaults_at_creation", authors: authors ?? [AUTHOR_A] });
  const recording = compiler ?? new RecordingCompiler();
  const h = await startHarness(t, { appData, texCompiler: recording.compile, ...rest });
  await h.service.idle();
  return { h, taskId, root, compiler: recording };
}

// ---- The injection matrix of the manuscript PDF's writes (M13a B3; decision D32) ----

/** A manuscript PDF job to inject into: how its task is built, its stage, and the status its attempt ends with when nothing fails. */
export interface PdfScenario { name: string; stageId: StageId; build(t: TestContext): Promise<{ root: string }>; ends: "available" | "failed" }

const REVTEX_PAPER = `% ${MANUSCRIPT_PDF_FIXTURE}\n\\documentclass[aps,prd,reprint]{revtex4-2}\n\\begin{document}\nText \\cite{a}.\n\\includegraphics{working/plot}\n\\bibliography{refs}\n\\end{document}\n`;

/**
 * The scenarios: a Markdown draft (Manuscript Draft's body) with a program's figure and the task's author snapshot; REVTeX source with its
 * .bib (saved as refs-2.bib) and a task figure; and a manuscript whose main file cannot be told (one write: the failed attempt).
 */
export const PDF_SCENARIOS: Record<"markdown" | "revtex" | "unplanned", PdfScenario> = {
  markdown: { name: "a Markdown manuscript with a figure and the author snapshot", stageId: "manuscript_draft", ends: "available",
    build: t => constructedManuscriptTask(t, { stageId: "manuscript_draft", body: `# ${MANUSCRIPT_PDF_FIXTURE}\n\n## Abstract\n\nA fixture.\n\n## Results\n\n![A plot](working/plot.png)\n`,
      taskFiles: [{ path: "working/plot.png", content: syntheticPng() }] }) },
  revtex: { name: "REVTeX source with its .bib and a task figure", stageId: "manuscript_review", ends: "available",
    build: t => constructedManuscriptTask(t, { stageId: "manuscript_review", files: [{ givenName: "paper.tex", content: REVTEX_PAPER }, { givenName: "refs.bib", saved: "refs-2.bib", content: "@misc{a, title={A}}\n" }],
      taskFiles: [{ path: "working/plot.png", content: syntheticPng() }] }) },
  unplanned: { name: "a manuscript whose main file cannot be told", stageId: "manuscript_review", ends: "failed",
    build: t => constructedManuscriptTask(t, { stageId: "manuscript_review", files: [{ givenName: "a.md", content: "# A\n" }, { givenName: "b.md", content: "# B\n" }] }) },
};

/** A write's label with its attempt id and figure checksum made general. */
export const normalizePdfWrite = (write: string) => write.replace(/attempt-[0-9a-f-]{36}/g, "attempt-<id>").replace(/figure-[0-9a-f]{64}/g, "figure-<sha>");

/** The writes of a scenario's manuscript job (everything it writes is under presentations/), normalized. */
export async function pdfScenarioWrites(t: TestContext, scenario: PdfScenario): Promise<string[]> {
  const { root } = await scenario.build(t);
  const writes: string[] = [];
  const queue = new PdfQueue({ compiler: new RecordingCompiler().compile, store: { beforeWrite: (relative, mutation) => { if (mutation !== "unlock") writes.push(`${mutation}:${relative}`); } } });
  queue.enqueue(root, scenario.stageId, "delivery", "manuscript");
  await queue.idle();
  assert.ok(writes.every(write => /^[a-z]+:presentations\//.test(write)), writes.join(", "));
  return writes.map(normalizePdfWrite);
}

/**
 * One cell: the scenario's job with write #index (of the presentations/ writes) failed or crashed. Then: the injected write is the one
 * named; the job wrote nothing outside its manuscript directory; the delivery and the run state are untouched; every attempt directory
 * on disk is named by the status (before and after the recovery); the status, when written, is readable and every attempt recorded
 * available has its PDF; a retry (after a failure) or the delivery scan of a restarted process (after a crash) ends the stage's manuscript PDF as the
 * scenario ends without injection, with no attempt left pending and the earlier attempts' files unchanged. Nothing calls a model (the
 * queue has no provider; only the recording compiler runs).
 */
export async function pdfCell(t: TestContext, scenario: PdfScenario, index: number, mode: "fail" | "crash", label: string): Promise<void> {
  const { root } = await scenario.build(t);
  const stages = await snapshotTree(path.join(root, "stages"));
  const state = await readState(root);
  const inject = armedInjector(relative => relative.startsWith("presentations/"));
  const compiler = new RecordingCompiler();
  // Every write the job attempts, the injected one and those after it included (the injector records only until it fires).
  const attempted: string[] = [];
  const queue = new PdfQueue({ compiler: compiler.compile, store: { beforeWrite: (relative, mutation) => {
    if (mutation !== "unlock") attempted.push(`${mutation}:${relative}`);
    inject.hook(relative, mutation);
  } } });
  inject.arm(index, mode);
  queue.enqueue(root, scenario.stageId, "delivery", "manuscript");
  await queue.idle();
  assert.equal(normalizePdfWrite(inject.state.writes[index] ?? "(no such write)"), label, "the injected write is the one the cell names");
  assert.ok(inject.state.fired);
  inject.disarm();
  assert.deepEqual(snapshotChanges(stages, await snapshotTree(path.join(root, "stages"))), [], "the delivery is untouched");
  assert.deepEqual(await readState(root), state, "the run state is untouched");
  const store = new FileRunStore(root);
  const directory = `presentations/${stageDirectory(scenario.stageId).slice("stages/".length)}/manuscript`;
  assert.ok(attempted.every(write => write.includes(`:${directory}/`)), `the job writes only its manuscript directory: ${attempted.join(", ")}`);
  // Every attempt directory on disk is named by the status (an attempt is recorded before anything of it is written).
  const recorded = async () => {
    const status = await readManuscriptPdfStatus(store, scenario.stageId);
    const folders = (await store.list(directory)).filter(name => name.startsWith("attempt-"));
    assert.deepEqual(folders.filter(name => !status?.attempts.some(attempt => attempt.attemptId === name)), [], "no attempt directory without its record");
    return status;
  };
  const after = await recorded();
  for (const attempt of after?.attempts ?? []) if (attempt.status === "available") assert.ok((await store.readBytes(attempt.pdfPath!)).subarray(0, 5).toString("latin1") === "%PDF-");
  const earlier = after ? await snapshotTree(path.join(root, ...directory.split("/"))) : {};
  // Recovery: a retry after a failure, the delivery scan of a restarted process after a crash (or when the attempt was left pending).
  const clean = new PdfQueue({ compiler: compiler.compile });
  if (after?.status === "pending" || mode === "crash") await clean.enqueueDelivered(root);
  if ((await readManuscriptPdfStatus(store, scenario.stageId))?.status !== "pending" && !clean.pending(root, scenario.stageId, "manuscript")) clean.enqueue(root, scenario.stageId, "retry", "manuscript");
  await clean.idle();
  const final = (await recorded())!;
  assert.equal(final.status, scenario.ends, JSON.stringify(final.attempts.map(attempt => [attempt.reason, attempt.status, attempt.error])));
  assert.ok(!final.attempts.some(attempt => attempt.status === "pending"), "no attempt is left pending");
  if (scenario.ends === "available") assert.equal((await store.readBytes(final.current!.pdfPath)).subarray(0, 5).toString("latin1"), "%PDF-");
  // The files of the earlier attempts are as they were (a new attempt has its own directory; status.json is rewritten).
  const now = await snapshotTree(path.join(root, ...directory.split("/")));
  for (const [entry, value] of Object.entries(earlier)) if (!entry.endsWith("/") && entry !== "status.json") assert.equal(now[entry], value, `${entry} is unchanged`);
}

/** The quick layer's write points (decision D32): the start (the pending status), the attempt directory, the end (the PDF, the final status) and the failure. */
export const QUICK_PDF_WRITE_POINTS: { scenario: keyof typeof PDF_SCENARIOS; label: string; occurrence: number | "last" }[] = [
  { scenario: "markdown", label: "write:presentations/22-manuscript_draft/manuscript/status.json", occurrence: 1 },
  { scenario: "markdown", label: "write:presentations/22-manuscript_draft/manuscript/attempt-<id>/source/manuscript.tex", occurrence: 1 },
  { scenario: "markdown", label: "write:presentations/22-manuscript_draft/manuscript/attempt-<id>/manuscript.pdf", occurrence: 1 },
  { scenario: "markdown", label: "write:presentations/22-manuscript_draft/manuscript/status.json", occurrence: "last" },
  { scenario: "revtex", label: "write:presentations/23-manuscript_review/manuscript/attempt-<id>/source/refs.bib", occurrence: 1 },
  { scenario: "revtex", label: "write:presentations/23-manuscript_review/manuscript/attempt-<id>/figures.json", occurrence: 1 },
  { scenario: "unplanned", label: "write:presentations/23-manuscript_review/manuscript/status.json", occurrence: 1 },
];
