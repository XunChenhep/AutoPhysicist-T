import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { OrchestratorService } from "../src/services/orchestrator.js";
import type {
  ResearchIdea,
  ResearchPlan,
  ResearchRepairPacket,
  ResearchRepairReceipt,
  ResearchSession,
} from "../src/types.js";

const NOW = "2026-08-30T00:00:00.000Z";
const PACKET_SHA = "a".repeat(64);

function ideaFixture(): ResearchIdea {
  return {
    id: "idea-1",
    proposerModelId: "api",
    proposerLabel: "API",
    proposerType: "ai",
    title: "Accepted idea",
    summary: "A bounded scientific target.",
    motivation: "Test the accepted prediction.",
    firstStep: "Execute the derivation plan.",
    risks: "The prediction may fail validation.",
    references: [],
    aiScores: [],
    aggregateScore: {
      novelty: 5,
      feasibility: 5,
      scientificValue: 5,
      sourceGrounding: 5,
      clarity: 5,
    },
  } as ResearchIdea;
}

function planFixture(): ResearchPlan {
  return {
    id: "plan-1",
    proposerModelId: "api",
    proposerLabel: "API",
    proposerType: "ai",
    title: "Accepted derivation plan",
    summary: "Derive and validate the accepted prediction.",
    derivationFlow: ["Derive the prediction."],
    dataRequirements: ["Use the accepted source authority."],
    computationPlan: ["Evaluate the accepted observable."],
    checks: ["Reproduce the limiting case."],
    steps: ["Derive", "Validate"],
    checkpoints: ["Independent review"],
    risks: "The derivation may expose an inconsistency.",
    aiScores: [],
    aggregateScore: { feasibility: 5, rigor: 5, researchValue: 5, total: 15 },
    texPath: "accepted-plan.tex",
    pdfPath: "accepted-plan.pdf",
    rank: 1,
  };
}

function packetFixture(): ResearchRepairPacket {
  return {
    schemaVersion: "autophysicist-repair-packet-v1",
    repairId: "derivation-plan-repair",
    sourceGateId: "derivation_review",
    sourceGateLabel: "Derivation Review",
    targetRoute: "Derivation Plan",
    targetStage: "plan_selection",
    mode: "automatic",
    attempt: 1,
    maxAttempts: 1,
    summary: "Repair the Derivation Plan.",
    issues: [{ id: "derivation-issue-1", text: "Correct the plan boundary." }],
    verdictArtifacts: [],
    packetSha256: PACKET_SHA,
    status: "receipt_recorded",
    createdAt: NOW,
    updatedAt: NOW,
  };
}

function receiptFixture(reviewedPacketSha256: string): ResearchRepairReceipt {
  return {
    schemaVersion: "autophysicist-repair-receipt-v1",
    repairId: "derivation-plan-repair",
    reviewedPacketSha256,
    reviewedVerdictHashes: [],
    addressedIssueIds: ["derivation-issue-1"],
    unresolvedIssueIds: [],
    revisedArtifactIds: ["plan-1"],
    effectiveChangeStatus: "changed",
    revisionEvidence: [],
    stageLabel: "Derivation Plan",
    createdAt: NOW,
  };
}

function sessionFixture(receipt?: ResearchRepairReceipt): ResearchSession {
  const idea = ideaFixture();
  const plan = planFixture();
  return {
    id: `derivation-plan-receipt-${receipt?.reviewedPacketSha256.slice(0, 4) ?? "missing"}`,
    title: "Derivation Plan exact Receipt regression",
    createdAt: NOW,
    updatedAt: NOW,
    workspacePath: process.cwd(),
    autoResearchEnabled: false,
    externalDataAcquisitionEnabled: false,
    workflow: {
      stage: "plan_selection",
      topicPrompt: "source",
      topicSummary: "source",
      topicNotes: [],
      potentialDirections: [],
      literatureReferences: [],
      literatureCitationPlan: [],
      literatureSurveyNotes: [],
      literatureSurveyRound: 1,
      ideas: [idea],
      topIdeaIds: [idea.id],
      rejectedIdeaIds: [],
      selectedIdeaId: idea.id,
      userScoringState: "skipped",
      plans: [plan],
      topPlanIds: [plan.id],
      selectedPlanId: plan.id,
      papers: [],
      derivations: [{ id: "preserved-derivation" } as never],
      topDerivationId: "preserved-derivation",
      derivationReviewJsonPath: "preserved-derivation-review.json",
      calculationNeedCheckJsonPath: "preserved-calculation-need.json",
      programPlans: [{ id: "preserved-program-plan" } as never],
      topProgramPlanId: "preserved-program-plan",
      programPlanJsonPath: "preserved-program-plan.json",
      manuscriptDraftJsonPath: "preserved-manuscript-draft.json",
      finalReportJsonPath: "preserved-final-report.json",
      derivationPlanRepairPending: false,
      activeRepairPacket: packetFixture(),
      activeRepairReceipt: receipt,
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

async function selectPlanWithoutLaunchingDerivation(session: ResearchSession): Promise<void> {
  const storage = {
    appendMessage() {},
    logMessageActivity() {},
  };
  const service = new OrchestratorService(storage as never, {} as never, {} as never, {} as never);
  (
    service as unknown as {
      transitionToDerivationWorkflow(current: ResearchSession): Promise<ResearchSession>;
    }
  ).transitionToDerivationWorkflow = async (current) => current;
  await service.selectWorkflowPlan(session, [], "plan-1", "chair");
}

function assertDownstreamWasPreserved(session: ResearchSession): void {
  assert.equal(session.workflow.topDerivationId, "preserved-derivation");
  assert.equal(session.workflow.derivationReviewJsonPath, "preserved-derivation-review.json");
  assert.equal(session.workflow.calculationNeedCheckJsonPath, "preserved-calculation-need.json");
  assert.equal(session.workflow.topProgramPlanId, "preserved-program-plan");
  assert.equal(session.workflow.programPlanJsonPath, "preserved-program-plan.json");
  assert.equal(session.workflow.manuscriptDraftJsonPath, "preserved-manuscript-draft.json");
  assert.equal(session.workflow.finalReportJsonPath, "preserved-final-report.json");
}

test("Derivation Plan selection does not complete or clear repair state without an exact Receipt", async () => {
  const missingReceiptSession = sessionFixture();
  await selectPlanWithoutLaunchingDerivation(missingReceiptSession);
  assertDownstreamWasPreserved(missingReceiptSession);

  const wrongPacketReceiptSession = sessionFixture(receiptFixture("b".repeat(64)));
  await selectPlanWithoutLaunchingDerivation(wrongPacketReceiptSession);
  assertDownstreamWasPreserved(wrongPacketReceiptSession);
});

test("an exact Derivation Plan Receipt authorizes downstream invalidation", async () => {
  const exactReceiptSession = sessionFixture(receiptFixture(PACKET_SHA));
  await selectPlanWithoutLaunchingDerivation(exactReceiptSession);
  assert.equal(exactReceiptSession.workflow.topDerivationId, undefined);
  assert.equal(exactReceiptSession.workflow.derivationReviewJsonPath, undefined);
  assert.equal(exactReceiptSession.workflow.calculationNeedCheckJsonPath, undefined);
  assert.equal(exactReceiptSession.workflow.topProgramPlanId, undefined);
  assert.equal(exactReceiptSession.workflow.programPlanJsonPath, undefined);
  assert.equal(exactReceiptSession.workflow.manuscriptDraftJsonPath, undefined);
  assert.equal(exactReceiptSession.workflow.finalReportJsonPath, undefined);
});

test("both Derivation Plan completion consumers use exact-Receipt authority", () => {
  const currentFile = fileURLToPath(import.meta.url);
  const source = fs.readFileSync(
    path.resolve(path.dirname(currentFile), "../src/services/orchestrator.ts"),
    "utf8",
  );
  const exactCompletionCalls = source.match(
    /const completedCanonicalDerivationPlanRepair = hasCompletedCanonicalRepairTarget\(\s*[^,]+,\s*"Derivation Plan",?\s*\);/g,
  ) ?? [];
  assert.equal(exactCompletionCalls.length, 2);
});
