import { isDeepStrictEqual } from "node:util";
import { createHash } from "node:crypto";
import type { V4Artifact, V4ProviderRequest, V4StageResult } from "./types.js";
import { hasFlowHardeningPolicy } from "./flowHardeningPolicy.js";
import { researchStageSchema } from "./scientificSchemas.js";
import { validateResearchStageContent } from "./scientificValidation.js";
import { canPrepareDerivationSourceUse, hasPreparedDerivationSourceUse } from "./derivationSourceUse.js";

export const DERIVATION_REPAIR_REQUEST = "v4-derivation-local-repair-request-v1";
export const DERIVATION_REVISION = "v4-derivation-local-revision-v1";
export const DERIVATION_INITIAL_REVIEW_KIND = "derivation_initial_review";
export const DERIVATION_REVISION_KIND = "derivation_revision_candidate";
const rec = (v: unknown): Record<string, unknown> => v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {};
const strings = (v: unknown): string[] => Array.isArray(v) && v.every(x => typeof x === "string" && x.trim()) ? v : [];
const fail = (message: string): never => { throw new Error(`Derivation acceptance window: ${message}`); };
function one(artifacts: readonly V4Artifact[], kind: string): V4Artifact | undefined {
  const found = artifacts.filter(a => a.kind === kind);
  if (found.length > 1) fail(`ambiguous ${kind}`);
  return found[0];
}
export function derivationWindowPhase(request: V4ProviderRequest): "initial_review" | "author_revision" | "final_review" | null {
  if (!hasFlowHardeningPolicy(request) || request.stageId !== "derivation_review") return null;
  if (!one(request.artifacts, DERIVATION_INITIAL_REVIEW_KIND)) return "initial_review";
  return one(request.artifacts, DERIVATION_REVISION_KIND) ? "final_review" : "author_revision";
}

/** Candidate records are deliberately NOT canonical derivation authorities. */
export function derivationWindowPrompt(request: V4ProviderRequest): { instructions: string; template: Record<string, unknown> } | null {
  const phase = derivationWindowPhase(request);
  if (!phase) return null;
  const original = one(request.artifacts, "derivation_execution"), initial = one(request.artifacts, DERIVATION_INITIAL_REVIEW_KIND);
  if (!original) return null;
  const budget = request.remainingReadingBudget;
  const common = "VERSIONED PRE-ACCEPTANCE DERIVATION WINDOW. Original submission, initial review, full author revision and final review are separate immutable records. The scientific question, contract, assumptions, method, domain, data and thresholds remain fixed. No upstream transition, erased failure, new target, favorable assumption or weakened standard. Only final reviewed evidence can support a dependency. A valid central-premise failure is not a local repair. Normal success costs no extra call. All calls share this stage's 8 and task's 100 caps; only ONE local author revision plus ONE fresh-context recheck is allowed. This declared window supersedes the generic ban on revising this pending derivation, not any other accepted authority.";
  if (phase === "initial_review") return { instructions: common + " Start an independent fresh review context. Normally return the normal complete review envelope. ONLY if specific failed checks are locally repairable without changing frozen science, you may instead return the repair-request wrapper below containing the full adverse review (close_evidence_insufficient, failed, no scopeChanges). This records a preliminary failure, not final invalidation or acceptance. Do not repair the author manuscript yourself. If the revision/recheck quota is unavailable, return the honest final adverse review normally.",
    template: { phase, remainingBudget: budget, repairAvailable: (budget?.requests ?? 0) >= 3 && (budget?.scientificRepairs ?? 0) >= 2,
      optionalRepairRequest: { schemaVersion: DERIVATION_REPAIR_REQUEST, inputFingerprint: request.inputFingerprint,
        failedCheckIds: ["exact failed check IDs from the enclosed review"], repairReason: "specific bounded repair and impact rationale",
        review: "the COMPLETE normal V4 derivation_review response, not a summary" } } };
  if (phase === "author_revision") return { instructions: common + " CURRENT ROLE: AUTHOR, not reviewer. Respond only with the revision envelope below, not the normal review schema. Read the original proof and complete initial review. Write the FULL corrected derivation using the original Derivation Execution schema, not a patch or reviewer quotation. Respond to each requested failed check and describe affected steps. scopeChanges must remain empty. No scientific acceptance is made here; if a sound local repair is impossible say so with a normal evidence-insufficient diagnostic envelope and no artifacts; do not manufacture a proof.",
    template: { phase, envelope: { schemaVersion: DERIVATION_REVISION, inputFingerprint: request.inputFingerprint,
      originalArtifactId: original.id, originalSha256: original.sha256, reviewArtifactId: initial!.id, reviewSha256: initial!.sha256,
      unchangedTargetAndStandards: true, changes: [{ checkId: "requested failed check", stepIds: ["affected frozen plan step"], description: "exact change and impact" }], content: {} },
      contentSchema: researchStageSchema("derivation_execution", false, false, request.preparedInput ? hasPreparedDerivationSourceUse(request) : canPrepareDerivationSourceUse(request)).content } };
  const revision = one(request.artifacts, DERIVATION_REVISION_KIND)!;
  return { instructions: common + ` CURRENT ROLE: FINAL INDEPENDENT REVIEWER in a NEW context, never the author conversation. Review ALL of the revised proof in ${revision.id}, not only its changes, together with the frozen contract/plan, original ${original.id} and initial review ${initial!.id}. Explicitly include all three IDs in reviewedArtifactIds and decision.readArtifactIds. Check that the change addresses every requested failure without altering assumptions/domain/standards; correctness of unrelated steps must still hold. Return the normal complete final review envelope. No second repair request or retry_current is permitted. Failed or inconclusive means forward downgrade, not another reviewer vote. A passed result binds the revised version; the original is historical and must not be cited as the corrected proof.`,
    template: { phase, requiredReviewedArtifactIds: [original.id, initial!.id, revision.id], revisedProofPointer: `${revision.id}/content/content`, finalReviewOnly: true } };
}

export function parseDerivationWindowResponse(raw: string, request: V4ProviderRequest,
  validateReview: (raw: string) => V4StageResult): { kind: string; content: Record<string, unknown> } | null {
  // Only recognize exact JSON window envelopes here. Ordinary responses,
  // including native fenced JSON, belong to their stage-specific decoder.
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return null; }
  const body = rec(parsed), phase = derivationWindowPhase(request);
  if (![DERIVATION_REPAIR_REQUEST, DERIVATION_REVISION].includes(String(body.schemaVersion))) return null;
  if (!phase || body.inputFingerprint !== request.inputFingerprint) fail("unbound response or historical task");
  const original = one(request.artifacts, "derivation_execution") ?? fail("missing original proof");
  if (body.schemaVersion === DERIVATION_REPAIR_REQUEST) {
    if (phase !== "initial_review" || Object.keys(body).sort().join() !== "failedCheckIds,inputFingerprint,repairReason,review,schemaVersion") fail("only one initial repair request is allowed");
    const review = validateReview(JSON.stringify(body.review));
    const content = review.artifacts.find(a => a.kind === "derivation_review")?.content;
    const failedIds = strings(body.failedCheckIds), failed = (Array.isArray(content?.checks) ? content.checks : []).map(rec).filter(x => x.status === "failed").map(x => x.id);
    if (review.disposition !== "close_evidence_insufficient" || content?.status !== "failed" || !isDeepStrictEqual(content.scopeChanges, [])
      || !failedIds.length || new Set(failedIds).size !== failedIds.length || failedIds.some(id => !failed.includes(id))
      || typeof body.repairReason !== "string" || !body.repairReason.trim()) fail("complete failed review and exact local defects required; no premature scope events");
    // At finalize the current initial call is already charged.
    if ((request.remainingReadingBudget?.requests ?? 0) < 2 || (request.remainingReadingBudget?.scientificRepairs ?? 0) < 2) fail("no remaining author revision plus final recheck budget");
    return { kind: DERIVATION_INITIAL_REVIEW_KIND, content: { ...body, originalArtifactId: original.id, originalSha256: original.sha256,
      notice: "Preliminary independent failure; no final scientific acceptance or dependency support. Original review is preserved in full." } };
  }
  const initial = one(request.artifacts, DERIVATION_INITIAL_REVIEW_KIND) ?? fail("missing initial review");
  if (phase !== "author_revision" || Object.keys(body).sort().join() !== "changes,content,inputFingerprint,originalArtifactId,originalSha256,reviewArtifactId,reviewSha256,schemaVersion,unchangedTargetAndStandards"
    || body.originalArtifactId !== original.id || body.originalSha256 !== original.sha256 || body.reviewArtifactId !== initial.id
    || body.reviewSha256 !== initial.sha256 || body.unchangedTargetAndStandards !== true) fail("revision must bind the exact immutable original and initial review");
  const changes = Array.isArray(body.changes) ? body.changes.map(rec) : [], expected = strings(initial.content.failedCheckIds);
  const planSteps = (one(request.artifacts, "derivation_plan")?.content.steps as Array<{ id: string }> | undefined)?.map(x => x.id) ?? [];
  if (!changes.length || new Set(changes.map(x => x.checkId)).size !== expected.length || changes.length !== expected.length
    || changes.some(x => Object.keys(x).sort().join() !== "checkId,description,stepIds" || !expected.includes(String(x.checkId))
      || !strings(x.stepIds).length || strings(x.stepIds).some(id => !planSteps.includes(id)) || typeof x.description !== "string" || !x.description.trim())) fail("exact defect responses and frozen affected steps required");
  const issues = validateResearchStageContent("derivation_execution", body.content, {
    artifacts: request.artifacts, readArtifactIds: request.preparedInput?.readArtifactIds ?? [],
    sourceAssessmentPolicy: request.sourceAssessmentPolicy,
    allowTypedSourceUses: hasPreparedDerivationSourceUse(request),
  });
  if (issues.length || !isDeepStrictEqual(rec(body.content).scopeChanges, [])) fail(`invalid full revision: ${issues.join("; ")}`);
  return { kind: DERIVATION_REVISION_KIND, content: body };
}

/** This pending candidate is review input only, never an accepted proof authority. */
export function pendingTypedDerivationReviewContent(request: V4ProviderRequest): Record<string, unknown> | undefined {
  if (!hasPreparedDerivationSourceUse(request) || derivationWindowPhase(request) !== "final_review") return undefined;
  const original = one(request.artifacts, "derivation_execution") ?? fail("missing original proof");
  const initial = one(request.artifacts, DERIVATION_INITIAL_REVIEW_KIND) ?? fail("missing initial review");
  const candidate = one(request.artifacts, DERIVATION_REVISION_KIND) ?? fail("missing revision candidate");
  const canonical = (value: unknown): string => Array.isArray(value) ? `[${value.map(canonical).join(",")}]`
    : value && typeof value === "object" ? `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, child]) => `${JSON.stringify(key)}:${canonical(child)}`).join(",")}}`
      : JSON.stringify(value) ?? "null";
  for (const artifact of [original, initial, candidate]) if (!request.preparedInput!.readArtifactIds.includes(artifact.id)
    || artifact.sha256 !== createHash("sha256").update(canonical(artifact.content)).digest("hex"))
    fail("final source-use assessment requires the exact complete immutable original, initial review and candidate");
  if (initial.content.originalArtifactId !== original.id || initial.content.originalSha256 !== original.sha256
    || candidate.content.originalArtifactId !== original.id || candidate.content.originalSha256 !== original.sha256
    || candidate.content.reviewArtifactId !== initial.id || candidate.content.reviewSha256 !== initial.sha256)
    fail("final source-use assessment lost the exact original/initial/candidate binding");
  // Recheck the full typed revision under the same frozen plan and standards.
  // The earlier wrapper fingerprint remains historical; no record is rewritten.
  const revision = parseDerivationWindowResponse(JSON.stringify(candidate.content), {
    ...request, inputFingerprint: String(candidate.content.inputFingerprint),
    artifacts: request.artifacts.filter(artifact => artifact.id !== candidate.id),
  }, () => fail("a revision candidate cannot impersonate an initial reviewer")) ?? fail("final source-use assessment requires the exact full revision wrapper");
  if (revision.kind !== DERIVATION_REVISION_KIND) fail("final source-use assessment requires the exact full revision wrapper");
  return rec(revision.content.content);
}

export function validateDerivationFinalReview(result: V4StageResult, request: V4ProviderRequest): void {
  const phase = derivationWindowPhase(request);
  // Ordinary review retries use the existing one-round dispatcher budget.
  // A further retry is a valid exhausted scientific outcome, not a format
  // failure: let the controller downgrade forward without spending a repair.
  if (phase === "author_revision") {
    if (result.artifacts.length || !["close_evidence_insufficient", "close_invalid_premise"].includes(result.disposition)) fail("author revision cannot impersonate a reviewer");
  }
  if (phase !== "final_review") return;
  if (result.disposition === "retry_current") fail("final recheck cannot request another scientific review");
  const reviewed = result.artifacts.find(a => a.kind === "derivation_review")?.content;
  if (!reviewed && result.artifacts.length === 0 && result.disposition.startsWith("close_")) return;
  for (const kind of ["derivation_execution", DERIVATION_INITIAL_REVIEW_KIND, DERIVATION_REVISION_KIND]) {
    const id = one(request.artifacts, kind)!.id;
    if (!strings(reviewed?.reviewedArtifactIds).includes(id) || !result.decision.readArtifactIds.includes(id)) fail(`final review did not account for complete ${kind}`);
  }
}
