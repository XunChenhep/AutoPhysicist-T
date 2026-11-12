// REVTeX 4.2 manuscript article from Markdown, with a single-column default and frozen two-column v4 parity (implementation plan
// M13a item 2; charter 4, 6, 10.1; decisions D9, D14). A copy of the v4 manuscript presentation, ported by decision D9 so that
// its gaps can be closed here (the frozen originals are imported only by the parity test,
// tests/lightweight/render.manuscript.parity.test.ts):
//   server/src/v4/manuscriptArticlePresentation.ts:36-190 (the author snapshot check, MathML in references, the article);
//   server/src/v4/manuscriptAuthorFormat.ts:1-163 (pipe tables, explicit citations [@id]) and, of :165-203, only the table
//   references the article reads (renderedTableReferenceIds);
//   server/src/v4/manuscriptMathPresentation.ts:1-98 (mathematics in the text, display equations).
// escapeManuscriptText and safeManuscriptMathPreview are imported by the named whitelist (importRules.test.ts); no other v4
// module is imported. With NO_DIFFERENCES the TeX is the original's byte for byte (the parity test). LIGHTWEIGHT_DIFFERENCES,
// each with its own test in tests/lightweight/render.manuscript.test.ts:
//   (a) text: all text outside mathematics is set by the reading renderer's literal (render/markdown.ts literalText), so
//       Greek, Unicode superscripts and subscripts, symbols and Latin letters the text font lacks have a glyph (the original
//       dropped σ, ⁴, ≈ and ′ without an error), and the preamble declares its fallback fonts (TEXT_FALLBACK_FONTS); a
//       character still without a glyph is in the compile output (render/queue.ts missingCharactersOf). In a heading
//       (caseProtectedLiteralText; part B review fix) the runs set apart (fallback fonts, superscripts, subscripts) are wrapped in
//       \NoCaseChange: revtex4-2 sets a \section title in capitals (\MakeTextUppercase), which turned σ into Σ, a different symbol;
//   (b) headingLevels: a section's level (fromMarkdown.ts) gives \subsection or \subsubsection; the original had sections only;
//   (c) longTables: a table too long for one float (more than 12 body rows, more than 4000 characters, or an estimated height
//       of more than 28 lines) is a longtable across pages, its header repeated (the original left it literal text);
//       unsupported widths, cells, captions and malformed grids stay literal. The single-column layout admits up to eight
//       columns with locally compact spacing; the historical layout keeps its six-column bound.
//   (d) cellBreaks: a <br> in a table cell outside code, mathematics, links and strong or emphasised text is a line break
//       (\newline, \linebreak in a centred or right-aligned column), by the reading renderer's rule (render/markdown.ts
//       tableCellLines, tableCellLineBreak; the article sets links and ** or * as text, so a <br> inside them stays text);
//   (e) is in fromMarkdown.ts: the stage's issues are never merged in, so a Markdown manuscript has no "Recorded limitations".
//   (f) closedMathBlocks (lightweight-manuscript-v2): complete math spans own their interior lines before table detection;
//       a line-leading absolute-value pipe in a display equation is not a table. The closed math grammar is unchanged.
//   (g)-(i) future-only presentation: two explicitly grouped safe math wrappers, normal-size bounded math with a complete
//       escaped raw fallback, and basic * / ** prose emphasis. Every opt-in is off on the frozen byte-parity path.
//   (j) fencedCode: fenced block interiors use escaped monospaced ragged-right code, preserving source lines and indentation.
//   (k)-(l) inlineMarkup / authoredHeadingNumbers (lightweight-manuscript-v3): complete inline code is escaped,
//       monospaced and breakable; ordinary nonnested emphasis may enclose that code, inline math or a citation without
//       leaving its delimiter stars behind. Explicit authored heading ordinals keep their complete title in a starred
//       section instead of acquiring a second REVTeX number. Neither option changes the byte-parity path.
//   (m)-(o) lightweight-manuscript-v4: top-level wide math stays in source flow;
//       a safe cell may wrap at complete separators or shrink no lower than 90
//       percent before complete literal fallback; closed HTTP(S) prose/reference
//       links display their authored label and inert, complete URL. All three
//       opt-ins are off on historical presentation byte snapshots.
//   (p)-(q) lightweight-manuscript-v5: complete TeX control-space tokens at a
//       physical line/tab boundary retain their meaning under the same closed
//       grammar; rejected math and executed width fallbacks are recorded as
//       presentation warnings, not silently equated with formula fidelity.
//   (r)-(s) lightweight-manuscript-v6: explicitly bounded horizontal spacing is
//       accepted by the presentation-only math opt-in; clearly empty template
//       values of optional author fields are omitted from display with a warning.
//       Saved author snapshots and the all-off historical renderer stay intact.
//   (t) lightweight-manuscript-v7: prose soft line endings wrap as spaces while
//       blank paragraphs, explicit Markdown hard breaks, lists and literal
//       code/math retain their boundaries. Composite authored appendix numbers
//       keep their complete title without a second REVTeX ordinal. Fitting
//       inline math uses an ordinary break penalty, not infinite stretch that
//       made a one-word line before even a single-symbol formula inexpensive.
//   (u) lightweight-manuscript-v8: ordinary table floats use modest local row
//       spacing at unchanged type size; dense superscript rows no longer sit
//       on the following row. The old option/parity paths remain available.
// Kept in the all-off historical path: the class options aps,prd,reprint (FP-MS01), the line "Manuscript draft. Publication readiness
// has not been established.", thebibliography with local labels reference-N, and figures only as verified local copies named
// figure-<sha256>.png or .jpg (whoever compiles places them; the original's "Recorded illustration" note follows reviewRole,
// which a lightweight figure list leaves null, decision D16).
import { safeManuscriptMathPreview } from "../../../services/sourceAuthorityLatexRenderer.js";
import { isBuiltinAuthorExample } from "../../authorDefaults.js";
import { escapeManuscriptText } from "../../../v4/manuscriptArticlePresentation.js";
import { caseProtectedLiteralText, literalCodeBlock, literalText, markdownLinkAt, tableCellLineBreak, tableCellLines, TEXT_FALLBACK_FONTS } from "../markdown.js";
import { readingControlWhitespaceSurrogate, recoverMarkdownSplitTex } from "../readingMath.js";
import { manuscriptCellMathRows } from "./cellMathLayout.js";
import { manuscriptFromMarkdown } from "./fromMarkdown.js";
import { authorOrcidUrl, manuscriptOrcidIcon, ORCID_LINK_PREAMBLE } from "./orcid.js";

/** The renderer of a manuscript PDF (the `renderer` of its attempts). */
// v9 retains the in-flow REVTeX grid geometry with invisible decorative boxes.
// Existing manuscript sources, historical presentation attempts and v4 parity
// are untouched; the new recipe is prospective only.
// v12 preserves the complete owner-selected built-in author example literally;
// all other optional template filtering and the historical parity path remain.
// v14 prints a real bibliography heading and avoids repeating figure numbers.
// v15 uses one page grid for Markdown manuscripts, including figures, tables and equations.
// v16 projects duplicate front matter, links valid ORCID iDs and wraps suitable tagged equations.
// v17 retains complete cases environments when wrapping a compound tagged display.
// v18 makes validated outer split displays safe to measure in a math box.
// v19 keeps ordinary complex math typeset and drains queued figures before single-column longtables.
// v20 displays linked ORCID icons on the byline without a text suffix.
// v21 resolves explicit citation keys and fits bounded wide manuscript tables.
// v22 keeps punctuation beside inline formulas.
// v23 accepts a single boldsymbol atom, wraps measured scientific-notation cells,
// and retains adjacent punctuation on length-promoted inline mathematics.
export const MANUSCRIPT_RENDERER = "lightweight-manuscript-v23";

/** The lightweight differences from the v4 original (header (a)-(d)); each can be switched off for the parity test. */
export interface ManuscriptDifferences { text: boolean; headingLevels: boolean; longTables: boolean; cellBreaks: boolean; closedMathBlocks?: boolean;
  safeMathWrappers?: boolean; boundedMath?: boolean; basicEmphasis?: boolean; fencedCode?: boolean; inlineMarkup?: boolean; authoredHeadingNumbers?: boolean;
  inFlowWideMath?: boolean; wrappedCellMath?: boolean; markdownLinks?: boolean; controlWhitespace?: boolean; mathFallbackDiagnostics?: boolean;
  horizontalSpacing?: boolean; authorPlaceholders?: boolean; softLineBreaks?: boolean; spacedTableRows?: boolean;
  adjacentTableCaptions?: boolean; scholarlyFrontmatter?: boolean; inlineTableMathPipes?: boolean; singleColumn?: boolean; inlineOrcid?: boolean;
  singleTokenBoldsymbol?: boolean; scientificCellBreaks?: boolean; promotedInlinePunctuation?: boolean }
export const LIGHTWEIGHT_DIFFERENCES: Readonly<ManuscriptDifferences> = Object.freeze({ text: true, headingLevels: true, longTables: true, cellBreaks: true, closedMathBlocks: true,
  safeMathWrappers: true, boundedMath: true, basicEmphasis: true, fencedCode: true, inlineMarkup: true, authoredHeadingNumbers: true,
  inFlowWideMath: true, wrappedCellMath: true, markdownLinks: true, controlWhitespace: true, mathFallbackDiagnostics: true,
  horizontalSpacing: true, authorPlaceholders: true, softLineBreaks: true, spacedTableRows: true,
  adjacentTableCaptions: true, scholarlyFrontmatter: true, inlineTableMathPipes: true, singleColumn: true, inlineOrcid: true,
  singleTokenBoldsymbol: true, scientificCellBreaks: true, promotedInlinePunctuation: true });
/** Every difference off: the v4 original's TeX, byte for byte. */
export const NO_DIFFERENCES: Readonly<ManuscriptDifferences> = Object.freeze({ text: false, headingLevels: false, longTables: false, cellBreaks: false, closedMathBlocks: false,
  safeMathWrappers: false, boundedMath: false, basicEmphasis: false, fencedCode: false, inlineMarkup: false, authoredHeadingNumbers: false,
  inFlowWideMath: false, wrappedCellMath: false, markdownLinks: false, controlWhitespace: false, mathFallbackDiagnostics: false,
  horizontalSpacing: false, authorPlaceholders: false, softLineBreaks: false, spacedTableRows: false,
  adjacentTableCaptions: false, scholarlyFrontmatter: false, inlineTableMathPipes: false, singleColumn: false, inlineOrcid: false,
  singleTokenBoldsymbol: false, scientificCellBreaks: false, promotedInlinePunctuation: false });

/** Mechanical presentation observations only, never a scientific verdict. */
export interface ManuscriptMathDiagnostics { literalFallbacks: number; inlineLayoutFallbacks: number; unclosedDelimiters: number;
  omittedAuthorFields?: string[]; presentationWarnings?: string[]; equationTags?: string[]; usesOrcidIcon?: boolean }

/** An author of the task's author snapshot (service/tasks.ts AuthorProfile; the same fields as the v4 profile). */
export interface ManuscriptAuthor { id: string; name: string; affiliation: string; address: string; email: string; orcid: string; fund: string }
/** What the article reads of a figure (the v4 manifest entry has these fields among others). */
export interface ManuscriptArticleFigure { referenceId: string; caption: string; status: string; fileName: string | null; reviewRole?: string | null }

// ---- server/src/v4/manuscriptMathPresentation.ts:1-98 ----

/** The closed math grammar has already validated the environments. Hide each
 * complete cases block only from the split scanner, leaving its offsets and
 * any authored final-row punctuation available to find the next separator. */
function taggedRowLayout(body: string): string {
  if (!body.includes("\\begin")) return body;
  const parts: string[] = [];
  let depth = 0, start = 0, copied = 0;
  for (const token of body.matchAll(/\\(?:(begin|end)[ \t]*\{([A-Za-z*]+)\}|[A-Za-z@]+|[\s\S])/g)) {
    const [control, boundary, name] = token, at = token.index!;
    if (boundary === "begin") {
      if (depth++ > 0) continue;
      if (name !== "cases") return body;
      start = at;
    } else if (boundary === "end") {
      if (--depth < 0) return body;
      if (depth > 0) continue;
      const end = at + control.length;
      const punctuation = /[,;]\s*$/.exec(body.slice(start, at))?.[0].trim() ?? " ";
      // A placeholder stops punctuation before the block from serving as a separator after it.
      parts.push(body.slice(copied, start), "x" + punctuation.padStart(end - start - 1));
      copied = end;
    }
  }
  return parts.length && !depth ? parts.join("") + body.slice(copied) : body;
}

/** Split only between complete, top-level mathematical terms. This is a layout
 * operation: joining the rows gives the original token sequence. In particular,
 * fractions, text arguments, sized delimiters and cases are never cut apart. */
function manuscriptMathRows(body: string, explicitSeparatorsOnly = false): string[] {
  if (/\\tag\b/.test(body)) return [body];
  const layout = explicitSeparatorsOnly ? taggedRowLayout(body) : body;
  if (/\\(?:begin|end)\b|\\\\/.test(layout)) return [body];
  // A tagged display can contain separately authored statements. Only its
  // explicit spacing separators are candidates, and ambiguous grouping or
  // stateful commands keep the original display path.
  if (explicitSeparatorsOnly && /[|]|\\(?:[{}]|(?:over|rm|cal|scriptstyle|scriptscriptstyle|textstyle|displaystyle|langle|rangle|lvert|rvert|lVert|rVert|vert|Vert)\b)/.test(layout)) return [body];
  const boundaries: number[] = [];
  let braces = 0, parentheses = 0, brackets = 0, sized = 0;
  for (let index = 0; index < layout.length; index++) {
    const character = layout[index];
    if (character === "\\") {
      const command = /^\\(?:[A-Za-z]+|[\s\S])/.exec(layout.slice(index))![0];
      if (command === "\\left") sized++;
      if (command === "\\right") sized--;
      if (!braces && !parentheses && !brackets && !sized) {
        if (explicitSeparatorsOnly) {
          const end = index + command.length;
          if ((command === "\\qquad" || command === "\\quad")
            && /[,;]\s*$/.test(layout.slice(0, index)) && /^\s*[^\s^_']/.test(body.slice(end))) boundaries.push(end);
        } else if (["\\equiv", "\\approx", "\\simeq", "\\qquad", "\\quad"].includes(command)) boundaries.push(index);
      }
      index += command.length - 1;
      continue;
    }
    if (character === "{") braces++;
    else if (character === "}") braces--;
    else if (!braces) {
      if (character === "(") parentheses++;
      else if (character === ")") parentheses--;
      else if (character === "[") brackets++;
      else if (character === "]") brackets--;
    }
    if (!explicitSeparatorsOnly && !braces && !parentheses && !brackets && !sized) {
      if (character === "=" || character === "+" || character === "-") {
        // Do not split a combined relation or an unbraced signed exponent.
        if (index > 0 && !/[<>^_]/.test(body[index - 1])) boundaries.push(index);
      } else if (character === "," || character === ";") boundaries.push(index + 1);
    }
    if (explicitSeparatorsOnly && (braces < 0 || parentheses < 0 || brackets < 0)) return [body];
  }
  if (explicitSeparatorsOnly && (braces || parentheses || brackets || sized)) return [body];
  const rows: string[] = [];
  let start = 0;
  const width = (text: string) => text.replace(/\\[A-Za-z]+/g, "X").replace(/[{}\s]/g, "").length;
  for (;;) {
    if (width(body.slice(start)) <= 38) break;
    const possible = boundaries.filter(at => at > start && width(body.slice(start, at)) >= 16);
    const fitting = possible.filter(at => width(body.slice(start, at)) <= 38);
    const end = fitting.at(-1) ?? possible[0];
    if (end === undefined || end >= body.length) break;
    rows.push(body.slice(start, end)); start = end;
  }
  rows.push(body.slice(start));
  return rows;
}

/** Keep an authored terminal tag outside the gathered rows so amsmath
 * numbers the entire original display, including an authored starred tag. */
function wrappedTaggedDisplay(body: string): string | undefined {
  const tag = /\\tag\s*\*?\s*\{[^{}]+\}\s*$/.exec(body);
  if (!tag || escaped(body, tag.index)) return undefined;
  const rows = manuscriptMathRows(body.slice(0, tag.index), true);
  if (rows.length < 2) return undefined;
  return `\\begin{gathered}\n${rows.map(row => row.trim()).join(" \\\\\n")}\n\\end{gathered}${tag[0]}`;
}

const OUTER_SPLIT_DISPLAY = /^\\begin[ \t]*\{split\}[\s\S]+\\end[ \t]*\{split\}(?:\s*\\tag\*?[ \t]*\{[\s\S]*\})?$/;

/** Local presentation-only extension, not a change to the protected grammar.
 * Inert surrogates make that same grammar validate every operand and command.
 * A box requires an explicit group. Boldsymbol can opt into the existing
 * single-argument grammar. Restore exact lexed occurrences;
 * escaped backslashes and unknown commands never
 * become executable. No authored macro, path or definition is introduced. */
function safePresentationMath(body: string, differences?: ManuscriptDifferences): string | undefined {
  const { safeMathWrappers, controlWhitespace, horizontalSpacing, singleTokenBoldsymbol } = differences ?? {};
  // Charge the original input before CRLF control-space normalization can
  // shorten it. The complete unchanged closed grammar still validates it.
  if (body.length > 20_000) return undefined;
  if (controlWhitespace) {
    const surrogate = readingControlWhitespaceSurrogate(body);
    if (surrogate === undefined) return undefined;
    body = surrogate;
  }
  const completeControlSpace = (preview: string | undefined): string | undefined => {
    // The protected preview trims ordinary trailing whitespace after fully
    // validating its input. If that consumed a validated terminal control-
    // space, restore its single space rather than handing a dangling slash to
    // the layout scanner or letting TeX consume the enclosing closing token.
    const trailingSlashes = preview && /\\+$/.exec(preview)?.[0].length;
    return controlWhitespace && trailingSlashes && trailingSlashes % 2 ? `${preview} ` : preview;
  };
  if (!safeMathWrappers) return completeControlSpace(safeManuscriptMathPreview(body, { horizontalSpacing }));
  if (body.length > 20_000) return undefined; // Same original-input bound as the protected grammar.
  const controls = /\\(?:operatorname[ \t]*\{(?:Re|Im)\}|[A-Za-z@]+|[\s\S])/g;
  const restored = new Map<string, string[]>([["\\overline", []], ["\\mathcal", []], ["\\det", []]]);
  let valid = true;
  const surrogate = body.replace(controls, (control, offset: number) => {
    if (control === "\\boxed" || control === "\\boldsymbol") {
      const tail = body.slice(offset + control.length);
      // The operatorname alias consumes its argument during validation, so
      // it must never masquerade as one ungrouped TeX token here.
      const singleAtom = control === "\\boldsymbol" && singleTokenBoldsymbol === true
        && /^\s*(?:[A-Za-z0-9]|\\(?!operatorname\b)[A-Za-z]+(?![A-Za-z@]))/.test(tail);
      if (!singleAtom && !/^\s*\{/.test(tail)) valid = false;
      restored.get("\\overline")!.push(control); return "\\overline";
    }
    // A font wrapper changes typography only. The existing mathcal grammar
    // validates the complete grouped or single-token operand, including every
    // nested control; unknown commands remain rejected by that same grammar.
    if (control === "\\mathscr") {
      restored.get("\\mathcal")!.push(control); return "\\mathcal";
    }
    // Standard zero-argument math controls cannot serve as sizing delimiters.
    // A braced operator name already terminates its control before a following
    // letter. Its unbraced surrogate needs a separator to retain that boundary.
    const namedOperator = /^\\operatorname[ \t]*\{(?:Re|Im)\}$/.test(control);
    if (control === "\\arg" || control === "\\Re" || control === "\\Im" || namedOperator) {
      restored.get("\\det")!.push(control); return namedOperator ? "\\det " : "\\det";
    }
    restored.get(control)?.push(control);
    return control;
  });
  if (!valid) return undefined;
  const preview = completeControlSpace(safeManuscriptMathPreview(surrogate, { horizontalSpacing }));
  if (!preview) return undefined;
  const positions = new Map([...restored.keys()].map(control => [control, 0]));
  const result = preview.replace(controls, control => {
    const originals = restored.get(control);
    if (!originals) return control;
    const at = positions.get(control)!; positions.set(control, at + 1);
    return originals[at] ?? control;
  });
  return [...restored].every(([control, originals]) => positions.get(control) === originals.length) ? result : undefined;
}

/** Only complete, nonnested ordinary Markdown emphasis; code/math are owned
 * by the enclosing scanner. Arguments are always encoded with the literal
 * renderer. Escaped, multiline, unmatched or ambiguous stars stay literal. */
function emphasizedLiteral(source: string, literal: (value: string) => string): string {
  const result: string[] = []; let start = 0;
  for (let at = 0; at < source.length; at++) {
    if (source[at] !== "*" || escaped(source, at) || /[\p{L}\p{N}*]/u.test(source[at - 1] ?? "")) continue;
    const opening = source.startsWith("**", at) ? "**" : "*";
    if (!source[at + opening.length] || /[\s*]/.test(source[at + opening.length])) continue;
    let end = source.indexOf(opening, at + opening.length);
    while (end >= 0 && escaped(source, end)) end = source.indexOf(opening, end + opening.length);
    if (end < 0) continue;
    const body = source.slice(at + opening.length, end);
    if (!body || /[\r\n*`]/.test(body) || /\s/.test(body.at(-1)!) || source[end + opening.length] === "*") continue;
    result.push(literal(source.slice(start, at)), `\\${opening === "**" ? "textbf" : "emph"}{${literal(body)}}`);
    at = end + opening.length - 1; start = at + 1;
  }
  result.push(literal(source.slice(start))); return result.join("");
}

/** Every source character survives; discretionary breaks are between complete
 * literal encodings, never inside an executable command or a Unicode glyph. */
function breakableMathLiteral(raw: string, literal: (value: string) => string): string {
  return raw.split(/(\r\n|\r|\n)/).map(part => /^[\r\n]+$/.test(part) ? "\\newline{}\n"
    : [...part].reduce<string[]>((runs, character, index) => {
      if (index % 8 === 0) runs.push(""); runs[runs.length - 1] += character; return runs;
    }, []).map(literal).join("\\allowbreak{}")).join("");
}

/** Only a complete, single-line code span with an exactly matching backtick
 * run. Its interior is inert, including stars, citations, math and commands.
 * Unsupported/unclosed delimiters stay literal; no source file is opened. */
function manuscriptInlineCodeAt(source: string, at: number): { end: number; body: string } | undefined {
  if (source[at] !== "`" || source[at - 1] === "`" || escaped(source, at)) return undefined;
  const opening = /^`+/.exec(source.slice(at))![0];
  const runs = /`+/g; runs.lastIndex = at + opening.length;
  for (let closing = runs.exec(source); closing; closing = runs.exec(source)) {
    if (/[\r\n]/.test(source.slice(at, closing.index))) return undefined;
    if (closing[0].length === opening.length) return { end: closing.index + closing[0].length, body: source.slice(at + opening.length, closing.index) };
  }
  return undefined;
}

/** A nonnested emphasis span may contain complete code or inline math: those
 * tokens own their stars. No display/paragraph is placed in a TeX argument,
 * and unsupported ambiguity leaves the original delimiters visible. */
function manuscriptEmphasisAt(source: string, at: number): { end: number; body: string; command: "textbf" | "emph" } | undefined {
  if (source[at] !== "*" || escaped(source, at) || /[\p{L}\p{N}*]/u.test(source[at - 1] ?? "")) return undefined;
  const opening = source.startsWith("**", at) ? "**" : "*", start = at + opening.length;
  if (!source[start] || /[\s*]/.test(source[start])) return undefined;
  for (let cursor = start; cursor < source.length; cursor++) {
    if (/[\r\n]/.test(source[cursor])) return undefined;
    const code = manuscriptInlineCodeAt(source, cursor);
    if (code) { cursor = code.end - 1; continue; }
    const math = mathAt(source, cursor);
    if (math) {
      if (source.startsWith("$$", cursor) || source.startsWith("\\[", cursor) || /[\r\n]/.test(source.slice(cursor, math.end))) return undefined;
      cursor = math.end - 1; continue;
    }
    if (source[cursor] !== "*" || escaped(source, cursor)) continue;
    if (!source.startsWith(opening, cursor) || source[cursor + opening.length] === "*" || /\s/.test(source[cursor - 1])) return undefined;
    return { end: cursor + opening.length, body: source.slice(start, cursor), command: opening === "**" ? "textbf" : "emph" };
  }
  return undefined;
}

/** Escaped source characters own every break, never the generated TeX. A path
 * may break at its punctuation and within a long component without losing
 * characters. NoCaseChange also preserves identifiers in uppercase headings. */
function manuscriptInlineCode(body: string, literal: (value: string) => string): string {
  const encoded = body.split(/(?<=[/\\._:=&?,;#@+-])(?=.)/su).map(part => breakableMathLiteral(part, literal)).join("\\allowbreak{}");
  return `{\\ttfamily\\NoCaseChange{${encoded}}}`;
}

/** Markdown's physical prose lines may be soft-wrapped by the author. Interpret
 * those separators as spaces, not extra TeX paragraphs. Only literal prose
 * fragments enter here: math/code ownership and their complete raw fallback
 * encodings remain untouched. Blank lines, explicit two-space/backslash hard breaks and
 * following list/quote markers retain their authored visual boundary. */
function manuscriptProseLiteral(source: string, literal: (value: string) => string): string {
  const text = source.replace(/\r\n?/g, "\n"), parts: string[] = [];
  const endings = /\n(?:[ \t]*\n)+| {2,}\n(?![ \t]*\n)|\n/g;
  let start = 0;
  for (let match = endings.exec(text); match; match = endings.exec(text)) {
    const ending = match[0], after = text.slice(match.index + ending.length);
    let slashes = 0;
    if (ending === "\n") for (let at = match.index - 1; at >= start && text[at] === "\\"; at--) slashes++;
    const slashBreak = slashes % 2 === 1;
    // A single unescaped trailing backslash is Markdown's other hard-break
    // marker. Escape pairs remain complete literal backslashes; only the final
    // marker of an odd run is presentation syntax, never an executable slash.
    parts.push(literal(text.slice(start, match.index - (slashBreak ? 1 : 0))));
    if (ending.startsWith("\n") && ending.length > 1) parts.push(literal(ending));
    else if (ending.length > 1 || slashBreak) parts.push("\\newline{}\n");
    else parts.push(literal(/^[ \t]*(?:[-+*]\s|\d+[.)]\s|>\s)/.test(after) ? "\n" : " "));
    start = match.index + ending.length;
  }
  parts.push(literal(text.slice(start)));
  return parts.join("");
}

function renderManuscriptProse(text: string, literal: (value: string) => string, displays = true, differences?: Readonly<ManuscriptDifferences>, cellMath = false,
  bibliography?: ManuscriptBibliographyIndex, diagnostics?: ManuscriptMathDiagnostics): string {
  const parts: string[] = [];
  const proseLiteral = differences?.basicEmphasis && !differences.inlineMarkup ? (source: string) => emphasizedLiteral(source, literal)
    : differences?.softLineBreaks ? (source: string) => manuscriptProseLiteral(source, literal) : literal;
  const escaped = (at: number) => {
    let count = 0; while (at > 0 && text[--at] === "\\") count++;
    return count % 2 === 1;
  };
  let start = 0;
  for (let at = 0; at < text.length; at++) {
    if (escaped(at)) continue;
    if (differences?.inlineMarkup) {
      const emphasis = differences.basicEmphasis ? manuscriptEmphasisAt(text, at) : undefined;
      if (emphasis) {
        // A formatted TeX argument cannot own a promoted display/float. Use
        // the existing measured inline-box fallback there, just as in a
        // paragraph table cell; a wide operand remains complete raw source.
        parts.push(proseLiteral(text.slice(start, at)), `\\${emphasis.command}{${renderManuscriptProse(emphasis.body, literal, false,
          { ...differences, basicEmphasis: false }, cellMath || Boolean(differences.boundedMath), bibliography, diagnostics)}}`);
        at = emphasis.end - 1; start = at + 1; continue;
      }
      const code = manuscriptInlineCodeAt(text, at);
      if (code) {
        parts.push(proseLiteral(text.slice(start, at)), manuscriptInlineCode(code.body, literal));
        at = code.end - 1; start = at + 1; continue;
      }
      const link = differences.markdownLinks ? markdownLinkAt(text, at) : undefined;
      if (link) {
        // Closed HTTP(S) syntax only. This is inert visible text, not a fetch,
        // file lookup or invented reference. Labels and URLs are both escaped.
        parts.push(proseLiteral(text.slice(start, at)), link.allowed && /^https?:\/\//i.test(link.destination)
          ? `${literal(link.label)} (${manuscriptInlineCode(link.destination, literal)})` : literal(link.raw));
        at += link.raw.length - 1; start = at + 1; continue;
      }
      if (bibliography && text.startsWith("[@", at)) {
        const end = text.indexOf("]", at + 2), id = end >= 0 ? text.slice(at + 2, end) : "";
        if (id && !/[\r\n[\]]/.test(id)) {
          parts.push(proseLiteral(text.slice(start, at)), bibliography.labels.has(id) ? `\\cite{${bibliography.labels.get(id)!}}` : literal(`[@${id}]`));
          at = end; start = at + 1; continue;
        }
      }
    }
    // Presentation markup cannot interpret code examples, including their
    // stars or delimited math. Keep the complete original code text literal.
    if (differences?.basicEmphasis && !differences.inlineMarkup && text[at] === "`") {
      const fence = /^`+/.exec(text.slice(at))![0];
      const end = text.indexOf(fence, at + fence.length);
      if (end >= 0) {
        parts.push(proseLiteral(text.slice(start, at)), literal(text.slice(at, end + fence.length)));
        at = end + fence.length - 1; start = at + 1; continue;
      }
    }
    const opening = text.startsWith("\\(", at) ? "\\(" : text.startsWith("\\[", at) ? "\\["
      : text.startsWith("$$", at) ? "$$" : text[at] === "$" ? "$" : undefined;
    if (!opening) continue;
    const closing = opening === "\\(" ? "\\)" : opening === "\\[" ? "\\]" : opening;
    let end = text.indexOf(closing, at + opening.length);
    while (end >= 0 && escaped(end)) end = text.indexOf(closing, end + closing.length);
    if (end < 0) { if (diagnostics) diagnostics.unclosedDelimiters++; continue; }
    const raw = text.slice(at, end + closing.length), body = safePresentationMath(text.slice(at + opening.length, end), differences);
    let before = text.slice(start, at);
    const label = /\((E[0-9]+[a-z]?)\)\s*$/.exec(before);
    // An authored amsmath tag owns its number. An adjacent prose label must
    // stay prose, not become a second tag injected by the layout adapter.
    const equationLabel = differences?.boundedMath && /\\tag\b/.test(body ?? "") ? undefined : label;
    const explicitDisplay = Boolean(label) || opening === "$$" || opening === "\\[";
    const display = displays && (explicitDisplay || (body?.length ?? 0) > 100);
    if (body && display && equationLabel) before = before.slice(0, equationLabel.index);
    parts.push(proseLiteral(before));
    if (!body || (!display && /\\(?:begin|end|tag|notag|nonumber)\b|\\\\/.test(body))) {
      if (diagnostics) { if (!body) diagnostics.literalFallbacks++; else diagnostics.inlineLayoutFallbacks++; }
      parts.push(differences?.boundedMath && displays
        ? `\n\\APManuscriptRawMath{${breakableMathLiteral(raw, literal)}}\n` : cellMath && differences?.boundedMath ? breakableMathLiteral(raw, literal) : literal(raw));
    }
    else if (display) {
      if (diagnostics && differences?.scholarlyFrontmatter) {
        const tags = [...body.matchAll(/\\tag\*?\{([^{}]*)\}/g)].map(match => match[1]);
        for (const tag of tags) {
          if (!tag.trim() || diagnostics.equationTags?.includes(tag) || tags.length > 1)
            (diagnostics.presentationWarnings ??= []).push("Authored equation tags are empty, repeated, or multiple in one display; all original mathematics was retained. Equation numbering needs review.");
          (diagnostics.equationTags ??= []).push(tag);
        }
      }
      const layout = differences?.boundedMath && OUTER_SPLIT_DISPLAY.test(body) ? recoverMarkdownSplitTex(body) ?? body : body;
      const rows = manuscriptMathRows(layout);
      const arranged = rows.length > 1 ? `\\begin{aligned}\n${rows.map(row => `& ${row.trim()}`).join(" \\\\\n")}\n\\end{aligned}` : layout;
      // Keep an explicitly bracketed, adjacent explanation with its equation,
      // including when a wide equation floats. Never infer or rewrite prose.
      const note = /^\s*\[[^[\]]*\]/.exec(text.slice(end + closing.length));
      const explanation = note ? renderManuscriptProse(note[0].trim(), literal, false, differences, false, undefined, diagnostics) : "";
      // A length-promoted inline span still owns its immediately adjacent
      // comma or period. Leave explicit displays and compound punctuation alone.
      const punctuation = differences?.promotedInlinePunctuation && !explicitDisplay
        ? /^[.,](?=\s|$)/.exec(text.slice(end + closing.length))?.[0] ?? "" : "";
      const fallback = differences?.boundedMath ? `{${breakableMathLiteral(raw + punctuation, literal)}}` : "";
      const wrapped = differences?.singleColumn && differences.boundedMath ? wrappedTaggedDisplay(layout) : undefined;
      parts.push(wrapped ? `\n\\APManuscriptWrappedEquation{${layout}${punctuation}}{${wrapped}${punctuation}}{${explanation}}${fallback}\n`
        : `\n\\APManuscriptEquation{${equationLabel?.[1] ?? ""}}{${arranged}${punctuation}}{${explanation}}${fallback}\n`);
      end += note?.[0].length ?? punctuation.length;
    } else if (cellMath && differences?.boundedMath) {
      const rows = differences.wrappedCellMath ? manuscriptCellMathRows(body, differences.scientificCellBreaks) : [body];
      const arranged = rows.length > 1 ? `\\begin{aligned}\n${rows.map(row => `& ${row}`).join(" \\\\\n")}\n\\end{aligned}` : "";
      parts.push(`\\APManuscriptCellMath{${body}}${differences.wrappedCellMath ? `{${arranged}}` : ""}{${breakableMathLiteral(raw, literal)}}`);
    } else if (differences?.boundedMath && displays) {
      // Keep immediately adjacent closing punctuation with the formula, as
      // in the reading PDF. Other inline spans retain the normal break point.
      const punctuationFollows = /^[.,;:!?)\]}'"’”]/u.test(text[end + closing.length] ?? "");
      const trailingBreak = differences.softLineBreaks ? (punctuationFollows ? "{}" : "{\\allowbreak{}}") : "";
      parts.push(`\\APManuscriptInlineMath{${body}}{${breakableMathLiteral(raw, literal)}}${trailingBreak}`);
    } else parts.push(`\\(${body}\\)`);
    at = end + closing.length - 1; start = at + 1;
  }
  parts.push(proseLiteral(text.slice(start)));
  return parts.join("");
}

/** Measure at normal size. Wide equations use a double-column float, without
 * a figure caption/counter. Repeated widetext grid switches can corrupt page
 * output in REVTeX; fixed-grid floats avoid that and never shrink the notation. */
const MANUSCRIPT_EQUATION_PREAMBLE = [
  "\\newsavebox{\\APManuscriptEquationBox}",
  "\\newcommand{\\APManuscriptEquationBody}[3]{\\begin{equation*}\\if\\relax\\detokenize{#1}\\relax\\else\\tag{#1}\\fi #2\\end{equation*}\\if\\relax\\detokenize{#3}\\relax\\else\\par\\noindent #3\\par\\fi}",
  "\\newcommand{\\APManuscriptWideEquation}[3]{\\begin{figure*}[tbp]\\APManuscriptEquationBody{#1}{#2}{#3}\\end{figure*}}",
  "\\newcommand{\\APManuscriptEquation}[3]{\\par\\sbox{\\APManuscriptEquationBox}{$\\displaystyle #2$}\\ifdim\\wd\\APManuscriptEquationBox>0.90\\columnwidth\\expandafter\\APManuscriptWideEquation\\else\\expandafter\\APManuscriptEquationBody\\fi{#1}{#2}{#3}}",
];

/** Keep normal-size notation and fixed REVTeX columns. A fitting inline box
 * may break before/after itself; a wider box becomes a display/full-width
 * float. Beyond the page width, show all escaped source with soft breaks,
 * rather than clipping, resizing, deleting operands or inventing a formula. */
const BOUNDED_MANUSCRIPT_EQUATION_PREAMBLE = [
  ...MANUSCRIPT_EQUATION_PREAMBLE.slice(0, 3),
  "\\newcommand{\\APManuscriptRawMath}[1]{\\par\\begingroup\\raggedright\\noindent #1\\par\\endgroup}",
  "\\newcommand{\\APManuscriptEquation}[4]{\\par\\sbox{\\APManuscriptEquationBox}{$\\displaystyle #2$}\\ifdim\\wd\\APManuscriptEquationBox>0.95\\textwidth\\APManuscriptRawMath{\\if\\relax\\detokenize{#1}\\relax\\else (#1) \\fi #4}\\if\\relax\\detokenize{#3}\\relax\\else\\par\\noindent #3\\par\\fi\\else\\ifdim\\wd\\APManuscriptEquationBox>0.90\\columnwidth\\expandafter\\APManuscriptWideEquation\\else\\expandafter\\APManuscriptEquationBody\\fi{#1}{#2}{#3}\\fi}",
  "\\newcommand{\\APManuscriptInlineMath}[2]{\\sbox{\\APManuscriptEquationBox}{$#1$}\\ifdim\\wd\\APManuscriptEquationBox>0.90\\columnwidth\\APManuscriptEquation{}{#1}{}{#2}\\else\\hfil\\penalty500\\hfilneg\\usebox{\\APManuscriptEquationBox}\\allowbreak{}\\fi}",
];

/** Keep a wide display in source order with normal AMS display spacing. Box
 * the full-width strip so REVTeX cannot break inside it during a grid switch.
 * Start it on the next page when needed. An oversized strip remains breakable
 * around the display so a long explanatory paragraph can span pages.
 * REVTeX can spend several output callbacks per successful grid switch.
 * Reset the dead-cycle count after the completed strip and return switch. */
const IN_FLOW_MANUSCRIPT_EQUATION_PREAMBLE = BOUNDED_MANUSCRIPT_EQUATION_PREAMBLE.flatMap(line =>
  line === MANUSCRIPT_EQUATION_PREAMBLE[2]
    ? ["\\makeatletter",
      "\\newbox\\APManuscriptWideEquationBox",
      "\\newcommand{\\APManuscriptWideEquation}[3]{\\begingroup\\par\\ignorespaces",
      "\\onecolumngrid\\penalty\\z@",
      "\\setbox\\APManuscriptWideEquationBox\\vbox{\\hsize\\textwidth\\linewidth\\textwidth\\prep@math@patch\\APManuscriptEquationBody{#1}{#2}{#3}\\par}",
      "\\dimen@\\dimexpr\\ht\\APManuscriptWideEquationBox+\\dp\\APManuscriptWideEquationBox+\\baselineskip\\relax",
      "\\ifdim\\dimen@>\\textheight\\unvbox\\APManuscriptWideEquationBox\\else",
      "\\ifdim\\dimen@>\\dimexpr\\pagegoal-\\pagetotal-\\pagedepth\\relax\\newpage\\fi",
      "\\nointerlineskip\\box\\APManuscriptWideEquationBox\\fi",
      "\\twocolumngrid\\penalty\\z@\\deadcycles\\z@\\global\\@ignoretrue\\@endpetrue\\endgroup}", "\\makeatother"] : [line]);

/** The display already has the full text width in one column. Keep the same
 * bounds and complete fallback without creating a float or switching grids. */
const SINGLE_COLUMN_MANUSCRIPT_EQUATION_PREAMBLE = [
  ...MANUSCRIPT_EQUATION_PREAMBLE.slice(0, 2),
  BOUNDED_MANUSCRIPT_EQUATION_PREAMBLE[3],
  "\\newcommand{\\APManuscriptEquation}[4]{\\par\\sbox{\\APManuscriptEquationBox}{$\\displaystyle #2$}\\ifdim\\wd\\APManuscriptEquationBox>0.95\\textwidth\\APManuscriptRawMath{\\if\\relax\\detokenize{#1}\\relax\\else (#1) \\fi #4}\\if\\relax\\detokenize{#3}\\relax\\else\\par\\noindent #3\\par\\fi\\else\\APManuscriptEquationBody{#1}{#2}{#3}\\fi}",
  BOUNDED_MANUSCRIPT_EQUATION_PREAMBLE[5],
];
const WRAPPED_TAGGED_DISPLAY = "\\newcommand{\\APManuscriptWrappedEquation}[4]{\\par\\sbox{\\APManuscriptEquationBox}{\\let\\tag\\APManuscriptMeasurementTag$\\displaystyle #1$}\\ifdim\\wd\\APManuscriptEquationBox>0.95\\textwidth\\APManuscriptEquation{}{#2}{#3}{#4}\\else\\APManuscriptEquationBody{}{#1}{#3}\\fi}";

/** The source has already passed the closed math grammar. Try normal-size
 * rows first, then only shrink a measured <=1.05 linewidth box to 0.95:
 * 0.95/1.05 > 0.90 (at least 9pt in the 10pt article). Anything larger keeps
 * every escaped source character. No cell may contain a grid switch/float. */
const WRAPPED_MANUSCRIPT_CELL_PREAMBLE = "\\newcommand{\\APManuscriptCellMath}[3]{\\begingroup\\sbox{\\APManuscriptEquationBox}{$#1$}\\ifdim\\wd\\APManuscriptEquationBox>0.95\\linewidth\\if\\relax\\detokenize{#2}\\relax\\else\\sbox{\\APManuscriptEquationBox}{$#2$}\\fi\\ifdim\\wd\\APManuscriptEquationBox>1.05\\linewidth #3\\else\\ifdim\\wd\\APManuscriptEquationBox>0.95\\linewidth\\resizebox{0.95\\linewidth}{!}{\\usebox{\\APManuscriptEquationBox}}\\else\\usebox{\\APManuscriptEquationBox}\\fi\\fi\\else\\usebox{\\APManuscriptEquationBox}\\fi\\endgroup}";

// ---- server/src/v4/manuscriptAuthorFormat.ts:1-163 (and the table references of :165-203) ----

/** Presentation syntax in existing author text only; none of these limits is a
 * scientific acceptance requirement. Unsupported blocks retain their full text. */
const MANUSCRIPT_AUTHOR_TABLE_LIMITS = Object.freeze({
  maxColumns: 6, maxSingleColumnColumns: 8, maxBodyRows: 12, maxCellCharacters: 180,
  maxCaptionCharacters: 300, maxTableCharacters: 4000, maxEstimatedLines: 28,
});
type ManuscriptTableAlignment = "left" | "center" | "right";
/** A block of a section's text; long (difference c): a table set as a longtable* rather than a float. */
export type ManuscriptAuthorBlock = { kind: "prose" | "literal"; text: string; startOffset: number; startLine: number; reason?: string; referenceId?: string }
  | { kind: "fencedCode"; text: string; startOffset: number; startLine: number; codeLines: string[]; referenceId?: undefined }
  | { kind: "table"; text: string; startOffset: number; startLine: number; caption?: string; captionLabel?: string; referenceId?: string; reason?: string;
    headers: string[]; rows: string[][]; alignments: ManuscriptTableAlignment[]; long: boolean };
interface ManuscriptCitationOccurrence { offset: number; id: string; resolved: boolean }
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

/** Keep the existing pipe escape convention. Width recovery requires an
 * explicit inline TeX span so currency markers cannot join adjacent cells. */
function pipeCells(line: string, protectInlineMath = false): string[] | undefined {
  const value = line.trim();
  if (!value.startsWith("|") || !value.endsWith("|") || escaped(value, value.length - 1)) return undefined;
  const cells: string[] = []; let cell = "", opaqueEnd = 0, inlineMathEnd = 0;
  for (let at = 1; at < value.length - 1; at++) {
    if (protectInlineMath && at >= opaqueEnd) {
      const code = manuscriptInlineCodeAt(value, at);
      const link = code ? undefined : markdownLinkAt(value, at);
      if (code) opaqueEnd = code.end;
      else if (link) opaqueEnd = at + link.raw.length;
      else if (value[at] === "$" || value.startsWith("\\(", at) || value.startsWith("\\[", at)) {
        const math = mathAt(value, at);
        if (math) {
          opaqueEnd = math.end;
          if (value.startsWith("\\(", at) && math.body.trim() && !/\\[()[\]]/.test(math.body)) inlineMathEnd = math.end;
        }
      }
    }
    if (value[at] === "|") {
      if (escaped(value, at)) cell = `${cell.slice(0, -1)}|`;
      else if (at < inlineMathEnd) cell += "|";
      else { cells.push(cell.trim()); cell = ""; }
    } else cell += value[at];
  }
  cells.push(cell.trim()); return cells;
}
/** The estimated height of a table in lines: each row as high as its longest cell over its column's share of 90 characters, and the caption. */
function estimatedTableLines(content: string[][], columns: number, caption: string | undefined): number {
  return content.reduce((sum, row) => sum + Math.max(1, ...row.map(cell => Math.ceil(cell.length / Math.floor(90 / columns)))), 0)
    + (caption ? Math.ceil(caption.length / 90) + 2 : 0);
}
/** A cell with display mathematics, or inline mathematics too wide for its column. */
function wideCellMath(content: string[][], columns: number, boundedCells = false): string | undefined {
  for (const cell of content.flat()) for (let at = 0; at < cell.length; at++) {
    const math = mathAt(cell, at); if (!math) continue;
    // This is a deliberately conservative typography estimate, not algebra.
    const extent = math.body.replace(/\\(?:[A-Za-z]+|[\s\S])/g, "M").replace(/[{}\s_^]/g, "").length;
    // Bounded inline cells are measured at their actual TeX width, with a
    // complete escaped fallback. The old character estimate must not demote
    // an otherwise valid table before that measurement can happen.
    if ((!boundedCells && extent > Math.floor(42 / columns)) || cell.startsWith("$$", at) || cell.startsWith("\\[", at))
      return "A table cell contains display math or inline math too wide for the bounded columns.";
    at = math.end - 1;
  }
  return undefined;
}
const TABLE_STRUCTURE = "A table needs outer pipes, a header, a delimiter row, and at least one body row.";
const tableColumnLimit = (maximum: number) => "Only tables with 2 to " + maximum + " columns are typeset.";
const TABLE_ROW_LENGTHS = "Table row lengths differ; literal pipes in cells must be escaped as \\|, including inside math.";
const TABLE_DELIMITER = "The table delimiter row must contain --- with optional alignment colons in every column.";
const TABLE_DELIMITER_CELL = /^:?-{3,}:?$/;
function tableReason(caption: string | undefined, rows: Array<string[] | undefined>, raw: string): string | undefined {
  const limits = MANUSCRIPT_AUTHOR_TABLE_LIMITS;
  if (rows.length < 3 || rows.some(row => !row)) return TABLE_STRUCTURE;
  const valid = rows as string[][], columns = valid[0].length;
  if (columns < 2 || columns > limits.maxColumns) return tableColumnLimit(limits.maxColumns);
  if (valid.some(row => row.length !== columns)) return TABLE_ROW_LENGTHS;
  if (valid[1].some(cell => !TABLE_DELIMITER_CELL.test(cell))) return TABLE_DELIMITER;
  if (valid.length - 2 > limits.maxBodyRows) return "The table exceeds the 12 body row presentation limit.";
  if ((caption?.length ?? 0) > limits.maxCaptionCharacters || raw.length > limits.maxTableCharacters
    || valid.some((row, index) => index !== 1 && row.some(cell => cell.length > limits.maxCellCharacters)))
    return "The table exceeds the caption, cell, or total text presentation limit.";
  const content = valid.filter((_, index) => index !== 1);
  if (estimatedTableLines(content, columns, caption) > limits.maxEstimatedLines) return "The table exceeds the estimated height presentation limit.";
  return wideCellMath(content, columns);
}
/**
 * Difference (c): the same checks with the length limits apart. A table that is only too long (body rows, total characters,
 * estimated height or a bounded long caption) is set as a longtable*; width/cell/malformed guards remain unchanged.
 */
function longTableShape(caption: string | undefined, rows: Array<string[] | undefined>, raw: string, boundedCells: boolean,
  maxColumns: number): { reason?: string; long: boolean } {
  const limits = MANUSCRIPT_AUTHOR_TABLE_LIMITS;
  if (rows.length < 3 || rows.some(row => !row)) return { reason: TABLE_STRUCTURE, long: false };
  const valid = rows as string[][], columns = valid[0].length;
  if (columns < 2 || columns > maxColumns) return { reason: tableColumnLimit(maxColumns), long: false };
  if (valid.some(row => row.length !== columns)) return { reason: TABLE_ROW_LENGTHS, long: false };
  if (valid[1].some(cell => !TABLE_DELIMITER_CELL.test(cell))) return { reason: TABLE_DELIMITER, long: false };
  if ((caption?.length ?? 0) > limits.maxTableCharacters || valid.some((row, index) => index !== 1 && row.some(cell => cell.length > limits.maxCellCharacters)))
    return { reason: "The table exceeds the caption or cell text presentation limit.", long: false };
  const content = valid.filter((_, index) => index !== 1);
  const wide = wideCellMath(content, columns, boundedCells);
  if (wide) return { reason: wide, long: false };
  // A short wide grid can still use one float with a longer caption. Its
  // total estimated height (caption included) bounds the actual footprint.
  const historicalCaptionLimit = columns <= limits.maxColumns && (caption?.length ?? 0) > limits.maxCaptionCharacters;
  return { long: historicalCaptionLimit || valid.length - 2 > limits.maxBodyRows
    || raw.length > limits.maxTableCharacters || estimatedTableLines(content, columns, caption) > limits.maxEstimatedLines };
}

/** The first line after complete math spans beginning on this prose line. Scan
 * the closing line too, but jump over each span's exact interior; pipe/caption/
 * fence-looking lines there cannot become a new block. No grammar acceptance,
 * content repair or whitespace normalization occurs at this structural layer. */
function closedProseMathEnd(text: string, lines: readonly { text: string; offset: number }[], start: number): number {
  let end = start + 1, cursor = lines[start].offset;
  while (cursor < (lines[end]?.offset ?? text.length)) {
    const span = mathAt(text, cursor);
    if (!span) { cursor++; continue; }
    while (end < lines.length && lines[end].offset < span.end) end++;
    cursor = span.end;
  }
  return end;
}

/** Blank lines delimit table blocks. Optional `Table: caption` must immediately
 * precede the header. Never mine captions, JSON, paths, or topic names for rows.
 * longTables: difference (c); closedMathBlocks: lightweight-only difference (f).
 * All opt-ins default off so the frozen v4 parity path keeps its original behavior. */
export function parseManuscriptBlocks(text: string, longTables = false, closedMathBlocks = false, boundedCells = false, fencedCode = false, adjacentCaptions = false,
  inlineTableMathPipes = false, singleColumn = false): ManuscriptAuthorBlock[] {
  const maxColumns = singleColumn && longTables ? MANUSCRIPT_AUTHOR_TABLE_LIMITS.maxSingleColumnColumns : MANUSCRIPT_AUTHOR_TABLE_LIMITS.maxColumns;
  const lines: Array<{ text: string; raw: string; offset: number }> = [];
  const linePattern = /[^\r\n]*(?:\r\n|\r|\n|$)/g;
  for (const match of text.matchAll(linePattern)) if (match[0]) lines.push({ text: match[0].replace(/[\r\n]+$/, ""), raw: match[0], offset: match.index });
  // Only an isolated caption beside one pipe grid is a binding. A caption
  // between two grids, or captions on both sides, remains complete prose.
  // Fences and closed mathematics own their interiors, including fake grids.
  const captionAt = (at: number): { caption: string; referenceId?: string; label?: string } | undefined => {
    const line = lines[at]?.text ?? "";
    const canonical = /^\s*Table(?: \[([^\]\r\n[]+)\])?:\s*(\S.*)\s*$/.exec(line);
    if (canonical) return { caption: canonical[2].trim(), ...(canonical[1] ? { referenceId: canonical[1] } : {}) };
    const numbered = /^\s*Table\s+(\d+)[.:]\s+(\S.*)\s*$/.exec(line);
    return numbered ? { caption: numbered[2].trim(), label: numbered[1] } : undefined;
  };
  type Grid = { header: number; end: number; candidates: number[]; captionLine?: number };
  const grids = new Map<number, Grid>(), boundStarts = new Map<number, Grid>();
  if (adjacentCaptions) {
    for (let at = 0; at < lines.length;) {
      const fence = /^\s*(`{3,}|~{3,})/.exec(lines[at].text);
      if (fence) {
        const closing = new RegExp(`^\\s*${fence[1][0]}{${fence[1].length},}\\s*$`);
        at++; while (at < lines.length && !closing.test(lines[at].text)) at++; at++; continue;
      }
      if (!lines[at].text.trim().startsWith("|")) { at = closedMathBlocks ? closedProseMathEnd(text, lines, at) : at + 1; continue; }
      let end = at + 1;
      while (end < lines.length && lines[end].text.trim().startsWith("|")) end++;
      const before = at - (lines[at - 1]?.text.trim() === "" ? 2 : 1);
      const after = end + (lines[end]?.text.trim() === "" ? 1 : 0);
      const candidates = [before, after].filter(index => Boolean(captionAt(index)));
      grids.set(at, { header: at, end, candidates }); at = end;
    }
    const uses = new Map<number, number>();
    for (const grid of grids.values()) for (const candidate of grid.candidates) uses.set(candidate, (uses.get(candidate) ?? 0) + 1);
    for (const grid of grids.values()) if (grid.candidates.length === 1 && uses.get(grid.candidates[0]) === 1) {
      grid.captionLine = grid.candidates[0]; boundStarts.set(Math.min(grid.header, grid.captionLine), grid);
    }
  }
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
      const next = Math.min(end + 1, lines.length);
      if (fencedCode) blocks.push({ kind: "fencedCode", text: lines.slice(at, next).map(line => line.raw).join(""),
        startOffset: lines[at].offset, startLine: at + 1, codeLines: lines.slice(at + 1, end).map(line => line.text) });
      else append("literal", at, next);
      at = next; continue;
    }
    const grid = adjacentCaptions ? boundStarts.get(at) ?? grids.get(at) : undefined;
    const captionMatch = adjacentCaptions ? undefined : /^\s*Table(?: \[([^\]\r\n[]+)\])?:\s*(\S.*)\s*$/.exec(lines[at].text);
    const caption: ReturnType<typeof captionAt> = grid?.captionLine !== undefined ? captionAt(grid.captionLine) : captionMatch ? { caption: captionMatch[2].trim(), referenceId: captionMatch[1] } : undefined;
    const header = grid?.header ?? (captionMatch ? at + 1 : at);
    if (!lines[header]?.text.trim().startsWith("|")) {
      const end = closedMathBlocks ? closedProseMathEnd(text, lines, at) : at + 1;
      append("prose", at, end); at = end; continue;
    }
    let end = header + 1;
    while (end < lines.length && lines[end].text.trim() && !(fencedCode && /^\s*(`{3,}|~{3,})/.test(lines[end].text))
      && !(adjacentCaptions && captionAt(end))) end++;
    const rowEnd = end;
    if (grid?.captionLine !== undefined && grid.captionLine > header) end = grid.captionLine + 1;
    const raw = lines.slice(at, end).map(line => line.raw).join(""), gridLines = lines.slice(header, rowEnd), rows = gridLines.map(line => pipeCells(line.text));
    // A valid separator establishes the width. Leave each already-fitting row
    // intact and accept a recovery only when it restores that exact width.
    const separator = rows[1];
    if (inlineTableMathPipes && separator && separator.length >= 2 && separator.length <= maxColumns
      && separator.every(cell => TABLE_DELIMITER_CELL.test(cell))) {
      const maximumRowCharacters = separator.length * MANUSCRIPT_AUTHOR_TABLE_LIMITS.maxCellCharacters;
      for (const [index, row] of rows.entries()) {
        if (!row || row.length <= separator.length) continue;
        // Bound the physical row before looking for spans. Trimmed cell
        // lengths do not account for padding between fragments.
        const sourceRow = gridLines[index].text;
        if (sourceRow.length > MANUSCRIPT_AUTHOR_TABLE_LIMITS.maxTableCharacters || !sourceRow.includes("\\(")) continue;
        // Combining fragments adds each recovered pipe to the cell text.
        const minimumRowCharacters = row.reduce((sum, cell) => sum + cell.length, row.length - separator.length);
        if (minimumRowCharacters > maximumRowCharacters) continue;
        const recovered = pipeCells(sourceRow, true);
        if (recovered?.length === separator.length) rows[index] = recovered;
      }
    }
    const shape = at > 0 && lines[at - 1].text.trim() ? { reason: "A table block must be separated from preceding prose by a blank line.", long: false }
      : longTables ? longTableShape(caption?.caption, rows, raw, boundedCells, maxColumns) : { reason: tableReason(caption?.caption, rows, raw), long: false };
    const ambiguity = adjacentCaptions && grid?.candidates.length && grid.captionLine === undefined
      ? "Ambiguous adjacent table captions were retained as original prose; no caption binding was inferred." : undefined;
    if (shape.reason) append("literal", at, end, ambiguity ? `${ambiguity} ${shape.reason}` : shape.reason, caption?.referenceId);
    else {
      const valid = rows as string[][];
      blocks.push({ kind: "table", text: raw, startOffset: lines[at].offset, startLine: at + 1,
        ...(caption ? { caption: caption.caption, ...(caption.label ? { captionLabel: caption.label } : {}) } : {}), ...(caption?.referenceId ? { referenceId: caption.referenceId } : {}),
        ...(ambiguity ? { reason: ambiguity } : {}), headers: valid[0], rows: valid.slice(2),
        alignments: valid[1].map(cell => cell.startsWith(":") && cell.endsWith(":") ? "center" : cell.endsWith(":") ? "right" : "left"), long: shape.long });
    }
    at = end;
  }
  return blocks;
}

interface ManuscriptBibliographyIndex { labels: ReadonlyMap<string, string>; duplicateIds: string[] }
/** IDs never become TeX names: all bibliography labels are local ordinals. A
 * duplicate ID is ambiguous, so neither entry is chosen as its citation target. */
function indexManuscriptBibliography(value: unknown): ManuscriptBibliographyIndex {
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
function manuscriptCitationOccurrences(text: string, bibliography: ManuscriptBibliographyIndex): ManuscriptCitationOccurrence[] {
  const output: ManuscriptCitationOccurrence[] = [];
  for (let at = 0; at < text.length; at++) {
    const math = mathAt(text, at); if (math) { at = math.end - 1; continue; }
    if (text.startsWith("[@", at) && !escaped(text, at)) {
      const end = text.indexOf("]", at + 2), id = end >= 0 ? text.slice(at + 2, end) : "";
      if (id && !/[\r\n[\]]/.test(id)) { output.push({ offset: at, id, resolved: bibliography.labels.has(id) }); at = end; }
    }
  }
  return output;
}

function renderManuscriptAuthorProse(text: string, literal: (value: string) => string, bibliography: ManuscriptBibliographyIndex, displays = true, differences?: Readonly<ManuscriptDifferences>, cellMath = false, diagnostics?: ManuscriptMathDiagnostics): string {
  if (differences?.inlineMarkup) return renderManuscriptProse(text, literal, displays, differences, cellMath, bibliography, diagnostics);
  const tokens = manuscriptCitationOccurrences(text, bibliography);
  const output: string[] = []; let start = 0;
  for (const token of tokens) {
    output.push(renderManuscriptProse(text.slice(start, token.offset), literal, displays, differences, cellMath, undefined, diagnostics));
    output.push(token.resolved ? `\\cite{${bibliography.labels.get(token.id)!}}` : literal(`[@${token.id}]`));
    start = token.offset + token.id.length + 3;
  }
  output.push(renderManuscriptProse(text.slice(start), literal, displays, differences, cellMath, undefined, diagnostics));
  return output.join("");
}

/** The ids of tables that bind an existing figureTableReferences entry: declared once in a rendered table, listed once there. */
function renderedTableReferenceIds(value: Record<string, unknown>, longTables: boolean, closedMathBlocks = false, boundedCells = false, fencedCode = false,
  adjacentCaptions = false, inlineTableMathPipes = false, singleColumn = false): string[] {
  const declarations: Array<{ id: string; rendered: boolean }> = [];
  if (Array.isArray(value.sections)) value.sections.forEach((section: unknown) => {
    if (!record(section) || typeof section.text !== "string") return;
    for (const block of parseManuscriptBlocks(section.text, longTables, closedMathBlocks, boundedCells, fencedCode, adjacentCaptions, inlineTableMathPipes, singleColumn)) if (block.referenceId) declarations.push({ id: block.referenceId, rendered: block.kind === "table" });
  });
  const rendered: string[] = [];
  for (const id of new Set(declarations.map(item => item.id))) {
    const declared = declarations.filter(item => item.id === id);
    const references = Array.isArray(value.figureTableReferences) ? value.figureTableReferences.filter(item => record(item) && item.id === id) : [];
    if (declared.length === 1 && declared[0].rendered && references.length === 1) rendered.push(id);
  }
  return rendered;
}

// ---- server/src/v4/manuscriptArticlePresentation.ts:36-190 ----

const AUTHOR_FIELDS = ["id", "name", "affiliation", "address", "email", "orcid", "fund"] as const;

/** The author snapshot as the article shows it: at most 50 complete profiles of text fields (as the task's snapshot is kept). */
export function manuscriptAuthorSnapshot(value: unknown): ManuscriptAuthor[] {
  if (!Array.isArray(value) || value.length > 50 || value.some(author => !record(author)
    || AUTHOR_FIELDS.some(key => typeof author[key] !== "string" || (author[key] as string).length > (key === "id" ? 160 : 2000))))
    throw new TypeError("Manuscript presentation requires at most 50 saved, complete author profiles.");
  return value.map(author => Object.fromEntries(AUTHOR_FIELDS.map(key => [key, author[key]])) as unknown as ManuscriptAuthor);
}

function templateAuthorField(value: string, funding: boolean): boolean {
  return /^[Xx]{3,}$/.test(value) || (funding && /^Thanks\s+for\s+[Xx]{3,}[.!]?$/i.test(value));
}

/** A display-only copy of the saved snapshot. Only complete, unambiguous
 * template markers of optional fields are omitted; names and mixed real text
 * remain literal. Nothing here repairs an identity or rewrites stored bytes. */
function manuscriptDisplayAuthors(snapshot: ManuscriptAuthor[], placeholders: boolean, diagnostics?: ManuscriptMathDiagnostics): ManuscriptAuthor[] {
  if (!placeholders) return snapshot;
  const optional = ["affiliation", "address", "email", "orcid", "fund"] as const;
  return snapshot.map((author, index) => {
    if (isBuiltinAuthorExample(author)) return { ...author };
    const display = { ...author };
    for (const field of optional) {
      const value = author[field].trim();
      const templateAddress = field === "address" && /^[Xx]{3,}(?:\s*[,，]\s*[Xx]{3,})+$/.test(value);
      const templateEmail = field === "email" && /^xx$/i.test(value);
      if (templateAuthorField(value, field === "fund") || templateAddress || templateEmail) {
        display[field] = "";
        if (diagnostics) (diagnostics.omittedAuthorFields ??= []).push(`author ${index + 1}: ${field}`);
      }
    }
    return display;
  });
}

const authorDisplayValue = (source: string) => source.replace(/\s+/gu, " ").trim();

/** A standalone byline may repeat the saved profile before the first authored
 * heading. Remove the compact form only when the entire block matches. The
 * labeled form may precede prose, which stays in its authored order. */
function withoutRepeatedAuthorProfile(lines: readonly string[], snapshot: readonly ManuscriptAuthor[]): string | undefined {
  const start = lines.findIndex(line => Boolean(line.trim()));
  if (start < 0 || /^\s/u.test(lines[start])) return undefined;
  const boldName = /^\*\*(.+)\*\*\s*$/.exec(lines[start]);
  const name = authorDisplayValue(boldName?.[1] ?? lines[start]);
  const matches = snapshot.filter(author => authorDisplayValue(author.name) === name);
  if (matches.length !== 1) return undefined;
  const author = matches[0];

  if (boldName) {
    const compact = [
      [author.affiliation, author.address].map(authorDisplayValue).filter(Boolean).join(" · "),
      [author.email.trim() && `Email ${authorDisplayValue(author.email)}`,
        author.orcid.trim() && `ORCID ${authorDisplayValue(author.orcid)}`].filter(Boolean).join(" · "),
    ].filter(Boolean);
    const rows = lines.slice(start + 1).filter(line => Boolean(line.trim()));
    if (compact.length && rows.length === compact.length
      && rows.every((line, index) => !/^\s/u.test(line) && authorDisplayValue(line) === compact[index])) return "";
    return undefined;
  }

  const fields = new Set<string>();
  let end = start + 1;
  for (; end < lines.length; end++) {
    if (!lines[end].trim()) continue;
    const row = /^(Affiliation|Address|Email|ORCID)[ \t]*:[ \t]*(.*)$/i.exec(lines[end]);
    if (!row) break;
    const field = row[1].toLowerCase() as "affiliation" | "address" | "email" | "orcid";
    const value = authorDisplayValue(row[2]);
    if (!value || fields.has(field) || authorDisplayValue(author[field]) !== value) return undefined;
    fields.add(field);
  }
  return fields.size ? lines.slice(end).join("\n") : undefined;
}

function strings(value: unknown): string[] { return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && Boolean(item.trim())) : []; }

/** Bibliography providers sometimes retain a simple inline MathML row in a
 * title. Interpret only row grouping and literal token leaves. Unknown tags,
 * attributes, entities or malformed structure keep the complete original text.
 * This never evaluates XML, resolves entities, fetches URLs or emits raw TeX. */
export function normalizeSimpleMathMlForDisplay(value: string): string {
  return value.replace(/<math(?:\s+display=(?:"inline"|'inline')|\s+xmlns=(?:"http:\/\/www\.w3\.org\/1998\/Math\/MathML"|'http:\/\/www\.w3\.org\/1998\/Math\/MathML'))*\s*>([\s\S]*?)<\/math>/g, (original, inner: string) => {
    let offset = 0;
    const decode = (text: string): string | undefined => {
      const entities: Record<string, string> = { amp: "&", lt: "<", gt: ">", plus: "+", minus: "-", times: "×" };
      let valid = true;
      const decoded = text.replace(/&([^;]*);/g, (raw, entity: string) => {
        if (Object.hasOwn(entities, entity)) return entities[entity];
        valid = false; return raw;
      });
      return valid && !decoded.includes("&") ? decoded : undefined;
    };
    const children = (nested: boolean, depth: number): string | undefined => {
      if (depth > 16) return undefined;
      let output = "";
      while (offset < inner.length) {
        const whitespace = /^\s+/.exec(inner.slice(offset)); if (whitespace) offset += whitespace[0].length;
        if (nested && inner.startsWith("</mrow>", offset)) { offset += 7; return output; }
        if (offset === inner.length) break;
        if (inner.startsWith("<mrow>", offset)) {
          offset += 6; const row = children(true, depth + 1); if (row === undefined) return undefined; output += row; continue;
        }
        const leaf = /^<(mn|mi|mo|mtext)>([^<>]*)<\/\1>/.exec(inner.slice(offset));
        if (!leaf) return undefined;
        const text = decode(leaf[2]);
        if (text === undefined || !text || (leaf[1] === "mn" && !/^[0-9.,]+$/.test(text))
          || (leaf[1] === "mi" && !/^[\p{L}\p{N}]+$/u.test(text))) return undefined;
        output += text; offset += leaf[0].length;
      }
      return nested ? undefined : output;
    };
    const result = children(false, 0);
    return result && offset === inner.length ? result : original;
  });
}

/** The fields the article needs: a non-empty title, an abstract, sections of heading and text, bibliography entries of text. */
export function isManuscriptArticleContent(value: unknown): value is Record<string, unknown> & {
  title: string; abstract: string; sections: Array<{ heading: string; text: string; level?: unknown }>;
  bibliography: Array<{ citation: string }>;
} {
  return record(value) && typeof value.title === "string" && Boolean(value.title.trim())
    && typeof value.abstract === "string" && Array.isArray(value.sections)
    && value.sections.every(section => record(section) && typeof section.heading === "string" && typeof section.text === "string")
    && Array.isArray(value.bibliography) && value.bibliography.every(item => record(item) && typeof item.citation === "string");
}

/**
 * The TeX of the article: the manuscript's own fields only (title, abstract, sections, bibliography, and in the v4 shape
 * limitations and figure or table references), the authors of the given snapshot, and the given figures, which must be
 * local copies named figure-<sha256>.png or .jpg. Nothing is read from disk, fetched or changed here.
 */
export function manuscriptArticleTex(value: unknown, authors: readonly ManuscriptAuthor[] = [], figures: readonly ManuscriptArticleFigure[] = [],
  differences: Readonly<ManuscriptDifferences> = LIGHTWEIGHT_DIFFERENCES, diagnostics?: ManuscriptMathDiagnostics): string {
  if (!isManuscriptArticleContent(value)) throw new TypeError("The manuscript does not have the fields of a manuscript article (title, abstract, sections, bibliography).");
  // (a) The reading renderer's literal, or the original's escape.
  const text = differences.text ? literalText : escapeManuscriptText;
  const bibliography = indexManuscriptBibliography(value.bibliography);
  const authoredTableReferences = new Set(renderedTableReferenceIds(value, differences.longTables, differences.closedMathBlocks,
    differences.boundedMath, differences.fencedCode, differences.adjacentTableCaptions, differences.inlineTableMathPipes, differences.singleColumn));
  // Section headings, titles and captions are non-long TeX arguments. Source
  // newlines display as spaces there without changing any saved author string.
  const prose = (source: string, displays = true, literal = text) => renderManuscriptAuthorProse(displays ? source : source.replace(/[\r\n]+/g, " "), literal, bibliography, displays, differences, false, diagnostics);
  // (a) revtex4-2 sets a \section title in capitals (\MakeTextUppercase): in a heading the runs set apart keep their case.
  const headingText = differences.text ? caseProtectedLiteralText : escapeManuscriptText;
  const cellLine = (source: string) => renderManuscriptAuthorProse(source, literal => {
    // Narrow paragraph columns also break long plain tokens, without inserting
    // or deleting characters. Math remains under the existing safe math parser.
    if (differences.inlineMarkup) return literal.split(/(\s+)/u).map(token =>
      [...token].length <= 16 || /^\s+$/u.test(token) ? text(token) : breakableMathLiteral(token, text)).join("");
    // The historical flag path retains its exact all-stream break positions.
    return [...literal].reduce<string[][]>((runs, character) => {
      if (runs.at(-1)!.length === 8) runs.push([]);
      runs.at(-1)!.push(character); return runs;
    }, [[]]).map(run => text(run.join(""))).join("\\allowbreak{}");
  }, bibliography, false, differences, true, diagnostics);
  // (d) A cell's lines (<br>) as in the reading renderer, broken as the column is aligned.
  const cellText = (source: string, alignment: ManuscriptTableAlignment) => differences.cellBreaks ? tableCellLines(source).map(cellLine).join(tableCellLineBreak(alignment)) : cellLine(source);
  // REVTeX frontmatter arguments are inline/non-long. Preserve the saved snapshot
  // but display submitted whitespace as spaces rather than executable paragraphs.
  const authorText = (source: string) => text(authorDisplayValue(source));
  const snapshot = manuscriptDisplayAuthors(manuscriptAuthorSnapshot(authors), Boolean(differences.authorPlaceholders), diagnostics);
  const visibleAuthors = snapshot.filter(author => ["name", "affiliation", "address", "email", "orcid"].some(field => author[field as keyof ManuscriptAuthor].trim()));
  const useInlineOrcid = differences.scholarlyFrontmatter && differences.inlineOrcid;
  const orcidUrls = new Map<ManuscriptAuthor, string>();
  if (useInlineOrcid) for (const [index, author] of snapshot.entries()) {
    if (!author.name.trim() || !author.orcid.trim()) continue;
    const url = authorOrcidUrl(author.orcid);
    if (url) orcidUrls.set(author, url);
    else if (diagnostics) (diagnostics.presentationWarnings ??= []).push(
      `An invalid ORCID iD for author ${index + 1} was omitted from this presentation. The saved author snapshot is unchanged.`);
  }
  if (orcidUrls.size && diagnostics) diagnostics.usesOrcidIcon = true;
  const { singleColumn } = differences;
  const equationPreamble = differences.boundedMath
    ? singleColumn ? SINGLE_COLUMN_MANUSCRIPT_EQUATION_PREAMBLE
      : differences.inFlowWideMath ? IN_FLOW_MANUSCRIPT_EQUATION_PREAMBLE : BOUNDED_MANUSCRIPT_EQUATION_PREAMBLE
    : singleColumn ? [...MANUSCRIPT_EQUATION_PREAMBLE.slice(0, 2), "\\newcommand{\\APManuscriptEquation}[3]{\\par\\APManuscriptEquationBody{#1}{#2}{#3}}"]
      : MANUSCRIPT_EQUATION_PREAMBLE;
  const floatSuffix = singleColumn ? "" : "*";
  const lines = [
    "% APS REVTeX 4.2, " + (singleColumn ? "single-column manuscript layout" : "Physical Review D reprint layout") + ". No acceptance or submission is implied.",
    "\\documentclass[aps,prd," + (singleColumn ? "onecolumn,10pt,tightenlines" : "reprint") + ",superscriptaddress,amsmath,amssymb,nofootinbib]{revtex4-2}",
    "\\usepackage{graphicx}", "\\usepackage{booktabs}",
    ...(differences.longTables ? ["\\usepackage{longtable}"] : []),
    "\\usepackage{fontspec}",
    "\\setmainfont{Latin Modern Roman}",
    "\\IfFontExistsTF{Microsoft YaHei}{\\newfontfamily\\APManuscriptCJK{Microsoft YaHei}}{\\IfFontExistsTF{Noto Serif CJK SC}{\\newfontfamily\\APManuscriptCJK{Noto Serif CJK SC}}{\\newcommand{\\APManuscriptCJK}{\\normalfont}}}",
    ...(differences.text ? TEXT_FALLBACK_FONTS : []),
    "\\setlength{\\emergencystretch}{1em}",
    // Allow TeX to break ordinary inline mathematics at its native operators
    // and give a little finite stretch before a math span in single-column
    // prose. The canceling glue leaves uninterrupted spacing unchanged.
    // The measured display-promotion and fallback bounds stay in effect.
    ...equationPreamble.map(line => differences.softLineBreaks
      ? line.replace("\\hfil\\penalty500\\hfilneg\\usebox{\\APManuscriptEquationBox}", singleColumn
        ? "\\hskip0pt plus 2em\\penalty500\\hskip0pt plus -2em$#1$"
        : "\\penalty500\\relax\\usebox{\\APManuscriptEquationBox}")
        .replace("\\newcommand{\\APManuscriptInlineMath}[2]", "\\newcommand{\\APManuscriptInlineMath}[3]")
        .replace("\\allowbreak{}\\fi}", "#3\\fi}")
      : line),
    ...(orcidUrls.size ? ORCID_LINK_PREAMBLE : []),
    "\\begin{document}", `\\title{${prose(value.title, false)}}`,
  ];
  for (const author of visibleAuthors) {
    if (!author.name.trim()) continue;
    const orcidUrl = orcidUrls.get(author);
    lines.push(`\\author{${authorText(author.name)}${orcidUrl ? `\\APAuthorOrcid{${orcidUrl}}` : ""}}`);
    // Ordinary author footnotes use the literal text line-break rules, without
    // URL-specific formatting or executing any part of a submitted address.
    if (author.email.trim()) lines.push(`\\thanks{Email: ${authorText(author.email)}}`);
    if (!useInlineOrcid && author.orcid.trim()) lines.push(differences.scholarlyFrontmatter && /^\d{4}-\d{4}-\d{4}-[\dXx]{4}$/.test(author.orcid.trim())
      ? `\\thanks{ORCID:~\\mbox{${authorText(author.orcid)}}}` : `\\thanks{ORCID: ${authorText(author.orcid)}}`);
    const affiliation = [author.affiliation, author.address].filter(field => field.trim()).join(", ");
    if (affiliation) lines.push(`\\affiliation{${authorText(affiliation)}}`);
    else lines.push("\\noaffiliation");
  }
  lines.push("\\begin{abstract}", prose(value.abstract, false), "\\end{abstract}", "\\maketitle", "\\raggedbottom");
  if (!differences.scholarlyFrontmatter) lines.push("{\\footnotesize\\itshape Manuscript draft. Publication readiness has not been established.\\par}");
  for (const author of visibleAuthors.filter(item => !item.name.trim())) {
    const details = [author.affiliation, author.address, author.email, author.orcid ? `ORCID: ${author.orcid}` : ""].filter(field => field.trim());
    if (differences.scholarlyFrontmatter) {
      if (diagnostics) (diagnostics.presentationWarnings ??= []).push("Saved author details without a name were retained in the author snapshot and not inserted into the manuscript body; no identity was inferred.");
    } else lines.push(`{\\footnotesize Saved author details (name not supplied): ${text(details.join("; "))}\\par}`);
  }
  const embedded = figures.filter(figure => figure.status === "embedded");
  for (const figure of embedded) if (!figure.fileName || !/^figure-[a-f0-9]{64}\.(?:png|jpg)$/.test(figure.fileName))
    throw new TypeError("Only locally named verified figure assets can be typeset.");
  const figureLines = embedded.flatMap((figure, index) => {
    // REVTeX already supplies this ordinal. Leave different authored
    // ordinals and number-bearing prose alone rather than relabeling them.
    const prefix = differences.authoredHeadingNumbers
      ? /^(?:Figure|Fig\.)[ \t]+(\d+)[.:][ \t]+(?=\S)/i.exec(figure.caption) : null;
    const caption = prefix?.[1] === String(index + 1) ? figure.caption.slice(prefix[0].length) : figure.caption;
    return [
      `\\begin{figure${floatSuffix}}[tp]`, "\\centering",
      `\\includegraphics[width=0.70\\textwidth,height=0.42\\textheight,keepaspectratio]{${figure.fileName}}`,
      `\\caption{${prose(caption, false)}${figure.reviewRole === "illustration_only" ? " \\textit{Recorded illustration; image-level scientific verification is not established.}" : ""}}`,
      `\\label{recorded-figure-${index + 1}}`, `\\end{figure${floatSuffix}}`,
    ];
  });
  let figuresPlaced = false;
  let tableCount = 0;
  const authoredBibliographyLabels = differences.text && value.bibliography.some(entry => "displayLabel" in entry
    && typeof entry.displayLabel === "string" && /^\d+$/.test(entry.displayLabel));
  const bibliographyLines = (): string[] => value.bibliography.length ? [`\\begin{thebibliography}{${value.bibliography.length}}`,
    "\\setlength{\\itemsep}{0.2em}", "\\setlength{\\parskip}{0pt}",
    ...value.bibliography.map((entry, index) => {
      // Only authored numeric display labels enter the optional TeX argument;
      // internal citation keys remain local safe ordinals, including all-off.
      const authored = "displayLabel" in entry && typeof entry.displayLabel === "string" && /^\d+$/.test(entry.displayLabel)
        ? entry.displayLabel : String(index + 1);
      const label = authoredBibliographyLabels ? `[${authored}]` : "";
      return `\\bibitem${label}{reference-${index + 1}} ${renderManuscriptProse(normalizeSimpleMathMlForDisplay(entry.citation).replace(/[\r\n]+/g, " "), text, false, differences, false, undefined, diagnostics)}`;
    }), "\\end{thebibliography}"] : [];
  const suppliedPlacement = differences.headingLevels && value.bibliography.length > 0 && record(value.bibliographyPlacement) ? value.bibliographyPlacement : undefined;
  const referenceNoteSections = value.sections.map((section, index) => ({ section, index }))
    .filter(({ section }) => "referenceNotes" in section && section.referenceNotes === true);
  const placement = suppliedPlacement && Number.isSafeInteger(suppliedPlacement.sectionIndex) && typeof suppliedPlacement.sectionIndex === "number"
    && suppliedPlacement.sectionIndex >= 0 && suppliedPlacement.sectionIndex <= value.sections.length && typeof suppliedPlacement.heading === "string"
    && /^(?:references|bibliography|参考文献)(?:$|\s+(?:and|with)\s+\S|\s*[:：（(])/.test(suppliedPlacement.heading.toLowerCase())
    && referenceNoteSections.length <= 1 && (!referenceNoteSections.length
      || referenceNoteSections[0].index === suppliedPlacement.sectionIndex && referenceNoteSections[0].section.heading === suppliedPlacement.heading)
    ? { sectionIndex: suppliedPlacement.sectionIndex, heading: suppliedPlacement.heading } : undefined;
  if (differences.headingLevels && (suppliedPlacement && !placement || referenceNoteSections.length > 1) && diagnostics)
    (diagnostics.presentationWarnings ??= []).push("Ambiguous authored reference position was not inferred; the complete bibliography remains at the end.");
  let bibliographyPlaced = false;
  let pendingFloats = false;
  const placeBibliography = (heading?: string) => {
    // APS REVTeX uses a divider without a title. Supply the visible heading
    // locally, or suppress the divider when the authored notes already have it.
    const headingLines = heading ? [
      `\\renewcommand{\\refname}{${prose(heading, false, headingText)}}`,
      "\\renewcommand{\\bibsection}{\\section*{\\refname}}",
    ] : ["\\let\\bibsection\\relax"];
    lines.push("\\begingroup", ...headingLines, ...bibliographyLines(), "\\endgroup");
    bibliographyPlaced = true;
  };
  for (const [index, section] of value.sections.entries()) {
    const referenceNotesHere = placement?.sectionIndex === index && "referenceNotes" in section && section.referenceNotes === true
      && section.heading === placement.heading;
    if (placement?.sectionIndex === index && !referenceNotesHere) {
      placeBibliography(placement.heading);
    }
    if (!figuresPlaced && index > 1 && /results|endpoint|thermodynamic|conclusion|discussion|position|limitation/i.test(section.heading)) {
      lines.push(...figureLines); figuresPlaced = true;
      pendingFloats ||= figureLines.length > 0;
    }
    // (b) A subsection or subsubsection by the section's level.
    const command = differences.headingLevels && section.level === 2 ? "subsection" : differences.headingLevels && section.level === 3 ? "subsubsection" : "section";
    // Preserve an explicit ordinal and the complete authored title, rather
    // than stripping a number that may carry meaning or numbering it twice.
    const headingOrdinalText = section.heading.trim().replace(/^(\*{1,2})(\S[\s\S]*\S)\1$/, "$2");
    const authoredOrdinal = differences.authoredHeadingNumbers && (/^(?:\d+[.)]|\d+(?:\.\d+)+(?:[.)])?|[IVXLCDM]+[.)]|[A-Z][.)]|(?:[A-Za-z]|[IVXLCDM]+)(?:\.\d+)+(?:[.)])?)\s+\S/.test(headingOrdinalText)
      || /^Appendix\s+(?:[A-Z]|[IVXLCDM]+|\d+)[.:)]\s+\S/.test(headingOrdinalText)
      || /^Appendix\s+(?:[A-Za-z]|[IVXLCDM]+|\d+)(?:\.\d+)+(?:[.:)])?\s+\S/.test(headingOrdinalText));
    // These are authored notes retained while this same reference block's
    // entries became the bibliography, not an additional numbered chapter.
    const referenceNotes = differences.headingLevels && value.bibliography.length > 0
      && "referenceNotes" in section && section.referenceNotes === true;
    if (!(differences.scholarlyFrontmatter && "omitHeading" in section && section.omitHeading === true)) {
      lines.push(`\\${command}${authoredOrdinal || referenceNotes ? "*" : ""}{${prose(section.heading, false, headingText)}}`);
    }
    for (const block of parseManuscriptBlocks(section.text, differences.longTables, differences.closedMathBlocks, differences.boundedMath,
      differences.fencedCode, differences.adjacentTableCaptions, differences.inlineTableMathPipes, singleColumn)) {
      if (block.kind === "fencedCode") { lines.push(literalCodeBlock(block.codeLines, text)); continue; }
      if (block.reason?.startsWith("Ambiguous adjacent") && diagnostics && differences.adjacentTableCaptions) (diagnostics.presentationWarnings ??= []).push(block.reason);
      if (block.kind === "literal" && singleColumn && diagnostics
        && block.reason?.endsWith(tableColumnLimit(MANUSCRIPT_AUTHOR_TABLE_LIMITS.maxSingleColumnColumns)))
        (diagnostics.presentationWarnings ??= []).push("A table outside the supported column count was retained as literal source. " + tableColumnLimit(MANUSCRIPT_AUTHOR_TABLE_LIMITS.maxSingleColumnColumns));
      if (block.kind !== "table") {
        lines.push(`${block.kind === "literal" ? text(block.text) : prose(block.text)}\\par`); continue;
      }
      tableCount++;
      const columns = block.headers.length;
      const compact = columns > MANUSCRIPT_AUTHOR_TABLE_LIMITS.maxColumns;
      const compactStyle = ["\\small", "\\setlength{\\tabcolsep}{3pt}"];
      const share = `\\dimexpr(\\textwidth-${2 * (columns - 1)}\\tabcolsep)/${columns}\\relax`;
      const width = `p{${share}}`;
      const row = (cells: string[]) => cells.map((cell, column) => {
        const alignment = block.alignments[column] === "center" ? "\\centering" : block.alignments[column] === "right" ? "\\raggedleft" : "\\raggedright";
        return `${alignment} ${cellText(cell, block.alignments[column])}`;
      }).join(" & ") + " \\tabularnewline";
      if (block.long) {
        // (c) Too long for one float: repeat the table header across pages. Only the historical two-column layout needs a grid switch.
        // revtex4-2 patches the longtable and array packages and does not know TeX Live 2026's versions ("Patching
        // unrecognized longtable package"): a p column in a longtable then fails ("Incomplete \iffalse"), measured. So each
        // cell is a top-aligned \parbox of the same width in an l column; a row is never split across pages.
        const longRow = (cells: string[]) => cells.map((cell, column) => {
          const alignment = block.alignments[column] === "center" ? "\\centering" : block.alignments[column] === "right" ? "\\raggedleft" : "\\raggedright";
          return `\\parbox[t]{${share}}{${alignment}\\strut ${cellText(cell, block.alignments[column])}\\strut}`;
        }).join(" & ") + " \\tabularnewline";
        const head = ["\\toprule", longRow(block.headers), "\\midrule"];
        // Drain earlier floats before a single-column table can start. A
        // queued figure may otherwise appear above the continuation rows.
        if (singleColumn && pendingFloats) {
          lines.push("\\FloatBarrier");
          pendingFloats = false;
        }
        const grouped = compact || Boolean(block.captionLabel);
        if (grouped) lines.push("\\begingroup");
        if (compact) lines.push(...compactStyle);
        if (block.captionLabel) lines.push(`\\renewcommand{\\thetable}{${block.captionLabel}}`);
        lines.push(`\\begin{longtable${floatSuffix}}{@{}${"l".repeat(columns)}@{}}`,
          ...(block.caption ? [`\\caption{${prose(block.caption, false)}}\\label{authored-table-${tableCount}}\\tabularnewline`] : []),
          ...head, "\\endfirsthead", ...head, "\\endhead", "\\bottomrule", "\\endlastfoot", ...block.rows.map(longRow), `\\end{longtable${floatSuffix}}`, ...(grouped ? ["\\endgroup"] : []));
        continue;
      }
      // Keep floats in the existing grid and compact only the extra columns.
      // The complete table is never resized as a box.
      pendingFloats = true;
      lines.push(`\\begin{table${floatSuffix}}[tp]`, "\\centering", ...(compact ? compactStyle : ["\\normalsize"]));
      // A table float is already a local group. Do not leak spacing into
      // authored mathematics, paragraphs, longtable grid switches or fonts.
      if (differences.spacedTableRows) lines.push("\\renewcommand{\\arraystretch}{1.15}");
      if (block.captionLabel) lines.push(`\\renewcommand{\\thetable}{${block.captionLabel}}`);
      if (block.caption) lines.push(`\\caption{${prose(block.caption, false)}}`, `\\label{authored-table-${tableCount}}`);
      lines.push(`\\begin{tabular}{@{}${width.repeat(columns)}@{}}`, "\\toprule", row(block.headers), "\\midrule",
        ...block.rows.map(row), "\\bottomrule", "\\end{tabular}", `\\end{table${floatSuffix}}`);
    }
    if (referenceNotesHere) placeBibliography();
  }
  if (!figuresPlaced) lines.push(...figureLines);
  const limitations = strings(value.limitations);
  if (limitations.length) lines.push("\\section*{Recorded limitations}", ...limitations.map(item => `${prose(item)}\\par`));
  const funding = snapshot.filter(author => author.fund.trim());
  if (funding.length) lines.push("\\begin{acknowledgments}", ...funding.map(author => `${author.name.trim() ? `${text(author.name)}: ` : ""}${text(author.fund)}\\par`), "\\end{acknowledgments}");
  const references = Array.isArray(value.figureTableReferences) ? value.figureTableReferences.filter(item => record(item) && typeof item.caption === "string"
    && !embedded.some(figure => figure.referenceId === item.id) && !authoredTableReferences.has(String(item.id))) : [];
  if (references.length) lines.push("\\section*{Referenced material not embedded}",
    "{\\small The following recorded material is not embedded in this PDF; captions alone do not constitute figures or tables.\\par}",
    ...references.map(item => `{\\small ${prose(String(item.caption))}\\par}`));
  if (!bibliographyPlaced && placement) placeBibliography(placement.heading);
  if (!bibliographyPlaced) {
    if (differences.headingLevels && value.bibliography.length) placeBibliography("References");
    else lines.push(...bibliographyLines());
  }
  lines.push("\\end{document}", "");
  if (lines.includes("\\FloatBarrier")) lines.splice(lines.indexOf("\\begin{document}"), 0,
    "\\IfFileExists{placeins.sty}{\\usepackage{placeins}}{\\providecommand{\\FloatBarrier}{\\clearpage}}");
  if (differences.boundedMath && lines.some(line => line.includes("\\APManuscriptCellMath{"))) {
    // A table cell cannot contain a promoted display or a new float. Measure
    // against its own paragraph width, keep normal-size math when it fits,
    // otherwise show the complete escaped source with discretionary breaks.
    lines.splice(lines.indexOf("\\begin{document}"), 0,
      differences.wrappedCellMath ? WRAPPED_MANUSCRIPT_CELL_PREAMBLE
        : "\\newcommand{\\APManuscriptCellMath}[2]{\\begingroup\\sbox{\\APManuscriptEquationBox}{$#1$}\\ifdim\\wd\\APManuscriptEquationBox>0.95\\linewidth #2\\else\\usebox{\\APManuscriptEquationBox}\\fi\\endgroup}");
  }
  // Load the installed script font only for an accepted, executable font
  // control. Complete lexical controls distinguish a row-break slash from a
  // command; escaped prose/code/rejected math cannot activate this package.
  if (differences.safeMathWrappers && lines.slice(lines.indexOf("\\begin{document}") + 1)
    .some(line => [...line.matchAll(/\\(?:[A-Za-z@]+|[\s\S])/g)].some(match => match[0] === "\\mathscr")))
    lines.splice(lines.indexOf("\\begin{document}"), 0, "\\usepackage{mathrsfs}");
  // A tag is valid in the real equation*, not in the inline math hbox used
  // solely to measure formula width. Neutralize tag/tag* only inside that
  // hbox's group; the authored body/number and actual display remain unchanged.
  // Inspect already-rendered document tokens, not raw source: fenced code,
  // rejected math and prose tags are escaped and cannot enable this branch.
  // Without an executable authored tag, retain the exact old preamble bytes.
  if (differences.boundedMath && lines.slice(lines.indexOf("\\begin{document}") + 1).some(line => /\\tag\b/.test(line))) {
    const at = lines.findIndex(line => line.startsWith("\\newcommand{\\APManuscriptEquation}[4]"));
    lines.splice(at, 1, "\\makeatletter",
      "\\newcommand{\\APManuscriptMeasurementTag}{\\@ifstar\\@gobble\\@gobble}", "\\makeatother",
      lines[at].replace("\\sbox{\\APManuscriptEquationBox}{$\\displaystyle #2$}",
        "\\sbox{\\APManuscriptEquationBox}{\\let\\tag\\APManuscriptMeasurementTag$\\displaystyle #2$}"));
    if (lines.some(line => line.includes("\n\\APManuscriptWrappedEquation{")))
      lines.splice(lines.indexOf("\\begin{document}"), 0, WRAPPED_TAGGED_DISPLAY);
  }
  if (differences.mathFallbackDiagnostics) {
    // Mark only the branch that actually displays literal math. Merely
    // defining a fallback macro or measuring a fitting formula emits nothing.
    // Keep the historical preamble bytes exact when the new opt-in is off.
    for (let at = 0; at < lines.indexOf("\\begin{document}"); at++) {
      lines[at] = lines[at]
        .replace(">0.95\\textwidth\\APManuscriptRawMath{", ">0.95\\textwidth\\typeout{AP-MANUSCRIPT-MATH-FALLBACK-V1:display-width}\\APManuscriptRawMath{")
        .replace(">1.05\\linewidth #3", ">1.05\\linewidth\\typeout{AP-MANUSCRIPT-MATH-FALLBACK-V1:cell-width}#3")
        .replace(">0.95\\linewidth #2", ">0.95\\linewidth\\typeout{AP-MANUSCRIPT-MATH-FALLBACK-V1:cell-width}#2");
    }
  }
  return lines.join("\n");
}

/**
 * The TeX of a Markdown manuscript (decisions D9, D14): its fields by fromMarkdown.ts, typeset with every lightweight
 * difference, the task's author snapshot and the given figures. There is no input for the stage's issues (difference e).
 */
export function markdownManuscriptTex(markdown: string, authors: readonly ManuscriptAuthor[] = [], figures: readonly ManuscriptArticleFigure[] = []): string {
  return renderMarkdownManuscript(markdown, authors, figures);
}

function renderMarkdownManuscript(markdown: string, authors: readonly ManuscriptAuthor[], figures: readonly ManuscriptArticleFigure[], diagnostics?: ManuscriptMathDiagnostics): string {
  const snapshot = manuscriptAuthorSnapshot(authors);
  const placeholderFunds = snapshot.map(author => author.fund.trim()).filter(value => templateAuthorField(value, true));
  const value = manuscriptFromMarkdown(markdown, {
    displayLeadingText: lines => withoutRepeatedAuthorProfile(lines, snapshot),
    omitStandaloneSection: (heading, text) => /^(?:acknowledg(?:e)?ments?|致谢)$/i.test(heading) && placeholderFunds.includes(text),
  });
  return manuscriptArticleTex(value, authors, figures, LIGHTWEIGHT_DIFFERENCES, diagnostics);
}

/** The current production rendering plus its observable literal fallbacks.
 * Warnings never block delivery and never claim formula or scientific fidelity. */
export function markdownManuscriptPresentation(markdown: string, authors: readonly ManuscriptAuthor[] = [], figures: readonly ManuscriptArticleFigure[] = []): { tex: string; warnings: string[]; assets: { path: string; bytes: Buffer }[] } {
  const diagnostics: ManuscriptMathDiagnostics = { literalFallbacks: 0, inlineLayoutFallbacks: 0, unclosedDelimiters: 0 };
  const tex = renderMarkdownManuscript(markdown, authors, figures, diagnostics);
  const warnings: string[] = [];
  if (diagnostics.literalFallbacks) warnings.push(`${diagnostics.literalFallbacks} manuscript math span(s) were preserved as complete literal source because the closed presentation grammar did not accept them. Formula typesetting fidelity is not established for those spans; no mathematical repair was inferred.`);
  if (diagnostics.inlineLayoutFallbacks) warnings.push(`${diagnostics.inlineLayoutFallbacks} manuscript math span(s) were preserved as complete literal source because their environment, tag or row break cannot be placed in that inline context. Formula typesetting fidelity is not established for those spans.`);
  if (diagnostics.unclosedDelimiters) warnings.push(`${diagnostics.unclosedDelimiters} unclosed manuscript math opening delimiter(s) were preserved literally. Delimiter completion was not inferred; PDF compilation alone does not establish formula fidelity.`);
  if (diagnostics.omittedAuthorFields?.length) warnings.push(`Template-only optional author information was omitted from this presentation (${diagnostics.omittedAuthorFields.join("; ")}). The saved author snapshot is unchanged; no replacement identity or acknowledgment was inferred.`);
  warnings.push(...new Set(diagnostics.presentationWarnings ?? []));
  return { tex, warnings, assets: diagnostics.usesOrcidIcon ? [manuscriptOrcidIcon()] : [] };
}
