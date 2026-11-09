import type { V4Artifact, V4ProviderRequest } from "./types.js";
import { MANUSCRIPT_AUTHOR_FORMAT_GUIDANCE } from "./manuscriptAuthorFormat.js";
import { inspectManuscriptDelivery } from "./manuscriptDeliveryInspection.js";

export const MANUSCRIPT_DELIVERY_STAGES = Object.freeze([
  "manuscript_draft", "manuscript_review", "journal_fit_review", "final_report",
]);
type Input = Pick<V4ProviderRequest, "sessionId" | "stageId" | "attemptId" | "inputFingerprint">
  & { artifacts: readonly V4Artifact[]; readArtifactIds: readonly string[] };

/** A bounded directory of mechanically observable delivery facts. It cannot
 * accept/reject science, replace complete inputs, or invent a repair round. */
export function manuscriptDeliveryGuidance(input: Input): Record<string, unknown> | null {
  if (!MANUSCRIPT_DELIVERY_STAGES.includes(input.stageId)) return null;
  const counts = new Map<string, number>(), reads = new Set(input.readArtifactIds);
  for (const artifact of input.artifacts) counts.set(artifact.id, (counts.get(artifact.id) ?? 0) + 1);
  const manuscripts = input.artifacts.filter(artifact => artifact.kind === "manuscript_draft"
    && artifact.stageId === "manuscript_draft" && counts.get(artifact.id) === 1 && reads.has(artifact.id));
  const manuscript = manuscripts.length === 1 ? manuscripts[0] : undefined;
  return {
    schemaVersion: "v4-manuscript-delivery-guidance-v1",
    instructionOnlyNotAnswerFields: true,
    scientificAssessment: false,
    requestBinding: { sessionId: input.sessionId, stageId: input.stageId,
      attemptId: input.attemptId, inputFingerprint: input.inputFingerprint },
    authorFormat: MANUSCRIPT_AUTHOR_FORMAT_GUIDANCE,
    manuscript: manuscript ? { artifactId: manuscript.id, sha256: manuscript.sha256,
      inspection: inspectManuscriptDelivery({ manuscript: manuscript.content }) } : null,
    availability: manuscript ? "One complete manuscript identity is in this request's selected read set."
      : "No unique manuscript is in this request's selected read set; no draft has been inspected here. This is normal before drafting or in a limited report without a manuscript.",
    use: "These are local observations, not reviewer findings or new response fields. Use only this stage's contentSchema fields; recordIn names describe existing fields across several stages, not additional fields for this answer. Consult the complete named source at each pointer. No observation count, word/table/figure quota or generic warning automatically changes scientific status, consumes a call, or requires all warnings to disappear.",
    responsibility: "While drafting, make the paper self-contained using actual accepted evidence and current scope, including needed definitions, parameters, quantitative results and conventional citations. During the existing fresh-context review, independently reconcile definitions/normalizations, uncertainty and fit domains, claimed comparisons and withdrawn work with the supplied authorities; do not copy prior verdicts or report an unperformed check. Rendered tables/citations and inspection silence prove neither correctness nor source support. If a defect concerns frozen upstream science, record its consequences and use the existing adverse/limited route, never rewrite that record. Publication-facing data/code availability and substantive AI-use statements must reflect actual facts; local tooling cannot supply or certify them.",
  };
}
