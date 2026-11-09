import { createHash } from "node:crypto";
import { WORKFLOW_DEFINITION } from "../generated/workflowDefinition.generated.js";
import { hasFlowHardeningPolicy, FLOW_HARDENING_POLICY } from "./flowHardeningPolicy.js";
import { hasProgramAmendmentPolicy, PROGRAM_AMENDMENT_POLICY } from "./programAmendmentPolicy.js";

const definition = WORKFLOW_DEFINITION.forwardRuntimePolicy;

/** Additive runtime policy: the historical forwardWorkflow definition and hash stay unchanged. */
export const FORWARD_RUNTIME_POLICY = Object.freeze({
  ...definition,
  limits: Object.freeze({ ...definition.limits }),
  complexScientificRepairStageIds: Object.freeze([...definition.complexScientificRepairStageIds]),
  finalReport: Object.freeze({ ...definition.finalReport }),
});
export const FORWARD_RUNTIME_POLICY_SHA256 = createHash("sha256")
  .update(JSON.stringify(FORWARD_RUNTIME_POLICY), "utf8").digest("hex");

export interface ForwardRuntimePolicyBinding { readonly version: string; readonly sha256: string }
export const FORWARD_RUNTIME_POLICY_BINDING: Readonly<ForwardRuntimePolicyBinding> = Object.freeze({
  version: FORWARD_RUNTIME_POLICY.version,
  sha256: FORWARD_RUNTIME_POLICY_SHA256,
});

export type ForwardRuntimeCallKind = "author" | "scientific_repair" | "format_repair"
  | "transport_retry" | "artifact_access" | "continuation";

/** Structural input keeps policy calculations independent of the controller and persistence types. */
export interface ForwardRuntimeBudgetSession {
  readonly id?: string;
  readonly stageProtocolId?: string;
  /** Full receipt/history integrity is validated by the controller and store.
   * Budget arithmetic only reads this immutable, explicit grant projection. */
  readonly maintenanceStageRecoveries?: ReadonlyArray<{
    readonly schemaVersion: string; readonly policyId: string; readonly sessionId: string; readonly stageId: string;
    readonly additionalCalls: Readonly<{ scientific_repair: number; format_repair: number }>;
    readonly callsAtAdmission: Readonly<{ scientific_repair: number; format_repair: number }>;
    readonly sharedStageRequestAllowance?: Readonly<{ additional: number; requestsAtAdmission: number; ceilingBefore: number }>;
  }>;
  readonly flowHardeningPolicy?: ForwardRuntimePolicyBinding;
  readonly programAmendmentPolicy?: ForwardRuntimePolicyBinding;
  readonly programAmendmentAdoption?: { readonly binding: ForwardRuntimePolicyBinding };
  readonly artifacts?: ReadonlyArray<{ readonly kind: string }>;
  readonly forwardRuntimePolicy?: ForwardRuntimePolicyBinding;
  readonly stageId: string;
  readonly nextCallKind?: ForwardRuntimeCallKind;
  readonly limits: {
    readonly stageRequests: number;
    readonly taskRequests: number;
    readonly scientificRepairs: number;
    readonly formatRepairs: number;
    readonly transportRetries: number;
    readonly artifactAccess: number;
    readonly continuations: number;
  };
  readonly totalRequests: number;
  readonly stages: Readonly<Record<string, {
    readonly requests: number;
    readonly calls: Readonly<Record<ForwardRuntimeCallKind, number>>;
  }>>;
  readonly attempts: ReadonlyArray<{ readonly stageId: string; readonly kind: ForwardRuntimeCallKind }>;
}

/** Missing means a historical session; an unknown or altered explicit binding is never a legacy fallback. */
export function validForwardRuntimePolicyBinding(session: { forwardRuntimePolicy?: unknown }): boolean {
  const binding = session.forwardRuntimePolicy;
  if (binding === undefined) return true;
  if (!binding || typeof binding !== "object" || Array.isArray(binding)) return false;
  const value = binding as Record<string, unknown>;
  return Object.keys(value).sort().join(",") === "sha256,version"
    && value.version === FORWARD_RUNTIME_POLICY_BINDING.version
    && value.sha256 === FORWARD_RUNTIME_POLICY_BINDING.sha256;
}

export function hasForwardRuntimePolicy(session: { forwardRuntimePolicy?: unknown }): boolean {
  return session.forwardRuntimePolicy !== undefined && validForwardRuntimePolicyBinding(session);
}

function boundPolicy(session: { forwardRuntimePolicy?: unknown }): typeof FORWARD_RUNTIME_POLICY | undefined {
  if (!validForwardRuntimePolicyBinding(session)) throw new TypeError("Unknown or altered forward runtime policy binding.");
  return session.forwardRuntimePolicy === undefined ? undefined : FORWARD_RUNTIME_POLICY;
}

function count(value: number, label: string): number {
  if (!Number.isSafeInteger(value) || value < 0) throw new TypeError(`Invalid nonnegative request count: ${label}.`);
  return value;
}

/** Exact bound policies own the repair ceiling; zero remains an explicit disabled allowance. */
function baseScientificRepairLimit(session: ForwardRuntimeBudgetSession, stageId = session.stageId): number {
  const policy = boundPolicy(session), configured = count(session.limits.scientificRepairs, "scientificRepairs");
  if (!policy || configured === 0) return configured;
  if (hasProgramAmendmentPolicy(session) && (PROGRAM_AMENDMENT_POLICY.stageIds as readonly string[]).includes(stageId))
    return PROGRAM_AMENDMENT_POLICY.scientificRepairCalls;
  if (hasFlowHardeningPolicy(session) && stageId === "derivation_review"
    && session.artifacts?.some(a => a.kind === "derivation_initial_review")) return FLOW_HARDENING_POLICY.derivationRevisionCalls;
  const complex = (policy.complexScientificRepairStageIds as readonly string[]).includes(stageId);
  return complex ? policy.limits.complexScientificRepairs : Math.min(configured, policy.limits.scientificRepairs);
}

/** Explicit policy additions never refund usage, open disabled categories, extend
 * clocks or expand task caps. Shared extensions are separately restricted to
 * each policy's exact allowed correction kinds. */
function maintenanceAllowance(session: ForwardRuntimeBudgetSession, kind: "scientific_repair" | "format_repair" | "stage_requests", stageId: string,
  requestKind?: ForwardRuntimeCallKind): number {
  const grants = session.maintenanceStageRecoveries;
  if (grants === undefined) return 0;
  const originalPolicy = WORKFLOW_DEFINITION.maintenanceStageRecoveryPolicy;
  const referencePolicy = WORKFLOW_DEFINITION.referenceRepairMaintenancePolicy;
  const sourceUsePolicy = WORKFLOW_DEFINITION.sourceUseConditionalMaintenancePolicy;
  const scientificRoutingPolicy = WORKFLOW_DEFINITION.scientificRoutingMaintenancePolicy;
  if (!Array.isArray(grants) || !grants.length || !hasForwardRuntimePolicy(session)
    || session.stageProtocolId !== "manual-research-v1" || typeof session.id !== "string" || !session.id)
    throw new TypeError("Maintenance allowance requires an explicit valid session-bound recovery receipt.");
  const seen = new Set<string>();
  const additions = new Map<string, { scientific_repair: number; format_repair: number; stage_requests: number }>();
  let eligibleStageRequests = 0;
  for (const grant of grants) {
    const policy = grant && [originalPolicy, referencePolicy, sourceUsePolicy, scientificRoutingPolicy].find(item => item.version === grant.policyId);
    if (!grant || !policy || grant.schemaVersion !== "v4-maintenance-stage-recovery-v1"
      || grant.sessionId !== session.id || !(policy.allowedStageIds as readonly string[]).includes(grant.stageId)
      || seen.has(`${grant.policyId}:${grant.stageId}`) || !grant.additionalCalls || !grant.callsAtAdmission
      || "requiredPreviousPolicyId" in policy && !seen.has(`${policy.requiredPreviousPolicyId}:${grant.stageId}`)
      || Object.keys(grant.additionalCalls).sort().join() !== "format_repair,scientific_repair"
      || Object.keys(grant.callsAtAdmission).sort().join() !== "format_repair,scientific_repair"
      || grant.additionalCalls.scientific_repair !== policy.additionalCalls.scientific_repair
      || grant.additionalCalls.format_repair !== policy.additionalCalls.format_repair)
      throw new TypeError("Unknown, repeated or altered temporary maintenance allowance.");
    const science = baseScientificRepairLimit(session, grant.stageId);
    const format = Math.min(count(session.limits.formatRepairs, "formatRepairs"), FORWARD_RUNTIME_POLICY.limits.formatRepairs);
    const prior = additions.get(grant.stageId) ?? { scientific_repair: 0, format_repair: 0, stage_requests: 0 };
    if (science === 0 || format === 0 || grant.callsAtAdmission.scientific_repair !== science + prior.scientific_repair
      || grant.callsAtAdmission.format_repair !== format + prior.format_repair)
      throw new TypeError("Maintenance cannot open disabled calls or replace an existing unused correction allowance.");
    const shared = grant.sharedStageRequestAllowance;
    if ("additionalStageRequests" in policy) {
      const ceiling = Math.min(count(session.limits.stageRequests, "stageRequests"), FORWARD_RUNTIME_POLICY.limits.stageRequests) + prior.stage_requests;
      if (!shared || Object.keys(shared).sort().join() !== "additional,ceilingBefore,requestsAtAdmission"
        || shared.additional !== policy.additionalStageRequests || shared.ceilingBefore !== ceiling || shared.requestsAtAdmission !== ceiling
        || shared.requestsAtAdmission < 1 + grant.callsAtAdmission.scientific_repair + grant.callsAtAdmission.format_repair
        || !session.stages[grant.stageId] || session.stages[grant.stageId].requests < shared.requestsAtAdmission)
        throw new TypeError("The explicit shared-stage maintenance allowance must bind the fully exhausted prior stage ceiling.");
    } else if (Object.hasOwn(grant, "sharedStageRequestAllowance")) throw new TypeError("Historical maintenance grants cannot acquire extra shared-stage slots.");
    if (grant.stageId === stageId && "sharedStageRequestKinds" in policy && requestKind !== undefined
      && (policy.sharedStageRequestKinds as readonly string[]).includes(requestKind)) eligibleStageRequests += shared!.additional;
    seen.add(`${grant.policyId}:${grant.stageId}`);
    additions.set(grant.stageId, { scientific_repair: prior.scientific_repair + grant.additionalCalls.scientific_repair,
      format_repair: prior.format_repair + grant.additionalCalls.format_repair,
      stage_requests: prior.stage_requests + (shared?.additional ?? 0) });
  }
  return kind === "stage_requests" ? eligibleStageRequests : additions.get(stageId)?.[kind] ?? 0;
}

/** Ordinary ceilings remain unchanged. Explicit extra slots are not tool,
 * transport or continuation capacity and are never available at another stage. */
export function stageRequestLimit(session: ForwardRuntimeBudgetSession, stageId = session.stageId,
  kind: ForwardRuntimeCallKind = session.nextCallKind ?? "author"): number {
  const policy = boundPolicy(session), configured = count(session.limits.stageRequests, "stageRequests");
  const base = policy ? Math.min(configured, policy.limits.stageRequests) : configured;
  return base + maintenanceAllowance(session, "stage_requests", stageId, kind);
}

export function stageScientificRepairLimit(session: ForwardRuntimeBudgetSession, stageId = session.stageId): number {
  return baseScientificRepairLimit(session, stageId) + maintenanceAllowance(session, "scientific_repair", stageId);
}

/** Per-kind ceiling only; every dispatch is also constrained by shared stage and task requests. */
export function stageCallLimit(session: ForwardRuntimeBudgetSession, kind: ForwardRuntimeCallKind, stageId = session.stageId): number {
  const policy = boundPolicy(session);
  if (kind === "scientific_repair") return stageScientificRepairLimit(session, stageId);
  if (kind === "author") return policy?.limits.author ?? 1;
  const limitKey = ({ format_repair: "formatRepairs", transport_retry: "transportRetries",
    artifact_access: "artifactAccess", continuation: "continuations" } as const)[kind];
  const configured = count(session.limits[limitKey], limitKey);
  if (kind === "artifact_access" && stageId === "evidence_synthesis" && hasFlowHardeningPolicy(session) && configured >= 2)
    return FLOW_HARDENING_POLICY.synthesisMaterialAccess;
  const base = policy ? Math.min(configured, policy.limits[limitKey]) : configured;
  return base + (kind === "format_repair" ? maintenanceAllowance(session, kind, stageId) : 0);
}

/** A reserved/dispatched report generation remains charged through failure, unknown outcome and recovery. */
export function finalReportReservationConsumed(session: ForwardRuntimeBudgetSession): boolean {
  const policy = boundPolicy(session);
  if (!policy) return false;
  const finalStage = session.stages[policy.finalReport.stageId];
  return (finalStage && count(finalStage.calls.author, "final_report.author") > 0)
    || session.attempts.some(attempt => attempt.stageId === policy.finalReport.stageId && attempt.kind === "author");
}

/** Remaining task capacity for this purpose, including the first-report reservation inside the total cap. */
export function remainingTaskRequests(session: ForwardRuntimeBudgetSession, stageId = session.stageId,
  kind: ForwardRuntimeCallKind = session.nextCallKind ?? "author"): number {
  const policy = boundPolicy(session), configured = count(session.limits.taskRequests, "taskRequests");
  const total = count(session.totalRequests, "totalRequests");
  if (!policy) return Math.max(0, configured - total);
  const totalLimit = Math.min(configured, policy.limits.taskRequests);
  const shared = Math.max(0, totalLimit - total);
  const reserved = finalReportReservationConsumed(session) ? 0 : policy.finalReport.reservedInitialRequests;
  if (stageId === policy.finalReport.stageId) return Math.max(0, shared - (kind === "author" ? 0 : reserved));
  const finalUsed = count(session.stages[policy.finalReport.stageId]?.requests ?? 0, "final_report.requests");
  const nonFinalUsed = Math.max(0, total - finalUsed);
  const nonFinalLimit = Math.max(0, Math.min(policy.finalReport.nonFinalTaskRequests,
    totalLimit - policy.finalReport.reservedInitialRequests));
  return Math.max(0, Math.min(shared - reserved, nonFinalLimit - nonFinalUsed));
}

/** Shared capacity is not the sum of sub-budgets, nor a promise that every allowed repair can be used. */
export function remainingStageRequests(session: ForwardRuntimeBudgetSession, stageId = session.stageId,
  kind: ForwardRuntimeCallKind = session.nextCallKind ?? "author"): number {
  const limit = stageRequestLimit(session, stageId, kind);
  const stage = session.stages[stageId];
  if (!stage) throw new TypeError(`No bound request ledger for stage: ${stageId}.`);
  return Math.min(remainingTaskRequests(session, stageId, kind), Math.max(0, limit - count(stage.requests, `${stageId}.requests`)));
}
