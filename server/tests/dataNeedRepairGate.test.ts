import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DATA_NEED_REPAIR_GATE, resolveDataNeedCheckContinuation } from "../../shared/data-need-routing.mjs";
import {
  OrchestratorService, isAcceptedCanonicalRepairSourceReviewStatus,
  preserveDataNeedRepairControl, promoteValidatedWorkflowFiles,
} from "../src/services/orchestrator.js";
import { CanonicalRepairNoChangeError } from "../src/services/repairReceiptPayload.js";
import { mergeMonotonicWorkflowCounters, normalizeWorkflow } from "../src/services/storage.js";
import type { ModelConfig, ResearchDataNeedCheckArtifact, ResearchIdea, ResearchRepairPacket,
  ResearchRepairReceipt, ResearchSession, ResearchWorkflowGenerationKind } from "../src/types.js";

const model = { id: "offline-dnc", label: "Offline DNC" } as ModelConfig;
type Internals = {
  recoverKnownWorkflowArtifactPaths(session: ResearchSession): Promise<boolean>;
  reconcileWorkflowRuntime(session: ResearchSession): Promise<ResearchSession>;
  continueFromDataNeedCheckRoutingDecision(session: ResearchSession, models: ModelConfig[], modelId: string,
    action?: "continue" | "rerun"): Promise<ResearchSession>;
  handlePendingValidationGateDecision(session: ResearchSession, models: ModelConfig[], modelId: string,
    command: string, explicit?: boolean): Promise<ResearchSession | null>;
  activateCanonicalRepairPacket(session: ResearchSession, input: Partial<ResearchRepairPacket>): Promise<ResearchRepairPacket>;
  executeStructuredValidationRepairRoute(session: ResearchSession, models: ModelConfig[], modelId: string,
    route: string, context: string): Promise<ResearchSession>;
  clearWorkflowArtifactsAfterIdeaBoardChange(workflow: ResearchSession["workflow"]): void;
  applyResearchTargetContractArtifactState(session: ResearchSession, idea: ResearchIdea, record: Record<string, unknown>): void;
  getSelectedWorkflowIdea(session: ResearchSession): ResearchIdea;
  startBackgroundWorkflowGenerationRun(session: ResearchSession, models: ModelConfig[], kind: ResearchWorkflowGenerationKind): Promise<ResearchSession>;
  prepareManualCanonicalRepairReceipt(session: ResearchSession, payload: Record<string, unknown>, stage: string, modelId: string):
    Promise<{ packet: ResearchRepairPacket; receipt: ResearchRepairReceipt }>;
  applyCanonicalRepairReceiptState(session: ResearchSession, packet: ResearchRepairPacket, receipt: ResearchRepairReceipt,
    packetPath: string, receiptPath: string): void;
  prepareCanonicalRepairPromotion(session: ResearchSession, staged: object): Promise<{
    entries: Array<{ sourcePath: string; targetPath: string }>;
    relativePacketPath: string; relativeReceiptPath: string; cleanup(): Promise<void>;
  }>;
  ensureAcceptedCanonicalRepairSourceReviewCompletion(session: ResearchSession, scope: string, stage: string,
    status: string, artifact?: Record<string, unknown>): { closeSourceGateId?: string } | undefined;
};

function dataNeed(recommendation = "Research Contract"): ResearchDataNeedCheckArtifact {
  return {
    id: "dnc-exact", createdAt: "2026-09-07T00:00:00.000Z", selectedIdeaId: "idea-1",
    selectedIdeaTitle: "Exact question", overallStatus: "blocked_needs_api_acquisition",
    summary: "The API records an unresolved scope/input issue.",
    inputs: [{ id: "D1", status: "missing", requiredForClaimIds: ["C1"], requiredEvidenceIds: ["E1"] }],
    availableEvidenceIds: [], downstreamGeneratedEvidenceIds: ["E-future"],
    blockers: ["Exact unresolved input remains missing."], userDataTemplate: [],
    recommendedNextStage: recommendation,
    repairRoutes: [{ target: recommendation, trigger: "The API requires scope repair.", action: "Reassess the declared question." }],
  } as ResearchDataNeedCheckArtifact;
}

function fixture(recommendation = "Research Contract", automatic = false, spent = 0) {
  const session = {
    id: "offline-dnc-repair", workspacePath: "Z:/offline-dnc-not-used", autoResearchEnabled: automatic,
    externalDataAcquisitionEnabled: false, messages: [], activity: [], documents: [], authors: [],
    workflow: normalizeWorkflow({
      stage: "data_need_check", dataNeedCheck: dataNeed(recommendation),
      ideas: [{ id: "idea-1", title: "Exact question", summary: "Exact summary" }], selectedIdeaId: "idea-1",
      activeResearchTargetSignature: "target-before", validationGateTargetSignature: "target-before",
      validationGateRepairRounds: { data_need_check: spent, novelty_context_check: 1, data_contract: 1 },
    } as ResearchSession["workflow"]),
  } as unknown as ResearchSession;
  const calls: string[] = [];
  const saved: ResearchSession[] = [];
  const service = new OrchestratorService({
    loadSettings: async () => ({}), getSession: async () => session,
    saveSession: async (value: ResearchSession) => { saved.push(structuredClone(value)); return value; },
    appendMessage: (value: ResearchSession, message: ResearchSession["messages"][number]) => value.messages.push(message),
    appendActivity: () => undefined, logMessageActivity: () => undefined,
    retitleFromFirstUserMessage: () => undefined,
  } as never, {} as never, {} as never, {} as never);
  const internal = service as unknown as Internals;
  internal.recoverKnownWorkflowArtifactPaths = async () => false;
  internal.reconcileWorkflowRuntime = async value => value;
  internal.getSelectedWorkflowIdea = value => value.workflow.ideas[0];
  internal.startBackgroundWorkflowGenerationRun = async (value, _models, kind) => { calls.push(kind); return value; };
  service.retryWorkflowStage = async (value) => { calls.push(`retry:${value.workflow.stage}`); return value; };
  internal.activateCanonicalRepairPacket = async (value, input) => {
    const packet = {
      schemaVersion: "autophysicist-repair-packet-v1", repairId: "dnc-packet",
      createdAt: "2026-09-07T00:01:00.000Z", updatedAt: "2026-09-07T00:01:00.000Z",
      packetSha256: "a".repeat(64), status: "active", maxAttempts: 1, verdictArtifacts: [],
      ...input, issues: [{ id: "issue-1", text: "Exact input remains missing." }],
    } as ResearchRepairPacket;
    value.workflow.activeRepairPacket = packet;
    return packet;
  };
  return { session, service, internal, calls, saved };
}

test("DNC's independent gate is declared in the workflow single source of truth", async () => {
  const definition = JSON.parse(await fs.readFile(new URL("../../workflow-definition.json", import.meta.url), "utf8"));
  assert.deepEqual(DATA_NEED_REPAIR_GATE, definition.scientificGateRegistry.data_need_check);
  assert.equal(DATA_NEED_REPAIR_GATE.maxAutomaticRepairRounds, 1);
  assert.equal(DATA_NEED_REPAIR_GATE.budgetKey, "data_need_check");
});

for (const automatic of [false, true]) {
  for (const route of ["Research Contract", "Idea Generation"]) {
    test(`${automatic ? "Auto" : "manual"} ${route}: first dispatch retains origin through real upstream reset and spends nothing`, async () => {
      const { session, internal, calls, saved } = fixture(route, automatic);
      await internal.continueFromDataNeedCheckRoutingDecision(session, [model], model.id);
      assert.equal(session.workflow.activeRepairPacket?.sourceGateId, "data_need_check");
      assert.equal(session.workflow.activeRepairPacket?.targetRoute, route);
      assert.equal(session.workflow.activeRepairPacket?.mode, "automatic");
      assert.equal(session.workflow.validationGateRepairRounds?.data_need_check ?? 0, 0);
      assert.equal(saved[0].workflow.activeRepairPacket?.sourceGateId, "data_need_check", "Origin is durable before upstream reset.");
      assert.equal(session.workflow.dataNeedCheck, undefined, "Stale data inventory cannot survive its upstream repair.");
      assert.ok(calls.every(call => !call.includes("data_contract")));
      assert.equal(session.workflow.claimEvidenceContract, undefined);
      assert.match(session.workflow.scientificRepairContext ?? "", /return to Data-Need Check/);
    });
  }

  test(`${automatic ? "Auto" : "manual"} exhausted DNC continues with all original findings and data IDs, not a made-up pass`, async () => {
    const { session, internal, calls } = fixture("Research Contract", automatic, 1);
    const original = structuredClone(session.workflow.dataNeedCheck);
    await internal.continueFromDataNeedCheckRoutingDecision(session, [model], model.id, "continue");
    assert.deepEqual(calls, ["retry:data_contract"]);
    assert.equal(session.workflow.validationGateRepairRounds?.data_need_check, 1);
    assert.equal(session.workflow.validationGateRepairRounds?.data_contract, 1);
    assert.equal(session.workflow.validationGateRepairRounds?.novelty_context_check, 1);
    assert.ok(session.workflow.continuedValidationGateIds?.includes("data_need_check"));
    assert.deepEqual(session.workflow.dataNeedCheck, original);
    assert.ok(session.workflow.carriedCaveats?.some(caveat => caveat.includes("Exact unresolved input")));
    assert.equal(session.workflow.pendingValidationGateDecision, undefined);
    assert.equal(session.workflow.dataContractJsonPath, undefined, "Only a real API can author the downstream contract.");
  });

  test(`${automatic ? "Auto" : "manual"} acquisition-blocked plus Data Contract is normal forward, with no upstream shortcut`, async () => {
    const { session, internal, calls } = fixture("Data Contract", automatic);
    const before = structuredClone(session.workflow.dataNeedCheck);
    await internal.continueFromDataNeedCheckRoutingDecision(session, [model], model.id);
    assert.deepEqual(calls, ["data_contract"]);
    assert.equal(session.workflow.activeRepairPacket, undefined);
    assert.equal(session.workflow.validationGateRepairRounds?.data_need_check, 0);
    assert.deepEqual(session.workflow.dataNeedCheck, before);
  });
}

test("extra DNC repair needs explicit operator choice and does not reset its exhausted counter", async () => {
  const { session, internal, calls } = fixture("Idea Generation", false, 1);
  await internal.continueFromDataNeedCheckRoutingDecision(session, [model], model.id);
  assert.equal(session.workflow.pendingValidationGateDecision?.gateId, "data_need_check");
  await internal.handlePendingValidationGateDecision(session, [model], model.id, "rerun", false);
  assert.deepEqual(calls, []);
  await internal.handlePendingValidationGateDecision(session, [model], model.id, "rerun", true);
  assert.equal(session.workflow.activeRepairPacket?.mode, "manual");
  assert.equal(session.workflow.activeRepairPacket?.sourceGateId, "data_need_check");
  assert.equal(session.workflow.validationGateRepairRounds?.data_need_check, 1);
  assert.equal(session.workflow.pendingValidationGateDecision, undefined);
});

test("a transport failure after packet persistence spends no DNC round", async () => {
  const { session, service, internal, saved } = fixture();
  service.retryWorkflowStage = async () => { throw new Error("offline transport interruption"); };
  await assert.rejects(internal.continueFromDataNeedCheckRoutingDecision(session, [model], model.id), /transport interruption/);
  assert.equal(session.workflow.validationGateRepairRounds?.data_need_check, 0);
  assert.equal(saved[0].workflow.activeRepairPacket?.status, "active");
});

test("a synthetic rerun cannot grant an extra DNC repair before the pending decision exists", async () => {
  const { session, service, calls } = fixture("Research Contract", true, 1);
  await service.advanceResearchWorkflow(session, [model], "rerun", model.id, undefined, { skipUserMessage: true });
  assert.deepEqual(calls, []);
  assert.equal(session.workflow.pendingValidationGateDecision?.gateId, "data_need_check");
  assert.equal(session.workflow.activeRepairPacket, undefined);
  assert.equal(session.autoResearchEnabled, false);
  await service.advanceResearchWorkflow(session, [model], "2", model.id);
  assert.equal(session.workflow.activeRepairPacket?.mode, "manual");
  assert.equal(session.workflow.validationGateRepairRounds?.data_need_check, 1);
});

test("empty inputs or non-empty Derivation Plan cannot bypass the gate even when its budget is spent", async () => {
  for (const noInputs of [false, true]) {
    const { session, internal, calls } = fixture(noInputs ? "Research Contract" : "Derivation Plan", true, 1);
    if (noInputs) session.workflow.dataNeedCheck!.inputs = [];
    const before = structuredClone(session.workflow);
    assert.equal(resolveDataNeedCheckContinuation(session.workflow.dataNeedCheck).kind, "invalid");
    await internal.continueFromDataNeedCheckRoutingDecision(session, [model], model.id, "continue");
    assert.deepEqual(calls, []);
    assert.deepEqual(session.workflow, before);
    assert.equal(session.autoResearchEnabled, false);
  }
});

test("DNC source closure requires its full structured forward route, never status alone", () => {
  for (const route of ["Research Contract", "Idea Generation", "Data Contract"]) {
    const artifact = dataNeed(route);
    assert.equal(isAcceptedCanonicalRepairSourceReviewStatus("data_need_check", "ready", artifact as unknown as Record<string, unknown>), route === "Data Contract");
  }
  assert.equal(isAcceptedCanonicalRepairSourceReviewStatus("data_need_check", "passed"), false);
});

for (const route of ["Research Contract", "Idea Generation"]) {
  test(`${route}: v2 material receipt spends once; unchanged and retry are idempotent; rebuilt Target retains DNC origin`, async (t) => {
    const { session, internal } = fixture(route);
    const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "ap-dnc-gate-"));
    t.after(() => fs.rm(workspace, { recursive: true, force: true, maxRetries: 0 }));
    session.workspacePath = workspace;
    const root = path.join(workspace, "autophysicist-output", session.id);
    const relative = route === "Idea Generation" ? "ideas/idea_report.json" : "research-target-contract/research_target_contract.json";
    const target = path.join(root, relative);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, JSON.stringify({ scientificQuestion: "before" }));
    internal.activateCanonicalRepairPacket = (OrchestratorService.prototype as unknown as Internals).activateCanonicalRepairPacket;
    await internal.continueFromDataNeedCheckRoutingDecision(session, [model], model.id);
    const packet = session.workflow.activeRepairPacket!;
    const explanation = {
      addressedIssueIds: [], unresolvedIssueIds: packet.issues.map(issue => issue.id), revisedArtifactIds: ["revised-authority"],
      effectiveChangeStatus: "changed", revisionEvidence: [{ artifactId: "revised-authority", changeKind: "content_changed", summary: "A revised question still requires DNC revalidation." }],
    };
    const stage = route === "Idea Generation" ? route : "Research Contract Target Definition";
    const { receipt } = await internal.prepareManualCanonicalRepairReceipt(session, { repairReceipt: explanation }, stage, model.id);
    const commit = async (scientificQuestion: string, candidateReceipt = receipt) => {
      const prepared = await internal.prepareCanonicalRepairPromotion(session, {
        sessionId: session.id, scope: "dnc-repair", repairId: packet.repairId, packetSha256: packet.packetSha256,
        normalizedTargetStage: route.toLowerCase(), packet, receipt: candidateReceipt, receiptNeedsCommit: true,
      });
      const pending = path.join(root, "pending.json");
      await fs.writeFile(pending, JSON.stringify({ scientificQuestion }));
      const candidate = structuredClone(session);
      try {
        const saved = await promoteValidatedWorkflowFiles([{ sourcePath: pending, targetPath: target }, ...prepared.entries], {
          commit: async () => {
            if (route === "Idea Generation") internal.clearWorkflowArtifactsAfterIdeaBoardChange(candidate.workflow);
            internal.applyCanonicalRepairReceiptState(candidate, packet, candidateReceipt, prepared.relativePacketPath, prepared.relativeReceiptPath);
            return candidate;
          },
        });
        Object.assign(session, saved);
      } finally { await prepared.cleanup(); }
    };
    await assert.rejects(commit("before"), CanonicalRepairNoChangeError);
    assert.equal(session.workflow.validationGateRepairRounds?.data_need_check ?? 0, 0);
    await commit("after");
    const accepted = structuredClone(session.workflow.activeRepairReceipt!);
    assert.equal(accepted.schemaVersion, "autophysicist-repair-receipt-v2");
    assert.deepEqual(accepted.payloadBinding?.changedArtifactPaths, [relative]);
    assert.equal(session.workflow.validationGateRepairRounds?.data_need_check, 1);
    await commit("after", { ...structuredClone(accepted), payloadBinding: undefined });
    assert.deepEqual(session.workflow.activeRepairReceipt, accepted);
    const beforeTarget = structuredClone(session.workflow);
    const idea = { id: "replacement-idea", title: "Replacement", summary: "API revised scope" } as ResearchIdea;
    session.workflow.ideas = [idea]; session.workflow.selectedIdeaId = idea.id;
    internal.applyResearchTargetContractArtifactState(session, idea, {
      researchQuestion: "API revised scope", researchTargetSignature: "replacement-target-signature",
      scientificTargetIdentityHash: "replacement-target-hash", noveltyRecheckRequired: true,
    });
    assert.equal(session.workflow.researchTargetNoveltyCheckRequired, true);
    assert.equal(session.workflow.claimEvidenceContract, undefined);
    assert.equal(session.workflow.dataNeedCheck, undefined);
    assert.equal(session.workflow.validationGateRepairRounds?.data_need_check, 1);
    assert.equal(session.workflow.activeRepairPacket?.repairId, packet.repairId);
    assert.deepEqual(session.workflow.activeRepairReceipt, accepted);
    const merged = mergeMonotonicWorkflowCounters(beforeTarget, session.workflow);
    assert.equal(merged.validationGateRepairRounds?.data_need_check, 1);
    assert.equal(normalizeWorkflow(merged).activeRepairPacket?.sourceGateId, "data_need_check");
    assert.equal(normalizeWorkflow(merged).validationGateRepairRounds?.data_need_check, 1);
    const blocked = dataNeed("Research Contract") as unknown as Record<string, unknown>;
    assert.equal(internal.ensureAcceptedCanonicalRepairSourceReviewCompletion(session, "blocked-recheck", "Data-Need Check", "ready", blocked)?.closeSourceGateId, undefined);
    const forward = dataNeed("Data Contract") as unknown as Record<string, unknown>;
    assert.equal(internal.ensureAcceptedCanonicalRepairSourceReviewCompletion(session, "fresh-recheck", "Data-Need Check", "blocked_needs_api_acquisition", forward)?.closeSourceGateId, "data_need_check");
  });
}

test("a later Target key or stale save cannot reset the session-scoped DNC budget without a live packet", () => {
  const { session } = fixture("Data Contract", false, 1);
  const latest = structuredClone(session.workflow);
  const restore = preserveDataNeedRepairControl(session.workflow);
  session.workflow.validationGateRepairRounds = {};
  session.workflow.activeResearchTargetSignature = "new-target";
  session.workflow.validationGateTargetSignature = "new-target";
  restore();
  assert.equal(session.workflow.validationGateRepairRounds.data_need_check, 1);
  session.workflow.validationGateRepairRounds = {};
  assert.equal(mergeMonotonicWorkflowCounters(latest, session.workflow).validationGateRepairRounds?.data_need_check, 1);
});
