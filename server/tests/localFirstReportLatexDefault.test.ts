import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import {
  buildLatexFidelityDefectExhibits,
  collectForeignWorkflowLatexUuids,
  collectLatexFidelityDefectTokens,
  collectLocalFirstStageDefaultPreCheckIssues,
  collectProseMathLatexPresentationIssues,
  formatLatexFidelityDefectExhibitLines,
  isLocalFirstReportLatexStageDefault,
  isLocalFirstReportLatexStageExcludedByDefault,
  isWorkflowArtifactContractRequest,
  isWorkflowDualArtifactRequest,
  LATEX_FIDELITY_EXCERPT_RADIUS,
  LOCAL_FIRST_INLINE_MATH_SPAN_RE,
  LOCAL_FIRST_REPORT_LATEX_STAGE_RENDERER_LABELS,
  LOCAL_FIRST_REPORT_LATEX_TEX_BEARING_STRING_LIMIT,
  maskInlineMathSpans,
  OrchestratorService,
  renderLocalFirstReportLatexByStageDefault,
  renderWorkflowLatexLocalFallback,
  resolveLocalFirstReportLatexRoute,
  scanArtifactJsonForTexMarkers,
  stripLatexPhaseRuleForLocalFirst,
  verifyLocalWorkflowLatexRenderByCompile,
  WORKFLOW_DUAL_ARTIFACT_RULE,
  WORKFLOW_LATEX_ONLY_ARTIFACT_RULE,
  WORKFLOW_PLAN_DUAL_OUTPUT_SCHEMA,
} from "../src/services/orchestrator.js";
import { normalizeWorkflow } from "../src/services/storage.js";
import type { ResearchSession, ResearchWorkflowState } from "../src/types.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const orchestratorSource = fs.readFileSync(
  path.join(repoRoot, "server", "src", "services", "orchestrator.ts"),
  "utf8",
);
const relayArchive = path.join(repoRoot, "app-data", "live-api", "claude", "done");

function methodText(name: string): string {
  const start = orchestratorSource.indexOf(`  private async ${name}(`);
  assert.ok(start > 0, `method ${name} exists`);
  const next = orchestratorSource.indexOf("\n  private async ", start + 1);
  return orchestratorSource.slice(start, next > 0 ? next : undefined);
}

function functionText(name: string): string {
  const start = orchestratorSource.search(new RegExp(`^(?:export )?(?:async )?function ${name}\\(`, "m"));
  assert.ok(start >= 0, `function ${name} exists`);
  const next = orchestratorSource.slice(start + 1).search(/^(?:export )?(?:async )?function /m);
  return orchestratorSource.slice(start, next > 0 ? start + 1 + next : undefined);
}

// ---------------------------------------------------------------------------------------
// (1) frozen table, route, pre-check.
// ---------------------------------------------------------------------------------------

test("frozen table: exact binding labels, case-insensitive after trimming, deferred labels absent", () => {
  assert.ok(LOCAL_FIRST_REPORT_LATEX_STAGE_RENDERER_LABELS.length >= 12);
  for (const label of LOCAL_FIRST_REPORT_LATEX_STAGE_RENDERER_LABELS) {
    assert.equal(label, label.trim());
    assert.equal(isLocalFirstReportLatexStageDefault(label), true, label);
    assert.equal(isLocalFirstReportLatexStageDefault(` ${label.toUpperCase()} `), true, `${label} case/trim`);
    assert.equal(isLocalFirstReportLatexStageExcludedByDefault(label), false, `${label} is not default-excluded`);
  }
  assert.equal(isLocalFirstReportLatexStageDefault("Computation Review"), true);
  assert.equal(isLocalFirstReportLatexStageDefault("Plan Finalization"), false, "deferred: accepted JSON carries authored TeX");
  assert.equal(isLocalFirstReportLatexStageDefault("Literature Survey [artifact attempt 1]"), false, "stage renderer, not the table");
  assert.equal(isLocalFirstReportLatexStageDefault("Theory Derivation Addendum"), false);
  assert.equal(isLocalFirstReportLatexStageDefault(""), false);
  // A label with an attempt suffix is a different binding label: the table matches exactly.
  assert.equal(isLocalFirstReportLatexStageDefault("Computation Review [artifact attempt 2]"), false);
});

test("route three-state: table default, operator switch, disabled/not enabled", () => {
  const saved = process.env.AP_LOCAL_REPORT_LATEX_EXCLUDE;
  delete process.env.AP_LOCAL_REPORT_LATEX_EXCLUDE;
  try {
    const base = { stageLabel: "Computation Review", hasStageRenderer: false };
    assert.deepEqual(
      resolveLocalFirstReportLatexRoute({ ...base, genericEnabled: false, explicitlyDisabled: false, tableDefault: true }),
      { attempt: true, renderer: "generic_renderer", reason: "stage_default_generic", genericFallbackEnabled: false },
    );
    assert.deepEqual(
      resolveLocalFirstReportLatexRoute({ ...base, genericEnabled: true, explicitlyDisabled: false, tableDefault: true }),
      { attempt: true, renderer: "generic_renderer", reason: "generic_renderer", genericFallbackEnabled: true },
    );
    assert.deepEqual(
      resolveLocalFirstReportLatexRoute({ ...base, genericEnabled: false, explicitlyDisabled: true, tableDefault: true }),
      { attempt: false, reason: "explicitly_disabled", genericFallbackEnabled: false },
    );
    assert.deepEqual(
      resolveLocalFirstReportLatexRoute({ ...base, genericEnabled: false, explicitlyDisabled: false, tableDefault: false }),
      { attempt: false, reason: "not_enabled", genericFallbackEnabled: false },
    );
    // A stage renderer still routes before the table.
    assert.deepEqual(
      resolveLocalFirstReportLatexRoute({ ...base, hasStageRenderer: true, genericEnabled: false, explicitlyDisabled: false, tableDefault: true }),
      { attempt: true, renderer: "stage_renderer", reason: "stage_renderer", genericFallbackEnabled: false },
    );
  } finally {
    if (saved === undefined) {
      delete process.env.AP_LOCAL_REPORT_LATEX_EXCLUDE;
    } else {
      process.env.AP_LOCAL_REPORT_LATEX_EXCLUDE = saved;
    }
  }
});

test("Data Contract admission uses the generic default and retains the original TeX-bearing fallback", () => {
  assert.equal(isLocalFirstReportLatexStageDefault("Data Contract"), true);
  const route = resolveLocalFirstReportLatexRoute({
    stageLabel: "Data Contract", hasStageRenderer: false, genericEnabled: false,
    explicitlyDisabled: false, tableDefault: isLocalFirstReportLatexStageDefault("Data Contract"),
  });
  assert.deepEqual(route, {
    attempt: true, renderer: "generic_renderer", reason: "stage_default_generic", genericFallbackEnabled: false,
  });
  const accepted = { status: "ready_for_intake", requirements: [{
    dataNeedId: "D1", requiredFields: ["M_exp_MeV"],
    unitsAndNormalization: "Use the fixed-T x=mu_B/T hierarchy.",
  }] };
  const before = JSON.stringify(accepted);
  const tex = renderLocalFirstReportLatexByStageDefault(accepted, "Data Contract");
  assert.ok(tex?.includes(String.raw`fixed-T \(x=\mu_{B}/T\) hierarchy`));
  assert.deepEqual(collectProseMathLatexPresentationIssues(tex!), []);
  assert.equal(JSON.stringify(accepted), before);

  const needsApiSerialization = { ...accepted, summary: String.raw`Keep the complete source expression \ln Z with its explanatory prose and original derivative convention.` };
  const fallbackBefore = JSON.stringify(needsApiSerialization);
  assert.equal(collectLocalFirstStageDefaultPreCheckIssues(needsApiSerialization).length, 1);
  assert.equal(renderLocalFirstReportLatexByStageDefault(needsApiSerialization, "Data Contract"), undefined);
  assert.equal(JSON.stringify(needsApiSerialization), fallbackBefore, "Choosing the API serializer never repairs or rejects scientific JSON.");
  assert.equal(resolveLocalFirstReportLatexRoute({
    stageLabel: "Data Contract", hasStageRenderer: false, genericEnabled: false,
    explicitlyDisabled: true, tableDefault: true,
  }).reason, "explicitly_disabled");
});

test("table-default pre-check counts only prose strings the generic renderer would escape", () => {
  const clean = { status: "complete", summary: "Three checks are recorded.", checks: [{ id: "CHK-1", label: "shape gate", result: "passed" }] };
  assert.deepEqual(scanArtifactJsonForTexMarkers(clean).texBearingStringCount, 0);
  assert.deepEqual(collectLocalFirstStageDefaultPreCheckIssues(clean), []);
  const rendered = renderLocalFirstReportLatexByStageDefault(clean, "Computation Review");
  assert.ok(rendered, "an admitted artifact is rendered");
  assert.ok(rendered.includes("rendered deterministically from the accepted machine artifact"), "local-first banner");
  assert.ok(!rendered.includes("API could not complete"), "no API-failure wording on the local-first route");
  assert.deepEqual(collectProseMathLatexPresentationIssues(rendered), []);

  const texProse = { ...clean, summary: "The relation \\frac{a}{b} = c holds in the reduced form \\(x\\)." };
  const scan = scanArtifactJsonForTexMarkers(texProse);
  assert.equal(scan.texBearingStringCount, 1);
  // The balanced \(x\) span is protected (masked, never a marker); the control word outside
  // it is the one residual marker that still routes the artifact to the API serializer.
  assert.equal(scan.texMarkerOccurrenceCount, 1);
  assert.equal(scan.inlineMathSpanCount, 1);
  assert.ok(scan.samples[0]!.startsWith("\\frac"));
  const issues = collectLocalFirstStageDefaultPreCheckIssues(texProse);
  assert.equal(issues.length, LOCAL_FIRST_REPORT_LATEX_TEX_BEARING_STRING_LIMIT < 1 ? 1 : 0);
  assert.match(issues[0] ?? "", /stage-default pre-check: the accepted artifactJson carries 1 prose string\(s\) with TeX markup/);
  assert.equal(renderLocalFirstReportLatexByStageDefault(texProse, "Computation Review"), undefined, "declined = path decision");
  // Inline dollar math, display delimiters.
  assert.equal(scanArtifactJsonForTexMarkers({ note: "the value $a_1 + b$ is fixed" }).texBearingStringCount, 1);
  assert.equal(scanArtifactJsonForTexMarkers({ note: "see \\[ a = b \\]" }).texBearingStringCount, 1);
  // Strings the renderer already sets verbatim (LaTeX-source keys) or in math mode (short
  // TeX fragments) are not counted; nested arrays and objects are walked.
  assert.equal(scanArtifactJsonForTexMarkers({ sourceExactTex: "\\frac{a}{b}", expressionTex: "\\alpha", equations: ["\\alpha_1 = 2"] }).texBearingStringCount, 0);
  assert.equal(scanArtifactJsonForTexMarkers({ items: [{ text: "plain" }, { text: "\\partial_x f" }] }).texBearingStringCount, 0, "a short TeX fragment is math mode");
  assert.equal(scanArtifactJsonForTexMarkers({ symbol: "\\mathrm{T}_{c} \\approx 150 \\mathrm{MeV}" }).texBearingStringCount, 0, "a relation with units is a fragment");
  assert.equal(scanArtifactJsonForTexMarkers({ note: "The bound \\alpha_1 holds for every entry listed" }).texBearingStringCount, 1, "a short sentence carrying a command is prose");
  assert.equal(scanArtifactJsonForTexMarkers({ items: [{ text: `long prose ${"word ".repeat(40)} with \\partial_x f inside` }] }).texBearingStringCount, 1);
});

test("table-default pre-check: balanced inline-math spans are masked; residual markers outside a span still count", () => {
  // The span shape: one line, non-empty, bounded, backslash-led pairs allowed inside, never
  // another delimiter, a bare dollar or percent, a line break, or a sentinel byte.
  assert.equal(LOCAL_FIRST_INLINE_MATH_SPAN_RE.flags, "", "exported without the global flag");
  for (const span of ["\\( a_b \\)", "\\(x^{2}\\)", "\\( \\frac{a}{b} \\, \\{ c \\} \\)", "\\( 5\\% \\)", "\\( \\alpha \\)", "\\( f(x) \\)"]) {
    assert.equal(LOCAL_FIRST_INLINE_MATH_SPAN_RE.test(span), true, span);
  }
  for (const notSpan of ["\\(\\)", "\\( a \\[ b \\] \\)", "\\( $a$ \\)", "\\( a % b \\)", "\\( a\nb \\)", "unbalanced \\( a here", `\\( ${"a".repeat(900)} \\)`]) {
    assert.equal(LOCAL_FIRST_INLINE_MATH_SPAN_RE.test(notSpan), false, JSON.stringify(notSpan));
  }
  assert.deepEqual(maskInlineMathSpans("The value \\( a_b \\) grows with \\( x \\)."), { masked: "The value   grows with  .", spanCount: 2 });
  assert.deepEqual(maskInlineMathSpans("no span"), { masked: "no span", spanCount: 0 });
  // A nested opener is not part of the inner span: the inner span is masked, the outer
  // opener survives as an unbalanced marker.
  assert.deepEqual(maskInlineMathSpans("\\( a \\( b \\)"), { masked: "\\( a  ", spanCount: 1 });
  assert.equal(scanArtifactJsonForTexMarkers({ note: "\\( a \\( b \\)" }).texBearingStringCount, 1);

  const spans = { note: "The value \\( a_b \\) grows with \\( x \\)." };
  const scan = scanArtifactJsonForTexMarkers(spans);
  assert.equal(scan.texBearingStringCount, 0);
  assert.equal(scan.texMarkerOccurrenceCount, 0);
  assert.equal(scan.inlineMathSpanCount, 2);
  assert.deepEqual(collectLocalFirstStageDefaultPreCheckIssues(spans), []);
  // Residual markers outside a span route to the provider exactly as before.
  assert.equal(scanArtifactJsonForTexMarkers({ note: "see \\( a \\) and \\[ b \\]" }).texBearingStringCount, 1, "display delimiter");
  assert.equal(scanArtifactJsonForTexMarkers({ note: "unbalanced \\( a here" }).texBearingStringCount, 1, "unbalanced opener");
  assert.equal(scanArtifactJsonForTexMarkers({ note: "\\( a \\) plus \\alpha outside" }).texBearingStringCount, 1, "control word outside the span");
  assert.equal(scanArtifactJsonForTexMarkers({ note: "\\( a \\) and $b$" }).texBearingStringCount, 1, "dollar span");
  assert.equal(scanArtifactJsonForTexMarkers({ note: "\\( a \\) \\begin{cases} b \\end{cases}" }).texBearingStringCount, 1, "environment");
  const mixedIssues = collectLocalFirstStageDefaultPreCheckIssues({ note: "\\( a \\) plus \\alpha outside" });
  assert.equal(mixedIssues.length, 1);
  assert.match(mixedIssues[0]!, /stage-default pre-check: the accepted artifactJson carries 1 prose string\(s\) with TeX markup/);
  assert.match(mixedIssues[0]!, /; 1 protected inline-math span\(s\) were not counted$/);
  assert.equal(renderLocalFirstReportLatexByStageDefault({ note: "\\( a \\) plus \\alpha outside" }, "Computation Review"), undefined);
  // A short string that is exactly one span is neither a fragment nor a marker: the render
  // keeps it verbatim (no nested delimiters, no escape residue).
  const single = { note: "\\( a_b \\)" };
  assert.equal(scanArtifactJsonForTexMarkers(single).texBearingStringCount, 0);
  assert.equal(scanArtifactJsonForTexMarkers(single).inlineMathSpanCount, 1);
  const rendered = renderLocalFirstReportLatexByStageDefault(single, "Computation Review");
  assert.ok(rendered, "admitted");
  assert.ok(rendered.includes("\\( a_b \\)"), "the span is emitted verbatim");
  assert.ok(!rendered.includes("\\(\\("), "no nested inline delimiters");
  assert.ok(!rendered.includes("\\textbackslash"), "no escape residue");
  assert.deepEqual(collectProseMathLatexPresentationIssues(rendered), []);
  const renderedSpans = renderLocalFirstReportLatexByStageDefault(spans, "Computation Review");
  assert.ok(renderedSpans?.includes("The value \\( a_b \\) grows with \\( x \\)."), "prose around the spans is untouched");
  assert.deepEqual(collectProseMathLatexPresentationIssues(renderedSpans ?? ""), []);
});

test("generic renderer banner is route-aware; the two-argument call keeps the legacy fallback wording", () => {
  const artifact = { status: "complete", summary: "Recorded." };
  const legacy = renderWorkflowLatexLocalFallback(artifact, "Stage");
  assert.ok(legacy.includes("local transport fallback") && legacy.includes("API could not complete"));
  const localFirst = renderWorkflowLatexLocalFallback(artifact, "Stage", "local_first");
  assert.ok(localFirst.includes("rendered deterministically from the accepted machine artifact"));
  assert.ok(!localFirst.includes("API could not complete"));
  const compileFallback = renderWorkflowLatexLocalFallback(artifact, "Stage", "api_compile_fallback");
  assert.ok(compileFallback.includes("did not compile"));
  // Same body, different banner only.
  const body = (tex: string): string => tex.slice(tex.indexOf("\\par\n") + 5);
  assert.equal(body(legacy), body(localFirst));
  assert.equal(body(legacy), body(compileFallback));
});

test("the dual transport consults the table on both route computations and binds the generic renderer honestly", () => {
  const dualTransport = functionText("completeSplitWorkflowDualArtifact");
  assert.equal((dualTransport.match(/tableDefault: isLocalFirstReportLatexStageDefault\(stageLabel\)/g) ?? []).length, 2);
  assert.match(dualTransport, /const stageDefaultPreCheckIssues =\s*stageRendered === undefined && localFirstRoute\.reason === "stage_default_generic"/);
  assert.match(dualTransport, /renderWorkflowLatexLocalFallback\(artifactJson, stageLabel, "local_first"\)/);
  assert.match(dualTransport, /stageDefaultRendered !== undefined \? "generic_renderer" : stageRendered !== undefined \? "stage_renderer"/);
  // The API-serialization fallback branches keep the legacy banner (two-argument call).
  assert.equal((dualTransport.match(/renderWorkflowLatexLocalFallback\(artifactJson, stageLabel\)/g) ?? []).length, 2);
  // Both bindings report their transport through the audit callback; no third envelope key.
  assert.match(dualTransport, /notifyDualArtifactBindingSafely\(auditOptions, \{\s*stageLabel,\s*transport: "local_deterministic_render",/);
  assert.match(dualTransport, /notifyDualArtifactBindingSafely\(auditOptions, \{\s*stageLabel,\s*transport: "separate_json_and_latex_api_calls",/);
  assert.equal((dualTransport.match(/return JSON\.stringify\(\{ artifactJson, pdfLatex(?:: localPdfLatex)? \}\)/g) ?? []).length, 2);
  // Phase-1 hygiene: the strip is decided before Phase 1, applied to the JSON-phase copy
  // only, and recorded on the JSON-phase audit options.
  const stripIndex = dualTransport.indexOf("stripLatexPhaseRuleForLocalFirst(messages)");
  const phase1Index = dualTransport.indexOf("appendWorkflowOutputPhaseInstruction(jsonPhaseMessages.messages, jsonPhaseInstruction)");
  assert.ok(stripIndex > 0 && phase1Index > stripIndex);
  assert.match(dualTransport, /latexRuleStrippedForLocalFirst: true/);
  assert.match(dualTransport, /findReusableAcceptedDualArtifactJson\(\{\s*stageLabel,\s*originalEvidenceSha256,/);
  assert.match(dualTransport, /const originalEvidenceSha256 = workflowMessageEvidenceSha256\(messages\);/, "the reuse hash is computed on the original messages");
  // The completeness repair still carries the original stage messages.
  assert.match(dualTransport, /\[\s*\.\.\.messages,\s*\{ role: "user", content: completenessRepairInstruction \},\s*\]/);
  // Faithfulness repair: excerpt exhibit instead of the whole rejected document.
  assert.match(dualTransport, /formatLatexFidelityDefectExhibitLines\(\s*buildLatexFidelityDefectExhibits\(pdfLatex, latexFidelityIssues\),\s*\)/);
  assert.doesNotMatch(dualTransport, /"Rejected LaTeX-phase response:",\s*pdfLatex,/);
  // The manifest records the strip on both manifest paths of the inner transport.
  const inner = functionText("completeWithTimeoutInner");
  assert.equal((inner.match(/applyWorkflowCallInputManifestLocalFirstLatexRuleStrip\(/g) ?? []).length, 2);
});

// ---------------------------------------------------------------------------------------
// (2) Phase-1 rule stripping.
// ---------------------------------------------------------------------------------------

test("Phase-1 strip: Plan Finalization-shaped messages still satisfy both transport predicates", () => {
  const planMessage = {
    role: "system" as const,
    content: [
      "You are finalizing the collaboratively revised execution plan.",
      WORKFLOW_DUAL_ARTIFACT_RULE,
      `Schema: ${WORKFLOW_PLAN_DUAL_OUTPUT_SCHEMA}`,
      "Requirements:",
      "- pdfLatex must be the complete, compilable human-readable execution-plan document.",
      WORKFLOW_LATEX_ONLY_ARTIFACT_RULE,
      "Current plan:",
      "(plan text)",
    ].join("\n"),
  };
  const schemaExample = JSON.stringify(
    { artifactJson: { status: "", summary: "", items: [{ id: "", note: "" }] }, pdfLatex: "\\section*{Stage}\nComplete API-authored LaTeX artifact." },
    null,
    2,
  );
  const reportMessage = {
    role: "user" as const,
    content: [
      "Stage instructions.",
      WORKFLOW_LATEX_ONLY_ARTIFACT_RULE,
      "Schema:",
      schemaExample,
      "",
      "Inputs:",
      '[[AP_ARTIFACT_BEGIN {"id":"a1","label":"Upstream JSON"}]]',
      '{"pdfLatex": "inside the immutable artifact body", "note": "unchanged"}',
      "[[AP_ARTIFACT_END]]",
      `Trailing rule copy inside the artifact region: ${WORKFLOW_LATEX_ONLY_ARTIFACT_RULE}`,
    ].join("\n"),
  };
  const untouched = { role: "user" as const, content: "No rule here." };
  const messages = [planMessage, reportMessage, untouched];
  const stripped = stripLatexPhaseRuleForLocalFirst(messages);
  assert.equal(stripped.stripped, true);
  assert.notEqual(stripped.messages, messages, "a new array; the originals are not mutated");
  assert.equal(messages[0]!.content, planMessage.content);
  assert.equal(isWorkflowDualArtifactRequest(stripped.messages), true);
  assert.equal(isWorkflowArtifactContractRequest(stripped.messages), true);
  const [plan, report, same] = stripped.messages;
  assert.ok(!plan!.content.includes(WORKFLOW_LATEX_ONLY_ARTIFACT_RULE), "the exact LaTeX rule is removed");
  assert.ok(plan!.content.includes(WORKFLOW_DUAL_ARTIFACT_RULE), "the dual rule stays");
  assert.ok(plan!.content.includes(`Schema: ${WORKFLOW_PLAN_DUAL_OUTPUT_SCHEMA}`), "the schema marker stays byte-identical");
  assert.ok(plan!.content.includes("- pdfLatex must be the complete"), "prose mentions of pdfLatex are not the schema member");
  assert.ok(!plan!.content.includes("\n\n\n"), "no triple blank line left behind");
  // Report-shaped message: the rule and the schema's pdfLatex member are removed before the
  // first artifact marker; nothing after the marker changes.
  const boundary = report!.content.indexOf("[[AP_ARTIFACT_BEGIN");
  const head = report!.content.slice(0, boundary);
  const tail = report!.content.slice(boundary);
  assert.ok(!head.includes(WORKFLOW_LATEX_ONLY_ARTIFACT_RULE));
  assert.ok(!head.includes('"pdfLatex":'));
  const parsedSchema = JSON.parse(head.slice(head.indexOf("{"), head.lastIndexOf("}") + 1)) as Record<string, unknown>;
  assert.deepEqual(Object.keys(parsedSchema), ["artifactJson"], "the schema example stays valid JSON without the member");
  assert.equal(tail, reportMessage.content.slice(reportMessage.content.indexOf("[[AP_ARTIFACT_BEGIN")), "artifact region untouched");
  assert.ok(tail.includes('"pdfLatex": "inside the immutable artifact body"'));
  assert.ok(tail.includes(WORKFLOW_LATEX_ONLY_ARTIFACT_RULE), "a rule copy inside the artifact region is not touched");
  assert.equal(same, untouched, "a message without the rule or the member is returned by reference");
  // No-op input: the same array reference back, stripped=false.
  const untouchedInput = [untouched];
  const none = stripLatexPhaseRuleForLocalFirst(untouchedInput);
  assert.equal(none.stripped, false);
  assert.equal(none.messages, untouchedInput, "a no-op returns the input array by reference");
});

test("Phase-1 strip never rewrites a message carrying a single-call contract schema marker's pdfLatex member", () => {
  // A message that carries the Plan schema marker AND a schema-example pdfLatex member keeps
  // the member (the marker text must survive byte-for-byte); the rule strip still applies.
  const content = [
    WORKFLOW_DUAL_ARTIFACT_RULE,
    `Schema: ${WORKFLOW_PLAN_DUAL_OUTPUT_SCHEMA}`,
    '{"artifactJson": {}, "pdfLatex": "x"}',
    WORKFLOW_LATEX_ONLY_ARTIFACT_RULE,
  ].join("\n");
  const stripped = stripLatexPhaseRuleForLocalFirst([{ role: "system", content }]);
  assert.equal(stripped.stripped, true);
  assert.ok(stripped.messages[0]!.content.includes('"pdfLatex": "x"'));
  assert.ok(!stripped.messages[0]!.content.includes(WORKFLOW_LATEX_ONLY_ARTIFACT_RULE));
  assert.ok(stripped.messages[0]!.content.includes(WORKFLOW_PLAN_DUAL_OUTPUT_SCHEMA));
});

// ---------------------------------------------------------------------------------------
// (3) exporter: API LaTeX that does not compile + valid JSON -> local PDF, no stage failure.
// ---------------------------------------------------------------------------------------

function latexEngineAvailable(): boolean {
  for (const engine of ["pdflatex", "xelatex"]) {
    try {
      const probe = spawnSync(engine, ["--version"], { stdio: "ignore", timeout: 20_000 });
      if (probe.status === 0) {
        return true;
      }
    } catch {
      // try the next engine
    }
  }
  return false;
}

interface ExporterInternals {
  writeWorkflowPdfFallback(
    pdfPath: string,
    title: string,
    plainText: string,
    citationReferences?: unknown[],
    selfRepairContext?: Record<string, unknown>,
  ): Promise<boolean>;
}

function exporterInternals(): ExporterInternals {
  return new OrchestratorService({} as never, {} as never, {} as never, {} as never) as unknown as ExporterInternals;
}

function runningSession(): ResearchSession {
  return {
    id: "local-first-exporter-session",
    workflow: {
      stage: "computation_review",
      stageRerunFailures: { computation_review: 0 },
      generationRun: {
        id: "run-1",
        kind: "computation_review",
        status: "running",
        participantModelIds: ["m1"],
        startedAt: "2026-09-03T00:00:00.000Z",
        updatedAt: "2026-09-03T00:00:00.000Z",
      },
    },
  } as unknown as ResearchSession;
}

const NON_COMPILING_LATEX = [
  "\\documentclass{article}",
  "\\begin{document}",
  "\\section*{Stage}",
  "This document uses an undefined control sequence: \\undefinedcontrolsequencexyz{}",
  "\\end{document}",
].join("\n");

const ACCEPTED_ARTIFACT = {
  status: "complete",
  summary: "Three checks are recorded and every entry resolved.",
  checks: [{ id: "CHK-1", label: "shape gate", result: "passed" }],
};

async function withTempDirectory(t: TestContext, run: (root: string) => Promise<void>): Promise<void> {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "autophysicist-local-first-"));
  try {
    await run(root);
  } finally {
    await fs.promises.rm(root, { recursive: true, force: true });
    t.diagnostic("temporary directory removed");
  }
}

test("exporter: non-compiling API LaTeX with a valid accepted artifact yields a local PDF, no throw, an audit record only", async (t) => {
  if (!latexEngineAvailable()) {
    t.skip("no local TeX engine");
    return;
  }
  await withTempDirectory(t, async (root) => {
    const originalFetch = globalThis.fetch;
    let providerCalls = 0;
    globalThis.fetch = async () => {
      providerCalls += 1;
      throw new Error("no provider in this test");
    };
    try {
      const session = runningSession();
      const pdfPath = path.join(root, "artifact", "stage-report.pdf");
      const written = await exporterInternals().writeWorkflowPdfFallback(
        pdfPath,
        "Stage Report",
        NON_COMPILING_LATEX,
        [],
        {
          session,
          artifactJson: ACCEPTED_ARTIFACT,
          localFallback: { artifactJson: ACCEPTED_ARTIFACT, stageLabel: "Computation Review" },
          transport: "separate_json_and_latex_api_calls",
        },
      );
      assert.equal(written, true, "the accepted artifact is rendered locally instead of failing the stage");
      assert.ok(fs.existsSync(pdfPath), "PDF promoted");
      const tex = await fs.promises.readFile(path.join(root, "artifact", "stage-report.tex"), "utf8");
      assert.ok(tex.includes("did not compile"), "the compile-fallback banner names the route");
      assert.ok(tex.includes("Three checks are recorded"), "the accepted content is rendered unchanged");
      // The rejected document survives verbatim as a sidecar so the audit hash stays checkable.
      const rejected = await fs.promises.readFile(path.join(root, "artifact", "stage-report.rejected.tex"), "utf8");
      assert.equal(rejected, `${NON_COMPILING_LATEX}\n`);
      assert.equal(providerCalls, 0, "no provider call: the storage has no runtime models, and the fallback is local");
      // Audit only: the presentation failure is recorded on the running generation and nothing
      // else on the workflow state moves (no rerun count, no degraded directive).
      const record = session.workflow.generationRun?.presentationFailure;
      assert.ok(record, "presentation failure recorded");
      assert.equal(record.stageLabel, "Computation Review");
      assert.equal(record.reason, "api_latex_compile_failed");
      assert.equal(record.transport, "separate_json_and_latex_api_calls");
      assert.equal(record.localFallbackUsed, true);
      assert.match(record.rejectedLatexSha256, /^[0-9a-f]{64}$/);
      assert.equal(
        record.rejectedLatexSha256,
        createHash("sha256").update(rejected.replace(/\n$/, ""), "utf8").digest("hex"),
        "the recorded hash is the hash of the sidecar document",
      );
      assert.ok(record.compileErrorExcerpt && record.compileErrorExcerpt.length > 0, "the compiler excerpt is kept");
      assert.deepEqual(session.workflow.stageRerunFailures, { computation_review: 0 });
      assert.equal((session.workflow as unknown as { degradedArtifactRuns?: unknown }).degradedArtifactRuns, undefined);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

test("exporter: a local deterministic render skips the typography repairs and every API repair call", async (t) => {
  if (!latexEngineAvailable()) {
    t.skip("no local TeX engine");
    return;
  }
  await withTempDirectory(t, async (root) => {
    const originalFetch = globalThis.fetch;
    let providerCalls = 0;
    globalThis.fetch = async () => {
      providerCalls += 1;
      throw new Error("no provider in this test");
    };
    try {
      const session = runningSession();
      const pdfPath = path.join(root, "local", "stage-report.pdf");
      const written = await exporterInternals().writeWorkflowPdfFallback(
        pdfPath,
        "Stage Report",
        NON_COMPILING_LATEX,
        [],
        {
          session,
          chairAiModelId: "m1",
          localFallback: { artifactJson: ACCEPTED_ARTIFACT, stageLabel: "Computation Review" },
          transport: "local_deterministic_render",
        },
      );
      assert.equal(written, true);
      assert.equal(providerCalls, 0, "no proofread or syntax-repair call for a local render");
      assert.equal(session.workflow.generationRun?.presentationFailure?.transport, "local_deterministic_render");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

test("exporter source: transport gate, bounded order, fallback before the residual throw, and 16 report-class exporters", () => {
  const writer = methodText("writeWorkflowPdfFallback");
  assert.match(writer, /const localDeterministicTransport = selfRepairContext\?\.transport === "local_deterministic_render";/);
  assert.match(writer, /localDeterministicTransport\s*\? normalizeApiEscapedWorkflowLineBreaks\(String\(plainText \|\| ""\)\)\s*: repairApiAuthoredLatexTypography\(/);
  assert.match(writer, /if \(!localDeterministicTransport && selfRepairContext\?\.session && looksLikeCompleteWorkflowLatexDocument\(originalText\)\)/);
  const repairLoop = writer.indexOf("LaTeX Syntax Repair");
  const fallback = writer.indexOf("if (selfRepairContext?.localFallback) {");
  const residualThrow = writer.indexOf("throw new Error(");
  assert.ok(repairLoop > 0 && fallback > repairLoop && residualThrow > fallback, "syntax repair, then local fallback, then the residual throw");
  assert.match(writer, /renderWorkflowLatexLocalFallback\(fallbackArtifactJson, fallbackStageLabel, "api_compile_fallback"\)/);
  assert.match(writer, /finalizeTerminalLocalWorkflowLatexRender\(/);
  assert.match(writer, /generationRun\.presentationFailure = \{/);
  assert.doesNotMatch(writer, /stageRerunFailures/, "the audit record never touches the rerun fuse");
  assert.doesNotMatch(orchestratorSource, /AP_LATEX_FAILURE_COUNTS_AS_STAGE_FAILURE/);
  // Every report-class exporter threads the accepted artifact as the local fallback.
  const fallbackLabels = Array.from(
    orchestratorSource.matchAll(/localFallback: \{\s*artifactJson(?::\s*[^,]*?)?,\s*stageLabel: "([^"]+)",?\s*\}/g),
    (match) => match[1]!,
  );
  const threadedLabels = new Set(fallbackLabels);
  for (const label of [
    "Idea Report",
    "Novelty Context Check",
    "Research Contract Target Definition",
    "Research Contract Claim-Evidence Mapping",
    "Data-Need Check",
    "Data Contract",
    "Data Auto Acquisition",
    "Data Intake Validation",
    "Derivation Review",
    "Calculation-Need Check",
    "Program Planning",
    "Program Planning Handoff",
    "Program Data Preparation",
    "Computation Review",
    "Evidence Synthesis: Evidence Inventory",
    "Evidence Synthesis: Claim Decisions",
    "Manuscript Review",
    "Journal-Fit Review",
    "Final Report",
  ]) {
    assert.ok(threadedLabels.has(label), `${label} exporter threads its accepted artifact`);
  }
  assert.ok(threadedLabels.size >= 16);
  // Every table label has an exporter fallback under the same binding label.
  for (const label of LOCAL_FIRST_REPORT_LATEX_STAGE_RENDERER_LABELS) {
    assert.ok(threadedLabels.has(label), `${label} is both in the table and threaded`);
  }
  // Transport reaches the payload-consuming exporters and the chair-failover callers; the
  // payload helper chains a caller's own binding observer instead of replacing it.
  assert.match(
    methodText("generateApiBackHalfArtifactPayload"),
    /onDualArtifactBinding: async \(binding\) => \{\s*latexTransport = binding\.transport;\s*await callerDualArtifactBindingObserver\?\.\(binding\);/,
  );
  assert.equal((orchestratorSource.match(/transport: payload\.latexTransport,/g) ?? []).length >= 9, true);
  assert.match(orchestratorSource, /transport: handoffLatexTransport,/);
  assert.match(orchestratorSource, /transport: programPlanLatexTransport,/);
  assert.match(orchestratorSource, /transport: programDataPreparationLatexTransport,/);
  // Every generated writeWorkflowPdfFallback call with a table label's localFallback also
  // threads the binding transport, so a local deterministic render never reaches the
  // API-authored typography repairs or an API syntax-repair round at export time. The
  // front-half exporters receive it as a parameter from their generation helpers.
  const fallbackCallSpans: Array<{ label: string; span: string }> = [];
  let cursor = 0;
  for (;;) {
    const start = orchestratorSource.indexOf("this.writeWorkflowPdfFallback(", cursor);
    if (start < 0) {
      break;
    }
    const end = orchestratorSource.indexOf(");", start);
    const span = orchestratorSource.slice(start, end);
    const labelMatch = /localFallback: \{\s*artifactJson(?::\s*[^,]*?)?,\s*stageLabel: "([^"]+)"/.exec(span);
    if (labelMatch) {
      fallbackCallSpans.push({ label: labelMatch[1]!, span });
    }
    cursor = end + 2;
  }
  for (const label of LOCAL_FIRST_REPORT_LATEX_STAGE_RENDERER_LABELS) {
    const calls = fallbackCallSpans.filter((entry) => entry.label === label);
    assert.ok(calls.length >= 1, `${label} has an exporter call`);
    for (const call of calls) {
      if (label === "Data Contract" && /"AutoPhysicist Data Contract", apiPdfLatex, \[\],/.test(call.span)) {
        const manual = methodText("applyManualDataContractWithoutRepairRollback");
        assert.ok(manual.includes(call.span), "this exact exception is the explicit manual import, not a generated exporter");
        assert.match(manual, /const apiPdfLatex =\s*normalizeManualWorkflowPdfMarkdown\(payload\.pdfLatex\) \|\|\s*normalizeManualWorkflowPdfMarkdown\(payload\.artifactLatex\);/);
        assert.match(manual, /if \(!apiContract \|\| !apiPdfLatex\)\s*\{\s*throw new Error\(/);
        assert.match(call.span, /"AutoPhysicist Data Contract", apiPdfLatex, \[\],/);
        assert.doesNotMatch(call.span, /transport:|local_deterministic_render/, "manual API-authored TeX must not be relabelled as local transport");
        continue;
      }
      assert.match(call.span, /\btransport: [A-Za-z.]+,/, `${label} exporter threads the binding transport`);
    }
  }
  assert.ok(fallbackCallSpans.some(({ label, span }) => label === "Data Contract"
    && /transport: dataContractArtifact\.latexTransport,/.test(span)),
  "background Data Contract exporter still threads its actual dual-artifact binding transport");
  for (const [helper, parameter] of [
    ["exportWorkflowIdeaReport", "latexTransport"],
    ["exportWorkflowNoveltyContextCheck", "latexTransport"],
    ["exportWorkflowResearchTargetContract", "latexTransport"],
    ["exportWorkflowClaimEvidenceContract", "latexTransport"],
    ["exportWorkflowDataNeedCheck", "latexTransport"],
    ["exportWorkflowDataIntakeValidation", "latexTransport"],
  ] as const) {
    assert.match(methodText(helper), new RegExp(`${parameter}\\?: WorkflowDualArtifactLatexTransport`), `${helper} accepts the transport`);
    assert.match(methodText(helper), /transport: latexTransport,/, `${helper} forwards the transport`);
  }
  for (const generator of [
    "generateApiIdeaReportArtifact",
    "generateApiNoveltyContextCheckArtifact",
    "generateApiResearchTargetContractMarkdown",
    "generateApiClaimEvidenceContract",
    "generateApiDataNeedCheckArtifact",
    "generateApiDataIntakeValidationArtifact",
  ]) {
    assert.match(methodText(generator), /latexTransport: payload\.latexTransport,/, `${generator} returns the transport`);
  }
  // The manuscript stays outside this transport path.
  assert.doesNotMatch(methodText("exportWorkflowLatexArtifact"), /localFallback/);
});

// ---------------------------------------------------------------------------------------
// (4) storage: presentationFailure is carried, validated, and absent for legacy runs.
// ---------------------------------------------------------------------------------------

test("normalizeWorkflow carries presentationFailure on the generation run and leaves legacy runs without it", () => {
  const base = {
    stage: "computation_review",
    generationRun: {
      id: "run-1",
      kind: "computation_review",
      status: "running",
      participantModelIds: [],
      startedAt: "2026-09-03T00:00:00.000Z",
      updatedAt: "2026-09-03T00:00:00.000Z",
      presentationFailure: {
        stageLabel: "Computation Review",
        recordedAt: "2026-09-03T00:01:00.000Z",
        reason: "api_latex_compile_failed",
        transport: "separate_json_and_latex_api_calls",
        rejectedLatexSha256: "a".repeat(64),
        compileErrorExcerpt: "! Undefined control sequence.",
        localFallbackUsed: true,
      },
    },
  } as unknown as ResearchWorkflowState;
  const normalized = normalizeWorkflow(base);
  assert.deepEqual(normalized.generationRun?.presentationFailure, {
    stageLabel: "Computation Review",
    recordedAt: "2026-09-03T00:01:00.000Z",
    reason: "api_latex_compile_failed",
    transport: "separate_json_and_latex_api_calls",
    rejectedLatexSha256: "a".repeat(64),
    compileErrorExcerpt: "! Undefined control sequence.",
    localFallbackUsed: true,
  });
  const roundTrip = normalizeWorkflow(normalized);
  assert.deepEqual(roundTrip.generationRun?.presentationFailure, normalized.generationRun?.presentationFailure, "a second rebuild loses nothing");
  const malformed = normalizeWorkflow({
    ...base,
    generationRun: { ...(base.generationRun as object), presentationFailure: { stageLabel: "x" } },
  } as unknown as ResearchWorkflowState);
  assert.equal(malformed.generationRun?.presentationFailure, undefined, "a record without the hash is dropped");
  const legacy = normalizeWorkflow({
    ...base,
    generationRun: { ...(base.generationRun as object), presentationFailure: undefined },
  } as unknown as ResearchWorkflowState);
  assert.equal(legacy.generationRun?.presentationFailure, undefined);
  assert.ok(!("presentationFailure" in (legacy.generationRun as object)) || legacy.generationRun?.presentationFailure === undefined);
  // Both type mirrors carry the field.
  for (const typesPath of [path.join(repoRoot, "server", "src", "types.ts"), path.join(repoRoot, "src", "types.ts")]) {
    const types = fs.readFileSync(typesPath, "utf8");
    assert.match(types, /presentationFailure\?: ResearchWorkflowPresentationFailureRecord;/);
    assert.match(types, /export interface ResearchWorkflowPresentationFailureRecord \{/);
  }
});

// ---------------------------------------------------------------------------------------
// (5) faithfulness repair excerpt policy.
// ---------------------------------------------------------------------------------------

test("faithfulness excerpts: token-bearing defects get a bounded window, omissions get none, the artifact stays whole", () => {
  const foreignUuid = "123e4567-e89b-12d3-a456-426614174000";
  const pad = (n: number): string => "x".repeat(n);
  const document = [
    "\\documentclass{article}\\begin{document}",
    `${pad(500)} Entry G1 covers the first item. ${pad(300)}`,
    `Reference identifier ${foreignUuid} appears here. ${pad(600)}`,
    `The escaped subscript r\\_h is printed as prose. ${pad(400)}`,
    "\\end{document}",
  ].join("\n");
  const issues = [
    `LaTeX carries foreign session/run identifier(s): ${foreignUuid}.`,
    "The LaTeX body renders mathematics as escaped prose instead of math mode (4 escape-residue occurrences outside verbatim/math contexts; samples: r\\_h, \\textasciicircum{}). Typeset every indexed quantity in genuine math mode.",
    "Open question G9 is missing from the LaTeX; every G<n> entry of the accepted artifactJson must be presented.",
  ];
  assert.ok(collectLatexFidelityDefectTokens(issues[0]!).includes(foreignUuid));
  assert.ok(collectLatexFidelityDefectTokens(issues[1]!).includes("r\\_h"));
  assert.ok(collectLatexFidelityDefectTokens(issues[2]!).includes("G9"));
  const exhibits = buildLatexFidelityDefectExhibits(document, issues);
  assert.equal(exhibits.length, 3);
  assert.equal(exhibits[0]!.excerpts.length, 1);
  assert.equal(exhibits[0]!.excerpts[0]!.token, foreignUuid);
  assert.ok(exhibits[0]!.excerpts[0]!.text.includes(foreignUuid));
  assert.ok(exhibits[0]!.excerpts[0]!.text.length <= 2 * LATEX_FIDELITY_EXCERPT_RADIUS + foreignUuid.length);
  assert.ok(exhibits[1]!.excerpts.some((excerpt) => excerpt.token === "r\\_h" && excerpt.text.includes("r\\_h")));
  assert.equal(exhibits[2]!.excerpts.length, 0, "an omission names nothing present in the document");
  const lines = formatLatexFidelityDefectExhibitLines(exhibits);
  assert.match(lines[0]!, /Rejected LaTeX-phase excerpts/);
  assert.ok(lines.some((line) => line.startsWith(`- Defect 1, excerpt around "${foreignUuid}"`)));
  assert.ok(lines.some((line) => line.startsWith('- Defect 2, excerpt around "r\\\\_h"')));
  assert.ok(!lines.some((line) => line.startsWith("- Defect 3")));
  const joined = lines.join("\n");
  assert.ok(!joined.includes(pad(500)), "the rejected document is not reproduced in full");
  assert.ok(joined.length < document.length);
  // Nothing to show: the exhibit says so instead of pasting the document.
  const none = formatLatexFidelityDefectExhibitLines(buildLatexFidelityDefectExhibits(document, [issues[2]!]));
  assert.match(none[none.length - 1]!, /names a token present in the rejected document/);
});

// ---------------------------------------------------------------------------------------
// (6) archived acceptance replay (skipped when the recorded live relay is not present).
// ---------------------------------------------------------------------------------------

interface ArchivedLatexPhaseSample {
  id: string;
  stage: string;
  artifactJson: Record<string, unknown>;
}

const LATEX_PHASE_SYSTEM_MARKER = "transport-only LaTeX serialization for the AutoPhysicist stage: ";
const ACCEPTED_ARTIFACT_MARKER = "Accepted API-authored artifactJson:\n";

// `sampleIds` restricts the read to a frozen request-id set so the gate below is
// deterministic while the live relay keeps appending to the same directory.
function readArchivedLatexPhaseSamples(sampleIds?: ReadonlySet<string>): ArchivedLatexPhaseSample[] {
  if (!fs.existsSync(relayArchive)) {
    return [];
  }
  const samples: ArchivedLatexPhaseSample[] = [];
  for (const name of fs.readdirSync(relayArchive)) {
    if (!name.startsWith("req-") || !name.endsWith(".json")) {
      continue;
    }
    // The archive names a request `req-<id>.json`, or `req-<id>-<marker>.json` for a
    // request the relay also tagged (for example an aborted attempt); the inner `id` is the
    // same either way, so the file-name filter keys off the leading id segment.
    if (sampleIds && !sampleIds.has(name.slice("req-".length, -".json".length).split("-")[0]!)) {
      continue;
    }
    const filePath = path.join(relayArchive, name);
    // Only the LaTeX-phase requests are parsed: their system message opens the file, so a
    // small head read decides without loading the large JSON-phase requests.
    const fd = fs.openSync(filePath, "r");
    let head: string;
    try {
      const buffer = Buffer.alloc(4096);
      const bytes = fs.readSync(fd, buffer, 0, buffer.length, 0);
      head = buffer.subarray(0, bytes).toString("utf8");
    } finally {
      fs.closeSync(fd);
    }
    if (!head.includes(LATEX_PHASE_SYSTEM_MARKER)) {
      continue;
    }
    let request: { id?: string; request?: { messages?: Array<{ role?: string; content?: string }> } };
    try {
      request = JSON.parse(fs.readFileSync(filePath, "utf8"));
    } catch {
      continue;
    }
    const messages = request.request?.messages ?? [];
    const systemText = messages.filter((m) => m.role === "system").map((m) => m.content ?? "").join("\n");
    const userText = messages.filter((m) => m.role === "user").map((m) => m.content ?? "").join("\n");
    const stageMatch = new RegExp(`${LATEX_PHASE_SYSTEM_MARKER.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(.+?)\\.\\n`).exec(systemText);
    const artifactIndex = userText.indexOf(ACCEPTED_ARTIFACT_MARKER);
    if (!stageMatch || artifactIndex < 0) {
      continue;
    }
    const body = userText.slice(artifactIndex + ACCEPTED_ARTIFACT_MARKER.length);
    let artifactJson: Record<string, unknown> | undefined;
    for (const candidate of [body, body.slice(0, body.lastIndexOf("}") + 1)]) {
      try {
        const parsed = JSON.parse(candidate);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          artifactJson = parsed as Record<string, unknown>;
          break;
        }
      } catch {
        // try the trimmed candidate
      }
    }
    if (!artifactJson) {
      continue;
    }
    samples.push({ id: String(request.id ?? name), stage: stageMatch[1]!.trim(), artifactJson });
  }
  return samples;
}

const ARCHIVE_ACCEPTANCE_GATE = 0.8;
// Improved text gates alone do not authorize a new default. Program Planning awaits
// a separately scoped full compile admission; this round admits only Data Contract.
const ARCHIVE_DEFERRED_LABELS = new Set(["Plan Finalization", "Program Planning"]);

// Frozen admission sample: the 158 LaTeX-phase relay requests (five sessions) the table was
// measured on. The gate below reads only these ids, so a later relay run appending to the
// same archive can neither flip a label across the 80% line nor promote a non-table label.
// The full-archive scan stays available as the env-gated diagnostic further below.
//
// Admission evidence (text gates = pre-check + prose-math tripwire + foreign identifier;
// compile = pdflatex probe of every text-accepted render, pass/fail/skip where skip means
// the text gates already rejected the sample):
//   stage                                     | n  | text gates | compile
//   Calculation-Need Check                    |  2 |  2         |  2/0/0
//   Computation Review                        |  4 |  4         |  4/0/0
//   Data Contract                             |  3 |  2         |  2/0/1   (original measurement; see re-admission below)
//   Data Intake Validation                    | 16 | 14         | 14/0/2
//   Data-Need Check                           |  2 |  2         |  2/0/0
//   Derivation Execution                      |  9 |  4         |  4/0/5   (excluded by default)
//   Derivation Review                         |  3 |  3         |  3/0/0
//   Evidence Synthesis: Claim Decisions       |  7 |  6         |  6/0/1
//   Evidence Synthesis: Evidence Inventory    |  2 |  2         |  2/0/0
//   Final Report                              |  2 |  2         |  2/0/0
//   Idea Report                               | 13 | 13         | 13/0/0
//   Journal-Fit Review                        |  4 |  4         |  4/0/0
//   Manuscript Review                         | 13 | 13         | 13/0/0
//   Novelty Context Check                     |  8 |  8         |  8/0/0
//   Plan Finalization                         |  2 |  2         |  2/0/0   (deferred by design)
//   Program Data Preparation                  |  6 |  5         |  5/0/1
//   Program Planning                          |  5 |  2         |  2/0/3   (original; improved text gate only, compile admission deferred)
//   Program Planning Handoff                  |  4 |  2         |  2/0/2   (below gate, not in table)
//   Research Contract Claim-Evidence Mapping  |  7 |  7         |  7/0/0
//   Research Contract Target Definition       |  4 |  4         |  4/0/0
//   Source Digest                             |  6 |  3         |  3/0/3   (below gate, not in table)
// Every admitted label: 0 compile failures among its text-accepted renders.
// Data Contract re-admission, 2026-09-07: after generic compound-boundary and
// mixed-case identifier fixes the SAME three archived payloads now pass 3/3.
// The expanded all-available audit passes 24/27 exact payloads (16/19 authored
// payloads and 8 canonical variants), with 27/27 actual compiles. Three original
// TeX-bearing prose payloads still decline at the unchanged pre-check.
const ARCHIVE_ACCEPTANCE_SAMPLE_IDS: readonly string[] = [
  // Calculation-Need Check (2)
  "1787091731739", "1787091731912",
  // Computation Review (4)
  "1787091731763", "1787091731933", "1787091731936", "1787091731939",
  // Data Contract (3)
  "1787091731702", "1787091731893", "1787774248204",
  // Data Intake Validation (16)
  "1787091731704", "1787091731708", "1787091731710", "1787091731895", "1787317965018", "1787317965020",
  "1787317965023", "1787317965026", "1787317965028", "1787317965030", "1787317965032", "1787317965034",
  "1787317965036", "1787317965203", "1787774248206", "1787774248210",
  // Data-Need Check (2)
  "1787091731700", "1787091731890",
  // Derivation Execution (9)
  "1787091731722", "1787091731727", "1787091731904", "1787317965053", "1787774247469", "1787774247913",
  "1787774248123", "1787774248217", "1787774248219",
  // Derivation Execution Continuation (1)
  "1787091731725",
  // Derivation Review (3)
  "1787091731735", "1787091731908", "1787774247472",
  // Evidence Synthesis: Claim Decisions (7)
  "1787091731769", "1787091731771", "1787091731773", "1787091731775", "1787091731945", "1787091731947",
  "1787774248326",
  // Evidence Synthesis: Evidence Inventory (2)
  "1787091731766", "1787091731942",
  // Final Report (2)
  "1787091731803", "1787091731985",
  // Idea Report (13)
  "1786979786382", "1786979786397", "1787091731681", "1787091731688", "1787091731830", "1787091731845",
  "1787091731868", "1787091731878", "1787774247441", "1787774247830", "1787774248104", "1787774248189",
  "1787774248192",
  // Journal-Fit Review (4)
  "1787091731796", "1787091731976", "1787091731978", "1787091731980",
  // Literature Survey [artifact attempt 1] (26)
  "1786979786377", "1787091731673", "1787091731677", "1787091731810", "1787091731816", "1787091731819",
  "1787091731860", "1787091731864", "1787317964856", "1787317964860", "1787317964863", "1787317964866",
  "1787317964869", "1787317964872", "1787317965159", "1787317965162", "1787317965264", "1787317965268",
  "1787760280639", "1787774247422", "1787774247722", "1787774248080", "1787774248084", "1787774248088",
  "1787774248166", "1788326299459",
  // Manuscript Review (13)
  "1787091731778", "1787091731780", "1787091731782", "1787091731784", "1787091731786", "1787091731792",
  "1787091731794", "1787091731952", "1787091731954", "1787091731956", "1787091731958", "1787091731972",
  "1787091731974",
  // Novelty Context Check (8)
  "1786979786393", "1787091731685", "1787091731841", "1787091731874", "1787774247436", "1787774247823",
  "1787774248100", "1787774248183",
  // Plan Finalization (2)
  "1787091731717", "1787091731900",
  // Program Data Preparation (6)
  "1787091731755", "1787091731925", "1787317965102", "1787317965105", "1787317965241", "1787774248241",
  // Program Planning (5)
  "1787091731744", "1787091731918", "1787317965079", "1787317965083", "1787774248234",
  // Program Planning Handoff (4)
  "1787091731742", "1787091731915", "1787774248229", "1787774248232",
  // Research Contract Claim-Evidence Mapping (7)
  "1787091731696", "1787091731853", "1787091731887", "1787774247449", "1787774247869", "1787774248111",
  "1787774248199",
  // Research Contract Target Definition (4)
  "1786979786401", "1787091731691", "1787091731850", "1787091731881",
  // Source Digest (6)
  "1786975408403", "1786979786372", "1787091731668", "1787091731805", "1787091731855", "1787091731987",
  // Source Digest chunk document_001_source_chunk_0001 (1)
  "1787774248339",
  // Source Digest synthesis (1)
  "1787774248342",
  // Source Formula Ledger chunk document_001_source_chunk_0001 (6)
  "1786979786374", "1787091731670", "1787091731807", "1787091731857", "1787091731992", "1787091731995",
  // Theory Derivation Addendum (1)
  "1787091731737",
];

async function measureArchivedAcceptance(
  samples: ArchivedLatexPhaseSample[],
  compileProbe: boolean,
): Promise<Map<string, { accepted: number; total: number }>> {
  const byStage = new Map<string, ArchivedLatexPhaseSample[]>();
  for (const sample of samples) {
    byStage.set(sample.stage, [...(byStage.get(sample.stage) ?? []), sample]);
  }
  const rates = new Map<string, { accepted: number; total: number }>();
  for (const [stage, list] of byStage) {
    let accepted = 0;
    let probed = false;
    for (const sample of list) {
      const preCheck = collectLocalFirstStageDefaultPreCheckIssues(sample.artifactJson);
      if (preCheck.length) {
        continue;
      }
      const tex = renderWorkflowLatexLocalFallback(sample.artifactJson, stage, "local_first");
      const artifactJsonText = JSON.stringify(sample.artifactJson, null, 2);
      const issues = [
        ...collectProseMathLatexPresentationIssues(tex),
        ...collectForeignWorkflowLatexUuids(tex, undefined, artifactJsonText),
      ];
      if (issues.length) {
        continue;
      }
      if (compileProbe && !probed && isLocalFirstReportLatexStageDefault(stage)) {
        probed = true;
        const probe = await verifyLocalWorkflowLatexRenderByCompile(tex);
        assert.ok(probe.accepted, `${stage} ${sample.id}: the local render compiles`);
      }
      accepted += 1;
    }
    rates.set(stage, { accepted, total: list.length });
  }
  return rates;
}

function formatArchivedAcceptance(rates: Map<string, { accepted: number; total: number }>): string {
  return Array.from(rates.entries())
    .map(([stage, rate]) => `${stage}=${rate.accepted}/${rate.total}`)
    .join("; ");
}

test("archived accepted artifacts (frozen sample): every table label passes the mechanical gates at >= 80%; admitted non-table labels are only the deferred ones", async (t) => {
  const samples = readArchivedLatexPhaseSamples(new Set(ARCHIVE_ACCEPTANCE_SAMPLE_IDS));
  if (!samples.length) {
    t.skip("recorded live relay requests are not present in this checkout");
    return;
  }
  const compileProbe = process.env.AP_LOCAL_FIRST_ARCHIVE_COMPILE_PROBE === "1" && latexEngineAvailable();
  const rates = await measureArchivedAcceptance(samples, compileProbe);
  assert.equal(isLocalFirstReportLatexStageDefault("Program Planning"), false,
    "improved text acceptance cannot silently admit an uncompiled stage");
  for (const label of LOCAL_FIRST_REPORT_LATEX_STAGE_RENDERER_LABELS) {
    const rate = rates.get(label);
    if (!rate) {
      continue;
    }
    assert.ok(
      rate.accepted / rate.total >= ARCHIVE_ACCEPTANCE_GATE,
      `${label}: archived acceptance ${rate.accepted}/${rate.total} is below the ${ARCHIVE_ACCEPTANCE_GATE} gate`,
    );
  }
  for (const [stage, rate] of rates) {
    if (
      isLocalFirstReportLatexStageDefault(stage)
      || isLocalFirstReportLatexStageExcludedByDefault(stage)
      || ARCHIVE_DEFERRED_LABELS.has(stage)
      || /chunk|synthesis|\[artifact attempt/i.test(stage)
      || rate.total < 2
    ) {
      continue;
    }
    assert.ok(
      rate.accepted / rate.total < ARCHIVE_ACCEPTANCE_GATE,
      `${stage}: ${rate.accepted}/${rate.total} passes the gate but is not in the frozen table`,
    );
  }
  t.diagnostic(formatArchivedAcceptance(rates));
});

// Diagnostic only, registered under AP_LOCAL_FIRST_ARCHIVE_SCAN=1: re-measure every
// LaTeX-phase request the live archive currently holds, including samples recorded after
// the frozen admission set, and report the rates without asserting - the input for the
// next admission wave.
if (process.env.AP_LOCAL_FIRST_ARCHIVE_SCAN === "1") {
  test("archived accepted artifacts (live scan, diagnostic): current acceptance per label", async (t) => {
    const samples = readArchivedLatexPhaseSamples();
    if (!samples.length) {
      t.skip("recorded live relay requests are not present in this checkout");
      return;
    }
    const rates = await measureArchivedAcceptance(samples, false);
    const frozen = new Set(ARCHIVE_ACCEPTANCE_SAMPLE_IDS);
    const newSamples = samples.filter((sample) => !frozen.has(sample.id)).length;
    t.diagnostic(`${samples.length} samples (${newSamples} outside the frozen set): ${formatArchivedAcceptance(rates)}`);
  });
}

// ---------------------------------------------------------------------------------------
// (7) charter.
// ---------------------------------------------------------------------------------------

test("inherited v3 compatibility: charter records the table default, the Phase-1 strip, the exporter fallback, the audit callback, and the excerpt policy", () => {
  const charter = fs.readFileSync(path.join(repoRoot, "docs", "archive", "autophysicist-design-charter-v3-2.0.md"), "utf8");
  for (const phrase of [
    "LOCAL_FIRST_REPORT_LATEX_STAGE_RENDERER_LABELS",
    "stage_default_generic",
    "LOCAL_FIRST_REPORT_LATEX_TEX_BEARING_STRING_LIMIT",
    "LOCAL_FIRST_INLINE_MATH_SPAN_RE",
    "stripLatexPhaseRuleForLocalFirst",
    "latexRuleStrippedForLocalFirst",
    "onDualArtifactBinding",
    "generationRun.presentationFailure",
    "Theory Derivation Addendum",
    "omission-type defect carries no excerpt",
    "<stem>.rejected.tex",
    "the strip keys off the resolved route",
    "keep the API-authored path",
  ]) {
    assert.ok(charter.includes(phrase), `charter mentions ${phrase}`);
  }
});

// Silence the unused-import guard for the hash helper used only in fixtures elsewhere.
void createHash;
