import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { V4WorkspaceProject, V4WorkspaceRetrievalClaim } from "./workspaceProjects.js";
import { RETRIEVAL_INCREMENT_POLICY } from "./retrievalIncrementPolicy.js";

export const RETRIEVAL_INCREMENT_VERSION = "v4-retrieval-increments-v1";
export const MAXIMUM_RETRIEVAL_GRANTS = RETRIEVAL_INCREMENT_POLICY.maximumGrants;
export const MAXIMUM_RETRIEVAL_OPERATIONS_PER_GRANT = RETRIEVAL_INCREMENT_POLICY.maximumOperationsPerGrant;
export type RetrievalTool = "literature_search" | "arxiv_full_text";
export interface V4WorkspaceRetrievalGrant {
  schemaVersion: typeof RETRIEVAL_INCREMENT_VERSION;
  id: string; ownerSessionId: string; requestId: string; requestSha256: string;
  expectedRevision: number; expectedProjectRevision: number;
  operations: number; purpose: string; stageIds: string[]; tools: RetrievalTool[];
  grantedBy: { kind: "explicit_workspace_request"; requestId: string };
  grantedAt: number;
}
export interface RetrievalGrantInput {
  expectedRevision: number; expectedProjectRevision: number; requestId: string;
  operations: number; purpose: string; stageIds: string[]; tools: RetrievalTool[];
}
type LedgerProject = Pick<V4WorkspaceProject, "id" | "retrievalClaims" | "retrievalGrants">;
const plain = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const exactKeys = (value: Record<string, unknown>, keys: string) => Object.keys(value).sort().join() === keys;
const text = (value: unknown, limit: number): value is string => typeof value === "string" && value.length <= limit && Boolean(value.trim())
  && ![...value].some(character => { const code = character.charCodeAt(0); return code < 32 && ![9, 10, 13].includes(code) || code === 127; });
const nonnegativeInteger = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;
const projectId = (value: unknown): value is string => typeof value === "string" && /^v4-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const grantId = (owner: string, requestId: string) => `grant:${sha(`${owner}\0${requestId}`)}`;

/** Scope is the intersection with the machine policy's two explicit stage/tool pairs. */
export function retrievalIncrementScopeAllowed(stageId: string, tool: string): boolean {
  return RETRIEVAL_INCREMENT_POLICY.allowedScopes.some(scope => scope.stageId === stageId && scope.tool === tool);
}
export function validRetrievalIncrementScope(stageIds: unknown, tools: unknown): stageIds is string[] {
  return Array.isArray(stageIds) && stageIds.length > 0 && stageIds.length <= 2 && new Set(stageIds).size === stageIds.length
    && Array.isArray(tools) && tools.length > 0 && tools.length <= 2 && new Set(tools).size === tools.length
    && stageIds.every(stage => typeof stage === "string" && tools.some(tool => typeof tool === "string" && retrievalIncrementScopeAllowed(stage, tool)))
    && tools.every(tool => typeof tool === "string" && stageIds.some(stage => typeof stage === "string" && retrievalIncrementScopeAllowed(stage, tool)));
}
function validInput(value: unknown): value is RetrievalGrantInput {
  return plain(value) && exactKeys(value, "expectedProjectRevision,expectedRevision,operations,purpose,requestId,stageIds,tools")
    && nonnegativeInteger(value.expectedRevision) && nonnegativeInteger(value.expectedProjectRevision)
    && text(value.requestId, 160) && text(value.purpose, 4000)
    && Number.isSafeInteger(value.operations) && Number(value.operations) >= 1 && Number(value.operations) <= MAXIMUM_RETRIEVAL_OPERATIONS_PER_GRANT
    && validRetrievalIncrementScope(value.stageIds, value.tools);
}
function grantInput(value: RetrievalGrantInput): RetrievalGrantInput {
  return { expectedRevision: value.expectedRevision, expectedProjectRevision: value.expectedProjectRevision, requestId: value.requestId,
    operations: value.operations, purpose: value.purpose, stageIds: [...value.stageIds], tools: [...value.tools] };
}
export function validRetrievalGrant(value: unknown): value is V4WorkspaceRetrievalGrant {
  if (!plain(value) || !exactKeys(value, "expectedProjectRevision,expectedRevision,grantedAt,grantedBy,id,operations,ownerSessionId,purpose,requestId,requestSha256,schemaVersion,stageIds,tools")
    || value.schemaVersion !== RETRIEVAL_INCREMENT_VERSION || !projectId(value.ownerSessionId) || !nonnegativeInteger(value.grantedAt)
    || !plain(value.grantedBy) || !exactKeys(value.grantedBy, "kind,requestId")
    || value.grantedBy.kind !== "explicit_workspace_request" || value.grantedBy.requestId !== value.requestId) return false;
  const input = { expectedRevision: value.expectedRevision, expectedProjectRevision: value.expectedProjectRevision, requestId: value.requestId,
    operations: value.operations, purpose: value.purpose, stageIds: value.stageIds, tools: value.tools };
  return validInput(input) && value.id === grantId(value.ownerSessionId, input.requestId)
    && value.requestSha256 === sha(JSON.stringify(grantInput(input)));
}
/** Pure construction only. The runtime separately requires an eligible idle, explicitly opted-in session. */
export function buildRetrievalGrant(project: V4WorkspaceProject, session: { id: string; revision: number }, input: unknown, now: number): V4WorkspaceRetrievalGrant | null {
  if (!validInput(input) || !projectId(session.id) || session.id !== project.id || !nonnegativeInteger(session.revision) || !nonnegativeInteger(now))
    throw new TypeError("A complete explicit retrieval grant with bounded operations, purpose, exact revisions and supported stage/tool scope is required.");
  const body = grantInput(input), requestSha256 = sha(JSON.stringify(body)), id = grantId(project.id, body.requestId);
  const existing = project.retrievalGrants?.find(grant => grant.id === id);
  if (existing) {
    if (!validRetrievalGrant(existing) || existing.requestSha256 !== requestSha256)
      throw new TypeError("The retrieval grant request identity already binds a different immutable request.");
    return null;
  }
  if (body.expectedRevision !== session.revision || body.expectedProjectRevision !== project.revision)
    throw new TypeError("Retrieval grant revisions changed; refresh before submitting a new explicit grant.");
  if ((project.retrievalGrants?.length ?? 0) >= MAXIMUM_RETRIEVAL_GRANTS)
    throw new TypeError("The bounded retrieval grant ledger is full; no allowance was renewed.");
  return { schemaVersion: RETRIEVAL_INCREMENT_VERSION, id, ownerSessionId: project.id, ...body, requestSha256,
    grantedBy: { kind: "explicit_workspace_request", requestId: body.requestId }, grantedAt: now };
}
export function grantAllowsRetrieval(grant: Pick<V4WorkspaceRetrievalGrant, "stageIds" | "tools">, stageId: string, tool: string): boolean {
  return retrievalIncrementScopeAllowed(stageId, tool) && grant.stageIds.includes(stageId) && grant.tools.includes(tool as RetrievalTool);
}
export function validateRetrievalLedger(project: LedgerProject): void {
  const grants = project.retrievalGrants ?? [], claims = project.retrievalClaims ?? [];
  if (!Array.isArray(grants) || grants.length > MAXIMUM_RETRIEVAL_GRANTS || grants.some(grant => !validRetrievalGrant(grant))
    || new Set(grants.map(grant => grant.id)).size !== grants.length)
    throw new TypeError("Retrieval grants must form a bounded immutable ledger of explicit requests.");
  if (claims.filter(claim => claim.grantId === undefined).length > RETRIEVAL_INCREMENT_POLICY.baseOperations)
    throw new TypeError("The original four retrieval operations remain bounded and cannot be reset or expanded by an increment.");
  for (const claim of claims) if (claim.grantId !== undefined) {
    const grant = grants.find(item => item.id === claim.grantId);
    if (!grant || !claim.workspaceTool || !grantAllowsRetrieval(grant, claim.workspaceTool.stageId, claim.workspaceTool.tool))
      throw new TypeError("A retrieval claim must bind one existing grant and its exact permitted stage/tool scope.");
  }
  for (const grant of grants) if (claims.filter(claim => claim.grantId === grant.id).length > grant.operations)
    throw new TypeError("Retrieval claims exceed their explicit incremental grant; failed and uncertain outcomes remain charged.");
}
/** Used on every journal transition. Imported creation history is validated but never becomes spendable. */
export function preserveRetrievalLedger(previous: (LedgerProject & { revision: number }) | null, next: LedgerProject): void {
  if (!previous) return;
  const before = previous.retrievalGrants ?? [], after = next.retrievalGrants ?? [];
  for (const [index, grant] of before.entries()) if (!isDeepStrictEqual(after[index], grant))
    throw new Error("Retrieval grant identity, order, ownership, scope and amount are immutable.");
  for (const grant of after.slice(before.length)) if (grant.ownerSessionId !== previous.id || grant.expectedProjectRevision !== previous.revision)
    throw new Error("A new retrieval grant belongs only to the exact receiving project revision; inherited grants are history.");
  for (const claim of (next.retrievalClaims ?? []).slice(previous.retrievalClaims?.length ?? 0)) if (claim.grantId !== undefined
    && after.find(grant => grant.id === claim.grantId)?.ownerSessionId !== previous.id)
    throw new Error("An inherited retrieval grant cannot fund a new operation in this branch.");
}
/** Original allowance is consumed first. A grant selects funding only; it cannot confer tool permission. */
export function selectRetrievalFunding(project: LedgerProject, stageId: string, tool: string): { grantId?: string } | null {
  validateRetrievalLedger(project);
  if ((project.retrievalClaims ?? []).filter(claim => claim.grantId === undefined).length < RETRIEVAL_INCREMENT_POLICY.baseOperations) return {};
  const grant = project.retrievalGrants?.find(item => item.ownerSessionId === project.id && grantAllowsRetrieval(item, stageId, tool)
    && (project.retrievalClaims ?? []).filter(claim => claim.grantId === item.id).length < item.operations);
  return grant ? { grantId: grant.id } : null;
}

export function originalRetrievalClaims(claims: readonly V4WorkspaceRetrievalClaim[]): number {
  return claims.filter(claim => claim.grantId === undefined).length;
}
