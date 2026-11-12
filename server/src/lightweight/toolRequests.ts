// Tool requests written by the model (charter 6, 7.2; implementation plan M3 items 3-5). The block
// is parsed leniently and every entry is checked on its own; all problems are reported at once.
// Only entries that cannot be executed are rejected (registry: tool-path-outside-task,
// tool-parameter-unexecutable). Unknown keys and unrecognized optional values are not used and are
// recorded verbatim (tool-parameter-ignored); out-of-range numbers are clamped (tool-parameter-clamped);
// common aliases are read as the documented key (tool-parameter-alias). No value is ever replaced by
// a default. A rule that cannot be satisfied is skipped as a local defect (tool-rule-unsatisfiable).
// The source tools are executed by tools/sources.ts (M7), python by tools/python.ts (M11a); a request
// offers only the tools its executor carries out. Paths under service/ (the service records of the task, such as author
// details) and the engine's lock and temporary files are not task files for any tool (M7), nor (M13a) final/ and the manuscript PDF
// attempts (isLocalOnlyPath), apart from canonical PDF/log read candidates whose current identities the executor must establish.
import path from "node:path";
import { parseAcquisitionArxivId } from "../v4/acquisitionMetadata.js";
import { LIGHTWEIGHT_FLOW } from "../generated/lightweightFlow.generated.js";
import { registryEntry, type CheckId, type LocalDefectCheckId, type RejectCheckId, type RewriteCheckId } from "./checkRegistry.js";

export const TOOL_NAMES = ["search", "acquire", "extract_source", "list_files", "read_file", "write_file", "python"] as const;
export type ToolName = typeof TOOL_NAMES[number];

/**
 * Tools that read the content of task files. Materials go by path in place of their content only when a
 * request offers one of these (charter 5: "有读取工具的，把第二级改为路径"); listing, searching or running
 * programs does not read a file for the model.
 */
export const FILE_READING_TOOLS: readonly ToolName[] = Object.freeze(["read_file"]);
export const canReadFiles = (tools: readonly string[]): boolean => tools.some(tool => (FILE_READING_TOOLS as readonly string[]).includes(tool));

/** Kinds of tool parameters and how each is read (checkParam); the flow definition names one per parameter. */
export const PARAM_KINDS = ["text", "literal", "path", "url", "arxiv", "integer", "enum", "strings", "plain_name"] as const;
type ParamKind = typeof PARAM_KINDS[number];
/** Rules for path parameters (checkToolPath). */
export const PATH_RULES = ["file", "directory", "working", "python"] as const;
type PathRule = typeof PATH_RULES[number];
interface ParamSpec {
  key: string;
  aliases: readonly string[];
  required: boolean;
  kind: ParamKind;
  values?: readonly string[];
  /** Name of the configurable bound (ToolLimits) for integer parameters. */
  limit?: LimitName;
  pathRule?: PathRule;
  description: string;
}
interface ToolSpec { name: ToolName; description: string; params: readonly ParamSpec[]; example: Record<string, unknown> }

export const LIMIT_NAMES = ["search.maxResults", "search.page", "read_file.startLine", "read_file.endLine", "python.timeoutMs", "python.args"] as const;
export type LimitName = typeof LIMIT_NAMES[number];
export interface Bound { min: number; max: number }
export type ToolLimits = Record<LimitName, Bound>;

// The tool catalogue (descriptions, parameters with their aliases, kinds and rules, examples) and the allowed
// ranges of numeric parameters are part of the flow definition from 0.3.0 on (M7: "写入工具目录与限制";
// shared/lightweight-flow/definition.json tools, checked by tools/lightweight/build-flow.mjs against the
// lists above, exported with the prompts). Requests quote them as generated; a change is a definition revision.

/** Allowed ranges; a run may configure others. An inconsistent range is a local defect, not a rejection. */
export const DEFAULT_TOOL_LIMITS: Readonly<ToolLimits> = Object.freeze({ ...(LIGHTWEIGHT_FLOW.tools.limits as ToolLimits) });

export const TOOL_CATALOGUE: readonly ToolSpec[] = Object.freeze((LIGHTWEIGHT_FLOW.tools.catalogue as unknown as readonly ToolSpec[]).map(spec => Object.freeze(spec)));

const TOOL_KEY_ALIASES = ["name", "type", "action", "function", "tool_name", "toolName", "op", "operation"] as const;
/** Containers whose object value is read as if its keys were given directly (OpenAI-style arguments). */
const NESTED_CONTAINERS = ["arguments", "parameters", "params", "input", "args"] as const;

export function toolSpec(name: ToolName): ToolSpec { return TOOL_CATALOGUE.find(spec => spec.name === name)!; }

/** Tools whose execution downloads or unpacks sources, under the registered size and safety limits (M7). */
export const SOURCE_LIMITED_TOOLS = ["search", "acquire", "extract_source"] as const satisfies readonly ToolName[];

/** Registry entries whose rules apply to a tool; their promptText is quoted verbatim in the capability text. */
export function checksForTool(name: ToolName): CheckId[] {
  const spec = toolSpec(name);
  const ids: CheckId[] = ["tool-block-lenient-reading", "tool-parameter-unexecutable", "tool-parameter-alias", "tool-parameter-ignored"];
  if (spec.params.some(param => param.kind === "path")) ids.push("tool-path-outside-task");
  if (spec.params.some(param => param.limit)) ids.push("tool-parameter-clamped", "tool-rule-unsatisfiable");
  // The safety limits of the tools that download or unpack sources (M7; tools/sources.ts limitApplied).
  if ((SOURCE_LIMITED_TOOLS as readonly ToolName[]).includes(name)) ids.push("file-size-and-disk-protection", "download-and-unpack-safety");
  // M11a: the time and output limits of a program run (tools/python.ts limitApplied).
  if (name === "python") ids.push("python-output-limit");
  // M11a, definition 0.6.0 (M10b F7): an INSPIRE citation search by arXiv identifier is sent by record number (tools/sources.ts citationByRecord).
  if (name === "search") ids.push("inspire-citation-by-record");
  return ids;
}

// ---------------------------------------------------------------- block parsing

/** One entry of a block that could not be read as JSON: the whole block text, kept verbatim. */
export class UnreadableToolBlock {
  constructor(readonly text: string) {}
}

/**
 * How a tool request block was read (registry: tool-block-lenient-reading):
 * empty           nothing in the block;
 * none            a none-like word, bare or in brackets or quotes ("none", "[none]", "{N/A}", "[\"none\"]");
 * json            one JSON value and nothing else (code fence lines aside);
 * json_lines      several JSON values one after another, nothing else;
 * json_with_text  JSON values and other text (explanations before, between or after them);
 * unreadable      text that looks like a tool request but has no readable JSON value: one entry that cannot be executed;
 * prose           text only: no request.
 */
export type ToolBlockForm = "empty" | "none" | "json" | "json_lines" | "json_with_text" | "unreadable" | "prose";

export interface ToolBlockParse {
  entries: unknown[];
  form: ToolBlockForm;
  /** A JSON value was read only after typographic quotes or trailing commas outside its strings were read as JSON. */
  repaired: boolean;
  /** The block holds text that was not read as a request: it is not executed and the block is returned verbatim with the next request. */
  otherText: boolean;
}

/** None-like words: the block asks for no tool. */
const NONE_WORDS = /^(?:none|no|nothing|null|nil|n\/?a|-+|none needed|not needed|no tools?(?: (?:requests?|needed|required))?|no tool requests?(?: needed)?)[.!]?$/i;
/** A code fence line inside a block (formatting, not text of the model's request). */
const FENCE_ONLY_LINE = /^[ \t]*(?:`{3,}|~{3,})[^\n\r`]*$/;

/** A none-like word, possibly wrapped in brackets, braces, parentheses or quotes: "[none]", "{N/A}", "[\"none\"]", "(none)". */
export function isNoneLike(text: string): boolean {
  let inner = text.trim();
  for (let depth = 0; depth < 4; depth++) {
    const wrapped = /^(?:\[([\s\S]*)\]|\{([\s\S]*)\}|\(([\s\S]*)\)|"([\s\S]*)"|'([\s\S]*)'|`([\s\S]*)`|“([\s\S]*)”)$/.exec(inner);
    if (!wrapped) break;
    inner = (wrapped.slice(1).find(group => group !== undefined) ?? "").trim();
  }
  return inner.length > 0 && NONE_WORDS.test(inner);
}

/** Entries of one JSON value; none-like strings and null are not requests. */
function entriesOf(value: unknown): unknown[] {
  if (value === null || value === undefined) return [];
  const items = Array.isArray(value) ? value : typeof value === "object" && Object.keys(value as object).length === 0 ? [] : [value];
  return items.filter(item => item !== null && !(typeof item === "string" && isNoneLike(item)));
}

function tryJson(text: string): { ok: true; value: unknown } | { ok: false } {
  try { return { ok: true, value: JSON.parse(text) }; } catch { return { ok: false }; }
}

const TYPOGRAPHIC_QUOTES = new Set(["“", "”"]);

/**
 * Finds the balanced JSON value that starts at `start` (a [ or {) and builds its lenient reading.
 * Strings are respected: an ASCII-quoted string is copied as it is; a string delimited by
 * typographic quotes (“…”) gets ASCII delimiters. Outside strings only, a comma before ] or } is
 * dropped. Nothing inside a string is ever changed. Returns null when the value is not balanced or
 * is ambiguous (an ASCII quote inside a typographically quoted string).
 */
function scanValue(text: string, start: number): { end: number; lenient: string; changed: boolean } | null {
  const stack: string[] = [];
  let lenient = "";
  let changed = false;
  let string: "ascii" | "typographic" | null = null;
  for (let index = start; index < text.length; index++) {
    const char = text[index];
    if (string === "ascii") {
      lenient += char;
      if (char === "\\" && index + 1 < text.length) { lenient += text[++index]; continue; }
      if (char === "\"") string = null;
      continue;
    }
    if (string === "typographic") {
      if (TYPOGRAPHIC_QUOTES.has(char)) { lenient += "\""; string = null; changed = true; continue; }
      if (char === "\"") return null;
      lenient += char;
      if (char === "\\" && index + 1 < text.length) lenient += text[++index];
      continue;
    }
    if (char === "\"") { string = "ascii"; lenient += char; continue; }
    if (TYPOGRAPHIC_QUOTES.has(char)) { string = "typographic"; lenient += "\""; changed = true; continue; }
    if (char === ",") {
      let next = index + 1;
      while (next < text.length && /\s/.test(text[next])) next++;
      if (text[next] === "]" || text[next] === "}") { changed = true; continue; }
    }
    lenient += char;
    if (char === "[" || char === "{") stack.push(char === "[" ? "]" : "}");
    else if (char === "]" || char === "}") {
      if (stack.pop() !== char) return null;
      if (stack.length === 0) return { end: index + 1, lenient, changed };
    }
  }
  return null;
}

/**
 * The JSON value that starts at `start`: as written, or else as read leniently (scanValue). A value
 * that cannot be read covers its balanced range, or the rest of the block when it is not balanced.
 */
function valueAt(text: string, start: number): { readable: true; end: number; value: unknown; repaired: boolean } | { readable: false; end: number } {
  const scanned = scanValue(text, start);
  if (!scanned) return { readable: false, end: text.length };
  const direct = tryJson(text.slice(start, scanned.end));
  if (direct.ok) return { readable: true, end: scanned.end, value: direct.value, repaired: false };
  const lenient = scanned.changed ? tryJson(scanned.lenient) : { ok: false as const };
  return lenient.ok ? { readable: true, end: scanned.end, value: lenient.value, repaired: true } : { readable: false, end: scanned.end };
}

const lineEndAt = (text: string, from: number) => { let index = from; while (index < text.length && text[index] !== "\n" && text[index] !== "\r") index++; return index; };
const nextLineAt = (text: string, end: number) => (text[end] === "\r" && text[end + 1] === "\n" ? end + 2 : end + 1);
const linesWithoutFences = (text: string) => text.split(/\r\n|\r|\n/).filter(line => !FENCE_ONLY_LINE.test(line)).join("\n");

/** Text that shows the intent of a tool request (a key such as "tool": or path:, or a quoted tool name), as opposed to prose in brackets such as [none]. */
const TOOL_INTENT = /["'“”`]\s*[A-Za-z_][\w-]{0,40}\s*["'“”`]\s*:|\b(?:tool|tool_name|toolName|name|type|action|function|op|operation|path|file|url|link|query|q|entrypoint|script|content|args)\s*:|["'“”`](?:search|acquire|extract[_-]source|list[_-]files|read[_-]file|write[_-]file|python)["'“”`]/i;

/**
 * Reads a tool request block leniently. JSON values are read where a line starts with [ or {:
 * one array, several values one after another (one per line), JSON inside a code fence, and JSON
 * before, between or after explanatory text. An empty block, an empty array, a none-like word
 * (also in brackets or quotes) or text without a JSON value has no entry. JSON-like text that shows
 * the intent of a tool request but cannot be read is one entry that cannot be executed (reported
 * with its text), in its place among the others. Any other text in the block is reported
 * (otherText), so the block is returned verbatim with the next request; nothing is dropped silently.
 */
export function parseToolBlock(block: string): ToolBlockParse {
  const text = block.trim();
  const result = (entries: unknown[], form: ToolBlockForm, repaired = false, otherText = false): ToolBlockParse => ({ entries, form, repaired, otherText });
  const content = linesWithoutFences(text).trim();
  if (!content) return result([], "empty");
  if (isNoneLike(content)) return result([], "none");

  const found: ({ readable: true; items: unknown[]; repaired: boolean } | { readable: false; fragment: string })[] = [];
  const spans: [number, number][] = [];
  for (let position = 0; position < text.length;) {
    let first = position;
    while (first < text.length && (text[first] === " " || text[first] === "\t")) first++;
    if (text[first] === "[" || text[first] === "{") {
      const read = valueAt(text, first);
      const fragment = text.slice(first, read.end);
      if (read.readable) { found.push({ readable: true, items: entriesOf(read.value), repaired: read.repaired }); spans.push([first, read.end]); }
      else if (TOOL_INTENT.test(fragment)) { found.push({ readable: false, fragment }); spans.push([first, read.end]); }
      // Scanning continues after the value's range (a range that is neither readable nor a request stays text);
      // whatever follows the value on its line is text of the block (see otherText below). Each character is scanned once.
      position = read.end >= text.length ? text.length : nextLineAt(text, lineEndAt(text, read.end));
      continue;
    }
    position = nextLineAt(text, lineEndAt(text, first));
  }
  let rest = "";
  let cursor = 0;
  for (const [start, end] of spans) { rest += text.slice(cursor, start); cursor = end; }
  rest += text.slice(cursor);
  let otherText = linesWithoutFences(rest).replace(/[\s,]+/g, "").length > 0;
  if (!found.length) return result([], "prose", false, true);

  // A block of JSON alone: every item is an entry (an invalid one is reported). JSON among other
  // text (for example a reference list or a data example after the requests): only objects that
  // look like tool requests are entries; the other items stay text of the block.
  const entries: unknown[] = [];
  for (const item of found) {
    if (!item.readable) { entries.push(new UnreadableToolBlock(item.fragment)); continue; }
    for (const value of item.items) {
      if (!otherText || looksLikeRequest(value)) entries.push(value);
      else otherText = true;
    }
  }
  const values = found.filter(item => item.readable).length;
  const unreadable = found.length - values;
  const repaired = found.some(item => item.readable && item.repaired);
  const form: ToolBlockForm = !values ? "unreadable" : otherText || unreadable ? "json_with_text" : values > 1 ? "json_lines" : "json";
  return result(entries, form, repaired, otherText);
}

/** Keys that show a tool request: the tool key and its aliases, argument containers, and every parameter key or alias of the catalogue. */
const REQUEST_KEYS: ReadonlySet<string> = new Set(["tool", ...TOOL_KEY_ALIASES, ...NESTED_CONTAINERS,
  ...TOOL_CATALOGUE.flatMap(spec => spec.params.flatMap(param => [param.key, ...param.aliases]))].map(key => key.toLowerCase()));
function looksLikeRequest(value: unknown): boolean {
  return isRecord(value) && Object.keys(value).some(key => REQUEST_KEYS.has(key.toLowerCase()));
}

// ---------------------------------------------------------------- entry validation

function parseUrl(value: unknown): URL | null {
  if (typeof value !== "string") return null;
  try { return new URL(value.trim()); } catch { return null; }
}

export interface ToolProblem { checkId: Extract<RejectCheckId, "tool-path-outside-task" | "tool-parameter-unexecutable">; location: string; value: string; acceptable: string }
export interface ToolAdjustment { checkId: Extract<RewriteCheckId, "tool-parameter-clamped" | "tool-parameter-alias" | "tool-parameter-ignored">; location: string; value: string; detail: string }
export interface ToolDefect { checkId: Extract<LocalDefectCheckId, "tool-rule-unsatisfiable">; location: string; detail: string }

export interface CheckedEntry {
  /** Position in the answer, from 1. */
  position: number;
  tool: ToolName | null;
  executable: boolean;
  /** Recognized parameters only, under their documented keys. */
  params: Record<string, unknown>;
  problems: ToolProblem[];
  adjustments: ToolAdjustment[];
  defects: ToolDefect[];
}

const shown = (value: unknown): string => {
  if (value instanceof UnreadableToolBlock) return JSON.stringify(value.text);
  if (value === undefined) return "(missing)";
  try { return JSON.stringify(value) ?? String(value); } catch { return String(value); }
};
const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const toolKeyName = (value: string) => value.trim().replace(/([a-z])([A-Z])/g, "$1_$2").replace(/[\s-]+/g, "_").toLowerCase();

const WINDOWS_INVALID = /[<>:"|?*]/;
const hasControl = (text: string) => [...text].some(char => char.charCodeAt(0) < 0x20);
const RESERVED_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;

type PathCheck = { ok: true; path: string } | { ok: false; checkId: ToolProblem["checkId"]; acceptable: string };

/** The task's service records (service/): never a task file for a tool (M7; compared without case, as Windows does). */
export const SERVICE_DIRECTORY = "service";
export const isServiceDirectory = (segment: string) => segment.toLowerCase() === SERVICE_DIRECTORY;
/** A name of the store's lock files (.engine-lock, its recovery claims and their temporary files), which exist at the task root only (store.ts). */
export const isEngineLockName = (segment: string) => segment.toLowerCase().startsWith(".engine-lock");
/** A name of a temporary file of the store's atomic writes (.<name>.<uuid>.tmp), which can exist in any directory. */
export const isEngineTemporaryName = (segment: string) => /^\..+\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.tmp$/i.test(segment);
/**
 * Whether a task path (its segments) names an engine file that is never a task file (M7): a lock at the task
 * root, or a temporary file anywhere. Only these real locations are excluded (M7 review): a file further down
 * whose name merely begins with .engine-lock (a user upload, for example) is a task file like any other.
 */
export const isEngineInternalPath = (parts: readonly string[]) => (parts.length > 0 && isEngineLockName(parts[0])) || parts.some(isEngineTemporaryName);
/**
 * M13a (the coordinator's rulings on part D's N21 and decision D26): what the application makes locally and keeps from the file tools,
 * as it keeps service/: the local part of the Final Report (final/ at the task root; localConclusionIndex.ts FINAL_DIRECTORY), whose
 * list the Final Report's request does not carry, and the manuscript PDF attempts (presentations/NN-<stage>/manuscript/;
 * render/queue.ts manuscriptPdfDirectory), whose PDF and compile log hold what TeX read while it compiled an author's manuscript
 * (decision D17). Only their real locations: the task root, a redo's history/<redo>/ (it moves a stage's presentations there, a late
 * copy as presentations/NN-<stage>-late-<n>/), and a linked run's inherited/ and inherited/history/<redo>/ (the origin's are copied
 * there, at their paths); a manuscript/ further down (a member of an extracted archive, say) is a task file like any other. Compared
 * without case, as Windows does; the executor compares the real path on disk as well (tools/sources.ts outsideTaskFiles). The files
 * stay the user's: the file route and the export are not the tools.
 */
export const LOCAL_ONLY_EXCLUDED = "the local part of the Final Report in final/ and the manuscript PDF attempts in presentations/<stage>/manuscript/";
export function isLocalOnlyPath(parts: readonly string[]): boolean {
  const at = (index: number) => parts[index]?.toLowerCase();
  if (at(0) === "final") return true;
  const starts = [0, ...(at(0) === "history" ? [2] : []), ...(at(0) === "inherited" ? [1, ...(at(1) === "history" ? [3] : [])] : [])];
  return starts.some(start => at(start) === "presentations" && parts.length > start + 2 && at(start + 2) === "manuscript");
}

/** Candidate shape only. The executor still verifies the current manuscript, selected attempt and input identities.
 * No directory, source copy, author snapshot, historical attempt or write is admitted by this exception. */
export const isCurrentPresentationReadCandidate = (parts: readonly string[], tool?: ToolName): boolean =>
  (tool === "read_file" || tool === "extract_source") && parts.length === 5
  && parts[0] === "presentations" && /^\d{2}-(?:manuscript_draft|manuscript_review|journal_fit_review)$/.test(parts[1])
  && parts[2] === "manuscript" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/.test(parts[3])
  && (parts[4] === "compile.log" && tool === "read_file" || parts[4] === "manuscript.pdf");

/** A task-relative path (forward slashes; "./" and repeated slashes tolerated); never leaves the task. */
export function checkToolPath(value: unknown, rule: PathRule, tool?: ToolName): PathCheck {
  const acceptable = rule === "working" ? "a relative path beneath working/, for example working/main.py"
    : rule === "directory" ? "a relative directory of this task, for example sources, or no path for the task root"
      : rule === "python" ? "a relative path of a .py file of this task, for example working/main.py"
        : "a relative path of a file in this task, for example sources/paper.txt";
  if (typeof value !== "string") return { ok: false, checkId: "tool-parameter-unexecutable", acceptable };
  const raw = value.trim();
  if (raw.includes("\0")) return { ok: false, checkId: "tool-parameter-unexecutable", acceptable };
  if (/^[a-zA-Z]:/.test(raw) || raw.startsWith("/") || raw.startsWith("\\") || path.win32.isAbsolute(raw) || /^[a-z][a-z0-9+.-]*:\/\//i.test(raw))
    return { ok: false, checkId: "tool-path-outside-task", acceptable };
  const parts = raw.replaceAll("\\", "/").split("/").filter(part => part !== "" && part !== ".");
  if (parts.some(part => part === "..")) return { ok: false, checkId: "tool-path-outside-task", acceptable };
  // M7: the engine's lock and temporary files, and the service records under service/ (author details and
  // other records of the service layer), are not task files for any tool; M13a: nor are final/ and the manuscript PDF attempts.
  if (isEngineInternalPath(parts)) return { ok: false, checkId: "tool-path-outside-task", acceptable: `${acceptable}; engine lock and temporary files are not task files` };
  if (parts.length && isServiceDirectory(parts[0])) return { ok: false, checkId: "tool-path-outside-task", acceptable: `${acceptable}, outside service/ (the service records of this task, such as its author details, are not task files)` };
  if (isLocalOnlyPath(parts) && !(raw === parts.join("/") && isCurrentPresentationReadCandidate(parts, tool))) return { ok: false, checkId: "tool-path-outside-task", acceptable: `${acceptable}, outside final/ and presentations/<stage>/manuscript/ (the local part of the Final Report and the manuscript PDF attempts are not task files)` };
  if (parts.some(part => WINDOWS_INVALID.test(part) || hasControl(part) || /[. ]$/.test(part) || RESERVED_NAME.test(part))) return { ok: false, checkId: "tool-parameter-unexecutable", acceptable };
  if (!parts.length && rule !== "directory") return { ok: false, checkId: "tool-parameter-unexecutable", acceptable };
  if (rule === "working" && (parts[0] !== "working" || parts.length < 2)) return { ok: false, checkId: "tool-path-outside-task", acceptable };
  if (rule === "python" && !/\.py$/i.test(parts.at(-1) ?? "")) return { ok: false, checkId: "tool-parameter-unexecutable", acceptable };
  return { ok: true, path: parts.join("/") };
}

function boundProblem(bound: Bound): string | null {
  if (!Number.isFinite(bound.min) || !Number.isFinite(bound.max)) return "its bounds are not finite numbers";
  if (bound.min > bound.max) return `its minimum ${bound.min} exceeds its maximum ${bound.max}`;
  return null;
}

/**
 * Checks every entry on its own and reports every problem. The offered tools are those of the
 * request the answer replies to; a tool that was not offered cannot be executed.
 */
export function checkToolEntries(entries: readonly unknown[], offered: readonly ToolName[], limits: ToolLimits = DEFAULT_TOOL_LIMITS): CheckedEntry[] {
  return entries.map((entry, index) => checkEntry(entry, index + 1, offered, limits));
}

function checkEntry(entry: unknown, position: number, offered: readonly ToolName[], limits: ToolLimits): CheckedEntry {
  const result: CheckedEntry = { position, tool: null, executable: false, params: {}, problems: [], adjustments: [], defects: [] };
  const where = (key?: string) => `tool request entry ${position}${result.tool ? ` (${result.tool})` : ""}${key ? `, key ${key}` : ""}`;
  const offeredText = offered.length ? `one of the tools offered in this request: ${offered.join(", ")}` : "no tool: none is offered in this request";
  if (entry instanceof UnreadableToolBlock) {
    result.problems.push({ checkId: "tool-parameter-unexecutable", location: `tool request block (entry ${position})`, value: shown(entry),
      acceptable: "a JSON array of request objects after the tool request line, for example [{\"tool\": \"read_file\", \"path\": \"sources/paper.txt\"}]" });
    return result;
  }
  if (!isRecord(entry)) {
    result.problems.push({ checkId: "tool-parameter-unexecutable", location: where(), value: shown(entry), acceptable: "a JSON object such as {\"tool\": \"read_file\", \"path\": \"sources/paper.txt\"}" });
    return result;
  }

  // Flatten parameters nested under an arguments-like container (never for python's own args list).
  const fields: [string, unknown, string][] = []; // [key as read, value, key as written]
  for (const [key, value] of Object.entries(entry)) {
    if ((NESTED_CONTAINERS as readonly string[]).includes(key) && isRecord(value)) {
      result.adjustments.push({ checkId: "tool-parameter-alias", location: where(key), value: shown(value), detail: `the keys nested under ${key} were read as parameters of the entry` });
      for (const [inner, innerValue] of Object.entries(value)) fields.push([inner, innerValue, `${key}.${inner}`]);
    } else fields.push([key, value, key]);
  }
  const used = new Set<number>();
  const take = (keys: readonly string[]): { value: unknown; written: string } | undefined => {
    for (const key of keys) {
      const index = fields.findIndex(([name], at) => !used.has(at) && name === key);
      if (index >= 0) { used.add(index); return { value: fields[index][1], written: fields[index][2] }; }
    }
    return undefined;
  };

  const toolField = take(["tool", ...TOOL_KEY_ALIASES]);
  if (toolField && toolField.written !== "tool") result.adjustments.push({ checkId: "tool-parameter-alias", location: where(toolField.written), value: shown(toolField.value), detail: `${toolField.written} was read as tool` });
  const toolName = typeof toolField?.value === "string" ? toolKeyName(toolField.value) : null;
  const known = TOOL_NAMES.find(name => name === toolName) ?? null;
  if (!known || !offered.includes(known)) {
    result.problems.push({ checkId: "tool-parameter-unexecutable", location: where("tool"), value: shown(toolField?.value),
      acceptable: known ? `${offeredText} (${known} is not offered in this request)` : offeredText });
    recordUnknownKeys(result, fields, used, where);
    return result;
  }
  result.tool = known;
  const spec = toolSpec(known);
  for (const param of spec.params) {
    const found = take([param.key, ...param.aliases]);
    if (!found) {
      if (param.required) result.problems.push({ checkId: "tool-parameter-unexecutable", location: where(param.key), value: "(missing)", acceptable: `${param.key}: ${param.description}` });
      continue;
    }
    if (found.written !== param.key) result.adjustments.push({ checkId: "tool-parameter-alias", location: where(found.written), value: shown(found.value), detail: `${found.written} was read as ${param.key}` });
    checkParam(result, param, found.value, found.written, limits, where);
  }
  // Duplicates of a key already taken (for example path and file both given) are not used.
  recordUnknownKeys(result, fields, used, where);
  result.executable = result.problems.length === 0;
  return result;
}

function recordUnknownKeys(result: CheckedEntry, fields: [string, unknown, string][], used: Set<number>, where: (key?: string) => string): void {
  for (const [index, [, value, written]] of fields.entries()) {
    if (used.has(index)) continue;
    result.adjustments.push({ checkId: "tool-parameter-ignored", location: where(written), value: shown(value), detail: `unknown key ${written} was not used` });
  }
}

function checkParam(result: CheckedEntry, param: ParamSpec, value: unknown, written: string, limits: ToolLimits, where: (key?: string) => string): void {
  const unrecognized = (acceptable: string) => {
    if (param.required) result.problems.push({ checkId: "tool-parameter-unexecutable", location: where(written), value: shown(value), acceptable });
    else result.adjustments.push({ checkId: "tool-parameter-ignored", location: where(written), value: shown(value), detail: `the value is not recognized (accepted: ${acceptable}); the optional parameter ${param.key} was not used and nothing was put in its place` });
  };
  switch (param.kind) {
    case "text":
      if (typeof value === "string" && value.trim() && !value.includes("\0")) result.params[param.key] = value;
      else unrecognized(`${param.key}: ${param.description}, as non-empty text`);
      return;
    case "literal":
      if (typeof value === "string" && !value.includes("\0")) result.params[param.key] = value;
      else unrecognized(`${param.key}: ${param.description}`);
      return;
    case "plain_name":
      if (typeof value === "string" && value.trim() && !/[\\/\0]/.test(value)) result.params[param.key] = value.trim();
      else unrecognized(`${param.key}: ${param.description}, without slashes`);
      return;
    case "enum": {
      const match = typeof value === "string" ? param.values!.find(option => option === value.trim().toLowerCase()) : undefined;
      if (match) result.params[param.key] = match;
      else unrecognized(`${param.key}: one of ${param.values!.join(", ")}`);
      return;
    }
    case "url": {
      const url = parseUrl(value);
      if (url && ["http:", "https:"].includes(url.protocol) && !url.username && !url.password) result.params[param.key] = url.toString();
      else unrecognized(`${param.key}: ${param.description}`);
      return;
    }
    case "arxiv": {
      // An arXiv identifier or an arxiv.org abs, pdf or src URL; "arXiv:<id>" and a URL without its scheme are read too,
      // and so is www.arxiv.org, arXiv's own name for arxiv.org (M7 review: the page sent such an address from the chat
      // as the user's acquire request, and it was refused here). A value read as another one (a URL given its scheme, www
      // read as arxiv.org) is noted (tool-parameter-alias); "arXiv:<id>" is read as written by the application's parser, so
      // the value is kept and nothing is noted (M9 review: the check registry said otherwise).
      const text = typeof value === "string" ? value.trim() : "";
      const www = /^(?:https?:\/\/)?www\.arxiv\.org\//i;
      const candidates = text ? [text, ...(/^(?:export\.)?arxiv\.org\//i.test(text) ? [`https://${text}`] : []), ...(www.test(text) ? [text.replace(www, "https://arxiv.org/")] : [])] : [];
      const read = candidates.find(candidate => { try { parseAcquisitionArxivId(candidate); return true; } catch { return false; } });
      // The accepted forms are described, never shown with a real identifier: this text reaches the model
      // (M7 review: a development paper's identifier was quoted here; charter 3.1).
      if (read === undefined) { unrecognized(`${param.key}: ${param.description}, written as YYMM.NNNNN (four or five digits after the dot, optionally followed by a version vN and optionally preceded by arXiv:), as an older identifier archive/YYMMNNN, or as https://arxiv.org/abs/<identifier> (pdf or src in place of abs)`); return; }
      if (read !== text) result.adjustments.push({ checkId: "tool-parameter-alias", location: where(written), value: shown(value), detail: `the address was read as ${read}` });
      result.params[param.key] = read;
      return;
    }
    case "path": {
      if (param.pathRule === "directory" && (value === "" || value === ".")) { result.params[param.key] = ""; return; }
      const checked = checkToolPath(value, param.pathRule!, result.tool ?? undefined);
      if (checked.ok) { result.params[param.key] = checked.path; return; }
      if (checked.checkId === "tool-path-outside-task") result.problems.push({ checkId: "tool-path-outside-task", location: where(written), value: shown(value), acceptable: checked.acceptable });
      else unrecognized(checked.acceptable);
      return;
    }
    case "integer": {
      const number = typeof value === "number" ? value : typeof value === "string" && /^\s*-?\d+\s*$/.test(value) ? Number(value) : Number.NaN;
      if (!Number.isSafeInteger(number)) { unrecognized(`${param.key}: an integer (${param.description})`); return; }
      const bound = limits[param.limit!];
      const defect = boundProblem(bound);
      if (defect) {
        result.defects.push({ checkId: "tool-rule-unsatisfiable", location: where(written), detail: `the allowed range of ${param.limit} cannot be satisfied: ${defect}; the value ${number} was used as written` });
        result.params[param.key] = number;
        return;
      }
      const clamped = Math.min(bound.max, Math.max(bound.min, number));
      if (clamped !== number || typeof value === "string")
        result.adjustments.push(clamped !== number
          ? { checkId: "tool-parameter-clamped", location: where(written), value: shown(value), detail: `${param.key} ${number} is outside ${bound.min}..${bound.max}; ${clamped} was used` }
          : { checkId: "tool-parameter-alias", location: where(written), value: shown(value), detail: `the number given as text was read as ${number}` });
      result.params[param.key] = clamped;
      return;
    }
    case "strings": {
      const bound = limits[param.limit!];
      if (!Array.isArray(value) || value.some(item => typeof item !== "string" || item.includes("\0"))) { unrecognized(`${param.key}: ${param.description}`); return; }
      const defect = boundProblem(bound);
      if (defect) {
        result.defects.push({ checkId: "tool-rule-unsatisfiable", location: where(written), detail: `the allowed length of ${param.limit} cannot be satisfied: ${defect}; the list was used as written` });
        result.params[param.key] = [...value];
        return;
      }
      if (value.length > bound.max) {
        result.adjustments.push({ checkId: "tool-parameter-clamped", location: where(written), value: shown(value), detail: `${param.key} has ${value.length} items, more than ${bound.max}; the first ${bound.max} were used` });
        result.params[param.key] = value.slice(0, bound.max);
      } else result.params[param.key] = [...value];
      return;
    }
  }
}

/**
 * The capability text of the offered tools: descriptions, parameters, an example, and the promptText of every rule that applies.
 * notes (M11a): what this task's configuration sets for a tool (for python: the interpreter, the program time limit and the
 * output limit), stated after that tool's line, so the request says what will actually apply.
 */
export function toolCapabilityLists(offered: readonly ToolName[], notes: Partial<Record<ToolName, string>> = {}): { toolList: string; rulePrompts: string } {
  const toolList = offered.map(name => {
    const spec = toolSpec(name);
    const params = spec.params.map(param => `${param.key} (${param.required ? "required" : "optional"}: ${param.description})`).join("; ");
    const note = notes[name]?.trim();
    return `- ${name}: ${spec.description} Parameters: ${params}. Example: ${JSON.stringify(spec.example)}${note ? `\n  In this task: ${note}` : ""}`;
  }).join("\n");
  const ids: CheckId[] = [];
  for (const name of offered) for (const id of checksForTool(name)) if (!ids.includes(id)) ids.push(id);
  const rulePrompts = ids.map(id => `- ${registryEntry(id).promptText}`).join("\n");
  return { toolList, rulePrompts };
}
