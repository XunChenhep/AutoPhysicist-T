// The sentences of the manuscript stages that definition 0.8.0 wrote or keeps (implementation plan M13a items 1 and 5; design Part F,
// decisions D27 and D28), word for word, for the tests that pin them: flowDefinition.test.ts (the definition and its export),
// promptBearingManuscript.test.ts (every actual request of stages 22-25) and v2/render.manuscript.v2.ts (the typesetting sentence of
// stage 22, built clause by clause with the real XeLaTeX). Each sentence describes what the engine does since M13a parts A-E ("engine
// first, sentences after"): the registration rules (researchRecords.ts currentManuscriptOf), the request's label of a manuscript file
// (request.ts currentManuscriptLabel), the manuscript PDF (render/manuscript/), the matching of the references (referenceMatch.ts) and
// the local part of the Final Report (localConclusion.ts). Engineering fixture text only.
import type { StageId } from "../../../src/lightweight/stages.js";

/** Stage 22: the typesetting sentence (part B: render/manuscript/plan.ts, fromMarkdown.ts, article.ts, figures.ts, revtexSource.ts; rulings J2, J27). */
export const STAGE_22_TYPESETTING = "After the delivery the application makes a PDF of the manuscript, besides the stage's reading version; a compilation that fails does not "
  + "hold up the delivery and is reported. REVTeX source, when exactly one of its .tex files declares \\documentclass, is compiled as written with XeLaTeX and BibTeX. "
  + "A Markdown manuscript (one .md file, or the stage body) is typeset in a single-column REVTeX layout: its title is a top-level heading at its start, its abstract "
  + "and references are the sections headed Abstract and References (separate the reference entries with blank lines), and its authors come from the task's author "
  + "information; a <br> in a table cell starts a new line in that cell, and there is no way to ask for a page break. An image of this task that the manuscript "
  + "names by its path in the task (in Markdown as ![caption](path)), such as a figure a program wrote under working/, is included: PNG or JPEG, and in REVTeX "
  + "source also PDF.";

/** The material sentence of stages 23-25 (decision D27-x): registration can remain determined when continue_with_limitation leaves an input unavailable. */
export const CURRENT_MANUSCRIPT_MATERIAL = "When a current manuscript exists, its files are listed with the stage that registered them and any version the user saved "
  + "later, alongside the Evidence Synthesis body; each material heading or the listing at the end states whether it is supplied complete, as marked excerpts or "
  + "by path only, or is unavailable and not supplied.";

/** The three registration sentences of 23:9 and 24:7 and the sentence for a request without a current manuscript. */
export const REVISE_AS_FILE = "A manuscript that so far is a stage body is revised as a manuscript file, for example in Markdown.";
export const CURRENT_IS = "The current manuscript is the most recent set of manuscript files (the Manuscript Draft body while none has been given), or a version of "
  + "it the user saved later; its label in this request says which.";
export const INCOMPLETE_REVISION = "A revision that cannot be completed in this answer is left out: without manuscript files the current manuscript stays as it is, "
  + "and the intended changes go under issues and revisions.";
export const NO_CURRENT_MANUSCRIPT = "If this request includes no current manuscript, say so and, where the material allows, deliver one here as manuscript files.";
/** The sentence 23:9 had until 0.7.0 (the mutation of the prompt-bearing check puts it back). */
export const OLD_23_9 = "If the upstream deliveries contain no manuscript to review, say so and, where the material allows, write one here.";

/** 25:7: the local part of the Final Report (part D: localConclusion.ts LOCAL_CONCLUSION_SECTIONS; decision D24 (b)). */
export const LOCAL_PART = "After this delivery the application adds a separate section, marked as locally generated: whether the flow completed, technical pauses, "
  + "incomplete deliveries and undelivered files, and the models and review modes actually used; a list, by registration time only, of the files and versions "
  + "registered after the last delivered review stage, including that stage's own delivery; and appendices with audit details, a file index and a pre-submission "
  + "checklist. You need not write these; your report is kept as you wrote it.";

/** common/format.md (decision D28: the only common-text change in the original part F, before the later capacity checkpoint). */
export const FORMAT_MANUSCRIPT = "In the three manuscript stages the manuscript itself may be Markdown, or REVTeX source with a BibTeX file, delivered as manuscript files.";

/** Every sentence each manuscript stage's text holds since 0.8.0: the new ones and those kept from 0.1.0 that the plan's item 5 names. */
export const MANUSCRIPT_STAGE_SENTENCES: Record<"manuscript_draft" | "manuscript_review" | "journal_fit_review" | "final_report", readonly string[]> = {
  manuscript_draft: [
    "Write it in full: each part of the chosen form as finished text, not an outline or notes for later.",
    "Do not invent author names, affiliations or acknowledgements (in a Markdown manuscript the application adds the task's author information when it typesets it); where the material gives none, leave them for the user.",
    "Deliver the manuscript as the stage body or as manuscript files.",
    "Manuscript files are given with the manuscript-file separator, for example one Markdown file, or REVTeX source with its BibTeX file; together they are the manuscript, so every text file it needs goes in such a block, and a file given with the ordinary file separator is not part of it.",
    "If you give no manuscript files, the stage body is taken as the manuscript; notes on the writing then go under issues and revisions.",
    "Beside manuscript files, the stage body may say which files make up the manuscript, which output file each number, table and figure comes from, and the choices made in writing; when the body itself is the manuscript, put such notes under issues and revisions.",
    STAGE_22_TYPESETTING,
    "Start with the title, Abstract and Introduction. After Introduction, choose headings that fit the work",
  ],
  manuscript_review: [
    CURRENT_MANUSCRIPT_MATERIAL,
    "When a summary of the local records, or a matching of the references to search and reading records, is included, use it as a pointer and compare it with the text yourself.",
    "When you revise, deliver the revised manuscript as manuscript files; a revision written only in the stage body stays part of the body and does not replace the current manuscript.",
    REVISE_AS_FILE,
    "The most recent set of manuscript files becomes the current manuscript as a whole, so a revision includes every file of the manuscript, unchanged ones such as the bibliography too.",
    CURRENT_IS,
    INCOMPLETE_REVISION,
    "When you revise nothing, no manuscript files are needed and the current manuscript stays as it is.",
    NO_CURRENT_MANUSCRIPT,
  ],
  journal_fit_review: [
    "Give no probability of acceptance.",
    CURRENT_MANUSCRIPT_MATERIAL,
    "When a matching of the references to search and reading records is included, use it as a pointer and check it yourself.",
    REVISE_AS_FILE,
    CURRENT_IS,
    INCOMPLETE_REVISION,
    NO_CURRENT_MANUSCRIPT,
    "The application never marks a manuscript as ready for submission.",
  ],
  final_report: [
    "Link the current manuscript (as its label in this request names it: the stage or the user's edit it comes from), its editable source files,",
    CURRENT_MANUSCRIPT_MATERIAL,
    "From the revision record, say which content was added or substantially changed after its last review.",
    "When a summary of the local records or a matching of the references is included, keep your account consistent with it.",
    LOCAL_PART,
    "Research question and what was done; Original question and its status (if the topic changed); What the work establishes and with what support;",
  ],
};

/** The sentences 0.8.0 replaced: none of them is in any stage text now. */
export const REPLACED_SENTENCES: readonly string[] = [
  "When a current manuscript exists, this request includes its files, each labelled with the stage that registered it and any version the user saved later, and the Evidence Synthesis body; each is complete, as marked excerpts or by path only, as its heading or the listing at the end says.",
  OLD_23_9,
  "You can deliver the manuscript as manuscript files, for example REVTeX source with a BibTeX file; if you give no manuscript files, the stage body is taken as the manuscript.",
  "Suggested headings for the manuscript (optional; use, merge, rename or leave out): Title;",
  "Link the current manuscript, its editable source files,",
  "When a summary of the local records is included, keep your account consistent with it.",
];

export const MANUSCRIPT_STAGE_IDS: readonly StageId[] = ["manuscript_draft", "manuscript_review", "journal_fit_review", "final_report"];
