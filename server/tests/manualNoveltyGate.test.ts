import assert from "node:assert/strict";
import os from "node:os";
import test from "node:test";
import {
  buildResearchIdeaSemanticSignature,
  OrchestratorService,
} from "../src/services/orchestrator.js";
import type { ResearchIdea, ResearchSession } from "../src/types.js";

type ManualCheck = {
  ideaId?: string;
  title?: string;
  pass?: boolean;
  reason?: string;
  overlapSummary?: string;
};

function researchIdea(id: string, title: string, rank: number): ResearchIdea {
  const loadBearingFeasibility: NonNullable<ResearchIdea["loadBearingFeasibility"]> = {
    centralDeliverable: `Deliverable for ${title}.`,
    dependencies: [{
      id: `LB-${id}`,
      description: `Source dependency for ${title}.`,
      role: "load-bearing source authority",
      authorityStatus: "available_in_source",
      evidenceRoute: "Source Formula Ledger F1.",
      failureConsequence: "The central claim cannot be made.",
    }],
    verdict: "plausible",
    rationale: `Every dependency for ${title} has an exact route.`,
    journalLevelFallback: `A bounded negative result for ${title}.`,
    retargetTrigger: `Retarget if the source authority for ${title} fails.`,
  };
  return {
    id,
    proposerModelId: "manual-test",
    proposerLabel: "Manual test",
    proposerType: "ai",
    title,
    summary: `Summary for ${title}.`,
    motivation: `Motivation for ${title}.`,
    firstStep: "Perform the first calculation.",
    risks: "A bounded test risk.",
    requiredSourceData: "Source equations.",
    optionalData: "",
    dataSufficiency: "Sufficient for the first calculation.",
    scientificTargetIdentityProjection: {
      schemaVersion: "scientificTargetIdentityProjection_v1",
      physicalSystem: `Physical system for ${title}.`,
      regime: `Registered regime for ${title}.`,
      researchQuestion: `Does ${title} produce the registered observable?`,
      primaryObservableOrEstimand: `Primary observable for ${title}.`,
      noveltyDeltaOverSource: `New source-relative delta for ${title}.`,
      allowedClaims: [`Conditional claim for ${title}.`],
      forbiddenClaims: [`Unvalidated overclaim for ${title}.`],
      centralDeliverable: loadBearingFeasibility.centralDeliverable,
      minimalPublishableProject: `Minimum publishable project for ${title}.`,
      journalTargetClass: "specialized_article",
      loadBearingScientificInterpretation: {
        feasibilityVerdict: loadBearingFeasibility.verdict,
        rationale: loadBearingFeasibility.rationale,
        criticalDependencies: loadBearingFeasibility.dependencies.map((dependency) => ({
          description: dependency.description,
          authorityStatus: dependency.authorityStatus,
          evidenceRoute: dependency.evidenceRoute,
          failureConsequence: dependency.failureConsequence,
        })),
      },
    },
    loadBearingFeasibility,
    sourcePaperSummary: "Source-paper summary.",
    references: [],
    aiScores: [],
    aggregateScore: {
      novelty: 8 - rank,
      feasibility: 8 - rank,
      researchValue: 8 - rank,
      total: 24 - (3 * rank),
    },
    rank,
  };
}

function completeFiveIdeaBoard(ideas: ResearchIdea[]): ResearchIdea[] {
  const complete = [...ideas];
  for (let index = complete.length + 1; index <= 5; index += 1) {
    complete.push(researchIdea(`idea-${index}`, `Idea ${index}`, index));
  }
  return complete;
}

function researchSession(ideas: ResearchIdea[]): ResearchSession {
  const now = "2026-08-16T00:00:00.000Z";
  const completeIdeas = completeFiveIdeaBoard(ideas);
  return {
    schemaVersion: "autophysicist-research-session-v1",
    id: "manual-novelty-gate-test",
    title: "Manual novelty gate test",
    createdAt: now,
    updatedAt: now,
    workspacePath: os.tmpdir(),
    autoResearchEnabled: false,
    externalDataAcquisitionEnabled: false,
    workflow: {
      stage: "idea_generation_confirmation",
      literatureReferences: [{
        id: "source-paper",
        title: "Accepted source paper",
        authors: [],
        year: 2025,
      }, {
        id: "accepted-related-paper",
        title: "A concrete related paper",
        url: "https://arxiv.org/abs/2501.00001",
        authors: [],
        year: 2025,
      }],
      literatureBibPath: "literature-survey/references.bib",
      literatureSelectedReferencesPath: "literature-survey/selected_references.json",
      literatureSurveyJsonPath: "literature-survey/literature_survey.json",
      literatureSurveyMarkdownPath: "literature-survey/literature_survey.tex",
      literatureSurveyPdfPath: "literature-survey/literature_survey.pdf",
      ideas: completeIdeas,
      topIdeaIds: completeIdeas.map((idea) => idea.id),
      rejectedIdeaIds: [],
      ideaLedger: [],
      ideaReportJsonPath: "ideas/idea_report.json",
      ideaReportPath: "ideas/idea_report.pdf",
      pendingCustomIdeaText: "",
    } as ResearchSession["workflow"],
    authors: [],
    documents: [],
    messages: [],
    pendingWrites: [],
    pendingCommands: [],
    isolatedRuns: [],
    activity: [],
  };
}

function serviceDouble() {
  let saveCount = 0;
  const storage = {
    appendMessage: () => undefined,
    logMessageActivity: () => undefined,
    saveSession: async (session: ResearchSession) => {
      saveCount += 1;
      return session;
    },
    loadSettings: async () => ({ workspacePath: os.tmpdir() }),
  };
  const service = new OrchestratorService(
    storage as never,
    {} as never,
    {} as never,
    {} as never,
  );
  const internal = service as unknown as {
    exportWorkflowNoveltyContextCheck: (...args: unknown[]) => Promise<string | undefined>;
    workflowArtifactFileExists: (...args: unknown[]) => Promise<boolean>;
    commitWorkflowIdeaArtifactBundle: (...args: unknown[]) => Promise<ResearchSession | null>;
  };
  internal.workflowArtifactFileExists = async () => true;
  internal.exportWorkflowNoveltyContextCheck = async (...args: unknown[]) => {
    const candidateSession = args[0] as ResearchSession;
    candidateSession.workflow.noveltyContextCheckJsonPath = "novelty-context-check.json";
    candidateSession.workflow.noveltyContextCheckMarkdownPath = "novelty-context-check.tex";
    return "novelty-context-check.pdf";
  };
  internal.commitWorkflowIdeaArtifactBundle = async (...args: unknown[]) => {
    const sessionSnapshot = args[0] as ResearchSession;
    const prepare = args[2] as (
      candidateSession: ResearchSession,
      roots: { outputRoot: string; canonicalRoot: string },
    ) => Promise<void>;
    const updater = args[3] as (
      session: ResearchSession,
      candidateSession: ResearchSession,
    ) => Promise<void> | void;
    const candidateSession = structuredClone(sessionSnapshot);
    await prepare(candidateSession, { outputRoot: os.tmpdir(), canonicalRoot: os.tmpdir() });
    await updater(sessionSnapshot, candidateSession);
    return storage.saveSession(sessionSnapshot);
  };
  return { service, getSaveCount: () => saveCount };
}

async function assertRejectedWithoutMutation(
  session: ResearchSession,
  checks: ManualCheck[],
  expected: RegExp,
  artifactJson?: unknown,
) {
  const before = structuredClone(session);
  const { service, getSaveCount } = serviceDouble();
  const completeChecks = [
    ...checks,
    ...session.workflow.ideas.slice(2)
      .filter((idea) => !checks.some((check) => check.ideaId === idea.id || check.title === idea.title))
      .map((idea) => ({ ideaId: idea.id, pass: true })),
  ];
  await assert.rejects(
    service.applyManualIdeaNoveltyCheck(session, { checks: completeChecks, artifactJson }),
    expected,
  );
  assert.deepEqual(session, before);
  assert.equal(getSaveCount(), 0);
}

function completeArtifact(ideas: ResearchIdea[]) {
  const completeIdeas = completeFiveIdeaBoard(ideas);
  const recommendations = ["advance", "reserve"] as const;
  return {
    status: "complete",
    ideaAssessments: completeIdeas.map((idea, index) => ({
      ideaId: idea.id,
      ideaTitle: idea.title,
      ideaSemanticSignature: buildResearchIdeaSemanticSignature(idea),
      noveltyStatus: index === 0 ? "provisionally_novel" : "incremental",
      deltaOverSource: "A concrete source-relative physical delta.",
      closestLiteratureAnchors: [{
        title: "A concrete related paper",
        identifier: "arXiv:2501.00001",
        url: "https://arxiv.org/abs/2501.00001",
        source: "Literature Survey",
        overlapDimension: "The observable overlaps, while the proposed regime differs.",
        evidenceStatus: "abstract_screened",
        riskLevel: "high",
      }],
      overlapRisk: "The nearest work studies a related but non-identical question.",
      articlePotential: "A regular journal article if the minimum result package is completed.",
      recommendation: recommendations[index] ?? "reserve",
      standaloneRecommendation: index === 0 ? "advance" : "reserve",
      synthesisEligibility: "constituent_eligible",
      prohibitedOverclaims: [],
      unresolvedObligations: [],
      minimumResultPackage: ["One central calculation and its validation."],
    })),
    recommendedIdeaId: ideas[0]?.id ?? "",
    recommendedIdeaTitle: ideas[0]?.title ?? "",
    recommendationRationale: "The first idea has the strongest bounded contribution.",
    repairRoute: "",
    unresolvedSearchGaps: [],
    noveltyEvidenceLevel: "abstract_metadata_review_complete",
    abstractReview: {
      authority: "title_abstract_structured_metadata_only",
      screenedCandidateCount: 1,
      riskFlaggedIdentifiers: ["arXiv:2501.00001"],
      nonExhaustiveBoundary: "No paper body was read; this is a bounded title/abstract/metadata screen.",
    },
    riskAdvisories: [{
      identifier: "arXiv:2501.00001",
      title: "A concrete related paper",
      riskLevel: "high",
      reason: "The abstract is close enough that full-text details could narrow the claimed delta.",
      humanVerificationRecommendation: "A human author should inspect this work before submission.",
    }],
    obligationDisposition: [],
    obligationClosure: [],
    searchReliability: {
      retrievalManifestStatus: "complete",
      providerFailureCount: 0,
      providerTruncationCount: 0,
      consequenceForNoveltyClaim: "No provider failure was recorded.",
    },
    coverage: {
      ideaIdsReviewed: completeIdeas.map((idea) => idea.id),
      ideaTitlesReviewed: completeIdeas.map((idea) => idea.title),
    },
  };
}

test("manual novelty rejects a legacy three-candidate session before artifact or model work", async () => {
  const session = researchSession([
    researchIdea("idea-1", "Idea One", 1),
    researchIdea("idea-2", "Idea Two", 2),
  ]);
  session.workflow.ideas = session.workflow.ideas.slice(0, 3);
  session.workflow.topIdeaIds = session.workflow.ideas.map((idea) => idea.id);
  await assertRejectedWithoutMutation(
    session,
    [],
    /must contain exactly 5 usable candidate ideas; received 3/,
  );
});

test("manual novelty checks reject unknown, duplicate, missing, and mismatched candidate identities", async () => {
  const ideas = [
    researchIdea("idea-1", "Idea One", 1),
    researchIdea("idea-2", "Idea Two", 2),
  ];

  await assertRejectedWithoutMutation(
    researchSession(ideas),
    [{ ideaId: "unknown", pass: true }, { ideaId: "idea-2", pass: false }],
    /unknown ideaId: unknown/,
  );
  await assertRejectedWithoutMutation(
    researchSession(ideas),
    [{ ideaId: "idea-1", pass: true }, { ideaId: "idea-1", pass: false }, { ideaId: "idea-2", pass: false }],
    /duplicate verdict for ideaId idea-1/,
  );
  await assertRejectedWithoutMutation(
    researchSession(ideas),
    [{ ideaId: "idea-1", pass: true }],
    /omitted 1 current idea/,
  );
  await assertRejectedWithoutMutation(
    researchSession(ideas),
    [{ ideaId: "idea-1", title: "Idea Two", pass: true }, { ideaId: "idea-2", pass: false }],
    /title mismatch for ideaId idea-1/,
  );
});

test("manual novelty checks reject ambiguous titles and omitted verdicts", async () => {
  const ambiguousIdeas = [
    researchIdea("idea-1", "Shared title", 1),
    researchIdea("idea-2", "Shared title", 2),
  ];
  await assertRejectedWithoutMutation(
    researchSession(ambiguousIdeas),
    [{ title: "Shared title", pass: true }, { ideaId: "idea-2", pass: false }],
    /must not contain duplicate candidate titles/,
  );

  const distinctIdeas = [
    researchIdea("idea-1", "Idea One", 1),
    researchIdea("idea-2", "Idea Two", 2),
  ];
  await assertRejectedWithoutMutation(
    researchSession(distinctIdeas),
    [{ ideaId: "idea-1" }, { ideaId: "idea-2", pass: false }],
    /explicit boolean pass verdict/,
  );
});

test("manual novelty checks require a complete structured artifact before mutation", async () => {
  const ideas = [
    researchIdea("idea-1", "Idea One", 1),
    researchIdea("idea-2", "Idea Two", 2),
  ];
  await assertRejectedWithoutMutation(
    researchSession(ideas),
    [{ ideaId: "idea-1", pass: true }, { ideaId: "idea-2", pass: true }],
    /requires a complete structured artifactJson payload/,
  );
});

test("manual novelty artifacts reject all full-text claims in the abstract-only stage before mutation", async () => {
  const ideas = [
    researchIdea("idea-1", "Idea One", 1),
    researchIdea("idea-2", "Idea Two", 2),
  ];
  const artifact = completeArtifact(ideas);
  artifact.ideaAssessments[0].closestLiteratureAnchors[0].evidenceStatus = "full_text_verified";
  (artifact.ideaAssessments[0].closestLiteratureAnchors[0] as Record<string, unknown>).exactLocators = [
    "Section 2, Eq. (4)",
  ];

  await assertRejectedWithoutMutation(
    researchSession(ideas),
    [{ ideaId: "idea-1", pass: true }, { ideaId: "idea-2", pass: true }],
    /full_text_verified.*(?:forbidden|not allowed|abstract)|(?:forbidden|not allowed|abstract).*full_text_verified/i,
    artifact,
  );
});

test("manual novelty artifacts reject advance decisions that conflict with novelty status", async () => {
  const ideas = [
    researchIdea("idea-1", "Idea One", 1),
    researchIdea("idea-2", "Idea Two", 2),
  ];
  const tooCloseArtifact = completeArtifact(ideas);
  tooCloseArtifact.ideaAssessments[0].noveltyStatus = "too_close";
  await assertRejectedWithoutMutation(
    researchSession(ideas),
    [{ ideaId: "idea-1", pass: true }, { ideaId: "idea-2", pass: true }],
    /cannot set standaloneRecommendation=advance unless noveltyStatus is provisionally_novel/,
    tooCloseArtifact,
  );

  const humanReviewArtifact = completeArtifact(ideas);
  humanReviewArtifact.status = "needs_human_review";
  await assertRejectedWithoutMutation(
    researchSession(ideas),
    [{ ideaId: "idea-1", pass: true }, { ideaId: "idea-2", pass: true }],
    /cannot set standaloneRecommendation=advance unless noveltyStatus is provisionally_novel and the artifact is complete/,
    humanReviewArtifact,
  );
});

test("manual novelty artifacts reject anchors outside durable accepted evidence", async () => {
  const ideas = [
    researchIdea("idea-1", "Idea One", 1),
    researchIdea("idea-2", "Idea Two", 2),
  ];
  const artifact = completeArtifact(ideas);
  for (const assessment of artifact.ideaAssessments) {
    const anchor = assessment.closestLiteratureAnchors[0];
    anchor.title = "Invented Work Outside Accepted Literature";
    anchor.identifier = "arXiv:2512.99999";
    anchor.url = "https://arxiv.org/abs/2512.99999";
  }

  await assertRejectedWithoutMutation(
    researchSession(ideas),
    [{ ideaId: "idea-1", pass: true }, { ideaId: "idea-2", pass: true }],
    /accepted.*metadata|metadata.*authority|durable.*authority/i,
    artifact,
  );
});

test("manual novelty checks bind supplied artifact synthesis eligibility before mutation", async () => {
  const ideas = [
    researchIdea("idea-1", "Idea One", 1),
    researchIdea("idea-2", "Idea Two", 2),
  ];
  const artifact = completeArtifact(ideas);
  artifact.ideaAssessments[1].synthesisEligibility = "companion_only";
  await assertRejectedWithoutMutation(
    researchSession(ideas),
    [{ ideaId: "idea-1", pass: true }, { ideaId: "idea-2", pass: true }],
    /verdict for ideaId idea-2 must agree with artifactJson synthesisEligibility companion_only; legacy recommendation is display-only/,
    artifact,
  );
});

test("manual novelty rejects legacy-only authority instead of mechanically upgrading it", async () => {
  const ideas = [
    researchIdea("idea-1", "Idea One", 1),
    researchIdea("idea-2", "Idea Two", 2),
  ];
  const artifact = completeArtifact(ideas);
  for (const assessment of artifact.ideaAssessments) {
    delete (assessment as unknown as Record<string, unknown>).ideaSemanticSignature;
    delete (assessment as unknown as Record<string, unknown>).standaloneRecommendation;
    delete (assessment as unknown as Record<string, unknown>).synthesisEligibility;
  }
  await assertRejectedWithoutMutation(
    researchSession(ideas),
    [{ ideaId: "idea-1", pass: true }, { ideaId: "idea-2", pass: true }],
    /legacy-only or partially populated recommendation records.*mechanically incomplete.*Rerun Novelty Context Check/i,
    artifact,
  );
});

test("manual novelty rejects a drifted exact idea semantic signature", async () => {
  const ideas = [
    researchIdea("idea-1", "Idea One", 1),
    researchIdea("idea-2", "Idea Two", 2),
  ];
  const artifact = completeArtifact(ideas);
  artifact.ideaAssessments[0].ideaSemanticSignature =
    "ideaSemanticIdentityProjection_v1:stale";
  await assertRejectedWithoutMutation(
    researchSession(ideas),
    [{ ideaId: "idea-1", pass: true }, { ideaId: "idea-2", pass: true }],
    /ideaSemanticSignature must equal [a-z0-9_-]+:/i,
    artifact,
  );
});

test("manual novelty derives the central pool from v2 synthesis eligibility, not the legacy mirror", async () => {
  const ideas = [
    researchIdea("idea-1", "Idea One", 1),
    researchIdea("idea-2", "Idea Two", 2),
  ];
  const session = researchSession(ideas);
  const artifact = completeArtifact(ideas);
  for (const entry of artifact.ideaAssessments) {
    entry.closestLiteratureAnchors[0].riskLevel = "medium";
  }
  artifact.riskAdvisories[0].riskLevel = "medium";
  // The deprecated mirror deliberately disagrees in both directions. Only the
  // two v2 axes may determine the ledger and the executable central pool.
  artifact.ideaAssessments[1].recommendation = "advance";
  artifact.ideaAssessments[1].standaloneRecommendation = "reserve";
  artifact.ideaAssessments[1].synthesisEligibility = "companion_only";
  const { service } = serviceDouble();

  await service.applyManualIdeaNoveltyCheck(session, {
    checks: session.workflow.ideas.map((idea, index) => ({
      ideaId: idea.id,
      pass: index !== 1,
    })),
    artifactJson: artifact,
    pdfLatex: "\\section*{Novelty Context Check}",
  });

  assert.ok(!session.workflow.topIdeaIds.includes("idea-2"));
  assert.ok(session.workflow.rejectedIdeaIds.includes("idea-2"));
  assert.ok(session.workflow.ideaLedger.some(
    (entry) => entry.ideaId === "idea-2" && entry.status === "prior_art_provisional",
  ));
});

test("manual novelty checks accept exact five-way coverage and retain advance plus reserve candidates", async () => {
  const ideas = [
    researchIdea("idea-1", "Idea One", 1),
    researchIdea("idea-2", "Idea Two", 2),
  ];
  const session = researchSession(ideas);
  const { service, getSaveCount } = serviceDouble();
  // The shared fixture grades its single shared anchor "high", which is incidental scaffolding
  // here: this test is about five-way coverage and the resulting ledger, not about whether a
  // high-risk neighbor may carry the recommended idea. Record that one anchor and its matching
  // advisory row honestly at "medium" on this instance only, leaving riskFlaggedIdentifiers in
  // place so the advisory reconciliation is still validated.
  const artifact = completeArtifact(ideas);
  for (const entry of artifact.ideaAssessments) {
    entry.closestLiteratureAnchors[0].riskLevel = "medium";
  }
  artifact.riskAdvisories[0].riskLevel = "medium";

  const saved = await service.applyManualIdeaNoveltyCheck(session, {
    checks: [
      { ideaId: "idea-1", pass: true, reason: "Bounded prior-art gap." },
      { title: "Idea Two", pass: true, reason: "Retained as a complementary reserve." },
      ...session.workflow.ideas.slice(2).map((idea) => ({
        ideaId: idea.id,
        pass: true,
        reason: "Retained as a complementary reserve.",
      })),
    ],
    artifactJson: artifact,
    pdfLatex: "\\section*{Novelty Context Check}",
  });

  assert.equal(saved, session);
  assert.equal(getSaveCount(), 1);
  assert.equal(session.workflow.stage, "idea_check_confirmation");
  assert.deepEqual(session.workflow.ideas.map((idea) => idea.id), ["idea-1", "idea-2", "idea-3", "idea-4", "idea-5"]);
  assert.deepEqual(session.workflow.topIdeaIds, ["idea-1", "idea-2", "idea-3", "idea-4", "idea-5"]);
  assert.deepEqual(
    session.workflow.ideaLedger.map((entry) => [entry.ideaId, entry.status]),
    [
      ["idea-1", "prior_art_passed"],
      ["idea-2", "prior_art_provisional"],
      ["idea-3", "prior_art_provisional"],
      ["idea-4", "prior_art_provisional"],
      ["idea-5", "prior_art_provisional"],
    ],
  );
  assert.equal(session.workflow.noveltyContextCheckPath, "novelty-context-check.pdf");
});

function targetNoveltyFixture() {
  const session = researchSession([researchIdea("idea-1", "Idea One", 1)]);
  const selectedIdea = session.workflow.ideas[0];
  const ideaSemanticSignature = buildResearchIdeaSemanticSignature(selectedIdea);
  session.workflow.stage = "idea_selected";
  session.workflow.selectedIdeaId = selectedIdea.id;
  session.workflow.ideaSelectionContract = {
    schemaVersion: "autophysicist-idea-selection-v2",
    selectionMode: "single",
    selectedIdeaId: selectedIdea.id,
    selectedIdeaTitle: selectedIdea.title,
    constituentIdeaIds: [selectedIdea.id],
    constituents: [{
      ideaId: selectedIdea.id,
      ideaTitle: selectedIdea.title,
      ideaSemanticSignature,
      contribution: "The complete central contribution.",
      noveltyStatus: "provisionally_novel",
      standaloneRecommendation: "advance",
      synthesisEligibility: "constituent_eligible",
      evidenceAnchorIdentifiers: ["arXiv:2501.00001"],
      prohibitedOverclaims: [],
      unresolvedObligations: [],
      remainingRisk: "A bounded abstract-only risk remains.",
    }],
    synergyIncrement: "Single-target selection; no synthesis increment.",
    loadBearingIntegrationMechanism: "",
    minimalSufficiencyRationale: "One candidate is sufficient.",
    antiBundlingRationale: "No second candidate is needed.",
    journalLevelPotential: "journal_candidate",
    consolidatedNoveltyBoundary: "Only the bounded target claim may advance.",
    requiresConsolidatedNoveltyRecheck: false,
    selectionRationale: "The first idea is the minimal sufficient target.",
  };
  session.workflow.ideaLedger = [{
    id: "ledger-idea-1",
    ideaId: selectedIdea.id,
    title: selectedIdea.title,
    explanation: selectedIdea.summary,
    status: "prior_art_passed",
    createdAt: "2026-08-16T00:00:00.000Z",
  }];
  session.workflow.researchTargetAcceptanceId = "researchTargetAcceptance_v1:test";
  session.workflow.researchTargetContractJsonPath = "research-target.json";
  session.workflow.researchTargetContractMarkdownPath = "research-target.tex";
  session.workflow.researchTargetContractPath = "research-target.pdf";
  session.workflow.activeResearchTargetTitle = "Target One";
  session.workflow.activeResearchTargetSummary = "The exact accepted Research Target.";
  session.workflow.activeResearchTargetSignature = "research-target-signature-1";
  session.workflow.researchTargetNoveltyCheckRequired = true;

  const artifact = completeArtifact(session.workflow.ideas);
  const targetAssessment = {
    ...artifact.ideaAssessments[0],
    ideaTitle: "Target One",
  } as Record<string, unknown>;
  const targetAnchors = targetAssessment.closestLiteratureAnchors as Array<Record<string, unknown>>;
  targetAnchors[0].riskLevel = "medium";
  artifact.riskAdvisories[0].riskLevel = "medium";
  delete targetAssessment.ideaSemanticSignature;
  delete targetAssessment.standaloneRecommendation;
  delete targetAssessment.synthesisEligibility;
  artifact.ideaAssessments = [targetAssessment] as typeof artifact.ideaAssessments;
  artifact.recommendedIdeaId = selectedIdea.id;
  artifact.recommendedIdeaTitle = "Target One";
  artifact.coverage = {
    ideaIdsReviewed: [selectedIdea.id],
    ideaTitlesReviewed: ["Target One"],
  };
  return { session, artifact };
}

function targetNoveltySearchAuthorityContent(filePath: string | undefined): string {
  if (filePath?.endsWith("search-plan.json")) {
    return JSON.stringify({
      noveltyAuthorityKind: "research_target_recheck",
      researchTargetSignature: "research-target-signature-1",
      ideaSearchPlans: [{ ideaId: "idea-1", ideaTitle: "Target One" }],
    });
  }
  if (filePath?.endsWith("retrieval-manifest.json")) {
    return JSON.stringify({
      noveltyAuthorityKind: "research_target_recheck",
      researchTargetSignature: "research-target-signature-1",
      providerFailureCount: 0,
      providerTruncationCount: 0,
      metadataCandidateCount: 1,
      ideas: [{ ideaId: "idea-1", ideaTitle: "Target One", requiredUnresolvedSearchGaps: [] }],
    });
  }
  if (filePath?.endsWith("metadata-anchor-registry.json")) {
    return JSON.stringify({
      anchors: [{
        title: "A concrete related paper",
        source: "Literature Survey",
        identityAliases: ["arXiv:2501.00001", "https://arxiv.org/abs/2501.00001"],
        abstractAvailable: true,
      }],
    });
  }
  if (filePath?.endsWith("novelty-recheck-obligations.json")) {
    return JSON.stringify({ currentContractObligations: [], historicalWorkflowObligations: [] });
  }
  if (filePath?.endsWith("previous-novelty-context-check.json")) {
    return JSON.stringify({ status: "complete", ideaAssessments: [{ ideaId: "idea-1" }] });
  }
  if (filePath?.endsWith("previous-novelty-context-projection.json")) {
    return JSON.stringify({ schemaVersion: "autophysicist-previous-novelty-projection-v1" });
  }
  return "";
}

test("manual/API target-specific Novelty accepts the exact Target and invalidates changed downstream authority", async () => {
  const { session, artifact } = targetNoveltyFixture();
  const priorArtifact = structuredClone(artifact);
  priorArtifact.recommendationRationale = "Prior target-specific novelty authority.";
  session.workflow.noveltyContextCheckJsonPath = "prior-target-novelty.json";
  session.workflow.noveltyContextCheckMarkdownPath = "prior-target-novelty.tex";
  session.workflow.noveltyContextCheckPath = "prior-target-novelty.pdf";
  session.workflow.claimEvidenceContractPath = "stale-cec.pdf";
  session.workflow.claimEvidenceContractJsonPath = "stale-cec.json";
  session.workflow.claimEvidenceContractMarkdownPath = "stale-cec.tex";
  session.workflow.plans = [{ id: "stale-plan" }] as never;
  const { service } = serviceDouble();
  const internal = service as unknown as {
    readWorkflowCriticalArtifactForPrompt(filePath?: string): Promise<string>;
    closeCanonicalRepairPacket(...args: unknown[]): Promise<void>;
  };
  internal.readWorkflowCriticalArtifactForPrompt = async (filePath) => {
    if (filePath === "research-target.json") {
      return JSON.stringify({ unresolvedNoveltyObligations: [] });
    }
    if (filePath === "prior-target-novelty.json") {
      return JSON.stringify(priorArtifact);
    }
    return targetNoveltySearchAuthorityContent(filePath);
  };
  internal.closeCanonicalRepairPacket = async () => undefined;

  await service.applyManualIdeaNoveltyCheck(session, {
    checks: [{ ideaId: "idea-1", pass: true }],
    artifactJson: artifact,
    pdfLatex: "\\section*{Target-Specific Novelty Context Check}",
  });

  assert.equal(session.workflow.stage, "idea_selected");
  assert.equal(session.workflow.researchTargetContractJsonPath, "research-target.json");
  assert.equal(session.workflow.researchTargetNoveltyCheckRequired, false);
  assert.equal(session.workflow.researchTargetNoveltyRepairRequired, false);
  assert.equal(session.workflow.claimEvidenceContractJsonPath, undefined);
  assert.deepEqual(session.workflow.plans, []);
  assert.equal(session.workflow.noveltyContextCheckJsonPath, "novelty-context-check.json");
});

test("manual/API target-specific Novelty rejects missing exact Target search authority without mutation", async () => {
  const { session, artifact } = targetNoveltyFixture();
  session.workflow.noveltyContextCheckJsonPath = "prior-target-novelty.json";
  session.workflow.noveltyContextCheckMarkdownPath = "prior-target-novelty.tex";
  session.workflow.noveltyContextCheckPath = "prior-target-novelty.pdf";
  const before = structuredClone(session);
  const { service, getSaveCount } = serviceDouble();
  const internal = service as unknown as {
    readWorkflowCriticalArtifactForPrompt(filePath?: string): Promise<string>;
  };
  internal.readWorkflowCriticalArtifactForPrompt = async (filePath) => {
    if (filePath === "research-target.json") {
      return JSON.stringify({ unresolvedNoveltyObligations: [] });
    }
    if (filePath === "prior-target-novelty.json") {
      return JSON.stringify(artifact);
    }
    return "";
  };

  await assert.rejects(
    service.applyManualIdeaNoveltyCheck(session, {
      checks: [{ ideaId: "idea-1", pass: true }],
      artifactJson: artifact,
      pdfLatex: "\\section*{Target-Specific Novelty Context Check}",
    }),
    /requires the complete prepared search authority/,
  );
  assert.deepEqual(session, before);
  assert.equal(getSaveCount(), 0);
});

test("byte-identical manual/API Target-Novelty authority preserves current downstream authority", async () => {
  const { session, artifact } = targetNoveltyFixture();
  session.workflow.noveltyContextCheckJsonPath = "prior-target-novelty.json";
  session.workflow.noveltyContextCheckMarkdownPath = "prior-target-novelty.tex";
  session.workflow.noveltyContextCheckPath = "prior-target-novelty.pdf";
  session.workflow.claimEvidenceContractPath = "current-cec.pdf";
  session.workflow.claimEvidenceContractJsonPath = "current-cec.json";
  session.workflow.claimEvidenceContractMarkdownPath = "current-cec.tex";
  const { service } = serviceDouble();
  const internal = service as unknown as {
    readWorkflowCriticalArtifactForPrompt(filePath?: string): Promise<string>;
    closeCanonicalRepairPacket(...args: unknown[]): Promise<void>;
  };
  internal.readWorkflowCriticalArtifactForPrompt = async (filePath) => {
    if (filePath === "research-target.json") {
      return JSON.stringify({ unresolvedNoveltyObligations: [] });
    }
    if (filePath === "prior-target-novelty.json") {
      return JSON.stringify(artifact);
    }
    return targetNoveltySearchAuthorityContent(filePath);
  };
  internal.closeCanonicalRepairPacket = async () => undefined;

  await service.applyManualIdeaNoveltyCheck(session, {
    checks: [{ ideaId: "idea-1", pass: true }],
    artifactJson: artifact,
    pdfLatex: "\\section*{Target-Specific Novelty Context Check}",
  });

  assert.equal(session.workflow.claimEvidenceContractJsonPath, "current-cec.json");
  assert.equal(session.workflow.researchTargetNoveltyCheckRequired, false);
});
