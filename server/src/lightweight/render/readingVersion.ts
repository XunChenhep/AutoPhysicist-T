// Reading version of a stage delivery (implementation plan M5 item 4; charter 4, 10.1). Ported from
// the v5 experiment's stage renderer (server/src/v5/renderer.ts) and rewritten for the lightweight
// flow: the content follows the stage body, whatever structure it has (the recommended structure of the
// stage task, or none, in which case it is typeset as a generic body); the page layout is the original
// template's. Source Digest and Formula Ledger add their source and formula appendices when the body uses
// the recommended structure of the stage (M7; render/sourceAppendix.ts: only locations and formulas already
// in the body, reordered). The manuscript (REVTeX with BibTeX, M13a; render/manuscript/) is a PDF of its
// own beside the reading version, which every stage keeps (decision D10).
// Nothing is summarized, filtered, repaired or added: the body, the issues and revisions and the file
// names of the delivery are shown as recorded. Internal state, long paths and checksums stay out of
// the document (they are in the delivery record and the status files).
import type { DeliveryRecord } from "../commit.js";
import { stageIndex, stageLabel, type StageId } from "../stages.js";
import { renderMarkdownDocument, type ReadingSection } from "./markdown.js";
import { isSourceAppendixStage, RECOMMENDED_STRUCTURE_MINIMUM, sourceAppendices, sourceAppendixMarkdown } from "./sourceAppendix.js";

/**
 * v2 (M7): the source and formula appendices of Source Digest and Formula Ledger. v3 (after M9, batch other-flow):
 * text characters the text font lacks have a glyph (superscripts, subscripts, symbols, Latin letters), code breaks after
 * its punctuation, tables take widths by their content, and the appendices' location and relation patterns were widened
 * (render/markdown.ts, render/sourceAppendix.ts). v4 (M13a B0, M12b defect 1; decision D15): a table's data cells start
 * with {}, so a first cell starting with [ or * is set as written (a [ had made the compile fail, a * was lost), and a
 * <br> in a table cell outside code and mathematics is a line break, in the table and in its row details
 * (render/markdown.ts tableCellLines, tableCellLineBreak); the TeX of every table changed, so the renderer says so.
 * v5 (M18): closed links to local paths retain their label and complete breakable destination, as HTTP links do;
 * code and mathematical spans remain untouched. v6: reading-only inert boldsymbol
 * wrappers accept one complete group or safe TeX token through the protected
 * grammar. The shared historical defaults and manuscript parser are unchanged.
 * v7 additionally interprets escaped LF/CRLF/tab as inert control-space, only
 * for reading typography and only through the same complete protected grammar.
 * Paired row breaks and unsupported notation retain their original fallback.
 * v8 adds the inert zero-argument relations mid and perp for reading typography
 * through the same complete grammar. Historical shared/manuscript defaults,
 * unknown-command fallback and existing attempt bytes remain unchanged.
 * v9 adds reading-only Pr/boxed typography through matching closed-grammar
 * surrogates, and reuses full-width row details for long parenthesized table
 * math. Original commands, operands and complete table entries are retained.
 * v10 adds reading-only negation before a finite set of inert relations. Both
 * original tokens survive full protected-grammar validation without merging.
 * v11 adds the inert longmapsto relation through the reading-only opt-in.
 * Its original control token is restored after complete grammar validation.
 * v12 preserves all deployed v11 opt-ins and adds bounded numeric horizontal
 * spacing. Existing attempts and historical shared defaults stay unchanged.
 * v13 adds the inert iff relation through the same reading-only grammar and
 * restores its original token without widening historical shared defaults.
 * v14 represents an en dash inside a flat literal text argument with a grouped
 * TeX text ligature, then validates the complete expression as before. Other
 * Unicode, commands and historical attempts keep their original behavior.
 * v15 admits smallmatrix in inline reading math after the same complete
 * grammar validation, with row breaks only inside that environment. Other
 * inline environments and display-only controls keep their literal fallback;
 * ordinary Markdown, Source and manuscript defaults stay unchanged.
 * v16 keeps every delivery-record sentence in locally compact, page-breakable
 * metadata rather than reserving a full section heading at a page boundary.
 * Complete short table mathematics is measured by its displayed content,
 * while long or unsafe cells retain the existing full-width fallback.
 * Scientific body and appendix typography keep their existing sizes and rules.
 * v17 admits reading-only hbox with one flat inert ASCII text group, through
 * complete protected-grammar validation and exact wrapper restoration. Bare,
 * dimensioned or nested hbox notation retains the complete literal fallback.
 * v18 keeps short standalone bold labels with ordinary prose, and fits only
 * validated ordinary terminal-tag displays whose actual width is within ten
 * percent of linewidth. Boxed untagged split displays keep their rows and
 * alignment using aligned. The math grammar and saved attempts stay exact.
 */
export const READING_VERSION_RENDERER = "lightweight-reading-v19";

export interface ReadingInput {
  stageId: StageId;
  delivery: Pick<DeliveryRecord, "incomplete" | "deliveredAt" | "definitionVersion" | "files" | "manuscriptFiles" | "issuesAndRevisions">;
  body: string;
  /** The issues and revisions of the delivery when given separately. */
  issues: string | null;
}

const READER_NOTICE = "Recorded stage content. Mathematical typography does not establish scientific correctness or publication readiness. Unsupported notation remains literal; the original stage files keep the complete text.";

/** The TeX of a stage's reading version. */
export function readingVersionTex(input: ReadingInput): string {
  const number = String(stageIndex(input.stageId) + 1).padStart(2, "0");
  const notices = [READER_NOTICE];
  if (input.delivery.incomplete) notices.push("This stage was registered as an incomplete delivery: its answer remained truncated or empty after the continuations and the wrap-up request, and it is shown as received.");
  const sections: ReadingSection[] = [];
  // undefined: a stage without source and formula appendices; null: the body does not use the recommended structure.
  const appendices = isSourceAppendixStage(input.stageId) ? sourceAppendices(input.stageId, input.body) : undefined;
  if (input.issues !== null && input.issues.trim()) sections.push({ heading: "Issues and revisions", markdown: input.issues });
  const stageDirectoryPrefix = /^stages\/[^/]+\/files\//;
  const files = input.delivery.files.map(file => {
    const name = file.replace(stageDirectoryPrefix, "");
    return (input.delivery.manuscriptFiles ?? []).includes(file) ? `${name} (manuscript file)` : name;
  });
  sections.push({ heading: "Delivery record", compact: true, lines: [
    `Stage ${number}: ${stageLabel(input.stageId)} (${input.stageId}).`,
    `Delivered ${input.delivery.deliveredAt} under flow definition ${input.delivery.definitionVersion}${input.delivery.incomplete ? ", registered as an incomplete delivery" : ""}.`,
    input.delivery.issuesAndRevisions.givenSeparately ? "Issues and revisions were given separately (shown above)." : "Issues and revisions were not given separately in this delivery.",
    files.length ? `Files delivered with this stage: ${files.join("; ")}.` : "No files were delivered with this stage besides its body.",
    ...(appendices === undefined ? [] : appendices
      ? [`The source and formula appendices that follow are generated from the body, which uses the suggested headings ${appendices.usedHeadings.join(", ")}; they repeat its locations, formulas and sentences in another order, and their labels say only where each piece stands in the body.`]
      : [`No source or formula appendix: the body does not use the recommended structure of this stage (fewer than ${RECOMMENDED_STRUCTURE_MINIMUM} of its suggested headings), so it is typeset as a generic body.`]),
  ] });
  if (appendices) {
    const markdown = sourceAppendixMarkdown(appendices);
    sections.push({ heading: "Appendix A: Source locations named in the body", markdown: markdown.locations, newPage: true },
      // Each formula entry is kept together on a page with its line (a page break between them read as a formula without its location).
      { heading: "Appendix B: Formulas by source location", blocks: [{ markdown: markdown.formulaParts.intro, keepTogether: false },
        ...markdown.formulaParts.entries.map(entry => ({ markdown: entry, keepTogether: true })),
        ...(markdown.formulaParts.problems ? [{ markdown: markdown.formulaParts.problems, keepTogether: true }] : [])] });
  }
  return renderMarkdownDocument({ title: `Stage ${number}: ${stageLabel(input.stageId)}`, notices, body: input.body, sections },
    { boldsymbol: true, relationSymbols: true, probabilityAndBoxes: true, negatedRelations: true, parenthesizedTableMath: true, compactTableMath: true, horizontalSpacing: true, textPunctuation: true, inlineSmallmatrix: true, flatHbox: true, standaloneBoldKeepWithNext: true, boundedTaggedDisplayFit: true, controlWhitespace: "reading-control-whitespace-v1" });
}
