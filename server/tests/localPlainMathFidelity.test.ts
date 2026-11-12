import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import {
  collectLocalFirstStageDefaultPreCheckIssues,
  collectProseMathLatexPresentationIssues,
  LOCAL_PROSE_MATH_DECLINE_NOTICE,
  renderArtifactValueAsLatex,
  renderLocalFirstReportLatexByStageDefault,
  renderWorkflowLatexLocalFallback,
  sciEscapeLatexProse,
  stripLatexNonProseContexts,
} from "../src/services/orchestrator.js";

// Unedited scientific API envelope from the real Derivation Review response 9329.
// The fixture tests mechanical presentation only; its nonpass is never reassessed.
const actualEnvelope = JSON.parse(fs.readFileSync(
  new URL("./fixtures/derivation-review-plain-math-9329.json", import.meta.url), "utf8",
)) as { artifactJson: Record<string, unknown> };

test("parenthesized symbolic exponents and arbitrary indexed Greek symbols are typeset completely", () => {
  const examples: Array<[string, string]> = [
    ["T^(nu-4)", String.raw`\(T^{\nu-4}\)`],
    ["r^(alpha+2) and T^(nu-4)", String.raw`\(r^{\alpha+2}\) and \(T^{\nu-4}\)`],
    ["r^(alpha+(n-2))", String.raw`\(r^{\alpha+(n-2)}\)`],
    ["chi6 and beta12 and omega10", String.raw`\(\chi_{6}\) and \(\beta_{12}\) and \(\omega_{10}\)`],
    ["partial_x at fixed T", String.raw`\(\partial_{x}\) at fixed T`],
    ["partial_mu at fixed T", String.raw`\(\partial_{\mu}\) at fixed T`],
  ];
  for (const [input, expected] of examples) {
    assert.equal(sciEscapeLatexProse(input), expected, input);
    assert.deepEqual(collectProseMathLatexPresentationIssues(expected), [], input);
  }
});

test("unsupported polynomial is never split into a dangling superscript and instead keeps literal notation", () => {
  const input = "(1+qt)(-c-2ht-3nt^2)=q";
  const actual = sciEscapeLatexProse(input);
  assert.equal(actual, String.raw`\textit{Local mathematical typesetting unavailable; original notation retained literally.} \texttt{(1+qt)(-c-2ht-3nt\char94 2)=q}`);
  assert.ok(!actual.includes(String.raw`\({}^{2})=q\)`));
  assert.equal(collectProseMathLatexPresentationIssues(actual).length, 1);
  const accepted = { status: "needs_revision", evidence: input };
  const before = JSON.stringify(accepted);
  assert.match(collectLocalFirstStageDefaultPreCheckIssues(accepted)[0], /outside the conservative local renderer/);
  assert.equal(renderLocalFirstReportLatexByStageDefault(accepted, "Derivation Review"), undefined);
  assert.equal(JSON.stringify(accepted), before);
});

test("unsupported long-word and unmatched exponents decline rather than pretending a general algebra parser", () => {
  for (const input of ["T^(temperature-4)", "T^(nu-4", "T^(nu-(a+2)"]) {
    const rendered = sciEscapeLatexProse(input);
    assert.ok(rendered.includes(LOCAL_PROSE_MATH_DECLINE_NOTICE), input);
    assert.ok(rendered.includes(String.raw`\texttt{`));
    assert.equal(collectProseMathLatexPresentationIssues(rendered).length, 1);
  }
});

test("one escaped attached power is sufficient, but nested code and references remain protected", () => {
  assert.equal(collectProseMathLatexPresentationIssues(String.raw`The scale is T\textasciicircum{}(nu-4).`).length, 1);
  for (const input of [
    String.raw`\texttt{x\textasciicircum{}2}`,
    String.raw`\texttt{f\{x\}\textasciicircum{}2}`,
    String.raw`\texttt{T\char94 (nu-4)}`,
    String.raw`\nolinkurl{analysis/chi6.csv}`,
    String.raw`\texttt{partial\_x} \eqref{eq:mu}`,
    String.raw`\(T^{\nu-4}\)`,
    String.raw`\href{https://example.test/x\textasciicircum{}2}{source}`,
  ]) assert.deepEqual(collectProseMathLatexPresentationIssues(input), [], input);
  assert.equal(stripLatexNonProseContexts(String.raw`before \texttt{x\textasciicircum{}2} after`), "before   after");
  assert.equal(collectProseMathLatexPresentationIssues(String.raw`\href{https://example.test}{T\textasciicircum{}2}`).length, 1, "only href target is protected, not visible text");
});

test("explicit code, literal locators and status identifiers are not promoted into science math", () => {
  const code = "`T^(nu-4)` and `partial_x` and `chi6` and `(1+qt)(-c-2ht-3nt^2)=q`";
  const rendered = sciEscapeLatexProse(code);
  assert.equal(rendered, String.raw`\texttt{T\char94 (nu-4)} and \texttt{partial\_x} and \texttt{chi6} and \texttt{(1+qt)(-c-2ht-3nt\char94 2)=q}`);
  assert.ok(!rendered.includes(LOCAL_PROSE_MATH_DECLINE_NOTICE));
  assert.deepEqual(collectProseMathLatexPresentationIssues(rendered), []);
  assert.equal(sciEscapeLatexProse("partial_x stays literal"), String.raw`\texttt{partial\_x} stays literal`);
  for (const input of ["partial_x.py", "analysis/chi6.csv", "eq:mu", "pass_with_condition", "equations[18]"]) {
    const result = renderArtifactValueAsLatex(input);
    assert.ok(!result.includes(String.raw`\(\partial`), input);
    assert.ok(!result.includes(String.raw`\(\chi`), input);
    assert.ok(!result.includes(LOCAL_PROSE_MATH_DECLINE_NOTICE), input);
    assert.deepEqual(collectProseMathLatexPresentationIssues(result), [], input);
  }
});

test("authored interval math is not reinterpreted by the locally generated fragment guard", () => {
  const input = String.raw`The interval \(x \in (0,1]\) remains the author's notation.`;
  assert.equal(sciEscapeLatexProse(input), input);
  assert.deepEqual(collectLocalFirstStageDefaultPreCheckIssues({ evidence: input }), []);
});

test("actual Review preserves all scientific strings and nonpass while selecting a presentation-only fallback", () => {
  const accepted = structuredClone(actualEnvelope.artifactJson);
  const before = JSON.stringify(accepted);
  assert.equal(accepted.status, "needs_revision");
  const scalarStrings: string[] = [];
  function collect(value: unknown): void {
    if (typeof value === "string") scalarStrings.push(value);
    else if (Array.isArray(value)) value.forEach(collect);
    else if (value && typeof value === "object") Object.values(value).forEach(collect);
  }
  collect(accepted);
  assert.equal(scalarStrings.length, 110);
  assert.ok(scalarStrings.some(value => value.includes("(1+qt)(-c-2ht-3nt^2)=q")));
  const issues = collectLocalFirstStageDefaultPreCheckIssues(accepted);
  assert.equal(issues.length, 1);
  assert.match(issues[0], /\/checks\/5\/evidence/);
  assert.match(issues[0], /Preserve the accepted scientific JSON/);
  assert.equal(renderLocalFirstReportLatexByStageDefault(accepted, "Derivation Review"), undefined);
  const terminalFallback = renderWorkflowLatexLocalFallback(accepted, "Derivation Review");
  assert.ok(terminalFallback.includes(LOCAL_PROSE_MATH_DECLINE_NOTICE), "terminal fallback must not silently claim that raw complex math was typeset");
  assert.ok(terminalFallback.includes(String.raw`\chi_{6}`));
  assert.ok(terminalFallback.includes(String.raw`\partial_{x}`));
  assert.ok(terminalFallback.includes(String.raw`T^{\nu-4}`));
  assert.ok(!terminalFallback.includes(String.raw`T\textasciicircum{}(nu-4)`));
  assert.ok(!terminalFallback.includes(String.raw`\({}^{2})=q\)`));
  assert.equal(collectProseMathLatexPresentationIssues(terminalFallback).length, 1);
  assert.equal(JSON.stringify(accepted), before, "presentation never changes scientific JSON, statuses, boundaries or evidence");
});
