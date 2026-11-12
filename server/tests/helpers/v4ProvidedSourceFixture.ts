import { createHash } from "node:crypto";
import { buildProvidedSourceContext, prepareProvidedSource, providedSourceProtocol } from "../../src/v4/providedSourceProtocol.js";
import type { V4Artifact, V4ProviderRequest, V4StageResult } from "../../src/v4/types.js";

/** Test-only authored source and responses. Never imported by production or used to interpret user documents. */
export const PROVIDED_SOURCE_TEST_TEXT = String.raw`\documentclass{article}
\begin{document}
This is an authored transport test, not a paper. Define \(x\) as a real input.
\begin{equation}\label{eq:definition}
y=x^2.
\end{equation}
No data, fit, numerical execution, or novelty evidence is supplied.
\end{document}
`;
export const PROVIDED_SOURCE_TEST_MODEL = Object.freeze({ modelId: "test-only-manual", contextTokens: 131072, maxOutputTokens: 16384, safetyTokens: 2048 });
export function providedSourceTestSeed(text = PROVIDED_SOURCE_TEST_TEXT, tex = true) {
  return prepareProvidedSource({ fileName: tex ? "test-source.tex" : "test-source.txt", mediaType: tex ? "application/x-tex" : "text/plain", contentBase64: Buffer.from(text, "utf8").toString("base64") });
}
export function providedSourceTestResult(request: V4ProviderRequest, suppliedContext?: ReturnType<typeof buildProvidedSourceContext> | import("../../src/v4/providedSourceProtocol.js").ProvidedSourceStageContext): V4StageResult {
  if (request.stageId === "reference_intake") return providedSourceProtocol.localIntake!(request);
  const context = suppliedContext ?? buildProvidedSourceContext(request);
  const ids = context.chunks.map(chunk => chunk.id);
  let content: Record<string, unknown>;
  if (request.stageId === "source_resolution_digest") content = {
    status: "complete", conciseSummary: "The test-only source defines an algebraic relation; no external scientific inference is made.", sourceRepresentation: context.exactTex ? "resolved_tex" : "plain_text",
    mainQuestions: ["Identify the printed test relation."], sourceClaims: ["The test note defines its relation, not a verified result."], reusableInputs: ["Printed input definition."],
    formulaLedgerPriorities: ["Preserve every printed relation."], dataAndValidationAnchors: [], limitationsAndUnknowns: ["No numerical verification or novel contribution."],
    calibrationAndInferenceAudit: { applicability: "not_applicable", sourceSignals: [], missingAuthorityDimensions: [], downstreamDisposition: "not_applicable" },
    coverage: { reviewedChunkIds: ids, sourceMaterialReviewed: ["Entire deliberately authored test fixture."], unresolvedMaterial: [] },
  };
  else if (request.stageId === "source_formula_ledger") content = {
    status: "complete", sourceRepresentations: [context.exactTex ? "resolved_tex" : "plain_text"], coverage: { reviewedChunkIds: ids, reviewedMaterial: ["Complete test source."], unresolvedMaterial: [] },
    equations: context.exactTex ? context.displayTemplate.map(row => ({ templateId: row.templateId, sourceLocation: "Printed test display.", symbols: [], role: "Printed test definition.", executableStatus: "executable", missingItems: [] }))
      : [{ id: `${ids[0]}__equation_001`, sourceLocation: "Test source line 1.", sourceFaithfulExpression: "y=x^2", symbols: [], role: "Printed plain-text relation.", executableStatus: "partial", missingItems: ["Scientific applicability was not assessed."] }],
    inlineMathEntries: context.inlineCandidates.map(row => ({ templateId: row.templateId, sourceLocation: "Printed test notation.", symbols: [], role: "Printed notation, not independent evidence.", executableStatus: "executable", missingItems: [] })),
    parametersAndQuantities: [], statementsAndConstraints: [], reportedTables: [], calibrationAndInferenceProvenance: [],
    baselineReproducibility: { status: "not_applicable", reasons: ["Test-only definitions, not an executed baseline."], missingRequirements: [] },
    sourceConsistencyFindings: [], downstreamUseRules: ["Do not claim computed or journal evidence."],
  };
  else content = {
    schemaVersion: "provided-source-literature-v1", status: "limited_evidence", summary: "No retrieval occurred for this test-only source.", referenceAssessments: [],
    coverage: { reviewedCandidateIds: [], unreviewedCandidateIds: [], fullTextReviewedCandidateIds: [], liveRetrievalPerformed: false, noveltyAssessment: "not_performed" },
    limitationsAndUnknowns: ["No query was run; empty candidates are not a zero-hit search."], downstreamUseRules: ["No novelty or external literature conclusion can be drawn."],
  };
  return { schemaVersion: "autophysicist-v4-stage-result-v1", stageId: request.stageId, disposition: "advance", artifacts: [{ kind: request.stageId, content }],
    decision: { summary: "Test-only human-authored response for protocol regression.", evidenceIds: context.inputs.map(item => item.id), readArtifactIds: context.inputs.map(item => item.id),
      unresolvedIssues: [], blockingIssues: [], reviewStatus: "not_required", remainingClaims: "unassessed", remainingContribution: "unassessed" } };
}
export function providedSourceTestRequest(stageId: string, seed = providedSourceTestSeed()): V4ProviderRequest {
  const sha = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
  const artifacts: V4Artifact[] = [{ id: "seed", kind: "source_seed", stageId: "reference_intake", author: "user_seed", content: seed, sha256: sha(seed) }];
  const build = (stage: string): V4ProviderRequest => ({ sessionId: "v4-isolated-provided-test", attemptId: `attempt-${stage}`, stageId: stage, kind: "author", modelId: PROVIDED_SOURCE_TEST_MODEL.modelId,
    inputFingerprint: "a".repeat(64), subject: { kind: "source_scope", artifactId: "seed" }, artifacts: structuredClone(artifacts), requiredArtifactKinds: [stage], repairIssues: [],
    signal: new AbortController().signal, manualProvider: { ...PROVIDED_SOURCE_TEST_MODEL } });
  for (const stage of providedSourceProtocol.stageIds) {
    if (stage === stageId) break;
    const request = build(stage);
    const accepted = providedSourceProtocol.materialize!(providedSourceTestResult(request), request).artifacts[0];
    artifacts.push({ id: `${stage}:${stage}`, stageId: stage, ...accepted, sha256: sha(accepted.content), author: stage === "reference_intake" ? "local_mechanical" : "simulated_api" });
  }
  return build(stageId);
}
