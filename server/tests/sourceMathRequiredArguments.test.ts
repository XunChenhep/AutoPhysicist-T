/** Pure TeX-string regressions: no PDF engine, network, scientific author or live artifact is invoked. */
import assert from "node:assert/strict";
import test from "node:test";
import { renderSourceDigestJsonAsLatex, renderSourceFormulaLedgerJsonAsLatex,
  SOURCE_AUTHORITY_TEX_RENDERER_VERSION } from "../src/services/sourceAuthorityLatexRenderer.js";

const invalid = [
  String.raw`\hat`, String.raw`\bar`, String.raw`\vec`, String.raw`\dot`, String.raw`\ddot`, String.raw`\tilde`,
  String.raw`\widehat`, String.raw`\widetilde`, String.raw`\overline`, String.raw`\underline`,
  String.raw`\mathrm`, String.raw`\mathbf`, String.raw`\mathbb`, String.raw`\text`, String.raw`\operatorname*`,
  String.raw`\frac`, String.raw`\frac{a}`, String.raw`\frac1`, String.raw`\binom{n}`,
  String.raw`\sqrt`, String.raw`\sqrt[3]`, String.raw`\sqrt[3`,
  String.raw`\frac{\hat}{x}`, String.raw`\mathrm{\frac{a}}`, String.raw`\frac{a}{b}\hat`,
  String.raw`x^`, String.raw`x_`, String.raw`x^{\hat}`, String.raw`\hat^2`,
  String.raw`\hat\quad`, String.raw`\hat\ `, String.raw`\hat\displaystyle`,
  String.raw`\big`, String.raw`\left(x\right`, String.raw`\tag*`, String.raw`\.`,
  String.raw`\begin{aligned}x&=\hat\\y&=z\end{aligned}`,
];

test("Run 5 bare accent symbol is printed literally instead of consuming the math box closing tokens", () => {
  const artifact = { equations: [{ id: "E1", environmentKind: "equation", sourceExactTex: "x=1", symbols: [
    { symbol: String.raw`\hat`, sourceMeaning: "The source's literal accent notation; its operand was not specified here." },
    { symbol: String.raw`\hat{x}`, sourceMeaning: "A complete mathematical expression." },
  ] }] };
  const before = JSON.stringify(artifact), tex = renderSourceFormulaLedgerJsonAsLatex(artifact);
  assert(!tex.includes(String.raw`\APSourceFitMath{\textstyle}{\hat}`));
  assert(tex.replace(/\\allowbreak\{\}/g, "").includes(String.raw`\char92{}hat`));
  assert(tex.includes(String.raw`\APSourceFitMath{\textstyle}{\hat{x}}`));
  assert.equal(JSON.stringify(artifact), before, "Rendering cannot repair or rewrite accepted scientific notation.");
  assert.equal(SOURCE_AUTHORITY_TEX_RENDERER_VERSION, "local_deterministic_json_to_tex-v14");
});

test("missing operands at expression, group, script and alignment boundaries suppress only optional previews", () => {
  const artifact = { equations: invalid.map((sourceExactTex, i) => ({ id: `E-${i}`, environmentKind: "equation", sourceExactTex, symbols: [] })) };
  const before = JSON.stringify(artifact), tex = renderSourceFormulaLedgerJsonAsLatex(artifact);
  assert(!tex.includes("AUTOPHYSICIST_SAFE_SOURCE_FORMULA_PREVIEW_BEGIN"));
  assert.equal((tex.match(/Display preview omitted:/g) ?? []).length, invalid.length);
  assert(tex.includes(String.raw`\char92{}frac`), "The exact original commands remain inert in the source transcription.");
  assert(tex.includes(String.raw`\char92{}hat`));
  assert.equal(JSON.stringify(artifact), before);
});

test("Digest explicit math and Ledger math fields use the same missing-argument protection", () => {
  const digest = { conciseSummary: String.raw`Accent $\hat$ stays literal; $\hat{x}$ is complete. Root \(\sqrt[3]\) is incomplete.` };
  const ledger = { parametersAndQuantities: invalid.slice(0, 24).map((symbol, index) => ({ id: `P${index}`, symbol, valueOrExpression: symbol })) };
  const before = JSON.stringify({ digest, ledger });
  const digestTex = renderSourceDigestJsonAsLatex(digest), ledgerTex = renderSourceFormulaLedgerJsonAsLatex(ledger);
  assert(!digestTex.includes(String.raw`\APSourceFitMath{\textstyle}{\hat}`));
  assert(!digestTex.includes(String.raw`\APSourceFitMath{\textstyle}{\sqrt[3]}`));
  assert(digestTex.includes(String.raw`\textbackslash{}hat`));
  assert(digestTex.includes(String.raw`\APSourceFitMath{\textstyle}{\hat{x}}`));
  for (const body of invalid.slice(0, 24)) assert(!ledgerTex.includes(`\\APSourceFitMath{\\textstyle}{${body}}`), body);
  assert.equal(JSON.stringify({ digest, ledger }), before);
});

test("complete braced and ordinary one-token arguments retain their authored previews without inserting braces", () => {
  const valid = [
    String.raw`\hat{x}`, String.raw`\hat x`, String.raw`\hat\phi`, String.raw`\hat{\mathbf{x}}`,
    String.raw`\frac{a}{b}`, String.raw`\frac12`, String.raw`\frac\alpha\beta`, String.raw`\binom{n}{k}`,
    String.raw`\sqrt{x}`, String.raw`\sqrt x`, String.raw`\sqrt[3]{x}`, String.raw`\sqrt[\frac{1}{2}]{x}`,
    String.raw`\operatorname*{argmax}_{x} f(x)`, String.raw`\mathrm{GeV}^{-2}`, String.raw`x_{\alpha}^{2}`,
    String.raw`\frac{\hat{x}}{\sqrt y}`, String.raw`\left(\frac{x}{y}\right)`, String.raw`\bigl[x\bigr]`,
    String.raw`\phi^{\prime\prime}+\phi^{\prime}=0`, String.raw`\begin{aligned}x&=\hat{y}\\z&=\sqrt{x}\end{aligned}`,
  ];
  const artifact = { equations: valid.map((sourceExactTex, i) => ({ id: `E${i}`, environmentKind: "equation", sourceExactTex, symbols: [] })) };
  const before = JSON.stringify(artifact), tex = renderSourceFormulaLedgerJsonAsLatex(artifact);
  assert.equal((tex.match(/AUTOPHYSICIST_SAFE_SOURCE_FORMULA_PREVIEW_BEGIN/g) ?? []).length, valid.length);
  for (const body of valid) assert(tex.includes(body), `Complete authored formula remains unchanged: ${body}`);
  assert.equal(JSON.stringify(artifact), before);
});

test("ungrouped nested operand commands and pathological optional arguments fall back without reconstructing mathematics", () => {
  const bodies = [String.raw`\frac\hat{x}{y}`, String.raw`\frac{a}\sqrt{x}`,
    `${String.raw`\sqrt[`.repeat(700)}x${"]".repeat(700)}{y}`];
  const artifact = { equations: bodies.map((sourceExactTex, i) => ({ id: `E${i}`, environmentKind: "equation", sourceExactTex })) };
  const before = JSON.stringify(artifact), tex = renderSourceFormulaLedgerJsonAsLatex(artifact);
  assert(!tex.includes("AUTOPHYSICIST_SAFE_SOURCE_FORMULA_PREVIEW_BEGIN"));
  assert.equal((tex.match(/Display preview omitted:/g) ?? []).length, bodies.length);
  assert(tex.includes(String.raw`\char92{}sqrt`));
  assert.equal(JSON.stringify(artifact), before);
  assert.equal(renderSourceFormulaLedgerJsonAsLatex(artifact), tex, "Bounded fallback is deterministic.");
});
