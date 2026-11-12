/** Synthetic exact direct-retrieval closure; injected local transport only, never network or model calls. */
import { randomUUID } from "node:crypto";
import { fixedManualProvider } from "../../../shared/model-capacity.mjs";
import { V4_DEFINITION_SHA256, V4_POLICY, V4_STAGE_IDS, manualProviderHash } from "../../src/v4/contract.js";
import { manualResearchProtocol } from "../../src/v4/manualResearchProtocol.js";
import { MANUAL_RESEARCH_LIMITS } from "../../src/v4/manualResearchPolicy.js";
import { FORWARD_RUNTIME_POLICY_BINDING } from "../../src/v4/forwardRuntimePolicy.js";
import { DATA_SUPPLY_BINDING } from "../../src/v4/dataSupplyPolicy.js";
import { DATA_DERIVATION_ASSESSMENT_BINDING } from "../../src/v4/dataDerivationAssessmentPolicy.js";
import { acquisitionHash } from "../../src/v4/acquisitionHttp.js";
import { workspaceToolReceiptBinding } from "../../src/v4/workspaceToolRequests.js";
import { createDataSupplyResourceRecords } from "../../src/v4/dataSupplyResources.js";
import { buildForkedSession } from "../../src/v4/forkedCheckpoint.js";
import type { V4Artifact, V4Session } from "../../src/v4/types.js";
import type { V4WorkspaceRetrievalClaim } from "../../src/v4/workspaceProjects.js";
import { fixture as fullTextFixture, engine, hash, rehash, scope } from "./v4FullTextResourceFixture.js";
import { providedResearchTestResult, researchFixtureArtifact as artifact, researchFixtureInitialArtifacts, researchFixtureRequest } from "./v4ResearchFixture.js";

function baseSession(): V4Session {
  const at = Date.now(), manualProvider = fixedManualProvider("synthetic-parent-primary-author"), limits = { ...MANUAL_RESEARCH_LIMITS, retryBackoffMs: 0 };
  return { schemaVersion: "autophysicist-v4-session-v1", engine: "v4-forward", mode: "simulation", id: `v4-${randomUUID()}`, revision: 0,
    definitionSha256: V4_DEFINITION_SHA256, workflowVersion: V4_POLICY.workflowVersion, artifactProtocolVersion: V4_POLICY.artifactProtocolVersion,
    budgetVersion: V4_POLICY.budgetVersion, forwardRuntimePolicy: { ...FORWARD_RUNTIME_POLICY_BINDING },
    dataSupplyPolicy: { ...DATA_SUPPLY_BINDING }, dataDerivationAssessmentPolicy: { ...DATA_DERIVATION_ASSESSMENT_BINDING },
    stageProtocolId: manualResearchProtocol.id, stageProtocolSha256: manualResearchProtocol.definitionSha256,
    manualProvider, manualProviderSha256: manualProviderHash(manualProvider), createdAt: at, lastObservedAt: at, deadlineAt: at + limits.taskMs,
    status: "ready", stageId: "reference_intake", stages: Object.fromEntries(V4_STAGE_IDS.map(id => [id, { status: "not_started", startedAt: null,
      requests: 0, calls: { author: 0, scientific_repair: 0, format_repair: 0, transport_retry: 0, artifact_access: 0, continuation: 0 }, acceptedArtifactIds: [], reason: null }])),
    limits, totalRequests: 0, usage: { status: "manual_external_usage_unknown", inputTokens: null, outputTokens: null, cost: null }, artifacts: [], attempts: [],
    activeAttemptId: null, activeCommandKey: null, commands: [], nextCallKind: "author", nextEligibleAt: at, repairIssues: [], terminal: null };
}

export async function parentPrimaryFixture(base?: V4Session) {
  const f = await fullTextFixture({ count: 2 });
  const parent = structuredClone(base ?? baseSession()), pending = structuredClone(f.storedOutcome.pending);
  const response = JSON.stringify({ tool: "arxiv_full_text", queries: pending.queries, reason: "Synthetic exact primary-resource acquisition only." });
  pending.responseSha256 = acquisitionHash(response);
  const binding = workspaceToolReceiptBinding(pending, "completed");
  const root = engine("external:synthetic-late-direct-root", { schemaVersion: "v4-workspace-tool-receipt-v1", category: "supporting_document",
    accessLevel: "supporting_material", workspaceToolBinding: binding, retrievalResult: structuredClone(f.storedOutcome.retrievalResult) }, pending.stageId);
  const originals = f.storedOutcome.retrievalResult.evidenceRecords.map((record, index) =>
    engine(`external:synthetic-parent-primary-${index + 1}`, { ...record, workspaceToolBinding: binding }, pending.stageId));
  const artifacts = researchFixtureInitialArtifacts();
  artifacts[0] = f.source;
  artifacts.splice(1, 0, artifact("reference_intake", { schemaVersion: "synthetic-reference-intake-v1", summary: "Synthetic source for parent-primary reuse." }));
  for (const stage of V4_STAGE_IDS.slice(V4_STAGE_IDS.indexOf("idea_generation"), V4_STAGE_IDS.indexOf("data_intake_validation"))) {
    const result = providedResearchTestResult(researchFixtureRequest(stage, artifacts));
    artifacts.push(...result.artifacts.map(item => artifact(item.kind, item.content, stage)));
  }
  const contract = f.contract;
  artifacts[artifacts.findIndex(item => item.id === contract.id)] = contract;
  artifacts.push(f.policy, root, ...originals);
  parent.revision++; parent.status = "ready"; parent.stageId = "data_auto_acquisition"; parent.artifacts = artifacts;
  const receiptArtifactIds = [root.id, ...originals.map(item => item.id)];
  parent.attempts = [{ id: pending.attemptId, commandKey: "synthetic-parent-tool-command", stageId: pending.stageId, kind: "artifact_access",
    modelId: parent.manualProvider!.modelId, ownerId: "synthetic-parent-author", ownerPid: 0, status: "tool_requested",
    inputFingerprint: pending.inputFingerprint, subject: { kind: "research_target", artifactId: "research_target_contract:research_contract_bundle" },
    startedAt: parent.createdAt, deadlineAt: parent.createdAt + parent.limits.requestMs, response, responseSha256: pending.responseSha256, error: null,
    workspaceToolCompletion: { outcome: "completed", receiptArtifactIds, completedAt: parent.createdAt,
      payloadSha256: hash({ attemptId: pending.attemptId, responseSha256: pending.responseSha256, receiptArtifactIds, outcome: "completed" }) } }];
  parent.totalRequests = 1;
  for (const stage of V4_STAGE_IDS.slice(0, V4_STAGE_IDS.indexOf("data_intake_validation"))) {
    parent.stages[stage].status = "accepted";
    parent.stages[stage].acceptedArtifactIds = artifacts.filter(item => item.stageId === stage && item.kind !== "external_evidence").map(item => item.id);
  }
  parent.stages.data_auto_acquisition.requests = 1; parent.stages.data_auto_acquisition.calls.artifact_access = 1;
  parent.stages.data_auto_acquisition.startedAt = parent.createdAt;
  const groups = createDataSupplyResourceRecords(parent);
  const descriptors = groups.flatMap(group => [group.index, ...group.resources]).map(item => engine(item.artifactId, item.record));
  parent.artifacts.push(...descriptors); parent.stageId = "data_intake_validation";
  const outcomeJson = JSON.stringify({ schemaVersion: "v4-workspace-tool-recorded-outcome-v1", pending, sourceScopeSha256: scope,
    outcome: "completed", retrievalResult: f.storedOutcome.retrievalResult });
  const claim: V4WorkspaceRetrievalClaim = { id: `tool:${acquisitionHash(`${pending.attemptId}\0${pending.responseSha256}`)}`, state: "recorded",
    receipt: { schemaVersion: "v4-blob-ref-v1", sha256: acquisitionHash(outcomeJson), byteLength: Buffer.byteLength(outcomeJson) },
    workspaceTool: pending, sourceScopeSha256: scope, checkpointFingerprint: pending.inputFingerprint };
  const child = buildForkedSession(parent, { expectedRevision: parent.revision, requestId: "synthetic-parent-primary-fork", fromStageId: "research_target_contract" }, parent.lastObservedAt + 1);
  const input = { expectedRevision: child.revision, requestId: "reuse-exact-parent-primary", sourceSessionId: parent.id, sourceRevision: parent.revision,
    sourceSnapshotSha256: child.forkedFrom!.sourceSnapshotSha256, sourceArtifactIds: originals.map(item => item.id) };
  return { parent, child, input, originals, root, receipts: [{ claim, outcomeJson }], descriptors, groups, contract, source: f.source, policy: f.policy,
    claim, outcomeJson, pending, injectedCalls: f.calls() };
}

export function rehashPrimaryArtifact(item: V4Artifact) { rehash(item); }
