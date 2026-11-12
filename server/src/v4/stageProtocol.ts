import type { V4ProviderRequest, V4StageResult, V4WorkspaceRetrievalBudget } from "./types.js";
import type { SameStageCorrectionAdmission } from "./responseRecoveryTypes.js";
/** Engine rule output only. An API response cannot classify its own rejection. */
export interface V4ValidationFinding {
  code: string;
  category: "scientific_consistency";
  path: string;
  relatedIds: string[];
  message: string;
}
export interface V4DetailedValidation { issues: string[]; findings: V4ValidationFinding[] }
/** Browser-readable metadata only; runtime admission helpers stay server-side. */
export interface ContextAdmission {
  policy: { version: string; sha256: string };
  mode: "byte_bound_within_budget" | "bounded_risk_probe" | "bounded_same_stage_correction" | "bounded_stage_continuation" | "provider_enforced_input";
  attemptId: string; stageId: string; inputFingerprint: string; promptSha256: string;
  fallback: "not_needed" | "complete_output_reading" | "forward_limited_report" | "operator_pause";
  fallbackRequests: number; fallbackMaterialAccess: number;
  notice: string;
  responseRecovery?: SameStageCorrectionAdmission;
  stageContinuation?: import("./stageContinuityTypes.js").StageContinuationAdmission;
  maintenanceProbe?: import("./responseRecoveryTypes.js").MaintenanceContextProbe;
}

/** Exact offline request, durably saved before one provider dispatch or manual handoff.
 * Manual protocols must use request.manualProvider's exact operator-declared budget;
 * a declaration is not a measured capability or permission to use a network API.
 */
export interface V4PreparedInput {
  protocolId: string;
  protocolSha256: string;
  prompt: string;
  promptSha256: string;
  inputBytes: number;
  inputTokenUpperBound: number;
  contextTokens: number;
  maxOutputTokens: number;
  safetyTokens: number;
  estimateKind: "utf8_byte_upper_bound";
  contextAdmission?: ContextAdmission;
  workspaceRetrievalBudget?: V4WorkspaceRetrievalBudget;
  readArtifactIds: string[];
  sourceReceipts: Array<Record<string, unknown>>;
  responseTemplate: Record<string, unknown>;
}

/** Synchronous, deterministic, local-only ports. No network, provider or filesystem side effects. */
export interface V4StageProtocol {
  readonly id: string;
  readonly definitionSha256: string;
  readonly stageIds: readonly string[];
  prepare(request: V4ProviderRequest): V4PreparedInput;
  /** Bind only known mechanical identities; conflicts must be rejected, never silently overwritten. */
  materialize?(result: V4StageResult, request: V4ProviderRequest): V4StageResult;
  validate(result: V4StageResult, request: V4ProviderRequest): string[];
  /** Optional rule-emitted diagnostics. The legacy string validator remains unchanged. */
  validateDetailed?(result: V4StageResult, request: V4ProviderRequest): V4DetailedValidation;
  /** Mechanical source intake only; cannot author a scientific result or terminal verdict. */
  localIntake?(request: V4ProviderRequest): V4StageResult;
}
