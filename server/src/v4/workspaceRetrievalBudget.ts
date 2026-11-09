import type { V4ProviderRequest, V4WorkspaceRetrievalBudget } from "./types.js";
import type { V4WorkspaceProject } from "./workspaceProjects.js";
import { isDeepStrictEqual } from "node:util";
import { RETRIEVAL_INCREMENT_BINDING } from "./retrievalIncrementPolicy.js";
import { hasDataSourceDiscoveryPolicy } from "./dataSourceDiscoveryPolicy.js";
import { MAXIMUM_RETRIEVAL_GRANTS, MAXIMUM_RETRIEVAL_OPERATIONS_PER_GRANT,
  grantAllowsRetrieval, originalRetrievalClaims, validRetrievalIncrementScope, validateRetrievalLedger } from "./retrievalIncrementLedger.js";

/** Existing shared task ceiling; the snapshot reports usage and never grants permission. */
export const WORKSPACE_RETRIEVAL_LIMIT = 4;

export function workspaceRetrievalBudget(used: number): V4WorkspaceRetrievalBudget {
  if (!Number.isSafeInteger(used) || used < 0 || used > WORKSPACE_RETRIEVAL_LIMIT)
    throw new TypeError("Workspace retrieval usage must match the bounded durable claim inventory.");
  return { limit: WORKSPACE_RETRIEVAL_LIMIT, used, remaining: WORKSPACE_RETRIEVAL_LIMIT - used };
}

export function validWorkspaceRetrievalBudget(value: unknown): value is V4WorkspaceRetrievalBudget {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const row = value as Record<string, unknown>;
  return ["limit,remaining,used", "increments,limit,remaining,used"].includes(Object.keys(row).sort().join()) && row.limit === WORKSPACE_RETRIEVAL_LIMIT
    && Number.isSafeInteger(row.used) && Number(row.used) >= 0 && Number(row.used) <= WORKSPACE_RETRIEVAL_LIMIT
    && row.remaining === WORKSPACE_RETRIEVAL_LIMIT - Number(row.used)
    && (!Object.hasOwn(row, "increments") || validIncrementSnapshot(row.increments));
}

/** A well-formed snapshot still belongs only to its exact session or recorded direct-parent attempt. */
export function validSessionRetrievalBudget(value: unknown, session: { id: string; retrievalIncrementPolicy?: unknown;
  linkedContinuation?: { sourceSessionId: string; inheritedAttemptCount: number } }, attemptIndex?: number): boolean {
  if (attemptIndex !== undefined && (!Number.isSafeInteger(attemptIndex) || attemptIndex < 0)) return false;
  if (value === undefined) return true;
  if (!validWorkspaceRetrievalBudget(value)) return false;
  if (!value.increments) return true;
  const historical = attemptIndex !== undefined && session.linkedContinuation && attemptIndex < session.linkedContinuation.inheritedAttemptCount;
  const owner = historical ? session.linkedContinuation!.sourceSessionId : session.id;
  return value.increments.projectId === owner && isDeepStrictEqual(value.increments.policy, session.retrievalIncrementPolicy);
}

function validIncrementSnapshot(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const row = value as Record<string, unknown>;
  const projectId = (id: unknown) => typeof id === "string" && /^v4-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
  if (Object.keys(row).sort().join() !== "grants,policy,projectId" || !isDeepStrictEqual(row.policy, RETRIEVAL_INCREMENT_BINDING) || !projectId(row.projectId)
    || !Array.isArray(row.grants) || !row.grants.length || row.grants.length > MAXIMUM_RETRIEVAL_GRANTS) return false;
  const ids = new Set<string>();
  return row.grants.every(item => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return false;
    const grant = item as Record<string, unknown>;
    if (Object.keys(grant).sort().join() !== "id,operations,ownerSessionId,purpose,remaining,spendable,stageIds,tools,used"
      || typeof grant.id !== "string" || !/^grant:[a-f0-9]{64}$/.test(grant.id) || ids.has(grant.id) || !projectId(grant.ownerSessionId)
      || typeof grant.purpose !== "string" || !grant.purpose.trim() || grant.purpose.length > 4000
      || [...grant.purpose].some(character => { const code = character.charCodeAt(0); return code < 32 && ![9, 10, 13].includes(code) || code === 127; })
      || !Number.isSafeInteger(grant.operations) || Number(grant.operations) < 1 || Number(grant.operations) > MAXIMUM_RETRIEVAL_OPERATIONS_PER_GRANT
      || !Number.isSafeInteger(grant.used) || Number(grant.used) < 0 || Number(grant.used) > Number(grant.operations)
      || grant.remaining !== Number(grant.operations) - Number(grant.used) || grant.spendable !== (grant.ownerSessionId === row.projectId)
      || !validRetrievalIncrementScope(grant.stageIds, grant.tools)) return false;
    ids.add(grant.id); return true;
  });
}

/** Read-only snapshot; inherited unspent grants remain visible but cannot fund this project's requests. */
export function projectWorkspaceRetrievalBudget(project: Pick<V4WorkspaceProject, "id" | "retrievalClaims" | "retrievalGrants">): V4WorkspaceRetrievalBudget {
  validateRetrievalLedger(project);
  const claims = project.retrievalClaims ?? [], budget = workspaceRetrievalBudget(originalRetrievalClaims(claims));
  if (!project.retrievalGrants?.length) return budget;
  budget.increments = { policy: structuredClone(RETRIEVAL_INCREMENT_BINDING), projectId: project.id, grants: project.retrievalGrants.map(grant => {
    const used = claims.filter(claim => claim.grantId === grant.id).length;
    return { id: grant.id, ownerSessionId: grant.ownerSessionId, operations: grant.operations, purpose: grant.purpose,
      stageIds: [...grant.stageIds], tools: [...grant.tools], used, remaining: grant.operations - used, spendable: grant.ownerSessionId === project.id };
  }) };
  return budget;
}

/** No snapshot retains legacy behavior; a snapshot never grants the independent workspace-tool capability. */
export function workspaceRetrievalRemaining(budget: V4WorkspaceRetrievalBudget | undefined, stageId: string, tool: string): number {
  if (budget === undefined) return WORKSPACE_RETRIEVAL_LIMIT;
  if (!validWorkspaceRetrievalBudget(budget)) throw new TypeError("Invalid frozen workspace retrieval budget.");
  return budget.remaining + (budget.increments?.grants ?? []).filter(grant => grant.spendable && grantAllowsRetrieval(grant, stageId, tool))
    .reduce((remaining, grant) => remaining + grant.remaining, 0);
}

export function workspaceRetrievalBudgetFields(request: Pick<V4ProviderRequest, "workspaceRetrievalBudget">): { workspaceRetrievalBudget?: V4WorkspaceRetrievalBudget } {
  if (request.workspaceRetrievalBudget === undefined) return {};
  if (!validWorkspaceRetrievalBudget(request.workspaceRetrievalBudget)) throw new TypeError("Invalid frozen workspace retrieval budget.");
  return { workspaceRetrievalBudget: structuredClone(request.workspaceRetrievalBudget) };
}

/** toolOffered=false selects the no-capability wording; every caller attaching no workspace tool guide passes it. */
export function workspaceRetrievalBudgetInstructions(request: Pick<V4ProviderRequest, "workspaceRetrievalBudget"> & Partial<Pick<V4ProviderRequest, "stageId" | "dataSourceDiscoveryPolicy">>, toolOffered = true): string[] {
  const fields = workspaceRetrievalBudgetFields(request);
  if (!fields.workspaceRetrievalBudget) return [];
  const unfundedDiscovery = toolOffered && request.stageId === "data_contract" && hasDataSourceDiscoveryPolicy(request);
  if (fields.workspaceRetrievalBudget.increments) {
    const budget = fields.workspaceRetrievalBudget;
    const stageAvailable = request.stageId === undefined ? budget.remaining + budget.increments!.grants.filter(grant => grant.spendable).reduce((sum, grant) => sum + grant.remaining, 0)
      : Math.max(workspaceRetrievalRemaining(budget, request.stageId, "literature_search"), workspaceRetrievalRemaining(budget, request.stageId, "arxiv_full_text"));
    return [`TASK RETRIEVAL BUDGET: ${JSON.stringify(budget)}. The top-level limit/used/remaining preserve the original four-operation allowance. Explicit increments are a separate immutable ledger; only grants marked spendable and matching BOTH this stage and the requested tool can fund another operation. Imported grants are historical snapshots, never new branch allowance. All durable claims, including failed, cancelled or uncertain outcomes, remain charged; recovery and forks never renew an increment. Funding grants no tool permission, API call or material-reading allowance. ${stageAvailable === 0
      ? unfundedDiscovery ? "No retrieval operation is funded for this stage. When the offered discovery capability permits it, express the exact unresolved discovery intent; it remains pending without HTTP dispatch until an explicit eligible grant is recorded. All existing evidence is preserved."
        : "No retrieval operation is funded for this stage. Preserve existing evidence and the unresolved access need until an explicit eligible grant is recorded."
      : toolOffered ? "One dispatched tool batch consumes exactly one claim regardless of query count or outcome. Only tools explicitly offered in this request may be requested; ownership, scope, permission and available operations are checked again before dispatch."
      : "This request offers no workspace-tool capability. Use existing evidence and state any remaining access gap."}`];
  }
  return [`TASK RETRIEVAL BUDGET: ${JSON.stringify(fields.workspaceRetrievalBudget)}. This snapshot counts durable task retrieval claims, including failed or uncertain outcomes; it is separate from API/material-reading allowances, grants no tool permission and never resets on reading or recovery. ${request.workspaceRetrievalBudget!.remaining === 0
    ? unfundedDiscovery ? "The original retrieval allowance is exhausted. When the offered discovery capability permits it, express the exact unresolved discovery intent; it remains pending without HTTP dispatch until an explicit eligible increment is granted. Preserve all existing evidence."
      : "The task retrieval allowance is exhausted; no new retrieval tool is offered. Use existing evidence and state any remaining access gap."
    : toolOffered
    ? "One dispatched tool batch consumes exactly one claim, whatever its query count or outcome, and an ordinary scientific answer consumes none. Only tools explicitly offered in this request may be requested; runtime permission and remaining claims are checked again before dispatch."
    : "This request offers no workspace-tool capability. Use existing evidence and state any remaining access gap."}`];
}

/** Provider preparation uses pre-reservation stage facts, separate from task retrieval claims. */
export function remainingReadingBudgetInstructions(request: Pick<V4ProviderRequest, "remainingReadingBudget">): string[] {
  const budget = request.remainingReadingBudget;
  return budget ? [`REMAINING READING BUDGET: ${JSON.stringify({ requests: budget.requests, artifactAccess: budget.artifactAccess })}. These are the remaining shared stage request/material allowances before this request's reservation, not additional pools or the separate task retrieval allowance.`] : [];
}

type ToolReadingRequest = Pick<V4ProviderRequest, "kind" | "stageId" | "remainingReadingBudget">;

/** Pure upper bound after an API-authored tool response, never a reservation or permission. */
export function toolFollowupReadingBudget(request: ToolReadingRequest) {
  const budget = request.remainingReadingBudget;
  if (!budget) return null;
  if (![budget.requests, budget.artifactAccess].every(value => Number.isSafeInteger(value) && value >= 0))
    throw new TypeError("Tool reading guidance requires exact nonnegative pre-reservation budgets.");
  const requestsAfterCurrent = Math.max(0, budget.requests - 1);
  const materialAccessAfterCurrent = Math.max(0, budget.artifactAccess - (request.kind === "artifact_access" ? 1 : 0));
  const followupCalls = Math.min(requestsAfterCurrent, materialAccessAfterCurrent);
  return { requestsAfterCurrent, materialAccessAfterCurrent, followupCalls,
    finalJudgmentCalls: Math.min(1, followupCalls), additionalReadingBatches: Math.max(0, followupCalls - 1) };
}

/** Called only where a tool response is followed by same-stage scientific reading/assessment. */
export function toolFollowupReadingBudgetInstructions(request: ToolReadingRequest): string[] {
  const budget = toolFollowupReadingBudget(request);
  if (!budget) return ["No exact post-tool reading budget was supplied. Do not infer reading capacity from the tool's identity count limit; a complete reading-plus-judgment path still requires the actual remaining stage/task allowances."];
  const shape = budget.followupCalls === 0
    ? "No subsequent scientific judgment fits the declared remaining calls. A tool response cannot promise a later API assessment; disclose the evidence gap in the current scientific response when appropriate."
    : budget.followupCalls === 1
      ? "Only one subsequent combined complete-evidence/final-judgment call fits; no extra reading-only batch is available. Direct full-text delivery in that same judgment call can still work if all required text and authorities fit its actual capacity; acquisition does not guarantee that fit."
      : `Reserve one follow-up call for the final scientific judgment; at most ${budget.additionalReadingBatches} additional complete-reading batch(es) can precede it. This is a ceiling, not a required number of calls or a guarantee that the complete papers and final context fit.`;
  return [`POST-TOOL CALL PLAN: ${JSON.stringify(budget)}. The current ${request.kind} request consumes one request slot${request.kind === "artifact_access" ? " and one material-access slot" : ", but not a material-access slot"}; the declared budget is before that reservation. ${shape} Every further API tool request, reading batch and final judgment competes for these same remaining artifact_access/stage/task slots; no child call, retrieval success or failure renews them.${request.stageId === "evidence_synthesis" ? " This arithmetic upper bound does not release or duplicate capacity protected by the existing SYNTHESIS JOINT BUDGET; preserve its lookup/assessment reservations." : ""}`];
}
