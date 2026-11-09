/** Wire identities, not scientific evidence or measured provider-token fit. */
export interface StageContinuationSource {
  sourceAttemptId: string; sourcePromptSha256: string; sourceInputBytes: number;
  sourceResponseSha256: string; sourceInputFingerprint: string;
  baselineAttemptId: string; baselineInputBytes: number; baselinePromptSha256: string;
  stageId: string; inputFingerprint: string; modelId: string;
  kind: "artifact_access" | "scientific_repair";
  authoritySha256: string; providerSha256: string; repairIssuesSha256: string;
  addedArtifactIds: string[]; addedArtifactBytes: number;
  sourceResponse?: string;
}
export interface StageContinuationAdmission {
  policy: { version: string; sha256: string };
  source: StageContinuationSource;
  inputBytes: number;
}
