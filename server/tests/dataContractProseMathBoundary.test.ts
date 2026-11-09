import assert from "node:assert/strict";
import test from "node:test";
import {
  collectProseMathLatexPresentationIssues, renderWorkflowLatexLocalFallback,
  sciEscapeLatexProse,
} from "../src/services/orchestrator.js";

test("hyphenated prose qualifiers cannot donate a minus sign or symbol to the next relation", () => {
  for (const qualifier of ["fixed-T", "finite-N", "large-N", "small-x"]) {
    assert.equal(sciEscapeLatexProse(`Use ${qualifier} x=mu_B/T hierarchy.`),
      `Use ${qualifier} ` + String.raw`\(x=\mu_{B}/T\) hierarchy.`);
  }
  assert.equal(sciEscapeLatexProse("target fixed-T x=-mu_B/T hierarchy"),
    String.raw`target fixed-T \(x=-\mu_{B}/T\) hierarchy`);
});

test("real unary minus, subtraction, and negative right-hand sides remain complete mathematics", () => {
  for (const [input, expected] of [
    ["-T x=mu_B/T", String.raw`\(-T x=\mu_{B}/T\)`],
    ["a-b=mu_B/T", String.raw`\(a-b=\mu_{B}/T\)`],
    ["x=-T mu_B/T", String.raw`\(x=-T \mu_{B}/T\)`],
    ["mu-T x=mu_B/T", String.raw`\(\mu-T x=\mu_{B}/T\)`],
    [String.raw`Keep \(-T x=\mu_B/T\).`, String.raw`Keep \(-T x=\mu_B/T\).`],
  ]) assert.equal(sciEscapeLatexProse(input!), expected, input);
});

test("mixed-case machine columns and inline authority locators are literal, indexed physics remains math", () => {
  assert.equal(sciEscapeLatexProse("Columns M_exp_MeV, f_err_MeV and fig5_nB_all."),
    String.raw`Columns \texttt{M\_exp\_MeV}, \texttt{f\_err\_MeV} and \texttt{fig5\_nB\_all}.`);
  assert.equal(sciEscapeLatexProse("Keep researchTargetSignature_v1:1234abcd and mu_B/T."),
    String.raw`Keep \nolinkurl{researchTargetSignature_v1:1234abcd} and \(\mu_{B}\)/T.`);
  assert.equal(sciEscapeLatexProse("Use r_h, chi_2^B and G_5."),
    String.raw`Use \(r_{h}\), \(\chi_{2}^{B}\) and \(G_{5}\).`);
});

test("Data Contract output has an independent expected relation boundary and does not mutate the API fields", () => {
  const artifact = { requirements: [{
    dataNeedId: "D-method",
    requiredFields: ["M_exp_MeV", "f_err_MeV"],
    unitsAndNormalization: "Use the target fixed-T x=mu_B/T hierarchy; preserve source definitions.",
  }] };
  const before = JSON.stringify(artifact);
  const tex = renderWorkflowLatexLocalFallback(artifact, "Data Contract", "local_first");
  assert.ok(tex.includes(String.raw`target fixed-T \(x=\mu_{B}/T\) hierarchy`));
  assert.ok(!tex.includes(String.raw`fixed\(-T`));
  assert.ok(tex.includes(String.raw`\texttt{M\_exp\_MeV}`));
  assert.deepEqual(collectProseMathLatexPresentationIssues(tex), []);
  assert.equal(JSON.stringify(artifact), before);
});

test("bibliography prose containing dollar math never becomes one nested mathematical fragment", () => {
  const title = String.raw`The QCD Equation of State to $\mathcal{O}(μ_B^6)$ from Lattice QCD`;
  const expected = String.raw`The QCD Equation of State to $\mathcal{O}(\mu _B^6)$ from Lattice QCD`;
  assert.equal(sciEscapeLatexProse(title), expected);
  const artifact = { title, other: String.raw`The relation $\alpha=μx$ remains local.` };
  const before = JSON.stringify(artifact);
  const tex = renderWorkflowLatexLocalFallback(artifact, "Data Auto Acquisition", "local_first");
  assert.ok(tex.includes(expected));
  assert.ok(tex.includes(String.raw`The relation $\alpha=\mu x$ remains local.`));
  assert.ok(!tex.includes(String.raw`\(The QCD`));
  assert.deepEqual(collectProseMathLatexPresentationIssues(tex), []);
  assert.equal(JSON.stringify(artifact), before);
});

test("pure authored dollar and parenthesis spans remain intact while true undelimited fragments stay mathematical", () => {
  for (const value of [String.raw`$x^2$`, String.raw`$\alpha_1$`, String.raw`\(\mu_B/T\)`]) {
    assert.equal(sciEscapeLatexProse(value), value);
  }
  assert.ok(renderWorkflowLatexLocalFallback({ symbol: String.raw`\frac{a}{b}` }, "Stage").includes(String.raw`\(\frac{a}{b}\)`));
  const unsafe = sciEscapeLatexProse(String.raw`A title $\input{private.tex}$ stays data.`);
  assert.ok(!unsafe.includes(String.raw`\input{`));
});
