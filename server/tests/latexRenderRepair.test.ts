import assert from "node:assert/strict";
import test from "node:test";
import {
  applyWorkflowHeadingStyleToCompleteLatexDocument,
  repairApiAuthoredLatexTypography,
  repairTextEscapedMathInWorkflowLatexBody,
} from "../src/services/orchestrator.js";

test("shared workflow presentation style preserves an API-authored emergency stretch assignment", () => {
  const authoredDocument = [
    "\\documentclass{article}",
    "\\emergencystretch=3em",
    "\\begin{document}",
    "Body",
    "\\end{document}",
  ].join("\n");

  const styledDocument = applyWorkflowHeadingStyleToCompleteLatexDocument(authoredDocument);

  assert.match(styledDocument, /\\emergencystretch=3em/);
  assert.doesNotMatch(styledDocument, /\\setlength\{\\emergencystretch\}\{2em\}/);
  assert.match(styledDocument, /\\patchcmd\{\\section\}/);
  assert.match(styledDocument, /\\hypersetup\{hidelinks\}/);
});

test("shared workflow presentation style preserves an API-authored setlength emergency stretch", () => {
  const authoredDocument = [
    "\\documentclass{article}",
    "\\setlength { \\emergencystretch } { 4em }",
    "\\begin{document}",
    "Body",
    "\\end{document}",
  ].join("\n");

  const styledDocument = applyWorkflowHeadingStyleToCompleteLatexDocument(authoredDocument);

  assert.match(styledDocument, /\\setlength \{ \\emergencystretch \} \{ 4em \}/);
  assert.doesNotMatch(styledDocument, /\\setlength\{\\emergencystretch\}\{2em\}/);
  assert.match(styledDocument, /\\patchcmd\{\\subsection\}/);
  assert.match(styledDocument, /\\hypersetup\{hidelinks\}/);
});

test("shared workflow presentation style injects the emergency stretch default only when unset", () => {
  const authoredDocument = [
    "\\documentclass{article}",
    "% \\emergencystretch=9em is only a comment",
    "\\begin{document}",
    "Body with an escaped percent \\% sign.",
    "Documentation may mention \\verb|\\emergencystretch=9em| without configuring the preamble.",
    "\\end{document}",
  ].join("\n");

  const styledDocument = applyWorkflowHeadingStyleToCompleteLatexDocument(authoredDocument);
  const restyledDocument = applyWorkflowHeadingStyleToCompleteLatexDocument(styledDocument);

  assert.match(styledDocument, /\\setlength\{\\emergencystretch\}\{2em\}/);
  assert.match(styledDocument, /\\patchcmd\{\\subsubsection\}/);
  assert.match(styledDocument, /\\hypersetup\{hidelinks\}/);
  assert.equal(restyledDocument, styledDocument, "presentation injection remains idempotent");
});

test("text-escaped ASCII math is repaired to genuine inline math", () => {
  const cases: Array<[string, string]> = [
    ["GeV\\textasciicircum{}2", "GeV\\(^{2}\\)"],
    ["z\\_h\\textasciicircum{}4", "\\(z_{h}^{4}\\)"],
    ["A\\_t(z)", "\\(A_{t}\\)(z)"],
    ["T\\_c", "\\(T_{c}\\)"],
    ["mu\\_B\\textasciicircum{}2", "\\(\\mu_{B}^{2}\\)"],
    [
      "e\\textasciicircum{}\\{3A(z\\_h)\\}/(4 G5 z\\_h\\textasciicircum{}3)",
      "\\(e^{3A(z_h)}\\)/(4 G5 \\(z_{h}^{3}\\))",
    ],
  ];
  for (const [input, expected] of cases) {
    assert.equal(repairTextEscapedMathInWorkflowLatexBody(input), expected, input);
  }
});

test("math repair never touches paths, URLs, verbatim carriers, or existing math", () => {
  const untouched = [
    "run\\_summary.json",
    "\\texttt{data\\_binding\\_manifest.json}",
    "\\nolinkurl{outputs/deltap\\_map.pdf}",
    "https://a.b/c\\_d",
    "$C_s^2$ and \\(\\mu_B\\)",
    "PoS(CORFU2018)174",
    "data-auto-acquisition/literature-evidence/text\\_representations",
    "\\begin{equation}\nz\\_h\\textasciicircum{}2\n\\end{equation}",
  ];
  for (const input of untouched) {
    assert.equal(repairTextEscapedMathInWorkflowLatexBody(input), input, input);
  }
});

test("math repair is idempotent", () => {
  const inputs = [
    "GeV\\textasciicircum{}2 at z\\_h\\textasciicircum{}4 with run\\_summary.json",
    "the model'$s$ first law and mu\\_B\\textasciicircum{}2 scaling",
  ];
  for (const input of inputs) {
    const once = repairTextEscapedMathInWorkflowLatexBody(input);
    assert.equal(repairTextEscapedMathInWorkflowLatexBody(once), once, input);
  }
});

test("possessive apostrophe-s in math mode is demoted to prose", () => {
  assert.equal(
    repairTextEscapedMathInWorkflowLatexBody("the companion authority'$s$ printed check"),
    "the companion authority's printed check",
  );
  assert.equal(
    repairTextEscapedMathInWorkflowLatexBody("Green'$s$ theorem"),
    "Green's theorem",
  );
});

test("typography repair fixes escape leaks, spaced url args, and doubled periods", () => {
  assert.equal(
    repairApiAuthoredLatexTypography("quote \\textbackslash\\{\\}label\\{eq:BC\\} here"),
    "quote \\textbackslash{}label\\{eq:BC\\} here",
  );
  assert.equal(
    repairApiAuthoredLatexTypography("\\nolinkurl{Source Formula Ledger closed forms}"),
    "Source Formula Ledger closed forms",
  );
  assert.equal(
    repairApiAuthoredLatexTypography("\\nolinkurl{outputs/deltap_map.pdf}"),
    "\\nolinkurl{outputs/deltap_map.pdf}",
  );
  assert.equal(
    repairApiAuthoredLatexTypography("restoration scheme.. Next"),
    "restoration scheme. Next",
  );
  assert.equal(
    repairApiAuthoredLatexTypography("an ellipsis... stays"),
    "an ellipsis... stays",
  );
});

test("typography repair adds break points inside long texttt tokens only", () => {
  const long = "\\texttt{5357a9c7-8745-4ab7-9a47-a90f63f03fcf}";
  const repaired = repairApiAuthoredLatexTypography(long);
  assert.ok(repaired.includes("\\allowbreak{}"), "long token gains break points");
  const short = "\\texttt{main.py}";
  assert.equal(repairApiAuthoredLatexTypography(short), short);
});

test("typography repair deduplicates a title echoed as heading and author suffix", () => {
  const doc = [
    "\\title{Program Planning Handoff}",
    "\\author{AutoPhysicist Workflow --- Program Planning Handoff}",
    "\\maketitle",
    "",
    "\\section*{Program Planning Handoff}",
    "\\section*{Selected Target}",
    "body",
  ].join("\n");
  const repaired = repairApiAuthoredLatexTypography(doc);
  assert.equal(repaired.match(/Program Planning Handoff/g)?.length, 1);
  assert.ok(repaired.includes("\\author{AutoPhysicist Workflow}"));
  assert.ok(repaired.includes("\\section*{Selected Target}"));
});

test("verbatim spans survive both repairs byte-for-byte", () => {
  const verbatimBlock = "\\begin{Verbatim}\nz\\_h\\textasciicircum{}2 .. \\textbackslash\\{\\}label\n\\end{Verbatim}";
  assert.equal(repairTextEscapedMathInWorkflowLatexBody(verbatimBlock), verbatimBlock);
  assert.equal(repairApiAuthoredLatexTypography(verbatimBlock), verbatimBlock);
});

test("chained multi-segment subscripts collapse to one legal script group", () => {
  const output = repairTextEscapedMathInWorkflowLatexBody("mu\\_B\\_CEP");
  assert.equal(output, "\\(\\mu_{B,CEP}\\)");
  assert.ok(!/_\{[^{}]*\}_\{/.test(output), "no adjacent double subscript may survive");
});

test("math reserved inside a later-reserved verbatim block is restored without sentinel leaks", () => {
  const nested = [
    "\\begin{Verbatim}",
    "$$\\zeta/s = 1/(4\\pi)$$",
    "\\[ D_B = \\sigma_B/\\chi_2 \\]",
    "\\begin{equation}x=1\\end{equation}",
    "\\end{Verbatim}",
  ].join("\n");
  const input = `Before $a_b$ text.\n${nested}\nAfter \\(c_d\\) text.`;
  const output = repairTextEscapedMathInWorkflowLatexBody(input);
  assert.equal(output, input);
  assert.ok(!/APMATHRSV/.test(output), "no reservation sentinel may leak into the output");
  assert.ok(!/[\uE000-\uF8FF]/.test(output), "no private-use sentinel characters may leak");
});

test("a braced script that swallowed a reserved math span is left unconverted", () => {
  // Real defect (Source Digest, run 3e102823): a genuine \(z_h\) span is set aside as a
  // reservation sentinel before script repair runs, the escaped braced subscript then
  // swallows that sentinel, and restoration re-inserts \(z_h\) inside the fresh math the
  // subscript just opened -- xelatex rejects the result with "Bad math environment
  // delimiter". Such a chain must be left exactly as written instead.
  const input = "I\\_\\{\\(z_h\\)\\}";
  const output = repairTextEscapedMathInWorkflowLatexBody(input);
  assert.ok(!/\\\([^()]*\\\(/.test(output), `math must not nest inside math: ${output}`);
  assert.ok(!/APMATHRSV/.test(output), `no reservation sentinel may leak: ${output}`);
  assert.ok(output.includes("\\(z_h\\)"), `the reserved span must survive verbatim: ${output}`);
});

test("a script suffix after a reserved span does not wrap another reserved span", () => {
  // Same nesting failure by the other route: the suffix repair attaches scripts to an
  // already-reserved span, so a script that itself carries a sentinel would open math
  // around a span that restores to math.
  const input = "$\\Delta$\\textasciicircum{}\\{\\(n\\)\\}";
  const output = repairTextEscapedMathInWorkflowLatexBody(input);
  assert.ok(!/\\\([^()]*\\\(/.test(output), `math must not nest inside math: ${output}`);
  assert.ok(!/APMATHRSV/.test(output), `no reservation sentinel may leak: ${output}`);
  assert.ok(output.includes("$\\Delta$"), `the reserved span must survive verbatim: ${output}`);
});

test("a script suffix after a reserved span is still attached when it carries no sentinel", () => {
  // Negative control for the two guards above: the ordinary case must keep working, so
  // the guards cannot be satisfied by simply refusing to convert anything.
  const output = repairTextEscapedMathInWorkflowLatexBody("$\\Delta$\\textasciicircum{}2");
  assert.ok(output.includes("^{2}"), `an ordinary script suffix must still convert: ${output}`);
  assert.ok(output.includes("$\\Delta$"), `the reserved span must survive verbatim: ${output}`);
});

test("a plain escaped exponent with no reservation still converts in full", () => {
  // Second negative control, on the chain-repair path.
  const output = repairTextEscapedMathInWorkflowLatexBody("e\\textasciicircum{}\\{-3A(z\\_h)\\}");
  assert.strictEqual(output, "\\(e^{-3A(z_h)}\\)");
});
