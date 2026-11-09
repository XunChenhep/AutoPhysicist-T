// Source tools of the lightweight flow (implementation plan M7 items 1-5; charter 5, 6, 7, 7.1, 7.2, 8,
// 9.3). Ported from the v5 reference server/src/v5/toolSources.ts:52-281 and rewritten where the charter
// asks for other behaviour:
//   - search (arXiv, INSPIRE) and acquire (arXiv: TeX source first, the PDF after an explicit 404 or 410)
//     go through the application's BoundedAcquisitionClient (official HTTPS endpoints only, public DNS,
//     response and time bounds; server/src/v4/acquisitionHttp.ts), which this module calls and never changes;
//     liveFullText and fullTextCache (the outer layer bound to source scopes and plans) are not used;
//   - a complete successful response is saved in the shared cache (tools/cache.ts) keyed by the normalized
//     request, never by an operation id (the v5 cache, toolSources.ts:84-91); a reuse says when and in which
//     task the result was obtained and is never registered as this operation's retrieval;
//   - arXiv requests wait in the executor's queue for their three-second slot, and a rate limit or an
//     unavailable service is retried after a bounded backoff (tools/spacing.ts); what stays unavailable is
//     returned as not obtained with the actual responses kept, and nothing pauses;
//   - extract_source keeps the original and extracts text files into sources/ (TeX source members, or the
//     text of a PDF with its page markers), each registered with its representation and location; an
//     earlier extraction of the same bytes is named again only when every text file it produced is
//     registered and unchanged (fileCount; M7 review), else the text is extracted again and the result says why;
//   - list_files and read_file cover every task file except the service records (service/) and the
//     engine's lock and temporary files, and (M13a) the local part of the Final Report (final/) and the manuscript PDF attempts
//     (presentations/<stage>/manuscript/), except the identity-bound latest current-manuscript compiler log and available PDF
//     for read_file/extract_source only; read_file returns a line range (a binary file as hex of its first
//     and last bytes) and records the range it supplied (run/reading.jsonl); text and binary are told apart by
//     the rule of the request materials (materials.ts binaryReason), and the result says why a file is binary;
//   - after the first real run (M9): an arXiv search whose query names identifiers only is sent as arXiv's
//     identifier lookup (id_list); an INSPIRE citation search that names the cited work other than by its record
//     number is sent unchanged with a note; a download the size limit refused names the size, the limit and the
//     other representation the model may ask for (nothing else is requested); batch other-flow: search results name an
//     arXiv record's authors and dates and an INSPIRE record's publication (from definition 0.5.0 also its first authors and
//     preprint date, F8; read_file numbers the lines it supplies, F9); an
//     address without a version says how to learn it; the same bytes from another address of the same paper are named,
//     not kept twice; archive members with a figure's file extension no longer make an extraction partial;
//     a failed search carries no upload hint; M9 review: an identifier lookup that names an identifier without a version
//     is never answered from the shared cache (the version arXiv serves can change), and the version note of a download
//     follows how its bytes were obtained; one lookup takes at most as many identifiers as a search may return records
//     (search.maxResults), names the rest and says that maxResults is not used; an address longer than the acquisition
//     client accepts is reported as too long; members the decoder does not read because of an extension that is not a
//     figure's (TeX read by \input, programs) keep the extraction partial;
//   - M11a part C (definition 0.6.0; output/lightweight-impl/M10b/m10b-defects.md): read_file finds the lines that contain a
//     text (find; F2); acquire and extract_source list the extracted files with their line counts and show the first lines of
//     the main text, or, with startLine, endLine or find, the part of it asked for as read_file shows it (F3; M11a review fix
//     batch 1: the body of a paper just obtained is read in the operation that obtains it); a member the decoder leaves out for a few bytes that are not UTF-8, or for an extension it has no
//     reader for, is read here when its bytes are text, and directory records are neither a safety limit nor a partial
//     extraction (F4, F5); search takes a page of results (F6); an INSPIRE citation search by arXiv identifier is sent by
//     record number after a lookup, or not sent (F7; registry inspire-citation-by-record); an acquire without a version sends
//     arXiv's identifier lookup first and downloads and records the version it names (F9);
//   - flow 1.5.0 (M287 part B, F3; owner-approved scope 2026-10-29): the output of a search, which every later request of the stage
//     carries again, is its short listing (SEARCH_LISTING_LIMITS: no request address, an abstract longer than 300 characters cut at a
//     word boundary within its first 250 with a mark naming the lines of the saved results); the saved results stay the complete
//     listing byte for byte (decision D21), and a user's search gets the same output;
//   - write_file writes only beneath working/, keeps the previous content under history/ first, and
//     registers the file as model-written (as user-provided when the user wrote it by hand); v5 recorded
//     it as local (toolSources.ts:14, :143);
//   - every file a tool adds is registered in run/files.jsonl with its origin class and who asked (the
//     model or the user; provenance.ts). HTTP receipts (the request, status, headers and the exact response
//     bytes of every attempt) are kept under tool-receipts/<operation>/;
//   - a task file that cannot be written ends the operation with a result that names it and lists what the
//     operation had already kept. The originals and the text extracted before the failure, or before a stop, are
//     registered all the same (post-M8 sweep, M7-15). A kept previous version of a working file is not: it is
//     named only by the registration of the file that replaces it, which a failed write_file never wrote. A
//     process that dies between two extracted files leaves the text written before on disk without a
//     registration, since a registration only follows the bytes (post-M8 sweep review; M7 known limit R1).
//     A registration or a reading record that cannot be written does not end the operation:
//     the result says which files are kept without their registration (or that the reading was not recorded),
//     and the line is tried again before the task's next tool operation (provenance.ts). Nothing pauses.
// The safety limits of downloading and unpacking are registered checks (M7, check registry v1): a result one
// of them shaped names it (limitApplied: file-size-and-disk-protection, download-and-unpack-safety) and lists
// its checkId under limits. The mechanisms are the application's, called unchanged (the acquisition client's
// byte budgets, the archive decoder, the PDF reader); the decode and PDF bounds given to them are this
// module's DECODE_LIMITS and PDF_LIMITS (the values of the v5 reference, not the application's own), and an
// archive with an over-long path record is not given to the decoder at all (tools/archive.ts; M7 review).
// A tool result is a plain account of what happened, returned to the model with the next request; a
// failure is never a pause, and nothing here judges scientific content.
import { createHash } from "node:crypto";
import { realpath as realpathCallback } from "node:fs";
import path from "node:path";
import { decodeArxivSourceTextFiles } from "../../services/arxivSourceText.js";
import { ACQUISITION_LIMITS, BoundedAcquisitionClient, type AcquisitionHttpReceipt, type AcquisitionLimits } from "../../v4/acquisitionHttp.js";
import { parseAcquisitionArxivId, parseArxivAtom, parseInspireLiterature, type LiteratureHit } from "../../v4/acquisitionMetadata.js";
import { liveLiteratureQueryUrl } from "../../v4/liveLiterature.js";
import { defaultSourcePackagePdfExtractor, SOURCE_PACKAGE_LIMITS, type SourcePackagePdfExtractor } from "../../v4/sourcePackage.js";
import { limitApplied, rewriteContent, type AppliedLimit } from "../checkRegistry.js";
import { binaryExcerpt, binaryReason, NUL_SYMBOL, REPLACEMENT_SYMBOL, shownText, textFacts } from "../materials.js";
import { appendReadingRecord, heldRecords, mediaTypeByName, RecordNotWritten, registerFiles, writeHeldRecords, type ReadingRecord, type Registration } from "../provenance.js";
import { FileRunStore, StorageIoError, type StoreOptions } from "../store.js";
import { DEFAULT_TOOL_LIMITS, isCurrentPresentationReadCandidate, isEngineInternalPath, isLocalOnlyPath, isServiceDirectory, LOCAL_ONLY_EXCLUDED, type ToolName } from "../toolRequests.js";
import { currentManuscriptPresentationAccess } from "../request.js";
import type { ToolExecutor, ToolOperation, ToolResult } from "../toolRounds.js";
import { readFileRegistry, type RegisteredFile, type RegistrationDetails } from "../userFiles.js";
import { sourceMembers, sourceShape, type SourceShape } from "./archive.js";
import { normalizeQuery, SourceCache, type CacheHit } from "./cache.js";
import { arxivSpacing, REAL_TOOL_CLOCK, RequestSpacing, retryAfterMs, SOURCE_TOOL_DEFAULTS, type ToolClock } from "./spacing.js";

/** The tools this executor carries out; python is executed from M11a on. */
export const SOURCE_TOOL_NAMES: readonly ToolName[] = Object.freeze(["search", "acquire", "extract_source", "list_files", "read_file", "write_file"]);
export const SOURCES_DIRECTORY = "sources";
export const RECEIPTS_DIRECTORY = "tool-receipts";
export const WRITE_HISTORY_DIRECTORY = "history/working";
/** What follows the line number read_file puts before each line it supplies (M9 F9). */
export const LINE_NUMBER_SEPARATOR = "| ";
/**
 * The fields of an INSPIRE search (M9 defect F8, definition 0.5.0): the fields the application's INSPIRE query asks for
 * (v4/liveLiterature.ts, not changed) and the authors' full names and the preprint date, so that the listing names the
 * first authors and a year as it does for arXiv. The URL is built here with the same endpoint and parameters.
 */
export const INSPIRE_SEARCH_FIELDS = "control_number,titles,abstracts,arxiv_eprints,dois,publication_info,authors.full_name,preprint_date";
/** The INSPIRE search address of a query (the application's address with INSPIRE_SEARCH_FIELDS); page from 1 (M11a, 0.6.0; M10b F6). */
export function inspireSearchUrl(query: string, maxResults: number, page = 1): string {
  return `https://inspirehep.net/api/literature?${new URLSearchParams({ q: query, page: String(page), size: String(maxResults), fields: INSPIRE_SEARCH_FIELDS })}`;
}
/**
 * The arXiv search address of a query and a page of results (M11a, definition 0.6.0; M10b F6: a search could not go past its first
 * records). Page 1 is the application's address (v4/liveLiterature.ts, not changed); a later page asks arXiv to start after the
 * records of the pages before it (start), with the same parameters in the same order.
 */
export function arxivSearchUrl(query: string, maxResults: number, page = 1): string {
  if (page <= 1) return liveLiteratureQueryUrl({ id: "lw-search", provider: "arxiv", query, maxResults });
  return `https://export.arxiv.org/api/query?${new URLSearchParams({ search_query: query, start: String((page - 1) * maxResults), max_results: String(maxResults) })}`;
}
/**
 * Bounds of text extraction given to the application's decoder and PDF reader (M7; the values of the v5
 * reference toolSources.ts, wider than the application's own source packages: SOURCE_PACKAGE_LIMITS reads 300
 * pages and 2 MiB of text; docs/lightweight/runtime-defaults.md section 1).
 */
const DECODE_LIMITS = Object.freeze({ maxDecodedBytes: 128 * 1024 * 1024, maxMembers: 4096, maxTextBytes: 32 * 1024 * 1024, maxInventoryBytes: 2 * 1024 * 1024 });
const PDF_LIMITS = Object.freeze({ ...SOURCE_PACKAGE_LIMITS, maxTextBytes: 16 * 1024 * 1024, maxPdfPages: 2000 });
const TEX_EXTENSIONS = /\.(?:tex|ltx|bbl|bib|bst|sty|cls|cfg|def|clo)$/i;
/**
 * The decoder's reason for an archive member it does not read as text because of its file extension: a figure (FIGURE_EXTENSION),
 * or another file that may hold text the extraction then leaves out (TeX that a main file reads with \input, such as .tikz, .pgf
 * or .pdf_tex; a program; a README without an extension).
 */
const OTHER_EXTENSION = "unsupported_member_extension_requires_explicit_reader";
/** File extensions of figures: members with them are not text a reader of the paper needs, so they do not make an extraction partial (M9, F11; M9 review). */
const FIGURE_EXTENSION = /\.(?:png|jpe?g|gif|bmp|tiff?|webp|pdf|eps|epsf|epsi|ps)$/i;
/**
 * The longest request address the application's acquisition client accepts (server/src/v4/acquisitionHttp.ts
 * validateAcquisitionUrl, which refuses a longer one with the error it gives an address that is not an official endpoint).
 */
const MAX_ADDRESS_CHARACTERS = 8192;
/** How many identifiers one arXiv identifier lookup takes: as many as a search may return records (search.maxResults; M9 review). */
const identifierLookupMax = (): number => DEFAULT_TOOL_LIMITS["search.maxResults"].max;
const UPLOAD_HINT = "The user can upload the original file to this task (Upload Source); it is then listed as user-provided.";
/**
 * The decoder's reason for a member whose bytes are not valid UTF-8 (server/src/services/arxivSourceText.ts decodeText). M11a,
 * definition 0.6.0 (M10b F4): such a member without control bytes, in which the sequences that are not UTF-8 are at most one in
 * ten of its characters (the text rule of the request materials, materials.ts binaryReason), is extracted with each such sequence
 * shown as U+FFFD, and its location says how many; the original stays as it is. Before, a few stray bytes left the member out.
 */
const NOT_UTF8 = "invalid_utf8_requires_explicit_reader";
/** The decoder's reason for a member that is not a regular file (a directory record, a link or a device). */
const NON_REGULAR = "non_regular_archive_member_not_followed";
/**
 * The extractor named in the registry for a TeX source or archive (M11a, definition 0.6.0): the application's decoder, and the
 * lightweight reading of what it leaves out for reasons other than safety (M10b F4, F5; tools/archive.ts sourceMembers). An
 * earlier extraction by another extractor is not named again for the same bytes: its text may lack members this one extracts.
 */
export const SOURCE_TEXT_EXTRACTOR = "arxiv-source-text-extraction-v1+lightweight-text-v2";
/** The extractor that named TeX extractions before definition 0.6.0 (the decoder alone). */
const EARLIER_SOURCE_TEXT_EXTRACTORS = new Set(["arxiv-source-text-extraction-v1"]);
/**
 * Presentation bounds of the tool results that show lines (M11a, definition 0.6.0; docs/lightweight/runtime-defaults.md): read_file
 * with find shows at most findMatches lines and findBytes bytes (M10b F2); acquire and extract_source show at most previewLines lines
 * and previewBytes bytes of the main text they extracted (M10b F3); a line longer than lineBytes is cut there with a visible mark.
 */
export const LINE_RESULT_LIMITS = Object.freeze({ findMatches: 50, findBytes: 16 * 1024, previewLines: 40, previewBytes: 8 * 1024, lineBytes: 500 });
/**
 * Presentation bounds of the search result's own listing (flow 1.5.0, M287 part B, F3; owner-approved scope 2026-10-29): the output a
 * search returns, which every later request of the stage carries again, shows an abstract of at most abstractWholeUpTo characters
 * whole, with its line breaks, and cuts a longer one at a word boundary within its first abstractCharacters characters, its white
 * space written as single spaces, with a mark naming how many characters follow and the lines of the saved results that hold it
 * whole; the request address is left out. Characters are Unicode code points of the abstract with each run of white space read as
 * one space. The saved results (sources/search-<provider>-<tag>/results.md) stay the complete listing byte for byte (decision D21:
 * referenceMatch.ts parseSearchListing reads them), so read_file gives every abstract whole. The search description states both
 * numbers (tools.searchOutput.test.ts); docs/lightweight/runtime-defaults.md section 1. Presentation only, like LINE_RESULT_LIMITS:
 * no check, no registered limit.
 */
export const SEARCH_LISTING_LIMITS = Object.freeze({ abstractCharacters: 250, abstractWholeUpTo: 300 });

export interface SourceToolsOptions {
  /** app-data/lightweight/cache; null: no shared cache (every request is sent). */
  cacheRoot: string | null;
  /** Test seam only: an injected transport. Its responses are labelled injected_test and never count as a live retrieval. */
  fetch?: typeof fetch;
  pdfExtractor?: SourcePackagePdfExtractor;
  /** The arXiv queue (default: the one of this process). */
  arxivSpacing?: RequestSpacing;
  /** Clock of the backoff waits (tests use a virtual clock). */
  clock?: ToolClock;
  retryDelaysMs?: readonly number[];
  maxRetryAfterMs?: number;
  /** Store options of task writes (tests inject failures and crashes). */
  store?: StoreOptions;
  /** Hook before each write of the shared cache (tests). */
  cacheBeforeWrite?: (relative: string) => void | Promise<void>;
  timestamp?: () => string;
  /** Test seam only: smaller download limits than the application's ACQUISITION_LIMITS (never larger; the client refuses that). */
  acquisitionLimits?: Partial<AcquisitionLimits>;
}

type Outcome = ToolResult["outcome"];
const result = (outcome: Outcome, summary: string, output?: string, files?: readonly string[]): ToolResult =>
  ({ outcome, summary, ...(output !== undefined ? { output } : {}), ...(files?.length ? { files: [...new Set(files)] } : {}) });
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));
const sha256 = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
const count = (value: number) => value.toLocaleString("en-US");
const plural = (value: number, word: string) => `${count(value)} ${value === 1 ? word : word.endsWith("y") ? `${word.slice(0, -1)}ies` : `${word}s`}`;
/** Lines of a text, each with its line ending (a final line without one counts). */
const textLines = (text: string): string[] => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
/** One line as a result shows it, ending in a line feed: whole, or cut at maxBytes (a UTF-8 boundary) with a mark saying how much is left out. */
function shownLine(line: string, maxBytes: number, number: number): { text: string; cut: boolean } {
  const body = line.endsWith("\n") ? line.slice(0, -1) : line;
  const bytes = Buffer.from(body, "utf8");
  if (bytes.length <= maxBytes) return { text: `${body}\n`, cut: false };
  let end = maxBytes;
  while (end > 0 && (bytes[end] & 0xc0) === 0x80) end--;
  return { text: `${bytes.subarray(0, end).toString("utf8")} [line ${number} is cut here: ${count(bytes.length - end)} more bytes of it are not shown]\n`, cut: true };
}
const realpathNative = (target: string) => new Promise<string>((resolve, reject) => realpathCallback.native(target, (error, resolved) => (error ? reject(error) : resolve(resolved))));

/** A portable file name for extracted text (letters, digits, dot, dash and underscore; never a device name). */
function portableName(name: string): string {
  const stem = name.replaceAll("\\", "/").split("/").filter(Boolean).join("_").replace(/[^A-Za-z0-9._-]/g, "_").replace(/[. ]+$/, "").slice(0, 120);
  return stem && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(stem) ? stem : "source.txt";
}
const slug = (value: string) => value.replace(/[^A-Za-z0-9.-]+/g, "_").replace(/^[._]+|[._]+$/g, "").slice(0, 60) || "source";

/** One HTTP attempt as kept in tool-receipts/<operation>/http.json (the exact response bytes are beside it). */
interface HttpAttempt {
  url: string; attempt: number; waitedBeforeMs: number; startedAt: string; finishedAt: string; dispatched: boolean; status: string;
  httpStatus: number | null; headers: Record<string, string>; observedBytes: number; complete: boolean; bodyPath: string; bodySha256: string; error?: string;
}
/**
 * attempts 0: no request of this address was sent, because the operation's download budget was used up (budget names which part).
 * responseLimit: the bytes the last response could hold (the size limit of one download, or less when less was left of the
 * operation's budget), which a size refusal names (M9, defect F6).
 */
interface HttpOutcome { response: AcquisitionHttpReceipt; attempts: number; stoppedBy?: string; budget?: BudgetPart; responseLimit?: number }

/**
 * The download budget of one operation (ACQUISITION_LIMITS: requests, response bytes and request time), shared
 * by all its attempts and by the PDF after a missing TeX source (M7 review: a new client per attempt gave each
 * attempt the whole budget, up to six times the documented 24 MiB per operation). Request time is the time spent
 * in the acquisition client (the transfer and the client's own arXiv slot); the waits of the executor's arXiv
 * queue and of the backoff are not counted (they are bounded by retryDelaysMs and maxRetryAfterMs).
 */
type BudgetPart = "requests" | "bytes" | "time";
interface DownloadBudget { requests: number; bytes: number; ms: number }
/** Everything one operation needs: its task store, its label for directories, who asked, and its HTTP receipts. */
class Operation {
  readonly store: FileRunStore;
  readonly root: string;
  readonly taskId: string;
  readonly tag: string;
  readonly requestedBy: "model" | "user";
  readonly receiptsDir: string;
  readonly attempts: HttpAttempt[] = [];
  readonly receiptFiles: string[] = [];
  /** Registered safety limits that shaped this operation's result (M7). */
  readonly applied: AppliedLimit[] = [];
  /** Registered rewrites of this operation's request (M11a, definition 0.6.0: inspire-citation-by-record), by checkId. */
  readonly rewritten: string[] = [];
  /** Task files this operation wrote (the originals, extracted text, kept versions and working files; receipts are in receiptFiles). */
  readonly kept: string[] = [];
  /** Registrations or reading records of this operation that could not be written (the result says so). */
  readonly unrecorded: RecordNotWritten[] = [];
  /** What is left of the operation's download budget. */
  readonly budget: DownloadBudget;
  constructor(readonly input: ToolOperation, storeOptions: StoreOptions | undefined, readonly transport: "live" | "injected_test", readonly limits: AcquisitionLimits) {
    this.budget = { requests: limits.maxRequests, bytes: limits.maxTotalBytes, ms: limits.totalMs };
    this.root = path.resolve(input.taskRoot);
    this.store = new FileRunStore(this.root, storeOptions);
    this.taskId = path.basename(this.root);
    this.tag = sha256(input.opId).slice(0, 8);
    this.requestedBy = input.requestedBy ?? "model";
    this.receiptsDir = `${RECEIPTS_DIRECTORY}/${input.opId}`;
  }
  get signal(): AbortSignal { return this.input.signal; }
  details(): Pick<RegistrationDetails, "operation"> {
    return { operation: { opId: this.input.opId, tool: this.input.tool, ...(this.requestedBy === "model" ? { callId: this.input.callId, stageId: this.input.stageId } : {}) } };
  }
}

export class SourceTools implements ToolExecutor {
  readonly tools = SOURCE_TOOL_NAMES;
  private readonly cache: SourceCache | null;
  private readonly spacing: RequestSpacing;
  private readonly clock: ToolClock;
  private readonly retryDelaysMs: readonly number[];
  private readonly maxRetryAfterMs: number;
  private readonly acquisitionLimits: AcquisitionLimits;

  constructor(private readonly options: SourceToolsOptions) {
    this.acquisitionLimits = { ...ACQUISITION_LIMITS, ...options.acquisitionLimits };
    this.cache = options.cacheRoot ? new SourceCache(options.cacheRoot, { beforeWrite: options.cacheBeforeWrite }) : null;
    this.spacing = options.arxivSpacing ?? arxivSpacing();
    this.clock = options.clock ?? REAL_TOOL_CLOCK;
    this.retryDelaysMs = options.retryDelaysMs ?? SOURCE_TOOL_DEFAULTS.retryDelaysMs;
    this.maxRetryAfterMs = options.maxRetryAfterMs ?? SOURCE_TOOL_DEFAULTS.maxRetryAfterMs;
  }

  private now(): string { return this.options.timestamp?.() ?? new Date().toISOString(); }
  private get transport(): "live" | "injected_test" { return this.options.fetch ? "injected_test" : "live"; }

  async execute(input: ToolOperation): Promise<ToolResult> {
    const op = new Operation(input, this.options.store, this.transport, this.acquisitionLimits);
    op.signal.throwIfAborted();
    // Record lines an earlier operation of this task could not write are tried again first (provenance.ts).
    await writeHeldRecords(op.store);
    let outcome: ToolResult;
    try { outcome = await this.run(op); }
    catch (error) {
      // A task file that could not be written (or read) ends the operation; the result names it and what was kept before.
      // extract_source sends no request: the receipt it keeps is its archive inventory, and the sentence names it so (the
      // post-M8 sweep review left "Its HTTP receipts" here for a milestone that may change tool result text; M9 does).
      if (!(error instanceof StorageIoError) || op.signal.aborted) throw error;
      const receipts = op.input.tool === "extract_source" ? "Its archive inventory is kept" : "Its HTTP receipts are kept";
      outcome = result("failed", `A task file could not be ${error.operation === "read" || error.operation === "list" ? "read" : "written"} (${errorText(error).replace(/\.+$/, "")}), so the operation stopped there.${op.kept.length
        ? ` Kept before that: ${[...new Set(op.kept)].join(", ")}.` : " Nothing it produced was kept."}${op.receiptFiles.length ? ` ${receipts} in ${op.receiptsDir}/.` : ""}`,
        undefined, [...op.kept, ...op.receiptFiles]);
    }
    const unrecorded = this.unrecordedText(op);
    if (unrecorded) outcome = { ...outcome, summary: `${outcome.summary} ${unrecorded}` };
    const checks = [...new Set([...op.applied.map(limit => limit.checkId as string), ...op.rewritten])];
    return checks.length ? { ...outcome, limits: checks } : outcome;
  }

  /** Registers files of this operation; a registration that cannot be written is held and stated in the result (provenance.ts). */
  private async register(op: Operation, registrations: readonly Registration[]): Promise<void> {
    try { await registerFiles(op.store, registrations, this.now()); }
    catch (error) { if (!(error instanceof RecordNotWritten)) throw error; op.unrecorded.push(error); }
  }

  /** Records what read_file supplied; a record that cannot be written is held and stated in the result. */
  private async recordReading(op: Operation, record: ReadingRecord): Promise<void> {
    try { await appendReadingRecord(op.store, record); }
    catch (error) { if (!(error instanceof RecordNotWritten)) throw error; op.unrecorded.push(error); }
  }

  /**
   * What the result says about records of this operation still unwritten when it ends (a held line written by a
   * later registration of the same operation is no longer named): which files are kept without their registration,
   * and whether its reading record is missing.
   */
  private unrecordedText(op: Operation): string {
    if (!op.unrecorded.length) return "";
    const held = heldRecords(op.store);
    const paths = [...new Set(held.registrations.filter(line => line.event === "registered" && line.operation?.opId === op.input.opId).map(line => line.path))];
    const reading = held.readings.some(line => { try { return (JSON.parse(line) as { opId?: unknown }).opId === op.input.opId; } catch { return false; } });
    const reason = (record: string) => op.unrecorded.find(error => error.record === record)?.reason ?? "the write failed";
    const one = paths.length === 1;
    return [
      paths.length ? `The registration of ${paths.join(", ")} in run/files.jsonl could not be written (${reason("run/files.jsonl")}). ${one ? "The file is" : "The files are"} kept as named`
        + ` and read_file reads ${one ? "it" : "them"}; until the registration is written (it is tried again before this task's next tool operation), list_files shows no origin`
        + ` for ${one ? "it" : "them"} and later requests do not list ${one ? "it" : "them"} among the task's files.` : "",
      reading ? `The record of this reading in run/reading.jsonl could not be written (${reason("run/reading.jsonl")}); the content was supplied all the same, and the record is tried again before this task's next tool operation.` : "",
    ].filter(Boolean).join(" ");
  }

  private async run(op: Operation): Promise<ToolResult> {
    const input = op.input;
    switch (input.tool) {
      case "search": return this.search(op);
      case "acquire": return this.acquire(op);
      case "extract_source": return this.extractSource(op);
      case "list_files": return this.listFiles(op);
      case "read_file": return this.readFile(op);
      case "write_file": return this.writeFile(op);
      default: return result("failed", `${input.tool} is not carried out by the source tools of this build (program execution arrives with M11a); nothing was run.`);
    }
  }

  // ---------------------------------------------------------------- task paths

  /**
   * The on-disk check of a task path the checks of the request already accepted: resolved by the operating
   * system (links, junctions and short 8.3 names), it must stay in the task, outside service/, and name no
   * engine lock or temporary file; M13a (the coordinator's rulings on part D's N21 and decision D26): nor final/ or a
   * manuscript PDF attempt (toolRequests.ts isLocalOnlyPath), apart from the narrow current-presentation read exception below.
   * Returns a failure text, or null.
   */
  private async outsideTaskFiles(op: Operation, relative: string): Promise<string | null> {
    const resolved = await this.resolveTaskPath(op, relative);
    if ("refused" in resolved) return resolved.refused;
    const canonical = resolved.realParts.join("/");
    if (/^sources\/extract-current-manuscript-[a-f0-9]{8}(?:\/|$)/.test(canonical)) {
      if (canonical !== relative || op.input.tool !== "read_file") return `${relative} is current-PDF extraction text; only its canonical read_file path may be used.`;
      try {
        const file = (await readFileRegistry(op.store)).find(file => file.path === relative && file.status === "in_use");
        const access = await currentManuscriptPresentationAccess(op.store, op.input.stageId);
        if (!file?.extraction || access.kind !== "available" || !access.pdfPath || file.extraction.from !== access.pdfPath
          || file.extraction.fromSha256 !== sha256(await op.store.readBytes(access.pdfPath)) || file.sha256 !== sha256(await op.store.readBytes(relative)))
          return `${relative} is not unchanged text bound to the current selected PDF; it was not read.`;
      } catch { return `${relative} has no safely readable current-PDF extraction identity; it was not read.`; }
    }
    return null;
  }

  /** outsideTaskFiles, with the path's segments as they are on disk when it is not refused (list_files leaves out entries by them). */
  private async resolveTaskPath(op: Operation, relative: string): Promise<{ refused: string } | { realParts: string[] }> {
    const parts = relative ? relative.split("/") : [];
    let presentationRead = false;
    if (isCurrentPresentationReadCandidate(parts, op.input.tool)) {
      const access = await currentManuscriptPresentationAccess(op.store, op.input.stageId);
      presentationRead = access.kind === "available" && (relative === access.pdfPath || relative === access.logPath);
    }
    if (isEngineInternalPath(parts) || (parts.length && isServiceDirectory(parts[0]))) return { refused: `${relative} is not a task file for the tools (service records, engine lock and temporary files are excluded).` };
    if (isLocalOnlyPath(parts) && !presentationRead) return { refused: `${relative} is not a task file for the tools (${LOCAL_ONLY_EXCLUDED} are excluded).` };
    let realRoot: string;
    try { realRoot = await realpathNative(op.root); } catch (error) { return { refused: `The task directory could not be resolved: ${errorText(error)}.` }; }
    for (let depth = parts.length; depth >= 0; depth--) {
      let real: string;
      try { real = await realpathNative(path.join(op.root, ...parts.slice(0, depth))); }
      catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") continue; return { refused: `${relative} could not be resolved: ${errorText(error)}.` }; }
      const inside = path.relative(realRoot, path.join(real, ...parts.slice(depth)));
      if (inside.startsWith("..") || path.isAbsolute(inside)) return { refused: `${relative} resolves outside this task directory; it was not used.` };
      const realParts = inside ? inside.split(path.sep) : [];
      if (isEngineInternalPath(realParts) || (realParts.length && isServiceDirectory(realParts[0]))) return { refused: `${relative} resolves to a file that is not a task file for the tools (service records, engine lock and temporary files are excluded).` };
      if (isLocalOnlyPath(realParts) && !(presentationRead && realParts.join("/") === relative)) return { refused: `${relative} resolves to a file that is not a task file for the tools (${LOCAL_ONLY_EXCLUDED} are excluded).` };
      return { realParts };
    }
    return { realParts: parts };
  }

  private notReadable(relative: string, error: unknown): ToolResult {
    const code = (error as StorageIoError).code ?? (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return result("failed", `${relative} does not exist in this task. List a directory with list_files to see its files.`);
    if (code === "EISDIR") return result("failed", `${relative} is a directory; list it with list_files.`);
    if (/links and junctions/i.test(errorText(error))) return result("failed", `${relative} passes through a link or junction, which the tools do not follow; it was not read.`);
    return result("failed", `${relative} could not be read: ${errorText(error)}`);
  }

  // ---------------------------------------------------------------- list_files and read_file

  private async listFiles(op: Operation): Promise<ToolResult> {
    const relative = typeof op.input.params.path === "string" ? op.input.params.path : "";
    const resolved = await this.resolveTaskPath(op, relative);
    if ("refused" in resolved) return result("failed", resolved.refused);
    const kind = relative ? await op.store.pathKind(relative).catch(error => error as Error) : "directory";
    if (kind instanceof Error) return this.notReadable(relative, kind);
    if (kind === "missing") return result("failed", `${relative} does not exist in this task.`);
    if (kind !== "directory") return result("failed", `${relative} is not a directory; read a file with read_file.`);
    // M13a: final/ at the root and the manuscript/ of a stage's presentations are left out by the directory's real segments as well (an
    // 8.3 alias of presentations/ names no "presentations").
    const names = (await op.store.list(relative)).filter(name => !isEngineInternalPath(relative ? [...relative.split("/"), name] : [name]) && !(relative === "" && isServiceDirectory(name))
      && !isLocalOnlyPath(relative ? [...relative.split("/"), name] : [name]) && !isLocalOnlyPath([...resolved.realParts, name]));
    const registry = new Map((await readFileRegistry(op.store).catch(() => [] as RegisteredFile[])).filter(file => file.status === "in_use").map(file => [file.path, file]));
    const lines: string[] = [];
    for (const name of names) {
      const child = relative ? `${relative}/${name}` : name;
      const childKind = await op.store.pathKind(child).catch(() => "other" as const);
      if (childKind === "directory") { lines.push(`- ${child}/ (directory)`); continue; }
      if (childKind !== "file") { lines.push(`- ${child} (not a regular file; not read by the tools)`); continue; }
      const size = await op.store.fileSize(child).catch(() => null);
      const origin = registry.get(child);
      lines.push(`- ${child} (file${size === null ? "" : `, ${count(size)} bytes`}${origin ? `; ${describeOrigin(origin)}` : ""})`);
    }
    const where = relative || "the task directory";
    return result("completed", `${plural(names.length, "entry")} in ${where}. Listing is not reading.`,
      `${relative ? `Directory ${relative}` : "The task directory (service records, final/ with the local part of the Final Report, and engine lock and temporary files are not listed)"}:\n${lines.join("\n") || "(empty)"}\n`);
  }

  private async readFile(op: Operation): Promise<ToolResult> {
    const relative = String(op.input.params.path ?? "");
    const refused = await this.outsideTaskFiles(op, relative);
    if (refused) return result("failed", refused);
    let bytes: Buffer;
    try { bytes = await op.store.readBytes(relative); } catch (error) { return this.notReadable(relative, error); }
    if (isCurrentPresentationReadCandidate(relative.split("/"), op.input.tool)) {
      const refusedAfterRead = await this.outsideTaskFiles(op, relative);
      if (refusedAfterRead) return result("failed", refusedAfterRead);
      const read = await this.readBytesAsText(op, relative, bytes);
      return { ...read, summary: `${read.summary} Current selected presentation bytes only; a compiler-log/text/hex reading is not page-pixel inspection or visual acceptance.` };
    }
    return this.readBytesAsText(op, relative, bytes);
  }

  /**
   * What read_file shows of a file's bytes with the operation's startLine, endLine and find, and the reading record it writes. Also
   * what acquire and extract_source show of the main text when they are given these parameters (M11a review fix batch 1; M10b F3:
   * the body of a paper just obtained is read in the operation that obtains it), recorded as supplied by that tool (suppliedBy).
   */
  private async readBytesAsText(op: Operation, relative: string, bytes: Buffer, suppliedBy?: ReadingRecord["suppliedBy"]): Promise<ToolResult> {
    const digest = sha256(bytes);
    const base = { schemaVersion: 1 as const, at: this.now(), path: relative, sha256: digest, bytes: bytes.length, opId: op.input.opId, requestedBy: op.requestedBy, ...(suppliedBy ? { suppliedBy } : {}) };
    // The rule of the request materials (materials.ts binaryReason; M9 F2): text with a few control characters or bytes that
    // are not UTF-8 is text, a NUL and such bytes shown as symbols; the result says why a file is binary, and how the
    // characters of a text that cannot go into a request as they are were shown.
    const binary = binaryReason(relative, bytes);
    const find = typeof op.input.params.find === "string" ? op.input.params.find : null;
    if (binary !== null) {
      const excerpt = binaryExcerpt(relative, bytes);
      await this.recordReading(op, { ...base, totalLines: null, byteRanges: excerpt.ranges, representation: "hex" });
      const shown = excerpt.complete ? "all its bytes are shown as hex" : `bytes ${excerpt.ranges.map(range => `${range.start}-${range.end}`).join(" and ")} of it are shown as hex`;
      return result("completed", `${relative} is a binary file of ${count(bytes.length)} bytes (${binary}); ${shown}.${find !== null ? " find was not used: it looks for text in the lines of a text file." : ""} Use extract_source for a PDF or a source archive.`,
        `${excerpt.text}\n`, [relative]);
    }
    if (find !== null && /[\r\n]/.test(find)) return result("failed", `find looks for text within one line, and the text given holds a line break; ${relative} was not read. Give the text of one line.`);
    const facts = textFacts(bytes);
    const nulNote = facts.nul || facts.notUtf8
      ? ` It is read as text: ${facts.notUtf8 ? "UTF-8" : "valid UTF-8"} with ${plural(facts.controls, "control character")}${facts.notUtf8
        ? ` and ${plural(facts.notUtf8, "sequence")} of bytes that ${facts.notUtf8 === 1 ? "is" : "are"} not UTF-8` : ""} in ${count(facts.characters)} characters; ${[
        facts.nul ? `its ${plural(facts.nul, "NUL character")} ${facts.nul === 1 ? "is" : "are"} shown as ${NUL_SYMBOL} (U+2400)` : "",
        facts.notUtf8 ? `each sequence that is not UTF-8 is shown as ${REPLACEMENT_SYMBOL} (U+FFFD)` : ""].filter(Boolean).join(" and ")}.` : "";
    const text = shownText(bytes);
    const lines = textLines(text);
    const total = lines.length;
    if (!total) {
      await this.recordReading(op, { ...base, totalLines: 0, representation: "text" });
      return result("completed", `${relative} is empty.`, `(${relative} is empty)\n`, [relative]);
    }
    const start = typeof op.input.params.startLine === "number" ? op.input.params.startLine : 1;
    const requestedEnd = typeof op.input.params.endLine === "number" && op.input.params.endLine > 0 ? op.input.params.endLine : total;
    if (start > total) return result("failed", `${relative} has ${plural(total, "line")}; startLine ${start} lies past its end. Choose startLine from 1 to ${total}.`);
    if (requestedEnd < start) return result("failed", `endLine ${requestedEnd} comes before startLine ${start}. Choose endLine from ${start} to ${total}, or 0 to read to the end.`);
    const end = Math.min(requestedEnd, total);
    if (find !== null) return this.findInFile(op, { relative, digest, base, lines, total, start, end, requestedEnd, find, nulNote });
    // M9 defect F9 (definition 0.5.0): each line supplied is shown after its line number and "| ", so that a location can be
    // given as a line range without counting lines; the numbers are not part of the file (its sha256 and the reading record
    // are of its bytes). Request materials are not numbered.
    const width = String(end).length;
    const content = lines.slice(start - 1, end).map((line, index) => `${String(start + index).padStart(width, " ")}${LINE_NUMBER_SEPARATOR}${line}`).join("");
    await this.recordReading(op, { ...base, totalLines: total, startLine: start, endLine: end, representation: "text" });
    const whole = start === 1 && end === total;
    return result("completed", `Supplied ${relative}, ${whole ? `all ${plural(total, "line")}` : `lines ${start}-${end} of ${total}`}${requestedEnd > total ? ` (the file ends at line ${total})` : ""}; each line is shown after its line number and "${LINE_NUMBER_SEPARATOR.trimEnd()}", which are not part of the file.${nulNote}`,
      `----- begin lines ${start}-${end} of ${total} of ${relative} (sha256 ${digest.slice(0, 16)}; line numbers added) -----\n${content}${content.endsWith("\n") ? "" : "\n"}----- end lines ${start}-${end} of ${relative} -----\n`, [relative]);
  }

  /**
   * read_file with find (M11a, definition 0.6.0; M10b F2: the file tool could not look inside a file, so a model without a
   * shell read whole files to find one section): the lines of the range that contain the text, letter case ignored, each after
   * its line number, at most LINE_RESULT_LIMITS.findMatches lines and findBytes bytes, a line longer than lineBytes cut there
   * with a mark. The result counts every matching line of the range and says which were not shown; the reading record names
   * the lines supplied (and the range searched). A literal text, never a pattern: nothing the model writes is run.
   */
  private async findInFile(op: Operation, input: { relative: string; digest: string; base: Omit<ReadingRecord, "totalLines" | "representation">; lines: string[]; total: number;
    start: number; end: number; requestedEnd: number; find: string; nulNote: string }): Promise<ToolResult> {
    const { relative, digest, base, lines, total, start, end, requestedEnd, find, nulNote } = input;
    const needle = find.toLowerCase();
    const matches: number[] = [];
    for (let index = start - 1; index < end; index++) if (lines[index].toLowerCase().includes(needle)) matches.push(index + 1);
    const width = String(end).length;
    const shown: number[] = [];
    const cut: number[] = [];
    let content = "";
    for (const number of matches) {
      if (shown.length >= LINE_RESULT_LIMITS.findMatches) break;
      const line = shownLine(lines[number - 1], LINE_RESULT_LIMITS.lineBytes, number);
      const text = `${String(number).padStart(width, " ")}${LINE_NUMBER_SEPARATOR}${line.text}`;
      if (shown.length && Buffer.byteLength(content + text) > LINE_RESULT_LIMITS.findBytes) break;
      content += text;
      shown.push(number);
      if (line.cut) cut.push(number);
    }
    const range = start === 1 && end === total ? `all ${plural(total, "line")}` : `lines ${start}-${end} of ${total}`;
    const quoted = JSON.stringify(find);
    await this.recordReading(op, { ...base, totalLines: total, representation: "text", find, searchedLines: { start, end }, suppliedLines: shown, ...(cut.length ? { cutLines: cut } : {}) });
    const past = requestedEnd > total ? ` (the file ends at line ${total})` : "";
    if (!matches.length)
      return result("completed", `No line of ${relative} contains ${quoted} (letter case ignored) in ${range}${past}; nothing of the file is shown. This says only that this text does not occur there.${nulNote}`,
        `----- no line of ${relative} (${range}; sha256 ${digest.slice(0, 16)}) contains ${quoted}, letter case ignored -----\n`, [relative]);
    const all = shown.length === matches.length;
    const cutNote = cut.length ? ` ${plural(cut.length, "line")} longer than ${count(LINE_RESULT_LIMITS.lineBytes)} bytes ${cut.length === 1 ? "is" : "are"} cut where marked.` : "";
    return result("completed", `${plural(matches.length, "line")} of ${relative} (${range}${past}) contain${matches.length === 1 ? "s" : ""} ${quoted} (letter case ignored); ${all ? (matches.length === 1 ? "it is" : "all are") : `the first ${count(shown.length)} are`} shown, each after its line number and "${LINE_NUMBER_SEPARATOR.trimEnd()}", which are not part of the file${all ? "" : ` (at most ${count(LINE_RESULT_LIMITS.findMatches)} lines and ${count(LINE_RESULT_LIMITS.findBytes / 1024)} KB are shown; the other matching lines are ${matches.slice(shown.length, shown.length + 20).join(", ")}${matches.length - shown.length > 20 ? ", …" : ""}, and a narrower range or a longer text shows fewer)`}. Only these lines were supplied; read a range around them to see their context.${cutNote}${nulNote}`,
      `----- lines of ${relative} containing ${quoted}, letter case ignored (${range}; sha256 ${digest.slice(0, 16)}; line numbers added) -----\n${content}${content.endsWith("\n") ? "" : "\n"}----- end of the lines containing ${quoted} -----\n`, [relative]);
  }

  // ---------------------------------------------------------------- write_file

  private async writeFile(op: Operation): Promise<ToolResult> {
    const relative = String(op.input.params.path ?? "");
    const content = op.input.params.content;
    if (!relative.startsWith("working/") || typeof content !== "string") return result("failed", "write_file writes text content beneath working/ only; nothing was written.");
    const refused = await this.outsideTaskFiles(op, relative);
    if (refused) return result("failed", refused);
    const kind = await op.store.pathKind(relative).catch(error => error as Error);
    if (kind instanceof Error) return this.notReadable(relative, kind);
    if (kind === "directory" || kind === "other" || kind === "blocked") return result("failed", `${relative} cannot be written: ${kind === "blocked" ? "a part of its directory path is a file" : `it is ${kind === "directory" ? "a directory" : "not a regular file"}`}. Nothing was written.`);
    let previous: string | null = null;
    if (kind === "file") {
      const old = await op.store.readBytes(relative);
      previous = `${WRITE_HISTORY_DIRECTORY}/${this.now().replace(/[^0-9A-Za-z]/g, "")}-${op.tag}/${relative.slice("working/".length)}`;
      await op.store.writeText(previous, old);
      op.kept.push(previous);
    }
    await op.store.writeText(relative, content);
    op.kept.push(relative);
    const bytes = Buffer.from(content, "utf8");
    await this.register(op, [{ path: relative, origin: op.requestedBy === "model" ? "model_written" : "user_provided", requestedBy: op.requestedBy, bytes,
      ...op.details(), ...(previous ? { previousVersion: previous } : {}),
      ...(op.requestedBy === "user" ? { note: "Written by the user through the tools route." } : {}) }]);
    return result("completed", `Saved ${relative} (${count(bytes.length)} bytes, ${plural(textLines(content).length, "line")})${previous ? `; its previous content is kept at ${previous}` : ""}. Saving does not run or check the content.`,
      undefined, previous ? [relative, previous] : [relative]);
  }

  // ---------------------------------------------------------------- HTTP with the queue and the backoff

  /** A client for one attempt, bounded by what is left of the operation's download budget. */
  private client(op: Operation): BoundedAcquisitionClient {
    const fetchImpl = this.options.fetch;
    const { budget, limits } = op;
    return new BoundedAcquisitionClient({ ...this.options.acquisitionLimits, maxRequests: budget.requests, maxTotalBytes: budget.bytes,
      maxResponseBytes: Math.min(limits.maxResponseBytes, budget.bytes), totalMs: Math.floor(budget.ms) },
    { signal: op.signal, ...(fetchImpl ? { transport: { mode: "injected_test" as const, send: (url: string, init: RequestInit) => fetchImpl(url, init) } } : {}) });
  }

  /** The part of the operation's download budget too small for another request, if any (too little time: less than a second, or less than the per-request time when that is shorter). */
  private exhausted(op: Operation): BudgetPart | null {
    const { budget, limits } = op;
    if (budget.requests < 1) return "requests";
    if (budget.bytes < 1) return "bytes";
    if (budget.ms < Math.min(1000, limits.requestMs)) return "time";
    return null;
  }

  /** Saves one attempt's response bytes and the receipt list (tool-receipts/<operation>/http.json). */
  private async keepReceipt(op: Operation, response: AcquisitionHttpReceipt, attempt: number, waitedBeforeMs: number): Promise<void> {
    const bodyPath = `${op.receiptsDir}/http-${String(op.attempts.length + 1).padStart(3, "0")}.bin`;
    const body = Buffer.from(response.rawResponse.contentBase64, "base64");
    await op.store.writeText(bodyPath, body);
    op.attempts.push({ url: response.requestUrl, attempt, waitedBeforeMs, startedAt: response.startedAt, finishedAt: response.finishedAt, dispatched: response.dispatched,
      status: response.status, httpStatus: response.httpStatus, headers: response.headers, observedBytes: response.observedBytes, complete: response.rawResponse.complete,
      bodyPath, bodySha256: sha256(body), ...(response.error ? { error: response.error } : {}) });
    const receipt = `${op.receiptsDir}/http.json`;
    await op.store.writeJson(receipt, { schemaVersion: 1, opId: op.input.opId, tool: op.input.tool, transport: op.transport,
      liveRetrievalPerformed: op.transport === "live" && op.attempts.some(item => item.dispatched), attempts: op.attempts });
    op.receiptFiles.push(bodyPath, receipt);
  }

  /**
   * One GET with the arXiv queue and the bounded backoff: HTTP 429, 502, 503 and 504 and a connection that
   * failed before any response are tried again after the backoff delays (or a longer Retry-After up to the
   * limit); anything else is final. Every attempt's response is kept. Never throws for an HTTP outcome.
   */
  private async get(op: Operation, url: string, options: { retries?: boolean } = {}): Promise<HttpOutcome> {
    const arxiv = /^https:\/\/(?:export\.)?arxiv\.org\//.test(url);
    let waitedBeforeMs = 0;
    let last: AcquisitionHttpReceipt | null = null;
    let responseLimit: number | undefined;
    for (let attempt = 1; ; attempt++) {
      // The operation's download budget is shared by its attempts: when too little is left, no further request is sent.
      const exhausted = this.exhausted(op);
      if (exhausted) {
        const stoppedBy = budgetText(exhausted, op.limits);
        if (last) return { response: last, attempts: attempt - 1, stoppedBy, budget: exhausted, responseLimit };
        const at = this.now();
        return { response: { requestUrl: url, startedAt: at, finishedAt: at, dispatched: false, status: "failed", httpStatus: null, headers: {}, observedBytes: 0,
          rawResponse: { contentBase64: "", sha256: sha256(""), byteLength: 0, complete: false } }, attempts: 0, stoppedBy, budget: exhausted };
      }
      // An address the client refuses for its length is never sent, so it takes no slot of arXiv's queue.
      if (arxiv && url.length <= MAX_ADDRESS_CHARACTERS) waitedBeforeMs += await this.spacing.reserve(op.signal);
      const client = this.client(op);
      const started = performance.now();
      let response: AcquisitionHttpReceipt;
      let used: ReturnType<BoundedAcquisitionClient["snapshot"]> | undefined;
      try { response = await client.get(url); }
      finally {
        used = client.snapshot();
        op.budget.requests -= used.dispatchedRequests;
        op.budget.bytes -= used.responseBytesObserved;
        op.budget.ms -= performance.now() - started;
      }
      // What this response could hold, as the client computes it: the smaller of one download's size limit and what was
      // left of the budget before it (bytes of redirects answered earlier in the same attempt count against the budget).
      responseLimit = Math.max(0, Math.min(used.limits.maxResponseBytes, used.limits.maxTotalBytes - (used.responseBytesObserved - response.observedBytes)));
      last = response;
      await this.keepReceipt(op, response, attempt, waitedBeforeMs);
      op.signal.throwIfAborted();
      if (response.status === "ok" && response.rawResponse.complete) return { response, attempts: attempt, responseLimit };
      const retryable = [429, 502, 503, 504].includes(response.httpStatus ?? 0)
        || (response.status === "failed" && response.httpStatus === null && !/payload_too_large|content_encoding|redirect|non_public|budget_exhausted|official HTTPS endpoint/.test(response.error ?? ""));
      if (!retryable || attempt > this.retryDelaysMs.length || options.retries === false) return { response, attempts: attempt, responseLimit };
      const asked = retryAfterMs(response.headers["retry-after"], response.finishedAt);
      if (asked !== null && asked > this.maxRetryAfterMs) return { response, attempts: attempt, responseLimit, stoppedBy: `the service asked to wait ${Math.round(asked / 1000)} s (Retry-After), longer than the ${Math.round(this.maxRetryAfterMs / 1000)} s the tools wait` };
      const wait = Math.max(this.retryDelaysMs[attempt - 1], asked ?? 0);
      await this.clock.sleep(wait, op.signal);
      waitedBeforeMs = wait;
    }
  }

  /** How an HTTP outcome that is not a complete success reads to the model; a registered safety limit behind it is named. */
  private describeFailure(op: Operation, outcome: HttpOutcome, what: string): string {
    const { response } = outcome;
    // The byte budget of the operation is the download size limit of the registry, like the client's own byte bounds.
    const limit = httpLimit(response, outcome.responseLimit, op.limits) ?? (outcome.budget === "bytes"
      ? limitApplied("file-size-and-disk-protection", `the operation's download budget of ${mib(op.limits.maxTotalBytes)} of responses is used up, so no further request was sent`) : null);
    if (limit) op.applied.push(limit);
    if (!outcome.attempts) return `${what}: not requested, because ${outcome.stoppedBy}.${limit ? ` ${limitSentence(limit)}` : ""} This is not evidence that the paper or result does not exist.`;
    // An address too long for the client was never sent; the client's error names an official endpoint, which is not the reason (M9 review).
    if (addressTooLong(response)) return `${what}: not sent (its address is too long).${limit ? ` ${limitSentence(limit)}` : ""} This is not evidence that the paper or result does not exist.`;
    // A response the size limit refused is said to be refused by it; the HTTP status it came with is no failure of the server (M9, defect F6).
    const status = sizeRefused(response) ? `refused by the download size limit${response.httpStatus !== null ? ` (the server answered HTTP ${response.httpStatus})` : ""}`
      : response.httpStatus !== null ? `HTTP ${response.httpStatus}${response.httpStatus === 429 ? " (rate limited)" : [502, 503, 504].includes(response.httpStatus) ? " (service unavailable)" : ""}`
        : response.dispatched ? "no complete response" : "no request could be completed";
    return `${what}: ${status}${response.error && !sizeRefused(response) ? ` (${response.error})` : ""} after ${plural(outcome.attempts, "attempt")}${outcome.stoppedBy ? `; ${outcome.stoppedBy}` : ""}.${limit ? ` ${limitSentence(limit)}` : ""} This is not evidence that the paper or result does not exist.`;
  }

  // ---------------------------------------------------------------- search

  private async search(op: Operation): Promise<ToolResult> {
    const params = op.input.params;
    const provider = params.provider === "inspire" ? "inspire" : "arxiv";
    // The query as sent and as keyed: surrounding and repeated white space removed (the indices ignore it).
    const written = normalizeQuery(String(params.query ?? ""));
    const maxResults = typeof params.maxResults === "number" ? params.maxResults : SOURCE_TOOL_DEFAULTS.searchResults;
    // M11a, definition 0.6.0 (M10b F6): a page of results, from 1; page N gives the records after the first N-1 pages of maxResults each.
    const page = typeof params.page === "number" && params.page > 1 ? params.page : 1;
    // M11a, definition 0.6.0 (M10b F7; registry inspire-citation-by-record): an INSPIRE citation search that names the cited work by
    // its arXiv identifier is sent by the work's record number, found by a lookup at INSPIRE; without exactly one record it is not sent.
    const citation = provider === "inspire" ? await this.citationByRecord(op, written) : null;
    if (citation && "refused" in citation) return citation.refused;
    const query = citation?.query ?? written;
    // At arXiv, a query that names identifiers only goes as the identifier lookup (id_list), one record per identifier;
    // its cache key names the identifiers, never the query text, so it is kept apart from a search of the same text (M9, F4).
    // M9 review: one lookup takes at most as many identifiers as a search may return records; the rest are named, not sent.
    const identifiers = provider === "arxiv" ? arxivIdentifiersOnly(query) : null;
    const lookup = identifiers ? identifiers.slice(0, identifierLookupMax()) : null;
    const notLookedUp = identifiers ? identifiers.slice(identifierLookupMax()) : [];
    const pageOf = lookup ? 1 : page;
    const url = lookup ? arxivIdListUrl(lookup) : provider === "inspire" ? inspireSearchUrl(query, maxResults, pageOf) : arxivSearchUrl(query, maxResults, pageOf);
    // An INSPIRE search asks for author names from definition 0.5.0 on (F8): its key names the fields, so a result saved before without them is not reused.
    // A later page (0.6.0) is keyed by its number; the first page keeps the key it had.
    const paged = pageOf > 1 ? { page: pageOf } : {};
    const request = lookup ? { provider, idList: lookup, transport: op.transport } : provider === "inspire" ? { provider, query, maxResults, ...paged, fields: INSPIRE_SEARCH_FIELDS, transport: op.transport }
      : { provider, query, maxResults, ...paged, transport: op.transport };
    const key = SourceCache.key("search", request);
    // M9 review: a lookup that names an identifier without a version is never answered from the shared cache, nor saved in it:
    // the version arXiv serves for such an identifier can change, and the lookup is how the model learns the version it serves now.
    const reusable = !lookup || lookup.every(id => parseAcquisitionArxivId(id).version !== null);
    const queryNotes = identifiers ? [
      "The query names arXiv identifiers only, so it was sent as arXiv's identifier lookup (id_list), not as a search.",
      ...(notLookedUp.length ? [`The query names ${count(identifiers.length)} arXiv identifiers; one identifier lookup takes at most ${count(identifierLookupMax())}, so the first ${count(identifierLookupMax())} were looked up and ${notLookedUp.length === 1 ? "this one was" : `these ${count(notLookedUp.length)} were`} not: ${notLookedUp.join(", ")}. Another search can look ${notLookedUp.length === 1 ? "it" : "them"} up.`] : []),
      ...(typeof params.maxResults === "number" ? [`maxResults (${params.maxResults}) is not used by an identifier lookup, which returns one record per identifier.`] : []),
      ...(page > 1 ? [`page (${page}) is not used by an identifier lookup, which returns one record per identifier.`] : []),
    ] : provider === "arxiv" ? arxivMixedIdentifierNote(query) : [...(citation ? [citation.note] : []), ...inspireCitationNote(query)];
    const readResults = (bytes: Buffer): ReturnType<typeof parseArxivAtom> => {
      const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
      // A page past the last record: the index answers with no records and the number available, which the application's
      // parsers read as inconsistent; it is a page with no records (M11a, 0.6.0).
      if (pageOf > 1) { const past = pastTheLastRecord(provider, text); if (past) return past; }
      return provider === "arxiv" ? parseArxivAtom(text) : parseInspireLiterature(text);
    };
    let hit = reusable ? await this.cache?.read("search", key, ["response"]) ?? null : null;
    let parsed: ReturnType<typeof parseArxivAtom> | null = null;
    const notes: string[] = [];
    if (hit) {
      // A saved response that no longer reads as search results is set aside and the request is sent again,
      // so it does not fail the same way in every task (M7 review).
      try { parsed = readResults(hit.files.get("response")!); }
      catch (error) {
        await this.cache!.discard("search", key);
        notes.push(`A saved result of this request could not be read as search results (${errorText(error).replace(/\.+$/, "")}); it was set aside in the shared cache and the request was sent again.`);
        hit = null;
      }
    }
    let responseBytes: Buffer;
    let obtained: { mode: "live" | "injected_test" | "reused"; obtainedAt: string; obtainedInTask?: string; obtainedByOperation?: string };
    if (hit && parsed) {
      responseBytes = hit.files.get("response")!;
      obtained = reuseOf(hit);
    } else {
      const outcome = await this.get(op, url);
      if (!(outcome.response.status === "ok" && outcome.response.rawResponse.complete)) {
        const smaller = sizeRefused(outcome.response) ? [lookup ? "Fewer identifiers in one lookup may be within the limit." : "Fewer results (maxResults) may be within the limit."]
          : addressTooLong(outcome.response) ? [lookup ? "Fewer identifiers in one lookup may fit within that length." : "A shorter query may fit within that length."] : [];
        // No upload hint: it concerns a download of a paper, not search results (M9, F14).
        return result("not_obtained", [...notes, `Not obtained: ${this.describeFailure(op, outcome, `the ${provider} ${lookup ? "identifier lookup" : "search"}`)}`, ...smaller, ...queryNotes,
          `The responses are kept in ${op.receiptsDir}/.`].join(" "), undefined, op.receiptFiles);
      }
      responseBytes = Buffer.from(outcome.response.rawResponse.contentBase64, "base64");
      obtained = { mode: op.transport, obtainedAt: outcome.response.finishedAt };
      try { parsed = readResults(responseBytes); }
      catch (error) {
        return result("failed", [...notes, `The ${provider} response could not be read as search results (${errorText(error)}); it was not recorded as zero hits. The response is kept in ${op.receiptsDir}/.`].join(" "), undefined, op.receiptFiles);
      }
    }
    const cacheNote = !hit && this.cache && reusable ? await this.cache.write({ kind: "search", key, request, obtainedAt: obtained.obtainedAt, taskId: op.taskId, opId: op.input.opId, transport: op.transport,
      response: { url, httpStatus: 200 } }, [{ role: "response", bytes: responseBytes }]) : null;
    if (cacheNote) notes.push(`Note: ${cacheNote}.`);
    // The identifiers of a lookup that are not among the records returned are named (a version asked for must be the one returned).
    const missing = lookup ? lookup.filter(id => !parsed.hits.some(hit => returnedAs(hit, id))) : [];
    const missingNote = missing.length ? `Not among the records returned: ${missing.join(", ")}.` : "";
    const notLookedUpLine = notLookedUp.length ? `Not looked up (one lookup takes at most ${count(identifierLookupMax())} identifiers): ${notLookedUp.join(", ")}.` : "";
    const pageLine = pageOf > 1 ? `Page ${pageOf} of the results in pages of ${count(maxResults)}: ${parsed.hits.length
      ? `records ${count((pageOf - 1) * maxResults + 1)}-${count((pageOf - 1) * maxResults + parsed.hits.length)}` : `no records (the page starts after record ${count((pageOf - 1) * maxResults)})`}.` : "";
    const writtenLine = citation ? `Query as written: ${written}` : "";
    const listing = searchListing(provider, query, url, parsed, obtained, op.taskId, op.transport, lookup, [writtenLine, pageLine, notLookedUpLine, missingNote].filter(Boolean).join("\n"),
      recordDetails(provider, responseBytes, parsed.rawHitCount));
    const saved = await this.saveRetrieved(op, `${SOURCES_DIRECTORY}/search-${provider}-${op.tag}/results.md`, Buffer.from(listing.saved, "utf8"), url, obtained, "search results (metadata and abstracts)");
    // Flow 1.5.0 (F3): the output is the short listing of the same records, its marks naming the file just saved (or the file of this
    // task that already holds the same bytes, whose lines are the same); the saved results are the complete listing.
    const shown = listing.output(saved);
    const reuse = obtained.mode === "reused" ? ` ${reusedText(obtained, op.taskId)}; no request was sent.` : "";
    // What a record holds (M9, F8): arXiv gives authors and dates; INSPIRE authors, preprint dates and publication information (0.5.0).
    const holds = provider === "arxiv" ? "titles, authors, dates, identifiers and abstracts only" : "titles, authors, dates, identifiers, publication information and abstracts only";
    const scope = lookup ? `for the identifiers; ${holds}, not full text.` : `for the query; ${holds}, not full text, and not an exhaustive search.`;
    const onPage = pageOf > 1 ? ` on page ${pageOf} (${parsed.hits.length ? `records ${count((pageOf - 1) * maxResults + 1)}-${count((pageOf - 1) * maxResults + parsed.hits.length)}` : `none after record ${count((pageOf - 1) * maxResults)}`})` : "";
    const cutNote = shown.cut ? ` ${plural(shown.cut, "abstract")} longer than ${count(SEARCH_LISTING_LIMITS.abstractWholeUpTo)} characters ${shown.cut === 1 ? "is" : "are"} cut in the output where marked; the saved results hold ${shown.cut === 1 ? "it" : "them"} whole.` : "";
    return result("completed", `${provider === "arxiv" ? "arXiv" : "INSPIRE"} returned ${plural(parsed.hits.length, "record")}${onPage}${parsed.totalAvailable !== null ? ` of ${count(parsed.totalAvailable)} available` : ""} ${scope}${[...queryNotes, missingNote].filter(Boolean).map(note => ` ${note}`).join("")}${parsed.invalidHitIndexes.length ? ` ${plural(parsed.invalidHitIndexes.length, "record")} of the response could not be read and ${parsed.invalidHitIndexes.length === 1 ? "is" : "are"} not listed.` : ""}${reuse} Saved as ${saved}.${cutNote}${notes.length ? ` ${notes.join(" ")}` : ""}`,
      shown.text, [saved, ...op.receiptFiles]);
  }

  /**
   * An INSPIRE citation search that names the cited work by its arXiv identifier (refersto:arxiv:<id>), sent by record number
   * (M11a, definition 0.6.0; M10b F7, M9 F5; registry inspire-citation-by-record). INSPIRE finds the works that cite a record by its
   * record number; refersto:arxiv: brought back hundreds of unrelated records, which only a note flagged. Now the record of each
   * such paper is looked up at INSPIRE (arxiv:<id>, one more request, kept with the receipts) and the term becomes
   * refersto:recid:<number>. When a lookup does not give exactly one record with that identifier, or cannot be obtained or read, the
   * search is not sent and the result says why and how to find the number. null: no such term (an identifier that is not an arXiv
   * identifier is left as written, and the note of inspireCitationNote names it).
   */
  private async citationByRecord(op: Operation, query: string): Promise<{ query: string; note: string } | { refused: ToolResult } | null> {
    const pattern = /(?<![A-Za-z0-9_])refersto\s*:\s*arxiv\s*:\s*([^\s()"]+)/gi;
    const baseOf = (text: string): string | null => { try { return parseAcquisitionArxivId(text).baseId; } catch { return null; } };
    const terms = [...query.matchAll(pattern)].map(match => ({ text: match[0], baseId: baseOf(match[1]) })).filter((term): term is { text: string; baseId: string } => term.baseId !== null);
    if (!terms.length) return null;
    const route = "To search the works that cite a paper, find its INSPIRE record with arxiv:<identifier> and search refersto:recid:<record number>, the number that ends the record's INSPIRE link.";
    const notSent = (baseId: string, why: string) => `Not sent: the query names the cited work of a citation search as refersto:arxiv:${baseId}, which INSPIRE does not read as the works citing that paper. To send it as refersto:recid:<record number>, the record of arxiv:${baseId} was looked up at INSPIRE, and ${why} The query was not sent.`;
    const records = new Map<string, string>();
    for (const baseId of [...new Set(terms.map(term => term.baseId.toLowerCase()))]) {
      const outcome = await this.get(op, inspireSearchUrl(`arxiv:${baseId}`, 2));
      if (!(outcome.response.status === "ok" && outcome.response.rawResponse.complete))
        return { refused: result("not_obtained", `${notSent(baseId, `${this.describeFailure(op, outcome, "that lookup")}`)} The responses are kept in ${op.receiptsDir}/. ${route}`, undefined, op.receiptFiles) };
      let hits: LiteratureHit[];
      try { hits = parseInspireLiterature(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(Buffer.from(outcome.response.rawResponse.contentBase64, "base64"))).hits; }
      catch (error) { return { refused: result("failed", `${notSent(baseId, `its response could not be read as search results (${errorText(error).replace(/\.+$/, "")}).`)} The response is kept in ${op.receiptsDir}/. ${route}`, undefined, op.receiptFiles) }; }
      const matching = hits.filter(hit => hit.arxivId?.toLowerCase() === baseId);
      if (matching.length !== 1)
        return { refused: result("failed", `${notSent(baseId, `it found ${matching.length ? `${count(matching.length)} records with that arXiv identifier` : "no record with that arXiv identifier"}, so no single record number could take its place.`)} The response is kept in ${op.receiptsDir}/. ${route}`, undefined, op.receiptFiles) };
      records.set(baseId, matching[0].providerRecordId);
    }
    const sent = normalizeQuery(query.replace(pattern, (whole: string, id: string) => {
      const baseId = baseOf(id)?.toLowerCase();
      return baseId && records.has(baseId) ? `refersto:recid:${records.get(baseId)}` : whole;
    }));
    op.rewritten.push("inspire-citation-by-record");
    const found = [...records].map(([baseId, recid]) => `arxiv:${baseId} is record ${recid}`).join(", ");
    const note = rewriteContent("inspire-citation-by-record", `The query named the cited work of a citation search by its arXiv identifier (${[...new Set(terms.map(term => term.text))].join(", ")}); INSPIRE finds the works that cite a record by its record number, so the record was looked up first (${found}; ${plural(records.size, "more request")}, kept in ${op.receiptsDir}/) and the query was sent as: ${sent}.`, this.now());
    return { query: sent, note: note.text };
  }

  /**
   * Writes retrieved bytes into this task and registers them, unless this task already holds the same bytes
   * from the same address (a repeated request): then that file is named instead of a second copy.
   */
  private async saveRetrieved(op: Operation, relative: string, bytes: Buffer, url: string, obtained: { mode: "live" | "injected_test" | "reused"; obtainedAt: string; obtainedInTask?: string; obtainedByOperation?: string },
    representation: string): Promise<string> {
    return (await this.saveRetrievedFile(op, relative, bytes, url, obtained, representation)).path;
  }

  private async saveRetrievedFile(op: Operation, relative: string, bytes: Buffer, url: string, obtained: { mode: "live" | "injected_test" | "reused"; obtainedAt: string; obtainedInTask?: string; obtainedByOperation?: string },
    representation: string, paper?: ReturnType<typeof parseAcquisitionArxivId>): Promise<{ path: string; written: boolean; from?: { url: string } }> {
    // The same bytes from the same address, or (a download of a paper) from another address of the same paper.
    const existing = await this.sameBytesInTask(op, sha256(bytes), file => file.origin === "retrieved" && typeof file.retrieval?.url === "string"
      && (file.retrieval.url === url || (paper !== undefined && namesSamePaper(file.retrieval.url, { ...paper, id: paper.baseId, version: null }))));
    if (existing) return { path: existing.path, written: false, from: { url: existing.retrieval!.url } };
    await op.store.writeText(relative, bytes);
    op.kept.push(relative);
    await this.register(op, [{ path: relative, origin: "retrieved", requestedBy: op.requestedBy, bytes, ...op.details(),
      retrieval: { mode: obtained.mode, url, obtainedAt: obtained.obtainedAt, representation, ...(obtained.obtainedInTask ? { obtainedInTask: obtained.obtainedInTask } : {}),
        ...(obtained.obtainedByOperation ? { obtainedByOperation: obtained.obtainedByOperation } : {}) },
      ...(obtained.mode === "reused" ? { note: `${reusedText(obtained, op.taskId)}; not retrieved by this operation.` } : {}) }]);
    return { path: relative, written: true };
  }

  /** A registered file of this task with these bytes that is still on disk unchanged. */
  private async sameBytesInTask(op: Operation, digest: string, accept: (file: RegisteredFile) => boolean): Promise<RegisteredFile | null> {
    const files = (await readFileRegistry(op.store)).filter(file => file.status === "in_use" && file.sha256 === digest && accept(file));
    for (const file of files) {
      const bytes = await op.store.readBytes(file.path).catch(() => null);
      if (bytes && sha256(bytes) === digest) return file;
    }
    return null;
  }

  // ---------------------------------------------------------------- acquire

  private async acquire(op: Operation): Promise<ToolResult> {
    const given = String(op.input.params.url ?? "");
    let identity: ReturnType<typeof parseAcquisitionArxivId>;
    try { identity = parseAcquisitionArxivId(given); }
    catch (error) { return result("failed", `${given} is not an arXiv identifier or arxiv.org address (${errorText(error)}); nothing was downloaded.`); }
    const representation = typeof op.input.params.representation === "string" ? op.input.params.representation
      : /\/pdf\//.test(given) ? "pdf" : /\/src\//.test(given) ? "tex" : "prefer_tex";
    // M11a, definition 0.6.0 (M10b F9, the rest of M9 F7): for an identifier without a version, arXiv's identifier lookup is sent
    // first and the version it names as current is downloaded, so the version obtained is recorded; when the lookup names none,
    // the identifier is downloaded without a version as before and the result says why the version is not recorded.
    let versionLookup: string | null = null;
    if (identity.version === null) {
      const current = await this.currentVersion(op, identity);
      if (current.version) identity = parseAcquisitionArxivId(`${identity.baseId}${current.version}`);
      versionLookup = current.sentence;
    }
    const request = { id: identity.id, representation, transport: op.transport };
    const key = SourceCache.key("acquire", request);
    const notes: string[] = [];
    let hit = await this.cache?.read("acquire", key, ["original"]) ?? null;
    // A saved original must still be bytes of the paper (a TeX source, an archive or a PDF) from an address of
    // the same paper; one that is not is set aside and the request is sent again, so it does not fail the
    // same way in every task (M7 review).
    if (hit && !(typeof hit.entry.response.url === "string" && namesSamePaper(hit.entry.response.url, identity) && recognizableSource(hit.files.get("original")!))) {
      await this.cache!.discard("acquire", key);
      notes.push("A saved result of this request could not be used as the paper (it does not hold the bytes of this paper as saved); it was set aside in the shared cache and the request was sent again.");
      hit = null;
    }
    let bytes: Buffer;
    let actualUrl: string;
    let obtained: { mode: "live" | "injected_test" | "reused"; obtainedAt: string; obtainedInTask?: string; obtainedByOperation?: string };
    /** Facts of a download of this operation, saved with the original in the shared cache once it was read without failing. */
    let fresh: { httpStatus: number | null; contentType: string | null } | null = null;
    if (hit) {
      bytes = hit.files.get("original")!;
      actualUrl = hit.entry.response.url as string;
      obtained = reuseOf(hit);
    } else {
      let format: "src" | "pdf" = representation === "pdf" ? "pdf" : "src";
      let outcome = await this.get(op, `https://arxiv.org/${format}/${identity.id}`);
      if (representation === "prefer_tex" && outcome.response.rawResponse.complete && [404, 410].includes(outcome.response.httpStatus ?? 0)) {
        const missing = outcome.response.httpStatus;
        format = "pdf";
        outcome = await this.get(op, `https://arxiv.org/pdf/${identity.id}`);
        notes.push(`The TeX source is not available (HTTP ${missing} from https://arxiv.org/src/${identity.id}); ${outcome.attempts ? "the PDF was requested instead" : "the PDF was to be requested instead"}.`);
      }
      const { response } = outcome;
      if (!(response.status === "ok" && response.rawResponse.complete)) {
        // A representation the size limit refused names the other one the model may ask for; nothing else is requested (M9, F6).
        // The PDF after a missing TeX source has none.
        const other = !sizeRefused(response) ? [] : format === "src" ? ["Its PDF may be within the limit: acquire it with representation pdf."]
          : representation === "pdf" ? ["Its TeX source may be within the limit: acquire it with representation tex."] : [];
        return result("not_obtained", [`Not obtained: ${this.describeFailure(op, outcome, `arXiv ${identity.id} (${format === "pdf" ? "PDF" : "TeX source"})`)}`, ...(versionLookup ? [versionLookup] : []), ...notes, ...other,
          `The responses are kept in ${op.receiptsDir}/.`, UPLOAD_HINT].join(" "), undefined, op.receiptFiles);
      }
      if (!namesSamePaper(response.requestUrl, identity)) {
        const limit = limitApplied("download-and-unpack-safety", `the download of arXiv ${identity.id} ended at ${response.requestUrl}, which names another paper or version, so its bytes are not used as the paper`);
        op.applied.push(limit);
        return result("not_obtained", `Not obtained: ${limitSentence(limit)} The bytes are kept in ${op.receiptsDir}/. ${UPLOAD_HINT}`, undefined, op.receiptFiles);
      }
      bytes = Buffer.from(response.rawResponse.contentBase64, "base64");
      actualUrl = response.requestUrl;
      obtained = { mode: op.transport, obtainedAt: response.finishedAt };
      if (!recognizableSource(bytes)) {
        const limit = limitApplied("download-and-unpack-safety", `arXiv answered ${response.requestUrl} with ${plural(bytes.length, "byte")} that are not a TeX source, a source archive or a PDF (for example an HTML page), so they are not treated as paper text`);
        op.applied.push(limit);
        return result("not_obtained", `Not obtained: ${limitSentence(limit)} They are kept in ${op.receiptsDir}/. ${UPLOAD_HINT}`, undefined, op.receiptFiles);
      }
      fresh = { httpStatus: response.httpStatus, contentType: response.headers["content-type"] ?? null };
    }
    // The file name follows the shape of the bytes (gzip, tar), judged without decoding them; the text files are
    // decoded at most once in this operation (M7 review: the name was taken from a second full decode).
    const shape = sourceShape(bytes, DECODE_LIMITS);
    const prepared = preparedSource(bytes, shape);
    if (fresh) {
      // A new download is saved for reuse only after its text files were decoded (an archive the decoder is not
      // given is judged by its shape alone), so bytes that would fail the process are never offered to another task.
      if (!shape.pdf && !shape.refusal) prepared.decode();
      const note = this.cache ? await this.cache.write({ kind: "acquire", key, request, obtainedAt: obtained.obtainedAt, taskId: op.taskId, opId: op.input.opId, transport: op.transport,
        response: { url: actualUrl, ...fresh } }, [{ role: "original", bytes }]) : null;
      if (note) notes.push(`Note: ${note}.`);
    }
    const pdf = shape.pdf;
    const name = pdf ? "paper.pdf" : shape.tar ? (shape.gzip ? "source.tar.gz" : "source.tar") : shape.gzip ? "source.tex.gz" : "source.tex";
    const directory = `${SOURCES_DIRECTORY}/acquire-${slug(identity.id)}-${op.tag}`;
    // The same bytes from another address of the same paper (src/<id> and src/<id>v1, for example) are named, not kept a
    // second time, and the result says which (M9, F7: the task held the same source twice).
    const { path: kept, from: sameBytesFrom } = await this.saveRetrievedFile(op, `${directory}/${name}`, bytes, actualUrl, obtained, pdf ? "PDF" : "TeX source", identity);
    // M9, F7: how to learn the version without another download. M9 review: as the bytes were obtained (a saved result is the
    // version current when it was saved), and the identifier lookup is never answered from a saved result (search).
    const lookupText = "A search of arXiv with the identifier alone (the identifier lookup, never answered from a saved result)";
    const versionNote = (versionLookup ? `${versionLookup} ` : "") + (/v\d+$/i.test(actualUrl) ? `The download address names version ${/v(\d+)$/i.exec(actualUrl)![1]}.`
      : obtained.mode === "reused"
        ? `The download address names no version, so the version obtained is not recorded; arXiv serves its current version at such an address, and these bytes are a saved result obtained ${obtained.obtainedAt}, so they are the version that was current then. ${lookupText} names the version current now, which is the version obtained only if arXiv has made no newer one current since ${obtained.obtainedAt} (a lookup record lists the date of its version when arXiv gives one).`
        : `The download address names no version, so the version obtained is not recorded; arXiv serves its current version at such an address. ${lookupText} names the version current when it is sent, which is the version obtained unless arXiv made a newer one current in between.`);
    const sameBytesNote = sameBytesFrom && sameBytesFrom.url !== actualUrl
      ? ` These are the same bytes as ${kept}, obtained earlier in this task from ${sameBytesFrom.url}; that file is named instead of a second copy.` : "";
    // A new directory for new text (a copy this task already holds is named instead of a second copy; its
    // extraction is named again when it is still unchanged, else extracted afresh into this operation's directory).
    const extraction = await this.extractInto(op, kept, bytes, name, `${directory}/text`, prepared);
    // With the version lookup of an identifier without one (0.6.0), a reused download still sent that lookup.
    const reuse = obtained.mode === "reused" ? ` ${reusedText(obtained, op.taskId)}; no ${versionLookup ? "download " : ""}request was sent.` : "";
    const header = `Obtained arXiv ${identity.id} as ${pdf ? "its PDF" : "its TeX source"} from ${actualUrl}.${reuse} ${versionNote}${sameBytesNote} The original is kept at ${kept} (${count(bytes.length)} bytes).`;
    return result("completed", `${header} ${extraction.summary}${notes.length ? ` ${notes.join(" ")}` : ""}`,
      `${header}\n${notes.map(note => `${note}\n`).join("")}${extraction.output}`, [kept, ...extraction.files, ...op.receiptFiles]);
  }

  /**
   * The version arXiv serves now for an identifier without one (M11a, definition 0.6.0; M10b F9): arXiv's identifier lookup (id_list,
   * never answered from a saved result), sent once without the backoff's further attempts (it only adds the version; the download
   * goes ahead without it), its response kept with the receipts. The sentence says what the lookup named, or why it named nothing.
   */
  private async currentVersion(op: Operation, identity: ReturnType<typeof parseAcquisitionArxivId>): Promise<{ version: string | null; sentence: string }> {
    const url = arxivIdListUrl([identity.baseId]);
    const without = (why: string) => ({ version: null, sentence: `The identifier lookup sent before the download to learn the version arXiv serves now (${url}) named none (${why}), so the identifier was requested without a version.` });
    const outcome = await this.get(op, url, { retries: false });
    const { response } = outcome;
    if (!outcome.attempts) return without(`not sent, because ${outcome.stoppedBy}`);
    if (!(response.status === "ok" && response.rawResponse.complete))
      return without(response.httpStatus !== null ? `HTTP ${response.httpStatus}` : response.error ? `no complete response: ${response.error}` : "no complete response");
    let hits: LiteratureHit[];
    try { hits = parseArxivAtom(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(Buffer.from(response.rawResponse.contentBase64, "base64"))).hits; }
    catch (error) { return without(`its response could not be read: ${errorText(error).replace(/\.+$/, "")}`); }
    const record = hits.find(hit => { try { return parseAcquisitionArxivId(hit.url).baseId.toLowerCase() === identity.baseId.toLowerCase(); } catch { return false; } });
    if (!record) return without("no record of this identifier was returned");
    if (!record.version) return without("its record gives no version");
    return { version: record.version, sentence: `arXiv's identifier lookup, sent just before the download, named ${record.version} as the version it serves now, so ${identity.baseId}${record.version} was requested (the lookup's response is kept in ${op.receiptsDir}/).` };
  }

  // ---------------------------------------------------------------- extraction

  private async extractSource(op: Operation): Promise<ToolResult> {
    const relative = String(op.input.params.path ?? "");
    const refused = await this.outsideTaskFiles(op, relative);
    if (refused) return result("failed", refused);
    let bytes: Buffer;
    try { bytes = await op.store.readBytes(relative); } catch (error) { return this.notReadable(relative, error); }
    const presentation = isCurrentPresentationReadCandidate(relative.split("/"), op.input.tool);
    if (presentation) {
      const refusedAfterRead = await this.outsideTaskFiles(op, relative);
      if (refusedAfterRead) return result("failed", refusedAfterRead);
      if (bytes.subarray(0, 5).toString("ascii") !== "%PDF-") return result("failed", `${relative} has no PDF header; no presentation text was extracted and visual inspection remains unperformed.`);
    }
    const name = presentation ? "manuscript.pdf" : typeof op.input.params.fileName === "string" ? op.input.params.fileName : relative.split("/").at(-1)!;
    const extraction = await this.extractInto(op, relative, bytes, name, presentation ? `${SOURCES_DIRECTORY}/extract-current-manuscript-${op.tag}` : `${SOURCES_DIRECTORY}/extract-${slug(relative.split("/").at(-1)!)}-${op.tag}`);
    return result(extraction.files.length ? "completed" : "failed", `${extraction.summary}${presentation ? " This is text extracted from the current selected PDF, not rendered page pixels; formula fidelity, clipping and layout still require actual visual inspection." : ""}`, extraction.output, extraction.files);
  }

  /**
   * Extracts the text of an original into a directory of sources/ and registers each file with its
   * representation and location. The same bytes extracted earlier in this task by the same extractor are
   * named again instead of being extracted a second time, but only an extraction that is whole in the
   * registry (earlierExtraction): every text file it produced registered, and each still on disk as
   * registered. One whose registration was cut short (a crash or a failed append between its lines, or a
   * registration of another operation still being written) is extracted afresh, and the result says why
   * (M7 review: the registered part was reported as the complete extraction).
   */
  private async extractInto(op: Operation, from: string, bytes: Buffer, name: string, directory: string, prepared?: PreparedSource): Promise<{ summary: string; output: string; files: string[] }> {
    const fromSha256 = sha256(bytes);
    const pdf = bytes.subarray(0, 5).toString("ascii") === "%PDF-";
    const extractor = pdf ? (this.options.pdfExtractor ?? defaultSourcePackagePdfExtractor).version : SOURCE_TEXT_EXTRACTOR;
    const earlier = await this.earlierExtraction(op, fromSha256, extractor, directory.startsWith(`${SOURCES_DIRECTORY}/extract-current-manuscript-`) ? from : undefined);
    if (earlier?.whole) {
      const { present, setAside } = earlier.whole;
      const first = present[0] ?? setAside[0];
      const userMarked = setAside.length ? ` ${plural(setAside.length, "text file")} of it ${setAside.length === 1 ? "was" : "were"} marked no longer used by the user and ${setAside.length === 1 ? "is" : "are"} not named again (${setAside.map(file => file.path).join(", ")}).` : "";
      // M11a (0.6.0; M10b F3): the files are listed with their line counts, and the first lines of the main text are shown.
      const files = await Promise.all(present.map(async file => {
        const text = (await op.store.readBytes(file.path)).toString("utf8");
        return { path: file.path, representation: file.extraction!.representation, location: file.extraction!.location, lines: textLines(text).length, text };
      }));
      const preview = await this.mainTextPreview(op, files);
      return { summary: `The same bytes were extracted earlier in this task (operation ${first.operation?.opId ?? "unknown"}, ${first.addedAt}); ${plural(present.length, "text file")} named again, nothing extracted twice.${userMarked} ${preview ? preview.sentence : `Available text is not read yet.${partNotShown(op)}`}`,
        output: extractionListing(files, setAside.length ? [`Marked no longer used by the user, not named again: ${setAside.map(file => file.path).join(", ")}.`] : [], first.extraction!.status,
          `reused an earlier extraction of the same bytes (${from} or a copy of it)`, preview),
        files: present.map(file => file.path) };
    }
    const cutShort = earlier?.partial ? cutShortText(earlier.partial) : !pdf ? await this.olderExtractorText(op, fromSha256) : "";
    op.signal.throwIfAborted();
    const produced: { path: string; representation: "tex_source" | "pdf_text" | "plain_text"; location: string; lines: number; text: string }[] = [];
    const issues: string[] = [];
    let status: "complete" | "partial" = "complete";
    if (/\.pdf$/i.test(name) && !pdf) issues.push(`${name} is named as a PDF but has no PDF header; it was read as a source archive or text instead.`);
    if (pdf) {
      try {
        const pages = await (this.options.pdfExtractor ?? defaultSourcePackagePdfExtractor).extract(bytes, PDF_LIMITS, op.signal);
        if (!pages.length || pages.some((page, index) => page.pageNumber !== index + 1 || typeof page.text !== "string")) throw new Error("the PDF reader did not return a complete ordered list of pages");
        const text = pages.map(page => `----- PDF page ${page.pageNumber} of ${pages.length} -----\n${page.text}${page.text.endsWith("\n") ? "" : "\n"}`).join("");
        produced.push({ path: `${directory}/pdf-text.txt`, representation: "pdf_text", location: `PDF pages 1-${pages.length} of ${from}`, lines: textLines(text).length, text });
        const empty = pages.filter(page => !page.text.trim()).map(page => page.pageNumber);
        if (empty.length) { status = "partial"; issues.push(`PDF page${empty.length === 1 ? "" : "s"} ${empty.join(", ")} gave no text (scanned pages or figures may need visual inspection).`); }
        issues.push("PDF text does not reproduce equations faithfully; prefer the TeX source where it is available.");
      } catch (error) {
        op.signal.throwIfAborted();
        const text = errorText(error);
        if (/page limit exceeded|text limit exceeded|byte budget/i.test(text)) {
          const limit = limitApplied("file-size-and-disk-protection", `the PDF exceeds the page or text limit of extraction (${text.replace(/\.+$/, "")}), so no text was extracted from it`);
          op.applied.push(limit);
          issues.push(limitSentence(limit));
        } else issues.push(`The PDF text could not be extracted: ${text}`);
      }
    } else if ((prepared ??= preparedSource(bytes)).shape.refusal) {
      // An archive whose path metadata is too long to read safely is not given to the decoder (tools/archive.ts).
      const limit = limitApplied("file-size-and-disk-protection", prepared.shape.refusal);
      op.applied.push(limit);
      issues.push(limitSentence(limit));
    } else {
      const decoded = prepared.decode();
      const used = new Set<string>();
      const fileName = (index: number, memberName: string) => {
        let file = `${directory}/${String(index + 1).padStart(4, "0")}-${portableName(memberName)}`;
        while (used.has(file.toLowerCase())) file = `${file}-${index + 1}`;
        used.add(file.toLowerCase());
        return file;
      };
      const nameOf = (member: string) => (member === "source" ? name.replace(/\.(?:tar\.gz|tgz|src|gz)$/i, ".tex") : member);
      const locationOf = (member: string) => (decoded.diagnostics.format === "tar" ? `archive member ${member} of ${from}` : `the whole of ${from}${bytes[0] === 0x1f && bytes[1] === 0x8b ? " (gzip)" : ""}`);
      for (const [index, member] of decoded.files.entries()) {
        const memberName = nameOf(member.name);
        produced.push({ path: fileName(index, memberName), representation: TEX_EXTENSIONS.test(memberName) ? "tex_source" : "plain_text",
          location: locationOf(member.name), lines: textLines(member.content).length, text: member.content });
      }
      // M11a, definition 0.6.0 (M10b F4, F5): what the decoder leaves out for reasons other than safety is read here from the same
      // bytes, walked as the decoder walks them (tools/archive.ts sourceMembers): a member with a few sequences of bytes that are not
      // UTF-8 (each shown as U+FFFD, the original unchanged), a text member whose extension the decoder has no reader for (not a
      // figure's), and the directory records of an archive, which hold no content and are neither refused files nor a partial
      // extraction. Everything else the decoder refused stays refused.
      const walked = sourceMembers(bytes, DECODE_LIMITS) ?? [];
      const contentOf = (member: { name: string; sha256: string }) => walked.find(item => item.name === member.name && sha256(item.content) === member.sha256) ?? null;
      const directoryRecord = (member: { name: string; sha256: string; reason?: string }) => member.reason === NON_REGULAR && contentOf(member)?.type === "5";
      let textBytes = decoded.files.reduce((sum, file) => sum + Buffer.byteLength(file.content, "utf8"), 0);
      const recovered = new Set<string>();
      const recoveredText: string[] = [];
      const overTextLimit: string[] = [];
      for (const member of decoded.diagnostics.members) {
        if (member.status !== "not_decoded" || !(member.reason === NOT_UTF8 || (member.reason === OTHER_EXTENSION && !FIGURE_EXTENSION.test(member.name)))) continue;
        const found = contentOf(member);
        const reading = found ? textReading(found.content) : null;
        if (!found || !reading) continue;
        if (textBytes + found.content.length > DECODE_LIMITS.maxTextBytes) { overTextLimit.push(member.name); continue; }
        textBytes += found.content.length;
        const memberName = nameOf(member.name);
        const how = [
          member.reason === OTHER_EXTENSION ? `its extension is not one the extraction reads, and its bytes are text` : "",
          reading.notUtf8 ? `${plural(reading.notUtf8, "sequence")} of bytes that ${reading.notUtf8 === 1 ? "is" : "are"} not UTF-8 shown as ${REPLACEMENT_SYMBOL} (U+FFFD), the original unchanged` : "",
        ].filter(Boolean).join("; ");
        produced.push({ path: fileName(decoded.files.length + recovered.size, memberName), representation: TEX_EXTENSIONS.test(memberName) ? "tex_source" : "plain_text",
          location: `${locationOf(member.name)}; ${how}`, lines: textLines(reading.text).length, text: reading.text });
        recovered.add(member.name);
        recoveredText.push(`${member.name} (${how})`);
      }
      const left = (member: typeof decoded.diagnostics.members[number]) => member.status === "not_decoded" && !recovered.has(member.name) && !directoryRecord(member);
      // Members with a figure's file extension, which the decoder does not read, do not make the extraction partial (M9, F11: a
      // source with EPS figures read as partial). M9 review: the decoder's reason says only that no reader is given for the
      // extension, not that the member holds no text, so the other members it leaves for their extension (.tikz, .pgf or
      // .pdf_tex that a main file reads with \input, programs, a README without an extension) still make it partial and are
      // named apart; so do a member that should be text and was not decoded, a refused member and a decoder issue. From 0.6.0
      // such a member is extracted when its bytes are text (above); what is left makes the extraction partial.
      const leftForExtension = decoded.diagnostics.members.filter(member => left(member) && member.reason === OTHER_EXTENSION);
      const figureFiles = leftForExtension.filter(member => FIGURE_EXTENSION.test(member.name));
      const unreadFiles = leftForExtension.filter(member => !FIGURE_EXTENSION.test(member.name));
      if (decoded.diagnostics.issues.length || unreadFiles.length || overTextLimit.length || decoded.diagnostics.members.some(member => left(member) && member.reason !== OTHER_EXTENSION)) status = "partial";
      issues.push(...decoded.diagnostics.issues);
      if (recoveredText.length) issues.push(`Extracted by the lightweight reading of what the decoder leaves out (${recoveredText.length === 1 ? "one member" : `${count(recoveredText.length)} members`}): ${recoveredText.join("; ")}.`);
      const overBudget = [...decoded.diagnostics.issues.filter(issue => /budget_exceeded/.test(issue)), ...(overTextLimit.length ? [`source_text_budget_exceeded (limit=${DECODE_LIMITS.maxTextBytes})`] : [])];
      if (overBudget.length) {
        const limit = limitApplied("file-size-and-disk-protection", `the source exceeds the decoding limits of extraction (${[...new Set(overBudget.map(issue => /[a-z_]+budget_exceeded(?: \(limit=\d+\))?/.exec(issue)?.[0] ?? issue))].join("; ")}), so only whole files within the limits were extracted`);
        op.applied.push(limit);
        issues.push(limitSentence(limit));
      }
      const unsafe = decoded.diagnostics.members.filter(member => member.reason === "unsafe_archive_member_path" || (member.reason === NON_REGULAR && !directoryRecord(member)));
      if (unsafe.length) {
        const limit = limitApplied("download-and-unpack-safety", `${plural(unsafe.length, "archive member")} (${unsafe.slice(0, 12).map(member => JSON.stringify(member.name)).join(", ")}${unsafe.length > 12 ? ", …" : ""}) ${unsafe.length === 1 ? "was" : "were"} not extracted: a path that would leave its directory, or a link or another non-regular file`);
        op.applied.push(limit);
        issues.push(limitSentence(limit));
      }
      const skipped = decoded.diagnostics.members.filter(member => left(member) && member.reason !== OTHER_EXTENSION);
      const named = (members: typeof skipped) => `${members.slice(0, 12).map(member => `${member.name}: ${member.reason ?? "not text"}`).join("; ")}${members.length > 12 ? "; …" : ""}`;
      if (skipped.length) issues.push(`${plural(skipped.length, "archive member")} ${skipped.length === 1 ? "was" : "were"} not decoded as text (${named(skipped)}); ${skipped.length === 1 ? "it stays" : "they stay"} in the original.`);
      const names = (members: typeof skipped) => `${members.slice(0, 12).map(member => member.name).join(", ")}${members.length > 12 ? ", …" : ""}`;
      const one = (members: typeof skipped) => members.length === 1;
      if (unreadFiles.length) issues.push(`${plural(unreadFiles.length, "archive member")} ${one(unreadFiles) ? "was" : "were"} not read as text because of ${one(unreadFiles) ? "its" : "their"} file extension, which the extraction has no reader for, and ${one(unreadFiles) ? "its bytes are" : "their bytes are"} not plain text (${names(unreadFiles)}); the extracted text does not include ${one(unreadFiles) ? "it" : "them"}.`);
      if (figureFiles.length) issues.push(`${plural(figureFiles.length, "archive member")} ${one(figureFiles) ? "has" : "have"} the file extension of a figure (${names(figureFiles)}), so ${one(figureFiles) ? "it was" : "they were"} not read as text; the extracted text does not include ${one(figureFiles) ? "it" : "them"}.`);
      await op.store.writeJson(`${op.receiptsDir}/archive-inventory.json`, decoded.diagnostics);
      op.receiptFiles.push(`${op.receiptsDir}/archive-inventory.json`);
    }
    const registrations: Registration[] = [];
    try {
      for (const item of produced) {
        op.signal.throwIfAborted();
        await op.store.writeText(item.path, item.text);
        op.kept.push(item.path);
        registrations.push({ path: item.path, origin: "extracted_from_source", requestedBy: op.requestedBy, bytes: Buffer.from(item.text, "utf8"), mediaType: mediaTypeByName(item.path), ...op.details(),
          extraction: { from, fromSha256, representation: item.representation, location: item.location, extractor, status, fileCount: produced.length } });
      }
    } catch (error) {
      // Post-M8 sweep, M7-15: a text file that could not be written (or a stop between two files) ends the operation;
      // the files written before it are registered all the same, so run/files.jsonl and the disk agree and the failed
      // result's "Kept before that" names registered files (a registration that cannot be written is held and stated,
      // as everywhere). Their fileCount stays the number the extraction produced, so the extraction counts as cut
      // short and the same bytes are extracted again next time (earlierExtraction).
      if (registrations.length) await this.register(op, registrations).catch(() => undefined);
      throw error;
    }
    await this.register(op, registrations);
    if (cutShort) issues.unshift(cutShort);
    // M10b F5: when nothing was extracted, the result no longer says that files below are available.
    if (!produced.length) return { summary: `No text could be extracted from ${from}; the original stays as it is. ${issues.join(" ")}`.trim() + partNotShown(op, true), output: extractionListing([], issues, "unavailable", ""), files: [] };
    const preview = await this.mainTextPreview(op, produced);
    return { summary: `${plural(produced.length, "text file")} extracted from ${from} (${status === "complete" ? "complete" : "partial"}); extraction makes text available, it is not a reading: read the files you rely on with read_file.${preview ? ` ${preview.sentence}` : partNotShown(op)}${cutShort ? ` ${cutShort}` : ""}`,
      output: extractionListing(produced, issues, status, "", preview), files: [...produced.map(item => item.path), ...op.receiptFiles.filter(file => file.endsWith("archive-inventory.json"))] };
  }

  /**
   * The first lines of the main text of an extraction (M11a, definition 0.6.0; M10b F3: a paper just acquired could be read only
   * in the next round, since the names of its extracted files were known only from this result). The main text is the PDF text,
   * or the TeX file (.tex or .ltx) that holds \begin{document}, or the only TeX file; its lines from \begin{document} (from the
   * first line otherwise) are shown after their line numbers, at most LINE_RESULT_LIMITS.previewLines lines and previewBytes
   * bytes, and recorded as a reading supplied by this tool. null: no main text is recognized, or it is empty. With startLine, endLine
   * or find (M11a review fix batch 1) the part of the main text asked for is shown instead, as read_file shows it (below).
   */
  private async mainTextPreview(op: Operation, files: readonly { path: string; representation: string; text: string }[]): Promise<ExtractionPreview | null> {
    const main = files.find(file => file.representation === "pdf_text")
      ?? files.find(file => file.representation === "tex_source" && /\.(?:tex|ltx)$/i.test(file.path) && DOCUMENT_BEGIN.test(file.text))
      ?? (() => { const tex = files.filter(file => file.representation === "tex_source" && /\.(?:tex|ltx)$/i.test(file.path)); return tex.length === 1 ? tex[0] : undefined; })();
    if (!main) return null;
    const lines = textLines(main.text);
    if (!lines.length) return null;
    const suppliedBy = op.input.tool === "extract_source" ? "extract_source" : "acquire";
    // M11a review fix batch 1 (M10b F3 as the coordinator's scope decision gave it, the defect list's first suggestion): with startLine,
    // endLine or find, the part of the main text asked for is shown in place of its first lines, as read_file shows it (its limits, its
    // reading record, supplied by this tool), so the body of a paper just obtained is read in the operation that obtains it. A part
    // that cannot be shown (a range past the end, a text with a line break) is named with the reason, and the first lines are shown.
    const asked = askedPart(op);
    let notShown = "";
    if (asked && /[\r\n]/.test(typeof op.input.params.find === "string" ? op.input.params.find : "")) notShown = ` The part asked for (${asked}) is not shown: find looks for text within one line, and the text given holds a line break.`;
    else if (asked) {
      const part = await this.readBytesAsText(op, main.path, Buffer.from(main.text, "utf8"), suppliedBy);
      if (part.outcome === "completed") {
        const shownNothing = (part.output ?? "").startsWith("----- no line of ");
        return { path: main.path, linesShown: !shownNothing,
          sentence: `Its main text is ${main.path} (${plural(lines.length, "line")}); the part asked for (${asked}) is in the output: ${part.summary}`,
          text: `Main text: ${main.path} (${plural(lines.length, "line")}); the part asked for (${asked}):\n${part.output ?? ""}` };
      }
      notShown = ` The part asked for (${asked}) is not shown: ${part.summary}`;
    }
    const begin = main.representation === "tex_source" ? DOCUMENT_BEGIN.exec(main.text) : null;
    const start = begin ? main.text.slice(0, begin.index).split("\n").length : 1;
    const width = String(Math.min(lines.length, start + LINE_RESULT_LIMITS.previewLines - 1)).length;
    let content = "";
    const cut: number[] = [];
    let end = start - 1;
    for (let number = start; number <= lines.length && number < start + LINE_RESULT_LIMITS.previewLines; number++) {
      const line = shownLine(lines[number - 1], LINE_RESULT_LIMITS.lineBytes, number);
      const text = `${String(number).padStart(width, " ")}${LINE_NUMBER_SEPARATOR}${line.text}`;
      if (end >= start && Buffer.byteLength(content + text) > LINE_RESULT_LIMITS.previewBytes) break;
      content += text;
      end = number;
      if (line.cut) cut.push(number);
    }
    const bytes = Buffer.from(main.text, "utf8");
    await this.recordReading(op, { schemaVersion: 1, at: this.now(), path: main.path, sha256: sha256(bytes), bytes: bytes.length, totalLines: lines.length, startLine: start, endLine: end,
      representation: "text", opId: op.input.opId, requestedBy: op.requestedBy, suppliedBy, ...(cut.length ? { cutLines: cut } : {}) });
    const from = begin ? ", from its \\begin{document} line" : "";
    const cutNote = cut.length ? `; ${plural(cut.length, "line")} longer than ${count(LINE_RESULT_LIMITS.lineBytes)} bytes cut where marked` : "";
    return { path: main.path, linesShown: true,
      sentence: `Lines ${start}-${end} of its main text ${main.path} (${plural(lines.length, "line")}${from}) are shown in the output; the rest is not read yet.${notShown}`,
      text: `Main text: ${main.path} (${plural(lines.length, "line")}); lines ${start}-${end}${from}, each after its line number and "${LINE_NUMBER_SEPARATOR.trimEnd()}", which are not part of the file${cutNote}:\n----- begin lines ${start}-${end} of ${lines.length} of ${main.path} (sha256 ${sha256(bytes).slice(0, 16)}; line numbers added) -----\n${content}----- end lines ${start}-${end} of ${main.path} -----\n` };
  }

  /**
   * Why the text is extracted again when this task holds a whole extraction of the same bytes by the extractor used before definition
   * 0.6.0 (the decoder alone): that one may lack members this one reads (M10b F4, F5); it stays where it is. "" when there is none.
   */
  private async olderExtractorText(op: Operation, fromSha256: string): Promise<string> {
    const older = (await readFileRegistry(op.store)).filter(file => file.status === "in_use" && file.origin === "extracted_from_source" && file.extraction?.fromSha256 === fromSha256
      && EARLIER_SOURCE_TEXT_EXTRACTORS.has(file.extraction.extractor));
    if (!older.length) return "";
    const directories = [...new Set(older.map(file => path.posix.dirname(file.path)))];
    return `An extraction of the same bytes made in this task before definition 0.6.0 (${directories.join(", ")}) is kept as it is; the text was extracted again with the current extraction, which may also read members that one left out (a member with a few bytes that are not UTF-8, a text member with an extension it has no reader for).`;
  }

  /**
   * The newest earlier extraction of the same bytes by the same extractor in this task (its files grouped by the
   * operation that registered them) that is whole: as many registrations as the text files it produced
   * (fileCount), and each one in use and still on disk as registered, or marked no longer used by the user
   * (such a file is not named again, and the result says so). Otherwise the newest one that is not whole, if any.
   */
  private async earlierExtraction(op: Operation, fromSha256: string, extractor: string, presentationFrom?: string): Promise<{ whole?: { present: RegisteredFile[]; setAside: RegisteredFile[] }; partial?: PartialExtraction } | null> {
    const groups = new Map<string, RegisteredFile[]>();
    for (const file of await readFileRegistry(op.store)) {
      if (file.origin !== "extracted_from_source" || file.extraction?.fromSha256 !== fromSha256 || file.extraction.extractor !== extractor) continue;
      const presentationText = file.path.startsWith(`${SOURCES_DIRECTORY}/extract-current-manuscript-`);
      if (presentationFrom ? !presentationText || file.extraction.from !== presentationFrom : presentationText) continue;
      const key = file.operation?.opId ?? `(unrecorded operation of ${file.fileId})`;
      groups.set(key, [...(groups.get(key) ?? []), file]);
    }
    let partial: PartialExtraction | undefined;
    for (const [opId, members] of [...groups].reverse()) {
      const recorded = members[0].extraction!.fileCount;
      const expected = Number.isSafeInteger(recorded) && recorded > 0 ? recorded : null;
      const present: RegisteredFile[] = [];
      const setAside: RegisteredFile[] = [];
      for (const file of members) {
        if (file.status !== "in_use") { if (!file.replacedBy) setAside.push(file); continue; }
        const current = await op.store.readBytes(file.path).catch(() => null);
        if (current && sha256(current) === file.sha256) present.push(file);
      }
      const registered = expected !== null && members.length === expected;
      if (registered && present.length > 0 && present.length + setAside.length === expected) return { whole: { present, setAside } };
      partial ??= { opId, present: present.length, setAside: setAside.length, expected, allSetAside: registered && setAside.length === expected };
    }
    return partial ? { partial } : null;
  }
}

// ---------------------------------------------------------------- helpers

const mib = (bytes: number) => `${Number((bytes / (1024 * 1024)).toFixed(2))} MiB`;

/** Why no further request of an operation was sent: the part of its download budget that is used up. */
function budgetText(part: BudgetPart, limits: AcquisitionLimits): string {
  if (part === "requests") return `the operation's budget of ${plural(limits.maxRequests, "request")} is used up`;
  if (part === "bytes") return `the operation's download budget of ${mib(limits.maxTotalBytes)} of responses is used up`;
  return `the operation's budget of ${Math.round(limits.totalMs / 1000)} s of request time is used up`;
}

/** The sentence a result gives for a registered safety limit (the rule itself is quoted with the tools). */
function limitSentence(limit: AppliedLimit): string {
  return `A registered safety limit applied (${limit.checkId}): ${limit.text}.`;
}

/**
 * The registered safety limit behind an HTTP outcome of the application's acquisition client, if any (M7):
 * its size bounds (file-size-and-disk-protection) or its address, redirect and encoding rules
 * (download-and-unpack-safety). Time bounds and connection failures are transport outcomes, not checks.
 */
function httpLimit(response: AcquisitionHttpReceipt, responseLimit: number | undefined, limits: AcquisitionLimits): AppliedLimit | null {
  const error = response.error ?? "";
  // The client refuses an address over its length with the error of an address that is not official (M9 review): said as it is.
  if (addressTooLong(response))
    return limitApplied("download-and-unpack-safety", `the download client accepts request addresses of at most ${count(MAX_ADDRESS_CHARACTERS)} characters, so this one, of ${count(response.requestUrl.length)}, was not sent`);
  if (sizeRefused(response) && responseLimit !== undefined)
    return limitApplied("file-size-and-disk-protection", `${sizeRefusalText(response, responseLimit, limits)}, so none of it was used`);
  if (/payload_too_large|byte_budget_exhausted/.test(error))
    return limitApplied("file-size-and-disk-protection", `the response exceeds the download size limit (${error}), so none of it was used`);
  if (/non_public_dns_address|automatic_redirect_not_allowed|redirect_budget_exhausted|redirect_missing_location|official HTTPS endpoint|unsupported_http_content_encoding/.test(error))
    return limitApplied("download-and-unpack-safety", `the download did not stay within the official addresses and their rules (${error}), so none of it was used`);
  return null;
}

/** A request the acquisition client did not send because its address is longer than it accepts (MAX_ADDRESS_CHARACTERS). */
function addressTooLong(response: AcquisitionHttpReceipt): boolean {
  return !response.dispatched && /official HTTPS endpoint/.test(response.error ?? "") && response.requestUrl.length > MAX_ADDRESS_CHARACTERS;
}

/** A response the size bound of one download refused (the acquisition client's payload_too_large errors). */
function sizeRefused(response: AcquisitionHttpReceipt): boolean {
  return /^payload_too_large(?:_or_invalid_length)?$/.test(response.error ?? "");
}

const MIB = 1024 * 1024;
/** A size as a result states it: bytes, with MiB beside them from one MiB on. */
const sizeWithMib = (bytes: number) => `${plural(bytes, "byte")}${bytes >= MIB ? ` (${mib(bytes)})` : ""}`;
/** A limit as a result states it: MiB from one MiB on, else bytes. */
const limitSize = (bytes: number) => (bytes >= MIB ? mib(bytes) : plural(bytes, "byte"));

/**
 * What the size bound refused and what it allowed (M9, defect F6: the text named neither the size nor the limit and
 * opened with the HTTP status of the refused response): the length the server announced, or that the response went
 * past the limit while it came; the limit is the size one download may hold, or what was left of the operation's
 * download budget when that was less.
 */
function sizeRefusalText(response: AcquisitionHttpReceipt, responseLimit: number, limits: AcquisitionLimits): string {
  const error = response.error!;
  const capacity = responseLimit >= limits.maxResponseBytes ? `the ${limitSize(responseLimit)} one download may hold`
    : `the ${limitSize(responseLimit)} left of the operation's download budget of ${limitSize(limits.maxTotalBytes)} (one download may hold ${limitSize(limits.maxResponseBytes)})`;
  if (error === "payload_too_large") return `the response exceeds the download size limit (${error}): it went past ${capacity}`;
  const declared = response.headers["content-length"];
  if (declared !== undefined && /^\d+$/.test(declared)) return `the response exceeds the download size limit (${error}): the server announced ${sizeWithMib(Number(declared))}, more than ${capacity}`;
  return `the response was refused by the download size limit (${error}): the length the server announced (${JSON.stringify(declared ?? "")}) is not a number of bytes, and a download may hold ${limitSize(responseLimit)}`;
}

/**
 * The arXiv identifiers of a query that names identifiers only, or null (M9, defect F4: arXiv answered a search_query
 * with an id: term HTTP 406). Each identifier is written bare, as arXiv:<id>, as id:<id> or as an arxiv.org address
 * (the forms acquire reads); they are separated by white space, commas or OR, and parentheses are ignored. A repeated
 * identifier is looked up once.
 */
export function arxivIdentifiersOnly(query: string): string[] | null {
  const tokens = query.replace(/(?<![A-Za-z0-9_])(arxiv|id)\s*:\s*/gi, "$1:").replace(/[(),]/g, " ").split(/\s+/).filter(Boolean);
  const ids: string[] = [];
  for (const token of tokens) {
    if (/^or$/i.test(token)) continue;
    let identity: ReturnType<typeof parseAcquisitionArxivId>;
    try { identity = parseAcquisitionArxivId(token.replace(/^id:/i, "")); } catch { return null; }
    if (!ids.some(id => id.toLowerCase() === identity.id.toLowerCase())) ids.push(identity.id);
  }
  return ids.length ? ids : null;
}

/**
 * arXiv's identifier lookup: the form the application uses for one identifier (server/src/v4/arxivVersionResolution.ts
 * arxivMetadataUrl), with one record per identifier.
 */
export function arxivIdListUrl(ids: readonly string[]): string {
  return `https://export.arxiv.org/api/query?id_list=${ids.map(encodeURIComponent).join(",")}&max_results=${ids.length}`;
}

/**
 * A response to a later page of a search that holds no records while the index names how many there are (M11a, definition 0.6.0):
 * the page starts after the last record. The application's parsers (not changed) read such a response as inconsistent; here it
 * is a page with no records. null: anything else (the parsers read it).
 */
function pastTheLastRecord(provider: "arxiv" | "inspire", text: string): ReturnType<typeof parseArxivAtom> | null {
  if (provider === "arxiv") {
    if (!/<feed\b/.test(text) || /<entry\b/.test(text)) return null;
    const total = /<(?:[A-Za-z]+:)?totalResults\b[^>]*>\s*(\d+)\s*</.exec(text);
    return total ? { hits: [], totalAvailable: Number(total[1]), rawHitCount: 0, invalidHitIndexes: [] } : null;
  }
  try {
    const raw = JSON.parse(text) as { hits?: { hits?: unknown; total?: unknown } };
    const total = typeof raw?.hits?.total === "number" ? raw.hits.total : (raw?.hits?.total as { value?: unknown } | undefined)?.value;
    return Array.isArray(raw?.hits?.hits) && raw.hits.hits.length === 0 && typeof total === "number" && Number.isSafeInteger(total) && total > 0
      ? { hits: [], totalAvailable: total, rawHitCount: 0, invalidHitIndexes: [] } : null;
  } catch { return null; }
}

/** Why a query that combines an id: term with other terms was sent as written (M9, defect F4). */
function arxivMixedIdentifierNote(query: string): string[] {
  return /(?<![A-Za-z0-9_])id\s*:/i.test(query)
    ? ["The query combines an arXiv identifier (id:…) with other terms, so it was sent as written (search_query); a query that names arXiv identifiers only is sent as arXiv's identifier lookup (id_list)."] : [];
}

/**
 * A note for each INSPIRE citation search (refersto) that names the cited work other than by its INSPIRE record number
 * (M9, defect F5: such a query came back with tens of thousands of unrelated records and was reported as any search).
 * The query is sent unchanged: the tool encodes its query parameter as every other one (a colon is %3A, as in the
 * citation search by record number that INSPIRE read as one), and no INSPIRE query documentation available to the
 * application confirms another form, so nothing is translated. M11a, definition 0.6.0 (M10b F7): a term that names the cited
 * work by its arXiv identifier is sent by record number (SourceTools citationByRecord) before this note is made, so the note
 * names the other forms only.
 */
function inspireCitationNote(query: string): string[] {
  const terms = [...query.matchAll(/(?<![A-Za-z0-9_])refersto\s*:?\s*([^\s()]+)/gi)].filter(match => !/^recid:\d+$/i.test(match[1])).map(match => match[0]);
  if (!terms.length) return [];
  const one = terms.length === 1;
  return [`INSPIRE may not have read ${terms.map(term => `"${term}"`).join(" and ")} as ${one ? "a citation search" : "citation searches"}: ${one ? "it names" : "they name"} the cited work other than by its INSPIRE record number (refersto:recid:<number>; the number ends each INSPIRE link in the results). The query was sent as written; the tool does not check how INSPIRE read it.`];
}

/** Whether a record an identifier lookup returned is that identifier: the same paper, and the same version when one was asked for. */
function returnedAs(hit: LiteratureHit, id: string): boolean {
  return namesSamePaper(hit.url, parseAcquisitionArxivId(id));
}

function reuseOf(hit: CacheHit): { mode: "reused"; obtainedAt: string; obtainedInTask: string; obtainedByOperation: string } {
  return { mode: "reused", obtainedAt: hit.entry.obtainedAt, obtainedInTask: hit.entry.taskId, obtainedByOperation: hit.entry.opId };
}

/** "reused saved result (obtained <time>, task <id>)" (implementation plan M7 item 3). */
function reusedText(obtained: { obtainedAt: string; obtainedInTask?: string }, taskId: string): string {
  return `Reused saved result (obtained ${obtained.obtainedAt}, task ${obtained.obtainedInTask ?? "unknown"}${obtained.obtainedInTask === taskId ? ", this task" : ""})`;
}

/** Whether an address names the paper of an identity (and its version, when one was asked for). */
function namesSamePaper(url: string, identity: ReturnType<typeof parseAcquisitionArxivId>): boolean {
  let actual: ReturnType<typeof parseAcquisitionArxivId>;
  try { actual = parseAcquisitionArxivId(url); } catch { return false; }
  return actual.baseId.toLowerCase() === identity.baseId.toLowerCase() && !(identity.version && actual.id !== identity.id);
}

/** Source bytes with their shape, and their text files decoded at most once (the application's decoder, synchronous). */
type DecodedSource = ReturnType<typeof decodeArxivSourceTextFiles>;
interface PreparedSource { shape: SourceShape; decode(): DecodedSource }
function preparedSource(bytes: Buffer, shape: SourceShape = sourceShape(bytes, DECODE_LIMITS)): PreparedSource {
  let decoded: DecodedSource | undefined;
  return { shape, decode: () => (decoded ??= decodeArxivSourceTextFiles(bytes, DECODE_LIMITS)) };
}

/** Bytes an arXiv source endpoint may give for a paper: a PDF, gzip, a tar archive, or TeX text. */
function recognizableSource(bytes: Buffer): boolean {
  if (bytes.subarray(0, 5).toString("ascii") === "%PDF-" || (bytes[0] === 0x1f && bytes[1] === 0x8b)) return true;
  if (bytes.length >= 262 && bytes.subarray(257, 262).toString("ascii") === "ustar") return true;
  return /\\(?:documentclass|documentstyle|begin|input|section|def|newcommand)\b/.test(bytes.subarray(0, 1 << 20).toString("utf8"));
}

function describeOrigin(file: RegisteredFile): string {
  const by = file.requestedBy === "user" ? "by the user" : "at the model's request";
  switch (file.origin) {
    case "user_provided": return `user-provided${file.requestedBy === "user" ? "" : ` (${by})`}`;
    case "retrieved": return `retrieved ${by} from ${file.retrieval?.url ?? "an external source"}${file.retrieval?.mode === "reused" ? ` (a reused saved result obtained ${file.retrieval.obtainedAt}, task ${file.retrieval.obtainedInTask ?? "unknown"})` : file.retrieval?.mode === "injected_test" ? " (test transport, not a live retrieval)" : ""}`;
    case "extracted_from_source": return `extracted ${by}: ${file.extraction?.representation === "tex_source" ? "TeX source" : file.extraction?.representation === "pdf_text" ? "PDF text" : "text"}, ${file.extraction?.location ?? "location not recorded"}`;
    case "model_written": return `written by write_file ${by}${file.previousVersion ? `; previous content at ${file.previousVersion}` : ""}`;
    case "program_output": return "program output";
  }
}

/**
 * One element of the search listing, as the saved results write it (an element with line breaks, such as an abstract that has them,
 * is several lines of the file), and what the result's output makes of it (flow 1.5.0, F3): the request address is left out, the
 * records line is followed by the line stating the short listing's rule, and an abstract may be cut (shortAbstract).
 */
interface ListingPart { text: string; role?: "request" | "records"; abstract?: string }
/** The search listing: the saved results, and the output that names the file they were saved as (flow 1.5.0, F3). */
interface SearchListing { saved: string; output(savedAs: string): { text: string; cut: number } }

/**
 * The saved search results and the result's short listing (flow 1.5.0, F3; SEARCH_LISTING_LIMITS). The saved text depends only on
 * the response and on when and in which task it was obtained, so a repeated request in the same task gives the same bytes and names
 * the saved file again; it is the listing this function wrote before 1.5.0, byte for byte (decision D21, tools.searchOutput.test.ts).
 * The output keeps every line of it in the same order but the request address, adds one line after "Records:" that states the rule
 * and names the saved file, and cuts an abstract longer than abstractWholeUpTo characters, naming the lines of the saved file that
 * hold it whole (counted from the same elements, so they are the lines read_file numbers).
 */
function searchListing(provider: "arxiv" | "inspire", query: string, url: string, parsed: ReturnType<typeof parseArxivAtom>,
  obtained: { obtainedAt: string; obtainedInTask?: string }, taskId: string, transport: "live" | "injected_test", lookup: readonly string[] | null, lookupNotes: string,
  details: ReadonlyMap<string, string>): SearchListing {
  const parts: ListingPart[] = [{ text: `# ${provider === "arxiv" ? "arXiv" : "INSPIRE"} search results` }, { text: "" },
    { text: `Query: ${query}` }, ...(lookup ? [{ text: `Identifier lookup (id_list): ${lookup.join(", ")}.` }] : []), { text: `Request: ${url}`, role: "request" as const },
    { text: `Obtained: ${obtained.obtainedAt} in task ${obtained.obtainedInTask ?? taskId}${transport === "injected_test" ? " (test transport, not a live retrieval)" : ""}` },
    { text: `Records: ${parsed.hits.length}${parsed.totalAvailable !== null ? ` of ${parsed.totalAvailable} available` : ""}; metadata and abstracts as the index returned them, not full text.`, role: "records" as const },
    ...(provider === "inspire" ? [{ text: `Authors: the first ${LISTED_AUTHORS} named, then how many more.` }] : []),
    ...(lookupNotes ? [{ text: lookupNotes }] : []), { text: "" }];
  for (const [index, hit] of parsed.hits.entries()) parts.push(...hitLines(index + 1, hit, details.get(hit.rawRecordLocator) ?? null), { text: "" });
  if (!parsed.hits.length) parts.push({ text: "(no records)" }, { text: "" });
  const joined = (texts: readonly string[]) => `${texts.join("\n").replace(/\n+$/, "")}\n`;
  return {
    saved: joined(parts.map(part => part.text)),
    output(savedAs) {
      const { abstractCharacters, abstractWholeUpTo } = SEARCH_LISTING_LIMITS;
      const texts: string[] = [];
      let line = 1, cut = 0;
      for (const part of parts) {
        const first = line;
        line += 1 + (part.text.match(/\n/g)?.length ?? 0);
        if (part.role === "request") continue;
        texts.push(part.text);
        if (part.role === "records") texts.push(`Shown here: abstracts of up to ${count(abstractWholeUpTo)} characters whole, longer ones cut at a word boundary within their first ${count(abstractCharacters)} characters where marked; the request address and every abstract whole are in ${savedAs} (read_file reads it).`);
        const short = part.abstract === undefined ? null : shortAbstract(part.abstract);
        if (!short) continue;
        cut++;
        texts[texts.length - 1] = `Abstract: ${short.shown} [the abstract is cut here: ${count(short.more)} more characters are in ${savedAs}, ${line - 1 === first ? `line ${first}` : `lines ${first}-${line - 1}`}]`;
      }
      return { text: joined(texts), cut };
    },
  };
}

/**
 * An abstract as the short listing shows it (flow 1.5.0, F3; SEARCH_LISTING_LIMITS), or null when it is shown whole: at most
 * abstractWholeUpTo characters (code points, each run of white space read as one space). A longer one is written with single spaces
 * up to the last word boundary within its first abstractCharacters characters (the bound itself when a word ends there; inside a
 * word only when no space comes before the bound). more: the characters of the saved abstract after the cut, its white space as
 * written there and the white space at the cut not counted.
 */
function shortAbstract(abstract: string): { shown: string; more: number } | null {
  const { abstractCharacters, abstractWholeUpTo } = SEARCH_LISTING_LIMITS;
  const written = Array.from(abstract);
  const space = (character: string | undefined) => character !== undefined && /\s/u.test(character);
  if (Array.from(abstract.replace(/\s+/g, " ").trim()).length <= abstractWholeUpTo) return null;
  const shown: string[] = [];
  let index = 0, boundary = { shown: -1, index: -1 };
  while (index < written.length && shown.length < abstractCharacters) {
    if (!space(written[index])) { shown.push(written[index++]); continue; }
    boundary = { shown: shown.length, index };
    shown.push(" ");
    while (space(written[index])) index++;
  }
  // The bound fell inside a word: back to the last space shown (none: the word is cut at the bound).
  const end = index < written.length && !space(written[index]) && boundary.shown > 0 ? boundary : { shown: shown.length, index };
  let rest = end.index;
  while (space(written[rest])) rest++;
  return { shown: shown.slice(0, end.shown).join("").trimEnd(), more: written.length - rest };
}

function hitLines(number: number, hit: LiteratureHit, detail: string | null): ListingPart[] {
  const ids = [hit.arxivId ? `arXiv ${hit.arxivId}` : hit.url.includes("arxiv.org") ? `arXiv ${hit.providerRecordId}` : `record ${hit.providerRecordId}`, hit.doi ? `DOI ${hit.doi}` : ""].filter(Boolean).join(" · ");
  return [{ text: `## ${number}. ${hit.title.replace(/\s+/g, " ").trim()}` }, { text: `${ids} · ${hit.url}` }, ...(detail ? [{ text: detail }] : []),
    hit.abstract ? { text: `Abstract: ${hit.abstract.trim()}`, abstract: hit.abstract.trim() } : { text: "Abstract: (none returned)" }];
}

/** How many authors of an arXiv record the listing names; the rest are counted. */
const LISTED_AUTHORS = 5;

/** The text of an XML element's content with the five predefined entities and character references read. */
function xmlText(text: string): string {
  return text.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(amp|lt|gt|quot|apos));/gi, (whole, hex: string | undefined, decimal: string | undefined, name: string | undefined) => {
    if (name) return ({ amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'" } as Record<string, string>)[name.toLowerCase()];
    const code = hex ? Number.parseInt(hex, 16) : Number(decimal);
    return Number.isSafeInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  }).replace(/\s+/g, " ").trim();
}

/**
 * The line a record adds to the listing besides its title, identifiers and abstract (M9, F8: the listing named no
 * authors or year), keyed by the record's locator in the response (LiteratureHit.rawRecordLocator): for arXiv, the authors
 * (the first LISTED_AUTHORS, then how many more) and the dates of the first and the returned version, read from the Atom
 * entries; for INSPIRE, the publication (journal, volume, year, article or first page) from the publication_info the
 * request already asks for. The application's parsers, which read the records, give none of these; this reading only
 * adds them, so a response it cannot read in the same way (entries that do not line up with the records) adds nothing.
 */
function recordDetails(provider: "arxiv" | "inspire", response: Buffer, rawHitCount: number): Map<string, string> {
  const details = new Map<string, string>();
  const text = response.toString("utf8");
  if (provider === "arxiv") {
    const entries = [...text.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/g)].map(match => match[1]);
    if (entries.length !== rawHitCount) return details;
    for (const [index, entry] of entries.entries()) {
      const authors = [...entry.matchAll(/<author\b[^>]*>[\s\S]*?<name\b[^>]*>([\s\S]*?)<\/name>[\s\S]*?<\/author>/g)].map(match => xmlText(match[1])).filter(Boolean);
      const date = (element: string) => /^\d{4}-\d{2}-\d{2}/.exec(xmlText(new RegExp(`<${element}\\b[^>]*>([\\s\\S]*?)</${element}>`).exec(entry)?.[1] ?? ""))?.[0] ?? null;
      const [first, returned] = [date("published"), date("updated")];
      const parts = [authors.length ? `Authors: ${authors.slice(0, LISTED_AUTHORS).join(", ")}${authors.length > LISTED_AUTHORS ? ` and ${authors.length - LISTED_AUTHORS} more (${authors.length} authors)` : ""}` : "",
        first ? `First version ${first}` : "", returned && returned !== first ? `This version ${returned}` : ""].filter(Boolean);
      if (parts.length) details.set(`Atom /feed/entry[${index + 1}]`, parts.join(" · "));
    }
    return details;
  }
  let hits: unknown;
  try { hits = (JSON.parse(text) as { hits?: { hits?: unknown } })?.hits?.hits; } catch { return details; }
  if (!Array.isArray(hits)) return details;
  const words = (value: unknown) => (typeof value === "string" || (typeof value === "number" && Number.isFinite(value)) ? String(value).replace(/\s+/g, " ").trim() : "");
  for (const [index, item] of hits.entries()) {
    const metadata = (item as { metadata?: { publication_info?: unknown; authors?: unknown; preprint_date?: unknown } } | null)?.metadata;
    const parts: string[] = [];
    // Authors (M9, F8; definition 0.5.0): the first LISTED_AUTHORS full names in the order INSPIRE gives, then how many more.
    const authors = Array.isArray(metadata?.authors) ? (metadata!.authors as unknown[]).map(author => words((author as { full_name?: unknown } | null)?.full_name)).filter(Boolean) : [];
    if (authors.length) parts.push(`Authors: ${authors.slice(0, LISTED_AUTHORS).join("; ")}${authors.length > LISTED_AUTHORS ? ` and ${authors.length - LISTED_AUTHORS} more (${authors.length} authors)` : ""}`);
    const preprint = /^\d{4}(?:-\d{2}(?:-\d{2})?)?/.exec(words(metadata?.preprint_date))?.[0];
    if (preprint) parts.push(`Preprint date ${preprint}`);
    const infos = metadata?.publication_info;
    for (const info of (Array.isArray(infos) ? infos : []) as Record<string, unknown>[]) {
      if (!info || typeof info !== "object") continue;
      const journal = words(info.journal_title), volume = words(info.journal_volume), year = words(info.year), article = words(info.artid) || words(info.page_start);
      const freeText = words(info.pubinfo_freetext);
      const publication = journal ? `Published in ${[journal, volume, year ? `(${year})` : "", article].filter(Boolean).join(" ")}`
        : freeText ? `Published in ${freeText}` : year ? `Publication year ${year}` : "";
      if (publication) { parts.push(publication); break; }
    }
    if (parts.length) details.set(`/hits/hits/${index}`, parts.join(" · "));
  }
  return details;
}

/** An earlier extraction of the same bytes that is not whole in the registry (earlierExtraction). */
interface PartialExtraction { opId: string; present: number; setAside: number; expected: number | null; allSetAside: boolean }

/** Why the text was extracted again although the same bytes were extracted earlier in this task. */
function cutShortText(partial: PartialExtraction): string {
  if (partial.allSetAside) return `Every text file of an earlier extraction of the same bytes in this task (operation ${partial.opId}) was marked no longer used by the user, so the text was extracted again.`;
  const found = partial.expected === null
    ? `${plural(partial.present, "text file")} registered, in use and unchanged; how many it produced is not recorded`
    : `${count(partial.present)} of its ${plural(partial.expected, "text file")} registered, in use and unchanged${partial.setAside ? `, ${count(partial.setAside)} marked no longer used by the user` : ""}`;
  return `An earlier extraction of the same bytes in this task (operation ${partial.opId}) is not whole in the file registry (${found}), so the text was extracted again.`;
}

/**
 * The listing of an extraction: its status, each text file with its representation, location and line count, the issues, and the
 * first lines of the main text when they are shown (M11a, definition 0.6.0; M10b F3). M10b F5: an extraction that produced no file
 * says so, instead of pointing to files below that are not there.
 */
function extractionListing(files: readonly { path: string; representation: string; location: string; lines: number | null }[], issues: readonly string[], status: string, reuse: string,
  preview: ExtractionPreview | null = null): string {
  const label = (representation: string) => (representation === "tex_source" ? "TeX source" : representation === "pdf_text" ? "PDF text" : "text");
  const lines = [files.length
    ? `Extraction: ${status}${reuse ? `; ${reuse}` : ""}. The files below are available; none has been read yet${preview?.linesShown ? `, except the lines of ${preview.path} shown after them` : ""}.`
    : `Extraction: ${status}${reuse ? `; ${reuse}` : ""}. No text file was extracted.`];
  for (const file of files) lines.push(`- ${file.path} (${label(file.representation)}, ${file.location}${file.lines !== null ? `, ${plural(file.lines, "line")}` : ""})`);
  if (issues.length) lines.push("Issues:", ...issues.map(issue => `- ${issue}`));
  return `${lines.join("\n")}\n${preview ? preview.text : ""}`;
}

/**
 * What acquire and extract_source show of the main text (M10b F3): its path, the text after the listing, the sentence of the summary,
 * and whether lines of it are shown (a find that no line matches shows none; M11a review fix batch 1).
 */
interface ExtractionPreview { path: string; text: string; sentence: string; linesShown: boolean }

/** The line that begins the document of a TeX file (not in a comment): where the main text's shown lines start (M10b F3). */
const DOCUMENT_BEGIN = /^[^%\n]*\\begin\s*\{document\}/m;

/**
 * The part of the main text an acquire or extract_source operation asks for (M11a review fix batch 1; M10b F3): its startLine, endLine
 * and find as the checks of the request accepted them, as a phrase ("startLine 120, endLine 260"); "" when none is given.
 */
function askedPart(op: Operation): string {
  const { startLine, endLine, find } = op.input.params;
  return [typeof startLine === "number" ? `startLine ${startLine}` : "", typeof endLine === "number" ? `endLine ${endLine}` : "",
    typeof find === "string" ? `find ${JSON.stringify(find)}` : ""].filter(Boolean).join(", ");
}

/**
 * What acquire and extract_source say when startLine, endLine or find was given and no main text with lines was recognized (none: no
 * text file was extracted at all); "" when none of them was given.
 */
function partNotShown(op: Operation, none = false): string {
  const asked = askedPart(op);
  if (!asked) return "";
  return ` The part asked for (${asked}) is not shown: ${none ? "no text file was extracted."
    : "no main text with lines was recognized among the extracted files (the PDF text, the TeX file that holds \\begin{document}, or the only TeX file); read the file you need with read_file."}`;
}

/**
 * The text of a member the decoder leaves out for a reason that does not concern safety (M11a, definition 0.6.0; M10b F4, F5), or
 * null: bytes with no control byte other than tab, line feed, form feed and carriage return (the decoder's own rule for text), in
 * which sequences that are not UTF-8 are at most one in ten of the characters (the text rule of the request materials,
 * materials.ts binaryReason); each such sequence becomes U+FFFD, as the UTF-8 decoder gives it, and notUtf8 counts them.
 */
function textReading(content: Buffer): { text: string; notUtf8: number } | null {
  for (const byte of content) if ((byte < 32 && byte !== 9 && byte !== 10 && byte !== 12 && byte !== 13) || byte === 127) return null;
  const facts = textFacts(content);
  if (!facts.characters || facts.notUtf8 * 10 > facts.characters) return null;
  return { text: content.toString("utf8"), notUtf8: facts.notUtf8 };
}
