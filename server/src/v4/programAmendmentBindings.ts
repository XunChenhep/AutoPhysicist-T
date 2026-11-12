import { isDeepStrictEqual } from "node:util";
import { executionCanonical, executionHash, type V4ProgramPackage } from "./programPackage.js";
import { hasProgramAmendmentPolicy } from "./programAmendmentPolicy.js";
import type { V4Artifact } from "./types.js";

export const PROGRAM_AMENDMENT_INITIAL_KIND = "program_amendment_initial_assessment";
export const PROGRAM_AMENDMENT_CANDIDATE_KIND = "program_amendment_candidate";
export const PROGRAM_AMENDMENT_VERSION_KIND = "program_amendment_accepted_version";
export const PROGRAM_AMENDMENT_EXECUTION_KIND = "program_amendment_execution_record";
export const PROGRAM_AMENDMENT_VERSION_SCHEMA = "v4-program-amendment-accepted-version-v1";
export const PROGRAM_AMENDMENT_SCOPE_CHECK_ID = "program-amendment-frozen-scope";
export const programRecord = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
export const programStrings = (value: unknown): string[] => Array.isArray(value) && value.every(item => typeof item === "string" && item.trim()) ? value : [];
export const programArtifactCanonical = (value: unknown): string => Array.isArray(value) ? `[${value.map(programArtifactCanonical).join(",")}]`
  : value && typeof value === "object" ? `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, child]) => `${JSON.stringify(key)}:${programArtifactCanonical(child)}`).join(",")}}` : JSON.stringify(value) ?? "null";
export const programArtifactHash = (content: unknown): string => executionHash(programArtifactCanonical(content));
const fail = (message: string): never => { throw new Error(`Current-stage program amendment: ${message}`); };
export function oneProgramArtifact(artifacts: readonly V4Artifact[], kind: string): V4Artifact | undefined {
  const found = artifacts.filter(artifact => artifact.kind === kind);
  if (found.length > 1) fail(`ambiguous ${kind}`);
  return found[0];
}
export interface ProgramAmendmentHolder {
  stageId: string; artifacts: readonly V4Artifact[]; programAmendmentPolicy?: unknown; programAmendmentAdoption?: { binding: unknown }; forwardCompletion?: unknown; terminal?: unknown;
}
export function programAmendmentAllowed(holder: ProgramAmendmentHolder): boolean {
  return hasProgramAmendmentPolicy(holder) && ["program_execution", "computation_review"].includes(holder.stageId)
    && !holder.forwardCompletion && !holder.terminal && !holder.artifacts.some(artifact => artifact.kind === "workflow_downgrade");
}
/** Check byte identity and the strictly frozen declaration surface, never semantic equivalence of code. */
export function validateProgramAmendmentCandidate(artifacts: readonly V4Artifact[], candidate: V4Artifact): V4Artifact {
  const original = oneProgramArtifact(artifacts, "program_data_preparation") ?? fail("missing original package");
  const initial = oneProgramArtifact(artifacts, PROGRAM_AMENDMENT_INITIAL_KIND) ?? fail("missing complete initial assessment");
  for (const artifact of [original, initial, candidate]) if (artifact.sha256 !== programArtifactHash(artifact.content)) fail("immutable artifact hash differs from complete content");
  const body = candidate.content;
  if (candidate.kind !== PROGRAM_AMENDMENT_CANDIDATE_KIND || !["program_execution", "computation_review"].includes(candidate.stageId)
    || candidate.stageId !== initial.stageId || body.originalArtifactId !== original.id || body.originalSha256 !== original.sha256
    || body.assessmentArtifactId !== initial.id || body.assessmentSha256 !== initial.sha256 || body.unchangedTargetAndStandards !== true
    || initial.content.originalArtifactId !== original.id || initial.content.originalSha256 !== original.sha256) fail("candidate lost exact immutable original/assessment binding");
  const content = programRecord(body.content), originalPackage = programRecord(original.content.programPackage), revised = programRecord(content.programPackage);
  const withoutFiles = (value: Record<string, unknown>) => { const copy = structuredClone(value); const pkg = programRecord(copy.programPackage); delete pkg.files; copy.programPackage = pkg; return copy; };
  if (!isDeepStrictEqual(withoutFiles(content), withoutFiles(original.content))) fail("only existing source-file contents may change; all preparation declarations, inputs, methods, output obligations and standards stay fixed");
  const oldFiles = Array.isArray(originalPackage.files) ? originalPackage.files.map(programRecord) : [], newFiles = Array.isArray(revised.files) ? revised.files.map(programRecord) : [];
  if (!oldFiles.length || newFiles.length !== oldFiles.length || newFiles.some((file, index) => Object.keys(file).sort().join() !== "content,path"
    || file.path !== oldFiles[index].path || typeof file.content !== "string" || !file.content.trim())
    || newFiles.reduce((sum, file) => sum + Buffer.byteLength(String(file.content), "utf8"), 0) > 128 * 1024
    || isDeepStrictEqual(oldFiles, newFiles)) fail("full changed source files with the exact original ordered paths are required within the existing code limit");
  return original;
}
export function programAmendmentCandidate(artifacts: readonly V4Artifact[]): V4Artifact | undefined {
  const candidate = oneProgramArtifact(artifacts, PROGRAM_AMENDMENT_CANDIDATE_KIND);
  if (candidate) validateProgramAmendmentCandidate(artifacts, candidate);
  return candidate;
}
export function matchingProgramAmendmentReceipt(holder: Pick<ProgramAmendmentHolder, "artifacts">, supplied?: V4Artifact): V4Artifact | null {
  const candidate = supplied ?? programAmendmentCandidate(holder.artifacts);
  if (!candidate) return null;
  const original = validateProgramAmendmentCandidate(holder.artifacts, candidate);
  const matches = holder.artifacts.filter(artifact => {
    const receipt = programRecord(artifact.content.record);
    return artifact.kind === "external_evidence" && artifact.author === "local_mechanical" && artifact.content.admission === "engine_observed"
      && receipt.schemaVersion === "v4-execution-receipt-v1" && receipt.packageArtifactId === candidate.id && receipt.packageArtifactSha256 === candidate.sha256;
  });
  if (matches.length > 1) fail("multiple amendment executions require an explicit unique receipt, never latest-wins selection");
  const artifact = matches[0];
  if (!artifact) return null;
  const receipt = programRecord(artifact.content.record), { receiptSha256, ...receiptBody } = receipt;
  if (artifact.stageId !== candidate.stageId || receipt.stageId !== candidate.stageId
    || !isDeepStrictEqual(receipt.programAmendment, { basePackageArtifactId: original.id, basePackageArtifactSha256: original.sha256 })
    || artifact.sha256 !== programArtifactHash(artifact.content) || receiptSha256 !== executionHash(executionCanonical(receiptBody))
    || receipt.packageSha256 !== executionHash(executionCanonical(programRecord(candidate.content.content).programPackage))
    || receipt.provenance !== "engine_observed_host_execution" || receipt.isolation !== "host_execution_not_sandboxed" || receipt.runtimeAmendment !== undefined)
    fail("amendment receipt lost its exact complete candidate execution binding");
  return artifact;
}
export function currentProgramAmendment(holder: ProgramAmendmentHolder): { artifact: V4Artifact; programPackage: V4ProgramPackage; needsExecution: boolean } | null {
  if (!programAmendmentAllowed(holder) || oneProgramArtifact(holder.artifacts, PROGRAM_AMENDMENT_VERSION_KIND)) return null;
  const candidate = programAmendmentCandidate(holder.artifacts);
  if (!candidate || candidate.stageId !== holder.stageId) return null;
  return { artifact: candidate, programPackage: structuredClone(programRecord(candidate.content.content).programPackage) as unknown as V4ProgramPackage,
    needsExecution: !matchingProgramAmendmentReceipt(holder, candidate) };
}
/** Mechanical receipt facts only; no independent control, numerical validity or scientific pass is inferred. */
export function programAmendmentExecutionFacts(receiptArtifact: V4Artifact, candidate: V4Artifact): Record<string, unknown> {
  const receipt = programRecord(receiptArtifact.content.record), outputs = Array.isArray(receipt.outputs) ? receipt.outputs.map(programRecord) : [];
  const pkg = programRecord(programRecord(candidate.content.content).programPackage), contracts = Array.isArray(pkg.outputContracts) ? pkg.outputContracts.map(programRecord) : [];
  const completed = receipt.status === "completed" && receipt.exitCode === 0 && receipt.processStarted === true && receipt.processExitConfirmed === true
    && Array.isArray(receipt.missingOutputIds) && receipt.missingOutputIds.length === 0;
  return { summary: "Mechanical execution facts for the exact amendment; numerical correctness remains the independent reviewer's responsibility.",
    status: completed ? "completed" : "failed", receiptArtifactId: receiptArtifact.id, scopeChanges: [],
    outputAssessments: contracts.map(output => ({ outputId: output.id, status: outputs.some(file => file.outputId === output.id) ? "present" : "missing",
      evidenceIds: [receiptArtifact.id], reason: "Engine receipt file presence only; no scientific validation is implied." })) };
}
/** Require an explicit independent scientific judgment, without pretending local code proves equivalence. */
export function programAmendmentReviewIssues(artifacts: readonly V4Artifact[], content: Record<string, unknown>): string[] {
  const candidate = programAmendmentCandidate(artifacts);
  if (!candidate) return [];
  const receipt = matchingProgramAmendmentReceipt({ artifacts }, candidate);
  if (!receipt) return ["Amended computation review requires the new candidate's actual execution receipt."];
  const original = validateProgramAmendmentCandidate(artifacts, candidate), initial = oneProgramArtifact(artifacts, PROGRAM_AMENDMENT_INITIAL_KIND)!;
  const checks = Array.isArray(content.checks) ? content.checks.map(programRecord).filter(check => check.id === PROGRAM_AMENDMENT_SCOPE_CHECK_ID) : [];
  if (checks.length !== 1 || checks[0].subjectId !== candidate.id
    || [original.id, initial.id, candidate.id, receipt.id].some(id => !programStrings(checks[0].evidenceIds).includes(id))
    || content.status === "passed" && checks[0].status !== "passed")
    return ["Computation review must explicitly assess the amendment's unchanged scientific method, assumptions and standards in check program-amendment-frozen-scope, subjectId equal to the candidate ID, citing original, full adverse assessment, candidate and new receipt; a passing review requires that check passed."];
  return [];
}
/** Explicit accepted-version resolver. An unreviewed candidate alone never becomes an authority. */
export function acceptedProgramAmendmentArtifact(artifacts: readonly V4Artifact[], kind: string): V4Artifact | undefined {
  if (!["program_data_preparation", "program_execution"].includes(kind)) return undefined;
  const binding = oneProgramArtifact(artifacts, PROGRAM_AMENDMENT_VERSION_KIND);
  if (!binding) return undefined;
  const b = binding.content, candidate = programAmendmentCandidate(artifacts) ?? fail("accepted version has no candidate");
  const original = validateProgramAmendmentCandidate(artifacts, candidate), initial = oneProgramArtifact(artifacts, PROGRAM_AMENDMENT_INITIAL_KIND)!;
  const receipt = matchingProgramAmendmentReceipt({ artifacts }, candidate) ?? fail("accepted version has no actual execution");
  const assessment = artifacts.find(artifact => artifact.id === b.assessmentId) ?? fail("accepted version has no final assessment");
  const execution = artifacts.find(artifact => artifact.id === b.executionId) ?? fail("accepted version has no execution record");
  if (binding.author !== "local_mechanical" || binding.sha256 !== programArtifactHash(b) || binding.id !== `${candidate.stageId}:${PROGRAM_AMENDMENT_VERSION_KIND}`
    || b.schemaVersion !== PROGRAM_AMENDMENT_VERSION_SCHEMA || b.candidateId !== candidate.id || b.candidateSha256 !== candidate.sha256
    || b.originalArtifactId !== original.id || b.originalSha256 !== original.sha256 || b.initialAssessmentId !== initial.id || b.initialAssessmentSha256 !== initial.sha256
    || b.receiptId !== receipt.id || b.receiptSha256 !== receipt.sha256 || !assessment || assessment.sha256 !== b.assessmentSha256
    || assessment.sha256 !== programArtifactHash(assessment.content) || assessment.stageId !== candidate.stageId || assessment.kind !== candidate.stageId
    || !execution || execution.sha256 !== b.executionSha256 || execution.sha256 !== programArtifactHash(execution.content)
    || execution.content.receiptArtifactId !== receipt.id) fail("invalid accepted amendment version binding");
  if (candidate.stageId === "program_execution") {
    if (b.acceptance !== "execution_assessed" || assessment.content.status !== "completed" || execution.id !== assessment.id) fail("invalid execution-only amendment acceptance");
  } else if (b.acceptance !== "computation_reviewed" || assessment.content.status !== "passed" || programAmendmentReviewIssues(artifacts, assessment.content).length || execution.kind !== PROGRAM_AMENDMENT_EXECUTION_KIND
    || execution.author !== "local_mechanical" || !isDeepStrictEqual(execution.content, programAmendmentExecutionFacts(receipt, candidate))
    || [original.id, initial.id, candidate.id, receipt.id].some(id => !programStrings(assessment.content.reviewedArtifactIds).includes(id))) fail("invalid reviewed amendment acceptance");
  return kind === "program_data_preparation" ? { ...candidate, content: structuredClone(programRecord(candidate.content.content)) } : execution;
}
