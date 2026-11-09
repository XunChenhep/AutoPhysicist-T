/** TEST ONLY: reshape explicitly synthetic canonical answers into the new authored wire format. */
import type { V4StageResult } from "../../src/v4/types.js";
export function syntheticIdeaWire(result: V4StageResult): Record<string, unknown> {
  const content = structuredClone(result.artifacts[0]?.content ?? {});
  delete content.boardArtifactId; delete content.searchCoverage;
  if (result.stageId === "research_target_contract") {
    const target = content.target as Record<string, unknown>;
    for (const key of ["selectionArtifactId", "selectedCandidateIds", "question"]) delete target[key];
    delete (content.targetNovelty as Record<string, unknown>).assessedTarget;
    delete (content.claimEvidenceContract as Record<string, unknown>).targetQuestion;
  }
  return { ...content, action: result.disposition, read: "all", reason: result.decision.summary,
    evidence: result.decision.evidenceIds, issues: result.decision.unresolvedIssues, blockingIssues: result.decision.blockingIssues,
    ...(result.disposition.startsWith("close_") ? { boundaryComplete: true } : {}) };
}
