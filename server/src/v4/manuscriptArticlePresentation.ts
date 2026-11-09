import type { AuthorProfile } from "../types.js";
import { MANUSCRIPT_EQUATION_PREAMBLE, renderManuscriptProse } from "./manuscriptMathPresentation.js";
import type { ManuscriptFigureManifestEntry } from "./manuscriptFigureAssets.js";
import { analyzeManuscriptAuthorFormat, indexManuscriptBibliography, parseManuscriptAuthorBlocks, renderManuscriptAuthorProse } from "./manuscriptAuthorFormat.js";

export const V4_MANUSCRIPT_ARTICLE_VERSION = "manuscript-prd-revtex-v2";
const AUTHOR_FIELDS = ["id", "name", "affiliation", "address", "email", "orcid", "fund"] as const;
function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** A separate display snapshot, never merged into the accepted scientific JSON. */
export function manuscriptAuthorSnapshot(value: unknown): AuthorProfile[] {
  if (!Array.isArray(value) || value.length > 50 || value.some(author => !record(author)
    || AUTHOR_FIELDS.some(key => typeof author[key] !== "string" || (author[key] as string).length > (key === "id" ? 160 : 2000))))
    throw new TypeError("Manuscript presentation requires at most 50 saved, complete author profiles.");
  return value.map(author => Object.fromEntries(AUTHOR_FIELDS.map(key => [key, author[key]])) as unknown as AuthorProfile);
}

/** Escape every executable TeX character, keeping saved Unicode names readable.
 * No source text, author string, path, URI or identifier is a TeX command. */
export function escapeManuscriptText(value: string): string {
  const escaped: Record<string, string> = { "\\": "\\textbackslash{}", "{": "\\{", "}": "\\}", "$": "\\$", "&": "\\&",
    "#": "\\#", "%": "\\%", "_": "\\_", "~": "\\textasciitilde{}", "^": "\\textasciicircum{}" };
  let run = 0;
  return [...value.replace(/\r\n?/g, "\n").replace(/[\u2010-\u2015]/g, "-")].map((character, index, characters) => {
    if (/\s/u.test(character)) { run = 0; return character === "\n" ? "\\par\n" : " "; }
    const code = character.codePointAt(0)!;
    const cjk = /[\u2e80-\u9fff\uf900-\ufaff\u3000-\u303f\uff00-\uffef]/u.test(character);
    const literal = escaped[character] ?? (code < 32 || code === 127 ? `[U+${code.toString(16).toUpperCase().padStart(4, "0")}]`
      : cjk ? `{\\APManuscriptCJK ${character}}` : character);
    const cjkBreak = cjk && !/[（《「『【]/u.test(character) && !/[，。；：！？）》」』】]/u.test(characters[index + 1] ?? "");
    return `${++run > 36 ? (run = 1, "\\allowbreak{}") : ""}${literal}${cjkBreak ? "\\hskip0pt\\relax " : ""}`;
  }).join("");
}
// REVTeX frontmatter arguments are inline/non-long. Preserve the saved snapshot
// but display submitted whitespace as spaces rather than executable paragraphs.
function authorText(value: string): string { return escapeManuscriptText(value.replace(/\s+/gu, " ").trim()); }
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

export function isManuscriptArticleContent(value: unknown): value is Record<string, unknown> & {
  title: string; abstract: string; sections: Array<{ heading: string; text: string }>;
  bibliography: Array<{ citation: string }>;
} {
  return record(value) && typeof value.title === "string" && Boolean(value.title.trim())
    && typeof value.abstract === "string" && Array.isArray(value.sections)
    && value.sections.every(section => record(section) && typeof section.heading === "string" && typeof section.text === "string")
    && Array.isArray(value.bibliography) && value.bibliography.every(item => record(item) && typeof item.citation === "string");
}

/** Article typography for explicitly authored manuscript fields only. Audit IDs,
 * claim bindings and JSON types remain in accepted.json/report.txt, not the body.
 * The presentation service supplies byte-verified figure descriptors separately;
 * this renderer never reads paths, downloads files or changes scientific JSON. */
export function renderManuscriptArticle(value: unknown, authors: AuthorProfile[] = [], figures: readonly ManuscriptFigureManifestEntry[] = []): string {
  if (!isManuscriptArticleContent(value)) throw new TypeError("Accepted content does not contain the supported manuscript article fields.");
  const bibliography = indexManuscriptBibliography(value.bibliography);
  const authoredTableReferences = new Set(analyzeManuscriptAuthorFormat(value).renderedTableReferenceIds);
  // Section headings, titles and captions are non-long TeX arguments. Source
  // newlines display as spaces there without changing any saved author string.
  const prose = (text: string, displays = true) => renderManuscriptAuthorProse(displays ? text : text.replace(/[\r\n]+/g, " "), escapeManuscriptText, bibliography, displays);
  const cellText = (text: string) => renderManuscriptAuthorProse(text, literal => {
    // Narrow paragraph columns also break long plain tokens, without inserting
    // or deleting characters. Math remains under the existing safe math parser.
    return [...literal].reduce<string[][]>((runs, character) => {
      if (runs.at(-1)!.length === 8) runs.push([]);
      runs.at(-1)!.push(character); return runs;
    }, [[]]).map(run => escapeManuscriptText(run.join(""))).join("\\allowbreak{}");
  }, bibliography, false);
  const snapshot = manuscriptAuthorSnapshot(authors);
  const visibleAuthors = snapshot.filter(author => ["name", "affiliation", "address", "email", "orcid"].some(field => author[field as keyof AuthorProfile].trim()));
  const lines = [
    "% APS REVTeX 4.2, Physical Review D reprint layout. No acceptance or submission is implied.",
    "\\documentclass[aps,prd,reprint,superscriptaddress,amsmath,amssymb,nofootinbib]{revtex4-2}",
    "\\usepackage{graphicx}", "\\usepackage{booktabs}",
    "\\usepackage{fontspec}",
    "\\setmainfont{Latin Modern Roman}",
    "\\IfFontExistsTF{Microsoft YaHei}{\\newfontfamily\\APManuscriptCJK{Microsoft YaHei}}{\\IfFontExistsTF{Noto Serif CJK SC}{\\newfontfamily\\APManuscriptCJK{Noto Serif CJK SC}}{\\newcommand{\\APManuscriptCJK}{\\normalfont}}}",
    "\\setlength{\\emergencystretch}{1em}",
    ...MANUSCRIPT_EQUATION_PREAMBLE,
    "\\begin{document}", `\\title{${prose(value.title, false)}}`,
  ];
  for (const author of visibleAuthors) {
    if (!author.name.trim()) continue;
    lines.push(`\\author{${authorText(author.name)}}`);
    // Ordinary author footnotes use the literal text line-break rules, without
    // URL-specific formatting or executing any part of a submitted address.
    if (author.email.trim()) lines.push(`\\thanks{Email: ${authorText(author.email)}}`);
    if (author.orcid.trim()) lines.push(`\\thanks{ORCID: ${authorText(author.orcid)}}`);
    const affiliation = [author.affiliation, author.address].filter(field => field.trim()).join(", ");
    if (affiliation) lines.push(`\\affiliation{${authorText(affiliation)}}`);
    else lines.push("\\noaffiliation");
  }
  lines.push("\\begin{abstract}", prose(value.abstract, false), "\\end{abstract}", "\\maketitle", "\\raggedbottom",
    "{\\footnotesize\\itshape Manuscript draft. Publication readiness has not been established.\\par}");
  for (const author of visibleAuthors.filter(item => !item.name.trim())) {
    const details = [author.affiliation, author.address, author.email, author.orcid ? `ORCID: ${author.orcid}` : ""].filter(field => field.trim());
    lines.push(`{\\footnotesize Saved author details (name not supplied): ${escapeManuscriptText(details.join("; "))}\\par}`);
  }
  const embedded = figures.filter(figure => figure.status === "embedded");
  for (const figure of embedded) if (!figure.fileName || !/^figure-[a-f0-9]{64}\.(?:png|jpg)$/.test(figure.fileName))
    throw new TypeError("Only locally named verified figure assets can be typeset.");
  const figureLines = embedded.flatMap((figure, index) => [
    "\\begin{figure*}[tp]", "\\centering",
    `\\includegraphics[width=0.70\\textwidth,height=0.42\\textheight,keepaspectratio]{${figure.fileName}}`,
    `\\caption{${prose(figure.caption, false)}${figure.reviewRole === "illustration_only" ? " \\textit{Recorded illustration; image-level scientific verification is not established.}" : ""}}`,
    `\\label{recorded-figure-${index + 1}}`, "\\end{figure*}",
  ]);
  let figuresPlaced = false;
  let tableCount = 0;
  for (const [index, section] of value.sections.entries()) {
    if (!figuresPlaced && index > 1 && /results|endpoint|thermodynamic|conclusion|discussion|position|limitation/i.test(section.heading)) {
      lines.push(...figureLines); figuresPlaced = true;
    }
    lines.push(`\\section{${prose(section.heading, false)}}`);
    for (const block of parseManuscriptAuthorBlocks(section.text)) {
      if (block.kind !== "table") {
        lines.push(`${block.kind === "literal" ? escapeManuscriptText(block.text) : prose(block.text)}\\par`); continue;
      }
      tableCount++;
      const columns = block.headers.length;
      const width = `p{\\dimexpr(\\textwidth-${2 * (columns - 1)}\\tabcolsep)/${columns}\\relax}`;
      const row = (cells: string[]) => cells.map((cell, column) => {
        const alignment = block.alignments[column] === "center" ? "\\centering" : block.alignments[column] === "right" ? "\\raggedleft" : "\\raggedright";
        return `${alignment} ${cellText(cell)}`;
      }).join(" & ") + " \\tabularnewline";
      // Fixed-grid double-column floats keep REVTeX pagination stable. Bounded
      // tables use normal article size, never resizebox, tiny text or widetext.
      lines.push("\\begin{table*}[tp]", "\\centering", "\\normalsize");
      if (block.caption) lines.push(`\\caption{${prose(block.caption, false)}}`, `\\label{authored-table-${tableCount}}`);
      lines.push(`\\begin{tabular}{@{}${width.repeat(columns)}@{}}`, "\\toprule", row(block.headers), "\\midrule",
        ...block.rows.map(row), "\\bottomrule", "\\end{tabular}", "\\end{table*}");
    }
  }
  if (!figuresPlaced) lines.push(...figureLines);
  const limitations = strings(value.limitations);
  if (limitations.length) lines.push("\\section*{Recorded limitations}", ...limitations.map(item => `${prose(item)}\\par`));
  const funding = snapshot.filter(author => author.fund.trim());
  if (funding.length) lines.push("\\begin{acknowledgments}", ...funding.map(author => `${author.name.trim() ? `${escapeManuscriptText(author.name)}: ` : ""}${escapeManuscriptText(author.fund)}\\par`), "\\end{acknowledgments}");
  const references = Array.isArray(value.figureTableReferences) ? value.figureTableReferences.filter(item => record(item) && typeof item.caption === "string"
    && !embedded.some(figure => figure.referenceId === item.id) && !authoredTableReferences.has(String(item.id))) : [];
  if (references.length) lines.push("\\section*{Referenced material not embedded}",
    "{\\small The following recorded material is not embedded in this PDF; captions alone do not constitute figures or tables.\\par}",
    ...references.map(item => `{\\small ${prose(String(item.caption))}\\par}`));
  if (value.bibliography.length) lines.push(`\\begin{thebibliography}{${value.bibliography.length}}`,
    "\\setlength{\\itemsep}{0.2em}", "\\setlength{\\parskip}{0pt}",
    ...value.bibliography.map((entry, index) => `\\bibitem{reference-${index + 1}} ${renderManuscriptProse(normalizeSimpleMathMlForDisplay(entry.citation).replace(/[\r\n]+/g, " "), escapeManuscriptText, false)}`), "\\end{thebibliography}");
  lines.push("\\end{document}", "");
  return lines.join("\n");
}
