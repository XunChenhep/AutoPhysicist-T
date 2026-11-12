import { isDeepStrictEqual } from "node:util";
import { PROGRAM_AMENDMENT_BINDING } from "./programAmendmentPolicy.js";
import { researchStageSchema } from "./scientificSchemas.js";
import { hasResponseRecoveryPolicy } from "./responseRecoveryPolicy.js";
import { hasEvidenceIntegrityPolicy } from "./evidenceIntegrityPolicy.js";
import { PROGRAM_AMENDMENT_INITIAL_KIND, PROGRAM_AMENDMENT_CANDIDATE_KIND, PROGRAM_AMENDMENT_VERSION_KIND,
  PROGRAM_AMENDMENT_EXECUTION_KIND, PROGRAM_AMENDMENT_VERSION_SCHEMA, oneProgramArtifact, programAmendmentAllowed,
  programAmendmentCandidate, matchingProgramAmendmentReceipt, validateProgramAmendmentCandidate, programAmendmentExecutionFacts,
  programRecord as rec, programStrings as strings, programArtifactHash, programAmendmentReviewIssues, PROGRAM_AMENDMENT_SCOPE_CHECK_ID, type ProgramAmendmentHolder } from "./programAmendmentBindings.js";
import type { V4Artifact, V4ProviderRequest, V4StageResult } from "./types.js";

export { PROGRAM_AMENDMENT_INITIAL_KIND, PROGRAM_AMENDMENT_CANDIDATE_KIND, PROGRAM_AMENDMENT_VERSION_KIND } from "./programAmendmentBindings.js";
export const PROGRAM_AMENDMENT_REPAIR_REQUEST = "v4-program-amendment-repair-request-v1";
export const PROGRAM_AMENDMENT_REVISION = "v4-program-amendment-revision-v1";
const fail = (message: string): never => { throw new Error(`Current-stage program amendment: ${message}`); };
export function programAmendmentPhase(holder: ProgramAmendmentHolder): "initial_assessment" | "author_revision" | "awaiting_execution" | "final_assessment" | null {
  if (!programAmendmentAllowed(holder) || oneProgramArtifact(holder.artifacts, PROGRAM_AMENDMENT_VERSION_KIND)) return null;
  const initial = oneProgramArtifact(holder.artifacts, PROGRAM_AMENDMENT_INITIAL_KIND);
  if (!initial) return "initial_assessment";
  if (initial.stageId !== holder.stageId) return null;
  const candidate = programAmendmentCandidate(holder.artifacts);
  if (!candidate) return "author_revision";
  return matchingProgramAmendmentReceipt(holder, candidate) ? "final_assessment" : "awaiting_execution";
}
export function programAmendmentPrompt(request: V4ProviderRequest): { instructions: string; template: Record<string, unknown> } | null {
  const phase = programAmendmentPhase(request);
  if (!phase) {
    const version = oneProgramArtifact(request.artifacts, PROGRAM_AMENDMENT_VERSION_KIND);
    if (request.stageId !== "computation_review" || version?.content.acceptance !== "execution_assessed") return null;
    const candidate = programAmendmentCandidate(request.artifacts)!, receipt = matchingProgramAmendmentReceipt(request, candidate)!;
    const original = validateProgramAmendmentCandidate(request.artifacts, candidate), initial = oneProgramArtifact(request.artifacts, PROGRAM_AMENDMENT_INITIAL_KIND)!;
    return { instructions: "INDEPENDENT REVIEW OF THE EXECUTION-ASSESSED AMENDMENT. Read the full original, adverse assessment, complete revised package and exact new receipt. The preceding Program Execution accepted only mechanical execution assessment, not scientific validity. Explicitly assess whether the revision preserves the frozen method, assumptions, domain, scientific criteria, all required outputs and controls. Include check program-amendment-frozen-scope with subjectId equal to the candidate ID and evidenceIds containing all four IDs below. A passing review requires that check passed. This is an authored scientific judgment, not a machine equivalence proof. No second amendment is available; old outputs and old passing conclusions cannot support the revised package.",
      template: { phase: "accepted_execution_review", policy: PROGRAM_AMENDMENT_BINDING, requiredScopeCheckId: PROGRAM_AMENDMENT_SCOPE_CHECK_ID,
        candidateArtifactId: candidate.id, requiredScopeCheckEvidenceIds: [original.id, initial.id, candidate.id, receipt.id] } };
  }
  const original = oneProgramArtifact(request.artifacts, "program_data_preparation");
  if (!original) return null;
  const initial = oneProgramArtifact(request.artifacts, PROGRAM_AMENDMENT_INITIAL_KIND), budget = request.remainingReadingBudget;
  const common = "APPEND-ONLY CURRENT-STAGE PROGRAM AMENDMENT. The main workflow never moves backward. The original accepted program, old execution outputs and full adverse assessment remain immutable historical evidence. Only existing program file contents may be corrected; the research target, contract, assumptions, derivation, planned method, domain, inputs, entrypoint/arguments/requirements, output obligations, smoke-check criteria, precision/refinement standards and preparation metadata remain fixed. This is an explicit exception for a local implementation/calculation defect, not permission to revise frozen science, erase a failed check, lower a threshold or redefine a contribution. Machine checks only enforce byte bindings and declaration equality; the author and fresh reviewer must assess scientific equivalence. At most ONE such amendment per task, sharing the current stage's 8 and task's 100 calls, 2 scientific-repair calls, original execution-attempt allowance and actual deadlines. No allowance resets. A new package requires new actual execution; old outputs and old review conclusions cannot support it. A valid adverse scientific conclusion is not a repairable programming defect.";
  if (phase === "initial_assessment") return { instructions: common + " Normally return the complete standard current-stage result. Only for a specific bounded defect in the original program may you instead return the optional wrapper containing the COMPLETE failed current-stage assessment with close_evidence_insufficient and empty scopeChanges. For Program Execution, failedCheckIds are exact outputId values assessed missing or invalid; for Computation Review they are exact check IDs with status failed. Explain the concrete program defect and how a new execution can test its repair. This is a preliminary adverse record, never final acceptance or scope invalidation. If a local correction is impossible or remaining author/recheck/execution capacity is insufficient, return the honest ordinary final adverse result.",
    template: { phase, policy: PROGRAM_AMENDMENT_BINDING, repairAvailable: (budget?.requests ?? 0) >= 3 && (budget?.scientificRepairs ?? 0) >= 2,
      optionalRepairRequest: { schemaVersion: PROGRAM_AMENDMENT_REPAIR_REQUEST, inputFingerprint: request.inputFingerprint,
        failedCheckIds: ["exact failed output/check IDs"], repairReason: "specific implementation defect, fixed scientific scope, and verification method",
        assessment: "COMPLETE normal current-stage response, not a summary" } } };
  if (phase === "author_revision") return { instructions: common + " CURRENT ROLE: PROGRAM AUTHOR. Return the full revision wrapper, not a computation review. Read the complete original, actual old receipt and adverse assessment. content is the entire original Program Data Preparation content with only programPackage.files[].content changed. Preserve every original field, source path and source-file order. Supply full file contents, not patches, and an exact changes entry for every requested failed check with the affected existing file paths, reason and verification method. Declare unchangedTargetAndStandards=true only if true. No execution or scientific success is claimed by submission. If the frozen method/derivation/inputs/standards themselves must change, return a normal evidence-insufficient diagnostic response with no artifacts; do not silently widen the repair.",
    template: { phase, policy: PROGRAM_AMENDMENT_BINDING, envelope: { schemaVersion: PROGRAM_AMENDMENT_REVISION, inputFingerprint: request.inputFingerprint,
      originalArtifactId: original.id, originalSha256: original.sha256, assessmentArtifactId: initial!.id, assessmentSha256: initial!.sha256,
      unchangedTargetAndStandards: true, changes: [{ checkId: "requested failed check", filePaths: ["exact existing path"], description: "specific repair", verificationMethod: "how the actual rerun will test it" }], content: {} },
      contentSchema: researchStageSchema("program_data_preparation", hasResponseRecoveryPolicy(request), hasEvidenceIntegrityPolicy(request)).content } };
  if (phase === "awaiting_execution") return { instructions: common + " No scientific assessment is authorized yet: the complete candidate awaits actual engine execution and exact new receipt admission.",
    template: { phase, policy: PROGRAM_AMENDMENT_BINDING, scientificCallAllowed: false } };
  const candidate = programAmendmentCandidate(request.artifacts)!, receipt = matchingProgramAmendmentReceipt(request, candidate)!;
  const originalExecution = oneProgramArtifact(request.artifacts, "program_execution");
  return { instructions: common + ` CURRENT ROLE: FINAL INDEPENDENT ASSESSOR in a fresh context, never the amendment-author conversation. Read the entire revised program ${candidate.id}/content/content, frozen plan and standards, original ${original.id}, full adverse assessment ${initial!.id}, and complete new execution receipt ${receipt.id}. Review all resulting outputs and each originally failed check, and assess explicitly whether the correction preserved the frozen scientific method and standards. Return only the normal complete current-stage assessment; no second amendment request or retry_current. For a Computation Review, include every required identity below in reviewedArtifactIds and all originally failed check IDs in checks; a passing result requires each of those checks passed. This review must establish numerical/scientific validity from the new code and raw outputs. The receipt's process/file presence is only mechanical, and the old Program Execution assessment applies to the old program only. For Program Execution, a completed final assessment only binds the executed program version; the following independent Computation Review still owns scientific validation. Failed or inconclusive outcomes retain the complete candidate, execution and adverse history and follow the normal forward outcome.`,
    template: { phase, policy: PROGRAM_AMENDMENT_BINDING, requiredReadArtifactIds: [original.id, initial!.id, candidate.id, receipt.id, ...(originalExecution ? [originalExecution.id] : [])],
      ...(request.stageId === "computation_review" ? { requiredScopeCheck: { id: PROGRAM_AMENDMENT_SCOPE_CHECK_ID, subjectId: candidate.id,
        evidenceIds: [original.id, initial!.id, candidate.id, receipt.id], instruction: "Explicitly judge whether all frozen science/method/standards are preserved; a passing review requires this check passed." } } : {}),
      failedCheckIds: strings(initial!.content.failedCheckIds), candidateArtifactId: candidate.id, receiptArtifactId: receipt.id,
      ...(request.stageId === "computation_review" ? { mechanicalExecutionFacts: programAmendmentExecutionFacts(receipt, candidate) } : {}), finalAssessmentOnly: true } };
}
export function parseProgramAmendmentResponse(raw: string, request: V4ProviderRequest,
  validateAssessment: (raw: string) => V4StageResult): { kind: string; content: Record<string, unknown> } | null {
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return null; }
  const body = rec(parsed);
  if (![PROGRAM_AMENDMENT_REPAIR_REQUEST, PROGRAM_AMENDMENT_REVISION].includes(String(body.schemaVersion))) return null;
  const phase = programAmendmentPhase(request), original = oneProgramArtifact(request.artifacts, "program_data_preparation") ?? fail("missing original package");
  if (!phase || body.inputFingerprint !== request.inputFingerprint
    || !isDeepStrictEqual(request.preparedInput?.responseTemplate.programAmendmentPolicy, PROGRAM_AMENDMENT_BINDING)) fail("unbound response, historical task or closed amendment scope");
  if (body.schemaVersion === PROGRAM_AMENDMENT_REPAIR_REQUEST) {
    if (phase !== "initial_assessment" || Object.keys(body).sort().join() !== "assessment,failedCheckIds,inputFingerprint,repairReason,schemaVersion") fail("only one initial amendment request is allowed");
    const assessment = validateAssessment(JSON.stringify(body.assessment)), content = assessment.artifacts.find(artifact => artifact.kind === request.stageId)?.content;
    const rows = Array.isArray(request.stageId === "program_execution" ? content?.outputAssessments : content?.checks)
      ? (request.stageId === "program_execution" ? content!.outputAssessments : content!.checks) as unknown[] : [];
    const failed = rows.map(rec).filter(row => request.stageId === "program_execution" ? ["missing", "invalid"].includes(String(row.status)) : row.status === "failed")
      .map(row => String(request.stageId === "program_execution" ? row.outputId : row.id));
    const failedIds = strings(body.failedCheckIds);
    if (assessment.disposition !== "close_evidence_insufficient" || content?.status !== "failed" || !isDeepStrictEqual(content.scopeChanges, [])
      || !failedIds.length || new Set(failedIds).size !== failedIds.length || failedIds.length !== new Set(failed).size || failedIds.some(id => !failed.includes(id))
      || typeof body.repairReason !== "string" || !body.repairReason.trim()) fail("complete failed assessment, exact adverse checks and bounded repair rationale are required");
    if ((request.remainingReadingBudget?.requests ?? 0) < 2 || (request.remainingReadingBudget?.scientificRepairs ?? 0) < 2) fail("no remaining author revision plus independent final assessment allowance");
    return { kind: PROGRAM_AMENDMENT_INITIAL_KIND, content: { ...body, originalArtifactId: original.id, originalSha256: original.sha256,
      notice: "Preliminary adverse assessment preserved in full; not a final scope event or accepted replacement program." } };
  }
  const initial = oneProgramArtifact(request.artifacts, PROGRAM_AMENDMENT_INITIAL_KIND) ?? fail("missing complete initial assessment");
  if (phase !== "author_revision" || Object.keys(body).sort().join() !== "assessmentArtifactId,assessmentSha256,changes,content,inputFingerprint,originalArtifactId,originalSha256,schemaVersion,unchangedTargetAndStandards") fail("a full bound author revision is required exactly once");
  const candidate: V4Artifact = { id: `${request.stageId}:${PROGRAM_AMENDMENT_CANDIDATE_KIND}`, kind: PROGRAM_AMENDMENT_CANDIDATE_KIND,
    stageId: request.stageId, content: body, sha256: programArtifactHash(body), author: "externally_supplied" };
  validateProgramAmendmentCandidate([...request.artifacts, candidate], candidate);
  const changes = Array.isArray(body.changes) ? body.changes.map(rec) : [], expected = strings(initial.content.failedCheckIds);
  const files = rec(rec(body.content).programPackage).files as Array<{ path: string; content: string }>;
  const oldFiles = rec(original.content.programPackage).files as Array<{ path: string; content: string }>;
  const changedPaths = files.filter((file, index) => file.content !== oldFiles[index].content).map(file => file.path);
  if (changes.length !== expected.length || new Set(changes.map(change => change.checkId)).size !== expected.length
    || changes.some(change => Object.keys(change).sort().join() !== "checkId,description,filePaths,verificationMethod" || !expected.includes(String(change.checkId))
      || !strings(change.filePaths).length || strings(change.filePaths).some(file => !changedPaths.includes(file))
      || typeof change.description !== "string" || !change.description.trim() || typeof change.verificationMethod !== "string" || !change.verificationMethod.trim())
    || changedPaths.some(file => !changes.some(change => strings(change.filePaths).includes(file)))) fail("every requested defect and every changed file need an exact bounded repair and verification explanation");
  return { kind: PROGRAM_AMENDMENT_CANDIDATE_KIND, content: body };
}
/** Trusted pending review scope only. These views never mutate records or confer accepted scientific authority. */
export function pendingProgramAmendmentReviewArtifacts(request: V4ProviderRequest): { preparation: V4Artifact; execution: V4Artifact } | undefined {
  if (programAmendmentPhase(request) !== "final_assessment") return undefined;
  if (!isDeepStrictEqual(request.preparedInput?.responseTemplate.programAmendmentPolicy, PROGRAM_AMENDMENT_BINDING)) fail("final assessment lost its exact prepared amendment policy");
  const candidate = programAmendmentCandidate(request.artifacts)!, original = validateProgramAmendmentCandidate(request.artifacts, candidate);
  const initial = oneProgramArtifact(request.artifacts, PROGRAM_AMENDMENT_INITIAL_KIND)!, receipt = matchingProgramAmendmentReceipt(request, candidate)!;
  if ([original.id, initial.id, candidate.id, receipt.id].some(id => !request.preparedInput!.readArtifactIds.includes(id))) fail("final assessment requires complete original, adverse assessment, candidate and actual new receipt");
  return { preparation: { ...candidate, content: structuredClone(rec(candidate.content.content)) },
    execution: { ...receipt, content: programAmendmentExecutionFacts(receipt, candidate) } };
}
export function validateProgramAmendmentFinalAssessment(result: V4StageResult, request: V4ProviderRequest): void {
  const phase = programAmendmentPhase(request);
  if (phase === "awaiting_execution") fail("no final assessment before actual candidate execution");
  if (phase === "author_revision") {
    if (result.artifacts.length || !["close_evidence_insufficient", "close_invalid_premise"].includes(result.disposition)) fail("amendment author cannot impersonate the independent assessor");
    return;
  }
  if (phase !== "final_assessment") return;
  if (result.disposition === "retry_current") fail("the final amendment assessment cannot request another review or amendment");
  const candidate = programAmendmentCandidate(request.artifacts)!, receipt = matchingProgramAmendmentReceipt(request, candidate)!;
  const original = validateProgramAmendmentCandidate(request.artifacts, candidate), initial = oneProgramArtifact(request.artifacts, PROGRAM_AMENDMENT_INITIAL_KIND)!;
  const content = result.artifacts.find(artifact => artifact.kind === request.stageId)?.content;
  if (!content && !result.artifacts.length && result.disposition.startsWith("close_")) return;
  const ids = [original.id, initial.id, candidate.id, receipt.id];
  const oldExecution = oneProgramArtifact(request.artifacts, "program_execution");
  if (oldExecution && request.stageId === "computation_review") ids.push(oldExecution.id);
  if (ids.some(id => !result.decision.readArtifactIds.includes(id) || !request.preparedInput?.readArtifactIds.includes(id)
    || request.stageId === "computation_review" && !strings(content?.reviewedArtifactIds).includes(id))) fail("final assessment omitted complete failed history, candidate or exact new receipt");
  if (request.stageId === "program_execution" && content?.receiptArtifactId !== receipt.id) fail("final execution assessment must use the new candidate receipt");
  if (request.stageId === "computation_review") {
    const scopeIssues = programAmendmentReviewIssues(request.artifacts, content ?? {});
    if (scopeIssues.length) fail(scopeIssues.join("; "));
    const checks = Array.isArray(content?.checks) ? content.checks.map(rec) : [];
    for (const checkId of strings(initial.content.failedCheckIds)) {
      const found = checks.filter(check => check.id === checkId);
      if (found.length !== 1 || result.disposition === "advance" && found[0].status !== "passed") fail("final review must explicitly recheck every originally failed check under unchanged standards");
    }
  }
}
/** Called after ordinary result acceptance, using the immutable pre-acceptance request. */
export function programAmendmentVersionArtifacts(result: V4StageResult, request: V4ProviderRequest): V4Artifact[] {
  if (programAmendmentPhase(request) !== "final_assessment" || result.disposition !== "advance") return [];
  validateProgramAmendmentFinalAssessment(result, request);
  const assessed = result.artifacts.find(artifact => artifact.kind === request.stageId);
  if (!assessed || assessed.content.status !== (request.stageId === "program_execution" ? "completed" : "passed")) return [];
  const candidate = programAmendmentCandidate(request.artifacts)!, original = validateProgramAmendmentCandidate(request.artifacts, candidate);
  const initial = oneProgramArtifact(request.artifacts, PROGRAM_AMENDMENT_INITIAL_KIND)!, receipt = matchingProgramAmendmentReceipt(request, candidate)!;
  const assessmentId = `${request.stageId}:${request.stageId}`, assessmentSha256 = programArtifactHash(assessed.content);
  const executionContent = programAmendmentExecutionFacts(receipt, candidate), executionId = `${request.stageId}:${PROGRAM_AMENDMENT_EXECUTION_KIND}`;
  const execution: V4Artifact = { id: executionId, stageId: request.stageId, kind: PROGRAM_AMENDMENT_EXECUTION_KIND,
    content: executionContent, sha256: programArtifactHash(executionContent), author: "local_mechanical" };
  const content = { schemaVersion: PROGRAM_AMENDMENT_VERSION_SCHEMA, acceptance: request.stageId === "program_execution" ? "execution_assessed" : "computation_reviewed",
    originalArtifactId: original.id, originalSha256: original.sha256, initialAssessmentId: initial.id, initialAssessmentSha256: initial.sha256,
    candidateId: candidate.id, candidateSha256: candidate.sha256, receiptId: receipt.id, receiptSha256: receipt.sha256, assessmentId, assessmentSha256,
    executionId: request.stageId === "program_execution" ? assessmentId : execution.id,
    executionSha256: request.stageId === "program_execution" ? assessmentSha256 : execution.sha256 };
  return [...(request.stageId === "computation_review" ? [execution] : []), { id: `${request.stageId}:${PROGRAM_AMENDMENT_VERSION_KIND}`,
    stageId: request.stageId, kind: PROGRAM_AMENDMENT_VERSION_KIND, content, sha256: programArtifactHash(content), author: "local_mechanical" as const }];
}
