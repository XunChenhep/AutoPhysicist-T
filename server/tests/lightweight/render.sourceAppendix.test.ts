// Source and formula appendices of the Source Digest and Source Formula Ledger reading versions (implementation
// plan M7 item 7; charter 10.1; feature preservation FP-D02, FP-D06). A body in the recommended structure gets two
// appendices built only from the body: the source locations it names, and its formulas reordered by the location
// written next to them, with the body's own sentences that use a word of doubt (where the stage task asks it to
// name an extraction problem and its original location) and the words that join a condition to a formula. The
// labels say only where a piece stands in the body; they never classify it (M7 review). A body without that
// structure is a generic body with no appendix. TeX level here; the real XeLaTeX pages are in
// v2/render.sourceAppendix.v2.ts.
import assert from "node:assert/strict";
import test from "node:test";
import { LIGHTWEIGHT_FLOW } from "../../src/generated/lightweightFlow.generated.js";
import { readingVersionTex, READING_VERSION_RENDERER } from "../../src/lightweight/render/readingVersion.js";
import { SOURCE_APPENDIX_STAGES, sourceAppendices, sourceAppendixMarkdown, SUGGESTED_HEADINGS, suggestedHeadingsUsed } from "../../src/lightweight/render/sourceAppendix.js";
import { safeManuscriptMathPreview } from "../../src/services/sourceAuthorityLatexRenderer.js";
import { DIGEST_BODY, LEDGER_BODY } from "./helpers/sourceBodies.js";

const delivery = { incomplete: false, deliveredAt: "2026-09-26T00:00:00.000Z", definitionVersion: LIGHTWEIGHT_FLOW.version, files: [], manuscriptFiles: [],
  issuesAndRevisions: { givenSeparately: false } } as never;
/** Every math text of a Markdown text, as written between its delimiters. */
const mathOf = (text: string) => [...text.matchAll(/\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|(?<![\\$])\$(?!\$)([^$\n]+?)(?<!\\)\$/g)]
  .map(match => (match[1] ?? match[2] ?? match[3] ?? match[4]).trim());

test("the suggested headings the renderer recognizes are those of the stage tasks of the definition", () => {
  const texts = LIGHTWEIGHT_FLOW.stageTexts as Record<string, string>;
  for (const stageId of SOURCE_APPENDIX_STAGES) {
    const line = /Suggested headings \(optional; use, merge, rename or leave out\): ([^\n]+?)\. Issues and revisions/.exec(texts[stageId])?.[1];
    assert.ok(line, `${stageId}: the stage text lists its suggested headings`);
    assert.deepEqual(line.split("; "), [...SUGGESTED_HEADINGS[stageId]], stageId);
  }
});

test("FP-D02 appendix reorders only formulas present in the body", () => {
  for (const [stageId, body] of [["source_resolution_digest", DIGEST_BODY], ["source_formula_ledger", LEDGER_BODY]] as const) {
    const appendices = sourceAppendices(stageId, body)!;
    assert.ok(appendices, `${stageId}: the body uses the recommended structure`);
    const bodyMath = new Set(mathOf(body));
    assert.ok(appendices.formulas.length >= 6, `${stageId}: ${appendices.formulas.length} formulas`);
    for (const formula of appendices.formulas) {
      assert.ok(bodyMath.has(formula.math), `${stageId}: ${formula.math} is a formula of the body`);
      for (const location of formula.locations) assert.ok(body.includes(location), `${stageId}: ${location} is written in the body`);
      for (const problem of formula.problems) assert.ok(body.replace(/\s+/g, " ").includes(problem.replace(/\s+/g, " ")), `${stageId}: the problem sentence is the body's`);
      for (const joined of formula.joined) assert.ok(body.includes(joined), `${stageId}: ${joined} is written in the body`);
    }
    for (const item of appendices.locations) assert.ok(body.includes(item.location), `${stageId}: ${item.location} is written in the body`);
    // The appendix Markdown adds no formula: every math text in it is a formula of the body.
    const markdown = sourceAppendixMarkdown(appendices);
    for (const math of [...mathOf(markdown.formulas), ...mathOf(markdown.locations)]) assert.ok(bodyMath.has(math), `${stageId}: appendix math ${math} is in the body`);
    // Reordered: equation locations by number come first, a formula with no location last; nothing is dropped from the ordered list twice.
    const firsts: (string | null)[] = appendices.formulas.map(formula => formula.tag !== null ? `Eq. (${formula.tag})` : formula.locations[0] ?? null);
    const equationNumbers = firsts.map(first => /^Eqs?\. \((\d+)\)/.exec(first ?? "")?.[1]).filter(Boolean).map(Number);
    assert.deepEqual(equationNumbers, [...equationNumbers].sort((a, b) => a - b), `${stageId}: equations in source order`);
    assert.equal(firsts.indexOf(null) === -1 || firsts.slice(firsts.indexOf(null)).every(first => first === null), true, `${stageId}: formulas without a location come last`);
  }
  // The Ledger's quoted formulas come in the order of their equation numbers although the body lists the entropy (Eq. (3)) after the table.
  const ledger = sourceAppendices("source_formula_ledger", LEDGER_BODY)!;
  assert.deepEqual(ledger.formulas.slice(0, 5).map(formula => formula.locations[0]), ["Eq. (1)", "Eq. (2)", "Eq. (3)", "Eq. (3)", "Eq. (5)"]);
  // A symbol or a value alone is not a formula of the appendix.
  assert.ok(!ledger.formulas.some(formula => formula.math === "T_c" || formula.math === "0.012(4)"));
});

// Named after decision R4 (M7 review, batch 1; renamed in the second post-M8 sweep, M7-35): the appendix quotes the body's
// sentence and the locations it names, and its labels say only where a piece stands; the body, not the appendix, calls
// something an extraction problem or an original location.
test("a sentence with a word of doubt next to a formula is quoted as the body's sentence with the locations it names; one with no listed formula is listed with its locations", () => {
  const digest = sourceAppendices("source_resolution_digest", DIGEST_BODY)!;
  const garbled = digest.formulas.find(formula => formula.math.includes("a_2 t^{?}"))!;
  assert.deepEqual(garbled.problems, ["Eq. (7) is garbled in the extracted text: the exponent of the second term is lost (sections/results.tex lines 12-14); the formula below is as far as it could be read, not a reconstruction."]);
  assert.ok(garbled.locations.includes("Eq. (7)") && garbled.locations.includes("sections/results.tex lines 12-14"));
  assert.deepEqual(digest.problems.map(problem => [problem.text, problem.locations]), [
    ["The value of $a_2$ in Eq. (7) could not be extracted: it appears only as an image in the PDF (page 9).", ["Eq. (7)", "page 9"]]]);
  const markdown = sourceAppendixMarkdown(digest).formulas;
  assert.match(markdown, /- Sentence next to it in the body: Eq\. \(7\) is garbled in the extracted text: the exponent of the second term is lost \(sections\/results\.tex lines 12-14\);/);
  assert.match(markdown, /- Locations named in that sentence: Eq\. \(7\); sections\/results\.tex lines 12-14/);
  assert.match(markdown, /### Sentences with a word of doubt and no listed formula\n\n- The value of \$a_2\$ in Eq\. \(7\) could not be extracted: it appears only as an image in the PDF \(page 9\)\. \(in “Limitations and unknowns”; locations named in it: Eq\. \(7\); page 9\)/);
  const ledger = sourceAppendices("source_formula_ledger", LEDGER_BODY)!;
  const read = ledger.formulas.find(formula => formula.math.startsWith("\\chi_2^B = (a_0"))!;
  assert.deepEqual(read.problems, ["Eq. (7) is uncertain: the exponent of $a_2 t$ is garbled in the extracted text (sections/results.tex lines 12-14)."]);
});

test("FP-D06 greek, sub/superscripts and numbering survive rendering", () => {
  const tex = readingVersionTex({ stageId: "source_formula_ledger", delivery, body: LEDGER_BODY, issues: null });
  const appendix = tex.slice(tex.indexOf("\\section*{Appendix B: Formulas by source location}"));
  assert.ok(appendix.length > 1000, "the formula appendix is present");
  for (const formula of sourceAppendices("source_formula_ledger", LEDGER_BODY)!.formulas) {
    const safe = safeManuscriptMathPreview(formula.math);
    assert.ok(safe, `${formula.math} is in the closed math grammar`);
    assert.ok(appendix.includes(`{\\displaystyle}{${safe}}`), `the appendix typesets ${formula.math} as display mathematics, unchanged by the grammar`);
  }
  for (const piece of ["\\mu_B", "\\chi_2^B", "T^4", "\\beta", "\\epsilon", "\\hat{\\mu}_B^n", "\\alpha_s", "\\Lambda_{\\overline{\\mathrm{MS}}}"]) assert.ok(appendix.includes(piece), piece);
  // Numbering: the entries are numbered in order, the locations keep their equation numbers, and a \tag of the body is kept.
  const numbers = [...appendix.matchAll(/\\textbf\{B(\d+)\.\}/g)].map(match => Number(match[1]));
  assert.deepEqual(numbers, numbers.map((_, index) => index + 1));
  // Each entry is kept together on a page (its line is never left at the foot of a page without its formula).
  assert.equal([...appendix.matchAll(/\\needspace\{6\\baselineskip\}\n\\textbf\{B\d+\.\}/g)].length, numbers.length);
  assert.match(appendix, /Next to Eq\. \(1\); main\.tex lines 40-42/);
  const digest = readingVersionTex({ stageId: "source_resolution_digest", delivery, body: DIGEST_BODY, issues: null });
  assert.match(digest, /Tagged \(2\)/);
  const digestAppendix = digest.slice(digest.indexOf("\\section*{Appendix B: Formulas"));
  assert.ok(digestAppendix.startsWith("\\section*{Appendix B: Formulas"));
  assert.match(digestAppendix, /\\begin\{equation\*\}\n\\frac\{P\}\{T\^4\} = \\frac\{1\}\{V T\^3\} \\ln Z\(T, \\mu_B\) \\tag\{2\}\n\\end\{equation\*\}/);
  // Notation outside the closed math grammar stays literal in the body (the appendix does not list it: it states no relation).
  assert.ok(digest.includes("\\$\\textbackslash{}eosmacro\\{T\\}\\$"), "kept literally");
  assert.ok(!digestAppendix.includes("eosmacro"));
});

test("appendices only for Source Digest and Formula Ledger bodies in the recommended structure: a generic body, a single suggested heading and other stages have none, and the delivery record says why", () => {
  assert.equal(READING_VERSION_RENDERER, "lightweight-reading-v19", "v19 preserves deployed reading typography, including bounded label/display layout; source appendix extraction remains unchanged");
  const generic = "# Source notes\n\nThe partition function $$Z = \\sum_n e^{-\\beta E_n}$$ is Eq. (1).\n";
  for (const stageId of SOURCE_APPENDIX_STAGES) {
    assert.equal(sourceAppendices(stageId, generic), null);
    const tex = readingVersionTex({ stageId, delivery, body: generic, issues: null });
    assert.ok(!tex.includes("Appendix A: Source locations"), `${stageId}: no appendix`);
    assert.match(tex, /No source or formula appendix: the body does not use the recommended structure of this stage \(fewer than 2 of its suggested headings\), so it is typeset as a generic body\./);
  }
  assert.deepEqual(suggestedHeadingsUsed("source_formula_ledger", "## Equations\n\n$$a = b$$\n"), ["Equations"]);
  assert.equal(sourceAppendices("source_formula_ledger", "## Equations\n\n$$a = b$$\n"), null, "one suggested heading is not the recommended structure");
  // Numbered, emphasized or qualified headings still count; another stage never gets appendices.
  assert.deepEqual(suggestedHeadingsUsed("source_formula_ledger", "## 1. Overview\n\n## **Equations (central)**\n\n### A.2 Coverage:\n"), ["Overview", "Coverage", "Equations"]);
  const survey = readingVersionTex({ stageId: "literature_survey", delivery, body: LEDGER_BODY, issues: null });
  assert.ok(!survey.includes("Appendix A: Source locations") && !survey.includes("No source or formula appendix"), "other stages are unchanged");
  const ledger = readingVersionTex({ stageId: "source_formula_ledger", delivery, body: LEDGER_BODY, issues: "Eq. (7) to be compared with the PDF." });
  assert.match(ledger, /The source and formula appendices that follow are generated from the body, which uses the suggested headings Overview, Coverage, Equations, Parameters and quantities, Statements and constraints, Source consistency findings, Notes for later use; they repeat its locations, formulas and sentences in another order, and their labels say only where each piece stands in the body\./);
  assert.ok(ledger.indexOf("\\section*{Issues and revisions}") < ledger.indexOf("\\textbf{Delivery record}")
    && ledger.indexOf("\\textbf{Delivery record}") < ledger.indexOf("\\clearpage\n\\section*{Appendix A: Source locations named in the body}")
    && ledger.indexOf("Appendix A:") < ledger.indexOf("\\section*{Appendix B: Formulas by source location}"), "body, issues, delivery record, then the appendices from a new page");
  // The locations shown with a sentence are the ones that sentence names.
  assert.match(sourceAppendixMarkdown(sourceAppendices("source_resolution_digest", DIGEST_BODY)!).formulas, /- Locations named in that sentence: Eq\. \(7\); sections\/results\.tex lines 12-14\n/);
});

test("the labels say only where a piece stands in the body: a sentence with a word of doubt about the physics is quoted as the body's sentence with the locations it names, never called an extraction problem, and no location is called the formula's origin (M7 review)", () => {
  const body = [
    "## Overview", "", "Constructed engineering fixture (M7 review): not research.", "",
    "## Equations", "",
    "- The second-order susceptibility $\\chi_2 = \\partial^2 p/\\partial\\mu^2$ (Eq. (5)). The sign convention of $\\chi_2 = \\partial^2 p/\\partial\\mu^2$ is ambiguous compared with Eq. (3); see Eq. (7).",
    "- The decomposition $p = p_0 + p_1$ is broken into two terms in Sec. 2 by the authors.", "",
    "The physical origin of the shift is unclear in the source (Sec. 4), which leaves the question open.", "",
  ].join("\n");
  const appendices = sourceAppendices("source_formula_ledger", body)!;
  const markdown = sourceAppendixMarkdown(appendices);
  const all = `${markdown.locations}\n${markdown.formulas}`;
  assert.doesNotMatch(all, /extraction problems? stated|original location:/i, "no sentence is classified as an extraction problem and no location as an origin");
  assert.match(markdown.formulas, /- Sentence next to it in the body: The sign convention of \$\\chi_2 = \\partial\^2 p\/\\partial\\mu\^2\$ is ambiguous compared with Eq\. \(3\); see Eq\. \(7\)\.\n- Locations named in that sentence: Eq\. \(3\); Eq\. \(7\)/);
  assert.match(markdown.formulas, /- Sentence next to it in the body: The decomposition \$p = p_0 \+ p_1\$ is broken into two terms in Sec\. 2 by the authors\.\n- Locations named in that sentence: Sec\. 2/);
  assert.match(markdown.formulas, /### Sentences with a word of doubt and no listed formula\n\n- The physical origin of the shift is unclear in the source \(Sec\. 4\), which leaves the question open\. \(in “Equations”; locations named in it: Sec\. 4\)/);
  // The introduction says how the sentences are picked and what the labels do not claim.
  assert.match(markdown.formulaParts.intro, /These sentences are picked by their words alone, so one may concern the physics rather than the extraction, and a location it names may be one it compares with\./);
  const tex = readingVersionTex({ stageId: "source_formula_ledger", delivery, body, issues: null });
  assert.doesNotMatch(tex, /Extraction problem|Original location|add nothing/);
  assert.match(tex, /their labels say only where each piece stands in the body\./);
});

test("a condition the body writes on after a formula in the same sentence (for, as, when) is shown with that formula in the body's words, never as a formula of its own (M7 review: Ledger B8 was the limit condition alone)", () => {
  const ledger = sourceAppendices("source_formula_ledger", LEDGER_BODY)!;
  assert.ok(!ledger.formulas.some(formula => formula.math === "T \\to \\infty"), "the limit condition is not listed as a formula");
  const limit = ledger.formulas.find(formula => formula.math === "P/T^4 \\to 19\\pi^2/36")!;
  assert.deepEqual([limit.locations, limit.joined], [["Sec. 2.3"], ["for $T \\to \\infty$"]]);
  assert.match(sourceAppendixMarkdown(ledger).formulas, /\$\$\nP\/T\^4 \\to 19\\pi\^2\/36\n\$\$\n\n- Written with it in the body: for \$T \\to \\infty\$\n/);
  assert.match(readingVersionTex({ stageId: "source_formula_ledger", delivery, body: LEDGER_BODY, issues: null }), /Written with it in the body: for \\APSourceFitMath\{\\textstyle\}\{T \\to \\infty\}/);
  const variants = [
    "## Overview", "", "Constructed engineering fixture (M7 review): not research.", "",
    "## Statements and constraints", "",
    "- $P/T^4 \\to c_{SB}$ as $T \\to \\infty$ (Sec. 2).",
    "- $m_\\pi \\to 0$ when $m_q \\to 0$ (Sec. 3).",
    "- $\\chi_2 \\sim e^{-m/T}$, for $T \\ll m$ (Sec. 4).",
    "- $a = b$ and $c = d$ (Sec. 5).", "",
  ].join("\n");
  assert.deepEqual(sourceAppendices("source_formula_ledger", variants)!.formulas.map(formula => [formula.math, formula.joined]), [
    ["P/T^4 \\to c_{SB}", ["as $T \\to \\infty$"]], ["m_\\pi \\to 0", ["when $m_q \\to 0$"]], ["\\chi_2 \\sim e^{-m/T}", ["for $T \\ll m$"]], ["a = b", []], ["c = d", []]]);
});
