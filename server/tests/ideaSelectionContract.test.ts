import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  buildResearchIdeaSemanticSignature,
  IDEA_SELECTION_CONTRACT_MESSAGES,
  OrchestratorService,
  materializeIdeaSelectionContract,
  restoreGeneratedIdeaBoardForNovelty,
  validateIdeaGenerationNoveltyEvidenceBoundary,
  validateIdeaSelectionContractArtifactJson,
} from "../src/services/orchestrator.js";
import type {
  ResearchIdea,
  ResearchIdeaDependencyAuthorityStatus,
  ResearchSession,
} from "../src/types.js";

function idea(
  id: string,
  title: string,
  verdict: NonNullable<ResearchIdea["loadBearingFeasibility"]>["verdict"] = "plausible",
): ResearchIdea {
  const loadBearingFeasibility: NonNullable<ResearchIdea["loadBearingFeasibility"]> = {
    centralDeliverable: `Deliverable for ${title}`,
    dependencies: [{
      id: `LB-${id}`,
      description: `Dependency for ${title}`,
      role: "load-bearing theory input",
      authorityStatus: "available_in_source",
      evidenceRoute: "Source Formula Ledger",
      failureConsequence: "The central claim cannot be made.",
    }],
    verdict,
    rationale: `Feasibility rationale for ${title}`,
    journalLevelFallback: `Fallback for ${title}`,
    retargetTrigger: `Retarget trigger for ${title}`,
  };
  return {
    id,
    proposerModelId: "chair",
    proposerLabel: "ChairAI",
    proposerType: "ai",
    title,
    summary: `Summary for ${title}`,
    motivation: `Motivation for ${title}`,
    firstStep: `First step for ${title}`,
    risks: `Risk for ${title}`,
    requiredSourceData: "Source authority",
    optionalData: "Optional comparison",
    dataSufficiency: "conditional_source_theory",
    scientificTargetIdentityProjection: {
      schemaVersion: "scientificTargetIdentityProjection_v1",
      physicalSystem: `Physical system for ${title}`,
      regime: `Regime for ${title}`,
      researchQuestion: `Research question for ${title}`,
      primaryObservableOrEstimand: `Observable for ${title}`,
      noveltyDeltaOverSource: `Novel delta for ${title}`,
      allowedClaims: [`Allowed claim for ${title}`],
      forbiddenClaims: [`Forbidden claim for ${title}`],
      centralDeliverable: loadBearingFeasibility.centralDeliverable,
      minimalPublishableProject: `Minimum project for ${title}`,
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
    references: [],
    aiScores: [],
    aggregateScore: {
      novelty: 0,
      feasibility: 0,
      researchValue: 0,
      total: 0,
    },
  };
}

// Same board idea, but with its load-bearing dependency inventory rewritten to the exact
// authorityStatus list under test; the verdict stays whatever the caller self-reports so the
// derived floor is the only thing that can disagree with it.
function ideaWithDependencyAuthorityStatuses(
  id: string,
  title: string,
  authorityStatuses: ResearchIdeaDependencyAuthorityStatus[],
  verdict: NonNullable<ResearchIdea["loadBearingFeasibility"]>["verdict"] = "plausible",
): ResearchIdea {
  const sourceIdea = idea(id, title, verdict);
  const feasibility = sourceIdea.loadBearingFeasibility as NonNullable<
    ResearchIdea["loadBearingFeasibility"]
  >;
  return {
    ...sourceIdea,
    scientificTargetIdentityProjection: {
      ...sourceIdea.scientificTargetIdentityProjection!,
      loadBearingScientificInterpretation: {
        feasibilityVerdict: verdict,
        rationale: feasibility.rationale,
        criticalDependencies: authorityStatuses.map((authorityStatus, index) => ({
          description: `Dependency ${index + 1} for ${title}`,
          authorityStatus,
          evidenceRoute: feasibility.dependencies[0].evidenceRoute,
          failureConsequence: feasibility.dependencies[0].failureConsequence,
        })),
      },
    },
    loadBearingFeasibility: {
      ...feasibility,
      dependencies: authorityStatuses.map((authorityStatus, index) => ({
        ...feasibility.dependencies[0],
        id: `LB-${id}-${index + 1}`,
        description: `Dependency ${index + 1} for ${title}`,
        authorityStatus,
      })),
    },
  };
}

function consolidatedDependencies(
  authorityStatuses: ResearchIdeaDependencyAuthorityStatus[],
): Array<Record<string, unknown>> {
  return authorityStatuses.map((authorityStatus, index) => ({
    id: `LB-C${index + 1}`,
    description: `Consolidated dependency ${index + 1}`,
    role: "integration",
    authorityStatus,
    evidenceRoute: "Derivation Plan",
    failureConsequence: "The synthesis loses its unified central claim.",
  }));
}

function overrideConsolidatedDependencies(
  contract: Record<string, unknown>,
  authorityStatuses: ResearchIdeaDependencyAuthorityStatus[],
): Record<string, unknown> {
  ((contract.consolidatedIdea as Record<string, unknown>)
    .loadBearingFeasibility as Record<string, unknown>)
    .dependencies = consolidatedDependencies(authorityStatuses);
  return contract;
}

function noveltyAssessment(
  sourceIdea: ResearchIdea,
  recommendation: "advance" | "reserve" | "reject",
  noveltyStatus: "provisionally_novel" | "incremental" | "too_close" =
    recommendation === "advance" ? "provisionally_novel" : "incremental",
) {
  return {
    ideaId: sourceIdea.id,
    ideaTitle: sourceIdea.title,
    recommendation,
    noveltyStatus,
    closestLiteratureAnchors: [{
      identifier: `arxiv:2601.${sourceIdea.id.replace(/\D/g, "").padStart(5, "0") || "99999"}`,
      title: `Closest work for ${sourceIdea.title}`,
    }],
  };
}

function noveltyArtifact(assessments: Array<Record<string, unknown>>): Record<string, unknown> {
  return { ideaAssessments: assessments };
}

function dualAxisAssessment(
  sourceIdea: ResearchIdea,
  standaloneRecommendation: "advance" | "reserve" | "standalone_insufficient",
  synthesisEligibility: "constituent_eligible" | "companion_only" | "hard_exclusion",
  noveltyStatus: "provisionally_novel" | "incremental" | "too_close" =
    standaloneRecommendation === "advance" ? "provisionally_novel" : "incremental",
): Record<string, unknown> {
  const base = noveltyAssessment(
    sourceIdea,
    standaloneRecommendation === "advance"
      ? "advance"
      : synthesisEligibility === "hard_exclusion"
        ? "reject"
        : "reserve",
    noveltyStatus,
  );
  return {
    ...base,
    ideaSemanticSignature: buildResearchIdeaSemanticSignature(sourceIdea),
    standaloneRecommendation,
    synthesisEligibility,
    prohibitedOverclaims: [`Do not overclaim ${sourceIdea.id}.`],
    unresolvedObligations: [`Resolve bounded obligation for ${sourceIdea.id}.`],
  };
}

function dualAxisRiskAdvisory(sourceIdea: ResearchIdea): Record<string, unknown> {
  const identifier = `arxiv:2601.${sourceIdea.id.replace(/\D/g, "").padStart(5, "0") || "99999"}`;
  return {
    identifier,
    title: `Closest work for ${sourceIdea.title}`,
    riskLevel: "medium",
    reason: `Bounded risk for ${sourceIdea.title}.`,
    humanVerificationRecommendation: `Verify ${sourceIdea.title} before submission.`,
  };
}

function dualAxisNoveltyArtifact(
  sourceIdeas: ResearchIdea[],
  assessments: Array<Record<string, unknown>>,
): Record<string, unknown> {
  return {
    ideaAssessments: assessments,
    riskAdvisories: sourceIdeas.map(dualAxisRiskAdvisory),
  };
}

function dualAxisConstituent(
  sourceIdea: ResearchIdea,
  assessment: Record<string, unknown>,
): Record<string, unknown> {
  const legacy = assessment as ReturnType<typeof noveltyAssessment> & Record<string, unknown>;
  return {
    ideaId: sourceIdea.id,
    ideaTitle: sourceIdea.title,
    ideaSemanticSignature: assessment.ideaSemanticSignature,
    contribution: `${sourceIdea.title} supplies one indispensable part of the unified result.`,
    noveltyStatus: assessment.noveltyStatus,
    standaloneRecommendation: assessment.standaloneRecommendation,
    synthesisEligibility: assessment.synthesisEligibility,
    evidenceAnchorIdentifiers: legacy.closestLiteratureAnchors.map((anchor) => anchor.identifier),
    riskAdvisories: [dualAxisRiskAdvisory(sourceIdea)],
    prohibitedOverclaims: structuredClone(assessment.prohibitedOverclaims),
    unresolvedObligations: structuredClone(assessment.unresolvedObligations),
    remainingRisk: `${sourceIdea.title} retains its own closest-work and coverage risk.`,
  };
}

function asDualAxisContract(
  legacyContract: Record<string, unknown>,
  sourceIdeas: ResearchIdea[],
  assessments: Array<Record<string, unknown>>,
): Record<string, unknown> {
  return {
    ...legacyContract,
    schemaVersion: "autophysicist-idea-selection-v2",
    ...(legacyContract.selectionMode === "composite"
      ? { loadBearingIntegrationMechanism: "Each constituent supplies one indispensable link in the same causal result chain." }
      : {}),
    constituents: sourceIdeas.map((sourceIdea, index) =>
      dualAxisConstituent(sourceIdea, assessments[index])),
  };
}

function constituent(
  sourceIdea: ResearchIdea,
  assessment: ReturnType<typeof noveltyAssessment>,
): Record<string, unknown> {
  return {
    ideaId: sourceIdea.id,
    ideaTitle: sourceIdea.title,
    contribution: `${sourceIdea.title} supplies one indispensable part of the unified result.`,
    noveltyStatus: assessment.noveltyStatus,
    recommendation: assessment.recommendation,
    evidenceAnchorIdentifiers: assessment.closestLiteratureAnchors.map((anchor) => anchor.identifier),
    remainingRisk: `${sourceIdea.title} retains its own closest-work and coverage risk.`,
  };
}

function sharedContractFields() {
  return {
    schemaVersion: "autophysicist-idea-selection-v1",
    synergyIncrement: "The constituents close different indispensable links in one result chain.",
    minimalSufficiencyRationale: "Removing any constituent breaks the journal-level central deliverable.",
    antiBundlingRationale: "Every constituent feeds the same physical question, claim, and result figure.",
    consolidatedNoveltyBoundary: "Only the bounded title-and-abstract evidence boundary is authorized.",
    selectionRationale: "This is the smallest scientifically sufficient target.",
  };
}

function singleContract(
  sourceIdea: ResearchIdea,
  assessment: ReturnType<typeof noveltyAssessment>,
): Record<string, unknown> {
  return {
    ...sharedContractFields(),
    selectionMode: "single",
    constituentIdeaIds: [sourceIdea.id],
    constituents: [constituent(sourceIdea, assessment)],
    journalLevelPotential: "journal_candidate",
    selectedIdeaId: sourceIdea.id,
    selectedIdeaTitle: sourceIdea.title,
    requiresConsolidatedNoveltyRecheck: false,
  };
}

function consolidatedTarget(id = "idea-composite"): Record<string, unknown> {
  return {
    id,
    title: "Unified constituent target",
    summary: "One integrated result, not parallel mini-projects.",
    motivation: "The integration reaches the journal-level physics requirement.",
    firstStep: "Derive the common observable used by both mechanisms.",
    risks: "Both constituent risks and the integration risk remain explicit.",
    requiredSourceData: "The union of the two authorized evidence routes.",
    optionalData: "One non-load-bearing comparison.",
    dataSufficiency: "conditional_source_theory",
    loadBearingFeasibility: {
      centralDeliverable: "One integrated journal-level prediction",
      dependencies: [{
        id: "LB-C",
        description: "Shared observable mapping",
        role: "integration",
        authorityStatus: "requires_new_derivation",
        evidenceRoute: "Derivation Plan",
        failureConsequence: "The synthesis loses its unified central claim.",
      }],
      verdict: "plausible",
      rationale: "Both contributions meet at one calculable observable.",
      journalLevelFallback: "A bounded analytic integration result.",
      retargetTrigger: "The common observable cannot be derived.",
    },
    references: [],
  };
}

function compositeContract(
  ideas: ResearchIdea[],
  assessments: Array<ReturnType<typeof noveltyAssessment>>,
): Record<string, unknown> {
  const consolidatedIdea = consolidatedTarget();
  return {
    ...sharedContractFields(),
    selectionMode: "composite",
    constituentIdeaIds: ideas.map((entry) => entry.id),
    constituents: ideas.map((entry, index) => constituent(entry, assessments[index])),
    journalLevelPotential: "journal_candidate",
    selectedIdeaId: consolidatedIdea.id,
    selectedIdeaTitle: consolidatedIdea.title,
    requiresConsolidatedNoveltyRecheck: true,
    consolidatedIdea,
  };
}

function regenerateRequiredContract(): Record<string, unknown> {
  return {
    ...sharedContractFields(),
    schemaVersion: "autophysicist-idea-selection-v2",
    selectionMode: "none",
    constituentIdeaIds: [],
    constituents: [],
    companionSections: [],
    journalLevelPotential: "regenerate_required",
    selectedIdeaId: "",
    selectedIdeaTitle: "",
    requiresConsolidatedNoveltyRecheck: false,
  };
}

test("single selection remains legal only for one advanced provisionally novel idea", () => {
  const sourceIdea = idea("idea-1", "Standalone target");
  const advanced = noveltyAssessment(sourceIdea, "advance", "provisionally_novel");
  assert.deepEqual(
    validateIdeaSelectionContractArtifactJson(
      singleContract(sourceIdea, advanced),
      [sourceIdea],
      noveltyArtifact([advanced]),
    ),
    [],
  );

  const reserved = noveltyAssessment(sourceIdea, "reserve", "incremental");
  const issues = validateIdeaSelectionContractArtifactJson(
    singleContract(sourceIdea, reserved),
    [sourceIdea],
    noveltyArtifact([reserved]),
  );
  assert.ok(issues.includes(IDEA_SELECTION_CONTRACT_MESSAGES.singleSelectionLegacyRequirements));

  const blockedIdea = idea("idea-blocked", "Blocked standalone target", "blocked");
  const blockedAssessment = noveltyAssessment(blockedIdea, "advance", "provisionally_novel");
  assert.ok(
    validateIdeaSelectionContractArtifactJson(
      singleContract(blockedIdea, blockedAssessment),
      [blockedIdea],
      noveltyArtifact([blockedAssessment]),
    ).includes(IDEA_SELECTION_CONTRACT_MESSAGES.singleSelectionCannotFreezeBlockedCandidate),
  );
});

test("v2 dual-axis authority distinguishes standalone and composite eligibility without legacy promotion", () => {
  const standalone = idea("idea-1", "Standalone target");
  const complementary = idea("idea-2", "Complementary target");
  const standaloneAssessment = dualAxisAssessment(
    standalone,
    "advance",
    "constituent_eligible",
  );
  const complementaryAssessment = dualAxisAssessment(
    complementary,
    "standalone_insufficient",
    "constituent_eligible",
    "incremental",
  );
  const completeNovelty = dualAxisNoveltyArtifact(
    [standalone, complementary],
    [standaloneAssessment, complementaryAssessment],
  );

  const validSingle = asDualAxisContract(
    singleContract(
      standalone,
      noveltyAssessment(standalone, "advance", "provisionally_novel"),
    ),
    [standalone],
    [standaloneAssessment],
  );
  assert.deepEqual(
    validateIdeaSelectionContractArtifactJson(
      validSingle,
      [standalone, complementary],
      completeNovelty,
      [standalone, complementary],
    ),
    [],
  );
  const v2SingleWithNullConsolidatedField = {
    ...validSingle,
    consolidatedIdea: null,
  };
  assert.ok(
    validateIdeaSelectionContractArtifactJson(
      v2SingleWithNullConsolidatedField,
      [standalone, complementary],
      completeNovelty,
      [standalone, complementary],
    ).includes(IDEA_SELECTION_CONTRACT_MESSAGES.singleSelectionMustNotAuthorConsolidatedIdea),
  );

  const invalidSingle = asDualAxisContract(
    singleContract(
      complementary,
      noveltyAssessment(complementary, "reserve", "incremental"),
    ),
    [complementary],
    [complementaryAssessment],
  );
  assert.ok(
    validateIdeaSelectionContractArtifactJson(
      invalidSingle,
      [standalone, complementary],
      completeNovelty,
      [standalone, complementary],
    ).includes(IDEA_SELECTION_CONTRACT_MESSAGES.singleSelectionDualAxisRequirements),
  );

  const validComposite = asDualAxisContract(
    compositeContract(
      [standalone, complementary],
      [
        noveltyAssessment(standalone, "advance", "provisionally_novel"),
        noveltyAssessment(complementary, "reserve", "incremental"),
      ],
    ),
    [standalone, complementary],
    [standaloneAssessment, complementaryAssessment],
  );
  assert.deepEqual(
    validateIdeaSelectionContractArtifactJson(
      validComposite,
      [standalone, complementary],
      completeNovelty,
      [standalone, complementary],
    ),
    [],
    "a standalone-insufficient idea remains legal when its independent synthesis axis is constituent_eligible",
  );

  const signatureDrift = structuredClone(validComposite);
  (signatureDrift.constituents as Array<Record<string, unknown>>)[1].ideaSemanticSignature =
    "ideaSemanticIdentityProjection_v1:drift";
  assert.ok(
    validateIdeaSelectionContractArtifactJson(
      signatureDrift,
      [standalone, complementary],
      completeNovelty,
      [standalone, complementary],
    ).includes(IDEA_SELECTION_CONTRACT_MESSAGES.constituentMustPreserveIdeaSemanticSignature(
      complementary.id,
      buildResearchIdeaSemanticSignature(complementary),
    )),
  );

  const legacyOnlyNovelty = noveltyArtifact([
    noveltyAssessment(standalone, "advance", "provisionally_novel"),
    noveltyAssessment(complementary, "reserve", "incremental"),
  ]);
  assert.ok(
    validateIdeaSelectionContractArtifactJson(
      validComposite,
      [standalone, complementary],
      legacyOnlyNovelty,
      [standalone, complementary],
    ).includes(IDEA_SELECTION_CONTRACT_MESSAGES.v2RequiresCompleteDualAxisAuthority),
  );
});

test("v2 companion is singular, non-central, removal-safe, and lossless for novelty risks", () => {
  const primary = idea("idea-1", "Primary target");
  const companion = idea("idea-2", "Bounded robustness section");
  const primaryAssessment = dualAxisAssessment(
    primary,
    "advance",
    "constituent_eligible",
  );
  const companionAssessment = dualAxisAssessment(
    companion,
    "reserve",
    "companion_only",
    "incremental",
  );
  const novelty = dualAxisNoveltyArtifact(
    [primary, companion],
    [primaryAssessment, companionAssessment],
  );
  const contract = asDualAxisContract(
    singleContract(
      primary,
      noveltyAssessment(primary, "advance", "provisionally_novel"),
    ),
    [primary],
    [primaryAssessment],
  );
  const companionRecord = {
    ideaId: companion.id,
    ideaTitle: companion.title,
    ideaSemanticSignature: companionAssessment.ideaSemanticSignature,
    standaloneRecommendation: companionAssessment.standaloneRecommendation,
    synthesisEligibility: companionAssessment.synthesisEligibility,
    sectionScope: "One bounded robustness section.",
    scientificPurpose: "Stress-test the same central observable without changing it.",
    incrementalCost: "One deterministic rerun.",
    costJustification: "It reuses the primary pipeline and adds no load-bearing evidence.",
    evidenceAnchorIdentifiers: (
      companionAssessment.closestLiteratureAnchors as Array<Record<string, unknown>>
    ).map((anchor) => anchor.identifier),
    riskAdvisories: [dualAxisRiskAdvisory(companion)],
    prohibitedOverclaims: structuredClone(companionAssessment.prohibitedOverclaims),
    unresolvedObligations: structuredClone(companionAssessment.unresolvedObligations),
    removalTest: {
      centralQuestionUnchanged: true,
      primaryObservableUnchanged: true,
      centralClaimUnchanged: true,
      minimumEvidencePackageUnchanged: true,
      journalTargetClassUnchanged: true,
      rationale: "Deleting the section leaves the complete primary contract unchanged.",
    },
  };
  contract.companionSections = [companionRecord];
  assert.deepEqual(
    validateIdeaSelectionContractArtifactJson(
      contract,
      [primary],
      novelty,
      [primary, companion],
    ),
    [],
  );

  const tooMany = structuredClone(contract);
  tooMany.companionSections = [companionRecord, structuredClone(companionRecord)];
  assert.ok(
    validateIdeaSelectionContractArtifactJson(
      tooMany,
      [primary],
      novelty,
      [primary, companion],
    ).includes(IDEA_SELECTION_CONTRACT_MESSAGES.companionSectionsAtMostOne),
  );

  const failedRemoval = structuredClone(contract);
  (((failedRemoval.companionSections as Array<Record<string, unknown>>)[0]
    .removalTest as Record<string, unknown>).centralClaimUnchanged) = false;
  assert.ok(
    validateIdeaSelectionContractArtifactJson(
      failedRemoval,
      [primary],
      novelty,
      [primary, companion],
    ).includes(IDEA_SELECTION_CONTRACT_MESSAGES.companionSectionMustPassRemovalTest(0)),
  );

  const droppedRisk = structuredClone(contract);
  (droppedRisk.companionSections as Array<Record<string, unknown>>)[0].riskAdvisories = [];
  assert.ok(
    validateIdeaSelectionContractArtifactJson(
      droppedRisk,
      [primary],
      novelty,
      [primary, companion],
    ).includes(IDEA_SELECTION_CONTRACT_MESSAGES.companionSectionMustPreserveExactly(0, "riskAdvisories")),
  );

  const droppedObligation = structuredClone(contract);
  delete (droppedObligation.companionSections as Array<Record<string, unknown>>)[0]
    .unresolvedObligations;
  assert.ok(
    validateIdeaSelectionContractArtifactJson(
      droppedObligation,
      [primary],
      novelty,
      [primary, companion],
    ).includes(IDEA_SELECTION_CONTRACT_MESSAGES.mustBeExplicitArray(
      "ideaSelectionContract.companionSections[0].unresolvedObligations",
    )),
  );
});

test("two- and three-constituent combinations are legal when they are minimal coherent synthesis", () => {
  const ideas = [
    idea("idea-1", "Mechanism target"),
    idea("idea-2", "Observable target"),
    idea("idea-3", "Validation target"),
  ];
  const assessments = [
    noveltyAssessment(ideas[0], "advance", "provisionally_novel"),
    noveltyAssessment(ideas[1], "reserve", "incremental"),
    noveltyAssessment(ideas[2], "advance", "incremental"),
  ];
  for (const count of [2, 3]) {
    assert.deepEqual(
      validateIdeaSelectionContractArtifactJson(
        compositeContract(ideas.slice(0, count), assessments.slice(0, count)),
        ideas,
        noveltyArtifact(assessments),
      ),
      [],
    );
  }
});

test("an all-reserve eligible pool reaches composite selection without an advance fallback", () => {
  const ideas = [1, 2, 3, 4, 5].map((index) => idea(`idea-${index}`, `Candidate ${index}`));
  const assessments = [
    noveltyAssessment(ideas[0], "reserve", "incremental"),
    noveltyAssessment(ideas[1], "reserve", "too_close"),
    noveltyAssessment(ideas[2], "reject", "too_close"),
    noveltyAssessment(ideas[3], "reject", "too_close"),
    noveltyAssessment(ideas[4], "reject", "too_close"),
  ];
  const service = new OrchestratorService({} as never, {} as never, {} as never, {} as never);
  const board = (service as unknown as {
    buildIdeaPriorArtBoardFromNoveltyArtifact: (
      sourceIdeas: ResearchIdea[],
      artifact: Record<string, unknown>,
    ) => { ideas: ResearchIdea[]; rejectedIdeas: Array<{ idea: ResearchIdea }> };
  }).buildIdeaPriorArtBoardFromNoveltyArtifact(ideas, noveltyArtifact(assessments));

  assert.deepEqual(board.ideas.map((entry) => entry.id), ["idea-1", "idea-2"]);
  assert.deepEqual(board.rejectedIdeas.map((entry) => entry.idea.id), ["idea-3", "idea-4", "idea-5"]);
  assert.deepEqual(
    validateIdeaSelectionContractArtifactJson(
      compositeContract(ideas.slice(0, 2), assessments.slice(0, 2)),
      board.ideas,
      noveltyArtifact(assessments),
      ideas,
    ),
    [],
  );
});

test("Idea Selection rejects more than three constituents and rejects unreviewed or rejected inputs", () => {
  const ideas = [1, 2, 3, 4].map((index) => idea(`idea-${index}`, `Candidate ${index}`));
  const assessments = ideas.map((entry) => noveltyAssessment(entry, "advance", "provisionally_novel"));
  const tooMany = validateIdeaSelectionContractArtifactJson(
    compositeContract(ideas, assessments),
    ideas,
    noveltyArtifact(assessments),
  );
  assert.ok(tooMany.includes(IDEA_SELECTION_CONTRACT_MESSAGES.constituentCountMustBeOneToThree));
  assert.ok(tooMany.includes(IDEA_SELECTION_CONTRACT_MESSAGES.compositeSelectionTwoOrThreeConstituents));

  const rejected = noveltyAssessment(ideas[1], "reject", "too_close");
  const rejectedIssues = validateIdeaSelectionContractArtifactJson(
    compositeContract(ideas.slice(0, 2), [assessments[0], rejected]),
    ideas,
    noveltyArtifact([assessments[0], rejected]),
  );
  assert.ok(rejectedIssues.includes(
    IDEA_SELECTION_CONTRACT_MESSAGES.constituentIneligibleNoveltyRecommendation("idea-2", "reject"),
  ));

  const unreviewedIssues = validateIdeaSelectionContractArtifactJson(
    compositeContract(ideas.slice(0, 2), assessments.slice(0, 2)),
    ideas,
    noveltyArtifact([assessments[0]]),
  );
  assert.ok(unreviewedIssues.includes(
    IDEA_SELECTION_CONTRACT_MESSAGES.constituentLacksNoveltyAssessment("idea-2"),
  ));
});

test("constituent risks and closest-work identities cannot be dropped or averaged away", () => {
  const sourceIdeas = [idea("idea-1", "First target"), idea("idea-2", "Second target")];
  const assessments = [
    noveltyAssessment(sourceIdeas[0], "advance", "provisionally_novel"),
    noveltyAssessment(sourceIdeas[1], "reserve", "incremental"),
  ];
  const missingRisk = compositeContract(sourceIdeas, assessments);
  (missingRisk.constituents as Array<Record<string, unknown>>)[1].remainingRisk = "";
  assert.ok(
    validateIdeaSelectionContractArtifactJson(
      missingRisk,
      sourceIdeas,
      noveltyArtifact(assessments),
    ).includes(IDEA_SELECTION_CONTRACT_MESSAGES.mustBeNonEmpty(
      "ideaSelectionContract constituent idea-2 remainingRisk",
    )),
  );

  const missingAnchor = compositeContract(sourceIdeas, assessments);
  (missingAnchor.constituents as Array<Record<string, unknown>>)[0].evidenceAnchorIdentifiers = [];
  assert.ok(
    validateIdeaSelectionContractArtifactJson(
      missingAnchor,
      sourceIdeas,
      noveltyArtifact(assessments),
    ).includes(IDEA_SELECTION_CONTRACT_MESSAGES.constituentMustBindClosestWorkIdentifiersOnce("idea-1")),
  );

  const malformedAnchor = compositeContract(sourceIdeas, assessments);
  (malformedAnchor.constituents as Array<Record<string, unknown>>)[0].evidenceAnchorIdentifiers = [{}];
  assert.ok(
    validateIdeaSelectionContractArtifactJson(
      malformedAnchor,
      sourceIdeas,
      noveltyArtifact(assessments),
    ).includes(IDEA_SELECTION_CONTRACT_MESSAGES.mustBeNonEmptyString(
      "ideaSelectionContract constituent idea-1 evidenceAnchorIdentifiers[0]",
    )),
  );
});

test("composite selection requires anti-bundling rationale, an unblocked route, and target recheck", () => {
  const blockedIdeas = [
    idea("idea-1", "Blocked first", "blocked"),
    idea("idea-2", "Blocked second", "blocked"),
  ];
  const assessments = [
    noveltyAssessment(blockedIdeas[0], "advance", "provisionally_novel"),
    noveltyAssessment(blockedIdeas[1], "reserve", "incremental"),
  ];
  const contract = compositeContract(blockedIdeas, assessments);
  contract.antiBundlingRationale = "";
  contract.requiresConsolidatedNoveltyRecheck = false;
  ((contract.consolidatedIdea as Record<string, unknown>).loadBearingFeasibility as Record<string, unknown>).verdict = "blocked";
  const issues = validateIdeaSelectionContractArtifactJson(
    contract,
    blockedIdeas,
    noveltyArtifact(assessments),
  );
  assert.ok(issues.includes(
    IDEA_SELECTION_CONTRACT_MESSAGES.mustBeNonEmptyString("ideaSelectionContract.antiBundlingRationale"),
  ));
  assert.ok(issues.includes(IDEA_SELECTION_CONTRACT_MESSAGES.compositeCannotBeAllBlocked));
  assert.ok(issues.includes(IDEA_SELECTION_CONTRACT_MESSAGES.consolidatedFeasibilityVerdictCannotBeBlocked));
  assert.ok(issues.includes(IDEA_SELECTION_CONTRACT_MESSAGES.compositeRecheckMustBeTrue));

  const malformedDependency = compositeContract(blockedIdeas, assessments);
  ((malformedDependency.consolidatedIdea as Record<string, unknown>).loadBearingFeasibility as Record<string, unknown>).dependencies = [{}];
  assert.ok(
    validateIdeaSelectionContractArtifactJson(
      malformedDependency,
      blockedIdeas,
      noveltyArtifact(assessments),
    ).includes(IDEA_SELECTION_CONTRACT_MESSAGES.consolidatedFeasibilityMustBeComplete),
  );
});

test("an optimistic plausible self-report cannot freeze a single selection whose own dependency inventory is unrouted", () => {
  const optimistic = ideaWithDependencyAuthorityStatuses(
    "idea-floor",
    "Optimistic standalone target",
    ["available_in_source", "requires_external_data", "unresolved"],
  );
  assert.equal(optimistic.loadBearingFeasibility?.verdict, "plausible");
  const advanced = noveltyAssessment(optimistic, "advance", "provisionally_novel");
  assert.ok(
    validateIdeaSelectionContractArtifactJson(
      singleContract(optimistic, advanced),
      [optimistic],
      noveltyArtifact([advanced]),
    ).includes(IDEA_SELECTION_CONTRACT_MESSAGES.singleSelectionCannotFreezeBlockedCandidate),
  );

  // One unrouted link is only the fragile floor, which the middle verdict can still carry, so
  // the blocking floor must not fire on it.
  const singleUnrouted = ideaWithDependencyAuthorityStatuses(
    "idea-floor",
    "Single unrouted link target",
    ["available_in_source", "unresolved"],
  );
  const singleAdvanced = noveltyAssessment(singleUnrouted, "advance", "provisionally_novel");
  assert.deepEqual(
    validateIdeaSelectionContractArtifactJson(
      singleContract(singleUnrouted, singleAdvanced),
      [singleUnrouted],
      noveltyArtifact([singleAdvanced]),
    ),
    [],
  );
});

test("a consolidated idea cannot self-report a verdict more optimistic than its own dependency authorityStatus inventory", () => {
  const sourceIdeas = [idea("idea-1", "First target"), idea("idea-2", "Second target")];
  const assessments = [
    noveltyAssessment(sourceIdeas[0], "advance", "provisionally_novel"),
    noveltyAssessment(sourceIdeas[1], "reserve", "incremental"),
  ];

  const fragileFloor = overrideConsolidatedDependencies(
    compositeContract(sourceIdeas, assessments),
    ["available_in_source", "unresolved"],
  );
  assert.match(
    validateIdeaSelectionContractArtifactJson(
      fragileFloor,
      sourceIdeas,
      noveltyArtifact(assessments),
    ).join("\n"),
    /verdict plausible is more optimistic than the fragile floor forced by its own dependency authorityStatus inventory/,
  );

  const blockedFloor = overrideConsolidatedDependencies(
    compositeContract(sourceIdeas, assessments),
    ["requires_external_data", "unresolved"],
  );
  ((blockedFloor.consolidatedIdea as Record<string, unknown>)
    .loadBearingFeasibility as Record<string, unknown>).verdict = "fragile";
  assert.match(
    validateIdeaSelectionContractArtifactJson(
      blockedFloor,
      sourceIdeas,
      noveltyArtifact(assessments),
    ).join("\n"),
    /verdict fragile is more optimistic than the blocked floor forced by its own dependency authorityStatus inventory/,
  );
});

test("the load-bearing feasibility floor leaves secured dependencies and self-performed derivations unblocked", () => {
  const secured = ideaWithDependencyAuthorityStatuses(
    "idea-secured",
    "Fully routed standalone target",
    ["available_in_source", "available_in_public_authority", "requires_new_derivation"],
  );
  const advanced = noveltyAssessment(secured, "advance", "provisionally_novel");
  assert.deepEqual(
    validateIdeaSelectionContractArtifactJson(
      singleContract(secured, advanced),
      [secured],
      noveltyArtifact([advanced]),
    ),
    [],
  );

  const compositeIdeas = [
    ideaWithDependencyAuthorityStatuses("idea-1", "Secured mechanism target", [
      "available_in_source",
      "requires_new_derivation",
    ]),
    ideaWithDependencyAuthorityStatuses("idea-2", "Secured observable target", [
      "available_in_public_authority",
      "requires_new_derivation",
    ]),
  ];
  const compositeAssessments = [
    noveltyAssessment(compositeIdeas[0], "advance", "provisionally_novel"),
    noveltyAssessment(compositeIdeas[1], "reserve", "incremental"),
  ];
  const securedComposite = overrideConsolidatedDependencies(
    compositeContract(compositeIdeas, compositeAssessments),
    ["available_in_source", "available_in_public_authority", "requires_new_derivation"],
  );
  assert.deepEqual(
    validateIdeaSelectionContractArtifactJson(
      securedComposite,
      compositeIdeas,
      noveltyArtifact(compositeAssessments),
    ),
    [],
  );
});

test("a composite target ID cannot collide with any generated candidate and has no fabricated score", () => {
  const sourceIdeas = [
    idea("idea-1", "First target"),
    idea("idea-2", "Second target"),
    idea("idea-3", "Rejected target"),
  ];
  sourceIdeas[0].aiScores = [{
    reviewerId: "reviewer",
    reviewerLabel: "Reviewer",
    reviewerType: "ai",
    scores: { novelty: 8, feasibility: 7, researchValue: 9, total: 24 },
    comment: "Constituent-only score.",
  }];
  const assessments = [
    noveltyAssessment(sourceIdeas[0], "advance", "provisionally_novel"),
    noveltyAssessment(sourceIdeas[1], "reserve", "incremental"),
    noveltyAssessment(sourceIdeas[2], "reject", "too_close"),
  ];
  const collision = compositeContract(sourceIdeas.slice(0, 2), assessments.slice(0, 2));
  collision.selectedIdeaId = sourceIdeas[2].id;
  collision.selectedIdeaTitle = "Unified constituent target";
  (collision.consolidatedIdea as Record<string, unknown>).id = sourceIdeas[2].id;
  assert.ok(
    validateIdeaSelectionContractArtifactJson(
      collision,
      sourceIdeas.slice(0, 2),
      noveltyArtifact(assessments),
      sourceIdeas,
    ).includes(IDEA_SELECTION_CONTRACT_MESSAGES.consolidatedIdeaIdMustBeNewIdentity),
  );

  const valid = compositeContract(sourceIdeas.slice(0, 2), assessments.slice(0, 2));
  const materialized = materializeIdeaSelectionContract(
    valid,
    sourceIdeas.slice(0, 2),
    { id: "chair", label: "ChairAI" },
  );
  assert.deepEqual(materialized.selectedIdea?.aiScores, []);
  assert.deepEqual(materialized.selectedIdea?.aggregateScore, {
    novelty: 0,
    feasibility: 0,
    researchValue: 0,
    total: 0,
  });
});

test("v2 regenerate-required selection is a canonical zero-constituent non-selection", () => {
  const sourceIdea = idea("idea-1", "Insufficient board");
  const assessment = dualAxisAssessment(
    sourceIdea,
    "reserve",
    "constituent_eligible",
    "incremental",
  );
  const novelty = dualAxisNoveltyArtifact([sourceIdea], [assessment]);
  const valid = regenerateRequiredContract();
  assert.deepEqual(
    validateIdeaSelectionContractArtifactJson(valid, [sourceIdea], novelty),
    [],
  );
  assert.equal("consolidatedIdea" in valid, false);
  assert.deepEqual(valid.constituentIdeaIds, []);
  assert.deepEqual(valid.constituents, []);
  assert.deepEqual(valid.companionSections, []);
  assert.equal(valid.requiresConsolidatedNoveltyRecheck, false);

  const materialized = materializeIdeaSelectionContract(
    valid,
    [sourceIdea],
    { id: "chair", label: "ChairAI" },
  );
  assert.equal(materialized.selectedIdea, undefined);
  assert.equal(materialized.contract.selectionMode, "none");
  assert.deepEqual(materialized.contract.constituentIdeaIds, []);
});

test("regenerate-required and journal-candidate modes cannot masquerade as each other", () => {
  const sourceIdea = idea("idea-1", "Insufficient board");
  const assessment = dualAxisAssessment(
    sourceIdea,
    "reserve",
    "constituent_eligible",
    "incremental",
  );
  const novelty = dualAxisNoveltyArtifact([sourceIdea], [assessment]);
  const valid = regenerateRequiredContract();

  const regenerateSingle = { ...valid, selectionMode: "single" };
  assert.ok(
    validateIdeaSelectionContractArtifactJson(regenerateSingle, [sourceIdea], novelty)
      .includes(IDEA_SELECTION_CONTRACT_MESSAGES.regenerateSelectionModeMustBeNone),
  );

  const regenerateWithConstituent = {
    ...valid,
    constituentIdeaIds: [sourceIdea.id],
    constituents: [dualAxisConstituent(sourceIdea, assessment)],
  };
  assert.ok(
    validateIdeaSelectionContractArtifactJson(
      regenerateWithConstituent,
      [sourceIdea],
      novelty,
    ).includes(IDEA_SELECTION_CONTRACT_MESSAGES.regenerateConstituentArraysMustBeEmpty),
  );

  const regenerateWithCompanion = {
    ...valid,
    companionSections: [{
      ideaId: sourceIdea.id,
      sectionScope: "A bounded non-central section.",
      costJustification: "The section is cheap but cannot survive a regeneration decision.",
    }],
  };
  assert.ok(
    validateIdeaSelectionContractArtifactJson(
      regenerateWithCompanion,
      [sourceIdea],
      novelty,
    ).includes(IDEA_SELECTION_CONTRACT_MESSAGES.regenerateCompanionSectionsMustBeEmpty),
  );

  const journalCandidateNone = {
    ...valid,
    journalLevelPotential: "journal_candidate",
  };
  assert.ok(
    validateIdeaSelectionContractArtifactJson(journalCandidateNone, [sourceIdea], novelty)
      .includes(IDEA_SELECTION_CONTRACT_MESSAGES.journalCandidateSelectionModeMustBeSingleOrComposite),
  );

  const invalidFrozenTarget = {
    ...valid,
    selectedIdeaId: sourceIdea.id,
    selectedIdeaTitle: sourceIdea.title,
    consolidatedIdea: consolidatedTarget(),
    requiresConsolidatedNoveltyRecheck: true,
  };
  const frozenIssues = validateIdeaSelectionContractArtifactJson(
    invalidFrozenTarget,
    [sourceIdea],
    novelty,
  );
  assert.ok(frozenIssues.includes(IDEA_SELECTION_CONTRACT_MESSAGES.regenerateMustNotFreezeConsolidatedIdea));
  assert.ok(frozenIssues.includes(IDEA_SELECTION_CONTRACT_MESSAGES.regenerateCannotRequestRecheck));
  assert.ok(frozenIssues.includes(IDEA_SELECTION_CONTRACT_MESSAGES.regenerateMustLeaveSelectionEmpty));

  for (const consolidatedIdea of ["none", null, []]) {
    const invalidFieldPresence = {
      ...valid,
      consolidatedIdea,
    };
    assert.ok(
      validateIdeaSelectionContractArtifactJson(
        invalidFieldPresence,
        [sourceIdea],
        novelty,
      ).includes(IDEA_SELECTION_CONTRACT_MESSAGES.regenerateMustNotFreezeConsolidatedIdea),
      "regenerate_required must omit consolidatedIdea instead of disguising it with a non-object value",
    );
  }

  const invalidIntegrationMechanism = {
    ...valid,
    loadBearingIntegrationMechanism: { value: "none" },
  };
  assert.ok(
    validateIdeaSelectionContractArtifactJson(
      invalidIntegrationMechanism,
      [sourceIdea],
      novelty,
    ).includes(IDEA_SELECTION_CONTRACT_MESSAGES.v2IntegrationMechanismMustBeStringWhenPresent),
  );
});

test("manual continue regenerates a strict board while rerun preserves the board and retries Selection", async () => {
  const sourceIdea = idea("idea-1", "Insufficient board");
  const buildSession = (autoResearchEnabled: boolean): ResearchSession => ({
    id: autoResearchEnabled ? "auto-regenerate-selection" : "manual-regenerate-selection",
    autoResearchEnabled,
    workflow: {
      stage: "idea_generation_confirmation",
      topicPrompt: "",
      topicSummary: "Accepted source digest.",
      documentSummary: "Accepted source digest.",
      ideas: [sourceIdea],
      topIdeaIds: [sourceIdea.id],
      rejectedIdeaIds: [],
      selectedIdeaId: undefined,
      ideaSelectionContract: regenerateRequiredContract(),
      ideaLedger: [{ ideaId: sourceIdea.id, status: "prior_art_provisional" }],
      noveltyContextCheckPath: "novelty-context.pdf",
      pendingCustomIdeaText: "",
    },
    documents: [],
    messages: [],
    activity: [],
  } as unknown as ResearchSession);
  const models = [{
    id: "chair",
    label: "ChairAI",
    provider: "openai-compatible",
    model: "test-model",
    baseUrl: "https://provider.invalid/v1",
    apiKey: "test-only",
  }] as never;

  const manualStorage = {
    appendMessage: () => undefined,
    logMessageActivity: () => undefined,
    saveSession: async (session: ResearchSession) => session,
  };
  const manualService = new OrchestratorService(
    manualStorage as never,
    {} as never,
    {} as never,
    {} as never,
  );
  const manualStarts: string[] = [];
  const manualInternal = manualService as unknown as {
    recoverKnownWorkflowArtifactPaths(session: ResearchSession): Promise<boolean>;
    startBackgroundWorkflowGenerationRun(
      session: ResearchSession,
      models: unknown[],
      kind: string,
    ): Promise<ResearchSession>;
  };
  manualInternal.recoverKnownWorkflowArtifactPaths = async () => false;
  manualInternal.startBackgroundWorkflowGenerationRun = async (session, _models, kind) => {
    manualStarts.push(kind);
    assert.equal(session.workflow.ideaSelectionContract, undefined);
    return session;
  };
  for (const token of ["continue", "1"]) {
    const manualSession = buildSession(false);
    await manualService.advanceResearchWorkflow(
      manualSession,
      models,
      token,
      "chair",
      undefined,
      { skipUserMessage: true },
    );
    assert.equal(manualStarts.at(-1), "idea_generation");
    assert.equal(manualSession.workflow.ideaSelectionContract, undefined);
  }

  for (const token of ["rerun", "2"]) {
    const rerunSession = buildSession(false);
    const preservedIdeas = structuredClone(rerunSession.workflow.ideas);
    const preservedLedger = structuredClone(rerunSession.workflow.ideaLedger);
    const preservedNoveltyPath = rerunSession.workflow.noveltyContextCheckPath;
    await manualService.advanceResearchWorkflow(
      rerunSession,
      models,
      token,
      "chair",
      undefined,
      { skipUserMessage: true },
    );
    assert.equal(manualStarts.at(-1), "idea_confirm");
    assert.equal(rerunSession.workflow.ideaSelectionContract, undefined);
    assert.equal(rerunSession.workflow.selectedIdeaId, undefined);
    assert.deepEqual(rerunSession.workflow.ideas, preservedIdeas);
    assert.deepEqual(rerunSession.workflow.ideaLedger, preservedLedger);
    assert.equal(rerunSession.workflow.noveltyContextCheckPath, preservedNoveltyPath);
  }
  assert.deepEqual(manualStarts, [
    "idea_generation",
    "idea_generation",
    "idea_confirm",
    "idea_confirm",
  ]);
});

test("Auto Research regenerates a persisted non-selection board", async () => {
  const sourceIdea = idea("idea-1", "Insufficient board");
  const buildSession = (): ResearchSession => ({
    id: "auto-regenerate-selection",
    autoResearchEnabled: true,
    workflow: {
      stage: "idea_generation_confirmation",
      topicPrompt: "",
      topicSummary: "Accepted source digest.",
      documentSummary: "Accepted source digest.",
      ideas: [sourceIdea],
      topIdeaIds: [sourceIdea.id],
      rejectedIdeaIds: [],
      selectedIdeaId: undefined,
      ideaSelectionContract: regenerateRequiredContract(),
      ideaLedger: [{ ideaId: sourceIdea.id, status: "prior_art_provisional" }],
      pendingCustomIdeaText: "",
    },
    documents: [],
    messages: [],
    activity: [],
  } as unknown as ResearchSession);
  const models = [{
    id: "chair",
    label: "ChairAI",
    provider: "openai-compatible",
    model: "test-model",
    baseUrl: "https://provider.invalid/v1",
    apiKey: "test-only",
  }] as never;

  const autoSession = buildSession();
  autoSession.workflow.generationRun = {
    id: "completed-idea-selection",
    kind: "idea_confirm",
    status: "completed",
    participantModelIds: ["chair"],
    chairAiModelId: "chair",
    startedAt: "2026-08-30T00:00:00.000Z",
    updatedAt: "2026-08-30T00:01:00.000Z",
    finishedAt: "2026-08-30T00:01:00.000Z",
    summary: "Idea Selection requested regeneration.",
    issues: [],
  };
  const autoStorage = {
    getSession: async () => autoSession,
    saveSession: async (session: ResearchSession) => session,
    appendActivity: () => undefined,
    appendMessage: () => undefined,
    logMessageActivity: () => undefined,
  };
  const autoService = new OrchestratorService(
    autoStorage as never,
    {} as never,
    {} as never,
    {} as never,
  );
  const autoStarts: string[] = [];
  const autoInternal = autoService as unknown as {
    reconcileWorkflowRuntime(session: ResearchSession): Promise<ResearchSession>;
    startBackgroundWorkflowGenerationRun(
      session: ResearchSession,
      models: unknown[],
      kind: string,
    ): Promise<ResearchSession>;
  };
  autoInternal.reconcileWorkflowRuntime = async (session) => session;
  autoInternal.startBackgroundWorkflowGenerationRun = async (session, _models, kind) => {
    autoStarts.push(kind);
    assert.equal(session.workflow.ideaSelectionContract, undefined);
    session.workflow.generationRun = {
      ...autoSession.workflow.generationRun!,
      id: "new-idea-generation",
      kind: "idea_generation",
      status: "running",
      finishedAt: undefined,
    };
    return session;
  };
  await autoService.resumeWorkflowAutomation(autoSession, models, "chair");
  assert.deepEqual(autoStarts, ["idea_generation"]);
});

test("a regenerate-required checkpoint restates only its real continue and rerun routes", async () => {
  const sourceIdea = idea("idea-1", "Insufficient board");
  const buildSession = (): ResearchSession => ({
    id: "regenerate-selection-input-help",
    autoResearchEnabled: false,
    workflow: {
      stage: "idea_generation_confirmation",
      topicPrompt: "",
      topicSummary: "Accepted source digest.",
      documentSummary: "Accepted source digest.",
      ideas: [sourceIdea],
      topIdeaIds: [sourceIdea.id],
      rejectedIdeaIds: [],
      selectedIdeaId: undefined,
      ideaSelectionContract: regenerateRequiredContract(),
      ideaLedger: [{ ideaId: sourceIdea.id, status: "prior_art_provisional" }],
      pendingCustomIdeaText: "",
    },
    documents: [],
    messages: [],
    activity: [],
  } as unknown as ResearchSession);
  const messages: string[] = [];
  const storage = {
    appendMessage: (_session: ResearchSession, message: { content: string }) => {
      messages.push(message.content);
    },
    logMessageActivity: () => undefined,
    saveSession: async (saved: ResearchSession) => saved,
  };
  const service = new OrchestratorService(storage as never, {} as never, {} as never, {} as never);
  const internal = service as unknown as {
    recoverKnownWorkflowArtifactPaths(session: ResearchSession): Promise<boolean>;
    startBackgroundWorkflowGenerationRun(): Promise<ResearchSession>;
  };
  internal.recoverKnownWorkflowArtifactPaths = async () => false;
  internal.startBackgroundWorkflowGenerationRun = async () => {
    throw new Error("help-only input must not start a generation run");
  };
  const models = [{
    id: "chair",
    label: "ChairAI",
    provider: "openai-compatible",
    model: "test-model",
    baseUrl: "https://provider.invalid/v1",
    apiKey: "test-only",
  }] as never;

  for (const input of ["...", "not a control token"]) {
    const session = buildSession();
    await service.advanceResearchWorkflow(
      session,
      models,
      input,
      "chair",
      undefined,
      { skipUserMessage: true },
    );
    assert.ok(session.workflow.ideaSelectionContract);
  }
  assert.equal(messages.length, 2);
  for (const message of messages) {
    assert.match(message, /continue.*exactly 5 ideas/i);
    assert.match(message, /rerun.*Idea Selection/i);
    assert.doesNotMatch(message, /accept the current idea board and run the prior-art check/i);
  }
});

test("malformed persisted journal-candidate none mode fails closed before downstream Target work", async () => {
  const selected = idea("idea-1", "Persisted candidate");
  const assessment = dualAxisAssessment(
    selected,
    "advance",
    "constituent_eligible",
    "provisionally_novel",
  );
  const malformed = asDualAxisContract(
    singleContract(selected, noveltyAssessment(selected, "advance", "provisionally_novel")),
    [selected],
    [assessment],
  );
  malformed.selectionMode = "none";

  assert.equal(
    materializeIdeaSelectionContract(
      malformed,
      [selected],
      { id: "chair", label: "ChairAI" },
    ).selectedIdea,
    undefined,
  );

  const session = {
    id: "malformed-persisted-none-selection",
    workflow: {
      stage: "idea_confirm_selection",
      topicPrompt: "",
      topicSummary: "Accepted source digest.",
      documentSummary: "Accepted source digest.",
      ideas: [selected],
      topIdeaIds: [selected.id],
      rejectedIdeaIds: [],
      selectedIdeaId: selected.id,
      ideaSelectionContract: malformed,
      ideaLedger: [{ ideaId: selected.id, status: "prior_art_passed" }],
      pendingCustomIdeaText: "",
    },
    documents: [],
    messages: [],
    activity: [],
  } as unknown as ResearchSession;
  const storage = {
    appendMessage: () => undefined,
    logMessageActivity: () => undefined,
    saveSession: async (saved: ResearchSession) => saved,
  };
  const service = new OrchestratorService(storage as never, {} as never, {} as never, {} as never);
  const starts: string[] = [];
  const internal = service as unknown as {
    recoverKnownWorkflowArtifactPaths(session: ResearchSession): Promise<boolean>;
    startBackgroundWorkflowGenerationRun(
      session: ResearchSession,
      models: unknown[],
      kind: string,
    ): Promise<ResearchSession>;
  };
  internal.recoverKnownWorkflowArtifactPaths = async () => false;
  internal.startBackgroundWorkflowGenerationRun = async (current, _models, kind) => {
    starts.push(kind);
    assert.equal(current.workflow.ideaSelectionContract, undefined);
    assert.equal(current.workflow.selectedIdeaId, undefined);
    return current;
  };
  const models = [{
    id: "chair",
    label: "ChairAI",
    provider: "openai-compatible",
    model: "test-model",
    baseUrl: "https://provider.invalid/v1",
    apiKey: "test-only",
  }] as never;

  await service.advanceResearchWorkflow(
    session,
    models,
    "continue",
    "chair",
    undefined,
    { skipUserMessage: true },
  );
  assert.deepEqual(starts, ["idea_confirm"]);
});

test("manual idea selection cannot override the committed API final target", async () => {
  const ideas = [idea("idea-1", "Committed target"), idea("idea-2", "Other ranked idea")];
  const advanced = dualAxisAssessment(
    ideas[0],
    "advance",
    "constituent_eligible",
    "provisionally_novel",
  );
  const contract = asDualAxisContract(
    singleContract(ideas[0], noveltyAssessment(ideas[0], "advance", "provisionally_novel")),
    [ideas[0]],
    [advanced],
  );
  const session = {
    id: "selection-endpoint-test",
    workflow: {
      stage: "idea_confirm_selection",
      ideas,
      selectedIdeaId: ideas[0].id,
      ideaSelectionContract: contract,
      ideaLedger: [{ ideaId: ideas[0].id, status: "prior_art_passed" }],
      pendingCustomIdeaText: "",
    },
  } as unknown as ResearchSession;
  const before = structuredClone(session);
  const service = new OrchestratorService({} as never, {} as never, {} as never, {} as never);
  let downstreamStarts = 0;
  (service as unknown as {
    startBackgroundWorkflowGenerationRun: (...args: unknown[]) => Promise<ResearchSession>;
  }).startBackgroundWorkflowGenerationRun = async () => {
    downstreamStarts += 1;
    return session;
  };

  await assert.rejects(
    service.selectWorkflowIdea(session, [] as never, ideas[1].id),
    /cannot override the API-authored final target/,
  );
  assert.deepEqual(session, before);
  assert.equal(downstreamStarts, 0);

  await service.selectWorkflowIdea(session, [] as never, ideas[0].id);
  assert.equal(downstreamStarts, 1);
  assert.equal(session.workflow.selectedIdeaId, ideas[0].id);
});

test("ordinary novelty rerun restores Generation order and removes Selection-only scores", () => {
  const generated = Array.from({ length: 5 }, (_, index) =>
    idea(`idea-${index + 1}`, `Generated idea ${index + 1}`));
  const selectionRanked = [...generated].reverse().map((entry, index) => ({
    ...entry,
    rank: index + 1,
    aiScores: [{
      reviewerId: "selection-chair",
      reviewerLabel: "Selection Chair",
      reviewerType: "ai" as const,
      scores: { novelty: 9, feasibility: 9, researchValue: 9, total: 90 },
      comment: "Selection-only score.",
    }],
    aggregateScore: { novelty: 9, feasibility: 9, researchValue: 9, total: 90 },
    revisionNote: "Selection-only ranking note.",
  }));
  const ledger = generated.map((entry, index) => ({
    id: `generated-${index + 1}`,
    ideaId: entry.id,
    title: entry.title,
    explanation: entry.summary,
    status: "generated" as const,
    rank: index + 1,
    createdAt: `2026-08-16T00:00:0${index}.000Z`,
  }));

  const restored = restoreGeneratedIdeaBoardForNovelty(selectionRanked, ledger);
  assert.deepEqual(restored.map((entry) => entry.id), generated.map((entry) => entry.id));
  assert.deepEqual(restored.map((entry) => entry.rank), [1, 2, 3, 4, 5]);
  assert.ok(restored.every((entry) => entry.aiScores.length === 0));
  assert.ok(restored.every((entry) => entry.userScore === undefined));
  assert.ok(restored.every((entry) => entry.aggregateScore.total === 0));
  assert.ok(restored.every((entry) => entry.revisionNote === ""));
});

test("explicit novelty rerun at Idea Selection rechecks the original board while plain rerun retries Selection", async () => {
  const generated = Array.from({ length: 5 }, (_, index) =>
    idea(`idea-${index + 1}`, `Generated idea ${index + 1}`));
  generated.forEach((entry, index) => {
    entry.rank = index + 1;
  });
  const assessments = generated.map((entry) =>
    noveltyAssessment(entry, "advance", "provisionally_novel"));
  const contract = compositeContract(generated.slice(0, 2), assessments.slice(0, 2));
  const materialized = materializeIdeaSelectionContract(
    contract,
    generated.slice(0, 2),
    { id: "chair", label: "ChairAI" },
  );
  assert.ok(materialized.selectedIdea);
  const baseSession = {
    id: "selection-novelty-rerun",
    workflow: {
      stage: "idea_confirm_selection",
      ideas: [materialized.selectedIdea, ...generated],
      topIdeaIds: [materialized.selectedIdea.id, ...generated.map((entry) => entry.id)],
      rejectedIdeaIds: [],
      selectedIdeaId: materialized.selectedIdea.id,
      ideaSelectionContract: materialized.contract,
      ideaLedger: [
        ...generated.map((entry, index) => ({
          id: `generated-${entry.id}`,
          ideaId: entry.id,
          title: entry.title,
          explanation: entry.summary,
          status: "generated" as const,
          rank: index + 1,
          createdAt: `2026-08-16T00:00:0${index}.000Z`,
        })),
        ...generated.map((entry) => ({
          id: `passed-${entry.id}`,
          ideaId: entry.id,
          title: entry.title,
          explanation: "passed",
          status: "prior_art_passed" as const,
          createdAt: "2026-08-16T00:01:00.000Z",
        })),
        {
          id: "selected-composite",
          ideaId: materialized.selectedIdea.id,
          title: materialized.selectedIdea.title,
          explanation: "selected",
          status: "selected" as const,
          createdAt: "2026-08-16T00:02:00.000Z",
        },
      ],
      pendingCustomIdeaText: "",
    },
    messages: [],
    activity: [],
  } as unknown as ResearchSession;
  const storage = {
    appendMessage: () => undefined,
    logMessageActivity: () => undefined,
    saveSession: async (session: ResearchSession) => session,
  };
  const service = new OrchestratorService(storage as never, {} as never, {} as never, {} as never);
  const starts: string[] = [];
  const retries: string[] = [];
  const internal = service as unknown as {
    recoverKnownWorkflowArtifactPaths(session: ResearchSession): Promise<boolean>;
    startBackgroundWorkflowGenerationRun(
      session: ResearchSession,
      models: unknown[],
      kind: string,
    ): Promise<ResearchSession>;
    retryWorkflowStage(
      session: ResearchSession,
      models: unknown[],
      chairAiModelId?: string,
    ): Promise<ResearchSession>;
  };
  internal.recoverKnownWorkflowArtifactPaths = async () => false;
  internal.startBackgroundWorkflowGenerationRun = async (session, _models, kind) => {
    starts.push(kind);
    return session;
  };
  internal.retryWorkflowStage = async (session) => {
    retries.push(session.workflow.stage);
    return session;
  };
  const models = [{
    id: "chair",
    label: "ChairAI",
    provider: "openai-compatible",
    model: "test-model",
    baseUrl: "https://provider.invalid/v1",
    apiKey: "test-only",
  }] as never;

  const explicitSession = structuredClone(baseSession);
  await service.advanceResearchWorkflow(
    explicitSession,
    models,
    "rerun novelty context check",
    "chair",
    undefined,
    { skipUserMessage: true },
  );
  assert.deepEqual(starts, ["idea_check"]);
  assert.deepEqual(retries, []);
  assert.equal(explicitSession.workflow.ideaSelectionContract, undefined);
  assert.equal(explicitSession.workflow.selectedIdeaId, undefined);
  assert.equal(explicitSession.workflow.ideas.length, 5);
  assert.deepEqual(
    explicitSession.workflow.ideas.map((entry) => entry.id).sort(),
    generated.map((entry) => entry.id).sort(),
  );
  assert.equal(
    explicitSession.workflow.ideaLedger.filter((entry) =>
      entry.status.startsWith("prior_art_")).length,
    5,
  );

  const plainSession = structuredClone(baseSession);
  await service.advanceResearchWorkflow(
    plainSession,
    models,
    "rerun",
    "chair",
    undefined,
    { skipUserMessage: true },
  );
  assert.deepEqual(starts, ["idea_check"]);
  assert.deepEqual(retries, ["idea_confirm_selection"]);
  assert.equal(plainSession.workflow.ideaSelectionContract?.selectedIdeaId, materialized.selectedIdea.id);
});

test("target-specific novelty recheck fails before run creation without the exact committed selection", async () => {
  const selected = idea("idea-1", "Committed target");
  const advanced = noveltyAssessment(selected, "advance", "provisionally_novel");
  const advancedDualAxis = dualAxisAssessment(
    selected,
    "advance",
    "constituent_eligible",
    "provisionally_novel",
  );
  const service = new OrchestratorService({} as never, {} as never, {} as never, {} as never);
  const internal = service as unknown as {
    workflowArtifactFileIsNonEmptyAndReadable(
      filePath: string | undefined,
      session: ResearchSession,
    ): Promise<boolean>;
    startBackgroundWorkflowGenerationRun(
      session: ResearchSession,
      models: unknown[],
      kind: "idea_check",
      chairAiModelId?: string,
      selectedIdeaId?: string,
    ): Promise<ResearchSession>;
  };
  internal.workflowArtifactFileIsNonEmptyAndReadable = async (filePath) => Boolean(filePath);
  const legacySession = {
    id: "legacy-target-recheck",
    workflow: {
      stage: "idea_selected",
      ideas: [selected],
      selectedIdeaId: selected.id,
      researchTargetNoveltyCheckRequired: true,
      researchTargetContractPath: "research-target.pdf",
    },
  } as unknown as ResearchSession;
  const legacyBefore = structuredClone(legacySession);

  await assert.rejects(
    internal.startBackgroundWorkflowGenerationRun(
      legacySession,
      [],
      "idea_check",
      "chair",
      selected.id,
    ),
    /requires the exact current committed journal-candidate Idea Selection authority/,
  );
  assert.deepEqual(legacySession, legacyBefore);

  const legacyV1Session = {
    id: "legacy-v1-target-recheck",
    workflow: {
      stage: "idea_selected",
      ideas: [selected],
      topIdeaIds: [selected.id],
      rejectedIdeaIds: [],
      selectedIdeaId: selected.id,
      ideaSelectionContract: singleContract(selected, advanced),
      ideaLedger: [{ ideaId: selected.id, status: "prior_art_passed" }],
      researchTargetNoveltyCheckRequired: true,
      researchTargetContractPath: "research-target.pdf",
    },
  } as unknown as ResearchSession;
  const legacyV1Before = structuredClone(legacyV1Session);
  await assert.rejects(
    internal.startBackgroundWorkflowGenerationRun(
      legacyV1Session,
      [],
      "idea_check",
      "chair",
      selected.id,
    ),
    /requires the exact current committed journal-candidate Idea Selection authority/,
  );
  assert.deepEqual(legacyV1Session, legacyV1Before);

  const committedSession = {
    id: "committed-target-recheck",
    workflow: {
      stage: "idea_selected",
      ideas: [selected],
      topIdeaIds: [selected.id],
      rejectedIdeaIds: [],
      selectedIdeaId: selected.id,
      ideaSelectionContract: asDualAxisContract(
        singleContract(selected, advanced),
        [selected],
        [advancedDualAxis],
      ),
      ideaLedger: [{ ideaId: selected.id, status: "prior_art_passed" }],
      researchTargetNoveltyCheckRequired: true,
      researchTargetContractPath: "research-target.pdf",
    },
  } as unknown as ResearchSession;
  const committedBefore = structuredClone(committedSession);
  await assert.rejects(
    internal.startBackgroundWorkflowGenerationRun(
      committedSession,
      [],
      "idea_check",
      "chair",
      "different-target",
    ),
    /requires the exact current committed journal-candidate Idea Selection authority/,
  );
  assert.deepEqual(committedSession, committedBefore);

  await assert.rejects(
    internal.startBackgroundWorkflowGenerationRun(
      committedSession,
      [],
      "idea_check",
      "chair",
      selected.id,
    ),
    /missing or unreadable: Research Contract target JSON, Research Contract target TeX/,
  );
  assert.deepEqual(committedSession, committedBefore);
});

test("legacy v1 selection remains immutable provenance but cannot authorize Target or CEC execution", async () => {
  const selected = idea("idea-1", "Historical selected target");
  const advanced = noveltyAssessment(selected, "advance", "provisionally_novel");
  const legacyContract = singleContract(selected, advanced);
  const session = {
    id: "legacy-v1-executable-boundary",
    workflow: {
      stage: "idea_selected",
      ideas: [selected],
      selectedIdeaId: selected.id,
      ideaSelectionContract: legacyContract,
      ideaLedger: [{ ideaId: selected.id, status: "prior_art_passed" }],
    },
  } as unknown as ResearchSession;
  const before = structuredClone(session);
  const service = new OrchestratorService({} as never, {} as never, {} as never, {} as never);
  const internal = service as unknown as {
    loadValidatedNoveltyAuthorityForResearchTarget(
      session: ResearchSession,
      selectedIdea: ResearchIdea,
    ): Promise<unknown>;
    assertResearchTargetAuthorityReadyForClaimEvidence(
      session: ResearchSession,
      selectedIdea: ResearchIdea,
    ): Promise<unknown>;
  };

  await assert.rejects(
    internal.loadValidatedNoveltyAuthorityForResearchTarget(session, selected),
    /v1 selection is immutable provenance only.*before Target or CEC execution/,
  );
  await assert.rejects(
    internal.assertResearchTargetAuthorityReadyForClaimEvidence(session, selected),
    /v1 selection remains audit provenance only and cannot authorize CEC execution/,
  );
  assert.deepEqual(session, before);
  assert.equal(session.workflow.ideaSelectionContract?.schemaVersion, "autophysicist-idea-selection-v1");
});

test("legacy user scoring preserves novelty rejection and returns to API Idea Confirmation", async () => {
  const ideas = [idea("idea-1", "Eligible idea"), idea("idea-2", "Rejected idea")];
  const storage = {
    appendMessage: () => undefined,
    logMessageActivity: () => undefined,
    saveSession: async (value: ResearchSession) => value,
  };
  const service = new OrchestratorService(storage as never, {} as never, {} as never, {} as never);
  const session = {
    id: "user-score-selection-test",
    workflow: {
      stage: "user_scoring",
      ideas,
      topIdeaIds: [ideas[0].id],
      rejectedIdeaIds: [ideas[1].id],
      ideaLedger: [],
      pendingCustomIdeaText: "",
    },
    messages: [],
    activity: [],
  } as unknown as ResearchSession;

  await assert.rejects(
    service.submitWorkflowUserScores(session, [{
      ideaId: ideas[1].id,
      novelty: 9,
      feasibility: 9,
      researchValue: 9,
    }]),
    /cannot revive rejected or non-eligible idea/,
  );
  assert.equal(session.workflow.stage, "user_scoring");

  await service.submitWorkflowUserScores(session, [{
    ideaId: ideas[0].id,
    novelty: 8,
    feasibility: 7,
    researchValue: 9,
  }]);
  assert.equal(session.workflow.stage, "idea_check_confirmation");
  assert.deepEqual(session.workflow.rejectedIdeaIds, [ideas[1].id]);
  assert.deepEqual(session.workflow.topIdeaIds, [ideas[0].id]);
  assert.equal(session.workflow.selectedIdeaId, undefined);
});

test("legacy user-scoring preference cannot rewind a session from any later workflow stage", async () => {
  let saveCount = 0;
  const storage = {
    appendMessage: () => undefined,
    logMessageActivity: () => undefined,
    saveSession: async (value: ResearchSession) => {
      saveCount += 1;
      return value;
    },
  };
  const service = new OrchestratorService(storage as never, {} as never, {} as never, {} as never);
  const sourceIdea = idea("idea-1", "Legacy scored idea");
  const laterSession = {
    id: "late-user-scoring-preference",
    workflow: {
      stage: "idea_selected",
      ideas: [sourceIdea],
      topIdeaIds: [sourceIdea.id],
      rejectedIdeaIds: [],
      selectedIdeaId: sourceIdea.id,
      ideaLedger: [{ ideaId: sourceIdea.id, status: "selected" }],
    },
    messages: [],
    activity: [],
  } as unknown as ResearchSession;
  const laterBefore = structuredClone(laterSession);

  await assert.rejects(
    service.setWorkflowUserScoringPreference(laterSession, false),
    /legal only from a legacy idea scoring stage/,
  );
  assert.deepEqual(laterSession, laterBefore);
  assert.equal(saveCount, 0);

  const legacySession = structuredClone(laterSession);
  legacySession.id = "legacy-user-scoring-preference";
  legacySession.workflow.stage = "idea_scoring_choice";
  await service.setWorkflowUserScoringPreference(legacySession, false);
  assert.equal(legacySession.workflow.stage, "idea_confirm_selection");
  assert.equal(legacySession.workflow.selectedIdeaId, undefined);
  assert.equal(
    legacySession.workflow.ideaLedger.some((entry) => entry.status === "selected"),
    false,
  );
  assert.equal(saveCount, 1);
});

test("the outcome-prior and decidable-before-committing rules reach every idea-stage prompt", () => {
  // These two rules exist because an idea was scored on "either outcome is publishable"
  // while one outcome was a strong paper and the other a short one, and because the test
  // that would have separated them was cheap and never run. They are only useful if they
  // reach the proposer, the scorer and the novelty screen alike.
  const source = fs.readFileSync(
    path.join(import.meta.dirname, "..", "src", "services", "orchestrator.ts"),
    "utf8",
  );
  const start = source.indexOf("const WORKFLOW_IDEA_SIGNIFICANCE_RULES = [");
  assert.ok(start >= 0, "the shared significance-rules block must exist");
  const block = source.slice(start, source.indexOf("];", start));
  assert.ok(block.includes("Outcome-dependent value"), "the outcome-prior rule must live in the shared block");
  assert.ok(
    block.includes("Decidable before committing"),
    "the decidable-before-committing rule must live in the shared block",
  );
  assert.ok(
    block.includes("LESS favourable outcome"),
    "the outcome-prior rule must direct judgement to the less favourable branch when no prior is established",
  );
  assert.ok(
    block.includes("a cheap test left unrun is a gap in the evidence"),
    "the decidable rule must state that an unrun cheap test is evidence, not a neutral unknown",
  );

  const injections = source.split("...WORKFLOW_IDEA_SIGNIFICANCE_RULES,").length - 1;
  assert.ok(
    injections >= 4,
    `the shared rules must stay injected at every idea-stage prompt; found ${injections} injection sites`,
  );
});

test("an automatic idea repair never reaches outside the operator's selected models", () => {
  // A run configured with one model blocked for half an hour because the repair pool was
  // widened to every configured model and landed on a local relay endpoint that waits for
  // a human to author each reply. A configured model is not necessarily an attended one,
  // and a repair re-emits the scientific board, so authoring it with an unselected model
  // also changes who produced the record. The narrowing that getIdeaWorkflowModelPools
  // performs must not be undone downstream.
  const source = fs.readFileSync(
    path.join(import.meta.dirname, "..", "src", "services", "orchestrator.ts"),
    "utf8",
  );
  const start = source.indexOf("private async buildIdeaRepairModelPool(");
  assert.ok(start >= 0, "the idea repair pool builder must exist");
  const body = source.slice(start, source.indexOf("\n  }", start));

  assert.ok(
    !body.includes("loadModelsForRuntime"),
    "the repair pool must not widen to runtime-configured models the operator did not select",
  );
  assert.ok(
    body.includes("preferredModels"),
    "the repair pool must be built from the operator's selected models",
  );

  // The seeds handed to the repair are themselves the session selection, so the two
  // halves of the invariant stay consistent.
  const seedStart = source.indexOf("repairSeedModels: [chair,");
  assert.ok(seedStart >= 0, "repair seeds must still be derived from the chair and its selected peers");
  const seedLine = source.slice(seedStart, source.indexOf("\n", seedStart));
  assert.ok(
    seedLine.includes("scoringModels"),
    `repair seeds must come from the selected scoring models: ${seedLine}`,
  );
});

test("the full-text boundary check catches a novelty judgment written with cannot", () => {
  // Regression: the disavowal exemption allowed zero whitespace between a modal and its
  // negation, so "cannot" parsed as the disavowal "can not" and the single sentence this
  // rule exists to reject was waved through.
  const issues = validateIdeaGenerationNoveltyEvidenceBoundary(
    { risks: "Novelty cannot be settled until the full text of the closest neighbour is read." },
    "probe",
  );
  assert.equal(issues.length, 1, `a novelty judgment bound to the paper body must be rejected: ${issues.join(" | ")}`);
});

test("the full-text boundary check still rejects genuine novelty coupling", () => {
  for (const text of [
    "We will decide prior-art overlap after reading the paper body.",
    "The idea should be rejected only if the full text shows the same comparison has already been done.",
    "This candidate is selection eligible once we read the complete paper.",
  ]) {
    const issues = validateIdeaGenerationNoveltyEvidenceBoundary({ risks: text }, "probe");
    assert.ok(issues.length >= 1, `must still be rejected: ${text}`);
  }
});

test("contract-required retarget and acquisition phrasing is not treated as novelty coupling", () => {
  // The stage contract requires every idea to state a retarget trigger and to treat a
  // companion reference's full text as an acquisition obligation for exact equations and
  // data. Reading the bare routing verb as a novelty decision made the two engine rules
  // impossible to satisfy at once, and a real run failed on exactly that.
  for (const text of [
    "If the companion paper's full text cannot be acquired, retarget to Research Contract rather than allowing later stages to narrow the project silently.",
    "Treat the companion's full text as an acquisition obligation; if acquisition fails after the permitted passes, return to Idea Generation.",
    "The project must abandon the idea if the full text needed for the exact equation never becomes available.",
    "Retarget when the full text of the named dataset paper cannot be retrieved for its printed parameter table.",
  ]) {
    const issues = validateIdeaGenerationNoveltyEvidenceBoundary({ loadBearingFeasibility: text }, "probe");
    assert.equal(issues.length, 0, `contract-required phrasing must stay writable: ${text} -> ${issues.join(" | ")}`);
  }
});

test("an explicit disavowal of full-text novelty coupling stays clean", () => {
  for (const text of [
    "Novelty does not depend on full text; the screen is bounded to titles and abstracts.",
    "Full text must not be used for prior-art judgments at this stage.",
  ]) {
    assert.deepEqual(
      validateIdeaGenerationNoveltyEvidenceBoundary({ risks: text }, "probe"),
      [],
      `disavowal must stay clean: ${text}`,
    );
  }
});

test("recording what a bounded screen could not see is not full-text coupling", () => {
  // unresolvedSearchGaps exists to disclose the bound of a title/abstract screen, so it
  // must be able to say that something visible only inside a paper body went undetected.
  // Treating that disclosure as a coupling made the stage contract self-contradictory:
  // it asks for the limitation and then rejects the artifact for stating it. A real run
  // failed here after its one repair.
  for (const text of [
    "An overlap that is visible only inside a paper body cannot be detected by this bounded screen.",
    "The screen cannot rule out prior-art overlap that appears only in the full text of a neighbour.",
    "No full text was acquired, so an overlap visible only inside a paper body could not have been detected.",
    "Because only titles and abstracts were screened, duplicate results reported solely in a paper body remain undetected.",
    "Preserved source-bibliography entries carry no abstract, so an overlap hidden in their full text was not visible.",
  ]) {
    assert.deepEqual(
      validateIdeaGenerationNoveltyEvidenceBoundary({ unresolvedSearchGaps: [text] }, "probe"),
      [],
      `a limitation disclosure must stay writable: ${text}`,
    );
  }
});

test("a judgment made to wait for or depend on a paper body is still rejected", () => {
  // The narrowed trigger must keep catching the coupling itself, in each of its shapes:
  // deferral, post-reading decision, conditional eligibility, and a verdict keyed to what
  // the body turns out to say.
  for (const text of [
    "Novelty cannot be settled until the full text of the closest neighbour is read.",
    "Defer the overlap verdict until we obtain the complete paper.",
    "This candidate stays ineligible until its full text is reviewed for prior art.",
    "We will decide prior-art overlap after reading the paper body.",
    "The idea should be rejected only if the full text shows the same comparison has already been done.",
  ]) {
    assert.ok(
      validateIdeaGenerationNoveltyEvidenceBoundary({ risks: text }, "probe").length >= 1,
      `a decision bound to the paper body must be rejected: ${text}`,
    );
  }
});

test("availability-driven routing stays distinct from content-driven judgment", () => {
  // "if the body cannot be obtained, retarget" is contract-required; "if the body shows
  // the work was already done, reject" is the forbidden coupling. The two differ only in
  // whether the decision reads the body or merely needs it to exist.
  assert.deepEqual(
    validateIdeaGenerationNoveltyEvidenceBoundary(
      { loadBearingFeasibility: "If the companion full text cannot be obtained, retarget to Research Contract." },
      "probe",
    ),
    [],
    "availability-driven routing must stay writable",
  );
  assert.ok(
    validateIdeaGenerationNoveltyEvidenceBoundary(
      { loadBearingFeasibility: "If the companion full text shows the same analysis has already been published, reject the idea." },
      "probe",
    ).length >= 1,
    "a verdict keyed to what the body says must be rejected",
  );
});
