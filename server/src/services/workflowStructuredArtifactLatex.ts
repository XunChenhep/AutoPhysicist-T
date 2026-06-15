import {
  field,
  items,
  mixedText,
  paragraph,
  pathInline,
  renderStructuredLatexArtifactBody,
  section,
  sourceTexBlock,
  table,
  text,
  type LatexBlock,
  type LatexInline,
} from "./latexArtifactRenderer.js";

// Generic, presentation-only renderer for API-authored workflow artifact text.
// It recognizes layout syntax only: headings, lists, simple Markdown tables,
// fenced blocks, paths, and inline code. Scientific content is not inferred.

export function renderWorkflowStructuredArtifactLatexBody(source: string): string {
  const blocks = parseWorkflowStructuredArtifactText(source);
  return renderStructuredLatexArtifactBody(blocks.length ? blocks : [paragraph("[empty artifact]")]);
}

export function parseWorkflowStructuredArtifactText(source: string): LatexBlock[] {
  const lines = String(source ?? "").replace(/\r\n?/g, "\n").split("\n");
  const blocks: LatexBlock[] = [];
  const paragraphBuffer: string[] = [];
  const flushParagraph = () => {
    const value = paragraphBuffer.splice(0).join(" ").replace(/\s+/g, " ").trim();
    if (value) {
      blocks.push(paragraph(renderWorkflowMixedInlineText(value)));
    }
  };

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index] ?? "";
    const line = rawLine.trim();
    if (!line) {
      flushParagraph();
      continue;
    }

    const fenceMatch = line.match(/^```([A-Za-z0-9_-]+)?\s*$/);
    if (fenceMatch) {
      flushParagraph();
      const codeLines: string[] = [];
      index += 1;
      while (index < lines.length && !/^\s*```\s*$/.test(lines[index] ?? "")) {
        codeLines.push((lines[index] ?? "").replace(/[ \t]+$/g, ""));
        index += 1;
      }
      blocks.push(sourceTexBlock(codeLines.join("\n"), fenceMatch[1] ? `${fenceMatch[1]} block` : "Source block"));
      continue;
    }

    const headingMatch = line.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      flushParagraph();
      const level = headingMatch[1].length <= 1 ? 1 : headingMatch[1].length === 2 ? 2 : 3;
      blocks.push(section(stripMarkdownEmphasis(headingMatch[2] || "").replace(/[.:：]+$/g, ""), level));
      continue;
    }

    const boldHeadingMatch = line.match(/^\*\*([^*\n]{2,160})\*\*:?\s*$/);
    if (boldHeadingMatch) {
      flushParagraph();
      blocks.push(section(stripMarkdownEmphasis(boldHeadingMatch[1] || "").replace(/[.:：]+$/g, ""), 2));
      continue;
    }

    const currentCells = parseMarkdownTableRow(line);
    const nextCells = parseMarkdownTableRow((lines[index + 1] ?? "").trim());
    if (currentCells.length && isMarkdownTableSeparator(nextCells)) {
      flushParagraph();
      const headers = currentCells.map(stripMarkdownEmphasis);
      const rows: string[][] = [];
      index += 2;
      while (index < lines.length) {
        const rowCells = parseMarkdownTableRow((lines[index] ?? "").trim());
        if (!rowCells.length) {
          index -= 1;
          break;
        }
        rows.push(rowCells.map(stripMarkdownEmphasis));
        index += 1;
      }
      blocks.push(table(headers, rows));
      continue;
    }

    if (/^(?:[-*+]\s+|\d+[.)]\s+)/.test(line)) {
      flushParagraph();
      const listEntries: LatexInline[][] = [];
      while (index < lines.length) {
        const itemLine = (lines[index] ?? "").trim();
        const itemMatch = itemLine.match(/^(?:[-*+]\s+|\d+[.)]\s+)(.+)$/);
        if (!itemMatch) {
          index -= 1;
          break;
        }
        listEntries.push(renderWorkflowMixedInlineText(stripMarkdownEmphasis(itemMatch[1] || "")));
        index += 1;
      }
      blocks.push(items(listEntries));
      continue;
    }

    const keyValueMatch = line.match(/^([A-Za-z][A-Za-z0-9 /,()._-]{1,80}):\s+(.+)$/);
    if (keyValueMatch) {
      flushParagraph();
      blocks.push(
        paragraph([
          { kind: "rawLatex", latex: `\\textbf{${escapeLabelForRawLatex(keyValueMatch[1] || "")}:} ` },
          ...renderWorkflowMixedInlineText(keyValueMatch[2] || ""),
        ]),
      );
      continue;
    }

    paragraphBuffer.push(line);
  }

  flushParagraph();
  return blocks;
}

function renderWorkflowMixedInlineText(value: string): LatexInline[] {
  const source = stripMarkdownEmphasis(String(value ?? ""));
  const parts: LatexInline[] = [];
  const pattern = /`([^`\n]{1,260})`|([A-Za-z]:[^\s`]+\.(?:csv|json|pdf|tex|md|txt|py|png|jpg|jpeg))|((?:\.{0,2}\/|autophysicist-output\/|[A-Za-z0-9_.-]+\/)[^\s`]+\.(?:csv|json|pdf|tex|md|txt|py|png|jpg|jpeg))|([A-Za-z0-9_.-]+\.(?:csv|json|pdf|tex|md|txt|py|png|jpg|jpeg))/gi;
  let cursor = 0;
  for (const match of source.matchAll(pattern)) {
    const index = match.index ?? 0;
    if (index > cursor) {
      parts.push(...mixedText(source.slice(cursor, index)));
    }
    const code = match[1];
    const absolutePath = match[2];
    const pathWithDirectory = match[3];
    const fileName = match[4];
    if (code) {
      parts.push(looksLikeArtifactPath(code) ? pathInline(code) : field(code));
    } else if (absolutePath || pathWithDirectory || fileName) {
      parts.push(pathInline(absolutePath || pathWithDirectory || fileName || ""));
    }
    cursor = index + match[0].length;
  }
  if (cursor < source.length) {
    parts.push(...mixedText(source.slice(cursor)));
  }
  return parts.length ? parts : [text(source)];
}

function parseMarkdownTableRow(line: string): string[] {
  if (!/^\|.*\|$/.test(line)) {
    return [];
  }
  return line
    .slice(1, -1)
    .split("|")
    .map((cell) => cell.trim());
}

function isMarkdownTableSeparator(cells: string[]): boolean {
  return cells.length > 0 && cells.every((cell) => /^:?-{3,}:?$/.test(cell));
}

function stripMarkdownEmphasis(value: string): string {
  return String(value ?? "")
    .replace(/\*\*([^*\n]+)\*\*/g, "$1")
    .replace(/__([^_\n]+)__/g, "$1")
    .replace(/\*([^*\n]{2,160})\*/g, "$1");
}

function looksLikeArtifactPath(value: string): boolean {
  const normalized = String(value ?? "").replace(/\\/g, "/").trim();
  return /(?:^|\/)[^/]+\.(?:csv|json|pdf|tex|md|txt|py|png|jpg|jpeg)$/i.test(normalized);
}

function escapeLabelForRawLatex(value: string): string {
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
