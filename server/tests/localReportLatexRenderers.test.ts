import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  buildWorkflowLocalReportLatexRejectionRecord,
  collectLiteratureOpenQuestionLatexFidelityIssues,
  collectProseMathLatexPresentationIssues,
  escapeLatexTeletypeText,
  isIdentifierLikeArtifactValue,
  isLocalFirstReportLatexStageExcludedByDefault,
  isLocalLatexCompileProbeEnabledForEveryRender,
  LOCAL_REPORT_LATEX_REJECTION_SCHEMA_VERSION,
  renderArtifactValueAsLatex,
  renderIdentifierLikeArtifactValueAsLatex,
  renderLiteratureSurveyReportLatex,
  renderWorkflowLatexLocalFallback,
  resolveLocalFirstReportLatexRoute,
} from "../src/services/orchestrator.js";
import { plainEscapeLatexText } from "../src/services/workflow/latex.js";

const orchestratorSource = fs.readFileSync(
  path.join(import.meta.dirname, "..", "src", "services", "orchestrator.ts"),
  "utf8",
);

// ---------------------------------------------------------------------------
// (a) generic renderer: identifier-class keys and values are teletype, not prose.
// ---------------------------------------------------------------------------

test("identifier-like values are recognized by key class or token shape, never by vocabulary", () => {
  assert.equal(isIdentifierLikeArtifactValue("https://example.org/abs/1234.5678"), true);
  assert.equal(isIdentifierLikeArtifactValue("10.1000/xyz123"), true);
  assert.equal(isIdentifierLikeArtifactValue("arxiv_2603_25571"), true, "three segments");
  assert.equal(isIdentifierLikeArtifactValue("validated_negative"), true, "multi-letter snake_case");
  assert.equal(isIdentifierLikeArtifactValue("results_table.csv"), true, "file-like token");
  assert.equal(isIdentifierLikeArtifactValue("abc123", "ideaId"), true, "identifier key class");
  assert.equal(isIdentifierLikeArtifactValue("v2", "schemaVersion"), true);
  assert.equal(isIdentifierLikeArtifactValue("arXiv:2101.00005"), true, "prefixed identifier with a dotted payload");
  assert.equal(isIdentifierLikeArtifactValue("runs/2026/output"), true, "three-segment path");
  assert.equal(isIdentifierLikeArtifactValue("low"), false, "plain word stays prose");
  assert.equal(isIdentifierLikeArtifactValue("3.5"), false, "number stays prose");
  assert.equal(isIdentifierLikeArtifactValue("a_b"), false, "subscript shape stays prose/math");
  assert.equal(isIdentifierLikeArtifactValue("x_2"), false);
  assert.equal(isIdentifierLikeArtifactValue("a b"), false, "whitespace is never an identifier");
  assert.equal(isIdentifierLikeArtifactValue("a b", "ideaId"), false, "key class does not override the token shape");
  // Ratios, pairs, and labels with a slash or colon are prose, not locators.
  for (const prose of ["dT/dz", "1/2", "N/A", "yes/no", "10:30", "Note:", "i.e", "e.g"]) {
    assert.equal(isIdentifierLikeArtifactValue(prose), false, `${prose} stays prose`);
  }
  // A snake_case token whose head segment is a symbol name known to the prose-math
  // renderer is left to that renderer.
  assert.equal(isIdentifierLikeArtifactValue("rho_max"), false);
  assert.equal(isIdentifierLikeArtifactValue("delta_p"), false);
  assert.ok(!renderArtifactValueAsLatex("dT/dz", 1).includes("\\nolinkurl"), "a derivative-shaped ratio is not a locator");
  assert.equal(renderArtifactValueAsLatex("1/2", 1), "1/2");
  assert.equal(renderArtifactValueAsLatex("N/A", 1), "N/A");
});

test("identifier key class: id is a suffix boundary, not a substring", () => {
  for (const key of ["id", "ID", "ideaId", "runId", "sessionID", "run_id", "sourceUrl", "doi", "bibtexKey", "contentHash", "schemaVersion", "ideaSemanticSignature", "identifier"]) {
    assert.equal(isIdentifierLikeArtifactValue("x1", key), true, `${key} is an identifier key`);
  }
  for (const key of ["valid", "grid", "paid", "fluid", "solid", "severity", "status"]) {
    assert.equal(isIdentifierLikeArtifactValue("x1", key), false, `${key} is not an identifier key`);
  }
  const tex = renderArtifactValueAsLatex({ valid: "uniform", grid: "yes", runId: "r1" }, 0);
  assert.ok(tex.includes("\\textbf{Valid:} uniform"), "an ordinary key ending in id keeps its prose value");
  assert.ok(tex.includes("\\textbf{Grid:} yes"));
  assert.ok(tex.includes("\\textbf{Run Id:} \\texttt{r1}"));
});

test("identifier rendering is teletype/nolinkurl with brace-free escapes", () => {
  assert.equal(renderIdentifierLikeArtifactValueAsLatex("https://x.org/a_b?q=1%20"), "\\nolinkurl{https://x.org/a_b?q=1%20}");
  assert.equal(renderIdentifierLikeArtifactValueAsLatex("arxiv_2603_25571"), "\\texttt{arxiv\\_2603\\_25571}");
  assert.equal(escapeLatexTeletypeText("a_b^c{d}~e\\f"), "a\\_b\\char94 c\\char123 d\\char125 \\char126 e\\textbackslash f");
  assert.ok(!/[{}]/.test(escapeLatexTeletypeText("x^y{z}")), "teletype escapes never introduce braces");
});

test("generic renderer routes identifier fields and snake_case values away from prose escaping", () => {
  const tex = renderArtifactValueAsLatex(
    {
      url: "https://example.org/abs/1234.5678",
      bibtexKey: "arxiv_1234_5678",
      status: "validated_negative",
      severity: "low",
      artifactId: "run-7",
    },
    0,
  );
  assert.ok(tex.includes("\\textbf{Url:} \\nolinkurl{https://example.org/abs/1234.5678}"), "url key -> nolinkurl");
  assert.ok(tex.includes("\\textbf{Bibtex Key:} \\texttt{arxiv\\_1234\\_5678}"), "key class -> texttt");
  assert.ok(tex.includes("\\textbf{Status:} \\texttt{validated\\_negative}"), "snake_case value -> texttt");
  assert.ok(tex.includes("\\textbf{Severity:} low"), "plain word stays prose");
  assert.ok(tex.includes("\\textbf{Artifact Id:} \\texttt{run-7}"), "Id key class -> texttt");
  assert.deepEqual(collectProseMathLatexPresentationIssues(`\\begin{document}${tex}\\end{document}`), []);
  // Array entries of identifier shape follow the same rule; a run-in deep object keeps the
  // locked "low; a; b" shape from the earlier renderer tests.
  const list = renderArtifactValueAsLatex(["data_model_source", "low"], 0);
  assert.ok(list.includes("\\item \\texttt{data\\_model\\_source}"));
  assert.ok(list.includes("\\item low"));
  const legacy = renderWorkflowLatexLocalFallback(
    { review: [{ finding: { severity: "low", tags: ["a", "b"], meta: { note: "x" } } }] },
    "Stage",
  );
  assert.ok(legacy.includes("\\textbf{Severity:} low; \\textbf{Tags:} a; b"));
});

test("generic renderer emits a balanced inline-math span verbatim beside teletype identifiers", () => {
  const tex = renderArtifactValueAsLatex({ note: "\\( r_h \\) path run_output.csv", status: "validated_negative" }, 0);
  assert.ok(tex.includes("\\( r_h \\)"), "the span is emitted verbatim");
  assert.ok(!tex.includes("\\(\\("), "no nested inline delimiters");
  assert.ok(tex.includes("\\texttt{run\\_output.csv}"), "the path beside the span is still teletype");
  assert.ok(tex.includes("\\texttt{validated\\_negative}"), "snake_case value -> texttt");
  assert.ok(!tex.includes("\\textbackslash"), "no escape residue");
  assert.deepEqual(collectProseMathLatexPresentationIssues(`\\begin{document}${tex}\\end{document}`), []);
  assert.equal(renderArtifactValueAsLatex("\\( a_b \\)", 2), "\\( a_b \\)", "a lone span is not re-wrapped");
  // The short-fragment path is unchanged for a bare TeX fragment.
  const fragment = renderArtifactValueAsLatex({ items: [{ text: "\\partial_x f" }] }, 0);
  assert.ok(fragment.includes("\\(\\partial_x f\\)"), "a bare fragment is still wrapped in math mode");
});

test("plain text escaping maps a backslash to \\textbackslash{} without re-escaping its braces", () => {
  assert.equal(plainEscapeLatexText("a\\b"), "a\\textbackslash{}b");
  assert.equal(plainEscapeLatexText("x{y}z"), "x\\{y\\}z");
  assert.equal(plainEscapeLatexText("a_b^c & 5% #1 $2 ~"), "a\\_b\\textasciicircum{}c \\& 5\\% \\#1 \\$2 \\textasciitilde{}");
  assert.ok(!plainEscapeLatexText("\\{}").includes("\\textbackslash\\{\\}"), "no visible brace glyphs after a backslash");
});

// ---------------------------------------------------------------------------
// (b)(d)(f) routing, pre-check semantics, compile-probe default.
// ---------------------------------------------------------------------------

test("local-first route: stage renderer by default, generic only under the switch, exclusions win", () => {
  const saved = process.env.AP_LOCAL_REPORT_LATEX_EXCLUDE;
  delete process.env.AP_LOCAL_REPORT_LATEX_EXCLUDE;
  try {
    assert.deepEqual(
      resolveLocalFirstReportLatexRoute({ stageLabel: "Literature Survey", genericEnabled: false, explicitlyDisabled: false, hasStageRenderer: true }),
      { attempt: true, renderer: "stage_renderer", reason: "stage_renderer", genericFallbackEnabled: false },
    );
    assert.deepEqual(
      resolveLocalFirstReportLatexRoute({ stageLabel: "Literature Survey", genericEnabled: true, explicitlyDisabled: false, hasStageRenderer: true }),
      { attempt: true, renderer: "stage_renderer", reason: "stage_renderer", genericFallbackEnabled: true },
    );
    assert.deepEqual(
      resolveLocalFirstReportLatexRoute({ stageLabel: "Computation Review", genericEnabled: true, explicitlyDisabled: false, hasStageRenderer: false }),
      { attempt: true, renderer: "generic_renderer", reason: "generic_renderer", genericFallbackEnabled: true },
    );
    assert.deepEqual(
      resolveLocalFirstReportLatexRoute({ stageLabel: "Computation Review", genericEnabled: false, explicitlyDisabled: false, hasStageRenderer: false }),
      { attempt: false, reason: "not_enabled", genericFallbackEnabled: false },
    );
    assert.deepEqual(
      resolveLocalFirstReportLatexRoute({ stageLabel: "Literature Survey", genericEnabled: false, explicitlyDisabled: true, hasStageRenderer: true }),
      { attempt: false, reason: "explicitly_disabled", genericFallbackEnabled: false },
    );
    assert.deepEqual(
      resolveLocalFirstReportLatexRoute({ stageLabel: "Derivation Execution", genericEnabled: true, explicitlyDisabled: false, hasStageRenderer: true }),
      { attempt: false, reason: "default_excluded", genericFallbackEnabled: false },
    );
    assert.equal(isLocalFirstReportLatexStageExcludedByDefault("Derivation Execution Continuation"), true);
    assert.equal(isLocalFirstReportLatexStageExcludedByDefault("Literature Survey"), false);
    assert.equal(isLocalFirstReportLatexStageExcludedByDefault("Theory Derivation Addendum"), true, "the addendum is permanently excluded");
    // Frozen-table default: the generic renderer without the operator switch, under its own
    // route reason, with no second local renderer to fall back to. The operator switch and
    // a stage renderer still win over the table; the exclusions win over everything.
    assert.deepEqual(
      resolveLocalFirstReportLatexRoute({ stageLabel: "Computation Review", genericEnabled: false, explicitlyDisabled: false, hasStageRenderer: false, tableDefault: true }),
      { attempt: true, renderer: "generic_renderer", reason: "stage_default_generic", genericFallbackEnabled: false },
    );
    assert.deepEqual(
      resolveLocalFirstReportLatexRoute({ stageLabel: "Computation Review", genericEnabled: true, explicitlyDisabled: false, hasStageRenderer: false, tableDefault: true }),
      { attempt: true, renderer: "generic_renderer", reason: "generic_renderer", genericFallbackEnabled: true },
    );
    assert.deepEqual(
      resolveLocalFirstReportLatexRoute({ stageLabel: "Computation Review", genericEnabled: false, explicitlyDisabled: true, hasStageRenderer: false, tableDefault: true }),
      { attempt: false, reason: "explicitly_disabled", genericFallbackEnabled: false },
    );
    assert.deepEqual(
      resolveLocalFirstReportLatexRoute({ stageLabel: "Computation Review", genericEnabled: false, explicitlyDisabled: false, hasStageRenderer: false, tableDefault: false }),
      { attempt: false, reason: "not_enabled", genericFallbackEnabled: false },
    );
    assert.deepEqual(
      resolveLocalFirstReportLatexRoute({ stageLabel: "Theory Derivation Addendum", genericEnabled: false, explicitlyDisabled: false, hasStageRenderer: false, tableDefault: true }),
      { attempt: false, reason: "default_excluded", genericFallbackEnabled: false },
    );
    process.env.AP_LOCAL_REPORT_LATEX_EXCLUDE = "Literature Survey";
    assert.deepEqual(
      resolveLocalFirstReportLatexRoute({ stageLabel: "literature survey", genericEnabled: true, explicitlyDisabled: false, hasStageRenderer: true }),
      { attempt: false, reason: "operator_excluded", genericFallbackEnabled: false },
    );
    process.env.AP_LOCAL_REPORT_LATEX_EXCLUDE = "Computation Review";
    assert.deepEqual(
      resolveLocalFirstReportLatexRoute({ stageLabel: "Computation Review", genericEnabled: false, explicitlyDisabled: false, hasStageRenderer: false, tableDefault: true }),
      { attempt: false, reason: "operator_excluded", genericFallbackEnabled: false },
    );
  } finally {
    if (saved === undefined) {
      delete process.env.AP_LOCAL_REPORT_LATEX_EXCLUDE;
    } else {
      process.env.AP_LOCAL_REPORT_LATEX_EXCLUDE = saved;
    }
  }
});

test("compile probe covers every local render by default; AP_LOCAL_LATEX_COMPILE_PROBE=0 limits it", () => {
  assert.equal(isLocalLatexCompileProbeEnabledForEveryRender(undefined), true);
  assert.equal(isLocalLatexCompileProbeEnabledForEveryRender(""), true);
  assert.equal(isLocalLatexCompileProbeEnabledForEveryRender("1"), true);
  assert.equal(isLocalLatexCompileProbeEnabledForEveryRender("0"), false);
  assert.match(orchestratorSource, /const probeForced = isLocalLatexCompileProbeEnabledForEveryRender\(\);/);
});

test("local render rejection record carries mechanical reasons only and the rejected render hash", () => {
  const record = buildWorkflowLocalReportLatexRejectionRecord({
    stageLabel: "Literature Survey",
    route: "stage_renderer",
    renderer: "stage_renderer",
    issues: ["  local render failed the LaTeX compile probe ", "local render failed the LaTeX compile probe", ""],
    rejectedPdfLatex: "\\documentclass{article}",
    rejectedAt: "2026-01-01T00:00:00.000Z",
  });
  assert.equal(record.schemaVersion, LOCAL_REPORT_LATEX_REJECTION_SCHEMA_VERSION);
  assert.deepEqual(record.issues, ["local render failed the LaTeX compile probe"]);
  assert.match(record.rejectedPdfLatexSha256 ?? "", /^[0-9a-f]{64}$/);
  const declined = buildWorkflowLocalReportLatexRejectionRecord({
    stageLabel: "Literature Survey",
    route: "stage_renderer",
    renderer: "none",
    issues: ["stage renderer pre-check: the accepted artifactJson is not locally renderable"],
  });
  assert.equal(declined.rejectedPdfLatexSha256, undefined);
});

test("dual-artifact LaTeX phase: pre-check decides the path, rejection is persisted, binding is honest", () => {
  const start = orchestratorSource.indexOf('process.env.AP_LOCAL_REPORT_LATEX === "1"');
  assert.ok(start > 0);
  const block = orchestratorSource.slice(start, start + 6000);
  assert.match(block, /auditOptions\?\.renderLocalReportLatex\?\.\(artifactJson, stageLabel\)/, "stage renderer hook is consulted first");
  assert.match(block, /stageRendered !== undefined \? "stage_renderer" : localFirstRoute\.genericFallbackEnabled \? "generic_renderer" : "none"/, "undefined render = path decision");
  assert.match(block, /stage renderer pre-check: the accepted artifactJson is not locally renderable/);
  const sidecarIndex = block.indexOf("await writeWorkflowLocalReportLatexRejectionSidecar(dualAuditDirectory, localRenderRejection, rejectedPdfLatex)");
  const apiPhaseIndex = block.indexOf('let latexCompletion = "";');
  assert.ok(sidecarIndex > 0 && apiPhaseIndex > sidecarIndex, "rejection sidecar is written before the API LaTeX phase starts");
  // The pre-check never enters validateArtifactJson: the hook is consulted only inside the
  // LaTeX phase, after the accepted artifact record has been written.
  const acceptedWriteIndex = orchestratorSource.indexOf('"accepted-artifact-json.json"');
  assert.ok(acceptedWriteIndex > 0 && acceptedWriteIndex < start, "accepted artifact is persisted before any local render is attempted");
  const validateHookIndex = orchestratorSource.indexOf("auditOptions.validateArtifactJson(");
  assert.ok(validateHookIndex < 0 || !orchestratorSource.slice(validateHookIndex, validateHookIndex + 800).includes("renderLocalReportLatex"));
  // API-path binding states the local-first outcome truthfully.
  const apiBinding = orchestratorSource.slice(apiPhaseIndex + start, apiPhaseIndex + start + 20000);
  assert.match(apiBinding, /latexLocalFirst: false,\s*localFirstRoute: localFirstRoute\.reason,\s*localFirstAttempted: localFirstRoute\.attempt,/);
  assert.match(apiBinding, /localRenderRejection: \{\s*renderer: localRenderRejection\.renderer,\s*issues: localRenderRejection\.issues,/);
  // Local-first accepted binding names the renderer and the route.
  assert.match(block, /latexLocalFirst: true,\s*localRenderer,\s*localFirstRoute: localFirstRoute\.reason,\s*transport: "local_deterministic_render"/);
});

test("Literature Survey registers the deterministic renderer as its local-first hook", () => {
  const index = orchestratorSource.indexOf('"literature-open-question-candidate-provenance-v2"');
  assert.ok(index > 0);
  const options = orchestratorSource.slice(index, index + 1500);
  assert.match(options, /validateLatexArtifactJsonFidelity:\s*collectLiteratureOpenQuestionLatexFidelityIssues/);
  assert.match(options, /renderLocalReportLatex: \(artifactJson, label\) =>\s*renderLiteratureSurveyReportLatex\(artifactJson, label\)/);
  assert.match(options, /latexPresentationInstructions: \[/, "API LaTeX phase instructions remain for the fallback path");
});

// ---------------------------------------------------------------------------
// (c) Literature renderer on a fixture with every shape the validator inspects.
// ---------------------------------------------------------------------------

const LITERATURE_FIXTURE: Record<string, unknown> = {
  status: "complete",
  summary: "The source belongs to a data-driven reconstruction program; the assessed candidates position it against direct inversion methods. Consequences for idea generation: pair the source with candidate 5 for a cross-check.",
  referenceInventory: [
    { candidateNumber: 1, title: "Source paper title", year: 0, journal: "", doi: "", url: "https://arxiv.org/abs/2603.00001", bibtexKey: "arxiv_2603_00001", source: "Uploaded Data File", sourceContext: true, classification: "preserved_source_context", reason: "The source paper itself.", downstreamUse: "background" },
    { candidateNumber: 2, title: "Bibliography entry with under_score token", year: 2019, journal: "Journal A", doi: "10.1000/a_b", url: "https://doi.org/10.1000/a_b", bibtexKey: "ref_2019", source: "Source bibliography", sourceContext: true, classification: "preserved_source_context", reason: "Preserved bibliography entry.", downstreamUse: "background" },
    { candidateNumber: 5, title: "Closest prior reconstruction method", year: 2021, journal: "Journal B", doi: "", url: "https://arxiv.org/abs/2101.00005", bibtexKey: "arxiv_2101_00005", source: "arXiv metadata search", sourceContext: false, classification: "core", reason: "Closest methodological alternative to the source.", downstreamUse: "method" },
    { candidateNumber: 7, title: "Supporting calibration data set", year: 2020, journal: "", doi: "", url: "https://arxiv.org/abs/2001.00007", bibtexKey: "arxiv_2001_00007", source: "INSPIRE metadata search", sourceContext: false, classification: "supporting", reason: "Provides the calibration data the source trains on.", downstreamUse: "data" },
    { candidateNumber: 9, title: "Marginal comparator~with x^2 scaling -- proceedings", year: 2018, journal: "Proc. C", doi: "", url: "https://arxiv.org/abs/1801.00009", bibtexKey: "arxiv_1801_00009", source: "arXiv metadata search", sourceContext: false, classification: "marginal", reason: "Proceedings version of a carried work.", downstreamUse: "none" },
    { candidateNumber: 11, title: "Excluded overview", year: 2017, journal: "", doi: "", url: "https://example.org/11", bibtexKey: "example_2017_11", source: "arXiv metadata search", sourceContext: false, classification: "excluded", reason: "Popular-level overview without a citable result.", downstreamUse: "none" },
  ],
  referenceAssessments: [
    { candidateNumber: 5, classification: "core", reason: "Closest methodological alternative to the source.", downstreamUse: "method" },
    { candidateNumber: 7, classification: "supporting", reason: "Provides the calibration data the source trains on.", downstreamUse: "data" },
    { candidateNumber: 9, classification: "marginal", reason: "Proceedings version of a carried work; the assessment adds this note.", downstreamUse: "none" },
    { candidateNumber: 11, classification: "excluded", reason: "Popular-level overview without a citable result.", downstreamUse: "none" },
  ],
  carryForwardCandidateNumbers: [5, 7],
  companionSourceCandidates: [
    { candidateNumber: 5, complementRole: "method", combinationValue: "Supplies an independent route for a cross-check of the learned functions." },
  ],
  citationPlan: [
    { candidateNumbers: [5, 7], bucket: "core_method", rationale: "Lineage of reconstruction methods.", targetSections: ["Introduction", "Methods"], minimumCitationCount: 1 },
  ],
  defensibleOpenQuestions: [
    { id: "G1", text: "No uncertainty model accompanies the reconstruction, whereas the calibration literature quantifies its spread.", candidateRefs: [5, 7] },
    "G2: Contrast the source with the proceedings comparator, candidates 9 and 5.",
    { id: "G3", text: "Whether the method generalizes beyond the trained regime is open. Candidates 5, 7.", candidateRefs: [5, 7] },
  ],
  coverage: { allCandidateCount: 6, reviewRequiredCandidateCount: 4, reviewedCandidateNumbers: [5, 7, 9, 11], unreviewedCandidateNumbers: [] },
  limitations: ["The metadata providers returned mostly adjacent records for the executed queries."],
};

test("non-carried source titles remain exact literal identity while adjacent scientific escaped powers still fail", () => {
  for (const title of [
    "Marginal comparator with x^2 scaling",
    "Coordinates T^(nu-4) and partial_x with chi6",
    "Filename analysis/chi6.csv and under_score",
  ]) {
    const accepted = structuredClone(LITERATURE_FIXTURE);
    const inventory = accepted.referenceInventory as Array<Record<string, unknown>>;
    const record = inventory.find(entry => entry.candidateNumber === 9)!;
    record.title = title;
    const before = JSON.stringify(accepted);
    const tex = renderLiteratureSurveyReportLatex(accepted, "Literature Survey");
    assert.ok(tex);
    assert.deepEqual(collectLiteratureOpenQuestionLatexFidelityIssues(accepted, tex), [], title);
    assert.deepEqual(collectProseMathLatexPresentationIssues(tex), [], title);
    assert.ok(tex.includes(`\\texttt{${plainEscapeLatexText(title)}}`), "the provenance title has an explicit literal context");
    assert.equal(collectProseMathLatexPresentationIssues(tex.replace(
      "\\end{document}", String.raw`A scientific scale T\textasciicircum{}(nu-4).\end{document}`,
    )).length, 1, "literal metadata must not disable the scientific-prose tripwire next to it");
    assert.equal(JSON.stringify(accepted), before);
  }
});

test("Literature renderer: fidelity-clean, tripwire-clean, exactly-once inventory, G section first", () => {
  const tex = renderLiteratureSurveyReportLatex(structuredClone(LITERATURE_FIXTURE), "Literature Survey");
  assert.ok(tex, "fixture is locally renderable");
  assert.deepEqual(collectLiteratureOpenQuestionLatexFidelityIssues(LITERATURE_FIXTURE, tex), []);
  assert.deepEqual(collectProseMathLatexPresentationIssues(tex), []);
  assert.ok(tex.startsWith("\\documentclass[11pt]{article}") && tex.endsWith("\\end{document}"), "complete document");
  // Open questions are the first section after the stage title, so each label's first
  // occurrence is its own entry.
  const sections = Array.from(tex.matchAll(/\\section\*\{([^}]*)\}/g), (match) => match[1]);
  assert.equal(sections[0], "Literature Survey");
  assert.equal(sections[1], "Defensible open questions");
  for (const label of ["G1", "G2", "G3"]) {
    assert.ok(tex.search(new RegExp(`\\b${label}\\b`)) > tex.indexOf("\\section*{Defensible open questions}"));
  }
  // Declared candidate set printed only when the text does not already name it exactly.
  assert.match(tex, /\\textbf\{G1\.\} No uncertainty model[^\n]* Candidates 5, 7\./);
  assert.match(tex, /\\textbf\{G3\.\} Whether the method generalizes[^\n]*Candidates 5, 7\.\n/);
  assert.ok(!/G3\.\}[^\n]*Candidates 5, 7\. Candidates 5, 7\./.test(tex), "no duplicated candidate list");
  assert.match(tex, /\\item G2: Contrast the source with the proceedings comparator, candidates 9 and 5\./);
  // Every carry-forward and preserved reference appears exactly once as "Candidate N.".
  for (const candidateNumber of [1, 2, 5, 7]) {
    assert.equal((tex.match(new RegExp(`Candidate ${candidateNumber}\\.`, "g")) ?? []).length, 1, `candidate ${candidateNumber} once`);
  }
  // Carry-forward order is the accepted order; preserved entries are not repeated among carry-forward.
  assert.ok(tex.indexOf("Candidate 5.") < tex.indexOf("Candidate 7."));
  assert.match(tex, /Carry-forward candidate numbers \(accepted order\):\} 5, 7\./);
  // Titles with identifier characters use reversible teletype escapes (\_), never \textunderscore.
  assert.ok(tex.includes("\\texttt{Bibliography entry with under\\_score token}"));
  assert.ok(!tex.includes("\\textunderscore"));
  assert.match(tex, /\\texttt\{Marginal comparator\\char126 with x\\char94 2 scaling[^{}]*proceedings\}/, "tie and caret stay brace-free inside texttt");
  // Identifiers are locators/teletype.
  assert.ok(tex.includes("\\nolinkurl{https://arxiv.org/abs/2101.00005}"));
  assert.ok(tex.includes("BibTeX key: \\texttt{arxiv\\_2101\\_00005}"));
  assert.ok(tex.includes("DOI: \\nolinkurl{10.1000/a_b}"));
  // Non-carried comparator provenance block for the marginal candidate 9 named by G2.
  const provenance = tex.slice(tex.indexOf("\\section*{Non-carried comparator provenance}"));
  // The exact-title identity check projects a tie (~) to a space on both sides, so the
  // provenance title is literal teletype with reversible escapes and the tie
  // already projected, not a scientific relation to reinterpret.
  assert.match(provenance, /Non-carried comparator provenance, Candidate 9\.\} \\texttt\{Marginal comparator with x\\textasciicircum\{\}2 scaling[^{}]*proceedings\}\. Accepted classification: marginal\. Source URL: \\nolinkurl\{https:\/\/arxiv\.org\/abs\/1801\.00009\}\. Referenced by: G2\./);
  assert.ok(!provenance.includes("\\textasciitilde"), "no escaped tie survives in the provenance title");
  assert.match(provenance, /is not a formal citation/);
  assert.ok(!/\\cite\{|\\bibitem/.test(tex), "no formal citations in the local render");
  // Assessment notes list only the record that differs from its inventory entry.
  const notes = tex.slice(tex.indexOf("\\subsection*{Reference assessment notes}"), tex.indexOf("\\section*{Coverage}"));
  assert.match(notes, /Assessment for candidate 9:/);
  assert.ok(!/Assessment for candidate 5:/.test(notes) && !/Assessment for candidate 7:/.test(notes));
  // Coverage number lists and limitations are printed; the provenance notice is present.
  assert.match(tex, /\\textbf\{Reviewed Candidate Numbers:\} 5, 7, 9, 11/);
  assert.match(tex, /\\textbf\{Unreviewed Candidate Numbers:\} \(none\)/);
  assert.ok(tex.includes("serialized locally by the deterministic transport renderer"));
  assert.ok(tex.includes("Bucket \\texttt{core\\_method} (minimum citations: 1; target sections: Introduction, Methods). Candidates 5, 7."));
  // Unknown top-level fields still render (generic), so no accepted content is dropped.
  const withExtra = renderLiteratureSurveyReportLatex({ ...structuredClone(LITERATURE_FIXTURE), extraNote: "kept verbatim" }, "Literature Survey");
  assert.ok(withExtra?.includes("\\section*{Extra Note}") && withExtra.includes("kept verbatim"));
  // Input is not mutated.
  assert.deepEqual(LITERATURE_FIXTURE, JSON.parse(JSON.stringify(LITERATURE_FIXTURE)));
});

test("Literature renderer pre-check declines unrenderable shapes (path decision only)", () => {
  assert.equal(renderLiteratureSurveyReportLatex({}, "Literature Survey"), undefined, "no inventory");
  assert.equal(
    renderLiteratureSurveyReportLatex({ ...structuredClone(LITERATURE_FIXTURE), referenceInventory: [{ candidateNumber: 5 }, { candidateNumber: 5 }] }, "Literature Survey"),
    undefined,
    "duplicate candidate numbers",
  );
  assert.equal(
    renderLiteratureSurveyReportLatex({ ...structuredClone(LITERATURE_FIXTURE), carryForwardCandidateNumbers: [5, 99] }, "Literature Survey"),
    undefined,
    "carry-forward number outside the inventory",
  );
  assert.equal(
    renderLiteratureSurveyReportLatex({ ...structuredClone(LITERATURE_FIXTURE), carryForwardCandidateNumbers: undefined }, "Literature Survey"),
    undefined,
    "carry-forward list absent",
  );
  assert.equal(
    renderLiteratureSurveyReportLatex(
      { ...structuredClone(LITERATURE_FIXTURE), defensibleOpenQuestions: ["G4: compare references 12 through 15 as a block."] },
      "Literature Survey",
    ),
    undefined,
    "unparseable legacy candidate syntax",
  );
  assert.equal(
    renderLiteratureSurveyReportLatex(
      { ...structuredClone(LITERATURE_FIXTURE), defensibleOpenQuestions: [{ id: "G4", text: "Names candidate 11 in prose.", candidateRefs: [5] }] },
      "Literature Survey",
    ),
    undefined,
    "text names a candidate outside its declared set",
  );
  // A structured entry with no usable id is rendered generically (the validator drops it
  // too), in its own list after the labelled entries so its generic key/value rows can
  // never fall inside the preceding label's segment.
  const unlabeled = {
    ...structuredClone(LITERATURE_FIXTURE),
    defensibleOpenQuestions: [{ id: "G1", text: "Question one.", candidateRefs: [5] }, { text: "no identifier", candidateRefs: [5] }],
  };
  const tex = renderLiteratureSurveyReportLatex(unlabeled, "Literature Survey");
  assert.ok(tex && tex.includes("no identifier"));
  assert.deepEqual(collectLiteratureOpenQuestionLatexFidelityIssues(unlabeled, tex), []);
  assert.ok(tex.indexOf("no identifier") > tex.indexOf("\\end{itemize}"), "unlabelled entries follow the labelled list");
  // An empty declared candidate set registers nothing on the validator side, so the text
  // is printed as written and the render stays locally renderable.
  const emptyDeclared = {
    ...structuredClone(LITERATURE_FIXTURE),
    defensibleOpenQuestions: [{ id: "G1", text: "Compare candidates 5 and 7.", candidateRefs: [] }],
  };
  const emptyDeclaredTex = renderLiteratureSurveyReportLatex(emptyDeclared, "Literature Survey");
  assert.ok(emptyDeclaredTex, "an empty candidateRefs set is locally renderable");
  assert.deepEqual(collectLiteratureOpenQuestionLatexFidelityIssues(emptyDeclared, emptyDeclaredTex), []);
  assert.match(emptyDeclaredTex, /\\textbf\{G1\.\} Compare candidates 5 and 7\.\n/);
});

test("inherited v3 compatibility: charter records the local-first LaTeX rendering rules in generic terms", () => {
  const charter = fs.readFileSync(path.join(import.meta.dirname, "..", "..", "docs", "archive", "autophysicist-design-charter-v3-2.0.md"), "utf8");
  assert.match(charter, /renderLocalReportLatex/);
  assert.match(charter, /local-render-rejection\.json/);
  assert.match(charter, /AP_LOCAL_LATEX_COMPILE_PROBE/);
  assert.match(charter, /Derivation Execution/);
});
