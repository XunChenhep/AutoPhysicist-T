// Lossless, best-effort splitting of a stage answer (charter 4; implementation plan M3 items 1-3).
// The splitter never rejects an answer and never asks again for a missing part: every character of
// the answer belongs to exactly one piece, and the pieces joined in order are the answer itself.
// Separator lines are recognized only on their own line and outside code fences; case and spacing
// inside a separator do not matter. Nothing here judges scientific content or requires a field.
import { parseToolBlock, type ToolBlockParse } from "./toolRequests.js";

export type MarkerKind = "research_note" | "issues" | "tool_requests" | "file" | "manuscript_file" | "end_file";
export type PieceKind = "body" | "marker" | "research_note" | "issues" | "tool_block" | "file" | "manuscript_file";

/** A contiguous range [start, end) of the answer (UTF-16 offsets). */
export interface Piece {
  kind: PieceKind;
  start: number;
  end: number;
  /** For a marker piece: which separator it is. */
  marker?: MarkerKind;
  /** For a marker that closes nothing (an END-FILE outside a file block). */
  stray?: boolean;
  /** Index among the sections of the same kind (research notes, issues, tool blocks, files), from 0. */
  section?: number;
  /** For file and manuscript-file markers and contents: the name exactly as written. */
  name?: string;
}

export interface SplitAnswer {
  text: string;
  pieces: Piece[];
  /** A code fence opened inside a file block and left it without END-FILE, so fences were ignored inside file blocks (splitAnswer). */
  fencesIgnoredInFiles?: boolean;
}

const isBlank = (char: string | undefined) => char === " " || char === "\t";

/**
 * The text between "=== AP:" and the closing "===" of a separator line, or null. Scanned by hand in
 * one pass, so an arbitrarily long line costs linear time (the backtracking regular expression used
 * before was quadratic in runs of "=" and cubic in runs of spaces).
 */
function markerInner(line: string): string | null {
  let start = 0, end = line.length;
  while (start < end && isBlank(line[start])) start++;
  while (end > start && isBlank(line[end - 1])) end--;
  let open = start;
  while (open < end && line[open] === "=") open++;
  if (open - start < 3) return null;
  let close = end;
  while (close > open && line[close - 1] === "=") close--;
  if (end - close < 3) return null;
  let at = open;
  while (at < close && isBlank(line[at])) at++;
  if (line.slice(at, at + 2).toLowerCase() !== "ap") return null;
  at += 2;
  while (at < close && isBlank(line[at])) at++;
  if (at >= close || line[at] !== ":") return null;
  at++;
  let last = close;
  while (last > at && isBlank(line[last - 1])) last--;
  while (at < last && isBlank(line[at])) at++;
  return line.slice(at, last);
}

/** Classifies the text between "=== AP:" and "===" (case, spaces, hyphens and underscores are tolerated). */
export function markerOf(line: string): { kind: MarkerKind; name?: string } | null {
  const inner = markerInner(line);
  if (inner === null) return null;
  if (/^research[\s_-]*notes?$/i.test(inner)) return { kind: "research_note" };
  if (/^issues?[\s_-]*(?:and|&)[\s_-]*revisions?$/i.test(inner)) return { kind: "issues" };
  if (/^tool[\s_-]*requests?$/i.test(inner)) return { kind: "tool_requests" };
  if (/^end[\s_-]*(?:of[\s_-]*)?file$/i.test(inner)) return { kind: "end_file" };
  const manuscript = /^manuscript[\s_-]*file(?:[\s:]+([\s\S]*))?$/i.exec(inner);
  if (manuscript) return { kind: "manuscript_file", name: (manuscript[1] ?? "").trim() };
  const file = /^file(?:[\s:]+([\s\S]*))?$/i.exec(inner);
  if (file) return { kind: "file", name: (file[1] ?? "").trim() };
  return null;
}

interface Line { start: number; contentEnd: number; end: number }

/** Lines with their terminators (LF, CRLF or a lone CR); the last line may have none. */
function linesOf(text: string): Line[] {
  const lines: Line[] = [];
  let start = 0;
  while (start < text.length) {
    let index = start;
    while (index < text.length && text[index] !== "\n" && text[index] !== "\r") index++;
    const contentEnd = index;
    if (index < text.length) index += text[index] === "\r" && text[index + 1] === "\n" ? 2 : 1;
    lines.push({ start, contentEnd, end: index });
    start = index;
  }
  return lines;
}

interface Fence { character: string; length: number }
const FENCE_LINE = /^ {0,3}(`{3,}|~{3,})(.*)$/;

/** Opens or closes a code fence (CommonMark rules, simplified); returns the fence state after the line. */
function fenceAfter(line: string, open: Fence | null): Fence | null {
  const match = FENCE_LINE.exec(line);
  if (!match) return open;
  const run = match[1];
  if (!open) return run[0] === "`" && match[2].includes("`") ? null : { character: run[0], length: run.length };
  return run[0] === open.character && run.length >= open.length && match[2].trim() === "" ? null : open;
}

type Section = { kind: "body" } | { kind: "research_note" | "issues" | "tool_block"; section: number } | { kind: "file" | "manuscript_file"; section: number; name: string };

/**
 * Splits an answer into pieces. Total, never throws for any string. Code fences are followed
 * everywhere, also inside file blocks, so a Markdown file can quote a separator line in a closed
 * fence. A file block is not necessarily Markdown, though (a LaTeX line may start with ~~~): when a
 * fence opened inside a file block leaves that block without its END-FILE line, the answer is split
 * again with fences ignored inside file blocks, and the result says so (fencesIgnoredInFiles).
 */
export function splitAnswer(text: string): SplitAnswer {
  const first = splitWith(text, true);
  if (!first.unclosedFenceInFile) return { text, pieces: first.pieces };
  return { text, pieces: splitWith(text, false).pieces, fencesIgnoredInFiles: true };
}

function splitWith(text: string, fencesInFiles: boolean): { pieces: Piece[]; unclosedFenceInFile: boolean } {
  const pieces: Piece[] = [];
  const counters = { research_note: 0, issues: 0, tool_block: 0, file: 0 };
  let current: Section = { kind: "body" };
  let fence: Fence | null = null;
  const fenceOpenedInFile = new Set<number>();
  const closedFiles = new Set<number>();
  const push = (piece: Piece) => {
    const last = pieces.at(-1);
    if (last && piece.kind !== "marker" && last.kind === piece.kind && last.section === piece.section && last.end === piece.start) last.end = piece.end;
    else pieces.push(piece);
  };
  const content = (start: number, end: number) => {
    if (end <= start) return;
    if (current.kind === "body") push({ kind: "body", start, end });
    else if (current.kind === "file" || current.kind === "manuscript_file") push({ kind: current.kind, start, end, section: current.section, name: current.name });
    else push({ kind: current.kind, start, end, section: current.section });
  };
  for (const line of linesOf(text)) {
    const lineText = text.slice(line.start, line.contentEnd);
    const inFile = current.kind === "file" || current.kind === "manuscript_file";
    const marker = fence ? null : markerOf(lineText);
    if (!marker) {
      content(line.start, line.end);
      if (inFile && !fencesInFiles) continue;
      const before = fence;
      fence = fenceAfter(lineText, fence);
      if (!before && fence && inFile) fenceOpenedInFile.add((current as { section: number }).section);
      continue;
    }
    const piece: Piece = { kind: "marker", start: line.start, end: line.end, marker: marker.kind };
    switch (marker.kind) {
      case "end_file":
        if (inFile) { piece.section = (current as { section: number }).section; closedFiles.add(piece.section); current = { kind: "body" }; }
        else piece.stray = true;
        break;
      case "research_note":
      case "issues":
      case "tool_requests": {
        const kind = marker.kind === "tool_requests" ? "tool_block" : marker.kind;
        piece.section = counters[kind]++;
        current = { kind, section: piece.section };
        break;
      }
      case "file":
      case "manuscript_file":
        piece.section = counters.file++;
        piece.name = marker.name ?? "";
        current = { kind: marker.kind, section: piece.section, name: piece.name };
        break;
    }
    pieces.push(piece);
  }
  return { pieces, unclosedFenceInFile: [...fenceOpenedInFile].some(section => !closedFiles.has(section)) };
}

/** The pieces joined in order; equals the answer for every split (tested by the fuzz test). */
export function reassemble(split: SplitAnswer): string { return split.pieces.map(piece => split.text.slice(piece.start, piece.end)).join(""); }

export interface SplitNote { kind: string; text: string }

export interface FileBlock {
  /** The name as written after the separator (may be empty or unsafe; see fileBlocks.ts). */
  givenName: string;
  content: string;
  /** A manuscript file in a manuscript stage; outside those stages it is an ordinary file (noted). */
  manuscript: boolean;
  /** False when the block ended at the next separator or at the end of the answer without END-FILE. */
  terminated: boolean;
}

export interface AnswerOptions {
  /** Tools were offered in the request this answer replies to. */
  toolsOffered: boolean;
  /** The request was a wrap-up request: its answer never becomes a tool round. */
  wrapUp: boolean;
  /** The stage is one of the three manuscript stages. */
  manuscriptStage: boolean;
  /** The answer is registered as delivered whatever it contains (incomplete delivery). */
  forceDelivery?: boolean;
}

interface Common { split: SplitAnswer; notes: SplitNote[] }

export interface ToolRoundAnswer extends Common {
  kind: "tool_round";
  /** Every entry of every tool block, in order (valid or not). */
  entries: unknown[];
  /** The tool request sections exactly as written (without their separator lines). */
  blocks: string[];
  /** Everything outside the tool request blocks and their separator lines, exactly as written. */
  outsideText: string;
  blockParses: ToolBlockParse[];
}

export interface DeliveryAnswer extends Common {
  kind: "delivery";
  body: string;
  /** Text of the last non-empty research note section, or null when none was given. */
  researchNote: string | null;
  issues: string[];
  files: FileBlock[];
  /** Separators were found (false: the whole answer is the body). */
  structured: boolean;
}

export type InterpretedAnswer = ToolRoundAnswer | DeliveryAnswer;

const slice = (split: SplitAnswer, piece: Piece) => split.text.slice(piece.start, piece.end);

/**
 * The fallback of charter 4 without any splitting: the whole answer is the stage body, the research
 * note is carried forward and issues and revisions are not given separately. Used when the user
 * continues with a limitation after a local exception, so that no local step between the saved
 * answer and its delivery (splitting, tool blocks, file names) can hold the stage again.
 */
export function wholeAnswerDelivery(text: string, why: string): DeliveryAnswer {
  return {
    kind: "delivery", split: { text, pieces: text ? [{ kind: "body", start: 0, end: text.length }] : [] }, body: text, researchNote: null, issues: [], files: [], structured: false,
    notes: [{ kind: "delivered_without_splitting", text: `${why}: the whole answer was delivered as the stage body without splitting (separator lines, tool request blocks and file blocks stay in the body as written); the research note is carried forward, issues and revisions were not given separately (未单独给出), and every character stays in the raw answer.` }],
  };
}

/**
 * Decides between a tool round and a delivery. A tool round needs tools offered, a request that is
 * not a wrap-up, a tool request separator outside code fences and at least one entry (valid or not).
 * Everything else is a delivery; missing parts are recorded in notes, never asked for again.
 */
export function interpretAnswer(text: string, options: AnswerOptions): InterpretedAnswer {
  const split = splitAnswer(text);
  const notes: SplitNote[] = [];
  // One pass over the pieces: the text of every section by kind and number, and the closed file
  // sections, so the whole interpretation is linear in the number of pieces.
  const sections = new Map<string, string[]>();
  const closedFiles = new Set<number>();
  for (const piece of split.pieces) {
    if (piece.kind === "marker") { if (piece.marker === "end_file" && piece.section !== undefined) closedFiles.add(piece.section); continue; }
    if (piece.section === undefined) continue;
    const key = `${piece.kind}:${piece.section}`;
    const parts = sections.get(key);
    if (parts) parts.push(slice(split, piece)); else sections.set(key, [slice(split, piece)]);
  }
  const sectionText = (kind: PieceKind, section: number) => sections.get(`${kind}:${section}`)?.join("") ?? "";
  const markers = split.pieces.filter(piece => piece.kind === "marker");
  if (split.fencesIgnoredInFiles) notes.push({ kind: "file_block_fence_ignored", text: "A code fence line inside a file block (for example a LaTeX line starting with ~~~ or an unclosed ```) was never closed before the end of its file; separator lines inside file blocks were therefore read without code fences, so END-FILE and the later separators count." });
  const toolMarkers = markers.filter(piece => piece.marker === "tool_requests");
  const blocks = toolMarkers.map(marker => sectionText("tool_block", marker.section!));
  const blockParses = blocks.map(parseToolBlock);
  const entries = blockParses.flatMap(parse => parse.entries);

  if (toolMarkers.length > 0 && entries.length > 0 && options.toolsOffered && !options.wrapUp && !options.forceDelivery) {
    if (blocks.length > 1) notes.push({ kind: "tool_blocks_merged", text: `The answer has ${blocks.length} tool request blocks; their entries were taken together in order.` });
    const outsideText = split.pieces.filter(piece => piece.kind !== "tool_block" && piece.marker !== "tool_requests").map(piece => slice(split, piece)).join("");
    return { kind: "tool_round", split, notes, entries, blocks, outsideText, blockParses };
  }

  // A tool request block that is not executed stays in the body exactly as written.
  if (toolMarkers.length > 0) {
    const reason = options.forceDelivery ? "the answer was registered as delivered"
      : options.wrapUp ? "this was a wrap-up request, which offers no tools"
        : !options.toolsOffered ? "no tools were offered in this request"
          : "the block has no entry (empty, an empty array, none, or text only)";
    notes.push({ kind: "tool_block_not_executed", text: `A tool request block was not executed because ${reason}; it is kept in the stage body as written.` });
  }
  const bodyPieces = split.pieces.filter(piece => piece.kind === "body" || piece.kind === "tool_block" || piece.marker === "tool_requests");
  let body = bodyPieces.map(piece => slice(split, piece)).join("");
  const structured = markers.some(piece => piece.marker !== "tool_requests");
  if (!structured && toolMarkers.length === 0) {
    notes.push({ kind: "whole_answer_as_body", text: "No separator was found: the whole answer is the stage body. The research note was not given separately and the previous version is carried forward; issues and revisions were not given separately." });
    return { kind: "delivery", split, notes, body: text, researchNote: null, issues: [], files: [], structured: false };
  }
  if (!body.trim()) {
    body = text;
    notes.push({ kind: "whole_answer_as_body", text: "The answer has no text outside its separated sections; the whole answer is kept as the stage body." });
  }

  let researchNote: string | null = null;
  const noteMarkers = markers.filter(piece => piece.marker === "research_note");
  const noteTexts = noteMarkers.map(marker => sectionText("research_note", marker.section!));
  const given = noteTexts.filter(note => note.trim());
  if (given.length) researchNote = given.at(-1)!;
  if (noteMarkers.length === 0) notes.push({ kind: "research_note_not_given", text: "The research note was not given separately; the previous version is carried forward." });
  else if (!given.length) notes.push({ kind: "research_note_not_given", text: "The research note section is empty; the previous version is carried forward." });
  else if (noteTexts.length > 1) notes.push({ kind: "research_note_sections", text: `The answer has ${noteTexts.length} research note sections; the last non-empty one is the new version, and the others remain in the raw answer.` });

  const issueMarkers = markers.filter(piece => piece.marker === "issues");
  const issueTexts = issueMarkers.map(marker => sectionText("issues", marker.section!));
  const issues = issueTexts.filter(section => section.trim());
  if (issueMarkers.length === 0) notes.push({ kind: "issues_not_given", text: "Issues and revisions were not given separately (未单独给出); the revision record registers the path of the raw answer." });
  else if (!issues.length) notes.push({ kind: "issues_not_given", text: "The issues and revisions sections are empty (未单独给出); the revision record registers the path of the raw answer." });

  const files: FileBlock[] = [];
  for (const marker of markers.filter(piece => piece.marker === "file" || piece.marker === "manuscript_file")) {
    const section = marker.section!;
    const terminated = closedFiles.has(section);
    const manuscriptMarker = marker.marker === "manuscript_file";
    const content = sectionText(manuscriptMarker ? "manuscript_file" : "file", section);
    if (!terminated) notes.push({ kind: "file_block_unterminated", text: `The file block "${marker.name}" has no END-FILE line; its content runs to the next separator line or the end of the answer.` });
    if (manuscriptMarker && !options.manuscriptStage) notes.push({ kind: "manuscript_file_outside_manuscript_stage", text: `The manuscript file "${marker.name}" was given outside the manuscript stages and is saved as an ordinary file.` });
    files.push({ givenName: marker.name ?? "", content, manuscript: manuscriptMarker && options.manuscriptStage, terminated });
  }
  const stray = markers.filter(piece => piece.stray).length;
  if (stray) notes.push({ kind: "end_file_without_file", text: `${stray} END-FILE line(s) closed no file block; they remain in the raw answer only.` });
  return { kind: "delivery", split, notes, body, researchNote, issues, files, structured: true };
}
