import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  isAcceptedCanonicalRepairSourceReviewStatus,
  OrchestratorService,
  resolveCurrentFinalReportJournalFitAuthority,
} from "../src/services/orchestrator.js";
import { mergeMonotonicWorkflowCounters, normalizeWorkflow } from "../src/services/storage.js";
import type {
  ModelConfig,
  ResearchRepairPacket,
  ResearchRepairReceipt,
  ResearchSession,
  ResearchValidationGateDecision,
  ResearchValidationGateId,
  ResearchWorkflowStage,
} from "../src/types.js";

interface GateFailureInput {
  gateId: ResearchValidationGateId;
  gateLabel: string;
  routeTarget: string;
  continueStage: ResearchWorkflowStage;
  summary: string;
  issues: string[];
}

interface GateInternals {
  handleApiValidationGateFailure(
    session: ResearchSession, models: ModelConfig[], modelId: string, input: GateFailureInput,
  ): Promise<ResearchSession>;
  handlePendingValidationGateDecision(
    session: ResearchSession, models: ModelConfig[], modelId: string,
    userContent: string, explicitOperatorChoice?: boolean,
  ): Promise<ResearchSession | null>;
  retryWorkflowStage(session: ResearchSession): Promise<ResearchSession>;
  executeStructuredValidationRepairRoute(
    session: ResearchSession, models?: ModelConfig[], modelId?: string,
    routeTarget?: string, repairContext?: string,
  ): Promise<ResearchSession>;
  activateCanonicalRepairPacket(
    session: ResearchSession,
    input: Partial<ResearchRepairPacket>,
  ): Promise<ResearchRepairPacket>;
  loadExactCanonicalRepairPacket(session: ResearchSession): Promise<ResearchRepairPacket | null>;
  writeCanonicalRepairPacketFile(session: ResearchSession, packet: ResearchRepairPacket): Promise<void>;
  getTopWorkflowDerivation(session: ResearchSession): unknown;
  startBackgroundProgramCheck(session: ResearchSession): Promise<ResearchSession>;
  recoverKnownWorkflowArtifactPaths(session: ResearchSession): Promise<boolean>;
  generateApiEvidenceLedgerPayload(session: ResearchSession): Promise<unknown>;
  applyManualEvidenceLedger(session: ResearchSession, payload: unknown): Promise<ResearchSession>;
  getSelectedWorkflowIdea(session: ResearchSession): unknown;
  getSelectedWorkflowPlan(session: ResearchSession): unknown;
  transitionToProgramPlanWorkflow(session: ResearchSession): Promise<ResearchSession>;
  applyManualCalculationNeedCheckWithoutRepairRollback(
    session: ResearchSession,
    payload: Parameters<OrchestratorService["applyManualCalculationNeedCheck"]>[1],
  ): Promise<ResearchSession>;
  writeWorkflowPdfFallback(): Promise<boolean>;
  prepareManualCanonicalRepairReceipt(): Promise<undefined>;
  finishManualStageArtifact(session: ResearchSession): Promise<ResearchSession>;
  generateApiFinalReportPayload(session: ResearchSession): Promise<unknown>;
  applyManualFinalReport(session: ResearchSession, payload: unknown): Promise<ResearchSession>;
}

function fixture() {
  const session = {
    id: "offline-full-workflow-repair-audit",
    workspacePath: "Z:/offline-audit-not-used",
    messages: [], activity: [], documents: [], authors: [],
    autoResearchEnabled: false,
    workflow: normalizeWorkflow({
      stage: "derivation_review",
      validationGateRepairRounds: {},
    } as ResearchSession["workflow"]),
  } as unknown as ResearchSession;
  const persisted: ResearchSession[] = [];
  const packetWrites: ResearchRepairPacket[] = [];
  const service = new OrchestratorService({
    loadSettings: async () => ({ workspacePath: session.workspacePath }),
    saveSession: async (value: ResearchSession) => {
      persisted.push(structuredClone(value));
      return value;
    },
    appendMessage: (value: ResearchSession, message: ResearchSession["messages"][number]) => {
      value.messages.push(message);
    },
    logMessageActivity: () => undefined,
  } as never, {} as never, {} as never, {} as never);
  const internal = service as unknown as GateInternals;
  internal.retryWorkflowStage = async (value) => value;
  internal.executeStructuredValidationRepairRoute = async (value) => value;
  internal.loadExactCanonicalRepairPacket = async (value) => value.workflow.activeRepairPacket ?? null;
  internal.writeCanonicalRepairPacketFile = async (_value, packet) => { packetWrites.push(packet); };
  internal.activateCanonicalRepairPacket = async (value, input) => {
    const packet = {
      schemaVersion: "autophysicist-repair-packet-v1",
      repairId: `audit-${input.sourceGateId}`,
      maxAttempts: 1, issues: [], verdictArtifacts: [],
      packetSha256: "a".repeat(64), status: "active",
      createdAt: "2026-09-07T00:01:00.000Z", updatedAt: "2026-09-07T00:01:00.000Z",
      ...input,
    } as ResearchRepairPacket;
    value.workflow.activeRepairPacket = packet;
    return packet;
  };
  return { session, internal, persisted, packetWrites, service };
}

for (const noCalculation of [true, false]) {
  test(`the actual continue dispatcher selects ${noCalculation ? "analytic Evidence Synthesis" : "Programming Plan"} from Calculation-Need authority`, async () => {
    const { session, service, internal } = fixture();
    session.workflow.stage = "calculation_need_check";
    session.workflow.calculationNeedCheck = {
      status: noCalculation ? "no_calculation_required" : "bounded_calculation_required",
      summary: "The API chose the required scientific branch.",
    } as NonNullable<ResearchSession["workflow"]["calculationNeedCheck"]>;
    const trace: string[] = [];
    internal.recoverKnownWorkflowArtifactPaths = async () => false;
    internal.getSelectedWorkflowIdea = () => ({ id: "accepted-idea" });
    internal.getSelectedWorkflowPlan = () => ({ id: "accepted-plan" });
    internal.getTopWorkflowDerivation = () => ({ id: "accepted-derivation" });
    internal.generateApiEvidenceLedgerPayload = async () => {
      trace.push("generate-evidence-ledger");
      return { status: "ready-for-synthesis" };
    };
    internal.applyManualEvidenceLedger = async (value) => {
      trace.push("accept-evidence-ledger");
      value.workflow.stage = "claim_reconciliation";
      return value;
    };
    internal.transitionToProgramPlanWorkflow = async (value) => {
      trace.push("programming-plan");
      return value;
    };
    await service.advanceResearchWorkflow(session, [{ id: "offline-model" } as ModelConfig],
      "continue", "offline-model", undefined, { skipUserMessage: true });
    assert.deepEqual(trace, noCalculation
      ? ["generate-evidence-ledger", "accept-evidence-ledger"]
      : ["programming-plan"]);
    assert.equal(session.workflow.programs.length, 0);
    assert.equal(session.workflow.validationGateRepairRounds?.computation_review ?? 0, 0);
  });
}

const gates: Array<Pick<GateFailureInput, "gateId" | "gateLabel" | "continueStage">> = [
  { gateId: "novelty_context_check", gateLabel: "Novelty Context Check", continueStage: "idea_confirm_selection" },
  { gateId: "publication_viability", gateLabel: "Publication Viability Gate", continueStage: "claim_evidence_contract" },
  { gateId: "data_contract", gateLabel: "Data Contract", continueStage: "data_auto_acquisition" },
  { gateId: "data_intake_validation", gateLabel: "Data Intake Validation", continueStage: "plan_selection" },
  { gateId: "derivation_review", gateLabel: "Derivation Review", continueStage: "calculation_need_check" },
  { gateId: "calculation_need_check", gateLabel: "Calculation-Need Check", continueStage: "final_report" },
  { gateId: "computation_review", gateLabel: "Computation Review", continueStage: "evidence_ledger" },
  { gateId: "evidence_ledger", gateLabel: "Evidence Ledger", continueStage: "claim_reconciliation" },
  { gateId: "claim_reconciliation", gateLabel: "Evidence Synthesis", continueStage: "final_report" },
  { gateId: "manuscript_review", gateLabel: "Manuscript Review", continueStage: "journal_fit_review" },
  { gateId: "journal_fit_review", gateLabel: "Journal-Fit Review", continueStage: "final_report" },
];

for (const gate of gates) {
  test(`${gate.gateLabel}: a thrown upstream attempt preserves its unspent scientific budget`, async () => {
    const { session, internal, persisted } = fixture();
    internal.executeStructuredValidationRepairRoute = async () => {
      throw new Error("simulated provider outage before any accepted repair artifact");
    };
    await assert.rejects(internal.handleApiValidationGateFailure(session, [], "offline-model", {
      ...gate, routeTarget: "Derivation Plan", summary: "Exact API-authored failure.",
      issues: ["The failed premise is still unresolved."],
    }), /simulated provider outage/);
    assert.equal(session.workflow.validationGateRepairRounds?.[gate.gateId] ?? 0, 0);
    assert.equal(persisted.at(-1)?.workflow.activeRepairPacket?.sourceGateId, gate.gateId);
    assert.equal(persisted.at(-1)?.workflow.activeRepairPacket?.status, "active");
    assert.equal(persisted.at(-1)?.workflow.validationGateRepairRounds?.[gate.gateId] ?? 0, 0);
    const context = persisted.at(-1)?.workflow.scientificRepairContext ?? "";
    assert.match(context, /Scheduled automatic repair attempt: 1\/1\./);
    assert.match(context, /Consumed effective automatic repairs: 0\/1\./);
    assert.match(context, /Scheduling this attempt does not consume the budget/);
    assert.doesNotMatch(context, /Gate repair round:|budget.{0,20}exhausted/i);
  });
}

test("Data-Need activation distinguishes its scheduled attempt from its own consumed count", async () => {
  const { session, internal } = fixture();
  session.workflow.validationGateRepairRounds = { data_need_check: 0, novelty_context_check: 1 };
  const priorMessage = "Historical activation message: Gate repair round: 1/1.";
  session.messages.push({ role: "assistant", content: priorMessage } as ResearchSession["messages"][number]);
  await internal.handleApiValidationGateFailure(session, [], "offline-model", {
    gateId: "data_need_check", gateLabel: "Data-Need Check", continueStage: "data_need_check",
    routeTarget: "Research Contract", summary: "The original input-feasibility boundary requires repair.",
    issues: ["The original load-bearing input remains unresolved."],
  });
  assert.match(session.workflow.scientificRepairContext ?? "", /Scheduled automatic repair attempt: 1\/1\./);
  assert.match(session.workflow.scientificRepairContext ?? "", /Consumed effective automatic repairs: 0\/1\./);
  assert.match(session.workflow.scientificRepairContext ?? "", /accepted effective repair artifact and its valid Repair Receipt/);
  assert.equal(session.workflow.validationGateRepairRounds.data_need_check, 0);
  assert.equal(session.workflow.validationGateRepairRounds.novelty_context_check, 1);
  assert.equal(session.workflow.activeRepairPacket?.attempt, 1);
  assert.equal(session.messages[0].content, priorMessage);
});

for (const gate of gates) {
  for (const automatic of [false, true]) {
    test(`${gate.gateLabel}: exhausted ${automatic ? "automatic" : "operator"} continuation preserves every failed finding`, async () => {
      const { session, internal } = fixture();
      session.autoResearchEnabled = automatic;
      session.workflow.validationGateRepairRounds = { [gate.gateId]: 1 };
      const failedVerdict = {
        status: "failed", issueIds: ["scientific-failure-1"],
        exactFinding: "The load-bearing approximation fails its declared control test.",
      };
      const decision: ResearchValidationGateDecision = {
        ...gate, decisionId: `exhausted-${gate.gateId}`,
        recommendedRoute: "Derivation Plan", automaticRepairRounds: 1, maxAutomaticRepairRounds: 1,
        summary: "The gate remains scientifically failed.", issues: [failedVerdict.exactFinding],
        inlineVerdictJson: failedVerdict, createdAt: "2026-09-07T00:03:00.000Z",
      };
      session.workflow.pendingValidationGateDecision = decision;
      let nextStage: ResearchWorkflowStage | undefined;
      internal.retryWorkflowStage = async (value) => {
        nextStage = value.workflow.stage;
        return value;
      };
      await internal.handlePendingValidationGateDecision(session, [], "offline-model", "continue", !automatic);
      assert.equal(nextStage, gate.continueStage);
      assert.equal(session.workflow.pendingValidationGateDecision, undefined);
      assert.equal(session.workflow.validationGateRepairRounds?.[gate.gateId], 1);
      assert.ok(session.workflow.continuedValidationGateIds?.includes(gate.gateId));
      assert.ok(session.workflow.carriedCaveats?.some((caveat) => caveat.includes(failedVerdict.exactFinding)));
      assert.deepEqual(decision.inlineVerdictJson, failedVerdict);
      assert.equal(decision.inlineVerdictJson?.status, "failed");
      const restarted = normalizeWorkflow(structuredClone(session.workflow));
      assert.equal(restarted.validationGateRepairRounds?.[gate.gateId], 1);
      assert.ok(restarted.carriedCaveats?.some((caveat) => caveat.includes(failedVerdict.exactFinding)));
    });
  }

  test(`${gate.gateLabel}: repeated operator extra repairs keep the automatic counter exhausted`, async () => {
    const { session, internal } = fixture();
    session.workflow.validationGateRepairRounds = { [gate.gateId]: 1 };
    let routeExecutions = 0;
    internal.executeStructuredValidationRepairRoute = async (value) => {
      routeExecutions += 1;
      assert.equal(value.workflow.activeRepairPacket?.mode, "manual");
      assert.equal(value.workflow.activeRepairPacket?.sourceGateId, gate.gateId);
      return value;
    };
    for (let extra = 1; extra <= 3; extra += 1) {
      const before = structuredClone(session.workflow);
      session.workflow.pendingValidationGateDecision = {
        ...gate, decisionId: `${gate.gateId}-extra-${extra}`,
        recommendedRoute: "Derivation Plan", automaticRepairRounds: 1, maxAutomaticRepairRounds: 1,
        summary: "The explicit extra attempt is still scientifically unresolved.",
        issues: ["The unchanged load-bearing failure remains."],
        createdAt: `2026-09-07T00:0${extra}:00.000Z`,
      };
      await internal.handlePendingValidationGateDecision(session, [], "offline-model", "rerun", true);
      assert.equal(session.workflow.validationGateRepairRounds?.[gate.gateId], 1);
      assert.equal(session.workflow.pendingValidationGateDecision, undefined);
      session.workflow = normalizeWorkflow(mergeMonotonicWorkflowCounters(before, session.workflow));
      assert.equal(session.workflow.validationGateRepairRounds?.[gate.gateId], 1,
        "Restart and stale-snapshot merge may not grant a fresh automatic repair.");
    }
    assert.equal(routeExecutions, 3);
  });
}

test("routing to an already continued exhausted review must not spend a repair without changed evidence", async () => {
  const { session, internal } = fixture();
  session.workflow.validationGateRepairRounds = { derivation_review: 1, manuscript_review: 0 };
  session.workflow.continuedValidationGateIds = ["derivation_review"];
  let executedRoutes = 0;
  internal.executeStructuredValidationRepairRoute = async (value) => {
    executedRoutes += 1;
    return value;
  };
  await internal.handleApiValidationGateFailure(session, [], "offline-model", {
    gateId: "manuscript_review", gateLabel: "Manuscript Review", routeTarget: "Derivation Review",
    continueStage: "journal_fit_review", summary: "A supporting derivation remains unvalidated.",
    issues: ["The previously failed derivation cannot support this manuscript claim."],
  });
  assert.equal(executedRoutes, 0);
  assert.equal(session.workflow.validationGateRepairRounds?.manuscript_review, 0,
    "A refused no-op route has no accepted changed artifact or new evidence and cannot spend the originating gate's repair.");
});

function installRevalidation(session: ResearchSession): ResearchValidationGateDecision {
  const decision: ResearchValidationGateDecision = {
    decisionId: "audit-old-exhausted-decision", gateId: "derivation_review",
    gateLabel: "Derivation Review", recommendedRoute: "Derivation Plan",
    continueStage: "calculation_need_check", summary: "The prior derivation failed.",
    issues: ["The central premise needs a revised derivation."],
    automaticRepairRounds: 1, maxAutomaticRepairRounds: 1,
    createdAt: "2026-09-07T00:00:00.000Z",
  };
  const packet: ResearchRepairPacket = {
    schemaVersion: "autophysicist-repair-packet-v1", repairId: "audit-upstream-repair",
    sourceGateId: decision.gateId, sourceGateLabel: decision.gateLabel,
    targetRoute: decision.recommendedRoute, targetStage: "plan_selection",
    mode: "manual", attempt: 1, maxAttempts: 1, summary: decision.summary,
    issues: [{ id: "audit-issue-1", text: decision.issues[0]! }], verdictArtifacts: [],
    packetSha256: "b".repeat(64), status: "receipt_recorded",
    createdAt: "2026-09-07T00:00:30.000Z", updatedAt: "2026-09-07T00:01:00.000Z",
  };
  const receipt: ResearchRepairReceipt = {
    schemaVersion: "autophysicist-repair-receipt-v1", repairId: packet.repairId,
    reviewedPacketSha256: packet.packetSha256, reviewedVerdictHashes: [],
    addressedIssueIds: ["audit-issue-1"], unresolvedIssueIds: [],
    revisedArtifactIds: ["revised-derivation"], stageLabel: "Derivation Plan",
    createdAt: "2026-09-07T00:01:00.000Z",
  };
  session.workflow.validationGateRepairRounds = { derivation_review: 1 };
  session.workflow.pendingValidationGateDecision = decision;
  session.workflow.activeRepairPacket = packet;
  session.workflow.activeRepairReceipt = receipt;
  session.workflow.activeRepairPacketPath = "repairs/audit-upstream-repair/repair-packet.json";
  return decision;
}

test("a source recheck that is still running retains its exact repair packet and receipt", async () => {
  const { session, internal, packetWrites } = fixture();
  installRevalidation(session);
  internal.retryWorkflowStage = async (value) => {
    value.workflow.generationRun = {
      id: "audit-background-review", kind: "derivation_review", status: "running",
    } as NonNullable<ResearchSession["workflow"]["generationRun"]>;
    return value;
  };
  await internal.handlePendingValidationGateDecision(session, [], "offline-model", "continue", true);
  assert.equal(session.workflow.generationRun?.status, "running");
  assert.equal(session.workflow.activeRepairPacket?.status, "receipt_recorded",
    "Starting a background review is not a passing source-gate verdict.");
  assert.equal(session.workflow.activeRepairReceipt?.repairId, "audit-upstream-repair");
  assert.equal(packetWrites.some((packet) => packet.status === "closed"), false);
});

test("a failed source recheck preserves the new exhausted decision and unresolved repair lineage", async () => {
  const { session, internal, packetWrites } = fixture();
  const oldDecision = installRevalidation(session);
  internal.retryWorkflowStage = async (value) => {
    value.workflow.pendingValidationGateDecision = {
      ...oldDecision, decisionId: "audit-new-failed-decision", summary: "The revised derivation still fails.",
      createdAt: "2026-09-07T00:02:00.000Z",
    };
    return value;
  };
  await internal.handlePendingValidationGateDecision(session, [], "offline-model", "continue", true);
  assert.equal(session.workflow.pendingValidationGateDecision?.decisionId, "audit-new-failed-decision",
    "The operator must still receive the failed recheck's continue/rerun decision.");
  assert.equal(session.workflow.activeRepairPacket?.status, "receipt_recorded");
  assert.equal(packetWrites.some((packet) => packet.status === "closed"), false);
});

test("explicit caveated continuation archives a failed completed repair without falsely recording scientific closure", async () => {
  const { session, internal, packetWrites } = fixture();
  const decision = installRevalidation(session);
  session.workflow.pendingValidationGateDecision = {
    ...decision, decisionId: "audit-reviewed-and-still-failed",
    createdAt: "2026-09-07T00:02:00.000Z",
  };
  await internal.handlePendingValidationGateDecision(session, [], "offline-model", "continue", true);
  assert.equal(session.workflow.stage, "calculation_need_check");
  assert.equal(session.workflow.activeRepairPacket, undefined);
  assert.equal(session.workflow.validationGateRepairRounds?.derivation_review, 1);
  assert.equal(packetWrites.some((packet) => packet.status === "closed"), false,
    "An operator chooses to carry the failed result; no API-authored passing verdict closed its issues.");
  assert.equal(packetWrites.at(-1)?.status, "superseded");
  assert.equal(session.workflow.repairHistory?.find((entry) => entry.repairId === "audit-upstream-repair")?.status,
    "superseded");
});

test("continuing an exhausted gate does not spend a different interrupted repair or lose its unresolved issues", async () => {
  const { session, internal, packetWrites } = fixture();
  const decision = installRevalidation(session);
  session.workflow.pendingValidationGateDecision = {
    ...decision, decisionId: "audit-newer-exhausted-gate",
    createdAt: "2026-09-07T00:02:00.000Z",
  };
  session.workflow.validationGateRepairRounds = { derivation_review: 1, manuscript_review: 0 };
  session.workflow.activeRepairPacket = {
    ...session.workflow.activeRepairPacket!, sourceGateId: "manuscript_review",
    sourceGateLabel: "Manuscript Review", status: "active",
    issues: [{ id: "interrupted-review-issue", text: "The manuscript's independent control result is missing." }],
  };
  session.workflow.activeRepairReceipt = undefined;
  await internal.handlePendingValidationGateDecision(session, [], "offline-model", "continue", true);
  assert.equal(session.workflow.stage, "calculation_need_check");
  assert.equal(session.workflow.validationGateRepairRounds?.manuscript_review, 0,
    "Dismissing an interrupted repair is not accepted changed evidence for its source gate.");
  assert.equal(packetWrites.some((packet) => packet.status === "closed"), false);
  assert.ok(session.workflow.carriedCaveats?.some((caveat) =>
    caveat.includes("The manuscript's independent control result is missing.")));
});

for (const routeTarget of ["Program Execution", "program_execution", "program-execution"]) {
  test(`the ${routeTarget} repair route reruns the accepted package rather than regenerating its code`, async () => {
    const { session, internal } = fixture();
    const realRoute = (OrchestratorService.prototype as unknown as GateInternals)
      .executeStructuredValidationRepairRoute;
    const acceptedProgram = { id: "accepted-program", title: "Accepted package", code: "print('test')" };
    session.workflow.programs = [acceptedProgram as never];
    session.workflow.topProgramId = acceptedProgram.id;
    let executionStarts = 0;
    let generationStarts = 0;
    internal.getTopWorkflowDerivation = () => ({ id: "accepted-derivation" });
    internal.startBackgroundProgramCheck = async (value) => {
      executionStarts += 1;
      return value;
    };
    internal.retryWorkflowStage = async (value) => {
      generationStarts += 1;
      return value;
    };
    await realRoute.call(internal, session, [], "offline-model", routeTarget, "Rerun with new execution evidence.");
    assert.equal(executionStarts, 1, "Every accepted spelling of the route must execute the same package.");
    assert.equal(generationStarts, 0);
    assert.equal(session.workflow.topProgramId, acceptedProgram.id);
    assert.deepEqual(session.workflow.programs, [acceptedProgram]);
  });
}

for (const repairRoute of ["Derivation Plan", "Data Intake Validation"] as const) {
  test(`Calculation-Need ${repairRoute} repair reaches a bounded internal terminal through actual stage dispatch`, async (t) => {
    const workspacePath = await fs.promises.mkdtemp(path.join(os.tmpdir(), "autophysicist-calc-gate-audit-"));
    t.after(async () => fs.promises.rm(workspacePath, { recursive: true, force: true }));
    const { session, internal, service } = fixture();
    session.workspacePath = workspacePath;
    session.workflow.stage = "calculation_need_check";
    session.workflow.selectedPlanId = "accepted-plan";
    internal.recoverKnownWorkflowArtifactPaths = async () => false;
    internal.getSelectedWorkflowIdea = () => ({ id: "accepted-idea", title: "Analytic target", summary: "Exact target." });
    internal.getSelectedWorkflowPlan = () => ({ id: "accepted-plan", title: "Current plan", summary: "Accepted plan." });
    internal.getTopWorkflowDerivation = () => ({ id: "accepted-derivation", title: "Current derivation" });
    internal.writeWorkflowPdfFallback = async () => false;
    internal.prepareManualCanonicalRepairReceipt = async () => undefined;
    internal.finishManualStageArtifact = async (value) => value;
    const payload = {
      modelId: "offline-model", pdfLatex: "\\section*{Calculation-Need Check}\nThe observable lacks a defined limit.",
      artifactJson: {
        status: "blocked_return_to_derivation", repairRoute,
        summary: "The load-bearing observable lacks a controlled limit.",
        requiredCalculations: [], prohibitedCalculations: ["Do not execute the uncontrolled observable."],
        requiredInputs: [], expectedOutputs: [], readinessChecks: [], assumptionClasses: [],
        nextStageRecommendation: repairRoute,
      },
    };
    await internal.applyManualCalculationNeedCheckWithoutRepairRollback(session, payload);
    assert.equal(session.workflow.stage, "calculation_need_check");
    assert.equal(session.workflow.selectedPlanId, "accepted-plan", "Accepting a failed verdict must preserve the exact failed baseline.");
    assert.equal(session.workflow.pendingValidationGateDecision, undefined);
    let upstreamRepairs = 0;
    internal.executeStructuredValidationRepairRoute = async (value) => {
      upstreamRepairs += 1;
      assert.equal(value.workflow.activeRepairPacket?.sourceGateId, "calculation_need_check");
      assert.equal(value.workflow.activeRepairPacket?.targetRoute, repairRoute);
      return value;
    };
    const model = { id: "offline-model" } as ModelConfig;
    await service.advanceResearchWorkflow(session, [model], "continue", model.id, undefined, { skipUserMessage: true });
    assert.equal(upstreamRepairs, 1);
    assert.equal(session.workflow.validationGateRepairRounds?.calculation_need_check ?? 0, 0);

    // Stand in for the accepted upstream artifact/receipt boundary. The normal
    // receipt state-machine tests separately verify this atomic spend operation.
    session.workflow.validationGateRepairRounds = { calculation_need_check: 1 };
    session.workflow.activeRepairPacket = undefined;
    await internal.applyManualCalculationNeedCheckWithoutRepairRollback(session, payload);
    assert.equal(session.workflow.pendingValidationGateDecision?.gateId, "calculation_need_check");
    assert.equal(session.workflow.pendingValidationGateDecision?.continueStage, "final_report");
    session.workflow.journalFitReview = {
      id: "stale-previous-journal-review", allowedJournalSubmission: true, allowedArxivExport: true,
    } as NonNullable<ResearchSession["workflow"]["journalFitReview"]>;
    let finalCalls = 0;
    internal.generateApiFinalReportPayload = async (value) => {
      finalCalls += 1;
      assert.equal(resolveCurrentFinalReportJournalFitAuthority(value.workflow), undefined);
      return { achievedLevel: "internal_only" };
    };
    internal.applyManualFinalReport = async (value) => {
      value.workflow.finalReport = { achievedLevel: "internal_only" } as NonNullable<ResearchSession["workflow"]["finalReport"]>;
      return value;
    };
    internal.retryWorkflowStage = (value) => OrchestratorService.prototype.retryWorkflowStage.call(service, value, [model], model.id);
    await service.advanceResearchWorkflow(session, [model], "continue", model.id, undefined, { skipUserMessage: true });
    assert.equal(session.workflow.stage, "final_report");
    assert.equal(session.workflow.finalReport?.achievedLevel, "internal_only");
    assert.equal(session.workflow.calculationNeedCheck?.status, "blocked_return_to_derivation");
    assert.ok(session.workflow.carriedCaveats?.some((caveat) => caveat.includes(payload.artifactJson.summary)));
    assert.equal(session.workflow.validationGateRepairRounds?.calculation_need_check, 1);
    assert.equal(upstreamRepairs, 1);
    for (let repeat = 0; repeat < 3; repeat += 1) {
      await service.advanceResearchWorkflow(session, [model], "continue", model.id, undefined, { skipUserMessage: true });
    }
    assert.equal(finalCalls, 1, "Repeated continue at the completed internal terminal must not issue more model calls.");
  });
}

test("only a current successful Calculation-Need verdict restores eligibility for venue authority", () => {
  const { session } = fixture();
  const journalFit = { id: "venue-review" } as NonNullable<ResearchSession["workflow"]["journalFitReview"]>;
  session.workflow.journalFitReview = journalFit;
  session.workflow.calculationNeedCheck = { status: "blocked_return_to_derivation" } as NonNullable<ResearchSession["workflow"]["calculationNeedCheck"]>;
  assert.equal(resolveCurrentFinalReportJournalFitAuthority(session.workflow), undefined);
  assert.equal(isAcceptedCanonicalRepairSourceReviewStatus("calculation_need_check", "blocked_return_to_derivation"), false);
  for (const status of ["bounded_calculation_required", "no_calculation_required"] as const) {
    session.workflow.calculationNeedCheck.status = status;
    assert.equal(resolveCurrentFinalReportJournalFitAuthority(session.workflow), journalFit);
    assert.equal(isAcceptedCanonicalRepairSourceReviewStatus("calculation_need_check", status), true);
  }
});
