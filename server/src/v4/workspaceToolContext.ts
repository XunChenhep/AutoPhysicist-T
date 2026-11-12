import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { effectiveManualProvider, fingerprintForSession, stageContract, subjectForSession } from "./contract.js";
import { manualResearchProtocol } from "./manualResearchProtocol.js";
import { V4OperatorActionRequired } from "./manualResearchPolicy.js";
import { researchContextReadingHistory } from "./researchContext.js";
import { hasForwardRuntimePolicy, remainingTaskRequests, stageCallLimit } from "./forwardRuntimePolicy.js";
import type { V4Artifact, V4PendingWorkspaceTool, V4ProviderRequest, V4Session, V4WorkspaceRetrievalBudget } from "./types.js";
import { validSessionRetrievalBudget } from "./workspaceRetrievalBudget.js";
import { createFullTextResourceRecords } from "./fullTextResources.js";
import { FULL_TEXT_READING_VERSION } from "./fullTextReading.js";
import type { V4BlobRef } from "./blobStore.js";
import { stageContinuationSource } from "./stageContinuationSource.js";
import { hasStageContinuityPolicy } from "./stageContinuityPolicy.js";
import { providerInputAdmissionForAttempt } from "./providerInputAdmission.js";
import { programAmendmentPolicyForAttempt } from "./programAmendmentPolicy.js";
import { dataSupplyPolicyForAttempt } from "./dataSupplyPolicy.js";
import { createDataSupplyResourceRecords } from "./dataSupplyResources.js";

// Match controller admission exactly, including locale-aware key ordering rather than execution-package canonicalization.
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object")
    return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(",")}}`;
  return JSON.stringify(value) ?? "null";
}
const digest = (value: unknown) => createHash("sha256").update(canonical(value)).digest("hex");

type Records = Array<{ requestId: string; content: Record<string, unknown> }>;
function appendProjectedRecord(future: V4Session, item: Records[number]): V4Artifact {
  const content = { schemaVersion: "v4-external-evidence-v1", admission: "engine_observed",
    sourceInputFingerprint: fingerprintForSession(future), record: item.content };
  const artifact: V4Artifact = { id: `external:${digest(item.requestId)}`, stageId: future.stageId, kind: "external_evidence", content,
    sha256: digest(content), author: "local_mechanical" };
  future.artifacts.push(artifact); return artifact;
}
function projectedContinuation(session: V4Session, pending: V4PendingWorkspaceTool, records: Records): V4Session {
  if (session.stageProtocolId !== manualResearchProtocol.id || session.stageId !== pending.stageId
    || !isDeepStrictEqual(session.pendingWorkspaceTool, pending)) throw new Error("Continuation context requires the exact current manual workspace tool binding.");
  if (!Array.isArray(records) || !records.length || records.some(item => !item || typeof item.requestId !== "string"
    || !item.requestId.trim() || item.requestId.length > 160 || !item.content || typeof item.content !== "object" || Array.isArray(item.content))
    || new Set(records.map(item => item.requestId)).size !== records.length) throw new Error("Continuation context requires the complete unique receipt record inventory.");
  const future = structuredClone(session), copies = structuredClone(records);
  const ids = copies.map(item => `external:${digest(item.requestId)}`);
  const previous = new Map(future.artifacts.filter(item => ids.includes(item.id)).map(item => [item.id, item]));
  // Reconstruct the complete ordered admission, including an already-admitted prefix after a crash.
  // Existing records must remain byte/identity equivalent; no stale evidence is overwritten in the projection.
  future.artifacts = future.artifacts.filter(item => !previous.has(item.id));
  for (const [index, item] of copies.entries()) {
    const artifact = appendProjectedRecord(future, item);
    if (previous.has(artifact.id) && !isDeepStrictEqual(previous.get(artifact.id), artifact))
      throw new Error("Continuation context conflicts with an already-admitted immutable receipt or its sequential input binding.");
    if (artifact.id !== ids[index]) throw new Error("Projected receipt identity changed.");
  }
  delete future.pendingWorkspaceTool;
  future.activeAttemptId = null;
  future.nextCallKind = "artifact_access";
  future.repairIssues = [];
  if (hasStageContinuityPolicy(future) || dataSupplyPolicyForAttempt(future)) {
    const source = future.attempts.find(attempt => attempt.id === pending.attemptId);
    const binding = copies[0].content.workspaceToolBinding as { outcome?: string } | undefined;
    if (source?.status === "tool_requested" && binding?.outcome) {
      const outcome = binding.outcome as NonNullable<typeof source.workspaceToolCompletion>["outcome"];
      source.workspaceToolCompletion = { outcome, receiptArtifactIds: ids, completedAt: source.startedAt,
        payloadSha256: digest({ attemptId: pending.attemptId, responseSha256: pending.responseSha256, receiptArtifactIds: ids, outcome }) };
    } // Missing history grants no continuity proof; the ordinary conservative preflight still applies.
  }
  for (const group of createDataSupplyResourceRecords(future)) for (const item of [group.index, ...group.resources]) {
    const existing = future.artifacts.find(artifact => artifact.id === item.artifactId);
    if (existing) {
      if (existing.author !== "local_mechanical" || existing.content.admission !== "engine_observed" || !isDeepStrictEqual(existing.content.record, item.record))
        throw new Error("Data supply continuation conflicts with an existing immutable descriptor.");
    } else appendProjectedRecord(future, { requestId: item.requestId, content: item.record });
  }
  return future;
}
function continuationRequest(future: V4Session, pending: V4PendingWorkspaceTool, retrievalBudget?: V4WorkspaceRetrievalBudget): V4ProviderRequest {
  if (!validSessionRetrievalBudget(retrievalBudget, future)) throw new TypeError("Continuation preview requires the actual post-claim retrieval budget.");
  const provider = effectiveManualProvider(future);
  const inputPolicy = providerInputAdmissionForAttempt(future, { id: `${pending.attemptId}:context-preflight` });
  const programAmendmentPolicy = programAmendmentPolicyForAttempt(future, { id: `${pending.attemptId}:context-preflight` });
  const dataSupplyPolicy = dataSupplyPolicyForAttempt(future);
  const request: V4ProviderRequest = { stageProtocolId: future.stageProtocolId, sessionId: future.id,
    ...(inputPolicy ? { providerInputAdmissionPolicy: inputPolicy } : {}),
    ...(programAmendmentPolicy ? { programAmendmentPolicy } : {}),
    ...(dataSupplyPolicy ? { dataSupplyPolicy } : {}),
    ...Object.fromEntries(["sourceAssessmentPolicy", "literatureAssessmentPolicy", "ideaAssessmentPolicy", "dataDerivationAssessmentPolicy", "dataSourceDiscoveryPolicy", "retrievalIncrementPolicy"].flatMap(key => {
      const value = future[key as keyof V4Session]; return value ? [[key, structuredClone(value)]] : [];
    })),
    ...(retrievalBudget ? { workspaceRetrievalBudget: structuredClone(retrievalBudget) } : {}),
    // Match the controller's actual context policy. Omitting the binding drops
    // current instructions/adverse authorities; omitting accepted read history
    // can instead reinsert archived metadata. Neither is an accurate preflight.
    ...(future.forwardRuntimePolicy ? { forwardRuntimePolicy: { ...future.forwardRuntimePolicy } } : {}),
    ...(future.contextRecoveryPolicy ? { contextRecoveryPolicy: { ...future.contextRecoveryPolicy } } : {}),
    ...(future.flowHardeningPolicy ? { flowHardeningPolicy: { ...future.flowHardeningPolicy } } : {}),
    ...(future.contextEconomyPolicy ? { contextEconomyPolicy: { ...future.contextEconomyPolicy } } : {}),
    ...(future.contributionEvidencePolicy ? { contributionEvidencePolicy: { ...future.contributionEvidencePolicy } } : {}),
    ...(future.contextAdmissionPolicy ? { contextAdmissionPolicy: { ...future.contextAdmissionPolicy }, contextRiskProbeUsed: future.attempts.some(a =>
      a.stageId === future.stageId && a.preparedInput?.contextAdmission?.mode === "bounded_risk_probe") } : {}),
    ...(future.responseRecoveryPolicy ? { responseRecoveryPolicy: { ...future.responseRecoveryPolicy } } : {}),
    ...(future.stageContinuityPolicy ? { stageContinuityPolicy: { ...future.stageContinuityPolicy } } : {}),
    ...(future.evidenceIntegrityPolicy ? { evidenceIntegrityPolicy: { ...future.evidenceIntegrityPolicy } } : {}),
    ...(future.contextRecoveryLimit ? { contextRecoveryLimit: { ...future.contextRecoveryLimit } } : {}),
    remainingReadingBudget: { requests: Math.min(hasForwardRuntimePolicy(future) ? remainingTaskRequests(future, future.stageId, "artifact_access") : future.limits.taskRequests - future.totalRequests,
      future.limits.stageRequests - future.stages[future.stageId].requests), artifactAccess: stageCallLimit(future, "artifact_access") - future.stages[future.stageId].calls.artifact_access },
    ...(future.forwardCompletion ? { forwardCompletion: structuredClone(future.forwardCompletion) } : {}),
    contextReadingHistory: researchContextReadingHistory(future),
    attemptId: `${pending.attemptId}:context-preflight`, stageId: future.stageId, kind: "artifact_access", modelId: provider?.modelId ?? "",
    inputFingerprint: fingerprintForSession(future), subject: subjectForSession(future), artifacts: future.artifacts,
    requiredArtifactKinds: stageContract(future.stageId).requiredArtifactKinds, repairIssues: [], signal: new AbortController().signal,
    ...(provider ? { manualProvider: structuredClone(provider) } : {}) };
  const continuation = stageContinuationSource(future, { id: request.attemptId, stageId: request.stageId,
    kind: request.kind, modelId: request.modelId, inputFingerprint: request.inputFingerprint, subject: request.subject } as import("./types.js").V4Attempt);
  return { ...request, ...(continuation ? { stageContinuation: continuation } : {}) };
}
/** Pure capacity preflight, not receipt validation, evidence admission, a call reservation or a trust-granting API. */
export function checkWorkspaceToolContinuationContext(session: V4Session, pending: V4PendingWorkspaceTool,
  records: Records, retrievalBudget?: V4WorkspaceRetrievalBudget): { fits: true; inputBytes: number } | { fits: false; reason: string } {
  const request = continuationRequest(projectedContinuation(session, pending, records), pending, retrievalBudget);
  try {
    return { fits: true, inputBytes: manualResearchProtocol.prepare(request).inputBytes };
  } catch (error) {
    // The same exception class also denotes unrelated operator actions (for example execution approval).
    if (error instanceof V4OperatorActionRequired && (error.message.startsWith("Complete request needs ") || error.message.startsWith("Context capacity recovery"))) return { fits: false, reason: error.message };
    throw error;
  }
}

/** The optional economy route must prove the actual resource reading path, not merely a smaller fallback verdict. */
export function checkWorkspaceFullTextReadingRoute(input: { session: V4Session; pending: V4PendingWorkspaceTool;
  records: Records; storedOutcome: unknown; claimId: string; blobRef: V4BlobRef; retrievalBudget?: V4WorkspaceRetrievalBudget }): boolean {
  const { pending } = input, future = projectedContinuation(input.session, pending, input.records);
  if (pending.tool !== "arxiv_full_text" || input.records.length !== 1) throw new Error("Reading-route preview requires one exact full-text completion root.");
  const attempts = future.attempts.filter(attempt => attempt.id === pending.attemptId);
  if (attempts.length !== 1 || attempts[0].status !== "tool_requested") throw new Error("Reading-route preview has no exact pending source attempt.");
  const receiptArtifactIds = input.records.map(item => `external:${digest(item.requestId)}`), outcome = "completed" as const;
  attempts[0].workspaceToolCompletion = { outcome, receiptArtifactIds, completedAt: attempts[0].startedAt,
    payloadSha256: digest({ attemptId: pending.attemptId, responseSha256: pending.responseSha256, receiptArtifactIds, outcome }) };
  const resources = createFullTextResourceRecords({ session: future, storedOutcome: input.storedOutcome, claimId: input.claimId, blobRef: input.blobRef });
  for (const resource of [resources.index, ...resources.resources]) appendProjectedRecord(future, { requestId: resource.requestId, content: resource.record });
  const request = continuationRequest(future, pending, input.retrievalBudget);
  return manualResearchProtocol.prepare(request).responseTemplate.templateKind === FULL_TEXT_READING_VERSION;
}
