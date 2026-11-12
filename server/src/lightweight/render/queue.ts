// PDF queue for reading versions (implementation plan M5 item 4; charter 4, 7, 10.1). A PDF is never on
// the commit path: after a stage is delivered its reading version is compiled asynchronously, and the
// compile status is recorded separately from the delivery record, in
// presentations/NN-<stageId>/status.json (pending, available or failed). Every attempt keeps its own
// directory (reading.tex, reading.pdf, compile.log); nothing is deleted, so earlier PDFs stay
// available. A failed compile keeps the TeX and the stage body and is reported in the status. Retrying
// or regenerating compiles again from the saved stage files and never calls a model (the queue has no
// provider). Queued work is not persisted as such: a stage whose status is missing or pending is
// compiled again when the service starts (an attempt left pending by a stopped process is marked
// interrupted and a new attempt resumes it). A stage that is queued or compiling in this process is
// never queued again by the delivery scan (its status is pending because it compiles now), and a
// retry or regenerate while it is queued or compiling joins that job. An attempt this process started
// and left pending (its final status could not be written) is not resumed by the delivery scan: the
// process did not stop; it is compiled again by a retry or at the next start. A job that fails before
// its attempt is recorded (a stage file cannot be read) records a failed attempt when the status can
// be written; every local failure of a job is also passed to onError (the task activity and the view). M10a review,
// batch 2: a stage that is no longer delivered, or whose redo is pending (run/redo-intent.json), is not queued by the
// delivery scan, and a job for it writes nothing (its delivery went to history/ with its reading version). M10a review,
// batch 3: a job writes on the task's edit queue, which a redo holds throughout, and writes its result only while the
// stage still has the delivery it compiled (run below).
//
// M13a B3 (implementation plan M13a item 2; charter 4, 6, 10.1; decisions D6, D10-D12, D16, D17): a job has a kind. "reading" is the
// reading version above; "manuscript" is the manuscript PDF of a manuscript stage whose delivery registered a manuscript
// (researchRecords.ts registeredManuscript), beside its reading version: its status in presentations/NN-<stageId>/manuscript/status.json
// (the same shape) and each attempt in manuscript/attempt-<uuid>/: source/ (every byte compiled, at the path it was compiled at: the main
// file, the other manuscript files, the task files they name, the figure copies), author-snapshot.json (a Markdown manuscript), figures.json,
// compile.log (the layout first, then the compiler's output) and manuscript.pdf. What an attempt compiles is render/manuscript/prepare.ts's;
// its attempt adds format, mainFile, sourceDirectory, authorSnapshot, figures and manuscriptFiles (the edit-chain version of each
// registered file it read). The same queue, one compile at a time, the same edit-queue and same-delivery rules; the manuscript compile has
// its own time limit (MANUSCRIPT_COMPILE_TIMEOUT_MS). A manuscript stage is queued: when its delivery registered a manuscript and it has no
// status yet (delivery); when its status is pending from a stopped process (resume); when the edit chain names other versions of its files
// than its latest attempt compiled (edit: a user edit, or a change outside the application the engine or registerLocalChanges registered),
// by the delivery scan; at once on an edit through the service; by retry and regenerate. Before a manuscript job reads the files, the
// service registers changes made outside the application once the Final Report is delivered (beforeManuscript; decision D6). A main file
// that cannot be told, a refused path (decision D17) or a file that cannot be read is a failed attempt with the reason; nothing is compiled
// and the delivery is not affected. onAttemptEnd is called when a job of either kind has ended (part D's local conclusion), and
// pdfInventory reads every PDF of a task (pure read). M13a part D: busyWith says whether a job of a task is queued or compiling (the
// static rule of the local part of the Final Report: it is written when the last job of the task has ended).
// A recognized amsmath split placement error in generated Markdown TeX permits one local recovery compile within the job.
// Each compile has its own recorded attempt and source. An interrupted recovery is not automatically repeated.
import { randomUUID } from "node:crypto";
import type { DeliveryRecord } from "../commit.js";
import { onEditQueue, readEdits, type EditRecord } from "../edits.js";
import { checkTaskIdentity, LIGHTWEIGHT_FLOW_ID } from "../identity.js";
import { inheritedPresentationDirectory } from "../linkedRunRecords.js";
import { pendingRedo } from "../redoHistory.js";
import { isManuscriptStage, registeredManuscript } from "../researchRecords.js";
import { isStageId, stageDirectory, type StageId } from "../stages.js";
import { FileRunStore, type StoreOptions } from "../store.js";
import { sha256Bytes } from "../userFiles.js";
import { compileWithXelatex, MANUSCRIPT_COMPILE_TIMEOUT_MS, PDF_COMPILE_TIMEOUT_MS, type CompileInput, type CompileResult, type TexCompiler } from "./compile.js";
import { MANUSCRIPT_RENDERER } from "./manuscript/article.js";
import { recoverMarkdownSplitTex } from "./readingMath.js";
import type { FigureListEntry } from "./manuscript/figures.js";
import type { ManuscriptFormat } from "./manuscript/plan.js";
import { manuscriptFileVersions, prepareManuscript, type ManuscriptFileVersion, type ManuscriptInput } from "./manuscript/prepare.js";
import { READING_VERSION_RENDERER, readingVersionTex } from "./readingVersion.js";

export type PdfStatus = "pending" | "available" | "failed";
/**
 * edit (M10a): the stage body was edited by the user; the reading version is compiled again from the new version. M13a B3: a manuscript
 * PDF's edit is a registered change of one of its files (a user edit, or a change found outside the application).
 */
export type PdfReason = "delivery" | "resume" | "retry" | "regenerate" | "edit";
/** M13a B3 (decision D10): the reading version of a stage, or the manuscript PDF of a manuscript stage. */
export type PdfKind = "reading" | "manuscript";
/**
 * How a job ended (onAttemptEnd): the status its attempt was recorded with (pending: its end could not be written, so it stays pending
 * and resumes later), or none: nothing was written (the stage no longer has the delivery the job was for, or registered no manuscript).
 */
export type PdfAttemptEnd = PdfStatus | "none";

/** A file an attempt was made from; a manuscript attempt says more of each (render/manuscript/prepare.ts ManuscriptInput). */
export type PdfInput = { path: string; bytes: number; sha256: string } & Partial<Omit<ManuscriptInput, "path" | "bytes" | "sha256">>;

export interface PdfAttempt {
  attemptId: string;
  number: number;
  reason: PdfReason;
  /** pending while it compiles; interrupted when the process stopped during it. */
  status: PdfStatus | "interrupted";
  renderer: string;
  startedAt: string;
  completedAt: string | null;
  /** null when no TeX could be made (a stage file could not be read). */
  texPath: string | null;
  pdfPath: string | null;
  logPath: string | null;
  error: string | null;
  /** The stage files the reading version was made from (observable facts); for a manuscript PDF, every file it compiled (M13a B3). */
  inputs: PdfInput[];
  /**
   * Characters of the TeX that no font of the reading version has a glyph for, as the final XeLaTeX pass reported them
   * (M9, batch other-flow; m9-defects.md F1): they are missing from the PDF, which is available all the same. Present only
   * when there are some.
   */
  missingCharacters?: MissingCharacter[];
  /**
   * What the compile went on despite (M13a B1, decision D13; render/compile.ts CompileResult.warnings): BibTeX ended with exit
   * code 1 or 2 and its .bbl was used, or the final XeLaTeX pass reported undefined citations or references. Present only when
   * there are some, on an available or a failed attempt alike. M13a B3: a manuscript attempt also says here what its preparation went on
   * despite (an image not embedded, a file named but not found, a file whose bytes are not its registered version, no author snapshot).
   */
  warnings?: string[];
  // M13a B3 (decisions D10-D12, D16): the fields of a manuscript PDF's attempt (absent on a reading version's).
  /** REVTeX source compiled as written, a Markdown manuscript typeset by the application, or none: the main file could not be told. */
  format?: ManuscriptFormat;
  /** The main file's task path (the .tex, or the Markdown file or stage body); null when there is none. */
  mainFile?: string | null;
  /** source/ in the attempt's directory: every byte compiled, at the path it was compiled at; null when nothing was compiled. */
  sourceDirectory?: string | null;
  /** The task's author snapshot a Markdown manuscript was typeset with (copied as author-snapshot.json beside source/); null otherwise. */
  authorSnapshot?: { path: string; version: number; sha256: string } | null;
  /** The figure list (also figures.json beside source/): v4's fields are null, never made up (decision D16). */
  figures?: FigureListEntry[];
  /** The registered manuscript files with the edit-chain version each had when the attempt read it (the delivery scan compares them). */
  manuscriptFiles?: ManuscriptFileVersion[];
  /** BibTeX: auto (when the first pass's .aux names a database) or never; absent when nothing was compiled. */
  bibtex?: "auto" | "never";
  /** A local presentation repair, bound to the original failed compile in this stage. */
  technicalRescue?: { kind: "amsmath-split-placement"; sourceAttemptId: string };
}

/** A character XeLaTeX reported as missing from a font, with how often the final pass reported it. */
export interface MissingCharacter { character: string; codePoint: string; font: string; count: number }

/**
 * The characters the final XeLaTeX pass of a compile output reported as missing ("Missing character: There is no ⁴
 * (U+2074) in font Latin Modern Roman 10 Regular", with or without a closing "!"), in the order first reported. Earlier
 * passes are left out: every pass reports the same characters. A font name that TeX broke onto the next line is kept as
 * far as it stands on the line of the message.
 */
export function missingCharactersOf(log: string): MissingCharacter[] {
  const passes = log.split(/^(?=--- XeLaTeX pass \d+ )/m);
  const last = passes.length > 1 ? passes.at(-1)! : log;
  const found = new Map<string, MissingCharacter>();
  for (const match of last.matchAll(/^Missing character: There is no (.+?) \(U\+([0-9A-F]{4,6})\) in font ([^\r\n]*?)!?\r?$/gm)) {
    const key = `${match[2]} ${match[3]}`;
    const entry = found.get(key) ?? { character: match[1], codePoint: `U+${match[2]}`, font: match[3].trim(), count: 0 };
    entry.count++;
    found.set(key, entry);
  }
  return [...found.values()];
}

/** presentations/NN-<stageId>/status.json */
export interface PdfStageStatus {
  schemaVersion: 1;
  stageId: StageId;
  /** The status of the latest attempt. */
  status: PdfStatus;
  /** The latest PDF that is available (possibly from an earlier attempt), or null. */
  current: { attemptId: string; pdfPath: string } | null;
  attempts: PdfAttempt[];
  updatedAt: string;
}

export const presentationDirectory = (stageId: StageId) => `presentations/${stageDirectory(stageId).slice("stages/".length)}`;
export const pdfStatusPath = (stageId: StageId) => `${presentationDirectory(stageId)}/status.json`;
/** M13a B3: presentations/NN-<stageId>/manuscript/, the manuscript PDF's status and attempts (decision D10). */
export const manuscriptPdfDirectory = (stageId: StageId) => `${presentationDirectory(stageId)}/manuscript`;
export const manuscriptPdfStatusPath = (stageId: StageId) => `${manuscriptPdfDirectory(stageId)}/status.json`;
/** The directory of a kind's attempts and its status file. */
export const pdfDirectoryOf = (stageId: StageId, kind: PdfKind) => (kind === "reading" ? presentationDirectory(stageId) : manuscriptPdfDirectory(stageId));
export const pdfStatusPathOf = (stageId: StageId, kind: PdfKind) => `${pdfDirectoryOf(stageId, kind)}/status.json`;

export interface PdfQueueOptions {
  compiler?: TexCompiler;
  timeoutMs?: number;
  /** M13a B3: the time limit of a manuscript compile (default MANUSCRIPT_COMPILE_TIMEOUT_MS; decision D13). */
  manuscriptTimeoutMs?: number;
  clock?: () => Date;
  /** Store options (tests inject write failures and crashes). */
  store?: StoreOptions;
  /** A job ended with a local error (reported to the task activity and the view by the service). */
  onError?: (taskRoot: string, stageId: StageId, error: string) => void | Promise<void>;
  /**
   * M13a B3 (for part D): a job of either kind has ended, with what it recorded (PdfAttemptEnd). Called once per job after it left the
   * queue's running jobs (so pending() no longer names it; a job queued again for the stage meanwhile is pending), off the edit queue,
   * and awaited before the next job starts; a failure of it is ignored here. Not called once the queue is disposed.
   */
  onAttemptEnd?: (taskRoot: string, stageId: StageId, kind: PdfKind, end: PdfAttemptEnd) => void | Promise<void>;
  /**
   * M13a B3 (decision D6): called before a manuscript job reads the files (off the edit queue): the service registers changes made
   * outside the application once the Final Report is delivered (service.ts registerLocalChanges). It reports its own failure; the job
   * goes on either way.
   */
  beforeManuscript?: (taskRoot: string, stageId: StageId) => Promise<void>;
}

/** Recent job errors kept in memory (each is also passed to onError). */
const QUEUE_ERROR_LIMIT = 100;

interface Job { taskRoot: string; stageId: StageId; reason: PdfReason; kind: PdfKind }

/** Reads the PDF status of a stage; null when none is recorded yet (the stage's PDF is pending). Pure read. */
export async function readPdfStatus(store: FileRunStore, stageId: StageId): Promise<PdfStageStatus | null> {
  return store.readOptionalJson<PdfStageStatus>(pdfStatusPath(stageId));
}

/** M13a B3: the manuscript PDF status of a stage (manuscript/status.json); null when none is recorded yet. Pure read. */
export async function readManuscriptPdfStatus(store: FileRunStore, stageId: StageId): Promise<PdfStageStatus | null> {
  return store.readOptionalJson<PdfStageStatus>(manuscriptPdfStatusPath(stageId));
}

/** M13a B3: whether two lists of registered files and versions name the same files at the same versions (the delivery scan's edit rule). */
function sameVersions(compiled: readonly ManuscriptFileVersion[], now: readonly ManuscriptFileVersion[]): boolean {
  return compiled.length === now.length && now.every(file => compiled.some(item => item.path === file.path && item.version === file.version));
}

export class PdfQueue {
  private readonly jobs: Job[] = [];
  private readonly queued = new Set<string>();
  /** The job compiling now (by key), from the moment it leaves the queue until it ended. */
  private readonly running = new Map<string, Job>();
  /** Attempts started by this process: one of them left pending did not stop with a process. */
  private readonly ownAttempts = new Set<string>();
  /** Stages edited while they compiled (M10a): queued again when that compile ends. */
  private readonly again = new Map<string, Job>();
  private draining: Promise<void> | null = null;
  private current: AbortController | null = null;
  private disposed = false;
  /** Recent jobs that ended with a local error; each is also passed to onError (the service reports it). */
  readonly errors: { taskRoot: string; stageId: StageId; error: string; at: string }[] = [];

  constructor(private readonly options: PdfQueueOptions = {}) {}

  private now(): string { return (this.options.clock?.() ?? new Date()).toISOString(); }
  private store(taskRoot: string): FileRunStore { return new FileRunStore(taskRoot, this.options.store); }
  private key(job: Pick<Job, "taskRoot" | "stageId" | "kind">): string { return `${job.taskRoot}\u0000${job.stageId}\u0000${job.kind}`; }

  /**
   * Queues one compile of a stage's reading version, or (M13a B3) of a manuscript stage's manuscript PDF (no model is ever called).
   * Returns the job that will compile it: this one, or the one already queued or compiling for it (a stage has at most one job of
   * each kind waiting or running; a retry or regenerate meanwhile joins it). null after dispose, and for a manuscript job of a stage
   * that is not a manuscript stage.
   */
  enqueue(taskRoot: string, stageId: StageId, reason: PdfReason, kind: PdfKind = "reading"): { reason: PdfReason; state: "queued" | "compiling"; joined: boolean } | null {
    if (this.disposed || !isStageId(stageId) || (kind === "manuscript" && !isManuscriptStage(stageId))) return null;
    const job: Job = { taskRoot, stageId, reason, kind };
    const existing = this.pending(taskRoot, stageId, kind);
    // An edit while the stage compiles from its earlier body (M10a): the stage is compiled once more after that job.
    if (existing?.state === "compiling" && reason === "edit") this.again.set(this.key(job), job);
    if (existing) return { ...existing, joined: true };
    this.queued.add(this.key(job));
    this.jobs.push(job);
    this.kick();
    return { reason, state: "queued", joined: false };
  }

  /** The job of a kind queued or compiling for a stage in this process, or null (pure read). */
  pending(taskRoot: string, stageId: StageId, kind: PdfKind = "reading"): { reason: PdfReason; state: "queued" | "compiling" } | null {
    const key = this.key({ taskRoot, stageId, kind });
    const compiling = this.running.get(key);
    if (compiling) return { reason: compiling.reason, state: "compiling" };
    const queued = this.queued.has(key) ? this.jobs.find(job => this.key(job) === key) : undefined;
    return queued ? { reason: queued.reason, state: "queued" } : null;
  }

  /** How many jobs wait and how many compile now, over every task (pure read; diagnostics and tests). */
  size(): { queued: number; compiling: number } { return { queued: this.jobs.length, compiling: this.running.size }; }

  /**
   * M13a part D (the static rule of the local part of the Final Report): whether a job of either kind is queued or compiling for the task in
   * this process (pure read). In onAttemptEnd the ended job is no longer counted, and a job queued again for its stage meanwhile is.
   */
  busyWith(taskRoot: string): boolean {
    return this.jobs.some(job => job.taskRoot === taskRoot) || [...this.running.values()].some(job => job.taskRoot === taskRoot);
  }

  /**
   * Queues every delivered stage of a task whose PDF has no status yet (delivery) or is pending
   * (resume: the compile did not finish because a process stopped). Used after each operation of the
   * service and at startup. A stage queued or compiling in this process, or whose pending attempt this
   * process started (its final status could not be written), is not queued: nothing stopped. Tasks of
   * another flow are never written. M13a B3: the manuscript PDF of each delivered manuscript stage likewise (scanManuscript).
   */
  async enqueueDelivered(taskRoot: string): Promise<void> {
    const store = this.store(taskRoot);
    // A task of another flow is never written (only flowId is compared, charter 1.1).
    if (checkTaskIdentity(await store.readJson<unknown>("task.json").catch(() => null), LIGHTWEIGHT_FLOW_ID).kind === "flow_mismatch") return;
    const state = await store.readState().catch(() => null);
    if (!state) return;
    // A stage whose redo is pending is still listed as delivered while its delivery may be in history/ already: it has
    // nothing to compile until the redo is completed or rolled back (M10a review, batch 2).
    const redoing = (await pendingRedo(store).catch(() => null))?.stageId ?? null;
    // run/edits.jsonl, read once for the manuscript stages that need it (null: unreadable, so no change of their files is judged).
    let edits: Promise<EditRecord[] | null> | null = null;
    const editsNow = () => (edits ??= readEdits(store).catch(() => null));
    for (const stageId of state.position.delivered) {
      if (stageId === redoing) continue;
      if (isManuscriptStage(stageId)) await this.scanManuscript(store, stageId, editsNow);
      // Queued or compiling now: its pending status is this process's own compile, not an interrupted one.
      if (this.pending(taskRoot, stageId)) continue;
      const status = await readPdfStatus(store, stageId).catch(() => undefined);
      if (status === undefined) continue; // unreadable: left as it is, reported by the view
      if (status === null) this.enqueue(taskRoot, stageId, "delivery");
      else if (status.status === "pending" && !status.attempts.some(attempt => attempt.status === "pending" && this.ownAttempts.has(attempt.attemptId)))
        this.enqueue(taskRoot, stageId, "resume");
    }
  }

  /**
   * M13a B3: the delivery scan of a manuscript stage's manuscript PDF. Not when its job is queued or compiling here. A status left
   * pending by a stopped process: resume. No status yet while its delivery registered a manuscript: delivery. Otherwise, when the edit
   * chain (run/edits.jsonl) names other versions of the registered files than the latest attempt read (manuscriptFiles): edit, so a
   * change the engine registered while preparing a request, or registerLocalChanges after the Final Report, is compiled too (an attempt
   * that recorded no versions, and an unreadable edit record, judge nothing). Unreadable records are left as they are (the view says so).
   */
  private async scanManuscript(store: FileRunStore, stageId: StageId, editsNow: () => Promise<EditRecord[] | null>): Promise<void> {
    if (this.pending(store.root, stageId, "manuscript")) return;
    const status = await readManuscriptPdfStatus(store, stageId).catch(() => undefined);
    if (status === undefined) return;
    if (status?.status === "pending") {
      if (!status.attempts.some(attempt => attempt.status === "pending" && this.ownAttempts.has(attempt.attemptId))) this.enqueue(store.root, stageId, "resume", "manuscript");
      return;
    }
    const delivery = await store.readOptionalJson<DeliveryRecord>(`${stageDirectory(stageId)}/delivery.json`).catch(() => null);
    const files = delivery ? registeredManuscript({ stageId, body: delivery.bodyPath, manuscriptFiles: Array.isArray(delivery.manuscriptFiles) ? delivery.manuscriptFiles : [] }) : null;
    if (!delivery || !files) return;
    if (status === null) { this.enqueue(store.root, stageId, "delivery", "manuscript"); return; }
    const compiled = status.attempts.at(-1)?.manuscriptFiles;
    const edits = compiled ? await editsNow() : null;
    if (!compiled || !edits || compiled.some(file => file.version === null)) return;
    if (!sameVersions(compiled, manuscriptFileVersions(files, stageId, delivery.deliveredAt, edits))) this.enqueue(store.root, stageId, "edit", "manuscript");
  }

  /** Resolves when no job is queued or running. */
  async idle(): Promise<void> { while (this.draining) await this.draining; }

  /** Stops accepting jobs and aborts the running compile; its stage stays pending and resumes at the next start. */
  dispose(): void {
    this.disposed = true;
    this.jobs.length = 0;
    this.queued.clear();
    this.again.clear();
    this.current?.abort(new Error("The service is shutting down."));
  }

  private kick(): void {
    if (this.draining || this.disposed) return;
    this.draining = (async () => {
      while (this.jobs.length && !this.disposed) {
        const job = this.jobs.shift()!;
        const key = this.key(job);
        this.running.set(key, job);
        this.queued.delete(key);
        // A job that threw recorded a failed attempt when it could (startAttempt, failAttempt).
        let end: PdfAttemptEnd = "failed";
        try { end = await this.run(job); }
        catch (error) { await this.reportError(job, error); }
        finally {
          this.running.delete(key);
          const repeat = this.again.get(key);
          if (repeat) { this.again.delete(key); if (!this.disposed) { this.queued.add(key); this.jobs.push(repeat); } }
        }
        // M13a B3: after the job left the running jobs, so that the callback sees whether another job of the task is still to come.
        if (!this.disposed && this.options.onAttemptEnd) {
          try { await this.options.onAttemptEnd(job.taskRoot, job.stageId, job.kind, end); } catch { /* the callback reports its own failures */ }
        }
      }
    })().finally(() => { this.draining = null; if (this.jobs.length && !this.disposed) this.kick(); });
  }

  private async reportError(job: Job, error: unknown): Promise<void> {
    const message = error instanceof Error ? error.message : String(error);
    this.errors.push({ taskRoot: job.taskRoot, stageId: job.stageId, error: message, at: this.now() });
    if (this.errors.length > QUEUE_ERROR_LIMIT) this.errors.splice(0, this.errors.length - QUEUE_ERROR_LIMIT);
    try { await this.options.onError?.(job.taskRoot, job.stageId, message); } catch { /* reporting never hides the failure itself */ }
  }

  /**
   * An attempt left pending did not finish: a stopped process left it, or (an attempt of this process)
   * its final status could not be written. This process compiles one job of a stage at a time.
   */
  private interruptPending(status: PdfStageStatus): PdfStageStatus {
    for (const attempt of status.attempts) if (attempt.status === "pending") {
      attempt.status = "interrupted";
      attempt.completedAt = this.now();
      attempt.error = this.ownAttempts.has(attempt.attemptId)
        ? "This compile ended without its final status being saved (a local write failed); a new attempt compiled the stage again."
        : "The process stopped before this compile finished; a new attempt compiled the stage again.";
    }
    return status;
  }

  /**
   * Whether the stage has a delivery to compile now (M10a review, batch 2): delivered in run/state.json and not being
   * redone. A job for a stage redone meanwhile (a retry that arrived during the redo, say) writes nothing: a status
   * written for it would make presentations/NN-<stageId>/ again beside the reading version the redo moved to history/,
   * and the redo could then neither complete nor roll back. An unreadable state leaves the job to run as before.
   */
  private async hasDelivery(store: FileRunStore, stageId: StageId): Promise<boolean> {
    const state = await store.readState().catch(() => null);
    if (state && !state.position.delivered.includes(stageId)) return false;
    return (await pendingRedo(store).catch(() => null))?.stageId !== stageId;
  }

  /**
   * One job (M10a review, batch 3). What it writes into presentations/NN-<stageId>/ it writes on the task's edit queue,
   * which a redo holds from its intent to its end (engine.ts redoStage; redo.ts resolvePendingRedo): the start (the
   * pending attempt and its TeX) and the end (the log, the PDF and the status) each happen wholly before a redo, whose
   * step 2 then moves them to history/ with the delivery, or wholly after it. The compile itself runs off the queue.
   * At the end the job checks that the stage still has the delivery it compiled (delivery.json deliveredAt and callIds):
   * otherwise (the stage was redone meanwhile, or redone and delivered again) nothing is written, the stage's own
   * delivery (if any) is queued afresh, and the pending attempt is no longer this process's, so a redo rolled back later
   * gets it resumed by the delivery scan. Before, a compile that ended after a redo wrote presentations/NN-<stageId>/
   * again with a PDF of the earlier delivery, which the stage delivered again then showed as its own and never compiled.
   */
  private async run(job: Job): Promise<PdfAttemptEnd> {
    const store = this.store(job.taskRoot);
    // M13a B3 (decision D6): changes made outside the application after the Final Report are registered before the files are read.
    if (job.kind === "manuscript") await this.options.beforeManuscript?.(job.taskRoot, job.stageId).catch(() => undefined);
    const started = await onEditQueue(store.root, () => (job.kind === "manuscript" ? this.startManuscriptAttempt(store, job) : this.startAttempt(store, job)));
    if ("end" in started) return started.end;
    const outcome = await this.compile(started.input, job.kind);
    // Stopped by a shutdown: the attempt stays pending and the stage resumes at the next start.
    if (outcome.aborted && this.disposed) return "pending";
    const { end, recovery } = await onEditQueue(store.root, async () => {
      const end = await this.finishAttempt(store, job, started, outcome);
      const recovery = end === "failed" ? await this.startSplitRescue(store, job, started, outcome) : null;
      return { end, recovery };
    });
    if (!recovery) return end;
    if (this.disposed) return "pending";
    const recovered = await this.compile(recovery.input, job.kind);
    if (recovered.aborted && this.disposed) return "pending";
    return onEditQueue(store.root, () => this.finishAttempt(store, job, recovery, recovered));
  }

  /** A fresh compile of the same bound inputs with a narrow repair to generated TeX. Called under the edit lock. */
  private async startSplitRescue(store: FileRunStore, job: Job, failed: StartedAttempt, outcome: CompileResult): Promise<StartedAttempt | null> {
    if (this.disposed || this.again.has(this.key(job)) || job.kind !== "manuscript" || failed.attempt.format !== "markdown" || !failed.input.main
      || outcome.aborted || outcome.timedOut || !/^XeLaTeX pass \d+ ended with exit code [1-9]\d*\.$/.test(outcome.failure ?? "")
      || !/^(?:[^\r\n]*:\d+:[ \t]*|![ \t]*)?Package amsmath Error: \\begin\{split\} won't work here\.[ \t]*\r?$/m.test(outcome.log)) return null;
    const tex = recoverMarkdownSplitTex(failed.input.tex);
    if (!tex || tex === failed.input.tex || !await this.sameDelivery(store, job.stageId, failed.identity)) return null;
    // The original compile ran outside the lock. A changed or unreadable input needs its own ordinary compile.
    for (const input of failed.attempt.inputs) {
      const bytes = await store.readBytes(input.path).catch(() => null);
      if (!bytes || sha256Bytes(bytes) !== input.sha256) return null;
    }
    if (this.disposed || this.again.has(this.key(job))) return null;
    const attemptId = `attempt-${randomUUID()}`;
    const folder = `${manuscriptPdfDirectory(job.stageId)}/${attemptId}`;
    const { status } = failed;
    const attempt: PdfAttempt = {
      ...failed.attempt, attemptId, number: status.attempts.length + 1, status: "pending", startedAt: this.now(), completedAt: null,
      texPath: `${folder}/source/${failed.input.main}`, pdfPath: null, logPath: null, error: null, sourceDirectory: `${folder}/source`,
      warnings: failed.preparationWarnings?.slice(),
      technicalRescue: { kind: "amsmath-split-placement", sourceAttemptId: failed.attempt.attemptId },
    };
    const started: StartedAttempt = { ...failed, attempt, input: { ...failed.input, tex },
      logHeader: `${failed.logHeader}Technical rescue of ${failed.attempt.attemptId}. Recompiled with the split placement adapted in the generated TeX.\n` };
    status.attempts.push(attempt);
    status.status = "pending";
    status.updatedAt = this.now();
    this.ownAttempts.add(attemptId);
    await store.writeJson(manuscriptPdfStatusPath(job.stageId), status);
    await this.writeManuscriptSources(store, job, started);
    return started;
  }

  /** The delivery a job compiles, told apart from a later delivery of the same stage (after a redo). */
  private static deliveryIdentity(delivery: DeliveryRecord): string {
    return JSON.stringify([delivery.deliveredAt ?? null, delivery.callIds ?? [], delivery.bodyPath]);
  }

  /** Whether the stage still has the delivery the job compiled (hasDelivery, and the same delivery record). */
  private async sameDelivery(store: FileRunStore, stageId: StageId, identity: string): Promise<boolean> {
    if (!await this.hasDelivery(store, stageId)) return false;
    const now = await store.readJson<DeliveryRecord>(`${stageDirectory(stageId)}/delivery.json`).catch(() => null);
    return now !== null && PdfQueue.deliveryIdentity(now) === identity;
  }

  /**
   * A local failure after the attempt was recorded (a file could not be written, the TeX could not be made): the
   * attempt is reported as failed when the status can still be written; otherwise it stays pending and is resumed at
   * the next start. After a shutdown nothing is written.
   */
  private async failAttempt(store: FileRunStore, job: Job, status: PdfStageStatus, attempt: PdfAttempt, error: unknown): Promise<void> {
    if (this.disposed) return;
    attempt.status = "failed";
    attempt.completedAt = this.now();
    const message = error instanceof Error ? error.message : String(error);
    attempt.error = job.kind === "reading" ? `The reading version could not be produced: ${message}. The stage body is unchanged.`
      : `The manuscript PDF could not be produced: ${message}. The manuscript files are unchanged.`;
    status.status = "failed";
    status.updatedAt = this.now();
    await store.writeJson(pdfStatusPathOf(job.stageId, job.kind), status).catch(() => undefined);
  }

  /** The start of a job (on the edit queue): the pending attempt and its TeX; end none when the stage has nothing to compile. */
  private async startAttempt(store: FileRunStore, job: Job): Promise<StartedAttempt | { end: PdfAttemptEnd }> {
    const { stageId } = job;
    if (!await this.hasDelivery(store, stageId)) return { end: "none" };
    const attemptId = `attempt-${randomUUID()}`;
    const folder = `${presentationDirectory(stageId)}/${attemptId}`;
    let previous: PdfStageStatus | null = null;
    let statusReadable = false;
    let delivery: DeliveryRecord, body: Buffer, issues: Buffer | null;
    try {
      previous = await readPdfStatus(store, stageId);
      statusReadable = true;
      delivery = await store.readJson<DeliveryRecord>(`${stageDirectory(stageId)}/delivery.json`);
      body = await store.readBytes(delivery.bodyPath);
      issues = delivery.issuesAndRevisions.givenSeparately && delivery.issuesAndRevisions.path ? await store.readBytes(delivery.issuesAndRevisions.path) : null;
    } catch (error) {
      // A redo moved the stage's delivery away meanwhile: there is nothing to compile, and nothing is written or reported.
      if (!await this.hasDelivery(store, stageId)) return { end: "none" };
      // The stage files could not be read, so no TeX was made: a failed attempt is recorded (the stage
      // body is unchanged) when the status itself could be read; an unreadable status is never replaced.
      if (statusReadable && !this.disposed) {
        const status = this.interruptPending(previous ?? { schemaVersion: 1, stageId, status: "pending", current: null, attempts: [], updatedAt: this.now() });
        status.attempts.push({ attemptId, number: status.attempts.length + 1, reason: job.reason, status: "failed", renderer: READING_VERSION_RENDERER,
          startedAt: this.now(), completedAt: this.now(), texPath: null, pdfPath: null, logPath: null, inputs: [],
          error: `The reading version could not be made: ${error instanceof Error ? error.message : String(error)}. No TeX was written; the stage body is unchanged.` });
        status.status = "failed";
        status.updatedAt = this.now();
        await store.writeJson(pdfStatusPath(stageId), status).catch(() => undefined);
      }
      throw error;
    }
    const status = this.interruptPending(previous ?? { schemaVersion: 1, stageId, status: "pending", current: null, attempts: [], updatedAt: this.now() });
    const attempt: PdfAttempt = {
      attemptId, number: status.attempts.length + 1, reason: job.reason, status: "pending", renderer: READING_VERSION_RENDERER, startedAt: this.now(), completedAt: null,
      texPath: `${folder}/reading.tex`, pdfPath: null, logPath: null, error: null,
      inputs: [{ path: delivery.bodyPath, bytes: body.length, sha256: sha256Bytes(body) },
        ...(issues && delivery.issuesAndRevisions.path ? [{ path: delivery.issuesAndRevisions.path, bytes: issues.length, sha256: sha256Bytes(issues) }] : [])],
    };
    status.attempts.push(attempt);
    status.status = "pending";
    status.updatedAt = this.now();
    this.ownAttempts.add(attemptId);
    await store.writeJson(pdfStatusPath(stageId), status);
    let tex: string;
    try {
      tex = readingVersionTex({ stageId, delivery, body: body.toString("utf8"), issues: issues ? issues.toString("utf8") : null });
      await store.writeText(attempt.texPath!, tex);
    } catch (error) { await this.failAttempt(store, job, status, attempt, error); throw error; }
    return { status, attempt, input: { tex }, identity: PdfQueue.deliveryIdentity(delivery), logHeader: "" };
  }

  /**
   * M13a B3: the start of a manuscript job (on the edit queue). What the attempt compiles is read now (prepare.ts): nothing is written
   * when the stage no longer has its delivery or the delivery registered no manuscript (end none); a main file that cannot be told, a
   * refused path, a file or author snapshot that cannot be read records a failed attempt with the reason and compiles nothing (no figure
   * embedded, no input placed); otherwise
   * the pending attempt, then its source/ (every byte compiled), author-snapshot.json and figures.json.
   */
  private async startManuscriptAttempt(store: FileRunStore, job: Job): Promise<StartedAttempt | { end: PdfAttemptEnd }> {
    const { stageId } = job;
    if (!await this.hasDelivery(store, stageId)) return { end: "none" };
    const attemptId = `attempt-${randomUUID()}`;
    const folder = `${manuscriptPdfDirectory(stageId)}/${attemptId}`;
    const statusPath = manuscriptPdfStatusPath(stageId);
    const previous = await readManuscriptPdfStatus(store, stageId);
    const latest = previous?.attempts.at(-1);
    // An automatic restart may resume ordinary pending work, but it may not repeat an already started rescue.
    if (job.reason === "resume" && previous && latest?.status === "pending" && latest.technicalRescue?.kind === "amsmath-split-placement") {
      latest.status = "interrupted";
      latest.completedAt = this.now();
      latest.error = "The process stopped before the technical rescue finished. The original failed compile is preserved.";
      previous.status = "failed";
      previous.updatedAt = this.now();
      await store.writeJson(statusPath, previous);
      return { end: "failed" };
    }
    let delivery: DeliveryRecord;
    let prepared: Awaited<ReturnType<typeof prepareManuscript>>;
    try {
      delivery = await store.readJson<DeliveryRecord>(`${stageDirectory(stageId)}/delivery.json`);
      prepared = await prepareManuscript(store, stageId, delivery);
    } catch (error) {
      if (!await this.hasDelivery(store, stageId)) return { end: "none" };
      if (!this.disposed) {
        const status = this.interruptPending(previous ?? { schemaVersion: 1, stageId, status: "pending", current: null, attempts: [], updatedAt: this.now() });
        status.attempts.push({ attemptId, number: status.attempts.length + 1, reason: job.reason, status: "failed", renderer: MANUSCRIPT_RENDERER,
          startedAt: this.now(), completedAt: this.now(), texPath: null, pdfPath: null, logPath: null, inputs: [], format: "none", mainFile: null, sourceDirectory: null,
          authorSnapshot: null, figures: [],
          error: `The manuscript PDF could not be made: ${error instanceof Error ? error.message : String(error)}. Nothing was compiled; the delivery and its files are unchanged.` });
        status.status = "failed";
        status.updatedAt = this.now();
        await store.writeJson(statusPath, status).catch(() => undefined);
      }
      throw error;
    }
    if (!prepared) return { end: "none" };
    const status = this.interruptPending(previous ?? { schemaVersion: 1, stageId, status: "pending", current: null, attempts: [], updatedAt: this.now() });
    const { compile } = prepared;
    const attempt: PdfAttempt = {
      attemptId, number: status.attempts.length + 1, reason: job.reason, status: "pending", renderer: MANUSCRIPT_RENDERER, startedAt: this.now(), completedAt: null,
      texPath: compile ? `${folder}/source/${compile.main}` : null, pdfPath: null, logPath: null, error: null, inputs: prepared.inputs,
      ...(prepared.warnings.length ? { warnings: [...prepared.warnings] } : {}),
      format: prepared.format, mainFile: prepared.mainFile, sourceDirectory: compile ? `${folder}/source` : null,
      authorSnapshot: prepared.authorSnapshot ? { path: prepared.authorSnapshot.path, version: prepared.authorSnapshot.version, sha256: prepared.authorSnapshot.sha256 } : null,
      figures: prepared.figures, manuscriptFiles: prepared.manuscriptFiles, ...(compile ? { bibtex: compile.bibtex } : {}),
    };
    status.attempts.push(attempt);
    status.updatedAt = this.now();
    if (!compile) {
      // Nothing to compile (decisions D11, D17; a file or author snapshot that cannot be read or typeset): a failed attempt with the
      // reason, written once; its figures are not embedded and its inputs not placed (prepare.ts nothingCompiled; part B review fix).
      attempt.status = "failed";
      attempt.completedAt = this.now();
      attempt.error = prepared.error;
      status.status = "failed";
      await store.writeJson(statusPath, status);
      return { end: "failed" };
    }
    status.status = "pending";
    this.ownAttempts.add(attemptId);
    await store.writeJson(statusPath, status);
    const started: StartedAttempt = { status, attempt, input: { tex: compile.tex, main: compile.main, files: compile.files, bibtex: compile.bibtex },
      identity: PdfQueue.deliveryIdentity(delivery), logHeader: `${prepared.layout.join("\n")}\n`,
      authorSnapshotBytes: prepared.authorSnapshot?.bytes, preparationWarnings: prepared.warnings };
    await this.writeManuscriptSources(store, job, started);
    return started;
  }

  private async writeManuscriptSources(store: FileRunStore, job: Job, started: StartedAttempt): Promise<void> {
    const { status, attempt, input, authorSnapshotBytes } = started;
    const folder = `${manuscriptPdfDirectory(job.stageId)}/${attempt.attemptId}`;
    try {
      if (input.tex) await store.writeText(attempt.texPath!, input.tex);
      for (const file of input.files ?? []) await store.writeText(`${folder}/source/${file.path}`, file.bytes);
      if (authorSnapshotBytes) await store.writeText(`${folder}/author-snapshot.json`, authorSnapshotBytes);
      await store.writeJson(`${folder}/figures.json`, { schemaVersion: 1, figures: attempt.figures });
    } catch (error) { await this.failAttempt(store, job, status, attempt, error); throw error; }
  }

  /** The compile (off the edit queue; the queue's one compile at a time). A compiler that throws is a failed compile. */
  private async compile(input: StartedAttempt["input"], kind: PdfKind): Promise<CompileResult> {
    const controller = new AbortController();
    this.current = controller;
    try {
      const timeoutMs = kind === "reading" ? this.options.timeoutMs ?? PDF_COMPILE_TIMEOUT_MS : this.options.manuscriptTimeoutMs ?? MANUSCRIPT_COMPILE_TIMEOUT_MS;
      return await (this.options.compiler ?? compileWithXelatex)({ ...input, signal: controller.signal, timeoutMs });
    } catch (error) {
      return { pdf: null, log: "", timedOut: false, aborted: controller.signal.aborted, failure: `The compile could not run: ${error instanceof Error ? error.message : String(error)}` };
    } finally { this.current = null; }
  }

  /** The end of a job (on the edit queue): the log, the PDF and the status, when the stage still has the delivery compiled. */
  private async finishAttempt(store: FileRunStore, job: Job, started: StartedAttempt, outcome: CompileResult): Promise<PdfAttemptEnd> {
    const { stageId } = job;
    const { status, attempt } = started;
    if (!await this.sameDelivery(store, stageId, started.identity)) {
      // Redone meanwhile: its reading version (this pending attempt with it) is in history/, or moves there when the
      // pending redo completes; a rollback brings it back pending, and the delivery scan resumes it (no longer this
      // process's own). A delivery made since gets its own compile.
      this.ownAttempts.delete(attempt.attemptId);
      if (!this.disposed && await this.hasDelivery(store, stageId)) this.again.set(this.key(job), { taskRoot: job.taskRoot, stageId, reason: "delivery", kind: job.kind });
      return "none";
    }
    const folder = `${pdfDirectoryOf(stageId, job.kind)}/${attempt.attemptId}`;
    try {
      attempt.logPath = `${folder}/compile.log`;
      await store.writeText(attempt.logPath, started.logHeader + (outcome.log || "(no compiler output)\n"));
      if (outcome.pdf) {
        attempt.pdfPath = `${folder}/${job.kind === "reading" ? "reading" : "manuscript"}.pdf`;
        await store.writeText(attempt.pdfPath, outcome.pdf);
        attempt.status = "available";
        // XeLaTeX drops a character no font has a glyph for and still succeeds: the attempt records which (M9 F1).
        const missing = missingCharactersOf(outcome.log);
        if (missing.length) attempt.missingCharacters = missing;
        status.current = { attemptId: attempt.attemptId, pdfPath: attempt.pdfPath };
      } else {
        attempt.status = "failed";
        attempt.error = `${outcome.failure ?? "No PDF was produced."} ${job.kind === "reading" ? `The stage body and ${attempt.texPath}` : `The manuscript files and ${attempt.sourceDirectory}`} are kept; see ${attempt.logPath}.`;
      }
      if (outcome.warnings?.length) attempt.warnings = [...attempt.warnings ?? [], ...outcome.warnings];
      attempt.completedAt = this.now();
      status.status = attempt.status;
      status.updatedAt = this.now();
      await store.writeJson(pdfStatusPathOf(stageId, job.kind), status);
      return attempt.status;
    } catch (error) { await this.failAttempt(store, job, status, attempt, error); throw error; }
  }
}

/** A job's attempt as its start left it: recorded pending, its TeX written. */
interface StartedAttempt {
  status: PdfStageStatus; attempt: PdfAttempt;
  /** What the compiler is given (with the signal and the time limit of the kind). */
  input: Omit<CompileInput, "signal" | "timeoutMs">;
  identity: string;
  /** The lines the compile log starts with (a manuscript's layout); "" for a reading version. */
  logHeader: string;
  /** The exact attempt snapshot is reused if a local recovery compile is needed. */
  authorSnapshotBytes?: Buffer;
  preparationWarnings?: string[];
}


/**
 * One PDF of a task as pdfInventory reads it: a stage's reading version, or a manuscript stage's manuscript PDF; inherited: a stage a
 * linked run inherited (its status as the origin left it, under inherited/; paths as recorded there). status null: no status recorded
 * yet (pending; for a manuscript PDF, its delivery registered a manuscript). unreadable: why the status could not be read.
 */
export interface PdfInventoryEntry {
  stageId: StageId; kind: PdfKind; inherited: boolean; statusPath: string;
  status: PdfStatus | null; unreadable: string | null;
  current: { attemptId: string; pdfPath: string } | null;
  attempts: number;
  latest: PdfAttempt | null;
}

/**
 * M13a B3 (for part D's local conclusion): every PDF of the task, in stage order, reading version first: each inherited stage's that has a
 * status, each delivered stage's reading version, and the manuscript PDF of each manuscript stage that has a manuscript status or whose
 * delivery registered a manuscript. Pure read; run/state.json that cannot be read is thrown.
 */
export async function pdfInventory(store: FileRunStore): Promise<PdfInventoryEntry[]> {
  const state = await store.readState();
  const entries: PdfInventoryEntry[] = [];
  const add = async (stageId: StageId, kind: PdfKind, inherited: boolean, statusPath: string, registered: boolean) => {
    let status: PdfStageStatus | null = null;
    let unreadable: string | null = null;
    try { status = await store.readOptionalJson<PdfStageStatus>(statusPath); } catch (error) { unreadable = error instanceof Error ? error.message : String(error); }
    if (!status && !unreadable && !registered) return;
    entries.push({ stageId, kind, inherited, statusPath, status: status?.status ?? null, unreadable, current: status?.current ?? null, attempts: status?.attempts.length ?? 0,
      latest: status?.attempts.at(-1) ?? null });
  };
  for (const stageId of state.position.inherited ?? []) {
    await add(stageId, "reading", true, `${inheritedPresentationDirectory(stageId)}/status.json`, false);
    if (isManuscriptStage(stageId)) await add(stageId, "manuscript", true, `${inheritedPresentationDirectory(stageId)}/manuscript/status.json`, false);
  }
  for (const stageId of state.position.delivered) {
    await add(stageId, "reading", false, pdfStatusPath(stageId), true);
    if (!isManuscriptStage(stageId)) continue;
    const delivery = await store.readOptionalJson<DeliveryRecord>(`${stageDirectory(stageId)}/delivery.json`).catch(() => null);
    const registered = delivery ? registeredManuscript({ stageId, body: delivery.bodyPath, manuscriptFiles: Array.isArray(delivery.manuscriptFiles) ? delivery.manuscriptFiles : [] }) !== null : false;
    await add(stageId, "manuscript", false, manuscriptPdfStatusPath(stageId), registered);
  }
  return entries;
}
