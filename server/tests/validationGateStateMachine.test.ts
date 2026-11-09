import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  applyResearchTargetNoveltyGateVerdict,
  OrchestratorService,
} from "../src/services/orchestrator.js";
import { normalizeWorkflow } from "../src/services/storage.js";
import type {
  ModelConfig,
  ResearchRepairPacket,
  ResearchRepairReceipt,
  ResearchSession,
} from "../src/types.js";

function stateMachineSession(workspacePath: string): ResearchSession {
  const now = "2026-08-30T00:00:00.000Z";
  return {
    id: "target-novelty-state-machine",
    title: "Target Novelty state machine",
    createdAt: now,
    updatedAt: now,
    workspacePath,
    autoResearchEnabled: false,
    externalDataAcquisitionEnabled: false,
    workflow: {
      stage: "idea_selected",
      topicPrompt: "source",
      topicNotes: [],
      potentialDirections: [],
      literatureReferences: [],
      literatureCitationPlan: [],
      literatureSurveyNotes: [],
      ideas: [],
      ideaLedger: [],
      topIdeaIds: [],
      rejectedIdeaIds: [],
      papers: [],
      validationGateTargetSignature: "target-artifact-v1",
      activeResearchTargetSignature: "researchTargetSignature_v1:stable-target",
      validationGateRepairRounds: { novelty_context_check: 0 },
      researchTargetNoveltyCheckRequired: true,
      researchTargetNoveltyRepairRequired: false,
    },
    authors: [],
    documents: [],
    messages: [],
    activity: [],
    pendingWrites: [],
    pendingCommands: [],
    isolatedRuns: [],
  } as ResearchSession;
}

function receiptFor(
  packet: ResearchRepairPacket,
  stageLabel: string,
  revisedArtifactId: string,
): ResearchRepairReceipt {
  return {
    schemaVersion: "autophysicist-repair-receipt-v1",
    repairId: packet.repairId,
    reviewedPacketSha256: packet.packetSha256,
    reviewedVerdictHashes: packet.verdictArtifacts.map((artifact) => artifact.sha256),
    addressedIssueIds: packet.issues.map((issue) => issue.id),
    unresolvedIssueIds: [],
    revisedArtifactIds: [revisedArtifactId],
    effectiveChangeStatus: "changed",
    revisionEvidence: [{
      artifactId: revisedArtifactId,
      changeKind: "content_changed",
      beforeSha256: "1".repeat(64),
      afterSha256: "2".repeat(64),
      summary: "The accepted operation changed the exact routed artifact.",
    }],
    stageLabel,
    createdAt: "2026-08-30T00:01:00.000Z",
  };
}

function installDerivationReviewAuthority(session: ResearchSession): void {
  const idea = {
    id: "derivation-review-idea",
    title: "Bounded derivation target",
    summary: "A bounded target whose repaired derivation is ready for source-gate revalidation.",
  } as never;
  const plan = {
    id: "derivation-review-plan",
    title: "Accepted derivation plan",
    pdfPath: "derivation-plan/accepted-plan.pdf",
  } as never;
  const derivation = {
    id: "derivation-review-execution",
    title: "Accepted derivation execution",
    pdfPath: "derivation-execution/accepted-derivation.pdf",
  } as never;
  session.workflow.stage = "derivation_review";
  session.workflow.ideas = [idea];
  session.workflow.topIdeaIds = ["derivation-review-idea"];
  session.workflow.selectedIdeaId = "derivation-review-idea";
  session.workflow.plans = [plan];
  session.workflow.topPlanIds = ["derivation-review-plan"];
  session.workflow.selectedPlanId = "derivation-review-plan";
  session.workflow.derivations = [derivation];
  session.workflow.topDerivationId = "derivation-review-execution";
  session.workflow.derivationUserFeedbackNotes = [];
}

async function installReceiptRecordedDerivationReviewRepair(
  session: ResearchSession,
  options: { receiptMatchesPacket?: boolean } = {},
): Promise<{
  packet: ResearchRepairPacket;
  receipt: ResearchRepairReceipt;
  packetPath: string;
  receiptPath: string;
}> {
  const createdAt = "2026-08-30T00:00:00.000Z";
  const receiptCreatedAt = "2026-08-30T00:01:00.000Z";
  const packet: ResearchRepairPacket = {
    schemaVersion: "autophysicist-repair-packet-v1",
    repairId: `derivation-review-source-${session.id}`,
    sourceGateId: "derivation_review",
    sourceGateLabel: "Derivation Review",
    targetRoute: "Derivation Plan",
    targetStage: "plan_selection",
    mode: "automatic",
    attempt: 1,
    maxAttempts: 1,
    summary: "Repair the derivation protocol, then return to Derivation Review.",
    issues: [
      { id: "derivation-review-addressed", text: "The plan omitted one bounded check." },
      { id: "derivation-review-carried", text: "A downstream evidence caveat remains." },
    ],
    verdictArtifacts: [],
    packetSha256: "d".repeat(64),
    status: "receipt_recorded",
    createdAt,
    updatedAt: receiptCreatedAt,
  };
  const receipt: ResearchRepairReceipt = {
    ...receiptFor(packet, "Plan Finalization", "derivation-review-plan"),
    reviewedPacketSha256:
      options.receiptMatchesPacket === false ? "e".repeat(64) : packet.packetSha256,
    addressedIssueIds: ["derivation-review-addressed"],
    unresolvedIssueIds: ["derivation-review-carried"],
    createdAt: receiptCreatedAt,
  };
  const repairDirectory = path.join(
    session.workspacePath,
    "autophysicist-output",
    session.id,
    "repairs",
    packet.repairId,
  );
  const packetPath = path.join(repairDirectory, "repair-packet.json");
  const receiptPath = path.join(repairDirectory, "repair-receipt.json");
  await fs.promises.mkdir(repairDirectory, { recursive: true });
  await Promise.all([
    fs.promises.writeFile(packetPath, `${JSON.stringify(packet, null, 2)}\n`, "utf8"),
    fs.promises.writeFile(receiptPath, `${JSON.stringify(receipt, null, 2)}\n`, "utf8"),
  ]);
  const relativePacketPath = path.relative(session.workspacePath, packetPath).split(path.sep).join("/");
  const relativeReceiptPath = path.relative(session.workspacePath, receiptPath).split(path.sep).join("/");
  session.workflow.activeRepairPacket = packet;
  session.workflow.activeRepairPacketPath = relativePacketPath;
  session.workflow.activeRepairReceipt = receipt;
  session.workflow.activeRepairReceiptPath = relativeReceiptPath;
  session.workflow.repairHistory = [{
    repairId: packet.repairId,
    sourceGateId: packet.sourceGateId,
    sourceGateLabel: packet.sourceGateLabel,
    targetRoute: packet.targetRoute,
    targetStage: packet.targetStage,
    packetPath: relativePacketPath,
    receiptPath: relativeReceiptPath,
    status: packet.status,
    createdAt: packet.createdAt,
    updatedAt: packet.updatedAt,
  }];
  session.workflow.validationGateRepairRounds = {
    ...(session.workflow.validationGateRepairRounds ?? {}),
    derivation_review: 1,
  };
  session.workflow.derivationReviewRepairRounds = 1;
  session.workflow.scientificRepairContext = "Preserve the carried derivation caveat until source revalidation.";
  return { packet, receipt, packetPath, receiptPath };
}

function derivationReviewPayload(status: "passed_with_minor_conditions" | "needs_revision") {
  const passed = status === "passed_with_minor_conditions";
  return {
    modelId: "derivation-review-test-chair",
    authorLabel: "Derivation Review test ChairAI",
    artifactJson: {
      status,
      artifactReadiness: passed
        ? "ready_for_limited_internal_calculation"
        : "needs_derivation_repair",
      projectPublicationReadiness: "not_publication_ready",
      journalLevelStatus: "needs_repair",
      summary: passed
        ? "The repaired derivation is acceptable for a bounded downstream calculation with explicit caveats."
        : "The derivation still needs an upstream protocol repair.",
      checks: [{
        id: "derivation-review-check",
        label: "Bounded derivation handoff",
        status: passed ? "pass_with_condition" : "needs_revision",
        evidence: passed
          ? "The repaired plan closes the routed defect while one downstream evidence caveat remains explicit."
          : "The routed derivation defect remains unresolved.",
      }],
      journalLevelIssues: ["The downstream evidence caveat remains unresolved."],
      requiredJournalActions: ["Carry the unresolved caveat into Calculation-Need Check."],
      journalLevelChecks: ["Checked the bounded derivation handoff against the routed repair."],
      recommendation: passed
        ? "Advance to Calculation-Need Check with the unresolved caveat preserved."
        : "Return to Derivation Plan before advancing.",
      repairRoute: passed ? "none" : "derivation_plan",
      blockingFailure: !passed,
      centralClaimDerivationGap: passed ? "none" : "resolvable_retry",
      loadBearingStepAudit: [{
        step: "Derive the bounded relation used by the downstream calculation.",
        status: passed ? "derived_here" : "asserted_unproven",
        loadBearing: true,
      }],
    },
    artifactLatex: [
      "\\section*{Derivation Review}",
      passed
        ? "The repaired derivation is accepted with explicit downstream caveats."
        : "The derivation still requires revision.",
    ].join("\n"),
    preserveAutoResearch: true,
  };
}

function derivationReviewApplyService(workspacePath: string): OrchestratorService {
  const storage = {
    loadSettings: async () => ({ workspacePath }),
    runSessionMutation: async <T>(_sessionId: string, operation: () => Promise<T>) => operation(),
    saveSession: async (session: ResearchSession) => session,
    appendMessage: (session: ResearchSession, message: ResearchSession["messages"][number]) => {
      session.messages.push(message);
    },
    logMessageActivity: () => undefined,
  };
  const service = new OrchestratorService(storage as never, {} as never, {} as never, {} as never);
  (
    service as unknown as {
      writeWorkflowPdfFallback(pdfPath: string): Promise<boolean>;
    }
  ).writeWorkflowPdfFallback = async (pdfPath) => {
    await fs.promises.mkdir(path.dirname(pdfPath), { recursive: true });
    await fs.promises.writeFile(pdfPath, "%PDF-1.4\n%%EOF\n", "utf8");
    return true;
  };
  return service;
}

async function finishStagedRepairReceipt(
  internal: unknown,
  session: ResearchSession,
  operationScope: string,
): Promise<ResearchSession> {
  return (internal as {
    finishManualStageArtifact(
      targetSession: ResearchSession,
      options: {
        modelId: string;
        run: {
          kind: "computation_review";
          modelId: string;
          nowIso: string;
          summary: string;
          issues: string[];
        };
        message: string;
        canonicalRepairOperationScope: string;
      },
    ): Promise<ResearchSession>;
  }).finishManualStageArtifact(session, {
    modelId: "test-finalizer",
    run: {
      kind: "computation_review",
      modelId: "test-finalizer",
      nowIso: "2026-08-30T00:01:30.000Z",
      summary: "Accepted target artifact and staged Repair Receipt committed together.",
      issues: [],
    },
    message: "Accepted target artifact committed.",
    canonicalRepairOperationScope: operationScope,
  });
}

test("target Novelty repair is spent by its durable receipt and naturally reaches the exhausted decision", async (t) => {
  const workspacePath = await fs.promises.mkdtemp(path.join(os.tmpdir(), "autophysicist-novelty-state-"));
  t.after(async () => fs.promises.rm(workspacePath, { recursive: true, force: true }));

  const storage = {
    loadSettings: async () => ({ workspacePath }),
    runSessionMutation: async <T>(_sessionId: string, operation: () => Promise<T>) => operation(),
    saveSession: async (session: ResearchSession) => session,
    appendMessage: (session: ResearchSession, message: ResearchSession["messages"][number]) => {
      session.messages.push(message);
    },
    logMessageActivity: () => undefined,
  };
  const service = new OrchestratorService(storage as never, {} as never, {} as never, {} as never);
  const internal = service as unknown as {
    activateCanonicalRepairPacket(
      session: ResearchSession,
      input: {
        sourceGateId: string;
        sourceGateLabel: string;
        targetRoute: string;
        targetStage: "idea_selected";
        mode: "automatic" | "manual";
        attempt: number;
        summary: string;
        issues: string[];
        artifactPaths: string[];
      },
    ): Promise<ResearchRepairPacket>;
    stageCanonicalRepairCompletion(
      session: ResearchSession,
      packet: ResearchRepairPacket,
      options: {
        scope: string;
        receipt: ResearchRepairReceipt;
        receiptNeedsCommit: boolean;
      },
    ): void;
    closeCanonicalRepairPacket(session: ResearchSession, sourceGateId: string): Promise<void>;
    handlePendingValidationGateDecision(
      session: ResearchSession,
      models: ModelConfig[],
      chairAiModelId: string,
      userContent: string,
      explicitOperatorChoice?: boolean,
    ): Promise<ResearchSession | null>;
    retryWorkflowStage(session: ResearchSession): Promise<ResearchSession>;
    executeStructuredValidationRepairRoute(session: ResearchSession): Promise<ResearchSession>;
  };
  internal.retryWorkflowStage = async (session) => session;
  internal.executeStructuredValidationRepairRoute = async (session) => session;

  const session = stateMachineSession(workspacePath);
  const firstVerdict = applyResearchTargetNoveltyGateVerdict(session.workflow, {
    accepted: false,
    repairRoute: "Research Contract",
    repairRouteRecognized: true,
    summary: "The exact Target remains reserve.",
    issues: ["The closest-work overlap remains load-bearing."],
    artifactPaths: [],
    repairContext: "Revise the exact Target against the recorded overlap.",
  });
  assert.equal(firstVerdict.outcome, "automatic_repair");
  assert.equal(firstVerdict.repairAttempt, 1);
  assert.equal(session.workflow.validationGateRepairRounds?.novelty_context_check, 0);
  assert.equal(session.workflow.pendingValidationGateDecision, undefined);

  const packet = await internal.activateCanonicalRepairPacket(session, {
    sourceGateId: "novelty_context_check",
    sourceGateLabel: "Novelty Context Check",
    targetRoute: "Research Contract",
    targetStage: "idea_selected",
    mode: "automatic",
    attempt: firstVerdict.repairAttempt!,
    summary: "The exact Target remains reserve.",
    issues: ["The closest-work overlap remains load-bearing."],
    artifactPaths: [],
  });
  assert.equal(packet.status, "active");
  assert.equal(session.workflow.validationGateRepairRounds?.novelty_context_check, 0);

  const receipt: ResearchRepairReceipt = {
    schemaVersion: "autophysicist-repair-receipt-v1",
    repairId: packet.repairId,
    reviewedPacketSha256: packet.packetSha256,
    reviewedVerdictHashes: [],
    addressedIssueIds: [],
    unresolvedIssueIds: packet.issues.map((issue) => issue.id),
    revisedArtifactIds: ["research-target-contract"],
    effectiveChangeStatus: "changed",
    revisionEvidence: [{
      artifactId: "research-target-contract",
      changeKind: "content_changed",
      beforeSha256: "a".repeat(64),
      afterSha256: "b".repeat(64),
      summary: "The API revised the Target while preserving its scientific identity.",
    }],
    stageLabel: "Research Contract Target Definition",
    createdAt: "2026-08-30T00:01:00.000Z",
  };
  const unrelatedDecisionId = "validationGateDecision_v1:unrelated-data-contract";
  session.workflow.pendingValidationGateDecision = {
    decisionId: unrelatedDecisionId,
    gateId: "data_contract",
    gateLabel: "Data Contract",
    recommendedRoute: "Data-Need Check",
    continueStage: "data_intake_validation",
    summary: "An unrelated gate is waiting for an operator decision.",
    issues: ["Keep this decision pending."],
    automaticRepairRounds: 1,
    maxAutomaticRepairRounds: 1,
    createdAt: "2026-08-30T00:00:30.000Z",
  };
  const receiptScope = `test:${packet.repairId}`;
  internal.stageCanonicalRepairCompletion(session, packet, {
    scope: receiptScope,
    receipt,
    receiptNeedsCommit: true,
  });
  await finishStagedRepairReceipt(internal, session, receiptScope);
  assert.equal(
    session.workflow.pendingValidationGateDecision?.decisionId,
    unrelatedDecisionId,
    "a receipt may resolve only a pending decision from its own validation gate",
  );
  assert.ok(!session.workflow.resolvedValidationGateDecisionIds?.includes(unrelatedDecisionId));
  session.workflow.pendingValidationGateDecision = undefined;
  session.workflow = normalizeWorkflow(structuredClone(session.workflow));
  assert.equal(session.workflow.activeRepairPacket?.status, "receipt_recorded");
  assert.equal(session.workflow.validationGateRepairRounds?.novelty_context_check, 1);

  // This is the same ordering used by the real target-specific NVC commit: a
  // completed receipt is closed before the fresh verdict is classified.
  await internal.closeCanonicalRepairPacket(session, "novelty_context_check");
  const secondVerdict = applyResearchTargetNoveltyGateVerdict(session.workflow, {
    accepted: false,
    repairRoute: "Research Contract",
    repairRouteRecognized: true,
    summary: "The revised exact Target remains reserve.",
    issues: ["The same closest-work overlap is still unresolved."],
    artifactPaths: [],
    repairContext: "Do not advance this unresolved Target as passed novelty.",
  });
  assert.equal(secondVerdict.outcome, "exhausted");
  assert.equal(secondVerdict.decision, session.workflow.pendingValidationGateDecision);
  assert.equal(secondVerdict.decision?.automaticRepairRounds, 1);
  assert.equal(session.workflow.activeRepairPacket, undefined);
  assert.ok(session.workflow.repairHistory?.some((entry) => entry.status === "closed"));
  const naturalDecisionId = secondVerdict.decision?.decisionId;
  assert.match(naturalDecisionId ?? "", /^validationGateDecision_v1:/);
  session.workflow = normalizeWorkflow(structuredClone(session.workflow));
  assert.equal(session.workflow.pendingValidationGateDecision?.decisionId, naturalDecisionId);

  const models = [{ id: "chair", label: "Chair" } as ModelConfig];
  const continuedSession = structuredClone(session);
  const continued = await internal.handlePendingValidationGateDecision(
    continuedSession,
    models,
    "chair",
    "continue",
    true,
  );
  assert.equal(continued?.workflow.stage, "claim_evidence_contract");
  assert.equal(continued?.workflow.pendingValidationGateDecision, undefined);
  assert.ok(continued?.workflow.resolvedValidationGateDecisionIds?.includes(naturalDecisionId!));
  assert.equal(continued?.workflow.validationGateRepairRounds?.novelty_context_check, 1);
  assert.ok(continued?.workflow.continuedValidationGateIds?.includes("novelty_context_check"));
  assert.ok(continued?.workflow.carriedCaveats?.some((entry) =>
    entry.includes("operator_forced_diagnostic_continuation"),
  ));

  const rerunSession = structuredClone(session);
  const rerun = await internal.handlePendingValidationGateDecision(
    rerunSession,
    models,
    "chair",
    "rerun",
    true,
  );
  assert.equal(rerun?.workflow.pendingValidationGateDecision, undefined);
  assert.ok(rerun?.workflow.resolvedValidationGateDecisionIds?.includes(naturalDecisionId!));
  assert.equal(rerun?.workflow.validationGateRepairRounds?.novelty_context_check, 1);
  assert.equal(rerun?.workflow.activeRepairPacket?.mode, "manual");
  assert.equal(rerun?.workflow.activeRepairPacket?.attempt, 1);
  assert.equal(rerun?.workflow.activeRepairPacket?.sourceGateId, "novelty_context_check");
});

test("only a Repair Receipt bound to the exact packet completes or closes a target repair", async (t) => {
  const workspacePath = await fs.promises.mkdtemp(path.join(os.tmpdir(), "autophysicist-receipt-binding-"));
  t.after(async () => fs.promises.rm(workspacePath, { recursive: true, force: true }));

  const storage = {
    loadSettings: async () => ({ workspacePath }),
    runSessionMutation: async <T>(_sessionId: string, operation: () => Promise<T>) => operation(),
    saveSession: async (session: ResearchSession) => session,
    appendMessage: (session: ResearchSession, message: ResearchSession["messages"][number]) => {
      session.messages.push(message);
    },
    logMessageActivity: () => undefined,
  };
  const service = new OrchestratorService(storage as never, {} as never, {} as never, {} as never);
  const internal = service as unknown as {
    activateCanonicalRepairPacket(
      session: ResearchSession,
      input: {
        sourceGateId: string;
        sourceGateLabel: string;
        targetRoute: string;
        targetStage: "idea_selected";
        mode: "automatic" | "manual";
        attempt: number;
        summary: string;
        issues: string[];
        artifactPaths: string[];
      },
    ): Promise<ResearchRepairPacket>;
    stageCanonicalRepairCompletion(
      session: ResearchSession,
      packet: ResearchRepairPacket,
      options: {
        scope: string;
        receipt: ResearchRepairReceipt;
        receiptNeedsCommit: boolean;
      },
    ): void;
    closeCanonicalRepairPacket(session: ResearchSession, sourceGateId: string): Promise<void>;
    buildCanonicalRepairPrompt(
      session: ResearchSession,
      stageLabel: string,
    ): Promise<{ content: string; targetCall: boolean; packet: ResearchRepairPacket } | undefined>;
    handlePendingValidationGateDecision(
      session: ResearchSession,
      models: ModelConfig[],
      chairAiModelId: string,
      userContent: string,
      explicitOperatorChoice?: boolean,
    ): Promise<ResearchSession | null>;
    retryWorkflowStage(session: ResearchSession): Promise<ResearchSession>;
  };
  internal.retryWorkflowStage = async (currentSession) => currentSession;

  const session = stateMachineSession(workspacePath);
  const packet = await internal.activateCanonicalRepairPacket(session, {
    sourceGateId: "novelty_context_check",
    sourceGateLabel: "Novelty Context Check",
    targetRoute: "Research Contract",
    targetStage: "idea_selected",
    mode: "automatic",
    attempt: 1,
    summary: "Revise the exact Target before novelty is rechecked.",
    issues: ["The closest-work overlap remains load-bearing."],
    artifactPaths: [],
  });
  const exactReceipt: ResearchRepairReceipt = {
    schemaVersion: "autophysicist-repair-receipt-v1",
    repairId: packet.repairId,
    reviewedPacketSha256: packet.packetSha256,
    reviewedVerdictHashes: [],
    addressedIssueIds: [],
    unresolvedIssueIds: packet.issues.map((issue) => issue.id),
    revisedArtifactIds: ["research-target-contract"],
    effectiveChangeStatus: "changed",
    revisionEvidence: [{
      artifactId: "research-target-contract",
      changeKind: "content_changed",
      beforeSha256: "c".repeat(64),
      afterSha256: "d".repeat(64),
      summary: "The API revised the Target against the recorded overlap.",
    }],
    stageLabel: "Research Contract Target Definition",
    createdAt: "2026-08-30T00:01:00.000Z",
  };
  const exactReceiptScope = `test:${packet.repairId}`;
  internal.stageCanonicalRepairCompletion(session, packet, {
    scope: exactReceiptScope,
    receipt: exactReceipt,
    receiptNeedsCommit: true,
  });
  await finishStagedRepairReceipt(internal, session, exactReceiptScope);
  assert.equal(session.workflow.validationGateRepairRounds?.novelty_context_check, 1);

  for (const mismatchedReceipt of [
    { ...exactReceipt, repairId: "another-repair" },
    { ...exactReceipt, reviewedPacketSha256: "another-packet" },
  ]) {
    session.workflow.activeRepairReceipt = mismatchedReceipt;
    const repairPrompt = await internal.buildCanonicalRepairPrompt(
      session,
      "Research Contract Target Definition",
    );
    assert.equal(
      repairPrompt?.targetCall,
      true,
      "a mismatched receipt must not make the target revision look complete",
    );
    await internal.closeCanonicalRepairPacket(session, "novelty_context_check");
    assert.equal(session.workflow.activeRepairPacket?.repairId, packet.repairId);
    assert.equal(session.workflow.activeRepairPacket?.status, "receipt_recorded");
  }

  session.workflow.activeRepairReceipt = exactReceipt;
  const completedPrompt = await internal.buildCanonicalRepairPrompt(
    session,
    "Research Contract Target Definition",
  );
  assert.equal(completedPrompt?.targetCall, false);
  await internal.closeCanonicalRepairPacket(session, "novelty_context_check");
  assert.equal(session.workflow.activeRepairPacket, undefined);
  assert.equal(session.workflow.activeRepairReceipt, undefined);
  assert.ok(session.workflow.repairHistory?.some((entry) => entry.status === "closed"));
  assert.equal(session.workflow.validationGateRepairRounds?.novelty_context_check, 1);

  const continueSession = stateMachineSession(workspacePath);
  const continuedPacket = await internal.activateCanonicalRepairPacket(continueSession, {
    sourceGateId: "novelty_context_check",
    sourceGateLabel: "Novelty Context Check",
    targetRoute: "Research Contract",
    targetStage: "idea_selected",
    mode: "automatic",
    attempt: 1,
    summary: "Record a malformed receipt before the operator continues.",
    issues: ["The active receipt is not bound to this packet."],
    artifactPaths: [],
  });
  const continuedReceipt: ResearchRepairReceipt = {
    ...exactReceipt,
    repairId: continuedPacket.repairId,
    reviewedPacketSha256: continuedPacket.packetSha256,
    unresolvedIssueIds: continuedPacket.issues.map((issue) => issue.id),
  };
  const continuedReceiptScope = `test:${continuedPacket.repairId}`;
  internal.stageCanonicalRepairCompletion(continueSession, continuedPacket, {
    scope: continuedReceiptScope,
    receipt: continuedReceipt,
    receiptNeedsCommit: true,
  });
  await finishStagedRepairReceipt(internal, continueSession, continuedReceiptScope);
  continueSession.workflow.activeRepairReceipt = {
    ...continuedReceipt,
    reviewedPacketSha256: "mismatched-packet-hash",
  };
  continueSession.workflow.pendingValidationGateDecision = {
    decisionId: "validationGateDecision_v1:mismatched-receipt-continue",
    gateId: "novelty_context_check",
    gateLabel: "Novelty Context Check",
    recommendedRoute: "Research Contract",
    continueStage: "claim_evidence_contract",
    summary: "The repair budget is exhausted and the receipt is malformed.",
    issues: ["Continue only with an explicit caveat."],
    automaticRepairRounds: 1,
    maxAutomaticRepairRounds: 1,
    createdAt: "2026-08-30T00:02:00.000Z",
  };
  const continued = await internal.handlePendingValidationGateDecision(
    continueSession,
    [{ id: "chair", label: "Chair" } as ModelConfig],
    "chair",
    "continue",
    true,
  );
  assert.equal(continued?.workflow.activeRepairPacket, undefined);
  assert.equal(continued?.workflow.activeRepairReceipt, undefined);
  assert.equal(continued?.workflow.pendingValidationGateDecision, undefined);
  assert.ok(continued?.workflow.resolvedValidationGateDecisionIds?.includes(
    "validationGateDecision_v1:mismatched-receipt-continue",
  ));
  assert.equal(continued?.workflow.stage, "claim_evidence_contract");
});

test("an accepted staged receipt keeps its launch scope after workflow authority drifts", async (t) => {
  const workspacePath = await fs.promises.mkdtemp(path.join(os.tmpdir(), "autophysicist-receipt-scope-"));
  t.after(async () => fs.promises.rm(workspacePath, { recursive: true, force: true }));

  const storage = {
    loadSettings: async () => ({ workspacePath }),
    runSessionMutation: async <T>(_sessionId: string, operation: () => Promise<T>) => operation(),
    saveSession: async (session: ResearchSession) => session,
    appendMessage: () => undefined,
    logMessageActivity: () => undefined,
  };
  const service = new OrchestratorService(storage as never, {} as never, {} as never, {} as never);
  const internal = service as unknown as {
    activateCanonicalRepairPacket(
      session: ResearchSession,
      input: {
        sourceGateId: string;
        sourceGateLabel: string;
        targetRoute: string;
        targetStage: "program_data_preparation";
        mode: "automatic";
        attempt: number;
        summary: string;
        issues: string[];
        artifactPaths: string[];
      },
    ): Promise<ResearchRepairPacket>;
    canonicalRepairCompletionScope(session: ResearchSession): string;
    stageCanonicalRepairCompletion(
      session: ResearchSession,
      packet: ResearchRepairPacket,
      options: {
        scope: string;
        receipt: ResearchRepairReceipt;
        receiptNeedsCommit: boolean;
      },
    ): void;
  };

  const session = stateMachineSession(workspacePath);
  const packet = await internal.activateCanonicalRepairPacket(session, {
    sourceGateId: "data_contract",
    sourceGateLabel: "Data Contract",
    targetRoute: "Program Data Preparation",
    targetStage: "program_data_preparation",
    mode: "automatic",
    attempt: 1,
    summary: "Repair the accepted data binding before code generation.",
    issues: ["The current binding does not materialize the required object."],
    artifactPaths: [],
  });
  const operationScope = internal.canonicalRepairCompletionScope(session);
  internal.stageCanonicalRepairCompletion(session, packet, {
    scope: operationScope,
    receipt: receiptFor(packet, "Program Data Preparation", "program-data-preparation"),
    receiptNeedsCommit: true,
  });

  // Program Data Preparation legitimately mutates authority-bearing fields
  // after the provider callback and before its accepted save.
  session.workflow.stage = "program_data_preparation";
  assert.notEqual(internal.canonicalRepairCompletionScope(session), operationScope);

  await finishStagedRepairReceipt(internal, session, operationScope);
  assert.equal(session.workflow.activeRepairPacket?.status, "receipt_recorded");
  assert.equal(session.workflow.activeRepairReceipt?.repairId, packet.repairId);
  assert.equal(session.workflow.validationGateRepairRounds?.data_contract, 1);
  assert.equal(
    await fs.promises.stat(path.join(
      workspacePath,
      "autophysicist-output",
      session.id,
      "repairs",
      packet.repairId,
      "repair-receipt.json",
    )).then(() => true, () => false),
    true,
  );
});

test("an accepted synchronous source review commits receipt and close in its final transaction", async (t) => {
  const workspacePath = await fs.promises.mkdtemp(path.join(os.tmpdir(), "autophysicist-source-review-"));
  t.after(async () => fs.promises.rm(workspacePath, { recursive: true, force: true }));

  const storage = {
    loadSettings: async () => ({ workspacePath }),
    runSessionMutation: async <T>(_sessionId: string, operation: () => Promise<T>) => operation(),
    saveSession: async (session: ResearchSession) => session,
    appendMessage: (session: ResearchSession, message: ResearchSession["messages"][number]) => {
      session.messages.push(message);
    },
    logMessageActivity: () => undefined,
  };
  const service = new OrchestratorService(storage as never, {} as never, {} as never, {} as never);
  const internal = service as unknown as {
    activateCanonicalRepairPacket(
      session: ResearchSession,
      input: {
        sourceGateId: string;
        sourceGateLabel: string;
        targetRoute: string;
        targetStage: "program_feedback_choice";
        mode: "automatic";
        attempt: number;
        summary: string;
        issues: string[];
        artifactPaths: string[];
      },
    ): Promise<ResearchRepairPacket>;
    canonicalRepairCompletionScope(session: ResearchSession): string;
    stageCanonicalRepairCompletion(
      session: ResearchSession,
      packet: ResearchRepairPacket,
      options: {
        scope: string;
        receipt: ResearchRepairReceipt;
        receiptNeedsCommit: boolean;
      },
    ): void;
    finishManualStageArtifact(
      session: ResearchSession,
      options: {
        modelId: string;
        run: {
          kind: "computation_review";
          modelId: string;
          nowIso: string;
          summary: string;
          issues: string[];
        };
        message: string;
        canonicalRepairOperationScope: string;
        canonicalRepairSourceReview: { stageLabel: string; status: string };
      },
    ): Promise<ResearchSession>;
  };

  const session = stateMachineSession(workspacePath);
  const packet = await internal.activateCanonicalRepairPacket(session, {
    sourceGateId: "computation_review",
    sourceGateLabel: "Computation Review",
    targetRoute: "Program Execution",
    targetStage: "program_feedback_choice",
    mode: "automatic",
    attempt: 1,
    summary: "Rerun the bounded program before computation revalidation.",
    issues: ["The prior execution did not expose the load-bearing output."],
    artifactPaths: [],
  });
  const operationScope = internal.canonicalRepairCompletionScope(session);
  internal.stageCanonicalRepairCompletion(session, packet, {
    scope: operationScope,
    receipt: receiptFor(packet, "Computation Review", "program-execution"),
    receiptNeedsCommit: true,
  });

  await internal.finishManualStageArtifact(session, {
    modelId: "chair",
    run: {
      kind: "computation_review",
      modelId: "chair",
      nowIso: "2026-08-30T00:02:00.000Z",
      summary: "The API accepted the repaired computation evidence.",
      issues: [],
    },
    message: "Computation Review passed.",
    canonicalRepairOperationScope: operationScope,
    canonicalRepairSourceReview: { stageLabel: "Computation Review", status: "passed" },
  });

  assert.equal(session.workflow.activeRepairPacket, undefined);
  assert.equal(session.workflow.activeRepairReceipt, undefined);
  assert.equal(session.workflow.validationGateRepairRounds?.computation_review, 1);
  assert.ok(session.workflow.repairHistory?.some(
    (entry) => entry.repairId === packet.repairId && entry.status === "closed",
  ));
  const repairDirectory = path.join(
    workspacePath,
    "autophysicist-output",
    session.id,
    "repairs",
    packet.repairId,
  );
  const persistedPacket = JSON.parse(
    await fs.promises.readFile(path.join(repairDirectory, "repair-packet.json"), "utf8"),
  ) as ResearchRepairPacket;
  assert.equal(persistedPacket.status, "closed");
  assert.equal(
    await fs.promises.stat(path.join(repairDirectory, "repair-receipt.json")).then(() => true, () => false),
    true,
  );
});

test("the actual Derivation Review apply closes an exact receipt-recorded source repair on a conditional pass", async (t) => {
  const workspacePath = await fs.promises.mkdtemp(
    path.join(os.tmpdir(), "autophysicist-derivation-review-source-close-"),
  );
  t.after(async () => fs.promises.rm(workspacePath, { recursive: true, force: true }));

  const session = stateMachineSession(workspacePath);
  session.id = "derivation-review-source-close";
  installDerivationReviewAuthority(session);
  const { packet, packetPath, receiptPath } = await installReceiptRecordedDerivationReviewRepair(session);
  const service = derivationReviewApplyService(workspacePath);

  const saved = await service.applyManualDerivationReview(
    session,
    derivationReviewPayload("passed_with_minor_conditions"),
  );

  assert.equal(saved.workflow.stage, "calculation_need_check");
  assert.equal(saved.workflow.activeRepairPacket, undefined);
  assert.equal(saved.workflow.activeRepairPacketPath, undefined);
  assert.equal(saved.workflow.activeRepairReceipt, undefined);
  assert.equal(saved.workflow.activeRepairReceiptPath, undefined);
  assert.equal(saved.workflow.validationGateRepairRounds?.derivation_review, 1);
  assert.equal(saved.workflow.derivationReviewRepairRounds, 1);
  assert.equal(saved.workflow.scientificRepairContext, undefined);
  const history = saved.workflow.repairHistory?.find((entry) => entry.repairId === packet.repairId);
  assert.equal(history?.status, "closed");
  assert.ok(history?.closedAt);
  const persistedPacket = JSON.parse(
    await fs.promises.readFile(packetPath, "utf8"),
  ) as ResearchRepairPacket;
  assert.equal(persistedPacket.status, "closed");
  const persistedReceipt = JSON.parse(
    await fs.promises.readFile(receiptPath, "utf8"),
  ) as ResearchRepairReceipt;
  assert.deepEqual(persistedReceipt.unresolvedIssueIds, ["derivation-review-carried"]);
  const persistedReview = JSON.parse(
    await fs.promises.readFile(saved.workflow.derivationReviewJsonPath!, "utf8"),
  ) as Record<string, unknown>;
  assert.equal(persistedReview.status, "passed_with_minor_conditions");
  assert.equal(persistedReview.repairRoute, "none");
  assert.equal(persistedReview.journalLevelStatus, "needs_repair");
  assert.deepEqual(
    persistedReview.journalLevelIssues,
    ["The downstream evidence caveat remains unresolved."],
  );
  assert.deepEqual(
    persistedReview.requiredJournalActions,
    ["Carry the unresolved caveat into Calculation-Need Check."],
  );
});

test("the actual Derivation Review apply keeps an exact source repair open on a non-passing verdict", async (t) => {
  const workspacePath = await fs.promises.mkdtemp(
    path.join(os.tmpdir(), "autophysicist-derivation-review-source-nonpass-"),
  );
  t.after(async () => fs.promises.rm(workspacePath, { recursive: true, force: true }));

  const session = stateMachineSession(workspacePath);
  session.id = "derivation-review-source-nonpass";
  installDerivationReviewAuthority(session);
  const { packet, packetPath } = await installReceiptRecordedDerivationReviewRepair(session);
  const service = derivationReviewApplyService(workspacePath);

  const saved = await service.applyManualDerivationReview(
    session,
    derivationReviewPayload("needs_revision"),
  );

  assert.equal(saved.workflow.stage, "derivation_review");
  assert.equal(saved.workflow.activeRepairPacket?.repairId, packet.repairId);
  assert.equal(saved.workflow.activeRepairPacket?.status, "receipt_recorded");
  assert.equal(saved.workflow.activeRepairReceipt?.repairId, packet.repairId);
  assert.equal(saved.workflow.validationGateRepairRounds?.derivation_review, 1);
  assert.equal(saved.workflow.derivationReviewRepairRounds, 1);
  assert.equal(
    saved.workflow.repairHistory?.find((entry) => entry.repairId === packet.repairId)?.status,
    "receipt_recorded",
  );
  const persistedPacket = JSON.parse(
    await fs.promises.readFile(packetPath, "utf8"),
  ) as ResearchRepairPacket;
  assert.equal(persistedPacket.status, "receipt_recorded");
});

test("the actual Derivation Review apply does not close a source repair with a mismatched receipt", async (t) => {
  const workspacePath = await fs.promises.mkdtemp(
    path.join(os.tmpdir(), "autophysicist-derivation-review-source-mismatch-"),
  );
  t.after(async () => fs.promises.rm(workspacePath, { recursive: true, force: true }));

  const session = stateMachineSession(workspacePath);
  session.id = "derivation-review-source-mismatch";
  installDerivationReviewAuthority(session);
  const { packet, packetPath } = await installReceiptRecordedDerivationReviewRepair(session, {
    receiptMatchesPacket: false,
  });
  const service = derivationReviewApplyService(workspacePath);

  const saved = await service.applyManualDerivationReview(
    session,
    derivationReviewPayload("passed_with_minor_conditions"),
  );

  assert.equal(saved.workflow.stage, "calculation_need_check");
  assert.equal(saved.workflow.activeRepairPacket?.repairId, packet.repairId);
  assert.equal(saved.workflow.activeRepairPacket?.status, "receipt_recorded");
  assert.equal(saved.workflow.activeRepairReceipt?.reviewedPacketSha256, "e".repeat(64));
  assert.equal(saved.workflow.validationGateRepairRounds?.derivation_review, 1);
  assert.equal(saved.workflow.derivationReviewRepairRounds, 1);
  assert.equal(
    saved.workflow.repairHistory?.find((entry) => entry.repairId === packet.repairId)?.status,
    "receipt_recorded",
  );
  const persistedPacket = JSON.parse(
    await fs.promises.readFile(packetPath, "utf8"),
  ) as ResearchRepairPacket;
  assert.equal(persistedPacket.status, "receipt_recorded");
});

test("a failed source-review save rolls receipt and close sidecars back and clears staging", async (t) => {
  const workspacePath = await fs.promises.mkdtemp(path.join(os.tmpdir(), "autophysicist-source-review-rollback-"));
  t.after(async () => fs.promises.rm(workspacePath, { recursive: true, force: true }));

  const storage = {
    loadSettings: async () => ({ workspacePath }),
    runSessionMutation: async <T>(_sessionId: string, operation: () => Promise<T>) => operation(),
    saveSession: async () => {
      throw new Error("simulated durable save failure");
    },
    appendMessage: (session: ResearchSession, message: ResearchSession["messages"][number]) => {
      session.messages.push(message);
    },
    logMessageActivity: () => undefined,
  };
  const service = new OrchestratorService(storage as never, {} as never, {} as never, {} as never);
  const internal = service as unknown as {
    activateCanonicalRepairPacket(
      session: ResearchSession,
      input: {
        sourceGateId: string;
        sourceGateLabel: string;
        targetRoute: string;
        targetStage: "program_feedback_choice";
        mode: "automatic";
        attempt: number;
        summary: string;
        issues: string[];
        artifactPaths: string[];
      },
    ): Promise<ResearchRepairPacket>;
    canonicalRepairCompletionScope(session: ResearchSession): string;
    stageCanonicalRepairCompletion(
      session: ResearchSession,
      packet: ResearchRepairPacket,
      options: {
        scope: string;
        receipt: ResearchRepairReceipt;
        receiptNeedsCommit: boolean;
      },
    ): void;
    finishManualStageArtifact(
      session: ResearchSession,
      options: {
        modelId: string;
        run: {
          kind: "computation_review";
          modelId: string;
          nowIso: string;
          summary: string;
          issues: string[];
        };
        message: string;
        canonicalRepairOperationScope: string;
        canonicalRepairSourceReview: { stageLabel: string; status: string };
      },
    ): Promise<ResearchSession>;
    stagedCanonicalRepairCompletions: Map<string, unknown>;
  };

  const session = stateMachineSession(workspacePath);
  const packet = await internal.activateCanonicalRepairPacket(session, {
    sourceGateId: "computation_review",
    sourceGateLabel: "Computation Review",
    targetRoute: "Program Execution",
    targetStage: "program_feedback_choice",
    mode: "automatic",
    attempt: 1,
    summary: "Rerun the bounded program before computation revalidation.",
    issues: ["The prior execution did not expose the load-bearing output."],
    artifactPaths: [],
  });
  const operationScope = internal.canonicalRepairCompletionScope(session);
  internal.stageCanonicalRepairCompletion(session, packet, {
    scope: operationScope,
    receipt: receiptFor(packet, "Computation Review", "program-execution"),
    receiptNeedsCommit: true,
  });

  await assert.rejects(
    internal.finishManualStageArtifact(session, {
      modelId: "chair",
      run: {
        kind: "computation_review",
        modelId: "chair",
        nowIso: "2026-08-30T00:02:00.000Z",
        summary: "The API accepted the repaired computation evidence.",
        issues: [],
      },
      message: "Computation Review passed.",
      canonicalRepairOperationScope: operationScope,
      canonicalRepairSourceReview: { stageLabel: "Computation Review", status: "passed" },
    }),
    /simulated durable save failure/,
  );

  const repairDirectory = path.join(
    workspacePath,
    "autophysicist-output",
    session.id,
    "repairs",
    packet.repairId,
  );
  const persistedPacket = JSON.parse(
    await fs.promises.readFile(path.join(repairDirectory, "repair-packet.json"), "utf8"),
  ) as ResearchRepairPacket;
  assert.equal(persistedPacket.status, "active");
  assert.equal(
    await fs.promises.stat(path.join(repairDirectory, "repair-receipt.json")).then(() => true, () => false),
    false,
  );
  assert.equal(internal.stagedCanonicalRepairCompletions.size, 0);
});

function buildActiveRepairPacket(
  targetRoute: string,
  targetStage: ResearchRepairPacket["targetStage"],
): ResearchRepairPacket {
  const now = "2026-08-30T02:00:00.000Z";
  return {
    schemaVersion: "autophysicist-repair-packet-v1",
    repairId: `repair-${targetStage}`,
    sourceGateId: "computation_review",
    sourceGateLabel: "Computation Review",
    targetRoute,
    targetStage,
    mode: "automatic",
    attempt: 1,
    maxAttempts: 1,
    summary: `Repair ${targetRoute}.`,
    issues: [{ id: "issue-1", text: "The routed target must change." }],
    verdictArtifacts: [],
    packetSha256: "a".repeat(64),
    status: "active",
    createdAt: now,
    updatedAt: now,
  };
}

test("a thrown canonical repair restores Data Contract bytes and removes new files", async (t) => {
  const workspacePath = await fs.promises.mkdtemp(path.join(os.tmpdir(), "autophysicist-target-rollback-"));
  t.after(async () => fs.promises.rm(workspacePath, { recursive: true, force: true }));
  const session = stateMachineSession(workspacePath);
  session.id = "data-contract-target-rollback";
  const packet = buildActiveRepairPacket("Data Contract", "data_contract");
  session.workflow.activeRepairPacket = packet;

  const storage = {
    loadSettings: async () => ({ workspacePath }),
    getSession: async () => session,
    runSessionMutation: async <T>(_sessionId: string, operation: () => Promise<T>) => operation(),
  };
  const service = new OrchestratorService(storage as never, {} as never, {} as never, {} as never);
  const internal = service as unknown as {
    withCanonicalRepairTargetRollback<T>(
      targetSession: ResearchSession,
      stageLabel: string,
      operation: () => Promise<T>,
    ): Promise<T>;
  };
  const directory = path.join(
    workspacePath,
    "autophysicist-output",
    session.id,
    "data-contract",
  );
  await fs.promises.mkdir(directory, { recursive: true });
  const jsonPath = path.join(directory, "data-contract.json");
  const csvPath = path.join(directory, "data_contract_numeric_inputs.csv");
  const newOnlyPath = path.join(directory, "candidate-only.tex");
  await fs.promises.writeFile(jsonPath, "old-contract\n", "utf8");
  await fs.promises.writeFile(csvPath, "old,csv\n", "utf8");

  await assert.rejects(
    internal.withCanonicalRepairTargetRollback(session, "Data Contract", async () => {
      await fs.promises.writeFile(jsonPath, "new-contract\n", "utf8");
      await fs.promises.writeFile(csvPath, "new,csv\n", "utf8");
      await fs.promises.writeFile(newOnlyPath, "candidate\n", "utf8");
      throw new Error("simulated Data Contract writer failure");
    }),
    /simulated Data Contract writer failure/,
  );

  assert.equal(await fs.promises.readFile(jsonPath, "utf8"), "old-contract\n");
  assert.equal(await fs.promises.readFile(csvPath, "utf8"), "old,csv\n");
  assert.equal(await fs.promises.stat(newOnlyPath).then(() => true, () => false), false);
  assert.equal(session.workflow.activeRepairPacket?.status, "active");
});

test("accepted canonical repair keeps promoted target bytes", async (t) => {
  const workspacePath = await fs.promises.mkdtemp(path.join(os.tmpdir(), "autophysicist-target-commit-"));
  t.after(async () => fs.promises.rm(workspacePath, { recursive: true, force: true }));
  const session = stateMachineSession(workspacePath);
  session.id = "data-contract-target-commit";
  const packet = buildActiveRepairPacket("Data Contract", "data_contract");
  session.workflow.activeRepairPacket = packet;
  const storage = {
    loadSettings: async () => ({ workspacePath }),
    getSession: async () => session,
    runSessionMutation: async <T>(_sessionId: string, operation: () => Promise<T>) => operation(),
  };
  const service = new OrchestratorService(storage as never, {} as never, {} as never, {} as never);
  const internal = service as unknown as {
    withCanonicalRepairTargetRollback<T>(
      targetSession: ResearchSession,
      stageLabel: string,
      operation: () => Promise<T>,
    ): Promise<T>;
  };
  const directory = path.join(
    workspacePath,
    "autophysicist-output",
    session.id,
    "data-contract",
  );
  await fs.promises.mkdir(directory, { recursive: true });
  const jsonPath = path.join(directory, "data-contract.json");
  await fs.promises.writeFile(jsonPath, "old-contract\n", "utf8");

  await internal.withCanonicalRepairTargetRollback(session, "Data Contract", async () => {
    await fs.promises.writeFile(jsonPath, "accepted-contract\n", "utf8");
    packet.status = "receipt_recorded";
    session.workflow.activeRepairReceipt = receiptFor(packet, "Data Contract", "data-contract");
    return session;
  });

  assert.equal(await fs.promises.readFile(jsonPath, "utf8"), "accepted-contract\n");
});

test("thrown Code Generation rollback restores root package files and deletes new modules", async (t) => {
  const workspacePath = await fs.promises.mkdtemp(path.join(os.tmpdir(), "autophysicist-program-rollback-"));
  t.after(async () => fs.promises.rm(workspacePath, { recursive: true, force: true }));
  const session = stateMachineSession(workspacePath);
  session.id = "program-package-target-rollback";
  const packet = buildActiveRepairPacket("Code Generation", "program_feedback_choice");
  session.workflow.activeRepairPacket = packet;
  session.workflow.programs = [{
    id: "old-program",
    title: "Old program",
    summary: "Accepted package",
    code: "print('old')",
    notebook: "",
    files: [{ path: "top-program.py", type: "python", content: "print('old')\n" }],
  } as never];
  session.workflow.topProgramId = "old-program";

  const storage = {
    loadSettings: async () => ({ workspacePath }),
    getSession: async () => session,
    runSessionMutation: async <T>(_sessionId: string, operation: () => Promise<T>) => operation(),
  };
  const service = new OrchestratorService(storage as never, {} as never, {} as never, {} as never);
  const internal = service as unknown as {
    withCanonicalRepairTargetRollback<T>(
      targetSession: ResearchSession,
      stageLabel: string,
      operation: () => Promise<T>,
    ): Promise<T>;
  };
  const outputRoot = path.join(workspacePath, "autophysicist-output", session.id);
  const topProgramPath = path.join(outputRoot, "top-program.py");
  const sharedPath = path.join(outputRoot, "shared", "helper.py");
  const newModulePath = path.join(outputRoot, "newpkg", "new_module.py");
  await fs.promises.mkdir(path.dirname(sharedPath), { recursive: true });
  await fs.promises.writeFile(topProgramPath, "print('old')\n", "utf8");
  await fs.promises.writeFile(sharedPath, "VALUE = 'unrelated-old'\n", "utf8");

  await assert.rejects(
    internal.withCanonicalRepairTargetRollback(session, "Code Generation", async () => {
      session.workflow.programs = [{
        id: "candidate-program",
        title: "Candidate program",
        summary: "Unaccepted package",
        code: "print('new')",
        notebook: "",
        files: [
          { path: "top-program.py", type: "python", content: "print('new')\n" },
          { path: "shared/helper.py", type: "python", content: "VALUE = 'new'\n" },
          { path: "newpkg/new_module.py", type: "python", content: "VALUE = 'candidate'\n" },
        ],
      } as never];
      await fs.promises.mkdir(path.dirname(newModulePath), { recursive: true });
      await fs.promises.writeFile(topProgramPath, "print('new')\n", "utf8");
      await fs.promises.writeFile(sharedPath, "VALUE = 'new'\n", "utf8");
      await fs.promises.writeFile(newModulePath, "VALUE = 'candidate'\n", "utf8");
      throw new Error("simulated Code Generation writer failure");
    }),
    /simulated Code Generation writer failure/,
  );

  assert.equal(await fs.promises.readFile(topProgramPath, "utf8"), "print('old')\n");
  assert.equal(await fs.promises.readFile(sharedPath, "utf8"), "VALUE = 'unrelated-old'\n");
  assert.equal(await fs.promises.stat(newModulePath).then(() => true, () => false), false);
});
