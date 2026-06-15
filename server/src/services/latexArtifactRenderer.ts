// Presentation-only LaTeX renderer for workflow artifacts.
// This module must not infer, rewrite, or invent scientific content. Callers
// provide typed blocks so paths, field names, prose, and source TeX are rendered
// mechanically instead of being guessed with regexes.

export type LatexInline =
  | { kind: "text"; text: string }
  | { kind: "math"; tex: string }
  | { kind: "path"; path: string }
  | { kind: "field"; name: string }
  | { kind: "rawLatex"; latex: string };

export type LatexBlock =
  | { kind: "section"; title: string; level?: 1 | 2 | 3 }
  | { kind: "paragraph"; content: LatexInline[] }
  | { kind: "items"; items: LatexInline[][] }
  | { kind: "sourceTex"; title?: string; tex: string }
  | { kind: "table"; headers: string[]; rows: string[][] };

export function text(value: unknown): LatexInline {
  return { kind: "text", text: String(value ?? "") };
}

export function math(value: unknown): LatexInline {
  return { kind: "math", tex: normalizeMathTex(String(value ?? "")) };
}

export function pathInline(value: unknown): LatexInline {
  return { kind: "path", path: String(value ?? "") };
}

export function field(value: unknown): LatexInline {
  return { kind: "field", name: String(value ?? "") };
}

export function rawLatex(value: unknown): LatexInline {
  return { kind: "rawLatex", latex: String(value ?? "") };
}

export function paragraph(content: LatexInline[] | string): LatexBlock {
  return { kind: "paragraph", content: typeof content === "string" ? mixedText(content) : content };
}

export function section(title: string, level: 1 | 2 | 3 = 1): LatexBlock {
  return { kind: "section", title, level };
}

export function items(entries: Array<LatexInline[] | string>): LatexBlock {
  return {
    kind: "items",
    items: entries.map((entry) => (typeof entry === "string" ? mixedText(entry) : entry)),
  };
}

export function sourceTexBlock(tex: unknown, title?: string): LatexBlock {
  return { kind: "sourceTex", tex: String(tex ?? ""), title };
}

export function table(headers: string[], rows: string[][]): LatexBlock {
  return { kind: "table", headers, rows };
}

export function escapeLatexText(value: unknown): string {
  return String(value ?? "")
    .replace(/\\/g, "\\textbackslash{}")
    .replace(/&/g, "\\&")
    .replace(/%/g, "\\%")
    .replace(/\$/g, "\\$")
    .replace(/#/g, "\\#")
    .replace(/_/g, "\\_")
    .replace(/{/g, "\\{")
    .replace(/}/g, "\\}")
    .replace(/\^/g, "\\textasciicircum{}")
    .replace(/~/g, "\\textasciitilde{}");
}

export function normalizeMathTex(value: string): string {
  const trimmed = String(value ?? "").trim();
  const inlineMatch = trimmed.match(/^\\\(([\s\S]*)\\\)$/);
  if (inlineMatch) {
    return inlineMatch[1].trim();
  }
  const displayMatch = trimmed.match(/^\\\[([\s\S]*)\\\]$/);
  if (displayMatch) {
    return displayMatch[1].trim();
  }
  const dollarMatch = trimmed.match(/^\$([\s\S]*)\$$/);
  if (dollarMatch && !trimmed.startsWith("$$")) {
    return dollarMatch[1].trim();
  }
  const doubleDollarMatch = trimmed.match(/^\$\$([\s\S]*)\$\$$/);
  if (doubleDollarMatch) {
    return doubleDollarMatch[1].trim();
  }
  return trimmed;
}

export function mixedText(value: unknown): LatexInline[] {
  const source = String(value ?? "");
  if (!source) {
    return [text("")];
  }
  const pattern =
    /\\\(([\s\S]*?)\\\)|\\\[([\s\S]*?)\\\]|\$\$([\s\S]*?)\$\$|\$([^$\n]+?)\$|([A-Za-z0-9()=,+./:_{}^\-]*\\[A-Za-z]+[A-Za-z0-9{}_^+\-*/=,().:]*)|([A-Za-z](?:[_^]\{[^{}\n]{1,80}\})+)/g;
  const parts: LatexInline[] = [];
  let cursor = 0;
  for (const match of source.matchAll(pattern)) {
    const index = match.index ?? 0;
    if (index > cursor) {
      parts.push(text(source.slice(cursor, index)));
    }
    const explicitLatexFragment = match[5] ?? match[6] ?? "";
    const tex = match[1] ?? match[2] ?? match[3] ?? match[4] ?? explicitLatexFragment;
    if (explicitLatexFragment) {
      const trailing = tex.match(/([,.;:]+)$/)?.[1] ?? "";
      const mathPart = trailing ? tex.slice(0, -trailing.length) : tex;
      if (mathPart) {
        parts.push(math(mathPart));
      }
      if (trailing) {
        parts.push(text(trailing));
      }
    } else {
      parts.push(math(tex));
    }
    cursor = index + match[0].length;
  }
  if (cursor < source.length) {
    parts.push(text(source.slice(cursor)));
  }
  return parts.length ? parts : [text(source)];
}

export function renderLatexInline(inline: LatexInline): string {
  switch (inline.kind) {
    case "text":
      return escapeLatexText(inline.text);
    case "math":
      return `\\ensuremath{${normalizeMathTex(inline.tex)}}`;
    case "path":
      return renderPath(inline.path);
    case "field":
      return `\\texttt{${escapeLatexText(inline.name)}}`;
    case "rawLatex":
      return inline.latex;
    default:
      return "";
  }
}

export function renderLatexInlines(inlines: LatexInline[]): string {
  return inlines.map((inline) => renderLatexInline(inline)).join("");
}

export function renderLatexBlock(block: LatexBlock): string {
  switch (block.kind) {
    case "section": {
      const command = block.level === 1 ? "section" : block.level === 2 ? "subsection" : "subsubsection";
      return `\\${command}*{${escapeLatexText(block.title)}}`;
    }
    case "paragraph":
      return `\\noindent ${renderLatexInlines(block.content)}\\par`;
    case "items":
      return block.items.length
        ? ["\\begin{itemize}", ...block.items.map((entry) => `\\item ${renderLatexInlines(entry)}`), "\\end{itemize}"].join("\n")
        : "\\noindent [none]\\par";
    case "sourceTex": {
      const title = block.title ? `\\paragraph{${escapeLatexText(block.title)}}` : "";
      return [
        title,
        "\\begin{AutoPhysicistCode}",
        renderVerbatim(block.tex),
        "\\end{AutoPhysicistCode}",
      ]
        .filter(Boolean)
        .join("\n");
    }
    case "table":
      return renderSimpleTable(block.headers, block.rows);
    default:
      return "";
  }
}

export function renderStructuredLatexArtifactBody(blocks: LatexBlock[]): string {
  return blocks.map((block) => renderLatexBlock(block)).filter(Boolean).join("\n\n");
}

export function renderStructuredLatexArtifactDocument(title: string, blocks: LatexBlock[]): string {
  return [
    "\\documentclass[10pt]{article}",
    "\\usepackage[a4paper,margin=0.75in]{geometry}",
    "\\usepackage[utf8]{inputenc}",
    "\\usepackage[T1]{fontenc}",
    "\\usepackage{textcomp}",
    "\\usepackage{amsmath,amssymb}",
    "\\usepackage{xurl}",
    "\\usepackage{fvextra}",
    "\\usepackage[colorlinks=true,linkcolor=blue,urlcolor=blue]{hyperref}",
    "\\usepackage{parskip}",
    "\\setlength{\\parindent}{0pt}",
    "\\DefineVerbatimEnvironment{AutoPhysicistCode}{Verbatim}{fontsize=\\footnotesize,breaklines=true,breakanywhere=true,frame=single,framesep=2mm}",
    "\\emergencystretch=3em",
    "\\sloppy",
    `\\title{${escapeLatexText(title)}}`,
    "\\author{AutoPhysicist}",
    "\\date{}",
    "\\begin{document}",
    "\\maketitle",
    renderStructuredLatexArtifactBody(blocks),
    "\\end{document}",
  ].join("\n");
}

function renderPath(value: string): string {
  const normalized = String(value ?? "")
    .replace(/\\/g, "/")
    .replace(/[{}]/g, "")
    .trim();
  return normalized ? `\\path{${normalized}}` : "\\path{}";
}

function renderVerbatim(value: string): string {
  return String(value ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/\\end\{AutoPhysicistCode\}/g, "\\textbackslash{}end{AutoPhysicistCode}");
}

function renderSimpleTable(headers: string[], rows: string[][]): string {
  const safeHeaders = headers.length ? headers : ["Field", "Value"];
  const columnWidth = Math.max(0.12, Math.min(0.43, 0.92 / safeHeaders.length)).toFixed(2);
  const columnSpec = `|${safeHeaders.map(() => `p{${columnWidth}\\linewidth}`).join("|")}|`;
  const renderRow = (cells: string[]) =>
    `${safeHeaders.map((_, index) => escapeLatexText(cells[index] ?? "")).join(" & ")} \\\\`;
  return [
    "\\begin{center}",
    `\\begin{tabular}{${columnSpec}}`,
    "\\hline",
    renderRow(safeHeaders),
    "\\hline",
    ...rows.map((row) => [renderRow(row), "\\hline"].join("\n")),
    "\\end{tabular}",
    "\\end{center}",
  ].join("\n");
}
