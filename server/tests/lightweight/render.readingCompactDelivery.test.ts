// Neutral presentation checks. No task, queue, provider or scientific program is run.
import assert from "node:assert/strict";
import test from "node:test";
import { literalText, renderMarkdownDocument } from "../../src/lightweight/render/markdown.js";
import { readingVersionTex, READING_VERSION_RENDERER } from "../../src/lightweight/render/readingVersion.js";
import { LEDGER_BODY } from "./helpers/sourceBodies.js";

const delivery = { incomplete: false, deliveredAt: "2026-11-02T00:00:00.000Z", definitionVersion: "neutral-v1", files: [] as string[], manuscriptFiles: [] as string[],
  issuesAndRevisions: { givenSeparately: false, path: null } };
const compactStart = "\\begingroup\\small\\setlength{\\parskip}{0pt}";

test("reading v16 opts only its delivery metadata into compact, page-breakable typography", () => {
  const input = { stageId: "reference_intake" as const, delivery, body: "## Materials\n\nAll supplied records are listed.", issues: null };
  const before = JSON.stringify(input), tex = readingVersionTex(input);
  assert.equal(READING_VERSION_RENDERER, "lightweight-reading-v19");
  assert.ok(tex.includes(compactStart));
  assert.ok(tex.includes("\\needspace{2\\baselineskip}\n\\noindent\\textbf{Delivery record}\\quad "));
  assert.ok(!tex.includes("\\section*{Delivery record}"));
  assert.ok(tex.includes("\\needspace{5\\baselineskip}\n\\section*{Materials}"), "scientific body heading reserve is unchanged");
  assert.equal(JSON.stringify(input), before, "presentation cannot mutate source delivery/body");
});

test("ordinary literal sections keep historical heading, spacing and line paragraphs", () => {
  const tex = renderMarkdownDocument({ title: "Neutral", notices: [], body: "Body.", sections: [{ heading: "Delivery record", lines: ["First.", "Second."] }] });
  assert.ok(tex.includes("\\needspace{5\\baselineskip}\n\\section*{Delivery record}\nFirst.\\par\nSecond.\\par"));
  assert.ok(!tex.includes(compactStart));
});

test("compact delivery retains each metadata sentence once, including the complete long file list", () => {
  const files = Array.from({ length: 80 }, (_, n) => `stages/01-reference_intake/files/neutral-${n}.txt`);
  const input = { stageId: "reference_intake" as const, delivery: { ...delivery, incomplete: true, files, manuscriptFiles: [files[0]], issuesAndRevisions: { givenSeparately: true, path: "neutral/issues.md" } }, body: "Body.", issues: "A recorded limitation." };
  const before = JSON.stringify(input), tex = readingVersionTex(input), footer = tex.slice(tex.indexOf(compactStart), tex.indexOf("\\endgroup", tex.indexOf(compactStart)));
  for (const text of ["Stage 01: Reference Intake (reference_intake).", "Delivered 2026-11-02T00:00:00.000Z under flow definition neutral-v1, registered as an incomplete delivery.",
    "Issues and revisions were given separately (shown above).", `Files delivered with this stage: ${files.map((_, n) => `neutral-${n}.txt${n === 0 ? " (manuscript file)" : ""}`).join("; ")}.`]) {
    assert.equal(footer.split(literalText(text)).length - 1, 1, text);
  }
  assert.ok(tex.indexOf("\\section*{Issues and revisions}") < tex.indexOf("\\textbf{Delivery record}"));
  assert.ok(!/\\(?:begin\{(?:minipage|samepage)|nopagebreak)/.test(footer), "long metadata may break across pages");
  assert.equal(JSON.stringify(input), before);
});

test("compact metadata keeps literal escaping and never executes source text", () => {
  const text = String.raw`A_%&{x} \input{outside} \write18{unsafe} μ`;
  const tex = renderMarkdownDocument({ title: "Neutral", notices: [], body: "Body.", sections: [{ heading: text, lines: [text], compact: true }] });
  assert.equal(tex.split(literalText(text)).length - 1, 2);
  assert.ok(!tex.includes(String.raw`\input{outside}`));
  assert.ok(!tex.includes(String.raw`\write18{unsafe}`));
});

test("explicit page starts remain explicit even for compact literal metadata", () => {
  const tex = renderMarkdownDocument({ title: "Neutral", notices: [], body: "Body.", sections: [{ heading: "Record", lines: ["Complete."], compact: true, newPage: true }] });
  assert.ok(tex.includes("\\clearpage\n" + compactStart));
  assert.ok(tex.includes("\\textbf{Record}\\quad Complete.\\par"));
});

test("empty compact metadata remains a labeled block without inventing record content", () => {
  const tex = renderMarkdownDocument({ title: "Neutral", notices: [], body: "Body.", sections: [{ heading: "Record", lines: [], compact: true }] });
  assert.ok(tex.includes("\\noindent\\textbf{Record}\\quad \\par"));
  assert.ok(!tex.includes("undefined"));
});

test("near-boundary scientific text keeps its original glyphs and normal sizing before the compact record", () => {
  const body = Array.from({ length: 25 }, (_, n) => `Paragraph ${n}: neutral boundary text.`).join("\n\n");
  const tex = readingVersionTex({ stageId: "reference_intake", delivery, body, issues: null });
  const start = tex.indexOf(compactStart);
  for (let n = 0; n < 25; n++) {
    const at = tex.indexOf(`Paragraph ${n}: neutral boundary text.`);
    assert.ok(at >= 0 && at < start);
  }
  assert.ok(!/\\small(?![A-Za-z])/.test(tex.slice(tex.indexOf("\\begin{document}"), start)), "only metadata font is reduced");
  assert.ok(!tex.slice(start).includes("\\needspace{5\\baselineskip}"));
});

test("generic-source appendix explanation remains complete in compact metadata", () => {
  const tex = readingVersionTex({ stageId: "source_resolution_digest", delivery, body: "A generic, fully retained digest.", issues: null });
  assert.ok(tex.includes(literalText("No source or formula appendix: the body does not use the recommended structure of this stage (fewer than 2 of its suggested headings), so it is typeset as a generic body.")));
  const bodyAt = tex.indexOf("A generic, fully retained digest.");
  assert.ok(bodyAt >= 0 && bodyAt < tex.indexOf(compactStart));
});

test("source appendices retain their content, ordering and own page start after compact metadata", () => {
  const tex = readingVersionTex({ stageId: "source_formula_ledger", delivery, body: LEDGER_BODY, issues: "A neutral recorded limitation." });
  const record = tex.indexOf("\\textbf{Delivery record}"), appendix = tex.indexOf("\\clearpage\n\\section*{Appendix A: Source locations named in the body}"), issues = tex.indexOf("\\section*{Issues and revisions}");
  assert.ok(issues >= 0 && record > issues);
  assert.ok(appendix > record);
  assert.ok(tex.indexOf("\\section*{Appendix B: Formulas by source location}") > appendix);
  assert.ok(tex.includes(literalText("The source and formula appendices that follow are generated from the body, which uses the suggested headings Overview, Coverage, Equations, Parameters and quantities, Statements and constraints, Source consistency findings, Notes for later use; they repeat its locations, formulas and sentences in another order, and their labels say only where each piece stands in the body.")));
  assert.ok(tex.includes("A neutral recorded limitation."));
});

test("compact font and spacing are closed before a later ordinary section", () => {
  const tex = renderMarkdownDocument({ title: "Neutral", notices: [], body: "Body.", sections: [
    { heading: "Record", lines: ["Complete record."], compact: true }, { heading: "Later", lines: ["Normal section."] },
  ] });
  const start = tex.indexOf(compactStart), end = tex.indexOf("\\endgroup", start), later = tex.indexOf("\\section*{Later}");
  assert.ok(start >= 0 && end > start && later > end);
  assert.ok(tex.includes("\\needspace{5\\baselineskip}\n\\section*{Later}\nNormal section.\\par"));
});
