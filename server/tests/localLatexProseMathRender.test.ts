import assert from "node:assert/strict";
import test from "node:test";
import {
  collectProseMathLatexPresentationIssues,
  downgradeLocalLatexEquationProbeBlocks,
  extractLocalLatexEquationProbeIds,
  isLocalFirstReportLatexStageExcluded,
  latexSourceValueBlocksMathPromotion,
  renderArtifactValueAsLatex,
  renderWorkflowLatexLocalFallback,
  sciEscapeLatexProse,
  stripLocalLatexEquationProbeSentinels,
} from "../src/services/orchestrator.js";

// ---------------------------------------------------------------------------
// Byte-exact positive corpus: defect strings from the render-defect scan, with
// the exact expected local-renderer output.
// ---------------------------------------------------------------------------

const BYTE_EXACT_CASES: Array<[string, string]> = [
  // A1: identifier -> math misclassification fixes
  ["f_0 is fixed by the", String.raw`\(f_{0}\) is fixed by the`],
  ["susceptibilities chi_2, chi_4, chi_6", String.raw`susceptibilities \(\chi_{2}\), \(\chi_{4}\), \(\chi_{6}\)`],
  ["3 mu_q", String.raw`3 \(\mu_{q}\)`],
  // B1: operator sub/superscript chains
  ["int_{T_0}^{T}", String.raw`\(\int_{T_{0}}^{T}\)`],
  ["int_a", String.raw`\(\int_{a}\)`],
  // B5 + B4: arrows and relation grouping
  ["mu -> 0", String.raw`\(\mu \to 0\)`],
  ["thermodynamics -> trajectories -> experiment-facing mapping",
    String.raw`thermodynamics \(\to\) trajectories \(\to\) experiment-facing mapping`],
  ["T ~ 89.4 MeV", String.raw`\(T \sim 89.4\) MeV`],
  // B8: derivative extensions
  ["dP/dmu at fixed T", String.raw`\(dP/d\mu\) at fixed T`],
  ["df = -s dT", String.raw`\(df = -s dT\)`],
  // B7: capital-base function heads
  ["Tc(mu=1) difference", String.raw`\(T_{c}(\mu=1)\) difference`],
  // B3 (+B4): evaluation bars
  ["dT/dz_h|_mu = 0", String.raw`\(dT/dz_{h}\bigr|_{\mu} = 0\)`],
  // B6 (+B4): anchored caret with bracket base
  ["(mu_B/T)^{6}", String.raw`\((\mu_{B}/T)^{6}\)`],
  // B4: relation-level merging (dominant defect class D3)
  ["f(T; mu) = f_0(mu) - int_{T_0}^{T} s(T'; mu) dT'",
    String.raw`\(f(T; \mu) = f_{0}(\mu) - \int_{T_{0}}^{T} s(T'; \mu) dT'\)`],
  ["n_B(T, mu) = [P(T, mu + h) - P(T, mu - h)] / (2h)",
    String.raw`\(n_{B}(T, \mu) = [P(T, \mu + h) - P(T, \mu - h)] / (2h)\)`],
  ["mu_r(z_h) = 4 pi e^{3A} Delta / (k r z_h^3)",
    String.raw`\(\mu_{r}(z_{h}) = 4 \pi e^{3A} \Delta / (k r z_{h}^{3})\)`],
  // B2: function-word call notation
  ["min_T sqrt((mu_r(T) - mu_CEP)^2 + (T - T_CEP)^2)",
    String.raw`\(\min_{T}\) \(\sqrt{(\mu_{r}(T) - \mu_{\mathrm{CEP}})^{2} + (T - T_{\mathrm{CEP}})^{2}}\)`],
];

test("prose-math renderer: byte-exact defect-string corpus", () => {
  for (const [input, expected] of BYTE_EXACT_CASES) {
    assert.equal(sciEscapeLatexProse(input), expected, JSON.stringify(input));
  }
});

// ---------------------------------------------------------------------------
// Guards: identifiers, filenames, and word-glue sequences stay untouched.
// ---------------------------------------------------------------------------

test("prose-math renderer: guard corpus (no false merges, tt preserved)", () => {
  const cases: Array<[string, string]> = [
    ["for mu and T we scanned", String.raw`for \(\mu\) and T we scanned`],
    ["models a.csv, b.csv", String.raw`models \texttt{a.csv}, \texttt{b.csv}`],
    ["source_formula_ledger.json -> equations[]",
      String.raw`\texttt{source\_formula\_ledger.json} \(\to\) equations[]`],
    ["sum_total and max_iterations stay literal",
      String.raw`\texttt{sum\_total} and \texttt{max\_iterations} stay literal`],
    ["data_prep and half_ulp and points_1 stay literal",
      String.raw`\texttt{data\_prep} and \texttt{half\_ulp} and \texttt{points\_1} stay literal`],
  ];
  for (const [input, expected] of cases) {
    assert.equal(sciEscapeLatexProse(input), expected, JSON.stringify(input));
  }
});

test("prose-math renderer: clean prose is byte-identical", () => {
  const cleanSentences = [
    "The reduction gate passed with residual zero.",
    "We keep the pipeline running and log every check.",
    "In(2020) and Eq(3) are cited.",
    "This work does not use de facto shortcuts.",
    "The evidence ledger records provenance for each accepted claim.",
    "Interfaces between stages carry structured artifacts only.",
  ];
  for (const sentence of cleanSentences) {
    assert.equal(sciEscapeLatexProse(sentence), sentence, JSON.stringify(sentence));
  }
});

// ---------------------------------------------------------------------------
// Properties: balanced inline math, no stash-sentinel leakage.
// ---------------------------------------------------------------------------

function assertBalancedInlineMath(tex: string, label: string): void {
  let openDepth = 0;
  for (let i = 0; i < tex.length - 1; i += 1) {
    if (tex[i] === "\\" && tex[i + 1] === "(") {
      openDepth += 1;
      assert.equal(openDepth, 1, `nested \\( in ${label}`);
      i += 1;
    } else if (tex[i] === "\\" && tex[i + 1] === ")") {
      openDepth -= 1;
      assert.equal(openDepth, 0, `unmatched \\) in ${label}`);
      i += 1;
    }
  }
  assert.equal(openDepth, 0, `unclosed \\( in ${label}`);
}

test("prose-math renderer: properties (balanced math, no sentinel leakage)", () => {
  const corpus = [
    ...BYTE_EXACT_CASES.map(([input]) => input),
    "for mu and T we scanned",
    "models a.csv, b.csv",
    "the Tc(mu=1) anchor comparison is quoted without evidence",
    "second-order baryon susceptibility chi2_B at T ~ 89.4 MeV for mu = 1 GeV",
    "gate-reduction -> planned: 1e-10 relative",
    "P = -f from df = -s dT with the mu -> 0 reduction gate",
    "I1(a,b) = int_a^b y^3 exp(-3A) dy",
    "lattice EoS to (mu_B/T)^{6}",
  ];
  for (const input of corpus) {
    const output = sciEscapeLatexProse(input);
    // eslint-disable-next-line no-control-regex -- assert that private sentinel bytes never escape.
    assert.ok(!/[\x01\x02]/.test(output), `sentinel leaked for ${JSON.stringify(input)}`);
    assertBalancedInlineMath(output, JSON.stringify(input));
  }
});

// ---------------------------------------------------------------------------
// Authored inline math: a balanced \( ... \) span passes through verbatim; the
// prose around it is still mathified; unbalanced delimiters stay escaped.
// ---------------------------------------------------------------------------

test("prose-math renderer: balanced inline-math spans pass through verbatim", () => {
  const cases: Array<[string, string]> = [
    ["\\( a_b \\)", "\\( a_b \\)"],
    ["The value \\( \\frac{a}{b} \\) is fixed.", "The value \\( \\frac{a}{b} \\) is fixed."],
    ["\\( a_b \\) and x_h", "\\( a_b \\) and \\(x_{h}\\)"],
    ["\\( 5\\% \\) of run_output.csv", "\\( 5\\% \\) of \\texttt{run\\_output.csv}"],
    ["\\( x^{2} \\) = \\( f(x) \\)", "\\( x^{2} \\) = \\( f(x) \\)"],
    ["\\(\\alpha\\), then a^2", "\\(\\alpha\\), then \\(a^{2}\\)"],
  ];
  const outputs: Array<[string, string]> = [];
  for (const [input, expected] of cases) {
    const output = sciEscapeLatexProse(input);
    assert.equal(output, expected, JSON.stringify(input));
    outputs.push([input, output]);
  }
  const unbalanced = sciEscapeLatexProse("unbalanced \\( a here");
  assert.ok(unbalanced.includes("\\textbackslash"), "an unbalanced opener is escaped prose");
  assert.ok(!unbalanced.includes("\\("), "no live inline delimiter survives an unbalanced opener");
  outputs.push(["unbalanced \\( a here", unbalanced]);
  const display = sciEscapeLatexProse("see \\[ a \\]");
  assert.notEqual(display, "see \\[ a \\]", "a display span is not passed through");
  assert.ok(display.includes("\\textbackslash{}[") && display.includes("\\textbackslash{}]"));
  outputs.push(["see \\[ a \\]", display]);
  for (const [input, output] of outputs) {
    // eslint-disable-next-line no-control-regex -- assert that private sentinel bytes never escape.
    assert.ok(!/[\x01\x02]/.test(output), `sentinel leaked for ${JSON.stringify(input)}`);
    assertBalancedInlineMath(output, JSON.stringify(input));
  }
});

test("long prose strings never split inside a protected inline-math span", () => {
  const sentence = "the scan grid is integrated with fixed boundary data. ";
  const spanSentence = "The bound \\( a_b = 1. \\Delta x \\) holds. ";
  const long = `${sentence.repeat(12)}${spanSentence}${sentence.repeat(12)}${spanSentence}${sentence.repeat(12)}`;
  assert.ok(long.length > 1200, "test string long enough");
  const rendered = renderArtifactValueAsLatex(long, 0);
  assert.ok(rendered.split("\n\n").length >= 2, "the string is split into paragraphs");
  assert.equal((rendered.match(/\\\( a_b = 1\. \\Delta x \\\)/g) ?? []).length, 2, "both spans survive intact");
  // eslint-disable-next-line no-control-regex -- assert that private placeholder bytes never escape.
  assert.ok(!/[\x01\x02]/.test(rendered), "no placeholder leakage");
  assertBalancedInlineMath(rendered, "long string with spans");
});

// ---------------------------------------------------------------------------
// A2: paragraph splitting for long prose strings.
// ---------------------------------------------------------------------------

test("long derivation strings split into paragraphs at Step labels", () => {
  const sentence = "the free energy is integrated over the scan grid with fixed boundary data. ";
  const longDerivation = Array.from({ length: 5 }, (_unused, i) =>
    `Step DP${i + 1}: ${sentence.repeat(9).trim()}`).join(" ");
  assert.ok(longDerivation.length > 2500, "test string long enough");
  const rendered = renderArtifactValueAsLatex(longDerivation, 0);
  const paragraphs = rendered.split("\n\n");
  assert.ok(paragraphs.length >= 5, `expected >= 5 paragraphs, got ${paragraphs.length}`);
  for (const paragraph of paragraphs) {
    assert.match(paragraph, /^Step DP\d+:/, "every paragraph starts at a Step label");
  }
  // Guard: short strings are untouched.
  const short = "A 400-char summary stays a single paragraph.";
  assert.equal(renderArtifactValueAsLatex(short, 0), short);
});

// ---------------------------------------------------------------------------
// A4: deep nesting flattens to run-in text.
// ---------------------------------------------------------------------------

test("deep object/array nesting flattens to run-in text at depth 2", () => {
  const tex = renderWorkflowLatexLocalFallback(
    { review: [{ finding: { severity: "low", tags: ["a", "b"], meta: { note: "x" } } }] },
    "Stage",
  );
  const itemizeCount = (tex.match(/\\begin\{itemize\}/g) ?? []).length;
  assert.ok(itemizeCount <= 2, `itemize nesting flattened (got ${itemizeCount})`);
  assert.ok(tex.includes("\\textbf{Severity:} low; \\textbf{Tags:} a; b"), "run-in object rendering");
});

// ---------------------------------------------------------------------------
// A3: try-math-then-verbatim for LaTeX-source fields.
// ---------------------------------------------------------------------------

test("LaTeX-source fields promote to display math with byte-identical content", () => {
  const sourceTex = "f(T;\\mu) = f_0(\\mu) - \\int_{T_0}^{T} s(T';\\mu)\\, dT'";
  const tex = renderArtifactValueAsLatex({ sourceExactTex: sourceTex }, 0);
  assert.ok(
    tex.includes(`\\begin{equation*}\n${sourceTex}\n\\end{equation*}`),
    "promoted equation* wraps the source byte-identically",
  );
  assert.match(tex, /%%AP-EQPROBE-\d+\n/, "probe sentinel present");

  const alignedTex = renderArtifactValueAsLatex({ sourceExactTex: "S_b &= x \\\\ S_c &= y" }, 0);
  assert.ok(alignedTex.includes("\\begin{equation*}\\begin{aligned}"), "alignment markup routes to aligned");
});

test("LaTeX-source static screen rejects unsafe values back to verbatim", () => {
  assert.equal(latexSourceValueBlocksMathPromotion("E = mc^{2}"), false);
  assert.equal(latexSourceValueBlocksMathPromotion("\\begin{verbatim} x \\end{verbatim}"), true);
  assert.equal(latexSourceValueBlocksMathPromotion("\\newcommand{\\x}{y}"), true);
  assert.equal(latexSourceValueBlocksMathPromotion("macro #1 here"), true);
  assert.equal(latexSourceValueBlocksMathPromotion("unbalanced {brace"), true);
  assert.equal(latexSourceValueBlocksMathPromotion("inline $x$ math"), true);

  const tex = renderArtifactValueAsLatex({ sourceExactTex: "\\begin{verbatim} raw \\end{verbatim}" }, 0);
  assert.ok(tex.includes("\\begin{verbatim}"), "screened value keeps verbatim rendering");
  assert.ok(!/%%AP-EQPROBE/.test(tex), "no probe sentinel on the verbatim path");
});

// ---------------------------------------------------------------------------
// Whitelisted math sub-environments promote; math-mode-establishing
// environments, mismatches, and imbalance still block.
// ---------------------------------------------------------------------------

test("pure aligned block passes the screen and emits equation* without a second aligned", () => {
  const alignedValue = "\\begin{aligned}\nS_b &= x \\\\\nS_c &= y\n\\end{aligned}";
  assert.equal(latexSourceValueBlocksMathPromotion(alignedValue), false, "aligned block passes the screen");

  const tex = renderArtifactValueAsLatex({ sourceExactTex: alignedValue }, 0);
  assert.ok(
    tex.includes(`\\begin{equation*}\n${alignedValue}\n\\end{equation*}`),
    "equation* wraps the aligned value byte-identically",
  );
  assert.ok(!tex.includes("\\begin{equation*}\\begin{aligned}"), "no redundant inner aligned wrapper");
  assert.match(tex, /%%AP-EQPROBE-\d+\n/, "probe sentinel present");
});

test("cases sub-environment with no top-level markup emits equation* only", () => {
  const casesValue = "P(T) = \\begin{cases} a & T < T_c \\\\ b & T \\geq T_c \\end{cases}";
  assert.equal(latexSourceValueBlocksMathPromotion(casesValue), false, "cases value passes the screen");

  const tex = renderArtifactValueAsLatex({ sourceExactTex: casesValue }, 0);
  assert.ok(
    tex.includes(`\\begin{equation*}\n${casesValue}\n\\end{equation*}`),
    "equation* wraps the cases value byte-identically",
  );
  assert.ok(!tex.includes("\\begin{equation*}\\begin{aligned}"), "in-environment markup does not force aligned");
});

test("top-level alignment markup with an embedded pmatrix still gets the aligned wrapper", () => {
  const mixedValue = "v &= \\begin{pmatrix} a \\\\ b \\end{pmatrix} \\\\ w &= 0";
  assert.equal(latexSourceValueBlocksMathPromotion(mixedValue), false, "mixed value passes the screen");

  const tex = renderArtifactValueAsLatex({ sourceExactTex: mixedValue }, 0);
  assert.ok(
    tex.includes(`\\begin{equation*}\\begin{aligned}\n${mixedValue}\n\\end{aligned}\\end{equation*}`),
    "top-level & routes through equation*+aligned",
  );
});

test("escaped row-break spacing does not trip the display-math delimiter blocker", () => {
  const vmatrixValue =
    "\\det\\mathcal G=\n\\begin{vmatrix}\n    a & b\\\\[2mm]\n    c & d\n\\end{vmatrix}.";
  assert.equal(latexSourceValueBlocksMathPromotion(vmatrixValue), false,
    "\\\\[dimen] inside a whitelisted environment passes the screen");
  assert.equal(latexSourceValueBlocksMathPromotion("display \\[ x \\] math"), true,
    "a genuine \\[ display-math opener still blocks");
  assert.equal(latexSourceValueBlocksMathPromotion("inline \\( x \\) math"), true,
    "a genuine \\( inline-math opener still blocks");

  const tex = renderArtifactValueAsLatex({ sourceExactTex: vmatrixValue }, 0);
  assert.ok(
    tex.includes(`\\begin{equation*}\n${vmatrixValue}\n\\end{equation*}`),
    "equation* wraps the vmatrix value byte-identically",
  );
});

test("math-mode-establishing and malformed environments still block promotion", () => {
  const blocked = [
    "\\begin{equation} E = mc^{2} \\end{equation}",
    "\\begin{equation*} E = mc^{2} \\end{equation*}",
    "\\begin{align} x &= y \\end{align}",
    "\\begin{align*} x &= y \\end{align*}",
    "\\begin{gather} x = y \\end{gather}",
    "\\begin{multline} x = y \\end{multline}",
    "\\begin{eqnarray} x &=& y \\end{eqnarray}",
    "\\begin{alignat}{2} x &= y \\end{alignat}",
    "\\newcommand{\\x}{y}",
    "\\begin{aligned} x &= y \\end{cases}",
    "\\begin{aligned} x = y",
    "x = y \\end{aligned}",
  ];
  for (const value of blocked) {
    assert.equal(latexSourceValueBlocksMathPromotion(value), true, JSON.stringify(value));
  }
});

test("EQPROBE downgrade round-trips an aligned-bearing promoted block back to verbatim intact", () => {
  const alignedValue = "\\begin{aligned}\nS_b &= x \\\\\nS_c &= y\n\\end{aligned}";
  const tex = renderArtifactValueAsLatex({ sourceExactTex: alignedValue }, 0);
  const ids = extractLocalLatexEquationProbeIds(tex);
  assert.equal(ids.length, 1, "probe regex sees the aligned-bearing block");

  const downgraded = downgradeLocalLatexEquationProbeBlocks(tex);
  assert.ok(
    downgraded.includes(`\\begin{verbatim}\n${alignedValue}\n\\end{verbatim}`),
    "downgrade restores the full aligned value byte-identically",
  );
  assert.ok(!downgraded.includes("\\begin{equation*}"), "downgrade removes the promoted environment");
  assert.ok(!/%%AP-EQPROBE/.test(downgraded), "downgrade consumes the sentinels");
});

test("equation-array fields get display math with the provenance tag as prose", () => {
  const tex = renderArtifactValueAsLatex(
    { equations: ["\\zeta/s = \\frac{c}{4\\pi} -- adopted from the source ledger"] },
    0,
  );
  assert.ok(
    tex.includes("\\begin{equation*}\n\\zeta/s = \\frac{c}{4\\pi}\n\\end{equation*}"),
    "equation head promoted byte-identically",
  );
  assert.ok(tex.includes("adopted from the source ledger"), "provenance tag rendered as prose");
});

test("probe sentinel helpers: extract, downgrade, strip", () => {
  const tex = renderArtifactValueAsLatex({ sourceExactTex: "E = mc^{2}" }, 0);
  const ids = extractLocalLatexEquationProbeIds(tex);
  assert.equal(ids.length, 1, "one promoted block");

  const downgraded = downgradeLocalLatexEquationProbeBlocks(tex);
  assert.ok(downgraded.includes("\\begin{verbatim}\nE = mc^{2}\n\\end{verbatim}"), "downgrade restores verbatim byte-identically");
  assert.ok(!downgraded.includes("\\begin{equation*}"), "downgrade removes the promoted environment");
  assert.ok(!/%%AP-EQPROBE/.test(downgraded), "downgrade consumes the sentinels");

  const stripped = stripLocalLatexEquationProbeSentinels(tex);
  assert.ok(!/%%AP-EQPROBE/.test(stripped), "strip removes sentinels");
  assert.ok(stripped.includes("\\begin{equation*}"), "strip keeps the promoted environment");
});

// ---------------------------------------------------------------------------
// End-to-end: a defect-rich artifact renders tripwire-clean, with math packages.
// ---------------------------------------------------------------------------

test("local fallback render of defect-rich artifact passes the prose-math tripwire", () => {
  const tex = renderWorkflowLatexLocalFallback(
    {
      summary: "The relation f(T; mu) = f_0(mu) - int_{T_0}^{T} s(T'; mu) dT' fixes f_0 by the mu -> 0 limit.",
      detail: "Baryon density n_B = dP/dmu at fixed T; distance is min_T sqrt((mu_r(T) - mu_CEP)^2 + (T - T_CEP)^2).",
      identifiers: ["source_formula_ledger.json -> equations[]", "susceptibilities chi_2, chi_4, chi_6 of the calibration"],
    },
    "Derivation Plan",
  );
  assert.deepEqual(collectProseMathLatexPresentationIssues(tex), [], "no escaped-prose math residue");
  assert.ok(tex.includes("\\usepackage{amsmath,amssymb,amsfonts}"), "math packages in the local preamble");
  // eslint-disable-next-line no-control-regex -- assert that private sentinel bytes never escape.
  assert.ok(!/[\x01\x02]/.test(tex), "no sentinel leakage in the full document");
});

// ---------------------------------------------------------------------------
// A5(ii): tripwire counts pipe-adjacent escaped subscripts.
// ---------------------------------------------------------------------------

test("tripwire counts escaped subscripts behind escaped evaluation bars", () => {
  const doc = String.raw`\documentclass{article}\begin{document}
A\|\_mu and B\|\_nu and C\|\_rho and D\|\_sigma remain escaped.
\end{document}`;
  const issues = collectProseMathLatexPresentationIssues(doc);
  assert.equal(issues.length, 1, "pipe-adjacent residue is counted toward the threshold");
});

// ---------------------------------------------------------------------------
// C3: AP_LOCAL_REPORT_LATEX_EXCLUDE stage-label escape hatch.
// ---------------------------------------------------------------------------

test("local-first exclusion flag matches stage labels case-insensitively", () => {
  const saved = process.env.AP_LOCAL_REPORT_LATEX_EXCLUDE;
  try {
    delete process.env.AP_LOCAL_REPORT_LATEX_EXCLUDE;
    assert.equal(isLocalFirstReportLatexStageExcluded("Derivation Execution"), false);

    process.env.AP_LOCAL_REPORT_LATEX_EXCLUDE = "Derivation Execution, Theory Addendum";
    assert.equal(isLocalFirstReportLatexStageExcluded("derivation execution"), true);
    assert.equal(isLocalFirstReportLatexStageExcluded("Theory Addendum"), true);
    assert.equal(isLocalFirstReportLatexStageExcluded("Computation Review"), false);
  } finally {
    if (saved === undefined) {
      delete process.env.AP_LOCAL_REPORT_LATEX_EXCLUDE;
    } else {
      process.env.AP_LOCAL_REPORT_LATEX_EXCLUDE = saved;
    }
  }
});

// ---------------------------------------------------------------------------

test("prose-math renderer: letter superscript on a subscripted base stays inside math", () => {
  // Live defect: chi_2^B rendered \(\chi_{2}^\)B (superscript stranded outside the math
  // span - a compile error the fidelity gate bounced back as a syntax repair), and the
  // same token before a call parenthesis escaped the caret to prose.
  const cases: Array<[string, string]> = [
    ["the positivity of chi_2^B; symbolic", "the positivity of \\(\\chi_{2}^{B}\\); symbolic"],
    ["chi_2^B(T) rises", "\\(\\chi_{2}^{B}(T)\\) rises"],
    ["x_h^N token", "\\(x_{h}^{N}\\) token"],
    ["x_h^N(y) call", "\\(x_{h}^{N}(y)\\) call"],
    ["a value T_c^2 here", "a value \\(T_{c}^{2}\\) here"],
    ["chi_2^4 test", "\\(\\chi_{2}^{4}\\) test"],
    ["plain chi_2 alone", "plain \\(\\chi_{2}\\) alone"],
  ];
  for (const [input, expected] of cases) {
    assert.equal(sciEscapeLatexProse(input), expected, JSON.stringify(input));
  }
});
