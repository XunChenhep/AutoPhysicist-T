// Reference access levels of the current manuscript (implementation plan M13a item 3; charter 5, 8, 12; design M13a Part C, R12, R13,
// V4; decisions D18-D22). Each reference of the current manuscript is matched mechanically, by the arXiv identifier or the DOI its
// entry writes, with this task's own records, and the highest of these levels that its records reach is shown, with the facts:
//   not matched                                   the entry writes no arXiv identifier or DOI, or no record names it;
//   search record, metadata only                  a saved search result (sources/search-*/results.md) lists it without an abstract;
//   search record with abstract                   a saved search result lists it with its abstract;
//   not obtained (acquisition attempted)          an acquisition of it was attempted and obtained nothing (calls/*/ops/, the user's
//                                                 tool requests);
//   full text in hand, none of its text supplied  an original of it (TeX source or PDF) is a file of this task, and no line of its text
//                                                 was supplied;
//   full text, part of its text supplied          some of its text was supplied ("k of n TeX files complete, m in part");
//   full text, all its text files supplied        each TeX file (.tex, .ltx) of a complete extraction of it, or its PDF text, was
//                                                 supplied whole (decision D20 b: conservative; a paper split into many files read
//                                                 by \input is "part" until each of them was supplied), and that extraction is known
//                                                 to be whole: as many of its files are registered as it produced (its fileCount, as
//                                                 tools/sources.ts earlierExtraction counts them; an extraction cut short, or a linked
//                                                 run's inheritance list holding only some of them, is "part").
// "Supplied" means what the records show went to the model (decision D18 b): the lines read_file returned (run/reading.jsonl, text,
// requested by the model; with find, the lines it showed), the lines acquire and extract_source showed of the main text (suppliedBy),
// and a file a sent request carried complete (calls/<callId>/inputs.json, delivery provided; carried in part, it counts as in part).
// It never says that anything was read, and a line cut short where it was shown counts as in part. The same bytes obtained twice are
// one original (by sha256): the text files of its extractions with equal bytes count together, whatever path the lines were supplied
// under. A reading or a request material counts for a registered text file by its path and its bytes, so lines of earlier bytes never
// count for a changed file, and the same bytes in another paper (a shared macro file, say) never count for this one.
// Records: run/files.jsonl (originals by their arXiv address, extracted text by the sha256 of its original, saved search results),
// sources/search-*/results.md as the search tool writes them (decision D21: its fixed listing format, tools/sources.ts hitLines, locked
// by a round-trip test; the tool and its registration are not changed), run/reading.jsonl, calls/*/meta.json and inputs.json (only
// calls that were sent), the acquire operations in calls/*/ops/ and service/user-tools.jsonl; in a linked run also inherited/ (the
// registered files its inheritance list names, the reading records cut at its boundary, the inherited calls), said to be "in the
// origin task". A DOI alone is followed through a search record that names the same DOI with an arXiv identifier ("linked via"); when
// the entry writes its own arXiv identifier, another one named with its DOI is only stated, never used for the level.
// Entries: a .bib by its entries (extractSourceBibtexEntriesFromText, frozen and only imported), a \bibitem list in a .tex, .ltx or
// .bbl (apsrev's \Eprint and \doibase included), a Markdown manuscript's References section cut as its PDF cuts it
// (render/manuscript/fromMarkdown.ts, so "Ref. i" is the i-th reference of that PDF). Every entry of these lists is listed, whether
// the text cites it or not (an entry key an earlier file listed, as a .bbl made from the .bib, or an earlier entry of the same file, once;
// a note says which). Without any of these one sentence says so; the text of the manuscript is never searched for identifiers, and
// its wording is never checked. A bare new-style arXiv number in free text is not taken (it could be a DOI's or a page's digits); an
// upload is never matched by its file name.
// The result is a pointer for the reviewing stages and the final report, generated for display only: nothing reads it to decide
// anything, it writes nothing, and it is never a condition for advancing (charter 3.1, 12). Only the records summary
// (recordsSummary.ts) imports it, and from M13a part D the local part of the Final Report (importRules.test.ts); the advance and branch
// modules never do.
import { createHash } from "node:crypto";
import path from "node:path";
import { extractSourceBibtexEntriesFromText } from "../services/sourceBibliographyAuthority.js";
import { parseAcquisitionArxivId } from "../v4/acquisitionMetadata.js";
import { callCountsAsSent, callPaths, type InputInventory } from "./calls.js";
import { readFailureText } from "./edits.js";
import { readRunRecords } from "./events.js";
import { EARLIER_DIRECTORY, INHERITANCE_RECORD_PATH, INHERITED_DIRECTORY, inheritedRegisteredFilesOf, readLinkedRun } from "./linkedRunRecords.js";
import { manuscriptFromMarkdown } from "./render/manuscript/fromMarkdown.js";
import { CALL_ID_PATTERN } from "./state.js";
import { FileRunStore, StorageIoError } from "./store.js";
import { readToolOp, readToolRound } from "./toolRounds.js";
import type { CallMeta } from "./types.js";
import { readFileRegistry, type RegisteredFile } from "./userFiles.js";

/** The levels, lowest first (decision D20). */
export const ACCESS_LEVELS = [
  "not matched",
  "search record, metadata only",
  "search record with abstract",
  "not obtained (acquisition attempted)",
  "full text in hand, none of its text supplied",
  "full text, part of its text supplied",
  "full text, all its text files supplied",
] as const;
export type AccessLevel = typeof ACCESS_LEVELS[number];
const [NOT_MATCHED, METADATA_ONLY, WITH_ABSTRACT, NOT_OBTAINED, IN_HAND, PART_SUPPLIED, ALL_SUPPLIED] = ACCESS_LEVELS;
/** Decision D22: the plan's Chinese label of "not matched", written verbatim before it where a reader asks for it (the local part of the Final Report). */
export const NOT_MATCHED_CHINESE = "未能匹配";
/** Rows of the table; the others are counted and pointed to (the manuscript's own files). */
export const REFERENCE_ROWS = 200;
const CELL = 180;
const ENTRY_TEXT = 90;
const RECORDS_NAMED = "run/files.jsonl, run/reading.jsonl, calls/*/inputs.json and calls/*/ops/";

/**
 * The fixed explanation before the table (decision D20, design Part C): matched by identifier only, a pointer; the manuscript's wording
 * is not checked and the writing is not held up; a paper found only in another paper's bibliography is not access; the levels, and what
 * "supplied" and "its text" mean.
 */
export const REFERENCE_ACCESS_EXPLANATION = "Each reference of the current manuscript is matched mechanically, by the arXiv identifier or DOI its entry writes, "
  + "with this task's search, acquisition and reading records; the result is a pointer only. Every entry of the manuscript's reference lists is listed, cited in its text or not. "
  + "The wording of the manuscript is not checked, nothing here holds up the writing, "
  + "and a paper that appears only in the bibliography of another paper is not counted as accessed. Levels, lowest first: "
  + `${ACCESS_LEVELS.join("; ")}. "Supplied" means that a tool returned the lines to the model (read_file, or the lines acquire and extract_source showed) `
  + "or that a sent request carried the file complete; it does not say that anything was read. A paper's text is its TeX files (.tex, .ltx) or its PDF text, and \"all\" is said "
  + "only when each of them was supplied whole. A DOI alone is also matched through a search record that lists the same DOI with an arXiv identifier (\"linked via\").";
/** Said when the current manuscript has no reference list the matching reads. */
export const NO_REFERENCE_LIST = "No reference list was found in the current manuscript (the entries of a .bib file, a \\bibitem list of a .tex, .ltx or .bbl file, "
  + "or the References section of a Markdown manuscript), so nothing is matched; the text of the manuscript is not searched for identifiers.";

/** otherVersions: the other versions one entry writes of the same identifier (only when it writes more than one; the entry is still one paper). */
export interface ArxivIdentifier { key: string; version: string | null; written: string; otherVersions?: string[] }
export interface DoiIdentifier { key: string; written: string }
export interface ReferenceIdentifiers { arxiv: ArxivIdentifier[]; dois: DoiIdentifier[] }

/** A reference of the manuscript as its file lists it. */
export interface ManuscriptReference {
  /** "Ref. i" (a Markdown manuscript, in the order of its References section, as its PDF numbers them) or the entry's key. */
  label: string;
  /** The manuscript file that lists it. */
  file: string;
  /** Its title or its text, shortened. */
  text: string;
  identifiers: ReferenceIdentifiers;
}

/** One row of the table: a reference (or one of the identifiers of a reference that names several papers) and the level its records reach. */
export interface ReferenceRow { label: string; file: string; text: string; identifiers: string[]; level: AccessLevel; facts: string[] }

export interface ReferenceAccessReport {
  /** When the matching was made (it reads the records as they are then). */
  asOf: string;
  manuscriptFiles: string[];
  sources: { file: string; kind: "BibTeX" | "\\bibitem list" | "References section"; entries: number }[];
  /** Entries listed (an entry whose key an earlier file, or an earlier entry of its own file, already listed is not listed again). */
  entries: number;
  rows: ReferenceRow[];
  counts: Record<AccessLevel, number>;
  /** Rows whose entry writes no arXiv identifier or DOI (they are "not matched"). */
  withoutIdentifier: number;
  notes: string[];
  /** Records (or manuscript files) that could not be read, so what they hold is missing above. */
  unreadable: string[];
}

// ---------------------------------------------------------------- identifiers

/**
 * An arXiv identifier as compared: the base identifier in lower case, the subject class of an old-style one left out (an identifier
 * written archive.XX/NNNNNNN is archive/NNNNNNN), the version apart. Checked by the application's own parser (month 01-12, four or five
 * digits); a trailing subject class in brackets and a .pdf ending are left out. null: not an arXiv identifier.
 */
export function arxivIdentifier(written: string): ArxivIdentifier | null {
  const value = written.trim().replace(/\s*\[[^\]]*\]\s*$/, "").replace(/\.pdf$/i, "");
  let parsed: ReturnType<typeof parseAcquisitionArxivId>;
  try { parsed = parseAcquisitionArxivId(value); } catch { return null; }
  const slash = parsed.baseId.indexOf("/");
  const key = slash < 0 ? parsed.baseId : `${parsed.baseId.slice(0, slash).replace(/\..*$/, "")}${parsed.baseId.slice(slash)}`;
  return { key: key.toLowerCase(), version: parsed.version?.toLowerCase() ?? null, written: written.trim() };
}

/**
 * A DOI as compared (design Part C): an https://doi.org/ (or dx.doi.org) address and a doi: prefix left out, percent-encoding read,
 * BibTeX braces and \_ undone, trailing punctuation and closing brackets without their opening one trimmed (inner ones, as in
 * JHEP09(2010)073, kept), compared in lower case; shown as written. null: not a DOI (10.<registrant>/<suffix>).
 */
export function doiIdentifier(written: string): DoiIdentifier | null {
  let value = written.trim().replace(/^\\url\s*\{?/i, "").replace(/^(?:https?:\/\/)?(?:dx\.)?doi\.org\//i, "").replace(/^doi\s*:\s*/i, "");
  try { value = decodeURIComponent(value); } catch { /* kept as written */ }
  value = value.replace(/[{}]/g, "").replace(/\\_/g, "_").trim();
  const unopened = (close: string, open: string) => value.endsWith(close) && value.split(open).length < value.split(close).length;
  while (/[.,;:]$/.test(value) || unopened(")", "(") || unopened("]", "[")) value = value.slice(0, -1);
  if (!/^10\.\d{4,9}\/\S+$/.test(value)) return null;
  return { key: value.toLowerCase(), written: written.trim() };
}

/** Old-style arXiv archives: only these are taken from free text without an arXiv: prefix or an address (design Part C). */
const OLD_STYLE_ARCHIVES = ["astro-ph", "cond-mat", "gr-qc", "hep-ex", "hep-lat", "hep-ph", "hep-th", "math-ph", "nucl-ex", "nucl-th", "quant-ph", "nlin", "physics",
  "math", "cs", "q-bio", "q-fin", "stat", "chao-dyn", "solv-int", "patt-sol", "adap-org", "comp-gas", "chem-ph", "supr-con", "mtrl-th", "acc-phys", "alg-geom", "ao-sci",
  "atom-ph", "bayes-an", "cmp-lg", "dg-ga", "funct-an", "plasm-ph", "q-alg"];
const ARXIV_FORM = "(?:[A-Za-z][A-Za-z.-]*\\/\\d{7}|\\d{4}\\.\\d{4,5})(?:v\\d+)?";
const ARXIV_ADDRESS = new RegExp(`arxiv\\.org\\/(?:abs|pdf|src)\\/(${ARXIV_FORM})(?![\\w])`, "gi");
const ARXIV_PREFIXED = new RegExp(`(?<![A-Za-z])arxiv\\s*:\\s*(${ARXIV_FORM})(?![\\w])`, "gi");
const OLD_STYLE_BARE = new RegExp(`(?<![\\w./-])((?:${OLD_STYLE_ARCHIVES.join("|")})(?:\\.[A-Za-z]{2})?\\/\\d{7}(?:v\\d+)?)(?![\\w])`, "gi");
// A \_ inside a DOI (a .bbl's \doibase, a \bibitem, a url or note field) is taken whole; doiIdentifier undoes it.
const DOI_FORM = /(?<![\w.])(10\.\d{4,9}(?:\/|%2[fF])(?:\\_|[^\s"<>{}\\])+)/g;

/** One identifier per paper, by its comparison key: the same identifier written again (with another version, or none) adds only that version. */
function addArxiv(into: ReferenceIdentifiers, found: ArxivIdentifier | null): void {
  if (!found) return;
  const same = into.arxiv.find(item => item.key === found.key);
  if (!same) { into.arxiv.push(found); return; }
  if (found.version && found.version !== same.version && !same.otherVersions?.includes(found.version)) (same.otherVersions ??= []).push(found.version);
}
function addDoi(into: ReferenceIdentifiers, found: DoiIdentifier | null): void {
  if (!found) return;
  // DataCite's DOI of an arXiv paper names the arXiv identifier.
  const arxiv = /^10\.48550\/arxiv\.(.+)$/i.exec(found.key);
  if (arxiv) { addArxiv(into, arxivIdentifier(arxiv[1])); return; }
  if (!into.dois.some(item => item.key === found.key)) into.dois.push(found);
}

/** The arXiv identifiers (by address, arXiv: prefix, or an old-style one of a known archive) and DOIs a free text writes. */
export function identifiersInText(text: string, into: ReferenceIdentifiers = { arxiv: [], dois: [] }): ReferenceIdentifiers {
  for (const pattern of [ARXIV_ADDRESS, ARXIV_PREFIXED, OLD_STYLE_BARE]) for (const match of text.matchAll(pattern)) addArxiv(into, arxivIdentifier(match[1]));
  for (const match of text.matchAll(DOI_FORM)) addDoi(into, doiIdentifier(match[1]));
  return into;
}

// ---------------------------------------------------------------- entries

/** The end of the group that opens at `at` ({…} or […], braces counted inside brackets), or -1 when it is not closed. */
function groupEnd(text: string, at: number): number {
  const open = text[at], close = open === "[" ? "]" : "}";
  let depth = 0, braces = 0;
  for (let index = at; index < text.length; index++) {
    const character = text[index];
    if (character === "\\") { index++; continue; }
    if (open === "[") {
      if (character === "{") braces++;
      else if (character === "}") braces--;
      else if (character === "]" && braces <= 0) return index;
      continue;
    }
    if (character === open) depth++;
    else if (character === close && --depth === 0) return index;
  }
  return -1;
}

/** The key and the fields (lower-case names, values without their outer braces or quotes) of one BibTeX entry; never throws. */
export function bibtexFields(entry: string): { key: string | null; fields: Map<string, string> } {
  const header = /^\s*@[A-Za-z]+\s*[{(]\s*([^,\s{}()]*)\s*,/.exec(entry);
  const fields = new Map<string, string>();
  if (!header) return { key: null, fields };
  let at = header[0].length;
  while (at < entry.length) {
    const name = /^[\s,]*([A-Za-z][\w:.+-]*)\s*=\s*/.exec(entry.slice(at));
    if (!name) break;
    at += name[0].length;
    let value = "";
    for (;;) {
      if (entry[at] === "{") {
        const end = groupEnd(entry, at);
        value += entry.slice(at + 1, end < 0 ? entry.length : end);
        at = end < 0 ? entry.length : end + 1;
      } else if (entry[at] === "\"") {
        let end = at + 1, depth = 0;
        while (end < entry.length && !(entry[end] === "\"" && depth === 0 && entry[end - 1] !== "\\")) { if (entry[end] === "{") depth++; else if (entry[end] === "}") depth--; end++; }
        value += entry.slice(at + 1, end);
        at = end + 1;
      } else {
        const bare = /^[^,#{}()\s"]+/.exec(entry.slice(at));
        if (!bare) break;
        value += bare[0];
        at += bare[0].length;
      }
      const join = /^\s*#\s*/.exec(entry.slice(at));
      if (!join) break;
      at += join[0].length;
    }
    if (!fields.has(name[1].toLowerCase())) fields.set(name[1].toLowerCase(), value.replace(/\s+/g, " ").trim());
  }
  return { key: header[1] || null, fields };
}

/** Text shown for an entry: TeX commands, braces and white space reduced, at most ENTRY_TEXT characters. */
function shownText(text: string): string {
  const flat = text.replace(/\\bib(?:info|field)\s*\{[^{}]*\}/g, " ").replace(/\\[A-Za-z@]+\*?\s*/g, " ").replace(/[{}~]/g, " ").replace(/\s+/g, " ").trim();
  return flat.length <= ENTRY_TEXT ? flat : `${flat.slice(0, ENTRY_TEXT - 1)}…`;
}

/** The identifiers of a BibTeX entry: its eprint fields (arXiv unless another archive prefix is given), its doi field, and its url, note, howpublished and journal. */
function bibtexIdentifiers(fields: ReadonlyMap<string, string>): ReferenceIdentifiers {
  const found: ReferenceIdentifiers = { arxiv: [], dois: [] };
  const prefix = (fields.get("archiveprefix") ?? fields.get("eprinttype") ?? "").trim();
  for (const name of ["eprint", "arxivid", "arxiv"]) {
    const value = fields.get(name);
    if (!value || (name === "eprint" && prefix && !/^arxiv$/i.test(prefix))) continue;
    const direct = arxivIdentifier(value);
    if (direct) addArxiv(found, direct);
    else identifiersInText(value, found);
  }
  // Commas and semicolons may belong to a DOI suffix; do not turn one identifier into another.
  for (const written of (fields.get("doi") ?? "").split(/\s+/).filter(Boolean)) addDoi(found, doiIdentifier(written));
  for (const name of ["url", "note", "howpublished", "journal"]) { const value = fields.get(name); if (value) identifiersInText(value, found); }
  return found;
}

/** Text with TeX comments removed (a % that is not escaped, to the end of its line). */
const withoutComments = (text: string) => text.replace(/\r\n?/g, "\n").split("\n").map(line => line.replace(/(^|[^\\])%.*$/, "$1")).join("\n");

/** The \bibitem entries of the thebibliography environments of a .tex, .ltx or .bbl file (apsrev's [{…}] label allowed). */
export function bibitemEntries(text: string): { key: string | null; body: string }[] {
  const entries: { key: string | null; body: string }[] = [];
  for (const environment of withoutComments(text).matchAll(/\\begin\s*\{thebibliography\}([\s\S]*?)(?:\\end\s*\{thebibliography\}|$)/g)) {
    for (const part of environment[1].split(/\\bibitem(?![A-Za-z@])/).slice(1)) {
      let at = /^\s*/.exec(part)![0].length;
      if (part[at] === "[") { const end = groupEnd(part, at); at = end < 0 ? part.length : end + 1; at += /^\s*/.exec(part.slice(at))![0].length; }
      let key: string | null = null;
      if (part[at] === "{") { const end = groupEnd(part, at); key = part.slice(at + 1, end < 0 ? part.length : end).trim() || null; at = end < 0 ? part.length : end + 1; }
      entries.push({ key, body: part.slice(at) });
    }
  }
  return entries;
}

type SourceKind = ReferenceAccessReport["sources"][number]["kind"];
const kindOf = (file: string): SourceKind | null => (/\.bib$/i.test(file) ? "BibTeX" : /\.(?:tex|ltx|bbl)$/i.test(file) ? "\\bibitem list" : /\.(?:md|markdown|txt)$/i.test(file) ? "References section" : null);

/** A key as the table's first column: one that does not begin with a letter or digit (a "[" a reader's TeX would take for an optional argument, say) is written after "key". */
const keyLabel = (key: string) => (/^[\p{L}\p{N}]/u.test(key) ? key : `key ${key}`);

/** The references a manuscript file lists, in its order. */
export function referencesOf(file: string, text: string): ManuscriptReference[] {
  const kind = kindOf(file);
  if (kind === "BibTeX") return extractSourceBibtexEntriesFromText(text).map((entry, index) => {
    const { key, fields } = bibtexFields(entry);
    return { label: key ? keyLabel(key) : `entry ${index + 1} of ${path.posix.basename(file)}`, file, text: shownText(fields.get("title") ?? fields.get("howpublished") ?? fields.get("note") ?? ""),
      identifiers: bibtexIdentifiers(fields) };
  });
  if (kind === "\\bibitem list") return bibitemEntries(text).map((item, index) => ({ label: item.key ? keyLabel(item.key) : `item ${index + 1} of ${path.posix.basename(file)}`, file, text: shownText(item.body),
    identifiers: identifiersInText(item.body) }));
  if (kind === "References section") return manuscriptFromMarkdown(text).bibliography.map((item, index) => ({
    label: `Ref. ${index + 1}${item.id !== `reference-${index + 1}` && item.id !== String(index + 1) ? ` (${item.id})` : ""}`, file, text: shownText(item.citation), identifiers: identifiersInText(item.citation),
  }));
  return [];
}

// ---------------------------------------------------------------- the search listing

/** A record of a saved search result as tools/sources.ts hitLines writes it. */
export interface ListedRecord { number: number; arxiv: string | null; record: string | null; doi: string | null; url: string; abstract: boolean }

/**
 * The records of a saved search result (decision D21): each is "## n. <title>", then "arXiv <id> · DOI <doi> · <url>" (or "record <n>
 * · …", the DOI only when the index gave one), optional detail lines, and "Abstract: …" ("Abstract: (none returned)" without one).
 */
export function parseSearchListing(text: string): ListedRecord[] {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const records: ListedRecord[] = [];
  for (let index = 0; index < lines.length - 1; index++) {
    const heading = /^## (\d+)\. /.exec(lines[index]);
    const ids = heading && /^(?:arXiv (\S+)|record (\S+))(?: · DOI (\S+))? · (\S+)$/.exec(lines[index + 1]);
    if (!heading || !ids) continue;
    let abstract = false;
    for (let next = index + 2; next < lines.length && !/^## \d+\. /.test(lines[next]); next++)
      if (lines[next].startsWith("Abstract: ")) { abstract = lines[next] !== "Abstract: (none returned)"; break; }
    records.push({ number: Number(heading[1]), arxiv: ids[1] ?? null, record: ids[2] ?? null, doi: ids[3] ?? null, url: ids[4], abstract });
  }
  return records;
}

// ---------------------------------------------------------------- the records of the task

/**
 * The fields of a reading record this module reads: provenance.ts ReadingRecord, which is not imported here (importRules.test.ts: the
 * provenance module's importers are the service and the tools); referenceMatch.test.ts checks that a ReadingRecord is one.
 */
export interface ReadingLine { schemaVersion?: number; path?: string; sha256?: string; totalLines?: number | null; startLine?: number; endLine?: number; suppliedLines?: number[]; cutLines?: number[];
  representation?: string; requestedBy?: string }

interface SearchHit { path: string; arxiv: ArxivIdentifier | null; doi: string | null; abstract: boolean; reused: boolean; inOrigin: boolean }
/** A text file extracted from an original: its bytes, the original's (the key of what was supplied of it), and the extraction it belongs to. */
interface TextFile { sha256: string; original: string; path: string; main: boolean; extraction: string; partial: boolean }
/**
 * An extraction (the files one operation extracted from one original): how many text files it produced (its fileCount; null when not
 * recorded) and the paths registered for it here, of every representation; inOrigin when all of them are in the inheritance list.
 */
interface Extraction { produced: number | null; registered: Set<string>; inOrigin: boolean }
interface Original { sha256: string; paths: string[]; kinds: Set<string>; versions: Set<string>; unversioned: boolean; inOrigin: boolean; texts: TextFile[]; extractions: Map<string, Extraction> }
interface Attempt { opId: string; outcome: string; inOrigin: boolean }
interface Coverage { total: number | null; lines: Set<number>; whole: boolean; some: boolean; read: boolean; inOrigin: boolean }

const coverageKey = (text: TextFile) => `${text.original}|${text.sha256}`;
const SEARCH_REPRESENTATION = "search results (metadata and abstracts)";
const isSearchListing = (file: RegisteredFile) => file.origin === "retrieved" && (file.retrieval?.representation === SEARCH_REPRESENTATION
  || (file.retrieval?.representation === undefined && /(?:^|\/)sources\/search-[^/]+\/results\.md$/.test(file.path)));
const isMainText = (file: RegisteredFile) => file.extraction?.representation === "pdf_text" || (file.extraction?.representation === "tex_source" && /\.(?:tex|ltx)$/i.test(file.path));

class TaskRecords {
  readonly hitsByArxiv = new Map<string, SearchHit[]>();
  readonly hitsByDoi = new Map<string, SearchHit[]>();
  readonly originalsByArxiv = new Map<string, Original[]>();
  readonly attemptsByArxiv = new Map<string, Attempt[]>();
  /** What was supplied of each text file of an original, keyed by coverageKey (the original's sha256 and the text's). */
  readonly coverage = new Map<string, Coverage>();
  private readonly originals = new Map<string, Original>();
  private readonly shaByPath = new Map<string, string>();
  /** The text files registered at a path (this task's path, and for an inherited one also its path in the task that registered it). */
  private readonly textsAt = new Map<string, TextFile[]>();
  readonly notes: string[] = [];

  constructor(private readonly store: FileRunStore, private readonly unreadable: string[]) {}

  private push<T>(map: Map<string, T[]>, key: string, value: T): void { const list = map.get(key); if (list) list.push(value); else map.set(key, [value]); }

  /** Reads every record; a record that cannot be read is named in unreadable and left out. */
  async read(): Promise<void> {
    const own = await readFileRegistry(this.store).catch(() => { this.unreadable.push("run/files.jsonl"); return [] as RegisteredFile[]; });
    let linked: Awaited<ReturnType<typeof readLinkedRun>> = null;
    try { linked = await readLinkedRun(this.store); } catch { this.unreadable.push(INHERITANCE_RECORD_PATH); }
    const inherited = inheritedRegisteredFilesOf(linked);
    const files = [...inherited.map(file => ({ file, inOrigin: true })), ...own.map(file => ({ file, inOrigin: false }))];
    for (const { file } of files) {
      this.shaByPath.set(file.path, file.sha256);
      const originPath = (file as Partial<{ originPath: string }>).originPath;
      if (typeof originPath === "string" && !this.shaByPath.has(originPath)) this.shaByPath.set(originPath, file.sha256);
    }
    const listings: { file: RegisteredFile; inOrigin: boolean }[] = [];
    for (const item of files) {
      const { file, inOrigin } = item;
      if (isSearchListing(file)) { if (!listings.some(listing => listing.file.path === file.path)) listings.push(item); continue; }
      if (file.origin !== "retrieved" || typeof file.retrieval?.url !== "string") continue;
      const identity = arxivIdentifier(file.retrieval.url);
      if (!identity) continue;
      const original = this.originalOf(file.sha256, inOrigin);
      if (!original.paths.includes(file.path)) original.paths.push(file.path);
      original.kinds.add(file.retrieval.representation === "PDF" ? "PDF" : "TeX source");
      if (identity.version) original.versions.add(identity.version); else original.unversioned = true;
      if (!(this.originalsByArxiv.get(identity.key) ?? []).includes(original)) this.push(this.originalsByArxiv, identity.key, original);
    }
    for (const { file, inOrigin } of files) {
      if (file.origin !== "extracted_from_source" || !file.extraction) continue;
      const original = this.originals.get(file.extraction.fromSha256);
      if (!original) continue;
      const extraction = `${file.extraction.fromSha256}|${file.operation?.opId ?? path.posix.dirname(file.path)}`;
      // Counted as tools/sources.ts earlierExtraction counts them: a stop or a failed write between two files of an extraction leaves
      // fewer registered than it produced (fileCount), and so does a linked run's inheritance list (only the origin's files in use and
      // exported); such an extraction is never taken for whole (originalLevel).
      let group = original.extractions.get(extraction);
      if (!group) {
        const recorded = file.extraction.fileCount;
        group = { produced: Number.isSafeInteger(recorded) && recorded > 0 ? recorded : null, registered: new Set(), inOrigin: true };
        original.extractions.set(extraction, group);
      }
      group.registered.add(file.path);
      group.inOrigin &&= inOrigin;
      const text: TextFile = { sha256: file.sha256, original: original.sha256, path: file.path, main: isMainText(file), extraction, partial: file.extraction.status !== "complete" };
      if (!original.texts.some(item => item.extraction === extraction && item.sha256 === file.sha256)) original.texts.push(text);
      const originPath = (file as Partial<{ originPath: string }>).originPath;
      for (const at of new Set([file.path, ...(typeof originPath === "string" ? [originPath] : [])])) this.push(this.textsAt, at, text);
      if (text.main && !this.coverage.has(coverageKey(text))) this.coverage.set(coverageKey(text), { total: null, lines: new Set(), whole: false, some: false, read: false, inOrigin: false });
    }
    for (const { file, inOrigin } of listings) await this.readListing(file, inOrigin);
    await this.readCalls(this.store, false);
    if (linked) await this.readCalls(new FileRunStore(path.join(this.store.root, INHERITED_DIRECTORY)), true);
    await this.readUserTools();
    for (const relative of ["run/reading.jsonl", ...await this.earlierRecords("reading.jsonl", linked !== null)]) await this.readReadings(relative, relative !== "run/reading.jsonl");
  }

  /**
   * What was supplied of the main text file registered at a path with these bytes (one entry per original it belongs to). A reading or a
   * request material is tied to a registered text file by its path and its bytes, so the same bytes of another paper (a shared macro
   * file, say) never count for this one, and lines of earlier bytes never count for the file's current ones.
   */
  coverageOf(relative: unknown, digest: unknown): Coverage[] {
    if (typeof relative !== "string" || typeof digest !== "string") return [];
    return (this.textsAt.get(relative) ?? []).filter(text => text.main && text.sha256 === digest).map(text => this.coverage.get(coverageKey(text))!).filter(Boolean);
  }

  private originalOf(sha256: string, inOrigin: boolean): Original {
    let original = this.originals.get(sha256);
    if (!original) { original = { sha256, paths: [], kinds: new Set(), versions: new Set(), unversioned: false, inOrigin, texts: [], extractions: new Map() }; this.originals.set(sha256, original); }
    else if (!inOrigin) original.inOrigin = false;
    return original;
  }

  /** A saved search result, as long as its bytes are the ones registered. */
  private async readListing(file: RegisteredFile, inOrigin: boolean): Promise<void> {
    let bytes: Buffer;
    try { bytes = await this.store.readBytes(file.path); } catch { this.unreadable.push(file.path); return; }
    if (sha256(bytes) !== file.sha256) { this.notes.push(`${file.path} is not the bytes its registration names (changed since), so its records are not used.`); return; }
    for (const record of parseSearchListing(bytes.toString("utf8"))) {
      const hit: SearchHit = { path: file.path, arxiv: record.arxiv ? arxivIdentifier(record.arxiv) : null, doi: record.doi ? doiIdentifier(record.doi)?.key ?? null : null,
        abstract: record.abstract, reused: file.retrieval?.mode === "reused", inOrigin };
      if (hit.arxiv) this.push(this.hitsByArxiv, hit.arxiv.key, hit);
      if (hit.doi) this.push(this.hitsByDoi, hit.doi, hit);
    }
  }

  /** The records of reading.jsonl kept for what a linked run inherited from earlier tasks (inherited/earlier/<task>/run/, at any depth). */
  private async earlierRecords(name: string, linked: boolean): Promise<string[]> {
    if (!linked) return [];
    const found = [`${INHERITED_DIRECTORY}/run/${name}`];
    const walk = async (directory: string, depth: number): Promise<void> => {
      if (depth > 8) return;
      for (const task of await this.store.list(directory).catch(() => { this.unreadable.push(`${directory}/`); return [] as string[]; })) {
        found.push(`${directory}/${task}/run/${name}`);
        await walk(`${directory}/${task}/earlier`, depth + 1);
      }
    };
    await walk(EARLIER_DIRECTORY, 0);
    return found;
  }

  /** The calls of a store: the materials of each sent request, and its acquire operations. */
  private async readCalls(store: FileRunStore, inOrigin: boolean): Promise<void> {
    const prefix = inOrigin ? `${INHERITED_DIRECTORY}/` : "";
    const names = await store.list("calls").catch(() => { this.unreadable.push(`${prefix}calls/`); return [] as string[]; });
    for (const callId of names.filter(name => CALL_ID_PATTERN.test(name))) {
      const meta = await store.readOptionalJson<CallMeta>(callPaths(callId).meta).catch(() => { this.unreadable.push(`${prefix}${callPaths(callId).meta}`); return null; });
      // Only a request that left the engine supplied anything (a call marked sent and then withheld, notSent, did not).
      if (meta && callCountsAsSent(meta) && meta.notSent !== true) {
        const inventory = await store.readOptionalJson<InputInventory>(callPaths(callId).inputs).catch(() => { this.unreadable.push(`${prefix}${callPaths(callId).inputs}`); return null; });
        for (const entry of inventory && Array.isArray(inventory.entries) ? inventory.entries : []) {
          for (const coverage of this.coverageOf(entry?.path, entry?.sha256)) {
            if (entry.delivery === "provided" && !entry.range) { coverage.whole = true; coverage.inOrigin ||= inOrigin; }
            else if (entry.delivery === "partial" && entry.fileType !== "binary") { coverage.some = true; coverage.inOrigin ||= inOrigin; }
          }
        }
      }
      const round = await readToolRound(store, callId).catch(() => { this.unreadable.push(`${prefix}calls/${callId}/tool-round.json`); return null; });
      for (const entry of round?.entries ?? []) {
        if (!entry.executable || entry.tool !== "acquire") continue;
        const op = await readToolOp(store, callId, entry.position).catch(() => { this.unreadable.push(`${prefix}calls/${callId}/ops/${String(entry.position).padStart(2, "0")}.json`); return null; });
        if (op?.result) this.acquisition(String(op.params?.url ?? ""), op.result.outcome, op.result.files?.[0], op.opId, inOrigin);
      }
    }
  }

  /** The acquisitions the user requested by hand (service/user-tools.jsonl). */
  private async readUserTools(): Promise<void> {
    const records = (await readRunRecords<{ operationId?: string; tool?: string; status?: string; params?: Record<string, unknown>; executed?: Record<string, unknown>; files?: string[] }>(this.store, "service/user-tools.jsonl")
      .catch(() => { this.unreadable.push("service/user-tools.jsonl"); return { records: [] }; })).records;
    for (const record of records) {
      if (record?.tool !== "acquire" || typeof record.status !== "string" || record.status === "not_executed") continue;
      this.acquisition(String(record.executed?.url ?? record.params?.url ?? ""), record.status, record.files?.[0], `${record.operationId ?? "(no id)"} (user request)`, false);
    }
  }

  /** An acquisition: a completed one adds the version its request named to the original it kept; one that obtained nothing is an attempt. */
  private acquisition(url: string, outcome: string, kept: string | undefined, opId: string, inOrigin: boolean): void {
    const identity = arxivIdentifier(url);
    if (!identity) return;
    if (outcome === "completed") {
      const sha = kept ? this.shaByPath.get(kept) : undefined;
      const original = sha ? this.originals.get(sha) : undefined;
      if (original && identity.version) original.versions.add(identity.version);
      return;
    }
    this.push(this.attemptsByArxiv, identity.key, { opId, outcome, inOrigin });
  }

  /** The lines read_file and the previews of acquire and extract_source returned to the model, for the registered text file read (coverageOf). */
  private async readReadings(relative: string, inOrigin: boolean): Promise<void> {
    const records = (await readRunRecords<ReadingLine>(this.store, relative).catch(() => { this.unreadable.push(relative); return { records: [] as ReadingLine[] }; })).records;
    for (const record of records) {
      if (!record || record.schemaVersion !== 1 || record.representation !== "text" || record.requestedBy !== "model") continue;
      const cut = new Set(Array.isArray(record.cutLines) ? record.cutLines : []);
      const lines = Array.isArray(record.suppliedLines) ? record.suppliedLines
        : typeof record.startLine === "number" && typeof record.endLine === "number" ? Array.from({ length: Math.max(0, record.endLine - record.startLine + 1) }, (_, offset) => record.startLine! + offset) : [];
      for (const coverage of this.coverageOf(record.path, record.sha256)) {
        if (typeof record.totalLines === "number") coverage.total = record.totalLines;
        coverage.read = true;
        coverage.inOrigin ||= inOrigin && lines.length > 0;
        for (const line of lines) { if (cut.has(line)) coverage.some = true; else coverage.lines.add(line); }
      }
    }
  }
}

const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

/** Whether a text file was supplied whole, in part, or not at all. */
function supplied(coverage: Coverage | undefined): "whole" | "part" | "none" {
  if (!coverage) return "none";
  if (coverage.whole) return "whole";
  if (coverage.total === 0 && coverage.read) return "whole";
  if (coverage.total !== null && coverage.total > 0) {
    let count = 0;
    for (const line of coverage.lines) if (line >= 1 && line <= coverage.total) count++;
    if (count === coverage.total) return "whole";
  }
  return coverage.lines.size || coverage.some ? "part" : "none";
}

/**
 * Why an extraction is not known to be whole (as tools/sources.ts earlierExtraction decides it): fewer or more files registered for it
 * here than it produced, or no count recorded; null when as many are registered as it produced.
 */
function notWhole(extraction: Extraction | undefined): string | null {
  if (!extraction) return "its extraction is not recorded";
  const registered = extraction.registered.size, produced = extraction.produced;
  if (produced === null) return `its extraction records no file count; ${plural(registered, "file")} registered`;
  if (registered === produced) return null;
  if (registered > produced) return `${registered} files registered for an extraction that produced ${produced}`;
  return extraction.inOrigin ? `${registered} of the ${produced} files its extraction produced are in the inheritance list`
    : `its extraction was cut short: ${registered} of ${produced} files registered`;
}

/** The level of an original and what its text supplied comes to (decision D20 b). */
function originalLevel(original: Original, records: TaskRecords): { level: AccessLevel; text: string; fromOrigin: boolean } {
  const extractions = new Map<string, TextFile[]>();
  for (const text of original.texts.filter(item => item.main)) { const list = extractions.get(text.extraction); if (list) list.push(text); else extractions.set(text.extraction, [text]); }
  const unit = original.kinds.has("PDF") && !original.kinds.has("TeX source") ? "PDF text files" : "TeX files";
  let best: { all: boolean; complete: number; part: number; files: number; partial: boolean; short: string | null } | null = null;
  let anySupplied = false, fromOrigin = false;
  for (const [key, texts] of extractions) {
    const unique = [...new Map(texts.map(text => [text.sha256, text])).values()];
    const states = unique.map(text => supplied(records.coverage.get(coverageKey(text))));
    const complete = states.filter(state => state === "whole").length, part = states.filter(state => state === "part").length;
    const partial = texts.some(text => text.partial);
    // All only from an extraction known to be whole: a TeX file that was never registered (cut short, or left out of a linked run's
    // inheritance list) could be one its other files read by \input.
    const short = notWhole(original.extractions.get(key));
    const candidate = { all: !partial && short === null && unique.length > 0 && complete === unique.length, complete, part, files: unique.length, partial, short };
    anySupplied ||= complete + part > 0;
    fromOrigin ||= unique.some(text => records.coverage.get(coverageKey(text))?.inOrigin);
    // The extraction that comes furthest: all supplied first, then the most files complete, then the most in part.
    if (!best || (candidate.all && !best.all) || (candidate.all === best.all && (candidate.complete > best.complete || (candidate.complete === best.complete && candidate.part > best.part))))
      best = candidate;
  }
  if (!best) {
    const short = [...original.extractions.values()].map(notWhole).find(Boolean);
    return { level: IN_HAND, text: original.texts.length ? `no ${unit} among the files extracted from it${short ? ` (${short})` : ""}` : "no text extracted from it", fromOrigin };
  }
  const text = `${best.complete} of ${best.files} ${unit} complete, ${best.part} in part${best.partial ? " (its extraction is partial)" : ""}${best.short ? ` (${best.short})` : ""}`;
  return { level: best.all ? ALL_SUPPLIED : anySupplied ? PART_SUPPLIED : IN_HAND, text, fromOrigin };
}

const rank = (level: AccessLevel) => ACCESS_LEVELS.indexOf(level);
const plural = (count: number, word: string) => `${count} ${count === 1 ? word : word.endsWith("y") ? `${word.slice(0, -1)}ies` : `${word}s`}`;
const andMore = (items: readonly string[], shown = 1) => `${items.slice(0, shown).join(", ")}${items.length > shown ? ` +${items.length - shown} more` : ""}`;

/** The row of a reference (one paper): its level and the facts behind it. */
function rowOf(reference: ManuscriptReference, identifiers: ReferenceIdentifiers, records: TaskRecords): ReferenceRow {
  const written = [...identifiers.arxiv.map(item => (/^arxiv/i.test(item.written) || /arxiv\.org/i.test(item.written) ? item.written : `arXiv ${item.written}`)), ...identifiers.dois.map(item => `DOI ${item.written}`)];
  const base = { label: reference.label, file: reference.file, text: reference.text, identifiers: written };
  if (!written.length) return { ...base, level: NOT_MATCHED, facts: ["the entry writes no arXiv identifier or DOI"] };
  const facts: string[] = [];
  const own = identifiers.arxiv.map(item => item.key);
  const doiHits = identifiers.dois.flatMap(doi => records.hitsByDoi.get(doi.key) ?? []);
  const linked = own.length ? [] : [...new Map(doiHits.filter(hit => hit.arxiv).map(hit => [hit.arxiv!.key, hit])).values()];
  for (const hit of linked) facts.push(`DOI linked to arXiv ${hit.arxiv!.written} via ${hit.path}`);
  for (const hit of doiHits.filter(item => item.arxiv && own.length && !own.includes(item.arxiv.key)))
    facts.push(`${hit.path} lists this DOI with arXiv ${hit.arxiv!.written}, not the entry's (not used for the level)`);
  const keys = [...new Set([...own, ...linked.map(hit => hit.arxiv!.key)])];
  const originals = [...new Set(keys.flatMap(key => records.originalsByArxiv.get(key) ?? []))].sort((a, b) => a.paths[0].localeCompare(b.paths[0]));
  let level: AccessLevel = NOT_MATCHED;
  const levels = originals.map(original => ({ original, ...originalLevel(original, records) }));
  for (const item of levels.sort((a, b) => rank(b.level) - rank(a.level)).slice(0, 2))
    facts.push(`${[...item.original.kinds].sort().join(" and ")} ${andMore(item.original.paths)}${item.original.inOrigin ? " (in the origin task)" : ""}: ${item.text}${item.fromOrigin ? ", counting text supplied in the origin task" : ""}`);
  if (levels.length > 2) facts.push(`${levels.length - 2} more originals`);
  if (levels.length) {
    level = levels[0].level;
    const cited = [...new Set(identifiers.arxiv.flatMap(item => [item.version, ...item.otherVersions ?? []]).filter((version): version is string => version !== null))];
    const obtained = [...new Set(originals.flatMap(original => [...original.versions]))].sort();
    const unrecorded = originals.some(original => original.unversioned && !original.versions.size);
    facts.push([...(cited.length ? [`cited ${cited.join(", ")}`] : []), ...(obtained.length ? [`obtained ${obtained.join(", ")}`] : []),
      ...(unrecorded ? [obtained.length ? "the version of another original not recorded" : "version obtained not recorded"] : [])].join("; "));
  }
  const attempts = keys.flatMap(key => records.attemptsByArxiv.get(key) ?? []).sort((a, b) => a.opId.localeCompare(b.opId));
  if (attempts.length) {
    if (rank(level) < rank(NOT_OBTAINED)) level = NOT_OBTAINED;
    facts.push(`acquisition attempted without result: ${andMore(attempts.map(attempt => `${attempt.opId} ${attempt.outcome}${attempt.inOrigin ? " in the origin task" : ""}`), 2)}`);
  }
  const hits = [...new Map([...keys.flatMap(key => records.hitsByArxiv.get(key) ?? []), ...doiHits].map(hit => [`${hit.path}|${hit.arxiv?.key}|${hit.doi}`, hit])).values()]
    .sort((a, b) => a.path.localeCompare(b.path));
  if (hits.length) {
    const withAbstract = hits.filter(hit => hit.abstract).length;
    if (rank(level) < rank(METADATA_ONLY)) level = withAbstract ? WITH_ABSTRACT : METADATA_ONLY;
    const paths = [...new Set(hits.map(hit => hit.path))];
    const reused = hits.filter(hit => hit.reused).length, origin = hits.filter(hit => hit.inOrigin).length;
    facts.push(`${plural(hits.length, "search record")} (${withAbstract} with abstract${reused ? `, ${reused} a saved result reused` : ""}${origin ? `, ${origin} in the origin task` : ""}): ${andMore(paths)}`);
  }
  if (!facts.filter(Boolean).length) facts.push("no record of this task names it");
  return { ...base, level, facts: facts.filter(Boolean) };
}

/**
 * Matches the references of the current manuscript (its files as the current-manuscript rule names them, researchRecords.ts
 * currentManuscriptOf; read at their paths, so a user's edit counts) with this task's records. Reads only; a record that cannot be
 * read is named in the report, never thrown; a failure of anything else is thrown to the caller, which reports it.
 */
export async function matchManuscriptReferences(input: { root: string; manuscriptFiles: readonly string[]; now: string }): Promise<ReferenceAccessReport> {
  const store = new FileRunStore(input.root);
  const unreadable: string[] = [];
  const notes: string[] = [];
  const references: ManuscriptReference[] = [];
  const sources: ReferenceAccessReport["sources"] = [];
  const notLooked: string[] = [];
  const seen = new Map<string, string>();
  let repeated = 0;
  // Keys a file repeats of its own earlier entries (two keys that differ only in case are one key), by file: the labels left out.
  const repeatedInFile = new Map<string, { kind: SourceKind; labels: string[] }>();
  for (const file of input.manuscriptFiles) {
    const kind = kindOf(file);
    if (!kind) { notLooked.push(file); continue; }
    let text: string;
    try { text = (await store.readBytes(file)).toString("utf8"); }
    catch (error) { if (!(error instanceof StorageIoError)) throw error; unreadable.push(`${file} (${readFailureText(error, input.root)})`); continue; }
    const listed = referencesOf(file, text);
    let kept = 0;
    for (const reference of listed) {
      // BibTeX keys are compared without regard to case; an entry an earlier file listed (for example a .bbl made from the .bib), or an
      // earlier entry of the same file, is listed once.
      const key = kind === "References section" ? `${file}|${reference.label}` : reference.label.toLowerCase();
      const first = seen.get(key);
      if (first === file) {
        const same = repeatedInFile.get(file) ?? { kind, labels: [] };
        same.labels.push(reference.label);
        repeatedInFile.set(file, same);
        continue;
      }
      if (first !== undefined) { repeated++; continue; }
      seen.set(key, file);
      references.push(reference);
      kept++;
    }
    if (listed.length) sources.push({ file, kind, entries: kept });
  }
  if (repeated) notes.push(`${plural(repeated, "entry")} whose key an earlier file of the manuscript lists already ${repeated === 1 ? "is" : "are"} listed once, from that file.`);
  // An entry whose key its own file listed before: BibTeX uses the first entry of a key (keys compared without regard to case) and skips
  // the repeat; a \bibitem list is listed from its first item of the key.
  for (const [file, { kind, labels }] of repeatedInFile)
    notes.push(`${plural(labels.length, "entry")} ${labels.length === 1 ? "repeats a key" : "repeat keys"} listed earlier in the same file (${file}) and ${labels.length === 1 ? "is" : "are"} `
      + `listed once, ${kind === "BibTeX" ? "as BibTeX uses the first" : "from the first entry"}; left out: ${andMore(labels, 5)}.`);
  if (notLooked.length) notes.push(`Files of the manuscript not read for references (not a .bib, .tex, .ltx, .bbl or Markdown file): ${notLooked.join(", ")}.`);
  const rows: ReferenceRow[] = [];
  if (references.length) {
    const records = new TaskRecords(store, unreadable);
    await records.read();
    notes.push(...records.notes);
    for (const reference of references) {
      const { arxiv, dois } = reference.identifiers;
      if (arxiv.length <= 1 && dois.length <= 1) { rows.push(rowOf(reference, reference.identifiers, records)); continue; }
      // An entry that names several papers (more than one arXiv identifier or DOI): each identifier is a row of its own.
      const each = [...arxiv.map(item => ({ arxiv: [item], dois: [] })), ...dois.map(item => ({ arxiv: [], dois: [item] }))];
      each.forEach((identifiers, index) => rows.push(rowOf({ ...reference, label: `${reference.label} (identifier ${index + 1} of ${each.length})` }, identifiers, records)));
    }
  }
  const counts = Object.fromEntries(ACCESS_LEVELS.map(level => [level, rows.filter(row => row.level === level).length])) as Record<AccessLevel, number>;
  return { asOf: input.now, manuscriptFiles: [...input.manuscriptFiles], sources, entries: references.length, rows, counts,
    withoutIdentifier: rows.filter(row => !row.identifiers.length).length, notes, unreadable: [...new Set(unreadable)] };
}

/** A table cell: one line, pipes escaped; longer text is cut with a mark that names the records. */
function cell(text: string, cutPointer: string | null): string {
  const flat = text.replace(/\s+/g, " ").replaceAll("|", "\\|").trim();
  if (flat.length <= CELL) return flat;
  return `${flat.slice(0, CELL - 1)}…${cutPointer ? ` [cut here; ${cutPointer}]` : ""}`;
}

/**
 * The report as Markdown (no heading: the caller gives one): the fixed explanation, the sources and the counts by level, the table
 * (first column "Ref. i" or the entry's key, never "[" first; no <br> in a cell; cells cut by length; details only as counts that
 * point to the records), and what was left out. chinese (decision D22, the local part of the Final Report): "not matched" is written
 * after the plan's Chinese label 未能匹配. The same report gives the same bytes.
 */
export function referenceAccessMarkdown(report: ReferenceAccessReport, options: { chinese?: boolean } = {}): string {
  const label = (level: AccessLevel) => (options.chinese && level === NOT_MATCHED ? `${NOT_MATCHED_CHINESE} (${NOT_MATCHED})` : level);
  const lines = [REFERENCE_ACCESS_EXPLANATION, ""];
  if (!report.rows.length) lines.push(report.sources.length ? "The reference lists of the current manuscript hold no entry." : NO_REFERENCE_LIST, "");
  else {
    const sources = report.sources.map(source => `${source.file} (${source.kind}, ${plural(source.entries, "entry")})`).join(", ");
    const byLevel = ACCESS_LEVELS.filter(level => report.counts[level]).map(level => `${label(level)} ${report.counts[level]}${level === NOT_MATCHED && report.withoutIdentifier ? ` (${report.withoutIdentifier} without an arXiv identifier or DOI)` : ""}`);
    lines.push(`${plural(report.rows.length, "row")} for the ${plural(report.entries, "entry")} of ${sources}; by level: ${byLevel.join("; ")}.`, "");
    const several = new Set(report.rows.map(row => row.file)).size > 1;
    const shown = report.rows.slice(0, REFERENCE_ROWS);
    lines.push("| Reference | Entry | Identifiers | Access in this task's records | Records |", "| --- | --- | --- | --- | --- |",
      ...shown.map(row => `| ${cell(row.label, null)} | ${cell(`${several ? `(${path.posix.basename(row.file)}) ` : ""}${row.text || "(no title)"}`, null)} | ${cell(row.identifiers.join("; ") || "—", null)} | ${label(row.level)} | ${cell(row.facts.join("; "), `the records are in ${RECORDS_NAMED}`)} |`), "");
    if (report.rows.length > shown.length) lines.push(`The other ${plural(report.rows.length - shown.length, "row")} are not listed here; the entries are in ${report.sources.map(source => source.file).join(", ")}.`, "");
  }
  for (const note of report.notes) lines.push(note, "");
  if (report.unreadable.length) lines.push(`These records could not be read, so what they hold is missing above: ${report.unreadable.join(", ")}.`, "");
  return `${lines.join("\n").replace(/\n+$/, "")}\n`;
}

