/** Browser-readable wire types only. No runtime dependencies belong in this module. */

/** Exact, single-request operator-authorized capacity metadata; never a new call allowance. */
export interface MaintenanceContextProbe {
  schemaVersion: "v4-maintenance-context-probe-v1";
  policy: { version: string; sha256: string };
  sessionId: string; attemptId: string; stageId: string; modelId: string;
  kind: "scientific_repair";
  subject: { kind: "source_scope" | "candidate_board" | "research_target"; artifactId: string };
  inputFingerprint: string;
  maintenancePolicyId: string; maintenanceReceiptSha256: string; previousSessionSha256: string;
  previousRevision: number; previousAttemptCount: number; sourceAttemptId: string;
  stageRequestsBefore: number; scientificCallsBefore: number; formatCallsBefore: number;
  providerSha256: string;
}

/** A controller-derived complete rejected answer, never accepted scientific authority
 * or a claim that a real provider has measured or proven the input's token fit. */
export interface SameStageCorrectionSource {
  sourceAttemptId: string;
  sourcePromptSha256: string;
  sourceInputBytes: number;
  sourceResponseSha256: string;
  sourceResponse: string;
  inputFingerprint: string;
  stageId: string;
  modelId: string;
  repairIssuesSha256: string;
  authoritySha256: string;
  providerSha256: string;
  /** Exact engine reconstruction of a rejected scientific patch, not a new raw
   * response or capacity proof. Current read/review declarations are not reusable. */
  nativeScientificBaseline?: NativeScientificCorrectionBaseline;
}

export interface NativeScientificCorrectionBaseline {
  schemaVersion: "v4-rejected-scientific-patch-baseline-v1";
  sourceAttemptId: string; sourceResponseSha256: string; sourcePreparedPromptSha256: string;
  scientificCorrectionSha256: string; bodySha256: string; body: Record<string, unknown>;
}
export interface ScientificRepairNativeInputBinding {
  templateKind: "data_derivation_assessment_slots_v1";
  canonicalContentSchemaSha256: string; directorySha256: string; directory: Record<string, unknown>;
  reconstructedScientificBaseline?: NativeScientificCorrectionBaseline;
}

/** Small immutable dispatch metadata; the complete rejected response stays in the prompt. */
export interface SameStageCorrectionAdmission {
  policy: { version: string; sha256: string };
  sourceAttemptId: string;
  sourcePromptSha256: string;
  sourceInputBytes: number;
  sourceResponseSha256: string;
  sourceResponseEncodedBytes: number;
  authoritySha256: string;
  providerSha256: string;
  repairIssuesSha256: string;
  addedInputBytes: number;
}

export interface RejectedResponseDiagnostic {
  schemaVersion: "v4-rejected-response-diagnostic-v1";
  attemptId: string; stageId: string; inputFingerprint: string;
  promptSha256: string | null; responseSha256: string; responseBytes: number;
  response: string; rejectionIssues: string[];
  scientificAcceptance: false; status: "rejected_unvalidated"; notice: string;
  /** Earlier exact rejected answers, not merged or promoted to evidence. The
   * latest raw response remains solely in this diagnostic's response field. */
  scientificRepairHistory?: ScientificRepairDiagnosticHistory;
}

export interface ScientificRepairDiagnosticHistory {
  schemaVersion: "v4-scientific-repair-diagnostic-history-v1";
  sessionId: string; attemptId: string; stageId: string; modelId: string; inputFingerprint: string;
  subject: { kind: string; artifactId: string };
  authoritySha256: string; providerSha256: string; repairIssuesSha256: string;
  latestAttemptId: string; latestResponseSha256: string;
  latestResponseLocation: "REJECTED_RESPONSE_DIAGNOSTIC.response";
  /** New prepared scientific-correction policy only; latest raw text stays in
   * the parent diagnostic, never duplicated in this metadata. */
  latestResponseNativeInput?: { kind: string; modelId: string; subject: { kind: string; artifactId: string }; inputBytes: number;
    nativeInputBinding?: ScientificRepairNativeInputBinding };
  previousResponses: Array<Omit<RejectedResponseDiagnostic, "scientificRepairHistory"> & {
    kind: string; modelId: string; subject: { kind: string; artifactId: string }; inputBytes: number;
    nativeInputBinding?: ScientificRepairNativeInputBinding;
  }>;
  notice: string;
  sha256: string;
}
