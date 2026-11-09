import { renderManuscriptProse } from "./manuscriptMathPresentation.js";

/** Presentation syntax in existing author text only; none of these limits is a
 * scientific acceptance requirement. Unsupported blocks retain their full text. */
export const MANUSCRIPT_AUTHOR_TABLE_LIMITS = Object.freeze({
  maxColumns: 6, maxBodyRows: 12, maxCellCharacters: 180,
  maxCaptionCharacters: 300, maxTableCharacters: 4000, maxEstimatedLines: 28,
});
export const MANUSCRIPT_AUTHOR_FORMAT_GUIDANCE = [
  "Optional manuscript presentation syntax uses existing sections[].text only; scientific schemas, required content, and acceptance criteria are unchanged.",
  "For a small table chosen by the author, use a blank-line-separated pipe block: outer pipes on each row, a header, a delimiter row (---, :---, :---:, or ---:), then body rows. Optional 'Table: <caption>' immediately above it supplies the caption; 'Table [<figureTableReferences id>]: <caption>' explicitly binds a unique existing reference to this body. Author all rows, values, columns, units and uncertainty labels; never infer rows from captions or evidence JSON.",
  "Write literal pipes as \\| inside cells, including math bars. Only 2 to 6 columns, at most 12 body rows, 180 characters per cell, 300 per caption, 4000 per block, and an estimated 28 lines fit the optional table renderer. Use short inline math in cells; display or wide math is not supported there. Unsupported blocks remain literal with a delivery advisory; they do not fail scientific acceptance or require content removal.",
  "For an explicit citation, write [@<bibliography id>] with the exact existing bibliography[].id outside a math span. Each unique matching ID receives its existing bibliography entry number. Unknown or duplicate IDs remain literal with an advisory; local formatting never invents, fetches, or chooses a reference. Separate citation tokens are supported; grouped citation syntax is not.",
] as const;
export type ManuscriptTableAlignment = "left" | "center" | "right";
export type ManuscriptAuthorBlock = { kind: "prose" | "literal"; text: string; startOffset: number; startLine: number; reason?: string; referenceId?: string }
  | { kind: "table"; text: string; startOffset: number; startLine: number; caption?: string; referenceId?: string;
    headers: string[]; rows: string[][]; alignments: ManuscriptTableAlignment[] };
export interface ManuscriptCitationOccurrence { path: string; offset: number; id: string; resolved: boolean }
export interface ManuscriptAuthorFormatAnalysis {
  recognizedTableCount: number;
  renderedTableReferenceIds: string[];
  duplicateTableReferenceIds: string[];
  unresolvedTableReferenceIds: string[];
  unsupportedTableBlocks: Array<{ sectionIndex: number; startOffset: number; startLine: number; reason: string }>;
  citationIds: string[];
  unresolvedCitationIds: string[];
  duplicateBibliographyIds: string[];
  citationOccurrences: ManuscriptCitationOccurrence[];
}
function record(value: unknown): value is Record<string, unknown> { return value !== null && typeof value === "object" && !Array.isArray(value); }
function escaped(text: string, at: number): boolean {
  let count = 0; while (at > 0 && text[--at] === "\\") count++;
  return count % 2 === 1;
}
function mathAt(text: string, at: number): { end: number; body: string } | undefined {
  if (escaped(text, at)) return undefined;
  const opening = text.startsWith("\\(", at) ? "\\(" : text.startsWith("\\[", at) ? "\\["
    : text.startsWith("$$", at) ? "$$" : text[at] === "$" ? "$" : undefined;
  if (!opening) return undefined;
  const closing = opening === "\\(" ? "\\)" : opening === "\\[" ? "\\]" : opening;
  let end = text.indexOf(closing, at + opening.length);
  while (end >= 0 && escaped(text, end)) end = text.indexOf(closing, end + closing.length);
  return end < 0 ? undefined : { end: end + closing.length, body: text.slice(at + opening.length, end) };
}

/** A literal pipe in any cell, including a math span, is written \|. Other
 * backslashes are preserved. An even backslash run does not escape a delimiter. */
function pipeCells(line: string): string[] | undefined {
  const value = line.trim();
  if (!value.startsWith("|") || !value.endsWith("|") || escaped(value, value.length - 1)) return undefined;
  const cells: string[] = []; let cell = "";
  for (let at = 1; at < value.length - 1; at++) {
    if (value[at] === "|") {
      if (escaped(value, at)) cell = `${cell.slice(0, -1)}|`;
      else { cells.push(cell.trim()); cell = ""; }
    } else cell += value[at];
  }
  cells.push(cell.trim()); return cells;
}
function tableReason(caption: string | undefined, rows: Array<string[] | undefined>, raw: string): string | undefined {
  const limits = MANUSCRIPT_AUTHOR_TABLE_LIMITS;
  if (rows.length < 3 || rows.some(row => !row)) return "A table needs outer pipes, a header, a delimiter row, and at least one body row.";
  const valid = rows as string[][], columns = valid[0].length;
  if (columns < 2 || columns > limits.maxColumns) return "Only tables with 2 to 6 columns are typeset.";
  if (valid.some(row => row.length !== columns)) return "Table row lengths differ; literal pipes in cells must be escaped as \\|, including inside math.";
  if (valid[1].some(cell => !/^:?-{3,}:?$/.test(cell))) return "The table delimiter row must contain --- with optional alignment colons in every column.";
  if (valid.length - 2 > limits.maxBodyRows) return "The table exceeds the 12 body row presentation limit.";
  if ((caption?.length ?? 0) > limits.maxCaptionCharacters || raw.length > limits.maxTableCharacters
    || valid.some((row, index) => index !== 1 && row.some(cell => cell.length > limits.maxCellCharacters)))
    return "The table exceeds the caption, cell, or total text presentation limit.";
  const content = valid.filter((_, index) => index !== 1);
  const estimatedLines = content.reduce((sum, row) => sum + Math.max(1, ...row.map(cell => Math.ceil(cell.length / Math.floor(90 / columns)))), 0)
    + (caption ? Math.ceil(caption.length / 90) + 2 : 0);
  if (estimatedLines > limits.maxEstimatedLines) return "The table exceeds the estimated height presentation limit.";
  for (const cell of content.flat()) for (let at = 0; at < cell.length; at++) {
    const math = mathAt(cell, at); if (!math) continue;
    // This is a deliberately conservative typography estimate, not algebra.
    const extent = math.body.replace(/\\(?:[A-Za-z]+|[\s\S])/g, "M").replace(/[{}\s_^]/g, "").length;
    if (extent > Math.floor(42 / columns) || cell.startsWith("$$", at) || cell.startsWith("\\[", at))
      return "A table cell contains display math or inline math too wide for the bounded columns.";
    at = math.end - 1;
  }
  return undefined;
}

/** Blank lines delimit table blocks. Optional `Table: caption` must immediately
 * precede the header. Never mine captions, JSON, paths, or topic names for rows. */
export function parseManuscriptAuthorBlocks(text: string): ManuscriptAuthorBlock[] {
  const lines: Array<{ text: string; raw: string; offset: number }> = [];
  const linePattern = /[^\r\n]*(?:\r\n|\r|\n|$)/g;
  for (const match of text.matchAll(linePattern)) if (match[0]) lines.push({ text: match[0].replace(/[\r\n]+$/, ""), raw: match[0], offset: match.index });
  const blocks: ManuscriptAuthorBlock[] = [];
  const append = (kind: "prose" | "literal", start: number, end: number, reason?: string, referenceId?: string) => {
    const raw = lines.slice(start, end).map(line => line.raw).join("");
    if (kind === "prose" && blocks.at(-1)?.kind === "prose") blocks.at(-1)!.text += raw;
    else blocks.push({ kind, text: raw, startOffset: lines[start].offset, startLine: start + 1, ...(reason ? { reason } : {}), ...(referenceId ? { referenceId } : {}) });
  };
  for (let at = 0; at < lines.length;) {
    const fence = /^\s*(`{3,}|~{3,})/.exec(lines[at].text);
    if (fence) {
      let end = at + 1;
      const closing = new RegExp(`^\\s*${fence[1][0]}{${fence[1].length},}\\s*$`);
      while (end < lines.length && !closing.test(lines[end].text)) end++;
      append("literal", at, Math.min(end + 1, lines.length)); at = Math.min(end + 1, lines.length); continue;
    }
    const captionMatch = /^\s*Table(?: \[([^\]\r\n[]+)\])?:\s*(\S.*)\s*$/.exec(lines[at].text);
    const header = captionMatch ? at + 1 : at;
    if (!lines[header]?.text.trim().startsWith("|")) { append("prose", at, at + 1); at++; continue; }
    let end = header + 1; while (end < lines.length && lines[end].text.trim()) end++;
    const raw = lines.slice(at, end).map(line => line.raw).join(""), rows = lines.slice(header, end).map(line => pipeCells(line.text));
    const reason = at > 0 && lines[at - 1].text.trim() ? "A table block must be separated from preceding prose by a blank line."
      : tableReason(captionMatch?.[2].trim(), rows, raw);
    if (reason) append("literal", at, end, reason, captionMatch?.[1]);
    else {
      const valid = rows as string[][];
      blocks.push({ kind: "table", text: raw, startOffset: lines[at].offset, startLine: at + 1,
        ...(captionMatch ? { caption: captionMatch[2].trim() } : {}), ...(captionMatch?.[1] ? { referenceId: captionMatch[1] } : {}), headers: valid[0], rows: valid.slice(2),
        alignments: valid[1].map(cell => cell.startsWith(":") && cell.endsWith(":") ? "center" : cell.endsWith(":") ? "right" : "left") });
    }
    at = end;
  }
  return blocks;
}

export interface ManuscriptBibliographyIndex { labels: ReadonlyMap<string, string>; duplicateIds: string[] }
/** IDs never become TeX names: all bibliography labels are local ordinals. A
 * duplicate ID is ambiguous, so neither entry is chosen as its citation target. */
export function indexManuscriptBibliography(value: unknown): ManuscriptBibliographyIndex {
  const labels = new Map<string, string>(), duplicateIds = new Set<string>();
  if (Array.isArray(value)) value.forEach((entry: unknown, index: number) => {
    if (!record(entry) || typeof entry.id !== "string" || !entry.id) return;
    if (labels.has(entry.id) || duplicateIds.has(entry.id)) { labels.delete(entry.id); duplicateIds.add(entry.id); }
    else labels.set(entry.id, `reference-${index + 1}`);
  });
  return { labels, duplicateIds: [...duplicateIds] };
}

/** Explicit single citations only; escaped tokens and complete math spans are
 * literal. IDs are exact, never normalized, guessed, or followed as links. */
export function manuscriptCitationOccurrences(text: string, bibliography: ManuscriptBibliographyIndex, path = ""): ManuscriptCitationOccurrence[] {
  const output: ManuscriptCitationOccurrence[] = [];
  for (let at = 0; at < text.length; at++) {
    const math = mathAt(text, at); if (math) { at = math.end - 1; continue; }
    if (text.startsWith("[@", at) && !escaped(text, at)) {
      const end = text.indexOf("]", at + 2), id = end >= 0 ? text.slice(at + 2, end) : "";
      if (id && !/[\r\n[\]]/.test(id)) { output.push({ path, offset: at, id, resolved: bibliography.labels.has(id) }); at = end; }
    }
  }
  return output;
}

export function renderManuscriptAuthorProse(text: string, literal: (value: string) => string, bibliography: ManuscriptBibliographyIndex, displays = true): string {
  const tokens = manuscriptCitationOccurrences(text, bibliography);
  const output: string[] = []; let start = 0;
  for (const token of tokens) {
    output.push(renderManuscriptProse(text.slice(start, token.offset), literal, displays));
    output.push(token.resolved ? `\\cite{${bibliography.labels.get(token.id)!}}` : literal(`[@${token.id}]`));
    start = token.offset + token.id.length + 3;
  }
  output.push(renderManuscriptProse(text.slice(start), literal, displays));
  return output.join("");
}

/** Shared read-only diagnostics: paths and offsets refer to the original JSON
 * strings. Literal fallback blocks intentionally do not create citation targets. */
export function analyzeManuscriptAuthorFormat(value: unknown): ManuscriptAuthorFormatAnalysis {
  const result: ManuscriptAuthorFormatAnalysis = { recognizedTableCount: 0, renderedTableReferenceIds: [], duplicateTableReferenceIds: [], unresolvedTableReferenceIds: [],
    unsupportedTableBlocks: [], citationIds: [], unresolvedCitationIds: [], duplicateBibliographyIds: [], citationOccurrences: [] };
  if (!record(value)) return result;
  const bibliography = indexManuscriptBibliography(value.bibliography); result.duplicateBibliographyIds = bibliography.duplicateIds;
  const tableDeclarations: Array<{ id: string; rendered: boolean }> = [];
  const collect = (text: unknown, path: string, offset = 0) => {
    if (typeof text === "string") result.citationOccurrences.push(...manuscriptCitationOccurrences(text, bibliography, path).map(token => ({ ...token, offset: token.offset + offset })));
  };
  collect(value.title, "/title"); collect(value.abstract, "/abstract");
  if (Array.isArray(value.sections)) value.sections.forEach((section: unknown, sectionIndex: number) => {
    if (!record(section)) return;
    collect(section.heading, `/sections/${sectionIndex}/heading`);
    if (typeof section.text !== "string") return;
    for (const block of parseManuscriptAuthorBlocks(section.text)) {
      if (block.kind === "table") result.recognizedTableCount++;
      if (block.referenceId) tableDeclarations.push({ id: block.referenceId, rendered: block.kind === "table" });
      if (block.kind === "literal") {
        if (block.reason) result.unsupportedTableBlocks.push({ sectionIndex, startOffset: block.startOffset, startLine: block.startLine, reason: block.reason });
      } else collect(block.text, `/sections/${sectionIndex}/text`, block.startOffset);
    }
  });
  if (Array.isArray(value.limitations)) value.limitations.forEach((item: unknown, index: number) => collect(item, `/limitations/${index}`));
  if (Array.isArray(value.figureTableReferences)) value.figureTableReferences.forEach((item: unknown, index: number) => {
    if (record(item)) collect(item.caption, `/figureTableReferences/${index}/caption`);
  });
  result.citationIds = [...new Set(result.citationOccurrences.map(token => token.id))];
  result.unresolvedCitationIds = [...new Set(result.citationOccurrences.filter(token => !token.resolved).map(token => token.id))];
  for (const id of new Set(tableDeclarations.map(item => item.id))) {
    const declarations = tableDeclarations.filter(item => item.id === id);
    const references = Array.isArray(value.figureTableReferences) ? value.figureTableReferences.filter(item => record(item) && item.id === id) : [];
    if (declarations.length > 1 || references.length > 1) result.duplicateTableReferenceIds.push(id);
    if (declarations.length === 1 && declarations[0].rendered && references.length === 1) result.renderedTableReferenceIds.push(id);
    else result.unresolvedTableReferenceIds.push(id);
  }
  return result;
}
