import assert from "node:assert/strict";
import test from "node:test";
import {
  latexSourceValueBlocksMathPromotion,
  renderArtifactValueAsLatex,
  renderWorkflowLatexLocalFallback,
  sciEscapeLatexProse,
} from "../src/services/orchestrator.js";

// String transformations only. These payloads are never handed to a TeX engine.
const UNSUPPORTED_CONTROLS = [
  String.raw`\input{private.tex}`,
  String.raw`\include{private}`,
  String.raw`\write18{never-run}`,
  String.raw`\openin1=private.tex`,
  String.raw`\openout1=private.tex`,
  String.raw`\csname input\endcsname{private.tex}`,
  String.raw`\catcode120=0`,
  String.raw`^^5cinput{private.tex}`,
  String.raw`\in` + String.fromCharCode(0) + "put{private.tex}",
  String.raw`\def\x{never}`,
  String.raw`\edef\x{never}`,
  String.raw`\let\x\input`,
  String.raw`\directlua{never}`,
  String.raw`\includegraphics{private.png}`,
  String.raw`\unknownScientificMacro{x}`,
  String.raw`\begin {filecontents}{private.tex}never\end {filecontents}`,
];

test("generic short scientific fragments never activate unsupported TeX controls", () => {
  for (const payload of UNSUPPORTED_CONTROLS) {
    const value = `[note] ${payload}`;
    const rendered = renderArtifactValueAsLatex(value, 0);
    assert.ok(rendered.startsWith(String.raw`\texttt{`), payload);
    assert.ok(!rendered.includes(payload), payload);
    assert.doesNotMatch(rendered, /\\(?:input|include|write|openin|openout|csname|catcode|def|edef|let|directlua|unknownScientificMacro)\b/);
    assert.ok(!rendered.includes("^^"));
  }
});

test("explicit inline spans and prose math stashes apply the same control authority", () => {
  for (const payload of UNSUPPORTED_CONTROLS) {
    const value = `Keep \\(x+${payload}\\) as evidence text.`;
    for (const rendered of [sciEscapeLatexProse(value), renderArtifactValueAsLatex(value, 0)]) {
      assert.ok(rendered.startsWith(String.raw`\texttt{`), payload);
      assert.ok(!rendered.includes(payload), payload);
    }
  }
});

test("source-field and equation-array promotion cannot bypass the shared control check", () => {
  for (const payload of UNSUPPORTED_CONTROLS) {
    assert.equal(latexSourceValueBlocksMathPromotion(payload), true, payload);
    const source = renderArtifactValueAsLatex({ sourceExactTex: payload }, 0);
    assert.ok(source.includes(String.raw`\begin{verbatim}`), payload);
    assert.ok(!source.includes("%%AP-EQPROBE-"), payload);
    const equation = renderArtifactValueAsLatex({ equations: [`${payload} -- literal evidence`] }, 0);
    assert.ok(!equation.includes("%%AP-EQPROBE-"), payload);
    assert.ok(!equation.includes(payload), payload);
  }
  const breakout = String.raw`\end{verbatim}\input{private.tex}`;
  const source = renderArtifactValueAsLatex({ sourceExactTex: breakout }, 0);
  assert.ok(source.includes(String.raw`\end{ verbatim}\input{private.tex}`));
  assert.equal((source.match(/\\end\{verbatim\}/g) ?? []).length, 1);
});

test("known mathematics, safe subenvironments and literal source locators keep their rendering", () => {
  const inline = String.raw`Keep \(\chi_4^B=\partial_x^4 P\) and \(\bm{x}\in\mathscr{D}\).`;
  assert.equal(sciEscapeLatexProse(inline), inline);
  assert.equal(renderArtifactValueAsLatex(String.raw`\frac{x^2}{\sqrt{y}}`, 0), String.raw`\(\frac{x^2}{\sqrt{y}}\)`);
  assert.equal(sciEscapeLatexProse("See eq:mu and tab:parameters."),
    String.raw`See \nolinkurl{eq:mu} and \nolinkurl{tab:parameters}.`);
  const matrix = String.raw`\begin{aligned}x&=\frac{a}{b}\\y&=\bm{v}\end{aligned}`;
  assert.equal(latexSourceValueBlocksMathPromotion(matrix), false);
  assert.ok(renderArtifactValueAsLatex({ sourceExactTex: matrix }, 0).includes("%%AP-EQPROBE-"));
});

test("nested JSON remains immutable while unsupported controls are rendered as data", () => {
  const artifact = { notes: [String.raw`[note] \input{private.tex}`], retained: { text: String.raw`\(\write18{never}\)` } };
  const before = JSON.stringify(artifact);
  const rendered = renderWorkflowLatexLocalFallback(artifact, "Research Contract", "local_first");
  assert.equal(JSON.stringify(artifact), before);
  assert.ok(!rendered.includes(String.raw`\input{private.tex}`));
  assert.ok(!rendered.includes(String.raw`\write18{never}`));
});
