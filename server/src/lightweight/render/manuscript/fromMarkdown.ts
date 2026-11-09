// A Markdown manuscript as the fields of the manuscript article (implementation plan M13a item 2; charter 4, 6;
// decisions D9, D14). Ported from the v5 experiment (server/src/v5/renderer.ts:41-73 of that repository,
// manuscriptFromMarkdown): structure only, no summarizing, invented abstract, scientific filtering or repair. A top-level
// heading (#) before anything else is the title (otherwise the title is "Manuscript draft"); sections headed Abstract (or
// 摘要) make the abstract; sections headed References, Bibliography (or 参考文献) are cut into entries at blank lines and at
// lines starting with [n], [@key], n. or a list marker (the id is the bracketed label or key, else reference-N); every other heading opens a
// section, and text before the first heading is a section named "Manuscript".
// Qualified References/Bibliography headings (and/with, a colon or parentheses)
// require explicit labelled entries outside literal fences. Exact headings keep
// historical unnumbered lists, but with explicit numeric or keyed entries their unlabelled
// notes stay authored prose. Fenced examples never become bibliography entries.
// Differences from v5 (M13a B2; the article's own differences are in article.ts):
//   (b) the heading level is kept: # and ## open a section (level 1), ### a subsection (2), #### and deeper a subsubsection (3),
//       as the reading renderer sets them (render/markdown.ts); v5 made every heading a section;
//   (e) the stage's issues and revisions are never merged into the manuscript: v5's caller appended them to the article's
//       "Recorded limitations" (renderer.ts:97-105); there is no such input here.
// Whole-review fixes: title selection has its own state (the authored title may equal the fallback), and fenced literal
// blocks use the same delimiter/length rule as the reading renderer and the article's block parser.
// The current manuscript is decided by registration alone (researchRecords.ts currentManuscriptOf); nothing here, or in
// article.ts, picks a manuscript by its file name (v5 renderer.ts:196 did).

export interface MarkdownManuscript {
  title: string;
  abstract: string;
  /** level 1: \section, 2: \subsection, 3: \subsubsection (article.ts, difference b). */
  sections: { heading: string; text: string; level: 1 | 2 | 3; referenceNotes?: true; omitHeading?: true }[];
  bibliography: { id: string; citation: string; displayLabel?: string }[];
  /** A single authored reference block's position; multiple blocks are not guessed into one position. */
  bibliographyPlacement?: { sectionIndex: number; heading: string };
}

/** The section level of a heading of n marks (#, ## → 1; ### → 2; #### and deeper → 3), as the reading renderer sets them. */
const levelOf = (marks: number): 1 | 2 | 3 => marks <= 2 ? 1 : marks === 3 ? 2 : 3;

const keyedReference = /^\s*\[@([^\s[\]@;]+)\][ \t]+\S/;

/** Reference headings are structural, not a search for identifiers in the body.
 * Preserve exact-heading unnumbered lists and symbolic continuation lines. When
 * explicit numeric or keyed entries occur, separate their unlabelled explanatory prose. */
function referenceParts(heading: string, lines: string[]): { notes: string; citations: string[] } | undefined {
  const exact = /^(?:references|bibliography|参考文献)$/i.test(heading);
  if (!exact && !/^(?:references|bibliography|参考文献)(?:\s+(?:and|with)\s+\S.*|\s*[:：]\s*\S.*|\s*\([^()]+\))$/i.test(heading)) return undefined;
  const parts: { citation: boolean; literal: boolean; explicit: boolean; lines: string[] }[] = [];
  let current: typeof parts[number] | undefined;
  let fence: string | undefined;
  for (const line of lines) {
    if (fence) {
      current!.lines.push(line);
      if (new RegExp("^\\s*" + fence[0] + "{" + fence.length + ",}\\s*$").test(line)) fence = undefined;
      continue;
    }
    if (!line.trim()) { current = undefined; continue; }
    const opening = /^\s*(\x60{3,}|~{3,})/.exec(line);
    const explicit = !opening && (/^\s*(?:\[\d+\]|\d+[.)])\s+\S/.test(line) || keyedReference.test(line));
    const citation = !opening && (explicit || (exact
      ? /^\s*[-*]\s+\S/.test(line) || (!current && /^\s*\[[^[\]\r\n]+\]\s+\S/.test(line))
      : /^\s*\[[^[\]\r\n]+\]\s+\S/.test(line)));
    // A fence interrupts a paragraph even without a blank line. Its example
    // identifiers must never inherit the preceding entry's access identity.
    if (!current || citation || opening) {
      current = { citation, literal: Boolean(opening), explicit, lines: [] };
      parts.push(current);
    }
    current.lines.push(line);
    if (opening) fence = opening[1];
  }
  const oldUnnumbered = exact && !parts.some(part => part.explicit);
  const isCitation = (part: typeof parts[number]) => part.citation || (oldUnnumbered && !part.literal);
  const citations = parts.filter(isCitation).map(part => part.lines.join("\n").trim());
  return citations.length || exact ? {
    notes: parts.filter(part => !isCitation(part)).map(part => part.lines.join("\n").trim()).join("\n\n"), citations,
  } : undefined;
}

/** Structure only. A presentation may omit duplicate author metadata. */
export function manuscriptFromMarkdown(body: string, presentation?: {
  displayLeadingText?: (lines: readonly string[]) => string | undefined;
  omitStandaloneSection?: (heading: string, text: string) => boolean;
}): MarkdownManuscript {
  let title = "Manuscript draft";
  let titleTaken = false;
  const blocks: { heading: string; level: 1 | 2 | 3; lines: string[] }[] = [{ heading: "Manuscript", level: 1, lines: [] }];
  let fence: string | null = null;
  for (const line of body.replace(/\r\n?/g, "\n").split("\n")) {
    if (fence) {
      blocks.at(-1)!.lines.push(line);
      if (new RegExp("^\\s*" + fence[0] + "{" + fence.length + ",}\\s*$").test(line)) fence = null;
      continue;
    }
    const opening = /^\s*(\x60{3,}|~{3,})/.exec(line);
    if (opening) {
      fence = opening[1];
      blocks.at(-1)!.lines.push(line);
      continue;
    }
    const heading = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (heading && heading[1] === "#" && !titleTaken && blocks.length === 1 && !blocks[0].lines.some(item => item.trim())) {
      title = heading[2];
      titleTaken = true;
    } else if (heading) blocks.push({ heading: heading[2], level: levelOf(heading[1].length), lines: [] });
    else blocks.at(-1)!.lines.push(line);
  }
  const sections: MarkdownManuscript["sections"] = [];
  const abstract: string[] = [];
  const bibliography: MarkdownManuscript["bibliography"] = [];
  const bibliographyPlacements: NonNullable<MarkdownManuscript["bibliographyPlacement"]>[] = [];
  for (const [index, block] of blocks.entries()) {
    const projected = index === 0 && titleTaken ? presentation?.displayLeadingText?.(block.lines) : undefined;
    const text = (projected ?? block.lines.join("\n")).trim();
    if (!text) {
      // Preserve an authored parent heading whose content is entirely in its
      // subsections. The initial synthetic block and empty frontmatter alone
      // have no visible heading to keep.
      if (block !== blocks[0] && !/^(abstract|摘要|references|bibliography|参考文献)$/i.test(block.heading))
        sections.push({ heading: block.heading, text, level: block.level });
      continue;
    }
    if (index > 0 && block.level === 1 && (blocks[index + 1]?.level ?? 1) === 1
      && presentation?.omitStandaloneSection?.(block.heading, text)) continue;
    if (/^(abstract|摘要)$/i.test(block.heading)) abstract.push(text);
    else {
      const qualified = referenceParts(block.heading, block.lines);
      if (!qualified) sections.push({ heading: block.heading, text, level: block.level, ...(projected !== undefined ? { omitHeading: true as const } : {}) });
      else {
        if (qualified.citations.length) bibliographyPlacements.push({ sectionIndex: sections.length, heading: block.heading });
        if (qualified.notes) sections.push({ heading: block.heading, text: qualified.notes, level: block.level,
          ...(qualified.citations.length ? { referenceNotes: true as const } : {}) });
        for (const citation of qualified.citations) {
          const identity = keyedReference.exec(citation)?.[1] ?? /^\s*\[([^\]]+)\]/.exec(citation)?.[1] ?? `reference-${bibliography.length + 1}`;
          const marker = /^(?:\[(\d+)\]|(\d+)[.)])\s+/.exec(citation);
          const displayLabel = marker?.[1] ?? marker?.[2];
          bibliography.push({ id: identity, citation: citation.replace(/^(?:\[[^\]]+\]|\d+[.)]|[-*])\s+/, ""),
            ...(displayLabel !== undefined && displayLabel !== String(bibliography.length + 1) ? { displayLabel } : {}) });
        }
      }
    }
  }
  return { title, abstract: abstract.join("\n\n"), sections, bibliography,
    ...(bibliographyPlacements.length === 1 ? { bibliographyPlacement: bibliographyPlacements[0] } : {}) };
}
