// Request materials of the lightweight flow (charter 5; implementation plan M4 items 3 and 4).
// Level one (the stage task, the user goal record, the current research note, the revision record and
// the anchor) is composed in request.ts and always goes complete, except that older revision-record
// entries may go by path on the shrink ladder. This module gathers level two (the objects this stage
// works on; per stage from the flow definition, by default the previous stage's body and files) and
// level three (upstream deliveries the definition names, in full, as a line range or, flow 1.5.0, as a
// stage body's lead; every other delivered file and every file the user added by path), decides how
// each is provided, and defines the shrink ladder.
//
// How a file is provided by the existing "programs" part depends on its level, its type and (M12a part A, decision D3) its role:
// text goes complete; small level-two registered run outputs can stay complete within the shared compact presentation allowance;
// other data files and logs go as labelled head and tail lines (complete when those
// cover the file), and so does nonsource text a program wrote (role program_file). Registered source-language
// files go complete, without claiming an imported module was executed; binary files go by path, size and labelled hex
// bytes of their head and tail. Nothing is cut silently: every range shown is labelled, and every material not
// provided complete is listed with how to read it.
//
// The shrink ladder (charter 5) runs only after the provider rejected a request for its length, the
// transport guard refused it, or a local estimate of the request exceeds the limit the user declared
// for the model (model-limits.json). Its order: level three in full -> its declared range or path;
// older revision-record entries -> paths (by time, oldest first; the newest stays); with a tool that
// reads task files offered, level two -> paths, then the saved outputs of this stage's tool rounds ->
// paths (M7, oldest round first). Within level two (M13a part A, decision D7: a rule by role, naming no
// stage): records summaries and ordinary stdout logs first; ordinary material, program outputs and
// stderr/receipts next; source text and explicitly gathered stage bodies later; the previous body
// and current manuscript last. Within ordinary groups use actual rendered net space, largest first;
// no-benefit/missing/listed ordinary items follow the useful groups, stably. The order
// matters only to the walk against a declared limit, which
// stops at the first step that fits, while a length rejection or an exit moves level two by path as a
// whole (the paths shape). A request without such a tool (a wrap-up, or tools that cannot read a
// file) keeps level two and the tool outputs complete. The request shapes of the run state name the
// steps: full (none), reduced (level three and older revision entries), paths (reduced plus level two and
// the tool outputs when a reading tool is offered). A shape that would change nothing is skipped.
//
// Task source files (M7; M4 decision 2): a material source {"sources": "task"} names the files the user
// added and the files the tools retrieved or extracted (run/files.jsonl: user_provided, retrieved,
// extracted_from_source, in use). M10a part B (definition 0.5.0; M9 prompt issues P5 and P2): {"sources": "user"}
// names only the files the user added, and {"sources": "bibliography"} the task source files whose name ends in
// .bib or .bbl (a file type, never a keyword judgement of relevance) that the stage starts from: added or asked for by
// the user, or registered by a tool request of an earlier stage (M10a review, batch 3: not the ones the stage's own tool
// rounds acquire, such as the bibliographies of comparison works; request.ts isStartingBibliography). Every stage lists
// every registered file in use (any origin) at level three by path. M11a (definition 0.6.0; implementation plan M11a
// item 2): {"sources": "data"} names the task files of any origin whose names mark them as data files (fileTypeByName
// "data") that the stage starts from (request.ts isStartingData); as data files they go by path, size and labelled head
// and tail lines, complete when those cover the file.
//
// Program runs (M11a review fix, batch 2; charter 5, level two "程序源码及其输出", and 8.1): the part "programs" of a stage
// source names the program runs the model requested in the calls of that stage's delivery and that started a process
// (run/executions/<execId>/record.json; stageProgramRuns). M12a part A (plan M12a item 1; decisions D3, D4, D5, D7): for each run
//   - the script it ran (text, complete): the file in the working directory when it still has the bytes the run started from,
//     else the copy the run kept of them (source/), labelled as such; for a run recorded before copies were kept, the file as it
//     is now, saying that the run started from other bytes and that write_file keeps the versions it replaced under
//     history/working/ (programScriptLabel); a script no longer on disk is listed by path as not found (also when its runs'
//     copies are given: part A review, finding 2);
//   - its standard output and, when not empty, its standard error (logs: labelled head and tail);
//   - its receipt (receipt.md, text, complete; role program_receipt), or for a record written before receipts its record by path
//     (M12a review, finding 15: also, saying so, for a run given from the final record the executor holds because it could not be
//     written yet, and for a record of this build that has no end yet);
//   - every file it wrote that it registered, whatever its type (role program_file: text and data as head and tail, binary as
//     hex): the file in the working directory while it holds the bytes the run left, else the copy the run kept of them
//     (outputs/), labelled with the run and with what is known of the file now (ProgramOutputState; part A review, finding 1);
//     one with neither is named in the label of the receipt (or record). A file it wrote that is not registered, or that kept
//     another registration, is listed by path with why.
// Each of these items names its run (MaterialItem.execution, the inputs.json entry's execution), except the script file in the
// working directory when no run of the stage started from its bytes as they are now (part A review, finding 3: its label names
// the runs). The part is chosen by the definition (0.6.0: Derivation Review's level two; 0.7.0, M12a decision D2: also both sources of
// Computation Review's level two, Program Execution and Program Data Preparation), never by content. M12a review (finding 20): a
// script file is given once per level; when runs of another part "programs" of the level ran it too (in Computation Review, a script
// both stages ran), or an earlier run registered it as its output, its label names all those runs, stage by stage, and it is given
// as a script, complete (request.ts addScriptFile). M12a review (findings 4, 19): a linked run's inherited stage gives no run here
// (execution records are not inherited); the label of its body says where they are recorded (request.ts inheritedRunsNote).
// The optional "outputs" part (M85) names those runs' registered output files only, without their code or logs.
// Small nonbinary originals are offered complete within COMPACT_OUTPUT_RESIDENCY; larger files, binary files and
// files beyond that presentation allowance are named by path. Current bytes are checked against their execution
// provenance before inclusion; retained copies are explicitly historical. This is not scientific validation or a
// forward-progress/provider-capacity limit. Level-two program_file originals share that allowance; source-language files retain
// their complete presentation, and level-three programs retain their ordinary excerpts.
import { createHash } from "node:crypto";
import { LIGHTWEIGHT_FLOW } from "../generated/lightweightFlow.generated.js";
import { BEFORE_COPIES, executionPaths, type ProgramRunRecord } from "./executionRecords.js";
import type { RevisionIndexEntry } from "./revisionRecord.js";
import { revisionMaterial } from "./revisionRecord.js";
import { isStageId, LIGHTWEIGHT_STAGES, stageDirectory, stageIndex, stageLabel, type StageId } from "./stages.js";
import type { RequestShape } from "./types.js";

// ---------------------------------------------------------------- material specifications

/** body: stage body; files: delivered files; programs: complete run materials; outputs: only the runs' registered outputs. */
export const MATERIAL_PARTS = ["body", "files", "programs", "outputs"] as const;
export type MaterialPart = typeof MATERIAL_PARTS[number];
export interface LineRange { lines: readonly [number, number] }
/**
 * How a level-three source is provided when nothing is shrunk: complete ("full"), a line range, by path, or (flow 1.5.0, M287
 * part B, F6) a stage body's lead ("lead": its lines before its second top-level "## " heading outside fenced code, at most
 * LEAD_EXCERPT.maxLines lines; leadExcerpt). A lead is only for a stage body named alone (parts ["body"]); it is the body complete
 * when the request offers no tool that reads task files (decideItem) or the body has no such heading within the cap (renderItem).
 */
export type Provide = "full" | "path" | "lead" | LineRange;

/**
 * Task source files: all of them (task), those the user added (user), or those named .bib or .bbl that the stage starts from
 * (bibliography). M11a, definition 0.6.0: data, the task files of any origin (added by the user, retrieved or extracted by a tool,
 * written by write_file or produced by a program) whose names mark them as data files and that the stage starts from.
 */
export const TASK_SOURCE_SELECTIONS = ["task", "user", "bibliography", "data"] as const;
export type TaskSourceSelection = typeof TASK_SOURCE_SELECTIONS[number];
export type SourceOrigin = { kind: "previous" } | { kind: "stage"; stageId: StageId } | { kind: "manuscript" } | { kind: "taskSources"; selection?: TaskSourceSelection };
export interface MaterialSource {
  origin: SourceOrigin;
  parts: readonly MaterialPart[];
  /** Level two: always "full". */
  provide: Provide;
  /** Level three: what "full" becomes on the shrink ladder; null: by path. */
  shrinkTo: LineRange | null;
}

export interface StageMaterialSpec {
  level2: readonly MaterialSource[];
  level3: readonly MaterialSource[];
  /** definition: from definition.json materials; default: the fallback (previous stage body and files); override: an engine option (tests). */
  origin: "definition" | "default" | "override";
}

/** The fallback when the definition gives no material spec for a stage: the previous stage's body and files as level two. */
export const DEFAULT_LEVEL2: readonly MaterialSource[] = Object.freeze([{ origin: { kind: "previous" }, parts: ["body", "files"], provide: "full", shrinkTo: null }]);

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const SOURCE_KEYS = new Set(["stage", "manuscript", "sources", "parts", "provide", "shrinkTo"]);
const SPEC_KEYS = new Set(["level2", "level3"]);

function parseRange(value: unknown, where: string, problems: string[]): LineRange | null {
  const lines = isRecord(value) ? value.lines : undefined;
  if (!isRecord(value) || Object.keys(value).some(key => key !== "lines") || !Array.isArray(lines) || lines.length !== 2
    || !lines.every(line => Number.isSafeInteger(line) && line >= 1) || lines[0] > lines[1]) {
    problems.push(`${where} must be {"lines": [first, last]} with 1 <= first <= last`);
    return null;
  }
  return { lines: [lines[0], lines[1]] };
}

function parseSource(value: unknown, stageId: StageId, level: 2 | 3, where: string, problems: string[]): MaterialSource | null {
  if (!isRecord(value)) { problems.push(`${where} must be an object`); return null; }
  for (const key of Object.keys(value)) if (!SOURCE_KEYS.has(key)) problems.push(`${where} has an unknown key ${JSON.stringify(key)}`);
  let origin: SourceOrigin | null = null;
  if (value.sources !== undefined) {
    if (value.stage !== undefined || value.manuscript !== undefined) problems.push(`${where} names task sources together with a stage or the manuscript`);
    if (!(TASK_SOURCE_SELECTIONS as readonly unknown[]).includes(value.sources)) problems.push(`${where} sources must be one of ${TASK_SOURCE_SELECTIONS.map(item => `"${item}"`).join(", ")}`);
    else origin = value.sources === "task" ? { kind: "taskSources" } : { kind: "taskSources", selection: value.sources as TaskSourceSelection };
  } else if (value.manuscript !== undefined) {
    if (value.stage !== undefined) problems.push(`${where} names both a stage and the manuscript`);
    if (value.manuscript !== "current") problems.push(`${where} manuscript must be "current"`);
    else origin = { kind: "manuscript" };
  } else if (value.stage === "previous") {
    origin = { kind: "previous" };
  } else if (isStageId(value.stage)) {
    if (stageIndex(value.stage) >= stageIndex(stageId)) problems.push(`${where} names ${value.stage}, which is not an earlier stage than ${stageId}`);
    else origin = { kind: "stage", stageId: value.stage };
  } else problems.push(`${where} needs "stage": "previous" or an earlier navigator stage id, "manuscript": "current" or "sources": "task", "user", "bibliography" or "data" (received ${JSON.stringify(value.stage)})`);
  let parts: MaterialPart[] = ["body", "files"];
  if (value.parts !== undefined) {
    if (!Array.isArray(value.parts) || value.parts.length === 0 || value.parts.some(part => !(MATERIAL_PARTS as readonly unknown[]).includes(part)))
      problems.push(`${where} parts must be a non-empty list of ${MATERIAL_PARTS.join(", ")}`);
    else parts = [...new Set(value.parts as MaterialPart[])];
    if (origin?.kind === "manuscript") problems.push(`${where} parts does not apply to the manuscript (its files are given)`);
    if (origin?.kind === "taskSources") problems.push(`${where} parts does not apply to task sources (the registered files are given)`);
  }
  let provide: Provide = "full";
  let shrinkTo: LineRange | null = null;
  if (level === 2) {
    if (value.provide !== undefined || value.shrinkTo !== undefined) problems.push(`${where} is level two, which always goes complete (charter 5): provide and shrinkTo apply to level three only`);
  } else {
    if (value.provide === "full" || value.provide === "path") provide = value.provide;
    else if (value.provide === "lead") {
      // Flow 1.5.0 (M287 part B, F6): the lead of a stage body named alone; the files, program runs and outputs of a stage, task
      // sources and the manuscript have no "## " structure of their own to cut at (build-flow.mjs: the same rule and words).
      if (origin?.kind === "manuscript" || origin?.kind === "taskSources" || parts.length !== 1 || parts[0] !== "body")
        problems.push(`${where} provide "lead" applies only to a stage body named alone (parts ["body"])`);
      else provide = "lead";
    } else if (value.provide !== undefined) provide = parseRange(value.provide, `${where} provide`, problems) ?? "full";
    if (value.shrinkTo !== undefined) {
      shrinkTo = parseRange(value.shrinkTo, `${where} shrinkTo`, problems);
      if (provide !== "full") problems.push(`${where} shrinkTo applies only when provide is "full"`);
    }
  }
  return origin ? { origin, parts, provide, shrinkTo } : null;
}

/** Parses the material spec of one stage; problems are collected (every problem at once). */
export function parseStageMaterials(stageId: StageId, raw: unknown, problems: string[] = []): { level2: MaterialSource[]; level3: MaterialSource[] } {
  const where = `materials.${stageId}`;
  if (!isRecord(raw)) { problems.push(`${where} must be an object`); return { level2: [...DEFAULT_LEVEL2], level3: [] }; }
  for (const key of Object.keys(raw)) if (!SPEC_KEYS.has(key)) problems.push(`${where} has an unknown key ${JSON.stringify(key)} (allowed: level2, level3)`);
  const list = (level: 2 | 3): MaterialSource[] | null => {
    const value = raw[`level${level}`];
    if (value === undefined) return null;
    if (!Array.isArray(value)) { problems.push(`${where}.level${level} must be a list`); return null; }
    return value.map((item, index) => parseSource(item, stageId, level, `${where}.level${level}[${index}]`, problems)).filter((item): item is MaterialSource => item !== null);
  };
  return { level2: list(2) ?? [...DEFAULT_LEVEL2], level3: list(3) ?? [] };
}

/** definition.json materials, as compiled into the generated module (absent in definitions before 0.1.0). */
function definitionMaterials(): unknown { return (LIGHTWEIGHT_FLOW as unknown as { materials?: unknown }).materials; }

/**
 * Every problem of a materials object: not an object, a key that is not a navigator stage, and the
 * problems of each stage's spec. The quick layer runs it on the generated definition.
 */
export function materialDefinitionProblems(raw: unknown = definitionMaterials()): string[] {
  if (raw === undefined) return [];
  if (!isRecord(raw)) return ["materials must be an object keyed by navigator stage id"];
  const problems: string[] = [];
  for (const [key, value] of Object.entries(raw)) {
    if (!isStageId(key)) { problems.push(`materials has a key ${JSON.stringify(key)} that is not a navigator stage id`); continue; }
    parseStageMaterials(key, value, problems);
  }
  return problems;
}

export type MaterialOverrides = Partial<Record<StageId, unknown>>;

/**
 * The material spec of a stage: an engine override (tests), else definition.json materials.<stageId>,
 * else the fallback (the previous stage's body and files as level two). A spec with problems is a
 * defect of the flow definition: it throws (a local exception), and the quick layer checks the
 * generated definition so that such a spec is caught before it runs.
 */
export function stageMaterialSpec(stageId: StageId, overrides?: MaterialOverrides, materials: unknown = definitionMaterials()): StageMaterialSpec {
  const override = overrides?.[stageId];
  const fromDefinition = materials;
  const raw = override !== undefined ? override : isRecord(fromDefinition) ? fromDefinition[stageId] : undefined;
  if (raw === undefined) return { level2: DEFAULT_LEVEL2, level3: [], origin: "default" };
  const problems: string[] = [];
  const parsed = parseStageMaterials(stageId, raw, problems);
  if (problems.length) throw new Error(`The material spec of ${stageId} cannot be used: ${problems.join("; ")}.`);
  return { ...parsed, origin: override !== undefined ? "override" : "definition" };
}

// ---------------------------------------------------------------- file types and excerpts

export const FILE_TYPES = ["text", "data", "log", "binary"] as const;
export type FileType = typeof FILE_TYPES[number];

const DATA_EXTENSIONS = new Set(["csv", "tsv", "dat", "json", "jsonl", "ndjson", "xy", "xyz", "table", "tbl"]);
const LOG_EXTENSIONS = new Set(["log", "out", "err", "stdout", "stderr", "trace"]);
// Language types, not names of scientific modules. Registration and provenance remain separate:
// presenting a source file complete does not establish that a program imported or executed it.
const SOURCE_LANGUAGE_EXTENSIONS = new Set([
  "py", "pyw", "js", "mjs", "cjs", "ts", "mts", "cts", "jsx", "tsx", "r", "jl", "m", "f", "for", "f90", "f95", "f03", "f08",
  "c", "h", "cc", "cpp", "cxx", "hpp", "hxx", "rs", "go", "java", "scala", "kt", "kts", "cs", "swift", "rb", "pl", "lua", "sh", "ps1",
]);
const BINARY_EXTENSIONS = new Set([
  "pdf", "png", "jpg", "jpeg", "gif", "bmp", "tif", "tiff", "webp", "ico", "eps", "ps", "zip", "gz", "tgz", "tar", "bz2", "xz", "7z", "rar",
  "npy", "npz", "h5", "hdf5", "hdf", "pkl", "pickle", "parquet", "feather", "arrow", "xlsx", "xls", "docx", "pptx", "odt", "ods",
  "bin", "fits", "fit", "root", "mat", "sqlite", "db", "so", "dll", "exe", "pyc", "o", "a", "woff", "woff2", "ttf", "otf", "mp3", "mp4", "wav", "avi", "mov",
]);
const extensionOf = (relative: string) => { const name = relative.split("/").at(-1)!.toLowerCase(); const dot = name.lastIndexOf("."); return dot > 0 ? name.slice(dot + 1) : ""; };
export const isSourceLanguageFile = (relative: string) => SOURCE_LANGUAGE_EXTENSIONS.has(extensionOf(relative));
const logLikeName = (relative: string) => /(?:^|[._-])(?:log|stdout|stderr)(?:[._-]|$)/i.test(relative.split("/").at(-1)!);

/** The type of a file from its name alone (a file listed by path is not read). */
export function fileTypeByName(relative: string): FileType {
  const extension = extensionOf(relative);
  if (BINARY_EXTENSIONS.has(extension)) return "binary";
  if (isSourceLanguageFile(relative)) return "text";
  if (LOG_EXTENSIONS.has(extension) || logLikeName(relative)) return "log";
  if (DATA_EXTENSIONS.has(extension)) return "data";
  return "text";
}

/**
 * Control characters that text commonly holds and that do not count against it: tab, line feed, vertical tab,
 * form feed, carriage return and escape (colour codes of logs). Every other C0 character (NUL among them), DEL
 * and the C1 characters count.
 */
const TEXT_CONTROLS = new Set([0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x1b]);
/** How a NUL character of a text file is shown wherever its text goes into a request (U+2400 SYMBOL FOR NULL). */
export const NUL_SYMBOL = "␀";
/** How a sequence of bytes that is not UTF-8 is shown (U+FFFD REPLACEMENT CHARACTER, as the UTF-8 decoder gives it). */
export const REPLACEMENT_SYMBOL = "�";

/**
 * Facts of bytes read as UTF-8: characters, the control characters that count against text, the NUL characters among them,
 * and the sequences that are not UTF-8, counted as the UTF-8 decoder replaces them, one per U+FFFD it gives (a U+FFFD written
 * in the file itself is a character of the text, not one of them). The decoder (WHATWG, Unicode's maximal subpart) gives one
 * U+FFFD, at the place of an error, for the longest run that begins a well-formed character (one cut off), else for the single
 * byte, so two adjacent bad bytes count two: E9 E9 is 2, C0 AF is 2, ED A0 80 is 3, a cut-off E2 82 is 1 (M9 review: this said
 * one per maximal bad run).
 */
export interface TextFacts { characters: number; controls: number; nul: number; notUtf8: number }

interface MaterialByteFacts {
  snapshot: Buffer;
  text?: TextFacts;
  starts?: number[];
  shown?: string;
  digest?: string;
  validUtf8?: boolean;
  /** Flow 1.5.0 (F6): the lines of the lead (leadLineCount), or null when there is none within the cap. */
  lead?: number | null;
}
/** Request-local byte facts only: never key a cache by a path, label or execution identity. */
export type MaterialRenderCache = WeakMap<Buffer, MaterialByteFacts>;
export const createMaterialRenderCache = (): MaterialRenderCache => new WeakMap();

function materialByteFacts(bytes: Buffer, cache?: MaterialRenderCache): MaterialByteFacts | undefined {
  if (!cache) return undefined;
  let facts = cache.get(bytes);
  // Buffers are mutable. A retained copy makes even same-object edits visible, without repeating
  // UTF-8 decoding/character walks/line indexing on every request shrink step. Native byte equality
  // still checks the current content; the cache dies with this composition, not with a task or path.
  if (!facts || !bytes.equals(facts.snapshot)) {
    facts = { snapshot: Buffer.from(bytes) };
    cache.set(bytes, facts);
  }
  return facts;
}

function materialTextFacts(bytes: Buffer, cache?: MaterialRenderCache): TextFacts {
  const facts = materialByteFacts(bytes, cache);
  return facts ? facts.text ??= textFacts(bytes) : textFacts(bytes);
}

function materialLineStarts(bytes: Buffer, cache?: MaterialRenderCache): number[] {
  const facts = materialByteFacts(bytes, cache);
  return facts ? facts.starts ??= lineStarts(bytes) : lineStarts(bytes);
}

function materialValidUtf8(bytes: Buffer, cache?: MaterialRenderCache): boolean {
  const facts = materialByteFacts(bytes, cache);
  if (facts?.validUtf8 !== undefined) return facts.validUtf8;
  let valid = true;
  try { new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { valid = false; }
  if (facts) facts.validUtf8 = valid;
  return valid;
}

export function textFacts(bytes: Buffer): TextFacts {
  let characters = 0, controls = 0, nul = 0, replaced = 0;
  for (const character of bytes.toString("utf8")) {
    characters++;
    const code = character.codePointAt(0)!;
    if (code === 0) { nul++; controls++; }
    else if ((code < 0x20 && !TEXT_CONTROLS.has(code)) || (code >= 0x7f && code <= 0x9f)) controls++;
    else if (code === 0xfffd) replaced++;
  }
  let written = 0;
  // U+FFFD is three bytes in UTF-8 (EF BF BD); searched as a string, so that nothing runs when the module is loaded (FP-E05).
  for (let index = bytes.indexOf(REPLACEMENT_SYMBOL, 0, "utf8"); index >= 0; index = bytes.indexOf(REPLACEMENT_SYMBOL, index + 3, "utf8")) written++;
  return { characters, controls, nul, notUtf8: replaced - written };
}

/**
 * Why a file that was read is binary, or null when it is text (its type is then the one of its name). M9 (defect
 * F2): the text of a PDF whose mathematical glyphs came out as control characters, two of them NUL, was valid UTF-8,
 * listed as a text file and extracted as text, yet read_file showed it as hex because a single NUL made a file binary;
 * a single byte that was not UTF-8 did the same. Binary now means: a binary name; the start of a PDF, a zip or a tar
 * archive (their contents may be stored as plain text); or odd characters above one in ten, that is control characters
 * (tab, line feed, vertical tab, form feed, carriage return and escape do not count) together with sequences of bytes
 * that are not UTF-8 (UTF-16 text, zero-padded or compressed data). Text with fewer is text: each NUL is shown as
 * NUL_SYMBOL (a NUL never goes into a request) and each sequence that is not UTF-8 as REPLACEMENT_SYMBOL, and the
 * description of the file says so.
 */
export function binaryReason(relative: string, bytes: Buffer, cache?: MaterialRenderCache): string | null {
  if (fileTypeByName(relative) === "binary") return `its name ends in .${extensionOf(relative)}`;
  if (bytes.subarray(0, 5).toString("latin1") === "%PDF-") return "it starts as a PDF";
  if (bytes.subarray(0, 4).toString("latin1") === "PK\u0003\u0004") return "it is a zip archive";
  if (bytes.length >= 262 && bytes.subarray(257, 262).toString("latin1") === "ustar") return "it is a tar archive";
  const facts = materialTextFacts(bytes, cache);
  const odd = facts.controls + facts.notUtf8;
  if (odd * 10 > facts.characters) {
    const kind = !facts.notUtf8 ? "control characters" : !facts.controls ? "sequences of bytes that are not UTF-8" : "control characters and sequences of bytes that are not UTF-8";
    return `${kind} make up ${count(odd)} of its ${count(facts.characters)} characters, more than one in ten`;
  }
  return null;
}

/** The type of a file that was read: by name, and binary for the reasons of binaryReason. */
export function fileTypeOf(relative: string, bytes: Buffer): FileType {
  return binaryReason(relative, bytes) === null ? fileTypeByName(relative) : "binary";
}

/** Text of bytes as it goes into a request: UTF-8 (a sequence that is not UTF-8 shown as U+FFFD), each NUL character shown as NUL_SYMBOL. */
export function shownText(bytes: Buffer, cache?: MaterialRenderCache): string {
  const facts = materialByteFacts(bytes, cache);
  if (facts?.shown !== undefined) return facts.shown;
  const text = bytes.toString("utf8");
  const shown = text.includes("\u0000") ? text.replaceAll("\u0000", NUL_SYMBOL) : text;
  if (facts) facts.shown = shown;
  return shown;
}

/**
 * How the characters of a text that cannot go into a request as they are were shown, for its description ("1 NUL
 * character shown as ␀ (U+2400)", "2 sequences of bytes that are not UTF-8 shown as � (U+FFFD)"), or "" when it has none.
 */
export function shownCharactersText(facts: Pick<TextFacts, "nul" | "notUtf8">): string {
  return [
    facts.nul ? `${count(facts.nul)} NUL character${facts.nul === 1 ? "" : "s"} shown as ${NUL_SYMBOL} (U+2400)` : "",
    facts.notUtf8 ? `${count(facts.notUtf8)} sequence${facts.notUtf8 === 1 ? "" : "s"} of bytes that ${facts.notUtf8 === 1 ? "is" : "are"} not UTF-8 shown as ${REPLACEMENT_SYMBOL} (U+FFFD)` : "",
  ].filter(Boolean).join(", ");
}

/** Head and tail lines of data files and logs, and the hex bytes of binary heads and tails (presentation constants, docs/lightweight/runtime-defaults.md). */
export const EXCERPT = Object.freeze({ headLines: 40, tailLines: 40, lineBytes: 2000, binaryBytes: 64 });

export interface ByteRange { start: number; end: number }
export interface Excerpt {
  /** The text shown, with labelled begin and end lines for each block. */
  text: string;
  /** Byte ranges of the file whose bytes appear in the text, merged. */
  ranges: ByteRange[];
  /** The ranges cover the whole file. */
  complete: boolean;
  /** How the excerpt was chosen, for the listing. */
  description: string;
}

/** Start offset of every line (a line ends after "\n" or at the end of the file). */
export function lineStarts(bytes: Buffer): number[] {
  const starts = bytes.length ? [0] : [];
  for (let index = bytes.indexOf(10); index >= 0 && index + 1 < bytes.length; index = bytes.indexOf(10, index + 1)) starts.push(index + 1);
  return starts;
}

export function lineCount(bytes: Buffer, cache?: MaterialRenderCache): number { return materialLineStarts(bytes, cache).length; }

function mergeRanges(ranges: ByteRange[]): ByteRange[] {
  const merged: ByteRange[] = [];
  for (const range of [...ranges].sort((a, b) => a.start - b.start)) {
    const last = merged.at(-1);
    if (last && range.start <= last.end) last.end = Math.max(last.end, range.end);
    else if (range.end > range.start) merged.push({ ...range });
  }
  return merged;
}

const covers = (ranges: ByteRange[], size: number) => size === 0 || (ranges.length === 1 && ranges[0].start === 0 && ranges[0].end === size);

/** The largest prefix of at most max bytes that ends on a UTF-8 character boundary. */
function utf8Prefix(bytes: Buffer, max: number): number {
  let end = Math.min(max, bytes.length);
  while (end > 0 && end < bytes.length && (bytes[end] & 0xc0) === 0x80) end--;
  return end;
}

/** A block of lines [first, last] (0-based, inclusive), each cut at EXCERPT.lineBytes with a visible mark. */
function lineBlock(path: string, bytes: Buffer, starts: number[], first: number, last: number, cutLines: boolean): { text: string; ranges: ByteRange[] } {
  const ranges: ByteRange[] = [];
  let text = "";
  for (let line = first; line <= last; line++) {
    const start = starts[line];
    const end = line + 1 < starts.length ? starts[line + 1] : bytes.length;
    const content = bytes.subarray(start, end);
    const newline = content.at(-1) === 10 ? 1 : 0;
    const body = content.length - newline;
    if (cutLines && body > EXCERPT.lineBytes) {
      const kept = utf8Prefix(content, EXCERPT.lineBytes);
      ranges.push({ start, end: start + kept });
      text += `${shownText(content.subarray(0, kept))} [line ${line + 1} is cut here: ${body - kept} more bytes of it are not shown]\n`;
    } else {
      ranges.push({ start, end });
      text += shownText(content) + (newline ? "" : "\n");
    }
  }
  const byteStart = starts[first], byteEnd = ranges.at(-1)!.end;
  return { text: `----- begin lines ${first + 1}-${last + 1} of ${path} (bytes ${byteStart}-${byteEnd}) -----\n${text}----- end lines ${first + 1}-${last + 1} of ${path} -----`, ranges };
}

/** Head and tail lines of a data file or log; complete when they cover the file. */
export function lineExcerpt(path: string, bytes: Buffer, cache?: MaterialRenderCache): Excerpt {
  const starts = materialLineStarts(bytes, cache);
  const total = starts.length;
  if (total === 0) return { text: `(${path} is empty)`, ranges: [], complete: true, description: "empty file" };
  const blocks: { text: string; ranges: ByteRange[] }[] = [];
  if (total <= EXCERPT.headLines + EXCERPT.tailLines) blocks.push(lineBlock(path, bytes, starts, 0, total - 1, true));
  else {
    blocks.push(lineBlock(path, bytes, starts, 0, EXCERPT.headLines - 1, true));
    blocks.push(lineBlock(path, bytes, starts, total - EXCERPT.tailLines, total - 1, true));
  }
  const ranges = mergeRanges(blocks.flatMap(block => block.ranges));
  const complete = covers(ranges, bytes.length);
  const description = complete ? `complete: all ${total} lines`
    : total <= EXCERPT.headLines + EXCERPT.tailLines ? `all ${total} lines, with lines longer than ${EXCERPT.lineBytes} bytes cut where marked`
      : `head lines 1-${EXCERPT.headLines} and tail lines ${total - EXCERPT.tailLines + 1}-${total} of ${total}${ranges.length > 2 ? `, with lines longer than ${EXCERPT.lineBytes} bytes cut where marked` : ""}`;
  return { text: blocks.map(block => block.text).join("\n"), ranges, complete, description };
}

/** A declared line range [first, last] (1-based) of a text file; nothing past the end of the file. */
export function declaredRangeExcerpt(path: string, bytes: Buffer, range: LineRange, cache?: MaterialRenderCache): Excerpt | null {
  const starts = materialLineStarts(bytes, cache);
  const [first, last] = range.lines;
  if (first > starts.length) return null;
  const block = lineBlock(path, bytes, starts, first - 1, Math.min(last, starts.length) - 1, false);
  const ranges = mergeRanges(block.ranges);
  const complete = covers(ranges, bytes.length);
  return { text: block.text, ranges, complete, description: complete ? `complete: all ${starts.length} lines` : `lines ${first}-${Math.min(last, starts.length)} of ${starts.length}` };
}

/**
 * Flow 1.5.0 (M287 part B, F6; owner-approved scope 2026-10-29): the most lines a stage body's lead shows (presentation constant,
 * docs/lightweight/runtime-defaults.md section 1). The second "## " heading of a body must start within maxLines + 1 lines, or the
 * body goes complete; run-14's level-three bodies had it on lines 14-41, and the stage bodies of the validation runs on lines 7-56
 * (one on line 127; some have none).
 */
export const LEAD_EXCERPT = Object.freeze({ maxLines: 80 });
/** An ATX heading of level two at the top level (CommonMark: at most three spaces of indentation, then "##" and a space, a tab or the end). */
const LEVEL_TWO_HEADING = /^ {0,3}##(?:[ \t]|$)/;
/** The opening of fenced code: three or more backticks or tildes after at most three spaces; a backtick fence's info string has no backtick. */
const FENCE_OPENING = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const FENCE_CLOSING = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;

/**
 * Flow 1.5.0 (F6): the number of lines of a body's lead: the lines before its second top-level "## " heading outside fenced code
 * (a fence closes with the same character, at least as many, and nothing else on the line; an unclosed fence runs to the end), or
 * null when that heading does not start within LEAD_EXCERPT.maxLines + 1 lines. Structure only: never a keyword, never a byte count.
 */
export function leadLineCount(bytes: Buffer, cache?: MaterialRenderCache): number | null {
  const facts = materialByteFacts(bytes, cache);
  if (facts?.lead !== undefined) return facts.lead;
  const starts = materialLineStarts(bytes, cache);
  let fence: { mark: string; length: number } | null = null, headings = 0, lead: number | null = null;
  for (let line = 0; line < starts.length && line <= LEAD_EXCERPT.maxLines; line++) {
    const text = bytes.toString("utf8", starts[line], line + 1 < starts.length ? starts[line + 1] : bytes.length).replace(/\r?\n$|\r$/, "");
    if (fence) {
      const closing = FENCE_CLOSING.exec(text);
      if (closing && closing[1][0] === fence.mark && closing[1].length >= fence.length) fence = null;
      continue;
    }
    const opening = FENCE_OPENING.exec(text);
    if (opening && !(opening[1][0] === "`" && opening[2].includes("`"))) { fence = { mark: opening[1][0], length: opening[1].length }; continue; }
    if (LEVEL_TWO_HEADING.test(text) && ++headings === 2) { lead = line; break; }
  }
  if (facts) facts.lead = lead;
  return lead;
}

/** Flow 1.5.0 (F6): a body's lead as a labelled line range (never complete: a heading follows it), or null when it has none (leadLineCount). */
export function leadExcerpt(path: string, bytes: Buffer, cache?: MaterialRenderCache): Excerpt | null {
  const lines = leadLineCount(bytes, cache);
  if (lines === null) return null;
  const starts = materialLineStarts(bytes, cache);
  const block = lineBlock(path, bytes, starts, 0, lines - 1, false);
  return { text: block.text, ranges: mergeRanges(block.ranges), complete: false, description: `the lead, lines 1-${lines} of ${starts.length}` };
}

const hex = (bytes: Buffer) => bytes.toString("hex").replace(/(..)(?!$)/g, "$1 ");

/** A binary file: its head and tail bytes in hex, labelled. */
export function binaryExcerpt(path: string, bytes: Buffer): Excerpt {
  const size = bytes.length;
  const head = { start: 0, end: Math.min(EXCERPT.binaryBytes, size) };
  const tail = { start: Math.max(head.end, size - EXCERPT.binaryBytes), end: size };
  const ranges = mergeRanges([head, tail]);
  const lines = ranges.map(range => `bytes ${range.start}-${range.end} of ${path} (hex): ${hex(bytes.subarray(range.start, range.end))}`);
  const complete = covers(ranges, size);
  return { text: lines.join("\n"), ranges, complete, description: complete ? `complete as hex (${size} bytes)` : `hex of bytes ${head.start}-${head.end} and ${tail.start}-${tail.end} of ${size}` };
}

// ---------------------------------------------------------------- gathered items and decisions

/**
 * user_file (M5): a file the user added to the task (run/files.jsonl). M7: source_file (retrieved or extracted
 * by a tool), model_file (written by write_file), program_file (program output, M11a). Registered files go at
 * level three by path, and task sources at level two where the definition names them.
 */
export type MaterialRole = "previous_stage_body" | "previous_stage_file" | "stage_material" | "manuscript_file" | "other_material" | "user_file"
  | "source_file" | "model_file" | "program_file" | "records_summary"
  // M11a review fix, batch 2 (part "programs"): the script a program run ran, and its standard output or standard error.
  | "program_source" | "program_log"
  // M12a part A (decision D4): a run's receipt (or, for a record written before receipts, the record by path).
  | "program_receipt";

export interface MaterialFile {
  path: string;
  /** Bytes read; null when the file is only listed by path, or could not be read after continue_with_limitation. */
  bytes: Buffer | null;
  /** Size in bytes when known. */
  size: number | null;
  /** Why the file could not be read (continue_with_limitation) or found (a file looked up by path only). */
  unavailable: string | null;
  fileType: FileType;
  /** The file was only looked up by path (its size), never read: it goes by path, and one not found is listed as such. */
  byPathOnly?: boolean;
}

export interface MaterialItem {
  key: string;
  level: 2 | 3;
  role: MaterialRole;
  /** Readable origin, e.g. "Stage 03 Source Formula Ledger (source_formula_ledger), body". */
  label: string;
  file: MaterialFile;
  provide: Provide;
  shrinkTo: LineRange | null;
  /** Level three listing: every delivered file not named by the spec, by path, never read. */
  listed: boolean;
  /**
   * M12a part A: the program run (execution id) an item of the part "programs" belongs to; its bytes are that run's. A script file
   * of the working directory names a run only when that run started from its bytes as they are now (part A review, finding 3).
   */
  execution?: string;
  /** Internal compact output presentation: original small nonbinary bytes, not a scientific summary or claim. */
  compactOutput?: boolean;
  /** Mechanical source-part facts only; never scientific status or serialized response fields. */
  stageBody?: boolean;
  programStderr?: boolean;
}

/** Shared nonblocking request residency for outputs and compact level-two program files; never a scientific or capacity gate. */
export const COMPACT_OUTPUT_RESIDENCY = Object.freeze({ itemBytes: 16 * 1024, totalBytes: 64 * 1024 });

/**
 * Keep compact original results of the directly reviewed runs whole, without adding a reading round.
 * The request collector remains responsible for execution/byte provenance; rendering neither verifies
 * a run nor parses scientific content. Existing outputs-part residency is reserved first, even when
 * those items appear after programs. Source code retains its existing complete presentation outside
 * this pool. Larger, binary, unowned and excess files keep their ordinary labelled excerpts/paths.
 * Flags are derived on fresh view objects: original identities, bytes, labels and SHA ledgers do not change.
 */
function compactProgramEvidenceItems(items: readonly MaterialItem[], full: (item: MaterialItem) => boolean = () => true, cache?: MaterialRenderCache): MaterialItem[] {
  let resident = items.reduce((total, item) => total + (item.compactOutput && !item.listed && !item.file.byPathOnly
    && item.file.unavailable === null && item.file.bytes && item.file.fileType !== "binary" && full(item) ? item.file.bytes.length : 0), 0);
  return items.map(item => {
    const { file } = item;
    if (item.compactOutput || item.level !== 2 || item.role !== "program_file" || typeof item.execution !== "string" || !item.execution.length
      || item.listed || file.byPathOnly || file.unavailable !== null || !file.bytes || file.size !== file.bytes.length
      || file.fileType === "binary" || isSourceLanguageFile(file.path) || !full(item)
      || file.bytes.length > COMPACT_OUTPUT_RESIDENCY.itemBytes || resident + file.bytes.length > COMPACT_OUTPUT_RESIDENCY.totalBytes
      || binaryReason(file.path, file.bytes, cache) !== null) return item;
    resident += file.bytes.length;
    return { ...item, compactOutput: true };
  });
}

export const stageTitle = (stageId: StageId) => `Stage ${String(stageIndex(stageId) + 1).padStart(2, "0")} ${stageLabel(stageId)} (${stageId})`;

/** One revision-record segment: a registered entry (or kept copy) as a byte range of a record file. */
export interface RevisionSegment { path: string; start: number; end: number; stageId: StageId | null; kind: string; source?: string }

/**
 * The revision record split into its registered segments, in the order they were registered. The
 * segments of a file tile exactly the range revisionMaterial sends for it; a kept copy of a file
 * edited outside the engine is one segment.
 */
export function revisionSegments(index: readonly RevisionIndexEntry[]): RevisionSegment[] {
  const segments: (RevisionSegment & { order: number })[] = [];
  for (const file of revisionMaterial(index)) {
    if (file.source) {
      // A kept copy of a file edited outside the engine: registered when the edit was found.
      let order = -1;
      for (const [position, entry] of index.entries()) if (entry.kind === "external_edit" && entry.path === file.path) order = position;
      segments.push({ path: file.path, start: file.start, end: file.end, stageId: null, kind: "external_edit", source: file.source, order });
      continue;
    }
    const entries = index.filter(entry => entry.path === file.path && entry.kind !== "external_edit" && entry.start < file.end && entry.end > entry.start);
    const boundaries = [...new Set([file.start, ...entries.map(entry => Math.max(file.start, entry.start)), file.end])].sort((a, b) => a - b);
    let previousOrder = -1;
    for (let position = 0; position + 1 < boundaries.length; position++) {
      const start = boundaries[position], end = boundaries[position + 1];
      const entry = entries.find(item => item.start === start) ?? entries.find(item => item.start < start && item.end > start);
      // Bytes no index entry starts (never written by this engine) keep their place after the segment before them.
      const order = entry ? index.indexOf(entry) : previousOrder + 0.5;
      previousOrder = order;
      segments.push({ path: file.path, start, end, stageId: entry?.stageId ?? null, kind: entry?.kind ?? "unregistered", order });
    }
  }
  return segments.sort((a, b) => a.order - b.order).map(({ order: _order, ...segment }) => { void _order; return segment; });
}

/** How one material is provided in a request ("lead": flow 1.5.0, F6, a stage body's lead; Provide). */
export type Decision = "full" | "path" | "lead" | LineRange;

const SHAPE_ORDER: readonly RequestShape[] = ["full", "reduced", "paths"];
export const shapeAtLeast = (shape: RequestShape, floor: RequestShape) => SHAPE_ORDER.indexOf(shape) >= SHAPE_ORDER.indexOf(floor);

/** One step of the shrink ladder, in charter order (tool: the saved output of a tool operation of this stage, M7). */
export type LadderAction = { kind: "level3"; key: string } | { kind: "revision"; segment: number } | { kind: "level2"; key: string } | { kind: "tool"; key: string };
export const actionId = (action: LadderAction) => (action.kind === "revision" ? `revision:${action.segment}` : `${action.kind}:${action.key}`);

export interface DecisionInput {
  shape: RequestShape;
  /** Level two may go by path only when this request offers a tool that reads task files (charter 5); a wrap-up keeps it complete. */
  readTool: boolean;
  /** Steps applied beyond the shape by the declared-limit walk (action ids). */
  extra: ReadonlySet<string>;
  revisionCount: number;
  /** Saved tool outputs still eligible to change: by path with a reader, or historical excerpts without one. */
  toolOutputs?: number;
}

/** The decision for a level-two or level-three item. */
export function decideItem(item: MaterialItem, input: DecisionInput): Decision {
  if (item.listed) return "path";
  if (item.level === 2) return input.readTool && (input.shape === "paths" || input.extra.has(actionId({ kind: "level2", key: item.key }))) ? "path" : "full";
  if (item.provide === "path") return "path";
  const shrunk = shapeAtLeast(input.shape, "reduced") || input.extra.has(actionId({ kind: "level3", key: item.key }));
  // Flow 1.5.0 (M287 part B, F6): the rest of a lead is read with a tool that reads task files; a request without one (a wrap-up,
  // or tools that cannot read a file) gives the body complete, as before. On the ladder a lead goes by path, as a full body does.
  if (!shrunk) return item.provide === "lead" && !input.readTool ? "full" : item.provide;
  return item.provide === "full" && item.shrinkTo ? item.shrinkTo : "path";
}

/** Whether a revision segment goes by path: older segments on the ladder; the newest always stays. */
export function decideRevisionSegment(segment: number, input: DecisionInput): "full" | "path" {
  if (segment >= input.revisionCount - 1) return "full";
  return shapeAtLeast(input.shape, "reduced") || input.extra.has(actionId({ kind: "revision", segment })) ? "path" : "full";
}

/**
 * The level-two items in the order the ladder takes them (M13a part A, decision D7; charter 5 fixes only that level two may go by
 * path): the records summary first (a guide to records the request names anyway), the files of the current manuscript last (the
 * object a manuscript stage works on), the previous stage's body just before them. Auxiliary stdout
 * precedes ordinary materials; outputs, stderr and receipts precede source text and explicitly
 * gathered stage bodies. Inside useful groups the largest rendered text/listing delta goes first;
 * no-benefit ordinary items follow useful groups stably. This uses role/type/source-part facts,
 * not source-file size, scientific content or success status.
 * No item becomes permanently resident: the paths shape can still release all of them, and a no-reader request keeps them full.
 */
export function levelTwoLadderOrder(items: readonly MaterialItem[], shrinkReason: string | null = null, input?: DecisionInput, cache?: MaterialRenderCache): MaterialItem[] {
  const presentations = new Map(compactProgramEvidenceItems(items, input ? item => decideItem(item, input) === "full" : undefined, cache).map(item => [item.key, item]));
  const levelTwo = items.filter(item => item.level === 2);
  const priority = (item: MaterialItem) => item.role === "records_summary" ? 0
    : item.role === "program_log" && !item.programStderr ? 1
      : item.role === "manuscript_file" ? 7
        : item.role === "previous_stage_body" ? 6
          : item.stageBody ? 5
            : item.role === "program_source" || (item.file.fileType === "text" && isSourceLanguageFile(item.file.path)) ? 4
              : item.role === "program_receipt" || item.programStderr || item.role === "program_file" ? 3 : 2;
  const byRenderedSpace = levelTwo
    .map((item, order) => {
      const before = renderItem(presentations.get(item.key)!, item.listed ? "path" : "full", null, cache);
      const after = renderItem(item, "path", shrinkReason, cache);
      const size = (rendered: RenderedItem) => Buffer.byteLength(rendered.text, "utf8") + Buffer.byteLength(rendered.listing ?? "", "utf8");
      const releasedBytes = size(before) - size(after);
      const group = priority(item);
      // Missing/already-listed/no-benefit ordinary material cannot free capacity. Leave those
      // stable at the end of ordinary groups, without taking residency from real evidence.
      return { item, order, priority: group > 0 && group < 6 && releasedBytes <= 0 ? 5.5 : group, releasedBytes };
    }).sort((a, b) => a.priority - b.priority || (a.priority === 0 || a.priority >= 6 ? 0 : b.releasedBytes - a.releasedBytes) || a.order - b.order).map(({ item }) => item);
  return byRenderedSpace;
}

/**
 * The ladder steps after a base shape, in charter order, as far as the ladder of the flow definition
 * reaches: level three items, then older revision segments (oldest first), then level two items when
 * the request offers a tool that reads task files (levelTwoLadderOrder), then eligible saved tool outputs.
 * Without a reader, only historical outputs that have a partial mechanical excerpt are eligible.
 * Steps the base shape already implies are left out.
 */
export function ladderActionsAfter(base: RequestShape, ladder: readonly RequestShape[], items: readonly MaterialItem[], revisionCount: number, readTool: boolean,
  toolOutputs: readonly string[] = [], levelTwoShrinkReason: string | null = null, cache?: MaterialRenderCache): LadderAction[] {
  const reach = ladder.reduce<RequestShape>((top, shape) => (SHAPE_ORDER.indexOf(shape) > SHAPE_ORDER.indexOf(top) ? shape : top), "full");
  const actions: LadderAction[] = [];
  if (!shapeAtLeast(base, "reduced") && shapeAtLeast(reach, "reduced")) {
    for (const item of items) if (item.level === 3 && !item.listed && item.provide !== "path") actions.push({ kind: "level3", key: item.key });
    for (let segment = 0; segment < revisionCount - 1; segment++) actions.push({ kind: "revision", segment });
  }
  if (!shapeAtLeast(base, "paths") && shapeAtLeast(reach, "paths")) {
    if (readTool) for (const item of levelTwoLadderOrder(items, levelTwoShrinkReason,
      { shape: base, readTool, extra: new Set(), revisionCount }, cache)) actions.push({ kind: "level2", key: item.key });
    for (const key of toolOutputs) actions.push({ kind: "tool", key });
  }
  return actions;
}

/** The shape an action belongs to. */
export const actionShape = (action: LadderAction): RequestShape => (action.kind === "level2" || action.kind === "tool" ? "paths" : "reduced");

/**
 * Whether sending a request at another shape would change how any of its materials is provided: a
 * shape of the ladder that changes nothing is skipped rather than sent again (charter 5, 7.1).
 * Provision is compared as rendered (delivery and ranges), so a declared range that covers the whole
 * file counts as no change.
 */
export function shapeChangesMaterials(items: readonly MaterialItem[], revisionCount: number, base: DecisionInput, to: RequestShape, cache?: MaterialRenderCache): boolean {
  const next: DecisionInput = { ...base, shape: to };
  const beforeItems = compactProgramEvidenceItems(items, item => decideItem(item, base) === "full", cache);
  const afterItems = compactProgramEvidenceItems(items, item => decideItem(item, next) === "full", cache);
  for (const [index, item] of items.entries()) {
    const before = renderItem(beforeItems[index], decideItem(item, base), null, cache);
    const after = renderItem(afterItems[index], decideItem(item, next), null, cache);
    if (before.delivery !== after.delivery || JSON.stringify(before.ranges ?? null) !== JSON.stringify(after.ranges ?? null)) return true;
  }
  for (let segment = 0; segment < revisionCount; segment++) if (decideRevisionSegment(segment, base) !== decideRevisionSegment(segment, next)) return true;
  // The caller counts only outputs whose provision has not already changed (including walk steps).
  if ((base.toolOutputs ?? 0) > 0 && !shapeAtLeast(base.shape, "paths") && shapeAtLeast(to, "paths")) return true;
  return false;
}

// ---------------------------------------------------------------- program runs (part "programs")

/**
 * The program runs a stage source's part "programs" names: runs the model requested (execution records with an operation of
 * this stage whose call is one of the calls of the stage's delivery) that started a process, in the order they were registered.
 * A run that never started has no output to show (the records summary lists it); a run the user requested belongs to no call.
 */
export function stageProgramRuns(records: readonly ProgramRunRecord[], stageId: StageId, callIds: readonly string[]): ProgramRunRecord[] {
  const calls = new Set(callIds);
  return records.filter(record => record.requestedBy === "model" && record.operation?.stageId === stageId && typeof record.operation.callId === "string"
    && calls.has(record.operation.callId) && typeof record.launchedAt === "string")
    .sort((a, b) => a.registeredAt.localeCompare(b.registeredAt) || a.execId.localeCompare(b.execId));
}

/** A program run in words, from its record: "program run <execId> (<entrypoint> <args>; <status>, exit code 0, 1.2 s; record <path>)". */
export function programRunText(run: ProgramRunRecord): string {
  const ran = `${run.entrypoint}${run.args.length ? ` ${JSON.stringify(run.args)}` : ""}`;
  const exit = run.exitCode !== null ? `exit code ${run.exitCode}` : run.exitSignal ? `ended by signal ${run.exitSignal}` : "no exit code";
  const time = run.launchedAt && run.endedAt ? `${((Date.parse(run.endedAt) - Date.parse(run.launchedAt)) / 1000).toFixed(1)} s` : "no end time";
  return `program run ${run.execId} (${ran}; ${run.status}, ${exit}, ${time}; record ${executionPaths(run.execId).record})`;
}

const runIds = (items: readonly ProgramRunRecord[]) => items.map(run => run.execId).join(", ");
const runShas = (items: readonly ProgramRunRecord[]) => [...new Set(items.map(run => run.entrypointSha256!.slice(0, 16)))].join(", ");

/**
 * The label of the script file some runs ran, as it is now, from the sha256 each record kept of the bytes it started from and the
 * sha256 of the file now (null: not read, because the file is not on disk or could not be read): the bytes they started from; or the
 * file as it is now, naming the runs that started from other bytes: those with a copy (M12a part A: given separately,
 * programScriptCopyLabel), those recorded before copies were kept (decision D7, BEFORE_COPIES: no claim that the bytes are lost,
 * since write_file keeps the versions it replaced), and those whose record does not say; for a file not read, the sha256 the runs
 * started from (nothing is said of the file).
 */
export function programScriptLabel(title: string, runs: readonly ProgramRunRecord[], currentSha256: string | null): string {
  const known = runs.filter(run => typeof run.entrypointSha256 === "string");
  const unknown = runs.filter(run => typeof run.entrypointSha256 !== "string");
  const other = known.filter(run => run.entrypointSha256 !== currentSha256);
  const copied = other.filter(run => run.entrypointCopy), uncopied = other.filter(run => !run.entrypointCopy);
  const from = (items: readonly ProgramRunRecord[]) => (currentSha256 === null ? `bytes with sha256 ${runShas(items)}` : `other bytes (sha256 ${runShas(items)})`);
  const clauses = [
    uncopied.length ? `${runIds(uncopied)} started from ${from(uncopied)}, ${BEFORE_COPIES}` : "",
    copied.length ? `${runIds(copied)} started from ${from(copied)}, given as the copy kept when ${copied.length === 1 ? "it" : "they"} started` : "",
    unknown.length ? `the record${unknown.length === 1 ? "" : "s"} of ${runIds(unknown)} ${unknown.length === 1 ? "does" : "do"} not say which bytes ${unknown.length === 1 ? "it" : "they"} started from` : "",
  ];
  let state: string;
  if (currentSha256 === null) state = clauses.filter(Boolean).join("; ");
  else {
    const same = known.filter(run => run.entrypointSha256 === currentSha256);
    if (!unknown.length && !other.length) state = `the bytes ${runs.length === 1 ? "this run" : "these runs"} started from`;
    else state = ["the file as it is now", same.length ? `${runIds(same)} started from these bytes` : "", ...clauses].filter(Boolean).join("; ");
  }
  return `${title}, program script run as ${runIds(runs)} (${state})`;
}

/**
 * M12a part A (decision D5): the label of the copy of a script that some runs kept when they started (the same bytes: one copy is
 * given for them), while the script file has other bytes now (currentSha256), is gone (null) or, part A review (finding 1), could
 * not be read now (null with unread: nothing is claimed of its bytes).
 */
export function programScriptCopyLabel(title: string, runs: readonly ProgramRunRecord[], currentSha256: string | null, unread = false): string {
  const entrypoint = runs[0].entrypoint;
  return `${title}, copy of the program script ${entrypoint} kept when ${runIds(runs)} started (the bytes ${runs.length === 1 ? "this run" : "these runs"} started from, sha256 ${runShas(runs)}; `
    + `${entrypoint} ${currentSha256 !== null ? "has other bytes now" : unread ? "could not be read now" : "is not on disk now"})`;
}

/**
 * What is known now of a file a run registered that is not given as the file itself (M12a part A review, finding 1: a label says
 * only what is true): absent, the file is not on disk; changed, its bytes were read now and are not the run's; unreadable, it is
 * there but could not be read; unused, this run's registration of it is no longer in use (replaced by a later registration or
 * marked unused); registry_unknown, the file registry could not be read, so whether that registration is in use is not known.
 */
export type ProgramOutputState = "absent" | "changed" | "unreadable" | "unused" | "registry_unknown";
const outputStateText = (state: ProgramOutputState, subject: string): string => {
  switch (state) {
    case "absent": return `${subject} does not exist now`;
    case "changed": return `${subject} does not hold them now`;
    case "unreadable": return `${subject} could not be read now`;
    case "unused": return "its registration by this run is no longer in use";
    case "registry_unknown": return "the file registry could not be read now, so whether its registration by this run is in use is not known";
  }
};

/**
 * M12a part A (decision D3): the label of a file a run wrote and registered, given at the level of its source: the file itself while
 * it holds the bytes the run left, or the copy the run kept of them; states (part A review, finding 1) say what is known of the file
 * now, never more (a copy's label says that the file does not hold the bytes only when they were read and differ, or it is gone).
 */
export function programOutputLabel(title: string, run: ProgramRunRecord, path: string, copy: boolean, states: readonly ProgramOutputState[] = []): string {
  const now = states.map(state => `; ${outputStateText(state, path)}`).join("");
  return copy
    ? `${title}, copy of ${path} kept by program run ${run.execId} (the bytes the run left in it${now})`
    : `${title}, file written by program run ${run.execId} (the bytes the run left in it${now})`;
}

/**
 * M12a part A (decision D4): the label of a run's receipt, or for a record written before receipts (receipt null) of its execution
 * record listed by path, naming the files the run registered whose bytes are given neither as the file nor as a copy (lost), each
 * with what is known of it now (part A review, finding 1). M12a review (finding 15): a record listed by path is said to be one written
 * before receipts only when it is one; held: the run is given from the final record the executor holds because it could not be
 * written yet (its record on disk has no end and it has no receipt yet); a record of this build (it kept a copy of its script) that
 * has no end says only that its final record is not written yet.
 */
export function programReceiptLabel(title: string, run: ProgramRunRecord, receipt: boolean, lost: readonly { path: string; states: readonly ProgramOutputState[] }[], held = false): string {
  // Its record names no copy; whether write_file kept the bytes it replaced is said by write_file's own record (decision D7: no claim that they are lost).
  const files = lost.length
    ? `; its record names no copy of the bytes it left in ${lost.map(item => `${item.path} (${item.states.map(state => outputStateText(state, "the file")).join("; ")})`).join(", ")}`
      + "; write_file keeps the versions it replaced under history/working/" : "";
  if (receipt) return `${title}, receipt of ${programRunText(run)}: what the run produced, written by the application when it ended${files}`;
  if (held) return `${title}, execution record of ${programRunText(run)} (the end of the run could not be written to this record yet, nor its receipt; what is given of `
    + `this run here is from its final record as the application holds it, which is written to this record, with the receipt, once the record can be written${files})`;
  if (run.entrypointCopy && (run.status === "starting" || run.status === "running"))
    return `${title}, execution record of ${programRunText(run)} (its final record is not written yet, so what the run produced is not known from it here${files})`;
  return `${title}, execution record of ${programRunText(run)} (recorded before receipts were written; its facts are in the headings above${files})`;
}

/** M12a part A: the label of a file a run created or changed that it did not register (listed by path, with why). */
export function programUnregisteredLabel(title: string, run: ProgramRunRecord, file: { note?: string; sameAs?: { origin: string; recordPath?: string } }): string {
  return `${title}, file program run ${run.execId} created or changed, not registered as its output: ${file.sameAs
    ? `its bytes are those it is registered with as ${file.sameAs.origin}${file.sameAs.recordPath ? ` by ${file.sameAs.recordPath}` : ""}` : file.note ?? "its registration is not written yet"}`;
}

// ---------------------------------------------------------------- rendering

export interface RenderedItem {
  text: string;
  delivery: "provided" | "partial" | "path_only" | "missing";
  ranges?: ByteRange[];
  /** A line for the listing of materials not provided complete; null when provided complete. */
  listing: string | null;
  /** Explicit same-request reference; its ledger remains path_only, never inferred reading. */
  note?: string;
}

export const sha256 = (bytes: Buffer | string, cache?: MaterialRenderCache): string => {
  const facts = typeof bytes === "string" ? undefined : materialByteFacts(bytes, cache);
  if (facts?.digest !== undefined) return facts.digest;
  const digest = createHash("sha256").update(bytes).digest("hex");
  if (facts) facts.digest = digest;
  return digest;
};
const count = (value: number) => value.toLocaleString("en-US");

function describeFile(file: MaterialFile, cache?: MaterialRenderCache): string {
  const facts = [`${file.fileType} file`];
  if (file.size !== null) facts.push(`${count(file.size)} bytes`);
  if (file.bytes && file.fileType !== "binary") facts.push(`${count(materialLineStarts(file.bytes, cache).length)} lines`);
  // A NUL or a sequence of bytes that is not UTF-8 in a text file is shown as a symbol (M9, F2), and its description says so.
  const shown = file.bytes && file.fileType !== "binary" ? shownCharactersText(materialTextFacts(file.bytes, cache)) : "";
  if (shown) facts.push(shown);
  return facts.join(", ");
}

/** Renders one item under its decision. reason says why an item is not complete when the ladder shrank it. */
export function renderItem(item: MaterialItem, decision: Decision, shrinkReason: string | null, cache?: MaterialRenderCache): RenderedItem {
  const { file } = item;
  const heading = `### ${item.label}: ${file.path}`;
  if (file.unavailable !== null && !item.listed && !file.byPathOnly)
    return { text: `${heading}\n\nNot available: ${file.path} could not be read, and this request is sent without it.`, delivery: "missing", listing: null };
  const where = item.level === 2 ? "level two" : "level three";
  if (decision === "path") {
    const why = item.listed ? "listed by path" : shrinkReason && decisionShrunk(item, decision) ? `by path (${shrinkReason})` : "by path (as the flow definition gives it)";
    const facts = file.unavailable !== null ? `not found on disk: ${file.unavailable}` : describeFile(file, cache);
    return { text: "", delivery: "path_only", listing: `- ${file.path} (${item.label}; ${where}, ${why}; ${facts})` };
  }
  const bytes = file.bytes!;
  // Nonsource text a program wrote goes as head and tail. Source-language text goes complete;
  // registration/ownership labels do not thereby certify a module was imported or executed.
  const programText = file.fileType === "text" && item.role === "program_file" && !isSourceLanguageFile(file.path);
  // Flow 1.5.0 (F6): a lead of a text body; a body without one (no second heading within the cap) or not text goes as "full".
  const lead = decision === "lead" && file.fileType === "text" ? leadExcerpt(file.path, bytes, cache) : null;
  let excerpt: Excerpt | null = null;
  if (lead) excerpt = lead;
  else if (typeof decision === "object") excerpt = file.fileType === "binary" ? binaryExcerpt(file.path, bytes) : declaredRangeExcerpt(file.path, bytes, decision, cache);
  else if (!item.compactOutput && (file.fileType === "data" || file.fileType === "log" || programText)) excerpt = lineExcerpt(file.path, bytes, cache);
  else if (file.fileType === "binary") excerpt = binaryExcerpt(file.path, bytes);
  if (excerpt === null && typeof decision === "object") {
    // The declared range starts after the end of the file: nothing of it is shown.
    return { text: "", delivery: "path_only", listing: `- ${file.path} (${item.label}; ${where}; the declared lines ${decision.lines[0]}-${decision.lines[1]} lie past the end of the file, so it goes by path; ${describeFile(file, cache)})` };
  }
  if (excerpt === null || excerpt.complete) {
    const text = excerpt ? excerpt.text : `----- begin ${file.path} -----\n${shownText(bytes, cache)}${bytes.length && bytes.at(-1) !== 10 ? "\n" : ""}----- end ${file.path} -----`;
    return { text: `${heading} (${describeFile(file, cache)}; complete)\n\n${text}`, delivery: "provided", listing: null };
  }
  // "because of the declared line range" (M9, F14: the sentence lacked "of").
  // Flow 1.5.0 (F6): a lead says why and where the rest is (its lines in this file, which the listing line names first).
  const why = lead ? `the flow definition gives the lead of this body (its lines before its second "## " heading outside fenced code, at most ${LEAD_EXCERPT.maxLines} lines); `
      + `the rest, lines ${leadLineCount(bytes, cache)! + 1}-${materialLineStarts(bytes, cache).length}, is in this file`
    : typeof decision === "object"
      ? (shrinkReason && decisionShrunk(item, decision) ? `of the declared line range (${shrinkReason})` : "of the declared line range of the flow definition")
      : programText ? "a text file a program wrote goes as head and tail" : `a ${file.fileType} file goes as head and tail`;
  return {
    text: `${heading} (${describeFile(file, cache)}; ${excerpt.description})\n\n${excerpt.text}`,
    delivery: "partial", ranges: excerpt.ranges,
    listing: `- ${file.path} (${item.label}; ${where}; shown above: ${excerpt.description}, because ${why}; ${describeFile(file, cache)})`,
  };
}

/**
 * Same-request presentation only. Each original identity remains an inventory entry; an alias is
 * explicitly path_only, even though compatible identical full bytes are carried under another
 * identity. Nothing here changes acquisition, reading, execution ownership or scientific status.
 * Recompute after every ladder action: a path/partial/missing item can never be the canonical.
 */
export function renderMaterialItems(items: readonly MaterialItem[], input: DecisionInput,
  reasonFor: (id: string) => string, ladderReason: string | null = null, cache?: MaterialRenderCache): ReadonlyMap<string, RenderedItem> {
  items = compactProgramEvidenceItems(items, item => decideItem(item, input) === "full", cache);
  const rendered = new Map(items.map(item => [item.key, renderItem(item, decideItem(item, input), reasonFor(`level${item.level}:${item.key}`), cache)]));
  // Preserve every original full level-two identity in a wrap-up/no-reader request. A same-byte
  // reference would still be path_only in its ledger, so do not substitute it for that protection.
  if (!input.readTool) return rendered;
  const sourceRoles = new Set<MaterialRole>(["previous_stage_file", "stage_material", "program_source", "program_file"]);
  const groups = new Map<string, MaterialItem[]>();
  for (const item of items) {
    const { file } = item;
    // Flow 1.5.0 (F6): a lead given complete (its body has no second heading within the cap) is a complete identity as "full" is.
    const decision = decideItem(item, input);
    if (item.listed || file.byPathOnly || file.unavailable !== null || !file.bytes || file.size !== file.bytes.length || file.fileType === "binary"
      || (decision !== "full" && decision !== "lead") || rendered.get(item.key)?.delivery !== "provided") continue;
    // Invalid UTF-8 still has the ordinary labelled rendering; do not claim shared verbatim text.
    if (!materialValidUtf8(file.bytes, cache)) continue;
    // Task-source text can share payload, never origin or reading/execution identity.
    // Keep it separate from the existing program-source family and from other levels.
    const family = file.fileType === "text" && (item.role === "user_file" || item.role === "source_file") && !item.stageBody && !item.programStderr
      ? "task-source-text" : file.fileType === "text" && sourceRoles.has(item.role) && !item.stageBody && isSourceLanguageFile(file.path)
      ? `source-content:${extensionOf(file.path)}` : `role:${item.role}`;
    const identity = `${item.level}\0${file.fileType}\0${family}\0${Boolean(item.stageBody)}\0${Boolean(item.programStderr)}\0${file.bytes.length}\0${sha256(file.bytes, cache)}`;
    const group = groups.get(identity) ?? [];
    group.push(item); groups.set(identity, group);
  }
  const duplicates = [...groups.values()].filter(group => group.length > 1);
  if (!duplicates.length) return rendered;
  const ranks = new Map(levelTwoLadderOrder(items, ladderReason, input, cache).map((item, index) => [item.key, index]));
  for (const group of duplicates) {
    // Put the shared payload on the last compatible full identity to be released. Removing an
    // earlier alias then cannot merely move the same payload and falsely claim a large saving.
    const ordered = [...group].sort((a, b) => (a.level === 2 ? (ranks.get(a.key) ?? -1) - (ranks.get(b.key) ?? -1)
      : items.indexOf(a) - items.indexOf(b)));
    const canonical = ordered.at(-1)!;
    const bytes = canonical.file.bytes!;
    const digest = sha256(bytes, cache);
    for (const item of ordered.slice(0, -1)) {
      if (!item.file.bytes!.equals(bytes)) continue; // SHA and size are necessary, not sufficient.
      const note = `same-request compatible identical full bytes carried once at ${canonical.file.path}; SHA256 ${digest}; identity reference only, not a claim this path was supplied or read, or that execution provenance transfers`;
      const text = `### ${item.label}: ${item.file.path}\n\nIdentity reference only: ${note}. Original ${bytes.length} bytes; original provenance and execution identity remain separate.`;
      const listing = `- ${item.file.path} (${item.label}; level ${item.level === 2 ? "two" : "three"}; path reference to ${canonical.file.path}, SHA256 ${digest}; original ${bytes.length} bytes; ${note})`;
      const original = rendered.get(item.key)!;
      const size = (value: RenderedItem) => Buffer.byteLength(value.text) + Buffer.byteLength(value.listing ?? "");
      const alias: RenderedItem = { text, delivery: "path_only", listing, note };
      if (size(alias) < size(original)) rendered.set(item.key, alias);
    }
  }
  return rendered;
}

/** Whether a decision differs from the item's normal provision (the ladder changed it). */
export function decisionShrunk(item: MaterialItem, decision: Decision): boolean {
  if (item.listed) return false;
  if (item.level === 2) return decision !== "full";
  // Flow 1.5.0 (F6): a lead given complete because the request offers no tool that reads task files is not a shrink.
  if (item.provide === "lead" && decision === "full") return false;
  return JSON.stringify(decision) !== JSON.stringify(item.provide);
}

/** The definition's shrink ladder (runtime defaults); the first shape is always full. */
export const DEFINITION_SHRINK_LADDER: readonly RequestShape[] = Object.freeze([...LIGHTWEIGHT_FLOW.runtimeDefaults.shrinkLadder] as RequestShape[]);

/** Navigator stages before a stage, in order. */
export const stagesBefore = (stageId: StageId): StageId[] => LIGHTWEIGHT_STAGES.slice(0, stageIndex(stageId)).map(stage => stage.id);
export const stageDeliveryRecordPath = (stageId: StageId) => `${stageDirectory(stageId)}/delivery.json`;
