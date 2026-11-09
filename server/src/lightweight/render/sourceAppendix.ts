// Source and formula appendices of the Source Digest and Source Formula Ledger reading versions
// (implementation plan M7 item 7; charter 4, 10.1). When the stage body uses the recommended structure of
// its stage task (the suggested headings), the reading version adds two appendices built only from the
// body: the source locations the body names, and the formulas of the body reordered by the location the
// body writes next to them. Nothing is added, summarized or corrected: every formula, location and sentence
// in the appendices is a verbatim piece of the body (the formula text is typeset by the same closed math
// grammar as the body, so it reads the same or stays literal the same way). The stage tasks ask the body to
// name an extraction problem and its original location where a formula is doubtful; a sentence next to a
// formula that uses a word of doubt about the text is quoted with it, with the locations that sentence names.
// Such sentences are picked by their words alone, and the labels say only where a piece stands in the body
// (they never call a sentence an extraction problem or a location the formula's origin). A body without the
// recommended structure is typeset as a generic body, with no appendix. This is presentation only: the
// appendices are not checked, counted or used by anything else, and they never judge the content.
import type { StageId } from "../stages.js";

export const SOURCE_APPENDIX_STAGES = ["source_resolution_digest", "source_formula_ledger"] as const;
export type SourceAppendixStage = typeof SOURCE_APPENDIX_STAGES[number];
export const isSourceAppendixStage = (stageId: StageId): stageId is SourceAppendixStage => (SOURCE_APPENDIX_STAGES as readonly string[]).includes(stageId);

/**
 * The suggested headings of the two stage tasks (shared/lightweight-flow/stages/02 and 03, "Suggested
 * headings"); render.sourceAppendix.test.ts keeps them equal to the definition's stage texts.
 */
export const SUGGESTED_HEADINGS: Readonly<Record<SourceAppendixStage, readonly string[]>> = Object.freeze({
  source_resolution_digest: ["At a glance", "Summary", "Source representation", "Physical system or object of study", "Research questions", "Claims made by the source",
    "Reusable inputs", "Formula ledger priorities", "Data and validation anchors", "Limitations and unknowns", "Reading coverage"],
  source_formula_ledger: ["Overview", "Coverage", "Equations", "Inline mathematics", "Parameters and quantities", "Statements and constraints", "Reported tables",
    "Calibration and inference provenance", "Baseline reproducibility", "Source consistency findings", "Notes for later use"],
});
/** A body uses the recommended structure when at least this many distinct suggested headings appear among its headings. */
export const RECOMMENDED_STRUCTURE_MINIMUM = 2;

/** A heading compared without case, numbering ("2.", "A.1", "§3"), emphasis and trailing punctuation. */
function normalizedHeading(text: string): string {
  return text.replace(/[*_`]/g, "").replace(/^\s*(?:§\s*)?(?:[0-9]+|[A-Z])(?:\.[0-9]+)*[.)]?\s+/, "").replace(/[\s:.;,–—-]+$/g, "").replace(/\s+/g, " ").trim().toLowerCase();
}

/** The suggested headings of the stage that the body's headings use: equal, or followed by a qualifier such as "Equations (central)". */
export function suggestedHeadingsUsed(stageId: SourceAppendixStage, body: string): string[] {
  const headings = body.replace(/\r\n?/g, "\n").split("\n").map(line => /^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/.exec(line)?.[1]).filter((text): text is string => Boolean(text)).map(normalizedHeading);
  return SUGGESTED_HEADINGS[stageId].filter(suggestion => {
    const wanted = suggestion.toLowerCase();
    return headings.some(heading => heading === wanted || (heading.startsWith(wanted) && /^[\s(:–—-]/.test(heading.slice(wanted.length))));
  });
}

/** One formula of the body: its math text as written (without delimiters), the delimiters, and where it stands. */
export interface BodyFormula {
  math: string;
  display: boolean;
  /** The body section (the nearest heading above it; "(before the first heading)" otherwise). */
  section: string;
  /** Source locations written in the same table row, list item or paragraph (for a display formula, also the lines just before and after it), verbatim. */
  locations: string[];
  /** Sentences of the same unit that use a word of doubt about the text (DOUBT), verbatim; picked by their words, not judged. */
  problems: string[];
  /**
   * Inline formulas the body writes on right after this one in the same sentence, joined to it only by a word
   * such as "for", "as" or "when" (the condition of a limit, for example), each with that word, verbatim
   * ("for $T \to \infty$"); they are shown with this formula instead of as formulas of their own.
   */
  joined: string[];
  /** The formula's own \tag, if it has one (its equation number; the first key of the order). */
  tag: string | null;
  /** Position in the body (for the order among formulas with the same location). */
  order: number;
}
/** A location the body names, with the sections that name it, in source order. */
export interface NamedLocation { location: string; sections: string[] }
/** A sentence of the body with a word of doubt and no listed formula: the locations it names, and those written elsewhere in its unit. */
export interface StatedProblem { text: string; section: string; locations: string[]; nextTo: string[]; order: number }
export interface SourceAppendices {
  usedHeadings: string[];
  locations: NamedLocation[];
  formulas: BodyFormula[];
  problems: StatedProblem[];
}

// Source locations as a body writes them: equations, sections and appendices, pages, tables and figures, files and lines.
// Plain template strings (no tagged template at load; flagOff.test.ts): every backslash of the pattern is written twice.
// After M9 (batch other-flow; m9-pdf-check.md section 3): a list of equations goes on only with numbers that start with a
// digit or stand in parentheses (so "Eq. (5) and C1" does not take a check number); Roman table numbers are taken
// (Table I); the plural forms of tables, figures and lines take the whole list ("Figs. 1, 3", "Tables I and II", "lines
// 40/59/175"); a file name in backticks keeps the line written after it ("`pdf-text.txt` line 103", as the body writes
// it); a section sign right after "Stage N" names a section of another stage's file, not of the source.
const NUMBER = `[A-Z]?\\d+(?:\\.\\d+)*[a-z]?`;
const LIST_SEPARATOR = `\\s*(?:[-–—]|to|and|,|&)\\s*`;
const EQUATION = `\\b(?:[Ee]qs?\\.|[Ee]quations?)\\s*\\(?${NUMBER}\\)?(?:${LIST_SEPARATOR}(?:\\(${NUMBER}\\)|\\d+(?:\\.\\d+)*[a-z]?))*`;
const SECTION = `(?:\\b(?:Secs?\\.|Sections?)\\s*${NUMBER}|(?<!\\bStages?\\s*\\d+\\s*)§\\s*${NUMBER}|\\bAppendix\\s+[A-Z](?:\\.\\d+)*\\b)`;
const PAGE = `\\b(?:PDF\\s+)?(?:pages?|pp?\\.)\\s*\\d+(?:\\s*[-–]\\s*\\d+)?\\b`;
const TABLE_NUMBER = `(?:${NUMBER}|[IVXL]+)(?![A-Za-z0-9])`;
const FIGURE_NUMBER = `${NUMBER}(?![A-Za-z0-9])`;
const TABLE = `(?:\\b(?:Tables|Tabs\\.)\\s*${TABLE_NUMBER}(?:${LIST_SEPARATOR}${TABLE_NUMBER})*|\\b(?:Table|Tab\\.)\\s*${TABLE_NUMBER}`
  + `|\\b(?:Figs\\.|Figures)\\s*${FIGURE_NUMBER}(?:${LIST_SEPARATOR}${FIGURE_NUMBER})*|\\b(?:Fig\\.|Figure)\\s*${FIGURE_NUMBER})`;
const LINE_RANGE = `\\d+(?:\\s*[-–]\\s*\\d+)?`;
const LINE_LIST = `${LINE_RANGE}(?:\\s*(?:,|/|and)\\s*${LINE_RANGE})*`;
const LINE_PART = `(?:lines\\s*${LINE_LIST}|line\\s*${LINE_RANGE}|l\\.\\s*${LINE_RANGE})\\b`;
const FILE_NAME = `[\\w./-]+\\.(?:tex|ltx|txt|bbl|bib|md)`;
const FILE_LINES = `\`${FILE_NAME}\`,?\\s+${LINE_PART}|${FILE_NAME}(?::${LINE_RANGE}\\b|,?\\s+${LINE_PART}|\\b)|\\blines\\s+${LINE_LIST}\\b|\\bline\\s+${LINE_RANGE}\\b`;
const LOCATION = new RegExp(`${EQUATION}|${SECTION}|${PAGE}|${TABLE}|${FILE_LINES}`, "g");
/**
 * Words of doubt about the text. The stage tasks ask the body to name an extraction problem and its original
 * location in words like these; a sentence is picked by its words alone (it may be about the physics instead).
 */
const PROBLEM = /\b(?:uncertain|unclear|garbled|illegible|unreadable|doubtful|ambiguous|corrupted|broken|mangled|could not be (?:extracted|read|parsed|recovered)|not (?:reliably )?extracted|extraction (?:problem|issue|error|failure)|only (?:as|in) (?:an? )?(?:image|figure)|available only as an image|OCR)\b/i;

function locationsIn(text: string): string[] {
  const found: string[] = [];
  for (const match of text.replace(/\$\$[\s\S]*?\$\$|\\\[[\s\S]*?\\\]|\$[^$\n]+\$|\\\([\s\S]*?\\\)/g, " ").matchAll(LOCATION)) {
    const location = match[0].replace(/\s+/g, " ").trim();
    if (location && !found.includes(location)) found.push(location);
  }
  return found;
}

/** Abbreviations after which a full stop does not end a sentence ("Eq. (7)", "Sec. 2", "e.g. the"). */
const ABBREVIATION = /(?:\b(?:Eqs?|eqs?|Secs?|Figs?|Tabs?|Refs?|Nos?|pp?|cf|vs|al|Vol|Ch|approx|resp|e\.g|i\.e|etc)|\b[A-Z])$/;
const MATH = /\$\$[\s\S]*?\$\$|\\\[[\s\S]*?\\\]|\$[^$\n]+\$|\\\([\s\S]*?\\\)/g;

/**
 * A sentence cut from bold text that spans sentences keeps an odd number of ** markers; they are left out, so the quoted
 * sentence shows no stray marker (M9: "unclear**" in Appendix B). The words are the body's; only the markers go.
 */
const withoutStrayBold = (sentence: string) => ((sentence.match(/\*\*/g) ?? []).length % 2 ? sentence.replaceAll("**", "").replace(/\s+/g, " ").trim() : sentence);

/** Sentences of a unit with a word of doubt (split at sentence ends outside math and abbreviations; a list marker is not a sentence). */
function problemSentences(text: string): string[] {
  const plain = text.replace(/^\s*(?:[-+*]|\d+[.)]|\|)\s*/, match => " ".repeat(match.length));
  const masked = plain.replace(MATH, match => "\u0000".repeat(match.length));
  const sentences: string[] = [];
  let start = 0;
  for (const match of masked.matchAll(/[.!?](?=\s|$)|\n|\|/g)) {
    const end = match.index! + match[0].length;
    if (match[0] === "." && ABBREVIATION.test(masked.slice(start, match.index))) continue;
    const sentence = withoutStrayBold(plain.slice(start, match[0] === "|" ? match.index : end).trim());
    if (sentence && PROBLEM.test(masked.slice(start, end))) sentences.push(sentence);
    start = end;
  }
  const rest = withoutStrayBold(plain.slice(start).trim());
  if (rest && PROBLEM.test(masked.slice(start))) sentences.push(rest);
  return sentences;
}

interface Unit { text: string; section: string; kind: "paragraph" | "item" | "row" | "display"; order: number }

/** The body as units (paragraphs, list items, table rows, display blocks), each with its section; code blocks are skipped. */
function unitsOf(body: string): Unit[] {
  const lines = body.replace(/\r\n?/g, "\n").split("\n");
  const units: Unit[] = [];
  let section = "(before the first heading)";
  let order = 0;
  for (let at = 0; at < lines.length;) {
    const line = lines[at];
    if (!line.trim()) { at++; continue; }
    const fence = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fence) {
      at++;
      while (at < lines.length && !new RegExp(`^\\s*${fence[1][0]}{${fence[1].length},}\\s*$`).test(lines[at])) at++;
      at++;
      continue;
    }
    const heading = /^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/.exec(line);
    if (heading) { section = heading[1].replace(/[*_`]/g, "").trim(); at++; continue; }
    const trimmed = line.trim();
    const displayClose = trimmed.startsWith("$$") ? "$$" : trimmed.startsWith("\\[") ? "\\]" : null;
    if (displayClose) {
      const block = [lines[at++]];
      if (!trimmed.slice(2).includes(displayClose)) while (at < lines.length) { const next = lines[at++]; block.push(next); if (next.includes(displayClose)) break; }
      units.push({ text: block.join("\n"), section, kind: "display", order: order++ });
      continue;
    }
    if (/^\s*\|/.test(line) || (line.includes("|") && at + 1 < lines.length && /^\s*\|?\s*:?-{3,}/.test(lines[at + 1]))) {
      while (at < lines.length && lines[at].includes("|") && lines[at].trim()) {
        if (!/^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(lines[at])) units.push({ text: lines[at], section, kind: "row", order: order++ });
        at++;
      }
      continue;
    }
    if (/^\s*(?:[-+*]|\d+[.)])\s+/.test(line)) {
      const item = [lines[at++]];
      while (at < lines.length && lines[at].trim() && !/^\s*(?:[-+*]|\d+[.)])\s+/.test(lines[at]) && !/^\s{0,3}#{1,6}\s/.test(lines[at]) && /^\s+/.test(lines[at])) item.push(lines[at++]);
      units.push({ text: item.join("\n"), section, kind: "item", order: order++ });
      continue;
    }
    const paragraph = [lines[at++]];
    while (at < lines.length && lines[at].trim() && !/^\s{0,3}#{1,6}\s|^\s*(?:`{3,}|~{3,})|^\s*(?:[-+*]|\d+[.)])\s+|^\s*(?:\$\$|\\\[)|^\s*\|/.test(lines[at])) paragraph.push(lines[at++]);
    units.push({ text: paragraph.join("\n"), section, kind: "paragraph", order: order++ });
  }
  return units;
}

/** Math of a unit: display blocks ($$ or \[) and inline math ($ or \(), each as written between its delimiters, with where it stands in the unit. */
function mathIn(text: string): { math: string; display: boolean; start: number; end: number }[] {
  const found: { math: string; display: boolean; start: number; end: number }[] = [];
  const pattern = /\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|(?<![\\$])\$(?!\$)([^$\n]+?)(?<!\\)\$/g;
  for (const match of text.matchAll(pattern)) {
    const math = (match[1] ?? match[2] ?? match[3] ?? match[4] ?? "").trim();
    if (math) found.push({ math, display: match[1] !== undefined || match[2] !== undefined, start: match.index!, end: match.index! + match[0].length });
  }
  return found;
}

/** The words between two inline formulas of one sentence that make the second a continuation of the first ("for", "as", "when", "in the limit", ...). */
const JOINING = /^\s*,?\s*(?:for|as|when|where|while|if|with|at|near|in the limit(?: of| where)?)\s*$/i;

/** An inline formula states a relation (an equation, an approximation, an inequality, a limit); a lone symbol or value does not. */
// The relation command may be followed by anything but a letter, a digit included ($x\approx0.15$, $C\to1/3$; M9 R2: \b missed them).
const RELATION = /=|<|>|\\(?:approx|simeq|sim|propto|le|ge|leq|geq|ll|gg|to|rightarrow|mapsto|equiv|neq|ne)(?![A-Za-z])/;

/**
 * The appendices of a body, or null when the body does not use the recommended structure of its stage.
 * Formulas: every display formula, and every inline formula that states a relation in a table row or list item,
 * or in a paragraph that names a source location or states an extraction problem (a symbol or a value, and a
 * relation in running text without either, are not listed). A display formula also takes the locations and problem sentences written just
 * before and after it in the same section, and its own \tag.
 */
export function sourceAppendices(stageId: SourceAppendixStage, body: string): SourceAppendices | null {
  const usedHeadings = suggestedHeadingsUsed(stageId, body);
  if (usedHeadings.length < RECOMMENDED_STRUCTURE_MINIMUM) return null;
  const units = unitsOf(body);
  const formulas: BodyFormula[] = [];
  const problems: StatedProblem[] = [];
  const named = new Map<string, NamedLocation>();
  for (const [index, unit] of units.entries()) {
    const own = locationsIn(unit.text);
    for (const location of own) {
      const entry = named.get(location) ?? { location, sections: [] };
      if (!entry.sections.includes(unit.section)) entry.sections.push(unit.section);
      named.set(location, entry);
    }
    const neighbours = unit.kind === "display" ? [units[index - 1], units[index + 1]].filter(other => other && other.section === unit.section && other.kind !== "display") : [];
    const locations = [...new Set([...own, ...neighbours.flatMap(other => locationsIn(other.text))])];
    const ownProblems = problemSentences(unit.text);
    const stated = [...new Set([...ownProblems, ...neighbours.flatMap(other => problemSentences(other.text))])];
    // Table rows and list items are the entries of a ledger or a list of formulas; running text needs a location or a sentence with a word of doubt.
    const entry = unit.kind === "row" || unit.kind === "item";
    const listed = mathIn(unit.text).filter(item => item.display || ((entry || own.length > 0 || ownProblems.length > 0) && RELATION.test(item.math)));
    // An inline formula written on right after the previous listed one, joined only by a word such as "for", is shown with it.
    let previous: { formula: BodyFormula; end: number } | null = null;
    for (const item of listed) {
      if (previous && !item.display && JOINING.test(unit.text.slice(previous.end, item.start))) {
        previous.formula.joined.push(unit.text.slice(previous.end, item.end).replace(/^\s*,?\s*/, "").replace(/\s+/g, " "));
        previous.end = item.end;
        continue;
      }
      const formula: BodyFormula = { math: item.math, display: item.display, section: unit.section, locations, problems: stated, joined: [],
        tag: /\\tag\*?\{([^{}]+)\}/.exec(item.math)?.[1].trim() ?? null, order: unit.order };
      formulas.push(formula);
      previous = item.display ? null : { formula, end: item.end };
    }
    if (!listed.length) for (const text of ownProblems) problems.push({ text, section: unit.section, locations: locationsIn(text), nextTo: own.filter(location => !locationsIn(text).includes(location)), order: unit.order });
  }
  const locations = [...named.values()].sort((a, b) => compareLocations(a.location, b.location));
  formulas.sort((a, b) => compareLocations(a.tag !== null ? `Eq. (${a.tag})` : a.locations[0] ?? null, b.tag !== null ? `Eq. (${b.tag})` : b.locations[0] ?? null) || a.order - b.order);
  // A sentence shown with the formula it stands next to is not listed a second time on its own.
  const attached = new Set(formulas.flatMap(formula => formula.problems));
  return { usedHeadings, locations, formulas, problems: problems.filter(problem => !attached.has(problem.text)) };
}

/** Order of source locations: equations by number, then sections and appendices, pages, tables and figures, files and lines (by file, then line); no location last. */
function compareLocations(a: string | null, b: string | null): number {
  const key = (location: string | null): [number, string, number[], string] => {
    if (location === null) return [9, "", [], ""];
    const numbers = (location.match(/\d+/g) ?? []).map(Number);
    const kind = new RegExp(`^(?:${EQUATION})$`).test(location) ? 0 : new RegExp(`^(?:${SECTION})$`).test(location) ? 1 : new RegExp(`^(?:${PAGE})$`, "i").test(location) ? 2
      : new RegExp(`^(?:${TABLE})$`).test(location) ? 3 : 4;
    // A file name the body writes in backticks is ordered by the name itself.
    const named = kind === 4 ? /^`?([\w./-]+\.[a-z]+)`?/i.exec(location) : null;
    const file = kind === 4 ? (named?.[1].toLowerCase() ?? "~") : "";
    return [kind, file, kind === 4 ? (location.slice(named?.[0].length ?? 0).match(/\d+/g) ?? []).map(Number) : numbers, location.toLowerCase()];
  };
  const [ka, fa, na, ta] = key(a), [kb, fb, nb, tb] = key(b);
  if (ka !== kb) return ka - kb;
  if (fa !== fb) return fa < fb ? -1 : 1;
  for (let index = 0; index < Math.max(na.length, nb.length); index++) {
    const difference = (na[index] ?? -1) - (nb[index] ?? -1);
    if (difference) return difference;
  }
  return ta < tb ? -1 : ta > tb ? 1 : 0;
}

/**
 * Markdown of the two appendices (typeset by the reading version with the body's own grammar). Appendix B comes
 * as its introduction, one block per formula (kept together on a page when typeset) and the problems stated without
 * a listed formula; `formulas` is all of it joined.
 */
export function sourceAppendixMarkdown(appendices: SourceAppendices): { locations: string; formulas: string; formulaParts: { intro: string; entries: string[]; problems: string | null } } {
  const quote = (text: string) => text.replace(/\s+/g, " ").trim();
  const locations = appendices.locations.length
    ? ["*Every source location the body names (equations, sections and appendices, pages, tables and figures, files and lines), in source order, with the body sections that name it. Taken from the body; nothing is added.*", "",
      ...appendices.locations.map(item => `- ${item.location} (in ${item.sections.map(section => `“${section}”`).join(", ")})`)].join("\n")
    : "*The body names no source location in a form this appendix recognizes (equation, section or appendix, page, table or figure, file and line); the body itself is complete above.*";
  const intro = appendices.formulas.length
    ? "*The formulas of the body, reordered by their own equation tag or else by the first source location written next to them; a formula with neither comes last, in body order. “Next to” lists every location written in the same table row, list item or paragraph (for a display formula, also in the text just before and after it); it is not a claim about which location the formula comes from. Each formula is typeset from the body's own text; a formula the body writes on in the same sentence after a word such as “for”, “as” or “when” (the condition of a limit, for example) is shown with it, in the body's words. A sentence next to a formula that uses a word of doubt about the text (such as “uncertain”, “garbled”, “ambiguous”, “could not be extracted” or “only as an image”) follows the formula with the locations that sentence names: the stage task asks the body to name an extraction problem and its original location in words like these. These sentences are picked by their words alone, so one may concern the physics rather than the extraction, and a location it names may be one it compares with.*"
    : "*No formula of the body is listed: it has no display formula, and no inline formula stating a relation next to a source location or a sentence with a word of doubt.*";
  const entries = appendices.formulas.map((formula, index) => {
    const where = [formula.tag !== null ? `tagged (${formula.tag})` : null, formula.locations.length ? `next to ${formula.locations.join("; ")}` : "no location written next to it"].filter(Boolean).join("; ");
    const parts = [`**B${index + 1}.** ${where[0].toUpperCase()}${where.slice(1)} (in “${formula.section}”).`, "", `$$\n${formula.math}\n$$`];
    const notes = formula.joined.map(text => `- Written with it in the body: ${text}`);
    if (formula.problems.length) {
      notes.push(...formula.problems.map(problem => `- Sentence next to it in the body: ${quote(problem)}`));
      // Only the locations the sentences themselves name (the locations next to the formula are in its first line).
      const named = [...new Set(formula.problems.flatMap(locationsIn))];
      const these = formula.problems.length === 1 ? "that sentence" : "these sentences";
      notes.push(named.length ? `- Locations named in ${these}: ${named.join("; ")}` : `- ${these[0].toUpperCase()}${these.slice(1)} ${formula.problems.length === 1 ? "names" : "name"} no location.`);
    }
    if (notes.length) parts.push("", ...notes);
    return parts.join("\n");
  });
  const problems = appendices.problems.length
    ? ["### Sentences with a word of doubt and no listed formula", "",
      ...appendices.problems.map(problem => `- ${quote(problem.text)} (in “${problem.section}”; ${problem.locations.length ? `locations named in it: ${problem.locations.join("; ")}` : "it names no location"}${problem.nextTo.length ? `; also written next to it: ${problem.nextTo.join("; ")}` : ""})`)].join("\n")
    : null;
  return { locations, formulas: [intro, ...entries, ...(problems ? [problems] : [])].join("\n\n"), formulaParts: { intro, entries, problems } };
}
