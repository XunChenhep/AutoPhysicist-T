// The local part of the Final Report (implementation plan M13a item 4; charter 2 item 1, 4, 8, 8.1, 10.1, 12; design Part D, R14-R17,
// R19; decisions D17, D22-D26): after the Final Report is delivered the application writes final/local-conclusion-<n>.md, marked as
// generated locally, from this task's own records and without any model: whether the flow completed, the technical pauses, the
// incomplete deliveries and the truncation the application can see, the files not delivered or not available (the PDFs among them, and
// that the scan of author-written TeX is not a security boundary, decision D17), the models and review modes actually used, and a list,
// by registration time only, of what was registered after the last delivered review stage;
// then appendices with audit details, a file index and a pre-submission checklist. It judges no scientific content, and it never
// changes the Final Report the model wrote: it is a file of its own (decision D23), and this module writes nothing outside final/ (its
// writer refuses any other path) except one best-effort activity entry.
//
// Versions (decision D25): the facts are collected, and the sha256 of their canonical JSON is their fingerprint; it holds no wall-clock
// time, nothing under final/ and no text of the revision record or of an issues file. When the last line of final/local-conclusions.jsonl
// has the same fingerprint and the same Final Report delivery, nothing is written. Otherwise the Markdown, made from the facts alone (it says
// "records as of" the latest time in them, never the wall clock), is written atomically as the next free version file (a file that already
// holds the same bytes is used: a crash between the file and its line is completed with the same number; one holding other bytes is never
// overwritten), then its line is appended (when that append fails, the file, never indexed, is removed best effort, so that the next
// version takes its number), then an activity entry is written best effort. Everything runs on the task's edit queue, so a
// sync, a user edit, a redo and the PDF queue's writes never interleave. The service calls syncLocalConclusion after an operation (once the
// PDFs of new deliveries are queued), at the startup scan, after a user edit and when a PDF job ends (render/queue.ts onAttemptEnd); while
// its PDF queue holds a job of the task nothing is written (the static rule: the last job's end writes it, so a version never says a PDF
// is pending only to be followed by another). Without a queue (the engine layer) it is written at once.
//
// The list of section 6 (decision D24) is mechanical: the cutoff is the latest delivery time of a delivered (or inherited) review stage
// (reviewer.ts REVIEW_STAGES); every delivery from it on (the last review stage's own delivery included and marked), every change of an
// authoritative file after it (run/edits.jsonl: edit, external_edit, redo_restore) and every task file registered after it (run/files.jsonl;
// marks of no longer used apart). Derived files (PDF, TeX, exports) and local records (events, activity, the revision record) are not
// listed; no file is hashed again and no body, issues file or revision record is read for it.
//
// Not a check (check-registry.md "复核后仍不登记的本地机制"): nothing here rejects, pauses, rewrites or decides where the run goes, and the
// advance and branch modules never reach this module (importRules.test.ts; only service/service.ts imports it).
import { createHash } from "node:crypto";
import { readUsage } from "./budget.js";
import { callPaths, type InputInventory } from "./calls.js";
import { deliveryFiles, type DeliveryRecord } from "./commit.js";
import { readControl } from "./control.js";
import { onEditQueue, readEdits, readFailureText } from "./edits.js";
import { EVENTS_PATH, readRunRecords, RunLog } from "./events.js";
import { EXECUTIONS_DIRECTORY, withoutAbsolutePaths } from "./executionRecords.js";
import { checkTaskIdentity, currentBuildIdentity, LIGHTWEIGHT_FLOW_ID } from "./identity.js";
import type { LineageRecord } from "./linkedRun.js";
import { INHERITANCE_RECORD_PATH, INHERITED_DIRECTORY, inheritedDeliveryPath, inheritedPath, LINEAGE_PATH, readLinkedRun, validatedStoredOrigin, type InheritanceRecord } from "./linkedRunRecords.js";
import {
  FINAL_DIRECTORY, FINAL_REPORT_STAGE, finalReportDeliveryOf, LOCAL_CONCLUSION_RENDERER, LOCAL_CONCLUSIONS_INDEX, localConclusionPath, readLocalConclusionIndex,
  sameFinalReportDelivery, type FinalReportDelivery, type LocalConclusionLine, type LocalConclusionTrigger,
} from "./localConclusionIndex.js";
import { authorText, stageName } from "./recordsSummary.js";
import { pendingRedo, readRedoHistory, REDO_INTENT_PATH, supersededCalls } from "./redoHistory.js";
import { matchManuscriptReferences, referenceAccessMarkdown, type AccessLevel } from "./referenceMatch.js";
import { pdfInventory } from "./render/queue.js";
import { currentManuscriptLabel } from "./request.js";
import { currentManuscriptOf, isManuscriptStage, registeredManuscript } from "./researchRecords.js";
import { readReviewerModel, REVIEW_STAGES } from "./reviewer.js";
import type { ReviewMode } from "./reviewMode.js";
import { CALL_ID_PATTERN } from "./state.js";
import { LIGHTWEIGHT_STAGES, stageDirectory, stageIndex, type StageId } from "./stages.js";
import { FileRunStore, normalizeTaskPath, StorageIoError, type StoreOptions } from "./store.js";
import type { BuildStamp, CallMeta, RunState } from "./types.js";
import { readFileRegistry, type FileOrigin } from "./userFiles.js";

export { LOCAL_CONCLUSION_RENDERER, LOCAL_CONCLUSIONS_INDEX, localConclusionPath };

// ---------------------------------------------------------------- fixed texts (D22: the plan's Chinese labels verbatim, then English)

export const LOCAL_CONCLUSION_TITLE = "# Final Report — local part (本地生成 / generated locally)";
/** The sentence below the title: no model, no judgement of content, and the flow's completion is not a statement about submission. */
export const LOCAL_CONCLUSION_PREAMBLE = "Generated locally by the application from this task's records, without any model. It states what the records show and judges no "
  + "scientific content. That the flow completed does not show that the work can be submitted.";
/** The section headings (design Part D; the stage text of the Final Report names them, part F). */
export const LOCAL_CONCLUSION_SECTIONS = {
  flow: "## 1 Flow",
  pauses: "## 2 Technical pauses",
  incomplete: "## 3 Incomplete deliveries and truncation visible to the application",
  files: "## 4 Files not delivered or not available",
  models: "## 5 Models used and review mode",
  afterReview: "## 6 Registered after the last review",
  audit: "## Appendix A Audit details",
  index: "## Appendix B File index",
  checklist: "## Appendix C Pre-submission checklist (manual)",
} as const;
/** Decision D24 and the plan's wording, verbatim, before the list of section 6. */
export const AFTER_REVIEW_NOTE = "按登记时间机械列出，不代表内容判断 (listed mechanically by registration time; not a judgement of content).";
/** The sentence of review-criteria.md, as charter 8.1 has it. */
export const NOT_PEER_REVIEW = "An automated review is not external or independent peer review.";
/** Truncation the application cannot see (design R14). */
export const OUTSIDE_TRUNCATION = "A truncation recorded only outside the application (for example by a channel that hands answers back by hand and keeps its own "
  + "record of what it handed back) is not visible to the application and is not listed here.";
export const NOT_LISTED_AFTER_REVIEW = "Not listed: derived files (PDFs, TeX, exports) and local records (events, activity, the revision record). No file was hashed "
  + "again for this list, and no text of a body, an issues file or the revision record was read for it.";
/**
 * Decision D17 as the coordinator ruled it (runtime-defaults.md, the source bundle's README and this local part say it): the scan of
 * author-written TeX (render/manuscript/revtexSource.ts) is not a security boundary. Section 4 (c), in every version: it says how the
 * application treats any REVTeX manuscript, and a condition on this task's records (a format read from an attempt) would miss one whose
 * status cannot be read. The last sentences are what the application and the tools do (the coordinator's ruling on N21): the requests
 * the application makes never carry the attempt's PDF or compile log, and the file tools neither list nor open a manuscript PDF attempt
 * (toolRequests.ts isLocalOnlyPath, as service/); a program the python tool runs is not sandboxed (tools/python.ts, charter 9.3), so the
 * sentence says that it can read them, and does not say that nothing TeX reads can ever reach a model.
 */
export const AUTHOR_TEX_NOT_A_BOUNDARY = "A REVTeX manuscript is compiled as its author wrote it. Before a compile the application scans the manuscript "
  + "files, and the files they `\\input` or `\\include`, for the file names given to `\\input`, `\\include`, `\\includegraphics` and `\\bibliography`; "
  + "a name written as an absolute path, beginning with `~`, holding a `$` or with a `..` part fails the attempt, and nothing is compiled. This "
  + "mechanical scan is not a security boundary: TeX written by an author can read other files of this computer (a name built by a macro, for "
  + "example, is not seen by the scan). What TeX reads goes into the local PDF and its compile log in this task. The application puts neither "
  + "into a model's request, and the file tools a model is offered (list_files, read_file, extract_source) neither list nor open them; a program "
  + "run with the python tool, though, is not sandboxed and can read any file the application can, these among them.";
/**
 * Appendix C: fixed, neutral items (they carry the renderer's version; the neutral scan covers this source). {notMatched}, {rows},
 * {afterReview}, {unavailable} and {authors} are the mechanical counts.
 */
export const PRE_SUBMISSION_CHECKLIST = [
  "Read the manuscript and the Final Report yourself, in full; this local part does not say whether anything in them is correct.",
  "Check each reference against the work it cites (appendix A.8: {notMatched} of {rows} rows not matched to this task's records).",
  "Look at what section 6 lists as registered after the last review ({afterReview} in all); no later review stage reviewed it.",
  "Open each PDF you will use and look at every page (section 4: {unavailable} of the task's PDFs not available now).",
  "Check the authors, affiliations, funding and acknowledgements (the task's author snapshot: version {authors}).",
  "Check the target journal's own requirements (format, length, statements on data and code) yourself.",
  "Decide yourself whether and where to send the work; neither the flow nor this local part decides it.",
] as const;
/** Rows shown per table; the others are counted and pointed to. */
export const LOCAL_CONCLUSION_ROWS = 200;
/** Files listed per origin class in the file index (the most recent registrations). */
const FILES_PER_CLASS = 60;
/** Files listed per stage in the file index. */
const FILES_PER_STAGE = 12;
const CELL = 180;
const BUSY = "a PDF of this task is queued or compiling in this process; the local part is written when the last of its jobs has ended";
const NOT_DELIVERED = "the Final Report is not delivered";

/**
 * The finish reasons the engine judges (engine.ts COMPLETE_FINISH_REASONS and TRUNCATED_FINISH_REASONS; not exported there, and engine.ts
 * is an advance module this part does not change): the same two sets, compared with engine.ts's source by localConclusion.test.ts.
 */
export const COMPLETE_FINISH_REASONS: readonly string[] = ["stop", "manual", "end_turn", "stop_sequence", "eos", "complete", "completed"];
export const TRUNCATED_FINISH_REASONS: readonly string[] = ["length", "max_tokens", "max_output_tokens", "max_completion_tokens", "model_length", "truncated", "incomplete"];

// ---------------------------------------------------------------- the writer (design R19)

/**
 * The only way this module writes (or removes) a task file: a path that is not inside final/ is refused before anything is written (the
 * Final Report the model wrote, its delivery record and its reading version are never touched). The activity entry goes through RunLog, apart.
 */
export class FinalDirectoryWriter {
  constructor(private readonly store: FileRunStore) {}
  private checked(relative: string): string {
    const normalized = relative.replaceAll("\\", "/");
    const parts = normalized.split("/");
    if (parts[0] !== FINAL_DIRECTORY || parts.length < 2 || parts.some(part => !part || part === "." || part === ".."))
      throw new Error(`The local part of the Final Report writes only inside ${FINAL_DIRECTORY}/; ${JSON.stringify(relative)} was refused and nothing was written.`);
    return normalized;
  }
  async writeText(relative: string, content: string): Promise<void> { await this.store.writeText(this.checked(relative), content); }
  /** Durable: forced to disk before the activity entry, as every line later steps rely on (store.ts appendLine). */
  async appendLine(relative: string, line: string): Promise<void> { await this.store.appendLine(this.checked(relative), line, { durable: true }); }
  /** Only a version file whose line did not get in (syncLocalConclusion); an indexed version is never removed. */
  async remove(relative: string): Promise<boolean> { return this.store.removeFile(this.checked(relative)); }
}

// ---------------------------------------------------------------- facts

/** A delivered stage (this run's, or one a linked run inherited) as the local part reads it. */
interface StageFacts {
  stageId: StageId;
  inherited: boolean;
  /** Explicit storage-only source; no lightweight delivery or execution record was exported. */
  storageOnlyLegacy?: true;
  /** The task that delivered an inherited stage (the inheritance list); null for this run's own. */
  deliveredInTask: string | null;
  /** Why its delivery record could not be read (then the other fields are what the inheritance list says, or empty). */
  unreadable: string | null;
  deliveredAt: string | null;
  definitionVersion: string | null;
  incomplete: boolean;
  segments: string[];
  stageCalls: string[];
  /** null when a storage-only history did not export lightweight tool-round records. */
  toolRounds: number | null;
  spliced: string | null;
  localNotes: { kind: string; count: number }[];
  bodyPath: string | null;
  issuesPath: string | null;
  /** The body and the files, with the sha256 its delivery recorded (version 1) and, for a file block, its block. */
  files: { path: string; sha256: string | null; block: { givenName: string; manuscript: boolean; terminated: boolean } | null }[];
  /** The manuscript files its record lists (delivery.json manuscriptFiles). */
  manuscriptFiles: string[];
  /** Files actually listed by the record that are not on disk now, including original storage-only history paths. */
  missing: string[];
  /** The model and author the record names (inherited stages; this run's are read from the calls). */
  model: string | null;
  author: string | null;
  /** A review stage: the review mode's text as recorded, why it is unavailable, or null (none recorded). */
  reviewMode: string | null;
}

interface CallFacts {
  callId: string; stageId: string; preparedAt: string; status: string; model: string; role: string; channel: string; author: string;
  finishReason: string | null; providerFinishReason: string | null; purpose: string; wrapUp: string | null; notSent: boolean;
  /** The redo that replaced the pass this call belongs to (run/redo-history.jsonl), or null. */
  supersededBy: string | null;
  /** The request's materials (inputs.json) when not all were given in full; null when all were, or the inventory is absent. */
  materials: { shape: string; partial: number; pathOnlyLevelTwo: number; pathOnlyOther: number; missing: number; limitWalk: { declared: number; estimated: number; steps: number; stillOver: boolean } | null } | null;
  inventoryUnreadable: boolean;
}

interface PdfFacts {
  stageId: StageId; kind: "reading" | "manuscript"; inherited: boolean; statusPath: string; status: string | null; unreadable: string | null;
  current: string | null; attempts: number;
  latest: { attemptId: string; number: number; reason: string; status: string; error: string | null; logPath: string | null; pdfPath: string | null; sourceDirectory: string | null;
    format: string | null; mainFile: string | null; authorSnapshot: number | null; missingCharacters: string[]; warnings: string[]; completedAt: string | null } | null;
}

type ManuscriptFacts =
  | { kind: "none"; inheritedStage: StageId | null }
  | { kind: "undetermined"; stageId: StageId; path: string; reason: string }
  | { kind: "determined"; stageId: StageId; deliveredAt: string; files: { path: string; label: string }[] }
  | { kind: "unreadable"; reason: string };

/** Everything the Markdown is made from (decision D25: its canonical JSON's sha256 is the fingerprint). */
export interface LocalFacts {
  renderer: string;
  taskId: string;
  machine: string;
  delivered: StageId[];
  inherited: StageId[];
  finalReport: FinalReportDelivery;
  linkedRun: { origin: string; boundary: StageId; createdAt: string; lineage: string[] } | null;
  stages: StageFacts[];
  calls: CallFacts[];
  pauses: { at: string; event: string; stageId: string | null; what: string; detail: string }[];
  /** Events by class (charter 12), up to the Final Report's delivery. */
  eventsByClass: Record<string, number>;
  edits: { kind: string; path: string; scope: string; stageId: string | null; version: number | null; editor: string | null; at: string; versionPath: string | null; sha256: string | null }[];
  files: { path: string; origin: FileOrigin; requestedBy: string; bytes: number; sha256: string; addedAt: string; status: string; unusedAt: string | null; how: string }[];
  redos: { stageId: string; completedAt: string; historyDirectory: string; deliveredAt: string | null; superseded: number }[];
  pdfs: PdfFacts[];
  manuscript: ManuscriptFacts;
  /** Files of a manuscript a later delivery replaced, changed after it was replaced (decision D2: not the current manuscript). */
  replacedEdits: { path: string; version: number | null; at: string; replacedBy: StageId; replacedAt: string }[];
  references: { markdown: string; rows: number; notMatched: number } | { none: string };
  usage: { sent: number; notSent: number; unreadableCalls: number; api: number; manual: number; tokensIn: number; tokensOut: number; withUsage: number; withoutUsage: number;
    activeMs: number | null; timeReasons: string[]; manualWaitMs: number } | { unreadable: string };
  models: { selected: string | null; reviewer: string | null; unreadable: string[] };
  authors: number[];
  executions: number | null;
  unreadable: string[];
}

const sha256 = (text: string | Uint8Array) => createHash("sha256").update(text).digest("hex");
const short = (sha: string | null | undefined) => (sha ? sha.slice(0, 16) : "(none recorded)");
const plural = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;
const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);

/** JSON with every object's keys sorted: the facts' fingerprint does not depend on the order they were collected in. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(item => canonicalJson(item === undefined ? null : item)).join(",")}]`;
  if (isRecord(value)) return `{${Object.keys(value).filter(key => value[key] !== undefined).sort().map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
  return JSON.stringify(value) ?? "null";
}

/** The facts' fingerprint (decision D25). */
export const factsSha256 = (facts: LocalFacts) => sha256(canonicalJson(facts));

/** Why a record could not be read, without the absolute paths of this machine. */
function failureText(error: unknown, root: string): string {
  if (error instanceof StorageIoError) return `${error.relativePath}: ${readFailureText(error, root)}`;
  return withoutAbsolutePaths(error instanceof Error ? error.message : String(error), [root], null).replace(/\.+$/, "");
}

/** The Final Report delivery the local part follows, once it may be written; otherwise why not. Read on the edit queue. */
async function gateOf(store: FileRunStore): Promise<{ state: RunState; frDelivery: FinalReportDelivery } | { reason: string }> {
  const state = await store.readState();
  const own = state.position.delivered.includes(FINAL_REPORT_STAGE);
  if (!own && !(state.position.inherited ?? []).includes(FINAL_REPORT_STAGE)) return { reason: NOT_DELIVERED };
  const redo = await pendingRedo(store);
  if (redo) return { reason: `the redo of ${stageName(redo.stageId)} is pending (${REDO_INTENT_PATH}); the local part is written once it is completed or rolled back` };
  const recordPath = own ? `${stageDirectory(FINAL_REPORT_STAGE)}/delivery.json` : inheritedDeliveryPath(FINAL_REPORT_STAGE);
  const frDelivery = finalReportDeliveryOf(await store.readJson<unknown>(recordPath), !own);
  if (!frDelivery) throw new StorageIoError("read", recordPath, new Error("it is not a delivery record (no deliveredAt or bodyPath)"));
  return { state, frDelivery };
}

/** The finish reason of a call as the engine judges it (trimmed, lower case). */
const finishKind = (reason: string) => {
  const value = reason.trim().toLowerCase();
  return TRUNCATED_FINISH_REASONS.includes(value) ? "truncated" : COMPLETE_FINISH_REASONS.includes(value) ? "complete" : "not recognized";
};

/** How a registered file came to be (as the records summary says it). */
function howRegistered(file: { execution?: { recordPath: string }; retrieval?: { mode: string; url: string }; extraction?: { representation: string; from: string }; operation?: { tool: string; opId: string }; addedAt: string }): string {
  if (file.execution) return `run ${file.execution.recordPath}`;
  if (file.retrieval) return `${file.retrieval.mode} ${file.retrieval.url}`;
  if (file.extraction) return `${file.extraction.representation} of ${file.extraction.from}`;
  if (file.operation) return `${file.operation.tool} ${file.operation.opId}`;
  return `added ${file.addedAt}`;
}

/**
 * A delivery record's facts: this run's stage, or (inherited) one a linked run inherited, its record under inherited/ and its paths mapped
 * there; entry: its line of the inheritance list (null for this run's stages, or when the list could not be read).
 */
async function stageFacts(store: FileRunStore, stageId: StageId, inheritedStage: boolean, entry: InheritanceRecord["inheritedStages"][number] | null,
  unreadable: string[], linked: InheritanceRecord | null = null): Promise<StageFacts> {
  const inherited = inheritedStage ? entry : null;
  const recordPath = inheritedStage ? inheritedDeliveryPath(stageId) : `${stageDirectory(stageId)}/delivery.json`;
  const map = (relative: string) => (inheritedStage ? inheritedPath(relative) : relative);
  const facts: StageFacts = { stageId, inherited: inheritedStage, deliveredInTask: inherited?.deliveredInTask ?? null, unreadable: null,
    deliveredAt: inherited?.deliveredAt ?? null, definitionVersion: inherited?.definitionVersion ?? null, incomplete: inherited?.incomplete ?? false, segments: [], stageCalls: [],
    toolRounds: 0, spliced: null, localNotes: [], bodyPath: inherited?.paths?.body ?? null, issuesPath: inherited?.paths?.issuesAndRevisions ?? null, files: [], manuscriptFiles: [], missing: [],
    model: inherited?.model ?? null, author: inherited?.author ?? null, reviewMode: null };
  let storageOnlyLegacy: boolean;
  try { storageOnlyLegacy = Boolean(linked && inherited && validatedStoredOrigin(linked, inherited)); }
  catch (error) { facts.toolRounds = null; facts.unreadable = failureText(error, store.root); unreadable.push(facts.unreadable); return facts; }
  if (storageOnlyLegacy && inherited && inherited.paths?.delivery === null) {
    // These are original storage facts, not a lightweight delivery or execution record. The
    // absence of a record that was never exported is not an I/O failure or a scientific verdict.
    facts.storageOnlyLegacy = true;
    facts.toolRounds = null;
    try {
      if (!Array.isArray(inherited.paths.files) || !inherited.paths.files.every(relative => typeof relative === "string")
        || !(inherited.paths.body === null || typeof inherited.paths.body === "string")
        || !(inherited.paths.presentation === null || typeof inherited.paths.presentation === "string"))
        throw new Error("Historical material paths are not a usable stored record.");
      const paths = [...new Set([inherited.paths.body, ...inherited.paths.files, inherited.paths.presentation].filter((relative): relative is string => relative !== null))];
      if (!paths.every(relative => relative.startsWith(`${INHERITED_DIRECTORY}/`))) throw new Error("Historical material paths are not recorded inside inherited/.");
      for (const relative of paths) normalizeTaskPath(relative);
      facts.files = paths.map(path => ({ path, sha256: null, block: null }));
      const notes = new Map<string, number>();
      for (const note of inherited.localNotes) notes.set(note.kind, (notes.get(note.kind) ?? 0) + 1);
      facts.localNotes = [...notes].map(([kind, count]) => ({ kind, count }));
      for (const relative of paths) {
        try { await store.fileSize(relative); }
        catch (error) {
          if (error instanceof StorageIoError && error.code === "ENOENT") facts.missing.push(relative);
          else { const detail = failureText(error, store.root); unreadable.push(detail); facts.unreadable ??= detail; }
        }
      }
    } catch (error) {
      facts.unreadable = failureText(new StorageIoError("read", INHERITANCE_RECORD_PATH, error), store.root);
      unreadable.push(facts.unreadable);
    }
    return facts;
  }
  let record: DeliveryRecord;
  try {
    record = await store.readJson<DeliveryRecord>(recordPath);
    if (!isRecord(record) || typeof record.bodyPath !== "string" || typeof record.deliveredAt !== "string") throw new Error("it is not a delivery record (no bodyPath or deliveredAt)");
  } catch (error) {
    facts.unreadable = failureText(error instanceof StorageIoError ? error : new StorageIoError("read", recordPath, error), store.root);
    unreadable.push(facts.unreadable);
    if (inherited) facts.files = [...inherited.paths.body ? [{ path: inherited.paths.body, sha256: null, block: null }] : [], ...inherited.paths.files.map(path => ({ path, sha256: null, block: null }))];
    return facts;
  }
  const notes = new Map<string, number>();
  for (const note of Array.isArray(record.localNotes) ? record.localNotes : []) notes.set(String(note?.kind ?? "note"), (notes.get(String(note?.kind ?? "note")) ?? 0) + 1);
  const blocks = Array.isArray(record.fileBlocks) ? record.fileBlocks : [];
  Object.assign(facts, {
    deliveredAt: record.deliveredAt, definitionVersion: typeof record.definitionVersion === "string" ? record.definitionVersion : facts.definitionVersion, incomplete: record.incomplete === true,
    segments: Array.isArray(record.callIds) ? [...record.callIds] : [], stageCalls: Array.isArray(record.stageCallIds) ? [...record.stageCallIds] : Array.isArray(record.callIds) ? [...record.callIds] : [],
    toolRounds: Array.isArray(record.toolRoundCallIds) ? record.toolRoundCallIds.length : 0, spliced: record.splicedAnswerPath ? map(record.splicedAnswerPath) : null,
    localNotes: [...notes].map(([kind, count]) => ({ kind, count })), bodyPath: map(record.bodyPath),
    issuesPath: record.issuesAndRevisions?.path ? map(record.issuesAndRevisions.path) : null,
    files: [record.bodyPath, ...(Array.isArray(record.files) ? record.files : [])].map(path => {
      const block = blocks.find(item => item?.path === path);
      return { path: map(path), sha256: record.fileSha256?.[path] ?? null, block: block ? { givenName: block.givenName, manuscript: block.manuscript === true, terminated: block.terminated !== false } : null };
    }),
    manuscriptFiles: Array.isArray(record.manuscriptFiles) ? record.manuscriptFiles.filter((path): path is string => typeof path === "string").map(map) : [],
    model: inheritedStage ? facts.model ?? record.model?.id ?? null : record.model?.id ?? null, author: inheritedStage ? facts.author : null,
  });
  if (!inheritedStage) {
    try {
      const listed = deliveryFiles(record);
      const there = await store.statMany(listed);
      facts.missing = listed.filter(path => !there.get(path));
    } catch (error) { unreadable.push(`the files of ${recordPath} could not be looked up (${failureText(error, store.root)})`); }
  }
  if (REVIEW_STAGES.includes(stageId)) {
    const mode = record.reviewMode as ReviewMode | { unavailable: string } | undefined;
    facts.reviewMode = !mode ? null : "unavailable" in mode ? `unavailable: ${mode.unavailable}` : typeof mode.text === "string" ? mode.text : null;
  }
  return facts;
}

/** The calls of this task (calls/<callId>/meta.json and inputs.json), in the order they were prepared. */
async function callFacts(store: FileRunStore, unreadable: string[]): Promise<CallFacts[]> {
  const superseded = await supersededCalls(store).catch((error: unknown) => { unreadable.push(`run/redo-history.jsonl (${failureText(error, store.root)})`); return new Map<string, string>(); });
  let names: string[];
  try { names = (await store.list("calls")).filter(name => CALL_ID_PATTERN.test(name)); }
  catch (error) { unreadable.push(`calls/ (${failureText(error, store.root)})`); return []; }
  const rows: CallFacts[] = [];
  for (const callId of names) {
    let meta: CallMeta | null;
    try { meta = await store.readOptionalJson<CallMeta>(callPaths(callId).meta); }
    catch (error) { unreadable.push(failureText(error, store.root)); continue; }
    if (!isRecord(meta) || typeof meta.stageId !== "string" || !isRecord(meta.model)) { if (meta !== null) unreadable.push(`${callPaths(callId).meta}: not a call record`); continue; }
    let inventory: InputInventory | null = null;
    let inventoryUnreadable = false;
    try { inventory = await store.readOptionalJson<InputInventory>(callPaths(callId).inputs); }
    catch (error) { inventoryUnreadable = true; unreadable.push(failureText(error, store.root)); }
    const entries = Array.isArray(inventory?.entries) ? inventory!.entries : [];
    const counted = { partial: entries.filter(entry => entry?.delivery === "partial").length,
      pathOnlyLevelTwo: entries.filter(entry => entry?.delivery === "path_only" && entry.level === 2).length,
      pathOnlyOther: entries.filter(entry => entry?.delivery === "path_only" && entry.level !== 2).length,
      missing: entries.filter(entry => entry?.delivery === "missing").length };
    const walk = inventory?.limitWalk;
    const limitWalk = walk && (walk.steps?.length || walk.stillOver)
      ? { declared: Number(walk.declaredInputTokens), estimated: Number(walk.estimatedTokens), steps: Array.isArray(walk.steps) ? walk.steps.length : 0, stillOver: walk.stillOver === true } : null;
    const shape = String(inventory?.requestShape ?? meta.requestShape ?? "full");
    const materials = inventory && (counted.partial || counted.pathOnlyLevelTwo || counted.pathOnlyOther || counted.missing || limitWalk || shape !== "full") ? { shape, ...counted, limitWalk } : null;
    rows.push({ callId, stageId: meta.stageId, status: String(meta.status), model: String(meta.model.id), role: meta.modelRole ?? "author", channel: String(meta.channel),
      author: authorText(meta), finishReason: meta.receipt?.finishReason ?? null, providerFinishReason: meta.receipt?.providerFinishReason ?? null,
      purpose: meta.plan?.purpose ?? "stage", wrapUp: meta.wrapUp ?? null, notSent: meta.notSent === true, supersededBy: superseded.get(callId) ?? null, materials, inventoryUnreadable,
      preparedAt: String(meta.preparedAt ?? "") });
  }
  return rows.sort((a, b) => a.preparedAt.localeCompare(b.preparedAt) || a.callId.localeCompare(b.callId));
}

/**
 * Collects the facts (pure read; a record that cannot be read is named in them, never thrown, except the run state and the Final
 * Report's delivery record, which the gate read). options.matchReferences: tests replace the reference matching.
 */
export async function collectLocalFacts(store: FileRunStore, gate: { state: RunState; frDelivery: FinalReportDelivery },
  options: { now: string; matchReferences?: typeof matchManuscriptReferences }): Promise<LocalFacts> {
  const root = store.root;
  const unreadable: string[] = [];
  const failed = (what: string) => (error: unknown) => { unreadable.push(`${what} (${failureText(error, root)})`); return null; };
  const { state, frDelivery } = gate;
  const inheritedIds = state.position.inherited ?? [];
  const linked = inheritedIds.length ? await readLinkedRun(store).catch(failed("inherited/inheritance.json")) : null;
  const lineage = linked ? await store.readOptionalJson<LineageRecord>(LINEAGE_PATH).catch(failed(LINEAGE_PATH)) : null;

  const stages: StageFacts[] = [];
  // An inherited stage whose inheritance entry could not be read is still inherited: its record is under inherited/.
  for (const stageId of inheritedIds) stages.push(await stageFacts(store, stageId, true, linked?.inheritedStages.find(stage => stage.stageId === stageId) ?? null, unreadable, linked));
  for (const stageId of state.position.delivered) stages.push(await stageFacts(store, stageId, false, null, unreadable));

  const calls = await callFacts(store, unreadable);

  // Events: every technical pause and exit; the counts by class up to the Final Report's delivery (later rejections of a page's clicks
  // would otherwise make a new version each time).
  const events = (await readRunRecords<Record<string, unknown>>(store, EVENTS_PATH).catch(failed(EVENTS_PATH)))?.records ?? [];
  const pauses = events.filter(event => event?.kind === "technical_pause" || event?.kind === "exit").map(event => ({
    at: String(event.at ?? ""), event: String(event.kind), stageId: typeof event.stageId === "string" ? event.stageId : null,
    what: event.kind === "exit" ? `exit ${String(event.exitId)} (${String(event.cause)})` : String(event.cause),
    detail: withoutAbsolutePaths(String(event.detail ?? ""), [root], null) }));
  const eventsByClass: Record<string, number> = {};
  for (const event of events) if (isRecord(event) && typeof event.class === "string" && String(event.at ?? "") <= frDelivery.deliveredAt) eventsByClass[event.class] = (eventsByClass[event.class] ?? 0) + 1;

  const editRecords = await readEdits(store).catch(failed("run/edits.jsonl")) ?? [];
  const edits = editRecords.map(record => ({ kind: record.kind, path: record.path, scope: record.scope, stageId: record.stageId, version: record.version, editor: record.editor,
    at: record.at, versionPath: record.versionPath, sha256: record.sha256 }));
  const registry = await readFileRegistry(store).catch(failed("run/files.jsonl")) ?? [];
  const files = registry.map(file => ({ path: file.path, origin: file.origin, requestedBy: file.requestedBy, bytes: file.bytes, sha256: file.sha256, addedAt: file.addedAt,
    status: file.status, unusedAt: file.unusedAt, how: howRegistered(file) }));
  const redos = (await readRedoHistory(store).catch(failed("run/redo-history.jsonl")) ?? []).map(line => ({ stageId: line.stageId, completedAt: line.completedAt,
    historyDirectory: line.historyDirectory, deliveredAt: line.deliveredAt, superseded: line.supersededCallIds.length }));

  const pdfs: PdfFacts[] = (await pdfInventory(store).catch(failed("the PDF statuses")) ?? []).map(entry => ({
    stageId: entry.stageId, kind: entry.kind, inherited: entry.inherited, statusPath: entry.statusPath, status: entry.status,
    unreadable: entry.unreadable === null ? null : withoutAbsolutePaths(entry.unreadable, [root], null), current: entry.current?.pdfPath ?? null, attempts: entry.attempts,
    latest: entry.latest ? { attemptId: entry.latest.attemptId, number: entry.latest.number, reason: entry.latest.reason, status: entry.latest.status,
      error: entry.latest.error === null ? null : withoutAbsolutePaths(entry.latest.error, [root], null), logPath: entry.latest.logPath, pdfPath: entry.latest.pdfPath,
      sourceDirectory: entry.latest.sourceDirectory ?? null, format: entry.latest.format ?? null, mainFile: entry.latest.mainFile ?? null,
      authorSnapshot: entry.latest.authorSnapshot?.version ?? null,
      missingCharacters: (entry.latest.missingCharacters ?? []).map(item => `${item.character} (${item.codePoint}) ×${item.count}`),
      warnings: (entry.latest.warnings ?? []).map(text => withoutAbsolutePaths(text, [root], null)), completedAt: entry.latest.completedAt } : null }));

  // The current manuscript (the requests' and the view's rule), and the files of replaced manuscripts edited after they were replaced (D2).
  let manuscript: ManuscriptFacts;
  let referenceFiles: string[] = [];
  try {
    const current = await currentManuscriptOf(store, state.position.delivered.filter(stageId => !inheritedIds.includes(stageId)), inheritedIds, { tolerant: true });
    if (current.kind === "determined") {
      manuscript = { kind: "determined", stageId: current.stageId, deliveredAt: current.deliveredAt, files: current.files.map(file => ({ path: file.path, label: currentManuscriptLabel(current, file) })) };
      referenceFiles = current.files.map(file => file.path);
    } else manuscript = current;
  } catch (error) { manuscript = { kind: "unreadable", reason: failureText(error, root) }; }
  // Decision D2 (part A handoff): a file of a manuscript that a later delivery of this run replaced, changed after that delivery, is listed
  // as such in the file index; it is not the current manuscript.
  const replacedEdits: LocalFacts["replacedEdits"] = [];
  const registering = stages.filter(facts => !facts.inherited && isManuscriptStage(facts.stageId) && !facts.unreadable && facts.deliveredAt && facts.bodyPath)
    .map(facts => ({ facts, files: registeredManuscript({ stageId: facts.stageId, body: facts.bodyPath!, manuscriptFiles: facts.manuscriptFiles }) }))
    .filter((item): item is { facts: StageFacts; files: string[] } => item.files !== null);
  for (const [index, { facts, files: registered }] of registering.entries()) {
    const later = registering[index + 1]?.facts;
    if (!later) continue;
    for (const path of registered) {
      const last = editRecords.filter(record => record.path === path && record.scope === `${facts.stageId}@${facts.deliveredAt}` && (record.kind === "edit" || record.kind === "external_edit" || record.kind === "redo_restore")).at(-1);
      if (last && last.at > later.deliveredAt!) replacedEdits.push({ path, version: last.version, at: last.at, replacedBy: later.stageId, replacedAt: later.deliveredAt! });
    }
  }

  // Appendix A.8: the references of the current manuscript and their access (part C; D22: "未能匹配" before "not matched").
  let references: LocalFacts["references"];
  if (manuscript.kind !== "determined") references = { none: manuscript.kind === "none" ? "There is no current manuscript, so no reference is matched."
    : manuscript.kind === "undetermined" ? `The current manuscript cannot be determined (${manuscript.path} could not be read: ${manuscript.reason}), so no reference is matched.`
      : `The current manuscript could not be judged (${manuscript.reason}), so no reference is matched.` };
  else {
    try {
      const report = await (options.matchReferences ?? matchManuscriptReferences)({ root, manuscriptFiles: referenceFiles, now: options.now });
      references = { markdown: referenceAccessMarkdown(report, { chinese: true }).trimEnd(), rows: report.rows.length, notMatched: report.counts["not matched" as AccessLevel] ?? 0 };
    } catch (error) { references = { none: `The references of the current manuscript could not be matched (${failureText(error, root)}).` }; }
  }

  const usageRead = await readUsage(store).catch((error: unknown) => ({ failed: failureText(error, root) }));
  const usage: LocalFacts["usage"] = "failed" in usageRead ? { unreadable: usageRead.failed } : {
    sent: usageRead.calls.sent, notSent: usageRead.calls.notSent, unreadableCalls: usageRead.calls.unreadable.length, api: usageRead.calls.byChannel.api, manual: usageRead.calls.byChannel.manual,
    tokensIn: usageRead.tokens.input, tokensOut: usageRead.tokens.output, withUsage: usageRead.tokens.callsWithUsage, withoutUsage: usageRead.tokens.callsWithoutUsage,
    activeMs: usageRead.time.activeMs, timeReasons: usageRead.time.reasons, manualWaitMs: usageRead.time.manualWaitMs };

  const modelProblems: string[] = [];
  const control = await readControl(store, options.now).catch((error: unknown) => { modelProblems.push(`control.json (${failureText(error, root)})`); return null; });
  const reviewer = await readReviewerModel(store).catch((error: unknown) => { modelProblems.push(`service/run-config.json (${failureText(error, root)})`); return null; });
  const authors = (await store.list("service/authors").catch(failed("service/authors/")) ?? [])
    .map(name => /^authors-(\d{4,})\.json$/.exec(name)?.[1]).filter((value): value is string => Boolean(value)).map(Number).sort((a, b) => a - b);
  const executions = await store.list(EXECUTIONS_DIRECTORY).then(names => names.length, failed(`${EXECUTIONS_DIRECTORY}/`));

  return {
    renderer: LOCAL_CONCLUSION_RENDERER, taskId: root.split(/[\\/]/).at(-1)!, machine: state.machine.kind === "technical_pause" ? `technical_pause (${state.machine.cause})` : state.machine.kind,
    delivered: [...state.position.delivered], inherited: [...inheritedIds], finalReport: frDelivery,
    linkedRun: linked ? { origin: linked.origin.taskId, boundary: linked.boundary.stageId, createdAt: linked.createdAt,
      lineage: (lineage?.links ?? []).map(link => `${link.originTaskId} → ${link.taskId} at ${link.boundaryStageId} (${link.createdAt})`) } : null,
    stages, calls, pauses, eventsByClass, edits, files, redos, pdfs, manuscript, replacedEdits, references, usage,
    models: { selected: control?.modelId ?? null, reviewer, unreadable: modelProblems }, authors, executions, unreadable,
  };
}

// ---------------------------------------------------------------- the Markdown (made from the facts alone)

/** A table cell: one line, pipes escaped, never beginning with "[" or holding <br>; longer text cut with a mark that names where it is. */
function cell(text: string, fullAt?: string): string {
  let flat = text.replace(/<br\s*\/?>/gi, " ").replace(/\s+/g, " ").replaceAll("|", "\\|").trim();
  if (flat.startsWith("[")) flat = `\\${flat}`;
  if (flat.length <= CELL) return flat || "-";
  return `${flat.slice(0, CELL - 1)}… [cut here${fullAt ? `; the full text is in ${fullAt}` : ""}]`;
}
function bounded<T>(rows: readonly T[], limit = LOCAL_CONCLUSION_ROWS): { shown: readonly T[]; omitted: number } {
  return rows.length > limit ? { shown: rows.slice(0, limit), omitted: rows.length - limit } : { shown: rows, omitted: 0 };
}
const table = (header: string[], rows: string[][]) => [`| ${header.join(" | ")} |`, `| ${header.map(() => "---").join(" | ")} |`, ...rows.map(row => `| ${row.join(" | ")} |`)];
const omittedLine = (omitted: number, where: string) => (omitted ? [`The other ${plural(omitted, "row")} are not listed here; they are in ${where}.`] : []);
const duration = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

/** The latest time the facts hold: "records as of" (never the wall clock). */
export function latestFactTime(facts: LocalFacts): string {
  const times = [facts.finalReport.deliveredAt, ...facts.stages.map(stage => stage.deliveredAt ?? ""), ...facts.pauses.map(pause => pause.at), ...facts.edits.map(edit => edit.at),
    ...facts.files.flatMap(file => [file.addedAt, file.unusedAt ?? ""]), ...facts.redos.map(redo => redo.completedAt), ...facts.pdfs.map(pdf => pdf.latest?.completedAt ?? "")];
  return times.filter(time => /^\d{4}-\d\d-\d\dT/.test(time)).sort().at(-1) ?? facts.finalReport.deliveredAt;
}

/** The PDFs not available now: no status yet, pending, failed or unreadable (section 4 and the checklist). */
const unavailablePdfs = (facts: LocalFacts) => facts.pdfs.filter(pdf => pdf.unreadable !== null || pdf.status !== "available");

interface AfterReview {
  cutoff: { at: string; stageId: StageId; inherited: boolean } | null;
  unreadableReviews: string[];
  deliveries: { at: string | null; stage: StageFacts; own: boolean }[];
  changes: LocalFacts["edits"];
  registered: LocalFacts["files"];
  unused: LocalFacts["files"];
}

/** Decision D24: the cutoff and what was registered from it on (mechanical; see the header). */
export function registeredAfterReview(facts: LocalFacts): AfterReview {
  const reviews = facts.stages.filter(stage => REVIEW_STAGES.includes(stage.stageId));
  const readable = reviews.filter(stage => stage.deliveredAt);
  const last = readable.sort((a, b) => a.deliveredAt!.localeCompare(b.deliveredAt!) || stageIndex(a.stageId) - stageIndex(b.stageId)).at(-1) ?? null;
  const cutoff = last ? { at: last.deliveredAt!, stageId: last.stageId, inherited: last.inherited } : null;
  const after = (at: string | null) => cutoff === null || (at !== null && at > cutoff.at);
  return {
    cutoff, unreadableReviews: reviews.filter(stage => !stage.deliveredAt).map(stage => stageName(stage.stageId)),
    deliveries: facts.stages.filter(stage => cutoff === null || (stage.deliveredAt ? stage.deliveredAt >= cutoff.at : stageIndex(stage.stageId) > stageIndex(cutoff.stageId)))
      .map(stage => ({ at: stage.deliveredAt, stage, own: cutoff !== null && stage.stageId === cutoff.stageId })),
    changes: facts.edits.filter(edit => (edit.kind === "edit" || edit.kind === "external_edit" || edit.kind === "redo_restore") && after(edit.at)),
    registered: facts.files.filter(file => after(file.addedAt)),
    unused: facts.files.filter(file => file.unusedAt !== null && after(file.unusedAt)),
  };
}

const changeText = (edit: LocalFacts["edits"][number]) => edit.sha256 === null ? "found missing outside the application"
  : edit.kind === "edit" ? `${edit.editor === "test-driver" ? "test driver" : "user"} edit` : edit.kind === "external_edit" ? "changed outside the application" : "restored by a redo";

/**
 * The Markdown of version n (from the facts; earlier: the lines of final/local-conclusions.jsonl before it, listed in the file index).
 * The same facts, n and earlier lines give the same bytes.
 */
export function localConclusionMarkdown(facts: LocalFacts, options: { n: number; earlier: readonly LocalConclusionLine[] }): string {
  const lines: string[] = [];
  const asOf = latestFactTime(facts);
  const own = facts.stages.filter(stage => !stage.inherited);
  const inherited = facts.stages.filter(stage => stage.inherited);
  lines.push(LOCAL_CONCLUSION_TITLE, "", LOCAL_CONCLUSION_PREAMBLE, "",
    `The Final Report the model wrote is ${facts.finalReport.bodyPath}, delivered at ${facts.finalReport.deliveredAt}; this local part is a file of its own and changes nothing in it.`, "",
    `Records as of ${asOf}. Version ${options.n} of this local part (${facts.renderer}); every version is kept in ${FINAL_DIRECTORY}/ and listed in ${LOCAL_CONCLUSIONS_INDEX}.`, "");

  // 1 Flow.
  const incomplete = facts.stages.filter(stage => stage.incomplete);
  lines.push(LOCAL_CONCLUSION_SECTIONS.flow, "",
    `- Delivered: ${facts.stages.length} of ${LIGHTWEIGHT_STAGES.length} stages (${own.length} in this run${inherited.length ? `, ${inherited.length} inherited from ${facts.linkedRun?.origin ?? "the origin task"}` : ""}). The run state is ${facts.machine}.`,
    `- Delivered as incomplete: ${incomplete.length ? incomplete.map(stage => stageName(stage.stageId)).join(", ") : "none"}.`,
    `- The Final Report was delivered at ${facts.finalReport.deliveredAt}${facts.finalReport.callIds.length ? ` from ${plural(facts.finalReport.callIds.length, "call")} (${facts.finalReport.callIds.join(", ")})` : ""}${facts.finalReport.inherited ? ", inherited" : ""}.`,
    ...(facts.linkedRun ? [`- This task is a linked run of ${facts.linkedRun.origin} from the boundary ${stageName(facts.linkedRun.boundary)}, created at ${facts.linkedRun.createdAt}.`] : []), "");

  // 2 Technical pauses.
  lines.push(LOCAL_CONCLUSION_SECTIONS.pauses, "");
  if (!facts.pauses.length) lines.push("No technical pause or exit is recorded in run/events.jsonl.");
  else {
    const { shown, omitted } = bounded(facts.pauses);
    lines.push(...table(["Time", "Record", "Stage", "Cause or exit", "Detail"], shown.map(pause => [pause.at, pause.event, stageName(pause.stageId), cell(pause.what), cell(pause.detail, EVENTS_PATH)])),
      ...omittedLine(omitted, EVENTS_PATH));
  }
  lines.push("", `The run is ${facts.machine.startsWith("technical_pause") ? `paused now: ${facts.machine}` : `not paused now (${facts.machine})`}.`
    + `${inherited.length ? " The pauses of the inherited stages are recorded in the origin task (inherited/run/events.jsonl) and are not listed here." : ""}`, "");

  // 3 Incomplete deliveries and truncation visible to the application.
  const spliced = facts.stages.filter(stage => stage.segments.length > 1);
  const wrapUps = facts.calls.filter(call => call.wrapUp);
  const finishes = facts.calls.filter(call => call.finishReason !== null && finishKind(call.finishReason) !== "complete");
  lines.push(LOCAL_CONCLUSION_SECTIONS.incomplete, "",
    `- Deliveries recorded as incomplete: ${incomplete.length ? incomplete.map(stage => stageName(stage.stageId)).join(", ") : "none"}.`,
    `- Answers joined from continuations: ${spliced.length ? spliced.map(stage => `${stageName(stage.stageId)} (${plural(stage.segments.length, "segment")}${stage.spliced ? `, ${stage.spliced}` : ""})`).join("; ") : "none"}.`,
    `- Wrap-up requests: ${wrapUps.length ? `${wrapUps.slice(0, 20).map(call => `${stageName(call.stageId)} ${call.callId} (${call.wrapUp})`).join("; ")}${wrapUps.length > 20 ? `; and ${wrapUps.length - 20} more (calls/<callId>/meta.json)` : ""}` : "none"}.`, "");
  if (finishes.length) {
    const { shown, omitted } = bounded(finishes);
    lines.push("Calls whose finish reason reports a truncated answer, or is not one the engine recognizes:", "",
      ...table(["Stage", "Call", "Status", "Finish reason", "As the provider reported it", "Reading"], shown.map(call => [stageName(call.stageId), call.callId, call.status, cell(call.finishReason!),
        cell(call.providerFinishReason ?? "-"), finishKind(call.finishReason!)])), ...omittedLine(omitted, "calls/<callId>/meta.json"), "");
  } else lines.push("No call's finish reason reports a truncated answer or is one the engine does not recognize.", "");
  lines.push(OUTSIDE_TRUNCATION, "");

  // 4 Files not delivered or not available.
  const missing = facts.stages.flatMap(stage => stage.missing.map(path => [stageName(stage.stageId), path]));
  const readingVersions = facts.pdfs.filter(pdf => pdf.kind === "reading");
  const readingUnavailable = readingVersions.filter(pdf => pdf.unreadable !== null || pdf.status !== "available");
  const lacking = readingVersions.filter(pdf => pdf.latest?.missingCharacters.length && pdf.status === "available");
  const manuscripts = facts.pdfs.filter(pdf => pdf.kind === "manuscript");
  const manuscriptsLacking = manuscripts.filter(pdf => pdf.latest?.missingCharacters.length && pdf.status === "available");
  const unterminated = facts.stages.flatMap(stage => stage.files.filter(file => file.block && !file.block.terminated).map(file => [stageName(stage.stageId), file.path, file.block!.manuscript ? "manuscript file" : "file"]));
  const pdfRow = (pdf: PdfFacts) => [stageName(pdf.stageId) + (pdf.inherited ? " (inherited)" : ""), pdf.unreadable !== null ? "status unreadable" : pdf.status ?? "pending (no attempt recorded yet)",
    cell(pdf.unreadable ?? pdf.latest?.error ?? "-", pdf.statusPath), pdf.latest?.logPath ?? "-"];
  lines.push(LOCAL_CONCLUSION_SECTIONS.files, "", "(a) Files a delivery record of this run lists that are not on disk now:", "");
  lines.push(...(missing.length ? table(["Stage", "File"], missing) : ["None."]), "");
  lines.push(`(b) Reading versions (PDF): ${readingVersions.length - readingUnavailable.length} of ${readingVersions.length} available.`, "");
  if (readingUnavailable.length) lines.push(...table(["Stage", "Status", "Error", "Log"], readingUnavailable.map(pdfRow)), "");
  if (lacking.length) lines.push("Available, with characters that no font of the reading version has (missing from the PDF; the stage files keep them):", "",
    ...table(["Stage", "Missing characters"], lacking.map(pdf => [stageName(pdf.stageId), cell(pdf.latest!.missingCharacters.join(", "), pdf.statusPath)])), "");
  lines.push(`(c) Manuscript PDFs: ${manuscripts.length ? `${manuscripts.filter(pdf => pdf.status === "available" && pdf.unreadable === null).length} of ${manuscripts.length} available` : "none (no delivery registered a manuscript)"}.`, "");
  if (manuscripts.length) lines.push(...table(["Stage", "Status", "Format and main file", "PDF or error", "Log", "Source files of the latest attempt"], manuscripts.map(pdf => [
    stageName(pdf.stageId) + (pdf.inherited ? " (inherited)" : ""), pdf.unreadable !== null ? "status unreadable" : pdf.status ?? "pending (no attempt recorded yet)",
    pdf.latest ? `${pdf.latest.format ?? "-"}${pdf.latest.mainFile ? `, ${pdf.latest.mainFile}` : ""}` : "-",
    cell(pdf.status === "available" && pdf.current ? pdf.current : pdf.unreadable ?? pdf.latest?.error ?? "-", pdf.statusPath), pdf.latest?.logPath ?? "-",
    pdf.latest?.sourceDirectory ?? "none (nothing was compiled)"])), "");
  // As (b) for the reading versions: an available manuscript PDF whose latest attempt lacks characters no font of it had a glyph for.
  if (manuscriptsLacking.length) lines.push("Available, with characters that no font of the manuscript PDF has (missing from the PDF; the manuscript files keep them):", "",
    ...table(["Stage", "Missing characters"], manuscriptsLacking.map(pdf => [stageName(pdf.stageId) + (pdf.inherited ? " (inherited)" : ""),
      cell(pdf.latest!.missingCharacters.join(", "), pdf.statusPath)])), "");
  if (manuscripts.length) lines.push("The source bundle of an attempt that compiled something is made on request (GET …/pdf/<stage>/manuscript/<attempt>/source.zip, or the command tools/lightweight/export-manuscript-source.mts); it is not kept in the task.", "");
  lines.push(AUTHOR_TEX_NOT_A_BOUNDARY, "");
  const warned = facts.pdfs.filter(pdf => pdf.latest?.warnings.length);
  if (warned.length) lines.push("What the latest attempts went on despite:", "", ...table(["Stage", "PDF", "Warnings"],
    warned.map(pdf => [stageName(pdf.stageId), pdf.kind === "reading" ? "reading version" : "manuscript PDF", cell(pdf.latest!.warnings.join(" "), pdf.statusPath)])), "");
  lines.push("(d) File blocks not terminated (registered as given):", "", ...(unterminated.length ? table(["Stage", "File", "Block"], unterminated) : ["None."]), "");

  // 5 Models used and review mode.
  const definitions = new Map<string, number>();
  for (const stage of facts.stages) if (stage.definitionVersion) definitions.set(stage.definitionVersion, (definitions.get(stage.definitionVersion) ?? 0) + 1);
  lines.push(LOCAL_CONCLUSION_SECTIONS.models, "",
    `- The model selected for the run (control.json): ${facts.models.selected ?? "none selected (the configured model)"}. The reviewer model chosen in the run configuration: ${facts.models.reviewer ?? "none (the author model reviews)"}.`
      + `${facts.models.unreadable.length ? ` Could not be read: ${facts.models.unreadable.join("; ")}.` : ""}`,
    `- Definition versions of the deliveries: ${[...definitions].map(([version, count]) => `${version} (${plural(count, "stage")})`).join(", ") || "not recorded"}`
      + `${definitions.size > 1 ? "; the run is segmented across definition versions." : "."}`, "");
  const modelRows = facts.stages.map(stage => {
    const answered = facts.calls.filter(call => call.stageId === stage.stageId && call.status === "received");
    const current = answered.filter(call => !call.supersededBy);
    const groups = new Map<string, number>();
    for (const call of current) groups.set(`${call.model} (${call.role}; ${call.channel}; ${call.author})`, (groups.get(`${call.model} (${call.role}; ${call.channel}; ${call.author})`) ?? 0) + 1);
    const models = stage.inherited ? stage.storageOnlyLegacy
      ? `${stage.model ?? "not recorded"} (as its stored historical record names it; stored in ${stage.deliveredInTask ?? "the origin task"})`
      : `${stage.model ?? "not recorded"} (as its delivery record names it; delivered in ${stage.deliveredInTask ?? "the origin task"})`
      : [...groups].map(([text, count]) => `${text} ×${count}`).join("; ") || "none answered";
    const replaced = answered.length - current.length;
    return [stageName(stage.stageId), stage.definitionVersion ?? "-", cell(models), replaced ? plural(replaced, "call") : "-"];
  });
  lines.push(...table(["Stage", "Definition", "Answered calls: model (role; channel; author)", "Answered calls of passes a redo replaced"], modelRows), "");
  const reviews = facts.stages.filter(stage => REVIEW_STAGES.includes(stage.stageId));
  lines.push("Review mode of the review stages, as recorded in their delivery records:", "",
    ...(reviews.length ? reviews.map(stage => `- ${stageName(stage.stageId)}${stage.inherited ? " (inherited)" : ""}: ${stage.unreadable ? `its delivery record could not be read (${stage.unreadable})`
      : stage.reviewMode ?? "no review mode is recorded for this delivery (delivered before the application recorded it)"}`) : ["- No review stage is delivered."]),
    "", NOT_PEER_REVIEW, "");

  // 6 Registered after the last review.
  const after = registeredAfterReview(facts);
  lines.push(LOCAL_CONCLUSION_SECTIONS.afterReview, "", AFTER_REVIEW_NOTE, "",
    after.cutoff ? `Cutoff: ${after.cutoff.at}, the delivery of ${stageName(after.cutoff.stageId)}${after.cutoff.inherited ? " (inherited)" : ""}, the latest delivered of the review stages ${REVIEW_STAGES.map(stageId => stageName(stageId)).join(", ")}. `
      + "Listed: the deliveries from it on (that stage's own delivery included), and the changes and file registrations after it."
      : `Cutoff: none. No delivery of a review stage (${REVIEW_STAGES.map(stageId => stageName(stageId)).join(", ")}) has a delivery time that could be read, so everything registered is listed.`,
    ...(after.unreadableReviews.length ? [`The delivery time of ${after.unreadableReviews.join(", ")} could not be read; the cutoff is the latest that could.`] : []), "");
  const deliveryRows = after.deliveries.flatMap(({ at, stage, own: lastReview }) => (stage.files.length ? stage.files : [{ path: stage.bodyPath ?? "(not known)", sha256: null, block: null }]).map(file => [
    at ?? "not known (record unreadable)", `${stageName(stage.stageId)}${lastReview ? " (the last review stage's own delivery)" : ""}${stage.inherited ? " (inherited)" : ""}`, file.path, "1 (as delivered)", short(file.sha256)]));
  const shownDeliveries = bounded(deliveryRows);
  lines.push("Deliveries:", "", ...(deliveryRows.length ? table(["Registered", "Stage", "File", "Version", "sha256"], shownDeliveries.shown as string[][]) : ["None."]),
    ...omittedLine(shownDeliveries.omitted, "the delivery records (stages/NN-<stage>/delivery.json)"), "");
  const changes = bounded(after.changes);
  lines.push("Changes of authoritative files (run/edits.jsonl):", "", ...(after.changes.length ? table(["Registered", "File", "Change", "Version", "Kept as"],
    changes.shown.map(edit => [edit.at, edit.path, changeText(edit), String(edit.version ?? "-"), edit.versionPath ?? "-"])) : ["None."]), ...omittedLine(changes.omitted, "run/edits.jsonl"), "");
  const registered = bounded(after.registered);
  lines.push("Task files registered (run/files.jsonl):", "", ...(after.registered.length ? table(["Registered", "File", "Origin", "By", "sha256"],
    registered.shown.map(file => [file.addedAt, file.path, file.origin, file.requestedBy, short(file.sha256)])) : ["None."]), ...omittedLine(registered.omitted, "run/files.jsonl"), "");
  if (after.unused.length) {
    const unused = bounded(after.unused);
    lines.push("Task files marked as no longer used (run/files.jsonl):", "", ...table(["Marked", "File", "Origin"], unused.shown.map(file => [file.unusedAt!, file.path, file.origin])),
      ...omittedLine(unused.omitted, "run/files.jsonl"), "");
  }
  lines.push(NOT_LISTED_AFTER_REVIEW, "");

  // Appendix A Audit details.
  lines.push(LOCAL_CONCLUSION_SECTIONS.audit, "", "### A.1 Deliveries by stage", "");
  lines.push(...table(["Stage", "Delivered", "Definition", "Calls answered (models)", "Tool rounds", "Wrap-up", "Segments", "Local notes", "Reading version"], facts.stages.map(stage => {
    const stageCalls = facts.calls.filter(call => call.stageId === stage.stageId && !call.supersededBy);
    const answered = stageCalls.filter(call => call.status === "received");
    const pdf = readingVersions.find(item => item.stageId === stage.stageId);
    return [stageName(stage.stageId), stage.unreadable ? "record unreadable" : `${stage.deliveredAt ?? "-"}${stage.inherited ? " (inherited)" : ""}`, stage.definitionVersion ?? "-",
      stage.inherited ? "-" : `${answered.length} (${[...new Set(answered.map(call => call.model))].join(", ") || "-"})`, stage.toolRounds === null ? "not recorded" : String(stage.toolRounds),
      [...new Set(stageCalls.filter(call => call.wrapUp).map(call => call.wrapUp!))].join(", ") || "-", String(stage.segments.length || "-"),
      stage.localNotes.map(note => `${note.kind} ×${note.count}`).join(", ") || "-", pdf ? pdf.unreadable !== null ? "status unreadable" : pdf.status ?? "pending" : "-"];
  })), "");
  lines.push("### A.2 Events by class (charter 12)", "", `Counted in run/events.jsonl up to the Final Report's delivery (${facts.finalReport.deliveredAt}): `
    + `${["technical_condition", "local_defect", "format_or_representation", "user_action"].map(name => `${name} ${facts.eventsByClass[name] ?? 0}`).join(", ")}`
    + `${Object.keys(facts.eventsByClass).some(name => !["technical_condition", "local_defect", "format_or_representation", "user_action"].includes(name)) ? `, other ${Object.entries(facts.eventsByClass).filter(([name]) => !["technical_condition", "local_defect", "format_or_representation", "user_action"].includes(name)).map(([name, count]) => `${name} ${count}`).join(", ")}` : ""}. Later events are in the same record.`, "");
  lines.push("### A.3 Usage", "");
  if ("unreadable" in facts.usage) lines.push(`The usage could not be read (${facts.usage.unreadable}).`, "");
  else {
    const usage = facts.usage;
    lines.push(`- Requests sent: ${usage.sent} (API ${usage.api}, manual ${usage.manual}${usage.unreadableCalls ? `, ${usage.unreadableCalls} whose record could not be read, counted as sent` : ""}); never sent: ${usage.notSent}.`,
      `- Tokens reported by the provider: ${usage.tokensIn.toLocaleString("en-US")} in, ${usage.tokensOut.toLocaleString("en-US")} out, over ${plural(usage.withUsage, "call")}; ${plural(usage.withoutUsage, "sent call")} reported none (not counted as zero).`,
      `- Active time: ${usage.activeMs === null ? `not known (${usage.timeReasons.join("; ")})` : duration(usage.activeMs)}; waiting for manual answers (not a budget): ${duration(usage.manualWaitMs)}.`,
      "- Cost is not stated here: it is computed at the model prices declared in the application, which are not a record of this task (the task view gives it).", "");
  }
  const partial = facts.calls.filter(call => call.materials || call.inventoryUnreadable);
  lines.push("### A.4 Requests whose materials were not all given in full", "");
  if (!partial.length) lines.push("Every request's materials were given in full (calls/<callId>/inputs.json).", "");
  else {
    const { shown, omitted } = bounded(partial);
    lines.push("Level three lists task files by path by design; a level-two material given by path or in part was narrowed (calls/<callId>/inputs.json, and its limitWalk).", "",
      ...table(["Stage", "Call", "Shape", "In part", "By path (level 2)", "By path (other levels)", "Not available", "Declared limit walk"], shown.map(call => call.materials
      ? [stageName(call.stageId), call.callId, call.materials.shape, String(call.materials.partial), String(call.materials.pathOnlyLevelTwo), String(call.materials.pathOnlyOther), String(call.materials.missing),
        call.materials.limitWalk ? `${call.materials.limitWalk.estimated.toLocaleString("en-US")} of ${call.materials.limitWalk.declared.toLocaleString("en-US")} estimated tokens; ${plural(call.materials.limitWalk.steps, "step")}${call.materials.limitWalk.stillOver ? "; still over" : ""}` : "-"]
      : [stageName(call.stageId), call.callId, "inputs.json unreadable", "-", "-", "-", "-", "-"])), ...omittedLine(omitted, "calls/<callId>/inputs.json"), "");
  }
  const changeRecords = facts.edits.filter(edit => edit.kind === "edit" || edit.kind === "external_edit" || edit.kind === "redo_restore");
  lines.push("### A.5 Edits and changes found outside the application", "");
  if (!changeRecords.length) lines.push("None (run/edits.jsonl).", "");
  else {
    const { shown, omitted } = bounded(changeRecords);
    lines.push(...table(["Registered", "File", "Change", "Version", "Kept as"], shown.map(edit => [edit.at, edit.path, changeText(edit), String(edit.version ?? "-"), edit.versionPath ?? "-"])),
      ...omittedLine(omitted, "run/edits.jsonl"), "");
  }
  lines.push("### A.6 Redos", "", ...(facts.redos.length ? table(["Stage", "Completed", "Earlier delivery kept in", "Calls of the replaced pass"],
    facts.redos.map(redo => [stageName(redo.stageId), redo.completedAt, redo.historyDirectory, String(redo.superseded)])) : ["None (run/redo-history.jsonl)."]), "");
  lines.push("### A.7 Linked run", "", ...(facts.linkedRun ? [`Origin ${facts.linkedRun.origin}, boundary ${stageName(facts.linkedRun.boundary)}, created ${facts.linkedRun.createdAt}.`,
    ...facts.linkedRun.lineage.map(link => `- ${link}`)] : ["This task is not a linked run."]), "");
  lines.push("### A.8 References of the current manuscript and their access in this task's records", "", "markdown" in facts.references ? facts.references.markdown : facts.references.none, "");
  lines.push("### A.9 Records that could not be read", "", facts.unreadable.length ? `What these records hold is missing above: ${[...new Set(facts.unreadable)].join("; ")}.` : "None.", "");

  // Appendix B File index.
  lines.push(LOCAL_CONCLUSION_SECTIONS.index, "", "### B.1 Current manuscript", "");
  const manuscript = facts.manuscript;
  if (manuscript.kind === "determined") {
    const pdf = manuscripts.find(item => item.stageId === manuscript.stageId);
    lines.push(...manuscript.files.map(file => `- ${file.path}: ${file.label}`),
      `- Its manuscript PDF: ${!pdf ? "none recorded" : pdf.status === "available" && pdf.current ? `${pdf.current}${pdf.latest?.sourceDirectory ? ` (source files ${pdf.latest.sourceDirectory})` : ""}` : `not available (${pdf.unreadable ?? pdf.status ?? "pending"})`}.`);
  } else lines.push(manuscript.kind === "none" ? `No current manuscript${manuscript.inheritedStage ? ` (the manuscript of the inherited ${stageName(manuscript.inheritedStage)} is not the current manuscript)` : ""}.`
    : manuscript.kind === "undetermined" ? `The current manuscript cannot be determined: ${manuscript.path} could not be read (${manuscript.reason}).` : `The current manuscript could not be judged (${manuscript.reason}).`);
  if (facts.replacedEdits.length) lines.push("", "Files of a manuscript that a later delivery replaced, changed after it was replaced (not the current manuscript):",
    ...facts.replacedEdits.map(edit => `- ${edit.path}: version ${edit.version ?? "-"} registered ${edit.at}; replaced by the delivery of ${stageName(edit.replacedBy)} at ${edit.replacedAt}`));
  lines.push("", "### B.2 Stages", "");
  lines.push(...table(["Stage", "Body", "Issues and revisions", "Files", "Reading version"], facts.stages.map(stage => {
    const stageFiles = stage.files.filter(file => file.path !== stage.bodyPath).map(file => file.path);
    const shown = stageFiles.slice(0, FILES_PER_STAGE);
    const pdf = readingVersions.find(item => item.stageId === stage.stageId);
    return [stageName(stage.stageId) + (stage.inherited ? " (inherited)" : ""), stage.bodyPath ?? "-", stage.issuesPath ?? "-",
      cell(stageFiles.length ? `${shown.join(", ")}${stageFiles.length > shown.length ? `, and ${stageFiles.length - shown.length} more (its delivery record)` : ""}` : "-"),
      pdf?.status === "available" && pdf.current ? pdf.current : "-"];
  })), "");
  lines.push("### B.3 Task files in use (run/files.jsonl)", "");
  const inUse = facts.files.filter(file => file.status === "in_use");
  if (!inUse.length) lines.push("None.", "");
  for (const origin of [...new Set(inUse.map(file => file.origin))]) {
    const of = inUse.filter(file => file.origin === origin);
    const shown = of.slice(-FILES_PER_CLASS);
    lines.push(`${origin} (${of.length}${of.length > shown.length ? `; the ${shown.length} most recent, the others in run/files.jsonl` : ""}):`,
      ...shown.map(file => `- ${file.path} (${file.bytes.toLocaleString("en-US")} bytes, sha256 ${short(file.sha256)}; ${file.requestedBy === "user" ? "requested by the user" : "requested by the model"}; ${cell(file.how)})`), "");
  }
  lines.push("### B.4 Execution records", "", facts.executions === null ? `${EXECUTIONS_DIRECTORY}/ could not be listed.` : `${plural(facts.executions, "execution record")} in ${EXECUTIONS_DIRECTORY}/.`, "");
  lines.push("### B.5 Versions of this local part", "", ...(options.earlier.length
    ? options.earlier.map(line => `- Version ${line.n}: ${line.path} (sha256 ${short(line.sha256)}), for the Final Report delivered at ${line.frDelivery.deliveredAt}${sameFinalReportDelivery(line.frDelivery, facts.finalReport) ? "" : " (an earlier delivery of it; redone)"}.`)
    : ["This is the first version."]), "");

  // Appendix C Pre-submission checklist (manual).
  const counts: Record<string, string> = {
    rows: "markdown" in facts.references ? String(facts.references.rows) : "(no table)", notMatched: "markdown" in facts.references ? String(facts.references.notMatched) : "(no table)",
    afterReview: String(deliveryRows.length + after.changes.length + after.registered.length), unavailable: String(unavailablePdfs(facts).length),
    authors: facts.authors.length ? String(facts.authors.at(-1)) : "none",
  };
  lines.push(LOCAL_CONCLUSION_SECTIONS.checklist, "", `Fixed items of ${facts.renderer}; the numbers are mechanical counts of this task's records.`, "",
    ...PRE_SUBMISSION_CHECKLIST.map((item, index) => `${index + 1}. ${item.replace(/\{(\w+)\}/g, (_whole, name: string) => counts[name])}`), "");
  return `${lines.join("\n").replace(/\n+$/, "")}\n`;
}

// ---------------------------------------------------------------- sync

export interface SyncLocalConclusionOptions {
  now: string;
  trigger: LocalConclusionTrigger;
  /** The service's PDF queue: whether it holds a job of this task (the static rule). Absent (the engine layer): never busy. */
  pdfBusy?: () => boolean;
  /** The build named in the index line (default this backend's). */
  build?: BuildStamp;
  /** Store options (tests inject write failures and crashes). */
  store?: StoreOptions;
  /** Tests: the reference matching in place of referenceMatch.ts's. */
  matchReferences?: typeof matchManuscriptReferences;
}

/**
 * After the append of version n's line failed (the process goes on): its file, never indexed, is removed best effort, so that the next
 * sync takes n again whatever its facts are and the versions run on without a gap (design R15 "版本连续"). Not when the index cannot be
 * read or already holds a line for n (an append can fail after its bytes are in: store.ts openForAppend); a removal that fails leaves the
 * file, which a later sync with the same facts uses and one with other facts never overwrites (it takes the next number). A crash between
 * the file and its line removes nothing: the restart's sync uses the file when the facts are unchanged.
 */
async function removeUnindexed(store: FileRunStore, writer: FinalDirectoryWriter, n: number): Promise<void> {
  try {
    if ((await readLocalConclusionIndex(store)).lines.some(line => line.n === n)) return;
    await writer.remove(localConclusionPath(n));
  } catch { /* best effort, as above */ }
}

export type SyncLocalConclusionOutcome =
  | { kind: "written"; n: number; path: string; sha256: string; factsSha256: string; reused: boolean }
  | { kind: "unchanged"; n: number; path: string }
  | { kind: "not_due"; reason: string };

/**
 * Writes the next version of the local part when the facts or the Final Report delivery changed (see the header). Changes made outside
 * the application after the Final Report are registered by the caller first (service.ts registerLocalChanges; decision D6): the
 * registration takes the edit queue itself, so it is never made from inside this function. A record that cannot be read is named in the
 * Markdown; the run state, the Final Report's delivery record, final/local-conclusions.jsonl and the writes throw (the service reports
 * them; nothing pauses).
 */
export async function syncLocalConclusion(root: string, options: SyncLocalConclusionOptions): Promise<SyncLocalConclusionOutcome> {
  const store = new FileRunStore(root, options.store);
  // A task of another flow is never written (only flowId is compared, charter 1.1).
  if (checkTaskIdentity(await store.readJson<unknown>("task.json").catch(() => null), LIGHTWEIGHT_FLOW_ID).kind === "flow_mismatch") return { kind: "not_due", reason: "the task belongs to another flow" };
  if (options.pdfBusy?.()) return { kind: "not_due", reason: BUSY };
  return onEditQueue(store.root, async (): Promise<SyncLocalConclusionOutcome> => {
    const gate = await gateOf(store);
    if ("reason" in gate) return { kind: "not_due", reason: gate.reason };
    // Checked again on the queue: a job queued while this sync waited (an edit's compile) ends with its own sync.
    if (options.pdfBusy?.()) return { kind: "not_due", reason: BUSY };
    const index = await readLocalConclusionIndex(store);
    const facts = await collectLocalFacts(store, gate, options);
    const fingerprint = factsSha256(facts);
    const last = index.lines.at(-1);
    if (last && last.factsSha256 === fingerprint && sameFinalReportDelivery(last.frDelivery, gate.frDelivery)) return { kind: "unchanged", n: last.n, path: last.path };
    const writer = new FinalDirectoryWriter(store);
    const build = options.build ?? currentBuildIdentity();
    for (let n = Math.max(0, ...index.lines.map(line => line.n)) + 1; ; n++) {
      const text = localConclusionMarkdown(facts, { n, earlier: index.lines });
      const target = localConclusionPath(n);
      const existing = await store.exists(target) ? await store.readBytes(target) : null;
      // A file holding other bytes is never overwritten (an earlier sync stopped after writing it while the facts were others).
      if (existing && !existing.equals(Buffer.from(text, "utf8"))) continue;
      if (!existing) await writer.writeText(target, text);
      const line: LocalConclusionLine = { schemaVersion: 1, n, path: target, sha256: sha256(text), factsSha256: fingerprint, frDelivery: gate.frDelivery, trigger: options.trigger,
        generatedAt: options.now, renderer: LOCAL_CONCLUSION_RENDERER, definitionVersion: build.definitionVersion, releaseFingerprint: build.releaseFingerprint };
      try { await writer.appendLine(LOCAL_CONCLUSIONS_INDEX, JSON.stringify(line)); }
      catch (error) { await removeUnindexed(store, writer, n); throw error; }
      await new RunLog(store, () => options.now).activityBestEffort({ kind: "local_conclusion", stageId: FINAL_REPORT_STAGE,
        detail: `The local part of the Final Report, version ${n}, was written to ${target} (generated locally from the records as of ${latestFactTime(facts)}; no model was called; trigger ${options.trigger})`
          + `${existing ? "; its file had been written already by a sync that stopped before its line in final/local-conclusions.jsonl" : ""}.` });
      return { kind: "written", n, path: target, sha256: line.sha256, factsSha256: fingerprint, reused: existing !== null };
    }
  });
}

