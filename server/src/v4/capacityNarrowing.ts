import type { V4Artifact, V4ProviderRequest } from "./types.js";
import { V4OperatorActionRequired } from "./manualResearchPolicy.js";
import { CONTEXT_ECONOMY_POLICY, hasContextEconomyPolicy } from "./contextEconomyPolicy.js";
import { hasForwardRuntimePolicy } from "./forwardRuntimePolicy.js";
import { hasEvidenceIntegrityPolicy } from "./evidenceIntegrityPolicy.js";
import { hasSourceAssessmentPolicy, sourceAssessmentReferenceView } from "./sourceAssessmentPolicy.js";
import { scientificReferences, programmingSourceReferences, type ResearchContextSelection } from "./researchContext.js";
import { isFullTextResourceArtifact } from "./fullTextResources.js";
import { isFullTextLibrary } from "./fullTextReading.js";
import { evidenceTextRepresentation } from "./evidenceTextRepresentation.js";
import { hasProviderInputAdmission } from "./providerInputAdmission.js";

const rec = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
/** Execution receipts, runtime amendments, capability policies and transport bindings are never omitted for capacity. */
const PROTECTED_RECORD_PREFIXES = ["v4-execution-receipt-v1", "v4-execution-runtime-amendment-v1", "v4-workspace-tool-policy-",
  "v4-workspace-full-text-policy-", "v4-contribution-evidence-policy-", "v4-workspace-transport-binding-v1"];
export const CAPACITY_NARROWING_REASON = "omitted_for_capacity_largest_uncited_nonrequired_external_evidence_not_read_in_this_request";
export const CAPACITY_NARROWING_RULE = "These complete immutable artifacts were NOT supplied to this request because the complete input exceeded the fixed allowance; they are the largest non-required, uncited external evidence, omitted whole (never truncated). Do not cite them in evidenceIds/readArtifactIds. If an omitted item is decisive, say so explicitly in limitations/unresolvedIssues. No quota, allowance or scientific schema changed.";
export interface CapacityNarrowingNote {
  schemaVersion: "v4-capacity-narrowing-v1"; reasonCode: "preflight_byte_overflow"; round: number;
  inputAllowanceBytes: number; overflowInputBytes: number;
  omittedArtifacts: Array<{ id: string; kind: string; stageId: string; sha256: string; representationBytes: number; readingStatus: "available_not_read" }>;
  rule: string;
}

/** Preflight-only, deterministic, request-pure. Never applies to the acquisition context preview or to reading packets. */
export function capacityNarrowingEnabled(request: V4ProviderRequest): boolean {
  return hasForwardRuntimePolicy(request) && hasContextEconomyPolicy(request) && !request.attemptId.endsWith(":context-preflight");
}
/** Largest first, then identity order: non-required, uncited, non-protected external evidence from earlier stages. */
export function capacityNarrowingCandidates(request: V4ProviderRequest, context: ResearchContextSelection, omitted: ReadonlySet<string>): Array<{ artifact: V4Artifact; bytes: number }> {
  const referenced = new Set<string>();
  for (const artifact of context.artifacts) {
    if (artifact.author === "user_seed") continue;
    scientificReferences(sourceAssessmentReferenceView(artifact, hasSourceAssessmentPolicy(request)), id => referenced.add(id));
    if (hasEvidenceIntegrityPolicy(request)) programmingSourceReferences(artifact, id => referenced.add(id));
  }
  return context.artifacts.filter(artifact => artifact.kind === "external_evidence" && artifact.author === "local_mechanical"
      && artifact.stageId !== request.stageId && artifact.id !== request.subject.artifactId && !omitted.has(artifact.id) && !referenced.has(artifact.id)
      && !isFullTextResourceArtifact(artifact) && !isFullTextLibrary(artifact)
      && !PROTECTED_RECORD_PREFIXES.some(prefix => String(rec(artifact.content.record).schemaVersion).startsWith(prefix)))
    .map(artifact => ({ artifact, bytes: Buffer.byteLength(JSON.stringify(evidenceTextRepresentation(artifact, false, request))) }))
    .sort((x, y) => y.bytes - x.bytes || (x.artifact.id < y.artifact.id ? -1 : 1));
}
/** Returns the next note, or null when narrowing is not applicable or exhausted (the caller rethrows the original error). */
export function nextCapacityNarrowing(request: V4ProviderRequest, context: ResearchContextSelection, previous: CapacityNarrowingNote | undefined,
  error: unknown, promptBytes: number): CapacityNarrowingNote | null {
  if (hasProviderInputAdmission(request)) return null;
  if (!capacityNarrowingEnabled(request) || !(error instanceof V4OperatorActionRequired)) return null;
  if (!error.message.startsWith("Complete request needs ") && !error.message.startsWith("Context capacity recovery")) return null;
  const round = (previous?.round ?? 0) + 1;
  if (round > CONTEXT_ECONOMY_POLICY.capacityNarrowing.maxRounds) return null;
  const capacity = request.manualProvider;
  if (!capacity) return null;
  const allowance = capacity.contextTokens - capacity.maxOutputTokens - capacity.safetyTokens;
  const reported = /^Complete request needs (\d+) UTF-8 input bytes/.exec(error.message);
  const overflow = reported ? Number(reported[1]) : promptBytes;
  const omitted = new Set(previous?.omittedArtifacts.map(item => item.id) ?? []);
  const candidates = capacityNarrowingCandidates(request, context, omitted);
  if (!candidates.length) return null;
  const deficit = Math.max(1, overflow - allowance);
  let removed = 0;
  const chosen: typeof candidates = [];
  for (const candidate of candidates) { if (removed >= deficit) break; chosen.push(candidate); removed += candidate.bytes; }
  return { schemaVersion: "v4-capacity-narrowing-v1", reasonCode: "preflight_byte_overflow", round, inputAllowanceBytes: allowance, overflowInputBytes: overflow,
    omittedArtifacts: [...(previous?.omittedArtifacts ?? []), ...chosen.map(({ artifact, bytes }) => ({ id: artifact.id, kind: artifact.kind, stageId: artifact.stageId,
      sha256: artifact.sha256, representationBytes: bytes, readingStatus: "available_not_read" as const }))], rule: CAPACITY_NARROWING_RULE };
}
