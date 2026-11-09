// Markdown to TeX for reading versions (implementation plan M5 item 4; charter 10.1). Ported from the v5
// experiment (server/src/v5/sourceMarkdownPresentation.ts) without behaviour changes to the grammar:
// presentation only. The stage body stays the authority and is never changed; authored TeX commands
// cannot execute outside the existing closed mathematical grammar (safeManuscriptMathPreview), and any
// notation it does not accept stays literal. The page layout is the original template's
// (sourceAuthorityDocumentPreamble), so a reading version looks like the existing stage PDFs.
// After the first real run (M9, batch other-flow; renderer lightweight-reading-v3): text characters the text font lacks
// are set so that they have a glyph (literal), code may break after its punctuation (codeText), no line starts with the
// punctuation after an inline formula, a list item may start with [, headings keep room for what follows them, and
// tables take column widths by their content, a wide table of short entries in smaller type.
// After the second real run's defect 1 (M12b, run-10 stages 17 and 19; M13a B0, renderer lightweight-reading-v4): every
// cell of a table's data rows starts with {} (the \tabularnewline before it read a first cell starting with [ as its
// optional argument, and one starting with * as its star, so a PDF failed or lost the *), and a <br> in a table cell
// outside code and mathematics is a line break (tableCellLines; tableCellLineBreak by the column's alignment), in the table
// and in its row details alike. Elsewhere a <br> stays text, as written. M13a part B review fix: a <br> inside a closed link,
// strong or emphasised span stays text too (it cut the span in two); caseProtectedLiteralText keeps the case of the runs set
// apart (fallback fonts, superscripts, subscripts) in a heading a class sets in capitals (the manuscript's revtex4-2 \section).
// M18: a closed Markdown link to a local path is presented like an HTTP link: its label, then its complete,
// escaped, breakable destination. This is inert typography, never a hyperlink or a file lookup. literalText
// keeps its literal contract (including the manuscript's opt-in/parity paths).
import { sourceAuthorityDocumentPreamble } from "../../services/sourceAuthorityLatexRenderer.js";
import { escapeManuscriptText } from "../../v4/manuscriptArticlePresentation.js";
import { recoverMarkdownSplitTex, safeReadingMathPreview, type ReadingMathOptions } from "./readingMath.js";

// Text outside mathematics (M9, batch other-flow; m9-defects.md F1): the text font (Latin Modern Roman) has no glyph
// for Unicode superscripts and subscripts other than ¹ ² ³, for most mathematical symbols (≈, ≤, ′, ∂) and for many
// letters of Latin Extended-B, IPA and Latin Extended Additional, and XeLaTeX dropped them without an error (GeV⁴ read
// GeV, GeV⁻¹ read GeV¹). Such text is now set so that every character has a glyph, with the body unchanged: a run of
// superscripts or subscripts becomes \textsuperscript or \textsubscript of the same characters; a symbol goes to the
// symbol font (Latin Modern Math), and a letter the text font lacks to the Latin fallback font (Times New Roman). The
// characters the text font lacks were measured with XeLaTeX (TeX Live 2026, lmroman10-regular.otf); a symbol the text
// font has keeps its own glyph. What still has no glyph is found in the compile output (queue.ts missingCharacters).
const SUPERSCRIPTS: Readonly<Record<string, string>> = Object.freeze({ "⁰": "0", "¹": "1", "²": "2", "³": "3", "⁴": "4", "⁵": "5",
  "⁶": "6", "⁷": "7", "⁸": "8", "⁹": "9", "⁺": "+", "⁻": "−", "⁼": "=", "⁽": "(", "⁾": ")", "ⁱ": "i", "ⁿ": "n" });
const SUBSCRIPTS: Readonly<Record<string, string>> = Object.freeze({ "₀": "0", "₁": "1", "₂": "2", "₃": "3", "₄": "4", "₅": "5",
  "₆": "6", "₇": "7", "₈": "8", "₉": "9", "₊": "+", "₋": "−", "₌": "=", "₍": "(", "₎": ")", "ₐ": "a", "ₑ": "e",
  "ₒ": "o", "ₓ": "x", "ₔ": "ə", "ₕ": "h", "ₖ": "k", "ₗ": "l", "ₘ": "m", "ₙ": "n", "ₚ": "p", "ₛ": "s", "ₜ": "t" });
/** Primes, letterlike symbols, arrows, mathematical operators, technical symbols, geometric shapes and supplemental mathematics. */
const SYMBOL_BLOCK = /[′-‷⁗℀-⅏←-⏿■-◿⟀-⟿⤀-⫿]/u;
/** Characters of those blocks that the text font has (they keep its glyph). */
const TEXT_FONT_SYMBOL = /[℃№℗℞℠™Ω℧℮←-↓−∕∗√∞∢⌀〈〉◦⟦⟧]/u;
/** Latin letters (Latin Extended-A and -B, IPA, Latin Extended Additional) that the text font has no glyph for (measured). */
const LATIN_FALLBACK = /[ĸŉŦŧƀ-ƍƏ-ƑƓ-ƟƢ-ƮƱ-ǌǕǖǞ-ǥǨǩǬ-ǯǱ-ǳǶ-ǹȂȃȆȇȊȋȎȏȒȓȖȗȜ-ȶȸ-ɗɚ-ʯḀ-ḋḐ-ḣḨḩḬḭḰ-ḵḺ-ṁṈ-ṗṞ-ṡṤ-ṫṰ-ṿẆ-ẑẔ-ẖẘ-ẟỺ-ỿ]/u;
type TextKind = "plain" | "greek" | "superscript" | "subscript" | "symbol" | "latin" | "dash";
function kindOf(character: string): TextKind {
  if (/[Ͱ-Ͽἀ-῿]/u.test(character)) return "greek";
  if (character === "–" || character === "—") return "dash";
  if (Object.hasOwn(SUPERSCRIPTS, character)) return "superscript";
  if (Object.hasOwn(SUBSCRIPTS, character)) return "subscript";
  if (SYMBOL_BLOCK.test(character) && !TEXT_FONT_SYMBOL.test(character)) return "symbol";
  if (LATIN_FALLBACK.test(character)) return "latin";
  return "plain";
}
/** Plain text escaped for TeX; a straight double quote stays straight (the text font's TeX mapping set it as a closing quote, M9 R8). */
const plainText = (text: string) => escapeManuscriptText(text).replaceAll("\"", "\\textquotedbl{}");

/**
 * The text set as described above. caseProtected (M13a part B review fix; render/manuscript/article.ts): a run in a fallback font
 * (Greek, symbols, Latin letters) and a run of Unicode superscripts or subscripts is wrapped in \NoCaseChange (LaTeX kernel), so a class
 * that sets a heading in capitals (revtex4-2 sets \section titles with \MakeTextUppercase) does not change its letters: σ stays σ rather
 * than Σ, and ₛ (set as \textsubscript{s}) stays s. Plain text changes case as the class sets it.
 */
function setText(text: string, caseProtected: boolean): string {
  const runs: { kind: TextKind; text: string }[] = [];
  for (const character of text) {
    const kind = kindOf(character);
    const last = runs.at(-1);
    if (last && last.kind === kind && kind !== "dash") last.text += character; else runs.push({ kind, text: character });
  }
  return runs.map(({ kind, text: part }) => {
    const set = setRun(kind, part);
    return caseProtected && kind !== "plain" && kind !== "dash" ? `\\NoCaseChange{${set}}` : set;
  }).join("");
}
function setRun(kind: TextKind, part: string): string {
  switch (kind) {
    case "dash": return part === "–" ? "--" : "---";
    case "greek": return `{\\APSourceGreek ${escapeManuscriptText(part)}}`;
    // ¹ ² ³ alone keep the text font's own glyphs; with other superscripts they are set with them.
    case "superscript": return /^[¹²³]+$/u.test(part) ? plainText(part) : `\\textsuperscript{${literal([...part].map(character => SUPERSCRIPTS[character]).join(""))}}`;
    case "subscript": return `\\textsubscript{${literal([...part].map(character => SUBSCRIPTS[character]).join(""))}}`;
    case "symbol": return `{\\APSourceSymbol ${escapeManuscriptText(part)}}`;
    case "latin": return `{\\APSourceLatin ${escapeManuscriptText(part)}}`;
    default: return plainText(part);
  }
}
/** One argument only: literal is also given to map (codeText). */
function literal(text: string): string { return setText(text, false); }

/**
 * Code, paths and addresses in the typewriter font (M9 R6: a long path or query could not break and ran over the next
 * table column): a line break is allowed after / . _ - : = & ? , ; # @ and +, and a Windows path's backslash.
 */
function codeText(text: string, bounded = false, encode = literal): string {
  return text.split(/(?<=[/\\._:=&?,;#@+-])(?=.)/su).map(part => {
    if (!bounded) return encode(part);
    // Source characters, not escaped TeX, own the break positions. Long path
    // components and unpunctuated tokens therefore fit a manuscript column.
    return [...part].reduce<string[]>((runs, character, index) => {
      if (index % 8 === 0) runs.push(""); runs[runs.length - 1] += character; return runs;
    }, []).map(encode).join("\\allowbreak{}");
  }).join("\\allowbreak{}");
}

function escaped(text: string, at: number): boolean {
  let count = 0;
  while (at > 0 && text[--at] === "\\") count++;
  return count % 2 === 1;
}

/** Only presentation syntax: no destination is executed, resolved, normalized, decoded or made clickable.
 * Accept HTTP(S) and local paths/anchors; other URI schemes remain complete literal source text. */
function linkDestinationAllowed(destination: string): boolean {
  if ([...destination].some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)) return false;
  if (/^[A-Za-z]:[/\\]/.test(destination)) return true;
  const scheme = /^([A-Za-z][A-Za-z0-9+.-]*):/.exec(destination)?.[1];
  return !scheme || /^https?:\/\//i.test(destination);
}

/** A complete inline link. Balanced/escaped parentheses and bracketed labels keep the original destination
 * intact; <...> may enclose a path with spaces. Titles, multiline and incomplete syntax stay literal. */
export function markdownLinkAt(text: string, at: number): { raw: string; label: string; destination: string; allowed: boolean } | undefined {
  if (text[at] !== "[" || escaped(text, at) || text[at - 1] === "!" && !escaped(text, at - 1)) return undefined;
  // Unpaired label markers cannot close in the destination or later prose. A complete label span may
  // itself contain ]( only when its closing marker is followed by an unambiguous outer link boundary.
  let labelBoundary = text.indexOf("](", at + 1);
  while (labelBoundary >= 0 && escaped(text, labelBoundary)) labelBoundary = text.indexOf("](", labelBoundary + 2);
  let labelText = labelBoundary < 0 ? text : text.slice(0, labelBoundary);
  let literalLink = false;
  let brackets = 1, labelEnd = at + 1;
  for (; labelEnd < text.length; labelEnd++) {
    if (/[\r\n]/.test(text[labelEnd])) return undefined;
    if (escaped(text, labelEnd)) continue;
    // A ] inside a complete code or math span is its content, not the label's closing bracket.
    let spanEnd = closedDelimitedSpanEnd(labelText, labelEnd, false);
    if (spanEnd === undefined && labelBoundary >= 0) {
      const completeEnd = closedDelimitedSpanEnd(text, labelEnd, false);
      if (completeEnd !== undefined && completeEnd > labelBoundary) {
        let outerBoundary = text.indexOf("](", completeEnd);
        while (outerBoundary >= 0 && escaped(text, outerBoundary)) outerBoundary = text.indexOf("](", outerBoundary + 2);
        const laterLabelClose = text.indexOf("]", completeEnd);
        if (outerBoundary < 0 && laterLabelClose >= 0 && !/[`$[\]\\\r\n]/.test(text.slice(completeEnd, laterLabelClose)))
          literalLink = true;
        if (outerBoundary >= 0) {
          // Ordinary remaining label text is unambiguous. More bracket/delimiter syntax after a
          // crossing span is unsupported here: retain only this complete candidate as literal source,
          // never choose its inner target or consume the formulas, code and links in subsequent prose.
          if (/[`$[\]\\\r\n]/.test(text.slice(completeEnd, outerBoundary)))
            literalLink = true;
          else { labelBoundary = outerBoundary; labelText = text.slice(0, labelBoundary); spanEnd = completeEnd; }
        }
      }
    }
    if (spanEnd !== undefined) {
      if (/[\r\n]/.test(text.slice(labelEnd, spanEnd))) return undefined;
      labelEnd = spanEnd - 1; continue;
    }
    if (text[labelEnd] === "[") brackets++;
    else if (text[labelEnd] === "]" && --brackets === 0) break;
  }
  if (labelEnd === at + 1 || text[labelEnd] !== "]" || text[labelEnd + 1] !== "(") return undefined;
  let targetStart = labelEnd + 2, targetEnd = targetStart, end: number;
  if (text[targetStart] === "<") {
    targetStart++;
    targetEnd = targetStart;
    while (targetEnd < text.length && (text[targetEnd] !== ">" || escaped(text, targetEnd))) targetEnd++;
    if (text[targetEnd] !== ">" || text[targetEnd + 1] !== ")") return undefined;
    end = targetEnd + 2;
  } else {
    let parentheses = 1;
    for (; targetEnd < text.length; targetEnd++) {
      if (/\s/u.test(text[targetEnd])) return undefined;
      if (escaped(text, targetEnd)) continue;
      if (text[targetEnd] === "(") parentheses++;
      else if (text[targetEnd] === ")" && --parentheses === 0) break;
    }
    if (text[targetEnd] !== ")") return undefined;
    end = targetEnd + 1;
  }
  const destination = text.slice(targetStart, targetEnd);
  if (!destination || /[\r\n]/.test(destination)) return undefined;
  return { raw: text.slice(at, end), label: text.slice(at + 1, labelEnd), destination, allowed: !literalLink && linkDestinationAllowed(destination) };
}

/** Inline layout only, after the complete expression passed the closed math
 * grammar. Keep historical defaults; reading may admit smallmatrix and its
 * internal row breaks, never display-only controls or other environments.
 * Consume complete controls so a row followed by the letters "tag" is not a
 * tag command, and an escaped slash cannot conceal an environment boundary. */
function inlineMathAllowed(body: string, options: ReadingMathOptions): boolean {
  if (options.inlineSmallmatrix !== true) return !/\\(?:begin|end|tag|notag|nonumber)\b|\\\\/.test(body);
  let matrices = 0;
  for (const match of body.matchAll(/\\(?:[A-Za-z@]+|[\s\S])/g)) {
    const control = match[0];
    if (/^\\(?:tag|notag|nonumber)$/.test(control)) return false;
    if (control === "\\begin" || control === "\\end") {
      if (!/^[ \t]*\{smallmatrix\}/.test(body.slice(match.index + control.length))) return false;
      matrices += control === "\\begin" ? 1 : -1;
      if (matrices < 0) return false;
    } else if (control === "\\\\" && matrices === 0) return false;
  }
  return matrices === 0;
}

/** Layout eligibility only: the complete expression has already passed the
 * unchanged math validator. Consume full control tokens and groups, rather
 * than searching for a tag substring. A tag must execute once in equation*,
 * outside both measuring boxes; ambiguous or deliberately smaller displays
 * keep their historical output. */
function boundedTaggedDisplay(safe: string): string | undefined {
  let depth = 0;
  for (let at = 0; at < safe.length;) {
    if (safe[at] === "{") { depth++; at++; continue; }
    if (safe[at] === "}") { depth--; at++; continue; }
    if (safe[at] === "&") return undefined;
    if (safe[at] !== "\\") { at++; continue; }
    const control = /^\\(?:[A-Za-z@]+|[\s\S])/.exec(safe.slice(at))![0];
    if (/^\\(?:begin|end|notag|nonumber|displaystyle|textstyle|scriptstyle|scriptscriptstyle)$/.test(control) || control === "\\\\") return undefined;
    if (control === "\\tag") {
      if (depth !== 0) return undefined;
      // A finite flat plain label is sufficient for layout; it never widens
      // the protected grammar or rewrites an authored tag/star/space.
      const tag = /^\\tag[ \t\n]*\*?[ \t\n]*\{([^{}\\]*)\}[ \t\n]*$/.exec(safe.slice(at));
      if (!tag || !tag[1]!.trim() || tag[1]!.length > 80 || !/^[\x20-\x7e]+$/.test(tag[1]!) || /[%#$^_&~]/.test(tag[1]!)) return undefined;
      const prefix = safe.slice(0, at);
      if (!prefix.trim()) return undefined;
      // The existing fitter is unbounded, so call it only after actual TeX
      // dimensions establish L < W <= 1.10L (floor 1/1.10, about 90.91%).
      const conventional = `\\begin{equation*}\n${safe}\n\\end{equation*}`;
      const fitted = `\\begin{equation*}\n\\APSourceFitMath{\\displaystyle}{${prefix}}${safe.slice(at)}\n\\end{equation*}`;
      // Keep the complete conventional display in both no-fit branches. Only
      // one branch executes, including its exact normal-size authored tag.
      return `\\begingroup\\sbox{\\APSourceMathBox}{$\\displaystyle ${prefix}$}\\ifdim\\wd\\APSourceMathBox>\\linewidth\\ifdim\\wd\\APSourceMathBox>\\dimexpr\\linewidth*11/10\\relax\n${conventional}\n\\else\n${fitted}\n\\fi\\else\n${conventional}\n\\fi\\endgroup`;
    }
    at += control.length;
  }
  return undefined;
}

function inline(text: string, displays = true, depth = 0, mathOptions: ReadingMathOptions = {}, topLevelDisplays = false): string {
  const parts: string[] = [];
  let start = 0;
  for (let at = 0; at < text.length; at++) {
    if (escaped(text, at)) continue;
    const link = depth < 2 && markdownLinkAt(text, at);
    if (link) {
      parts.push(literal(text.slice(start, at)), link.allowed
        ? `${inline(link.label, false, depth + 1, mathOptions)} (\\texttt{${codeText(link.destination)}})` : literal(link.raw));
      at += link.raw.length - 1; start = at + 1; continue;
    }
    const code = /^`+/.exec(text.slice(at))?.[0];
    const math = text.startsWith("\\(", at) ? "\\(" : text.startsWith("\\[", at) ? "\\["
      : text.startsWith("$$", at) ? "$$" : text[at] === "$" ? "$" : undefined;
    const emphasis = depth < 2 && text.startsWith("**", at) ? "**"
      : depth < 2 && text[at] === "*" && !/\s/.test(text[at + 1] ?? " ") ? "*" : undefined;
    const opening = code ?? math ?? emphasis;
    if (!opening) continue;
    const closing = opening === "\\(" ? "\\)" : opening === "\\[" ? "\\]" : opening;
    let end = text.indexOf(closing, at + opening.length);
    while (end >= 0 && escaped(text, end)) end = text.indexOf(closing, end + closing.length);
    if (end < 0) continue;
    parts.push(literal(text.slice(start, at)));
    const body = text.slice(at + opening.length, end), raw = text.slice(at, end + closing.length);
    if (code) parts.push(`\\texttt{${codeText(body)}}`);
    else if (emphasis && !math) parts.push(`\\${emphasis === "**" ? "textbf" : "emph"}{${inline(body, false, depth + 1, mathOptions)}}`);
    else {
      const safe = safeReadingMathPreview(body, mathOptions);
      const display = displays && (opening === "$$" || opening === "\\[");
      if (!safe || !display && !inlineMathAllowed(safe, mathOptions)) parts.push(literal(raw));
      else if (display) parts.push(/\\tag\b/.test(safe)
        ? `\n${mathOptions.boundedTaggedDisplayFit === true && topLevelDisplays ? boundedTaggedDisplay(safe) ?? `\\begin{equation*}\n${safe}\n\\end{equation*}` : `\\begin{equation*}\n${safe}\n\\end{equation*}`}\n`
        : `\n\\par\\noindent\\APSourceFitMath{\\displaystyle}{${recoverMarkdownSplitTex(safe) ?? safe}}\\par\n`);
      // A line may break after an inline formula, but not before the punctuation that follows it (M9 R7).
      else parts.push(`\\APSourceFitMath{\\textstyle}{${safe}}${/^[.,;:!?)\]}'"’”]/u.test(text.slice(end + closing.length)) ? "" : "\\allowbreak{}"}`);
    }
    at = end + closing.length - 1; start = at + 1;
  }
  parts.push(literal(text.slice(start)));
  return parts.join("");
}

function codeBlock(lines: readonly string[], label: string | false = "Source code (literal)", bounded = false, encode = literal): string {
  return [...(label === false ? ["\\par"] : [`\\par\\textit{${literal(label)}}\\par`]), "\\begingroup\\small\\ttfamily\\raggedright",
    ...lines.map(line => "\\noindent\\strut " + line.split(/([ \t]+)/).map(part => /^[ \t]+$/.test(part)
      ? `\\hspace*{${part.replaceAll("\t", "    ").length * 0.6}em}${bounded ? "\\allowbreak{}" : ""}` : codeText(part, bounded, encode)).join("") + "\\par"), "\\endgroup"].join("\n");
}

/** Inert manuscript code: no authored syntax is interpreted or label added.
 * Keep indentation and blank source lines, with bounded ragged-right wrapping.
 * The reading renderer's historical code output remains unchanged. */
export const literalCodeBlock = (lines: readonly string[], encode = literal): string => codeBlock(lines, false, true, encode);

function cells(line: string): string[] {
  const result: string[] = [];
  let cell = "", code = "", math = "";
  for (let at = 0; at < line.length; at++) {
    const character = line[at];
    if (character === "\\" && line[at + 1] === "|") { cell += math || code ? "\\|" : "|"; at++; continue; }
    if (character === "`" && !escaped(line, at)) {
      const marker = /^`+/.exec(line.slice(at))![0];
      if (!code) code = marker; else if (code === marker) code = "";
      cell += marker; at += marker.length - 1; continue;
    }
    if (!code && !escaped(line, at)) {
      if (!math && line.startsWith("\\(", at)) { math = "\\)"; cell += "\\("; at++; continue; }
      if (math === "\\)" && line.startsWith(math, at)) { math = ""; cell += "\\)"; at++; continue; }
      if (character === "$" && (!math || math === "$")) math = math ? "" : "$";
    }
    if (character === "|" && !code && !math) { result.push(cell.trim()); cell = ""; } else cell += character;
  }
  result.push(cell.trim());
  if (!result[0]) result.shift();
  if (!result.at(-1)) result.pop();
  return result;
}

/** <br>, <br/>, <BR /> and the like: the line break a Markdown table cell can hold. */
const CELL_BREAK = /<br\s*\/?>/iy;

/**
 * Where a closed span that starts at `at` ends, as inline (at the top level) finds it: a link [text](destination), code, mathematics, or
 * **strong** or *emphasis* text; undefined when none starts there, or one starts but is not closed (then inline sets its opening as text).
 */
function closedSpanEnd(text: string, at: number, readingLinks: boolean): number | undefined {
  if (readingLinks) {
    const link = markdownLinkAt(text, at);
    if (link?.allowed) return at + link.raw.length;
  } else {
    // The manuscript and historical default retain the exact pre-M18 HTTP-only span rule.
    const link = /^\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/.exec(text.slice(at));
    if (link) return at + link[0].length;
  }
  return closedDelimitedSpanEnd(text, at);
}

function closedDelimitedSpanEnd(text: string, at: number, emphasisAllowed = true): number | undefined {
  const code = /^`+/.exec(text.slice(at))?.[0];
  const math = text.startsWith("\\(", at) ? "\\(" : text.startsWith("\\[", at) ? "\\[" : text.startsWith("$$", at) ? "$$" : text[at] === "$" ? "$" : undefined;
  const emphasis = emphasisAllowed && text.startsWith("**", at) ? "**"
    : emphasisAllowed && text[at] === "*" && !/\s/.test(text[at + 1] ?? " ") ? "*" : undefined;
  const opening = code ?? math ?? emphasis;
  if (!opening) return undefined;
  const closing = opening === "\\(" ? "\\)" : opening === "\\[" ? "\\]" : opening;
  let end = text.indexOf(closing, at + opening.length);
  while (end >= 0 && escaped(text, end)) end = text.indexOf(closing, end + closing.length);
  return end < 0 ? undefined : end + closing.length;
}

/** A presentation bound, not a heading/content detector. Keep exactly the
 * existing inline strong-span ownership and typography, with no markup or
 * long unbreakable token inside the one physical source line. */
function shortStandaloneBold(line: string): boolean {
  if (!line.startsWith("**") || closedDelimitedSpanEnd(line, 0) !== line.length) return false;
  const label = line.slice(2, -2);
  return !!label.trim() && !/[\\`*_$|[\]<>]/.test(label) && [...label].length <= 120
    && label.split(/\s/u).every(word => [...word].length <= 40);
}

/**
 * The lines of a table cell (M12b defect 1, M13a B0; decision D14): the cell is cut at each <br> written outside code, mathematics,
 * links and strong or emphasised text (found as inline finds them: a span counts only when it is closed; M13a part B review fix: a <br>
 * in a closed **…**, *…* or [text](url) cut the span in two, and both lines printed its markers), every line trimmed, and empty lines
 * dropped, so a <br> at the start or end of a cell, or several in a row, never makes an empty line (\newline at the start of a cell
 * has no line to end). A <br> inside such a span stays text, as in code. A cell without such a <br> is one line, itself. The
 * manuscript renderer retains the pre-M18 HTTP-only link boundary (render/manuscript/article.ts; there strong text and links
 * are text as written). Only reading-renderer callers opt into local/balanced links, leaving default and manuscript output unchanged.
 */
export function tableCellLines(cell: string, readingLinks = false): string[] {
  const lines: string[] = [];
  let start = 0;
  for (let at = 0; at < cell.length; at++) {
    if (escaped(cell, at)) continue;
    const end = closedSpanEnd(cell, at, readingLinks);
    if (end !== undefined) { at = end - 1; continue; }
    CELL_BREAK.lastIndex = at;
    const found = CELL_BREAK.exec(cell);
    if (!found) continue;
    lines.push(cell.slice(start, at));
    at += found[0].length - 1;
    start = at + 1;
  }
  lines.push(cell.slice(start));
  return lines.map(line => line.trim()).filter(Boolean);
}

/**
 * What sets the break between a table cell's lines (tableCellLines) in a column of the given alignment: \newline{} (M13a B0),
 * and \linebreak{} in a centred or right-aligned column, where \newline, which ends its line with \hfil, pulled the line off
 * the alignment (a centred "first" sat left of centre, a right-aligned "0.25" in mid-column; measured with XeLaTeX). The {} ends
 * the command's search for an optional argument, so a next line starting with [ or * is set as written.
 */
export function tableCellLineBreak(alignment: "left" | "center" | "right"): string {
  return alignment === "left" ? "\\newline{}" : "\\linebreak{}";
}

/**
 * How wide a cell reads, in characters (M9 R5, R6): its text with mathematics counted by its symbols rather than its TeX
 * and code a fifth wider (the typewriter font is wider), and its longest piece that cannot break: a word of the text, or a
 * piece of code between the characters after which codeText allows a break, each at most 36 characters (after 36
 * characters without a space the text escape allows a break). Mathematics shrinks to its column, so it never needs width
 * of its own. A header cell is bold, about a tenth wider. A cell of several lines (<br>, tableCellLines) reads as wide as
 * its widest line (M13a B0).
 */
function cellWidths(cell: string, bold: boolean): { natural: number; unbreakable: number } {
  const lines = tableCellLines(cell, true).map(line => lineWidths(line, bold));
  return lines.length ? { natural: Math.max(...lines.map(line => line.natural)), unbreakable: Math.max(...lines.map(line => line.unbreakable)) } : lineWidths("", bold);
}
function lineWidths(cell: string, bold: boolean): { natural: number; unbreakable: number } {
  const math = /\$\$([\s\S]*?)\$\$|\\\[([\s\S]*?)\\\]|\\\(([\s\S]*?)\\\)|\$([^$\n]*)\$/g;
  const mathWidth = [...cell.matchAll(math)].reduce((sum, match) => sum + (match[1] ?? match[2] ?? match[3] ?? match[4] ?? "").replace(/\\[A-Za-z]+/g, "x").replace(/[{}^_\\\s]/g, "").length, 0);
  const withoutMath = cell.replace(math, " ");
  const code = [...withoutMath.matchAll(/(`+)([\s\S]*?)\1/g)].map(match => match[2]);
  const text = withoutMath.replace(/(`+)[\s\S]*?\1/g, " ").replace(/\*+/g, "");
  const scale = bold ? 1.1 : 1;
  const codePieces = code.flatMap(part => part.split(/(?<=[/._:=&?,;#@+-])|\s+/)).map(piece => Math.min(36, [...piece].length) * 1.2);
  const words = text.split(/\s+/).map(word => Math.min(36, [...word].length));
  const natural = text.replace(/\s+/g, " ").trim().length + code.reduce((sum, part) => sum + [...part].length * 1.2, 0) + mathWidth;
  return { natural: natural * scale, unbreakable: Math.max(0, ...codePieces, ...words) * scale };
}
/** About how many characters a line of the text width holds at the normal size and in \footnotesize (Latin Modern, A4 with 2.2 cm margins). */
const LINE_CHARACTERS = { normal: 90, footnotesize: 112 } as const;

/** Reading-only counterpart of the existing long dollar-math table guard.
 * Count one complete parenthesized math body, not code, links, escaped
 * delimiters or several short spans joined across their closing tokens.
 * The column-aware limit is a layout heuristic: full cell content is kept
 * in row details, and unsafe mathematics still follows the same grammar. */
function hasLongParenthesizedTableMath(cell: string, limit: number): boolean {
  for (let at = 0; at < cell.length; at++) {
    if (escaped(cell, at)) continue;
    const link = markdownLinkAt(cell, at);
    if (link) { at += link.raw.length - 1; continue; }
    const end = closedDelimitedSpanEnd(cell, at, false);
    if (end !== undefined) {
      if (cell.startsWith("\\(", at) && end - at - 4 >= limit) return true;
      at = end - 1;
    }
  }
  return false;
}

/** A layout exception, never a math-grammar exception. Keep the original
 * closed-span threshold unless the complete inline formula is safe and its
 * symbols fit with a small margin. Multirow notation cannot use this exception;
 * display spans retain row details. */
function compactReadingTableMath(body: string, limit: number, options: ReadingMathOptions): boolean {
  const safe = safeReadingMathPreview(body, options);
  if (!safe || !inlineMathAllowed(safe, options) || /\\(?:begin|end|tag|displaystyle)\b|\\\\/.test(safe)) return false;
  return lineWidths(`\\(${safe}\\)`, false).natural + 2 < limit;
}

/** Scan the same closed spans as inline rendering. Code, links, escaped and
 * unclosed delimiters cannot accidentally join distinct formulas into a long one. */
function hasLongReadingTableMath(cell: string, limit: number, options: ReadingMathOptions, hasValues: boolean): boolean {
  for (let at = 0; at < cell.length; at++) {
    if (escaped(cell, at)) continue;
    const link = markdownLinkAt(cell, at);
    if (link) { at += link.raw.length - 1; continue; }
    const end = closedDelimitedSpanEnd(cell, at, false);
    if (end === undefined) continue;
    const opening = cell.startsWith("\\(", at) ? "\\(" : cell.startsWith("\\[", at) ? "\\["
      : cell.startsWith("$$", at) ? "$$" : cell[at] === "$" ? "$" : undefined;
    if (opening === "\\[" || opening === "$$") return true;
    if (opening === "$" || opening === "\\(" && hasValues && options.parenthesizedTableMath === true) {
      const body = cell.slice(at + opening.length, end - opening.length);
      const oldLimit = opening === "$" ? 80 : limit;
      if (body.length >= oldLimit && !compactReadingTableMath(body, limit, options)) return true;
    }
    at = end - 1;
  }
  return false;
}

function table(lines: string[], mathOptions: ReadingMathOptions): string {
  const rows = lines.map(cells), headers = rows[0], columns = headers.length;
  if (rows.some(row => row.length !== columns)) return codeBlock(lines, "Table text (literal: inconsistent column counts)");
  const values = rows.slice(2);
  const sum = (numbers: readonly number[]) => numbers.reduce((total, value) => total + value, 0);
  // Columns take widths by their content (M9 R5, R6: equal widths gave a one-character column a quarter of the page and
  // left long paths no room). Each column needs its longest piece that cannot break and would like its longest entry
  // (at least 3 and at most 40 characters). A line holds what its size allows, less the gaps between the columns.
  const measures = headers.map((_, column) => [cellWidths(headers[column], true), ...values.map(row => cellWidths(row[column], false))]);
  const needed = measures.map(column => Math.max(2, ...column.map(item => item.unbreakable)));
  const liked = measures.map((column, index) => Math.max(needed[index], Math.min(40, Math.max(3, ...column.map(item => item.natural)))));
  const room = (size: keyof typeof LINE_CHARACTERS) => LINE_CHARACTERS[size] - 2 * columns;
  // More than six columns, or columns whose unbreakable pieces do not fit a line at the normal size: smaller type.
  const size: keyof typeof LINE_CHARACTERS = columns > 6 || sum(needed) > room("normal") ? "footnotesize" : "normal";
  // Rows cannot split within longtable. A verbose table (long prose or display mathematics in a cell), and one with more
  // than six columns whose pieces do not fit even in smaller type, keeps every cell in full-width, page-breakable
  // details instead; no row is ever dropped. A wide table of short entries stays a table in smaller type (M9 R5).
  const mathLimit = Math.min(80, Math.floor(LINE_CHARACTERS.normal / columns));
  if (rows.some(row => row.some(cell => cell.length > 450 || (mathOptions.compactTableMath === true
    ? hasLongReadingTableMath(cell, mathLimit, mathOptions, values.length > 0)
    : /\$[^$]{80,}\$|\\\[[\s\S]*?\\\]/.test(cell)
      || values.length > 0 && mathOptions.parenthesizedTableMath === true && hasLongParenthesizedTableMath(cell, mathLimit)))) || (columns > 6 && sum(needed) > room("footnotesize"))) {
    // A cell's lines (<br>) break here as in the table; a line that ended with a display formula is already in vertical
    // mode, where \newline has no line to end, so the break is set only in a line (\ifhmode).
    const detail = (value: string, displays: boolean, separator: string) => tableCellLines(value, true).map(line => inline(line, displays, 0, mathOptions)).join(separator);
    return ["\\par\\textit{Table rendered as row details to keep all entries readable.}\\par",
      ...values.flatMap((row, index) => [`\\subsection*{Row ${index + 1}}`,
        ...row.map((cell, column) => `\\textbf{${detail(headers[column], false, "\\newline{}")}}: ${detail(cell, true, "\\ifhmode\\newline\\fi{}")}\\par`)])].join("\n");
  }
  // Widths in characters: when what every column would like fits the line, the line is shared in that proportion;
  // otherwise every column gets what it needs and the rest of the line goes by what each would like beyond that (when
  // even the needs do not fit, in proportion to them).
  const line = room(size);
  const spare = line - sum(needed);
  const beyond = liked.map((value, index) => value - needed[index]);
  const characters = sum(liked) <= line ? liked
    : spare > 0 && sum(beyond) > 0 ? needed.map((value, index) => value + spare * beyond[index] / sum(beyond)) : needed;
  const total = sum(characters);
  const aligned = rows[1].map(cell => /^:-+:$/.test(cell) ? "center" : /:$/.test(cell) ? "right" : "left");
  const alignments = aligned.map(alignment => alignment === "center" ? "\\centering" : alignment === "right" ? "\\raggedleft" : "\\raggedright");
  // Shares in thousandths of the width left after the column gaps, rounded down so they never add up to more.
  const widths = characters.map(value => `p{\\dimexpr(\\linewidth-${2 * (columns - 1)}\\tabcolsep)*${Math.floor(1000 * value / total)}/1000\\relax}`);
  // A cell's lines (<br>) break as its column is aligned (tableCellLineBreak). A data cell starts with {} (M12b defect 1): the
  // \tabularnewline that ends the row before it looks ahead for * and [, and took a first cell's "[lo, hi]" as its optional
  // argument (the compile failed) and a first cell's "*" as its star (the * was lost). A header cell starts with \textbf, which
  // is not affected.
  const cellTex = (value: string, column: number) => tableCellLines(value, true).map(line => inline(line, false, 0, mathOptions)).join(tableCellLineBreak(aligned[column]));
  const row = (entries: string[], bold = false) => entries.map((value, column) => bold ? `\\textbf{${cellTex(value, column)}}` : `{}${cellTex(value, column)}`).join(" & ") + " \\tabularnewline";
  return [`\\begingroup${size === "footnotesize" ? "\\footnotesize" : ""}\\setlength{\\tabcolsep}{4pt}\\setlength{\\LTleft}{0pt}\\setlength{\\LTright}{0pt}`,
    `\\begin{longtable}{@{}${alignments.map((alignment, index) => `>{${alignment}\\arraybackslash}${widths[index]}`).join("")}@{}}`,
    "\\toprule", row(headers, true), "\\midrule", "\\endfirsthead", "\\toprule", row(headers, true), "\\midrule", "\\endhead",
    "\\bottomrule", "\\endlastfoot", ...values.map(value => row(value)), "\\end{longtable}", "\\endgroup"].join("\n");
}

/** The TeX of a Markdown text: headings, lists, tables, code, rules, paragraphs and the closed math grammar. */
export function renderMarkdownBody(text: string, mathOptions: ReadingMathOptions = {}): string {
  const lines = text.replace(/\r\n?/g, "\n").split("\n"), output: string[] = [];
  const isTable = (at: number) => at + 1 < lines.length && lines[at].includes("|") && cells(lines[at + 1]).length >= 2
    && cells(lines[at + 1]).every(cell => /^:?-{3,}:?$/.test(cell));
  const blockStart = (at: number) => /^\s*(?:#{1,6}\s|`{3,}|~{3,}|[-+*]\s|\d+[.)]\s|\\\[|\$\$)/.test(lines[at]) || isTable(at);
  const ordinarySuccessor = (at: number) => {
    while (at < lines.length && !lines[at].trim()) at++;
    if (at === lines.length || /^\s/.test(lines[at]) || blockStart(at) || /^\s*(?:---+|\*\*\*+|___+)\s*$/.test(lines[at])) return false;
    const line = lines[at].trim();
    if (!line.startsWith("**")) return true;
    const spanEnd = closedDelimitedSpanEnd(line, 0);
    if (spanEnd !== undefined) return spanEnd !== line.length;
    // Another whole-bold paragraph may close on a later physical line. Only
    // inspect this local successor paragraph; never chain labels across it.
    const paragraph = [lines[at++]];
    while (at < lines.length && lines[at].trim() && !blockStart(at)) paragraph.push(lines[at++]);
    const text = paragraph.join("\n").trim();
    return closedDelimitedSpanEnd(text, 0) !== text.length;
  };
  for (let at = 0; at < lines.length;) {
    if (!lines[at].trim()) { at++; continue; }
    const fence = /^\s*(`{3,}|~{3,})(.*)$/.exec(lines[at]);
    if (fence) {
      const close = new RegExp(`^\\s*${fence[1][0]}{${fence[1].length},}\\s*$`), content: string[] = [];
      at++;
      while (at < lines.length && !close.test(lines[at])) content.push(lines[at++]);
      if (at < lines.length) at++;
      output.push(codeBlock(content, fence[2].trim() ? `Source code (${fence[2].trim()}, literal)` : undefined));
      continue;
    }
    if (isTable(at)) {
      const start = at;
      at += 2;
      while (at < lines.length && lines[at].trim() && lines[at].includes("|")) at++;
      output.push(table(lines.slice(start, at), mathOptions));
      continue;
    }
    const heading = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(lines[at]);
    // A heading starts a new page when less than about five lines are left, so it never stays at the foot of a page
    // without what follows it, a table in particular (M9 R9).
    if (heading) { output.push(`\\needspace{5\\baselineskip}\n\\${heading[1].length <= 2 ? "section" : heading[1].length === 3 ? "subsection" : "subsubsection"}*{${inline(heading[2], false, 0, mathOptions)}}`); at++; continue; }
    const list = /^(\s*)([-+*]|\d+[.)])\s+(.*)$/.exec(lines[at]);
    if (list) {
      const stack: Array<{ indent: number; kind: string }> = [];
      while (at < lines.length) {
        const item = /^(\s*)([-+*]|\d+[.)])\s+(.*)$/.exec(lines[at]);
        if (!item) break;
        const indent = item[1].replaceAll("\t", "    ").length, kind = /^\d/.test(item[2]) ? "enumerate" : "itemize";
        while (stack.length && (indent < stack.at(-1)!.indent || indent === stack.at(-1)!.indent && kind !== stack.at(-1)!.kind)) output.push(`\\end{${stack.pop()!.kind}}`);
        if (!stack.length || indent > stack.at(-1)!.indent) { stack.push({ indent, kind }); output.push(`\\begin{${kind}}`); }
        // {} ends \item's search for an optional label, so an item that starts with [ keeps its bracket and bullet (M9 R4).
        output.push(`\\item${kind === "enumerate" ? `[${literal(item[2])}]` : "{}"} ${inline(item[3], false, 0, mathOptions)}`);
        at++;
      }
      while (stack.length) output.push(`\\end{${stack.pop()!.kind}}`);
      continue;
    }
    if (/^\s*(?:---+|\*\*\*+|___+)\s*$/.test(lines[at])) { output.push("\\par\\medskip\\hrule\\medskip"); at++; continue; }
    const paragraph: string[] = [];
    // Explicit display blocks may contain blank lines or alignment characters.
    const displayOpen = lines[at].trim().startsWith("\\[") ? "\\]" : lines[at].trim().startsWith("$$") ? "$$" : undefined;
    if (displayOpen) {
      paragraph.push(lines[at++]);
      if (!paragraph[0].trim().slice(2).includes(displayOpen)) while (at < lines.length) { const line = lines[at++]; paragraph.push(line); if (line.includes(displayOpen)) break; }
    } else {
      do { paragraph.push(lines[at++]); }
      while (at < lines.length && lines[at].trim() && !blockStart(at));
    }
    const rendered = `${inline(paragraph.join("\n"), true, 0, mathOptions, true)}\\par`;
    const keepNext = mathOptions.standaloneBoldKeepWithNext === true && paragraph.length === 1
      && shortStandaloneBold(paragraph[0]) && ordinarySuccessor(at);
    // Only the short label has an interline penalty. The following paragraph
    // stays fully breakable, including when it extends over several pages.
    output.push(keepNext ? `\\needspace{5\\baselineskip}\n\\begingroup\\interlinepenalty10000\n${rendered}\\endgroup\\nopagebreak[4]` : rendered);
  }
  return output.join("\n");
}

/** Literal TeX for a short text (titles, names, notes): every TeX character escaped. */
export const literalText = literal;
/**
 * literalText for an argument whose case a class changes (M13a part B review fix: a revtex4-2 \section title; setText above): its
 * fallback-font, superscript and subscript runs are wrapped in \NoCaseChange.
 */
export const caseProtectedLiteralText = (text: string): string => setText(text, true);

/**
 * One section of a reading version: a heading and Markdown content, literal lines, or Markdown blocks each kept
 * together on a page (the entries of an appendix, M7); newPage starts it on a new page (appendices, M7).
 * Literal metadata may explicitly opt into compact, page-breakable typography; ordinary sections keep their layout.
 */
export type ReadingSection = ({ heading: string; markdown: string } | { heading: string; lines: string[]; compact?: boolean } | { heading: string; blocks: { markdown: string; keepTogether: boolean }[] })
  & { newPage?: boolean };

/** Markdown blocks in order; a block to keep together starts on a new page when less than about six lines are left. */
function renderBlocks(blocks: readonly { markdown: string; keepTogether: boolean }[], mathOptions: ReadingMathOptions): string {
  return blocks.map(block => `${block.keepTogether ? "\\needspace{6\\baselineskip}\n" : ""}${renderMarkdownBody(block.markdown, mathOptions)}`).join("\n");
}

/**
 * The fonts literal sets text in when the text font lacks its glyphs: Greek, symbols, and Latin letters (M9 F1; literal
 * above). Latin Modern Math comes with TeX Live; Cambria Math and TeX Gyre Termes are the next choices; without any, a
 * character may still lack a glyph, which the compile output then shows (queue.ts). Exported for the manuscript renderer
 * (M13a B2; render/manuscript/article.ts), whose text is set by literal as well.
 */
export const TEXT_FALLBACK_FONTS: readonly string[] = Object.freeze([
  "\\IfFontExistsTF{Times New Roman}{\\newfontfamily\\APSourceGreek{Times New Roman}}{\\newcommand{\\APSourceGreek}{\\normalfont}}",
  "\\IfFontExistsTF{Latin Modern Math}{\\newfontfamily\\APSourceSymbol{Latin Modern Math}}{\\IfFontExistsTF{Cambria Math}{\\newfontfamily\\APSourceSymbol{Cambria Math}}{\\newcommand{\\APSourceSymbol}{\\normalfont}}}",
  "\\IfFontExistsTF{Times New Roman}{\\newfontfamily\\APSourceLatin{Times New Roman}}{\\IfFontExistsTF{TeX Gyre Termes}{\\newfontfamily\\APSourceLatin{TeX Gyre Termes}}{\\newcommand{\\APSourceLatin}{\\normalfont}}}",
]);

/**
 * A complete reading document in the original template's layout (sourceAuthorityDocumentPreamble with
 * the fonts the source readers use): the title, the reader notice, the body, then the given sections
 * in order (issues and revisions, appendices).
 */
export function renderMarkdownDocument(input: { title: string; notices: string[]; body: string; sections: readonly ReadingSection[] }, mathOptions: ReadingMathOptions = {}): string {
  const preamble = sourceAuthorityDocumentPreamble();
  preamble.splice(preamble.indexOf("\\begin{document}"), 0,
    "\\usepackage{fontspec}", "\\setmainfont{Latin Modern Roman}",
    "\\IfFontExistsTF{Consolas}{\\setmonofont{Consolas}}{}",
    "\\IfFontExistsTF{Microsoft YaHei}{\\newfontfamily\\APManuscriptCJK{Microsoft YaHei}}{\\IfFontExistsTF{Noto Serif CJK SC}{\\newfontfamily\\APManuscriptCJK{Noto Serif CJK SC}}{\\newcommand{\\APManuscriptCJK}{\\normalfont}}}",
    ...TEXT_FALLBACK_FONTS);
  return [...preamble, `\\section*{${literal(input.title)}}`,
    ...input.notices.map(notice => `\\textit{${literal(notice)}}\\par`),
    "\\hrule\\vspace{0.8em}", renderMarkdownBody(input.body, mathOptions),
    ...input.sections.flatMap(section => "lines" in section && section.compact
      ? [section.newPage ? "\\clearpage" : "\\par\\smallskip", "\\begingroup\\small\\setlength{\\parskip}{0pt}", "\\needspace{2\\baselineskip}",
        `\\noindent\\textbf{${literal(section.heading)}}\\quad ${section.lines.map(line => literal(line)).join(" ")}\\par`, "\\endgroup"]
      : [section.newPage ? "\\clearpage" : "\\needspace{5\\baselineskip}", `\\section*{${literal(section.heading)}}`,
        "markdown" in section ? renderMarkdownBody(section.markdown, mathOptions) : "blocks" in section ? renderBlocks(section.blocks, mathOptions) : section.lines.map(line => `${literal(line)}\\par`).join("\n")]),
    "\\end{document}", ""].join("\n");
}
