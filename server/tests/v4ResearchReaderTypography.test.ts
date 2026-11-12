import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { renderResearchArtifactJsonAsLatex, renderSourceDigestJsonAsLatex, escapeSourceAuthorityLatexText } from "../src/services/sourceAuthorityLatexRenderer.js";
import { IDEA_ASSESSMENT_BINDING } from "../src/v4/ideaAssessmentPolicy.js";

const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const render = (value: unknown) => renderResearchArtifactJsonAsLatex(value, "Synthetic research reader");
const readable = (value: string) => value.replaceAll("\\allowbreak{}", "");
function auditFixture() {
  const authored = { action: "advance", read: "all", reason: "AUTHOR-REASON: a bounded provisional interpretation, not scientific certification.",
    selectedCandidateIds: ["I4", "I3"], synthesisQuestion: "SCIENCE-ONCE: study z_h and C_s^2.", integrationRationale: "INTEGRATION-ONCE: no reported computation is promoted.",
    issues: ["AUTHOR-ISSUE: novelty is unresolved."], auxiliary: { unexpected: "QUARANTINE-EXACT: preserve this adverse diagnostic." } };
  const raw = JSON.stringify(authored), science = { selectedCandidateIds: authored.selectedCandidateIds,
    synthesisQuestion: authored.synthesisQuestion, integrationRationale: authored.integrationRationale };
  return { ...science, ideaAssessment: { schemaVersion: "v4-idea-assessment-v1", policy: { ...IDEA_ASSESSMENT_BINDING }, directorySha256: "a".repeat(64),
    rawResponse: raw, rawResponseSha256: sha(raw), mergedResponseJson: raw,
    quarantinedRows: [{ path: "auxiliary", rawJson: JSON.stringify(authored.auxiliary), reason: "Unrecognized auxiliary data, not scientific evidence." }],
    boundary: "mechanical authoring/copy binding only; scientific acceptance and publication candidacy are not inferred" } };
}

test("generic reader gives exact Latin and unit scripts typography without changing accepted equations or Greek names", () => {
  const summary = "For f(z) = k exp(c z^2 + h z^4 + n z^6 - A(z)), e^{-A(z)} and I_2 depend on z_h; compare C_s^2, C_V > 0, and a = 0.2219 GeV^2. Keep mu_B, rho, Delta and exp as authored names.";
  const value = { summary }, before = JSON.stringify(value), tex = render(value);
  for (const math of ["z^2", "z^4", "z^6", "e^{-A(z)}", "I_2", "z_h", "C_s^2", "C_V", String.raw`\mathrm{GeV}^2`])
    assert(tex.includes(`\\APSourceFitMath{\\textstyle}{${math}}`), math);
  assert(tex.includes("mu\\_B, rho, Delta and exp"));
  assert(!tex.includes(String.raw`\mu`)); assert(!tex.includes(String.raw`\Delta`)); assert(!tex.includes(String.raw`\frac`)); assert(!tex.includes(String.raw`\exp`));
  assert(!tex.includes(String.raw`z\textasciicircum{}2`));
  assert.equal(JSON.stringify(value), before);
});
test("bare script grammar declines ambiguous exponents, words, code, file paths and JSON", () => {
  for (const summary of ["x^12", "x^-2", "x_h_j", "alpha^2", "calibration_2", "pass_with_condition", "model_G_5", "e^{temperature}",
    "e^{-A(z}", "analysis/z_h", "z_h.json", "x^2.py", "https://example.test/z_h", "artifact:z_h", "`z_h` and x^2", '{"notation":"z_h"}',
    'A JSON object {"note":"keep z_h literal here"} stays literal.',
    "The cost is $5; code `C_s^2` is literal.", String.raw`\input{z_h} and \write18{x^2}`]) {
    const tex = render({ summary });
    assert(!tex.includes("\\APSourceFitMath{\\textstyle}{"), summary);
    assert.equal(tex.match(/\\end\{document\}/g)?.length, 1);
  }
});
test("identity fields and raw JSON stay literal even when their values resemble formulas", () => {
  const tex = render({ id: "I_2", sourceEntryIds: ["z_h"], locator: "/C_s^2", path: "z_h", rawJson: '{"equation":"x^2"}',
    freeText: "An ordinary symbol z_h may be typeset." });
  assert.equal(tex.match(/APSourceFitMath\{\\textstyle\}\{/g)?.length, 1);
  for (const literal of ["I\\_2", "z\\_h", "C\\_s\\textasciicircum{}2"]) assert(tex.includes(literal));
});
test("explicit safe math still wins while rejected TeX spans are never rescued by bare-script typography", () => {
  const summary = String.raw`Explicit \(x^{12}+\mu_B\) and unsafe \(\input{secret} x^2\); ordinary z_h.`;
  const tex = render({ summary });
  assert(tex.includes(String.raw`\APSourceFitMath{\textstyle}{x^{12}+\mu_B}`));
  assert(tex.includes(String.raw`\APSourceFitMath{\textstyle}{z_h}`));
  assert(tex.includes(String.raw`x\textasciicircum{}2`)); assert(!tex.includes(String.raw`\input{secret}`));
  assert(!tex.includes(String.raw`\APSourceFitMath{\textstyle}{x^2}`));
});
test("specialized Source presentation retains its previous explicit-math-only behavior", () => {
  const tex = renderSourceDigestJsonAsLatex({ conciseSummary: "Source z_h and x^2 stay literal." });
  assert(tex.includes(String.raw`z\_h`)); assert(tex.includes(String.raw`x\textasciicircum{}2`));
  assert(!tex.includes(String.raw`\APSourceFitMath{\textstyle}{z_h}`));
});
test("large repeated scripts are handled without rescanning each whole token or preceding prefix", { timeout: 10_000 }, () => {
  const count = 20_000;
  for (const separator of ["+", " "]) {
    const value = { summary: Array(count).fill("x^2").join(separator) }, before = JSON.stringify(value);
    const tex = render(value);
    assert.equal(tex.split(String.raw`\APSourceFitMath{\textstyle}{x^2}`).length - 1, count);
    assert.equal(JSON.stringify(value), before);
  }
});
test("recognized native audit moves behind science with complete quarantine and unique operational reasoning", () => {
  const value = auditFixture(), before = JSON.stringify(value), tex = readable(render(value));
  for (const marker of ["SCIENCE-ONCE", "INTEGRATION-ONCE", "AUTHOR-REASON", "AUTHOR-ISSUE", "QUARANTINE-EXACT"])
    assert.equal(tex.split(marker).length - 1, 1, marker);
  const appendix = tex.indexOf("\\section*{Authoring audit appendix}");
  assert(appendix > tex.indexOf("INTEGRATION-ONCE")); assert(appendix > tex.indexOf("SCIENCE-ONCE"));
  assert(tex.indexOf("QUARANTINE-EXACT") > appendix);
  assert(tex.includes("ideaAssessment.rawResponse")); assert(tex.includes("ideaAssessment.mergedResponseJson"));
  assert(tex.includes(value.ideaAssessment.rawResponseSha256)); assert(tex.includes("not accepted science"));
  assert(!tex.includes('"action":"advance"')); assert.equal(JSON.stringify(value), before);
});
test("unknown similarly named data, extended audit schemas and hash/policy mismatches never disappear", () => {
  const ordinary = { summary: "Summary first.", ideaAssessment: { rawResponse: "UNRECOGNIZED-SCIENCE: z_h", mergedResponseJson: "UNRECOGNIZED-MERGED", scientificFinding: "IMPORTANT-ADVERSE-RESULT" } };
  const tex = readable(render(ordinary));
  assert(tex.includes("UNRECOGNIZED-SCIENCE")); assert(tex.includes("UNRECOGNIZED-MERGED")); assert(tex.includes("IMPORTANT-ADVERSE-RESULT"));
  assert(!tex.includes("\\section*{Authoring audit appendix}"));
  for (const change of [
    (v: ReturnType<typeof auditFixture>) => { v.ideaAssessment.rawResponseSha256 = "b".repeat(64); },
    (v: ReturnType<typeof auditFixture>) => { v.ideaAssessment.policy.sha256 = "c".repeat(64); },
    (v: ReturnType<typeof auditFixture>) => { v.ideaAssessment.schemaVersion = "future-version"; },
    (v: ReturnType<typeof auditFixture>) => { Object.assign(v.ideaAssessment, { scientificFinding: "UNKNOWN-ADVERSE-SCIENCE" }); },
    (v: ReturnType<typeof auditFixture>) => { v.ideaAssessment.mergedResponseJson = "{not-json"; },
  ]) {
    const value = auditFixture(); change(value); const output = readable(render(value));
    assert(!output.includes("\\section*{Authoring audit appendix}"));
    assert(output.includes(readable(escapeSourceAuthorityLatexText(value.ideaAssessment.rawResponse))));
  }
});
