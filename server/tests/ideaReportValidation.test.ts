import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import {
  buildResearchIdeaSemanticSignature,
  IDEA_GENERATION_CANDIDATE_COUNT,
  IDEA_REPORT_MESSAGES,
  validateIdeaReportArtifactJson,
} from "../src/services/orchestrator.js";
import type { ResearchIdea } from "../src/types.js";

const rankedIdeas = [
  {
    id: "d3217553-6069-4bb2-b029-b5778b58ecb7",
    title:
      "Can high-order baryon fluctuations falsify the holographic critical endpoint before the endpoint is reached?",
  },
  {
    id: "783463b6-d20e-4013-9e8e-a51f3724e787",
    title:
      "Is the holographic QCD critical endpoint identifiable, or is it an ansatz-dependent extrapolation?",
  },
  {
    id: "54c4f8cc-f45b-45af-a622-acbf0a90e4ed",
    title: "Does an equilibrium-calibrated holographic QCD model determine critical transport?",
  },
  {
    id: "d8118420-c2f5-4f38-bcc7-9370964f0454",
    title: "Which susceptibility ratios remain robust under holographic calibration uncertainty?",
  },
  {
    id: "26d506c2-53e2-4c0d-8648-8de1cf432e1c",
    title: "Can finite-size scaling distinguish a holographic critical endpoint from a smooth crossover?",
  },
].map((idea, index) => ({
  ...idea,
  scientificTargetIdentityProjection: {
    schemaVersion: "scientificTargetIdentityProjection_v1" as const,
    physicalSystem: `Holographic QCD system ${index + 1}`,
    regime: `Calibrated critical regime ${index + 1}`,
    researchQuestion: idea.title,
    primaryObservableOrEstimand: `Registered observable ${index + 1}`,
    noveltyDeltaOverSource: `Falsifiable delta ${index + 1} over the source model.`,
    allowedClaims: [`Conditional claim ${index + 1} after validation.`],
    forbiddenClaims: ["No unconditional universality claim."],
    centralDeliverable: `Validated deliverable ${index + 1}.`,
    minimalPublishableProject: `Minimum publishable project ${index + 1}.`,
    journalTargetClass: "specialized_article",
    loadBearingScientificInterpretation: {
      feasibilityVerdict: "plausible" as const,
      rationale: `Concrete validation route ${index + 1}.`,
      criticalDependencies: [{
        description: `Accepted source authority ${index + 1}.`,
        authorityStatus: "available_in_source" as const,
        evidenceRoute: "Source Formula Ledger.",
        failureConsequence: "The central claim cannot be made.",
      }],
    },
  },
})) as ResearchIdea[];

function req3154ShapedArtifact(): Record<string, unknown> {
  return {
    stage: "idea_generation",
    recommendationStatus: "provisional",
    selectedOrProvisionalIdeaId: rankedIdeas[0].id,
    selectedOrProvisionalIdeaTitle: rankedIdeas[0].title,
    rankedIdeas: rankedIdeas.map((idea, index) => ({
      ideaId: idea.id,
      title: idea.title,
      comparativeAssessment: `Complete comparative assessment for rank ${index + 1}.`,
      sourceDataRoute: "A source-grounded authority and provenance route.",
      externalDataRoute: "A concrete public-data acquisition and validation route.",
      loadBearingFeasibility:
        "Central deliverable, dependencies, authority, failure consequence, fallback, and retarget trigger.",
      keyRisk: "The main scientific or execution risk.",
      nextGate: "The exact evidence that Novelty Context Check must verify.",
    })),
    selectionRationale: "A provisional, evidence-bounded selection rationale.",
    unresolvedIssues: ["Novelty Context Check has not run."],
  };
}

function completeLoadBearingFeasibility(): NonNullable<ResearchIdea["loadBearingFeasibility"]> {
  return {
    centralDeliverable: "An API-authored conditional physical prediction.",
    dependencies: [{
      id: "LB-1",
      description: "Accepted source equations and conventions.",
      role: "The conditional physical baseline.",
      authorityStatus: "available_in_source",
      evidenceRoute: "Exact accepted Source Formula Ledger anchors.",
      failureConsequence: "The conditional prediction is unsupported.",
    }],
    verdict: "plausible",
    rationale: "The source equations supply a concrete route; the calculation remains unrun.",
    journalLevelFallback: "No journal-level fallback has been established.",
    retargetTrigger: "Retarget if the load-bearing authority or validated prediction fails.",
  };
}

function postNoveltyRegenerateArtifact(): {
  report: Record<string, unknown>;
  novelty: Record<string, unknown>;
} {
  const assessments = rankedIdeas.map((idea) => ({
    ideaId: idea.id,
    ideaTitle: idea.title,
    ideaSemanticSignature: buildResearchIdeaSemanticSignature(idea),
    recommendation: "reserve",
    noveltyStatus: "incremental",
    standaloneRecommendation: "reserve",
    synthesisEligibility: "constituent_eligible",
    closestLiteratureAnchors: [],
    prohibitedOverclaims: [`Do not overclaim ${idea.id}.`],
    unresolvedObligations: [`Resolve the journal-level gate for ${idea.id}.`],
  }));
  const report = req3154ShapedArtifact();
  report.stage = "post_novelty_context";
  report.recommendationStatus = "not_selected";
  report.selectedOrProvisionalIdeaId = "";
  report.selectedOrProvisionalIdeaTitle = "";
  report.rankedIdeas = (report.rankedIdeas as Array<Record<string, unknown>>)
    .map((entry, index) => ({
      ...entry,
      ideaSemanticSignature: assessments[index].ideaSemanticSignature,
      standaloneRecommendation: assessments[index].standaloneRecommendation,
      synthesisEligibility: assessments[index].synthesisEligibility,
      prohibitedOverclaims: structuredClone(assessments[index].prohibitedOverclaims),
      unresolvedObligations: structuredClone(assessments[index].unresolvedObligations),
    }));
  report.excludedIdeas = [];
  report.selectionRationale =
    "No candidate or indispensable combination clears the recorded journal-level gates, so a new board is required.";
  report.ideaSelectionContract = {
    schemaVersion: "autophysicist-idea-selection-v2",
    selectionMode: "none",
    selectedIdeaId: "",
    selectedIdeaTitle: "",
    constituentIdeaIds: [],
    constituents: [],
    companionSections: [],
    synergyIncrement: "No admissible constituent set creates the missing journal-level capability.",
    minimalSufficiencyRationale: "No non-empty subset is scientifically sufficient under the recorded gates.",
    antiBundlingRationale: "No unrelated result is bundled merely to force a selection.",
    journalLevelPotential: "regenerate_required",
    consolidatedNoveltyBoundary: "The completed screens apply only to this rejected board.",
    requiresConsolidatedNoveltyRecheck: false,
    selectionRationale:
      "The board must be regenerated because no honest one-to-three-idea target reaches the journal-level bar.",
  };
  return {
    report,
    novelty: {
      ideaAssessments: assessments,
      riskAdvisories: [],
    },
  };
}

function validate(
  artifactJson: Record<string, unknown>,
  options: {
    expectedStage?: "idea_generation" | "post_novelty_context";
    expectedRecommendationStatus?: "provisional" | "selected";
    noveltyArtifactJson?: Record<string, unknown>;
  } = {},
): string[] {
  return validateIdeaReportArtifactJson(artifactJson, rankedIdeas, {
    expectedStage: options.expectedStage ?? "idea_generation",
    expectedRecommendationStatus: options.expectedRecommendationStatus ?? "provisional",
    selectedIdea: rankedIdeas[0],
    noveltyArtifactJson: options.noveltyArtifactJson,
  });
}

test("strict Idea Report validation accepts the real req-1786876933154 artifact shape", () => {
  assert.deepEqual(validate(req3154ShapedArtifact()), []);

  const noUnresolvedIssues = req3154ShapedArtifact();
  noUnresolvedIssues.unresolvedIssues = [];
  assert.deepEqual(validate(noUnresolvedIssues), []);

  const postNovelty = req3154ShapedArtifact();
  postNovelty.stage = "post_novelty_context";
  postNovelty.recommendationStatus = "selected";
  postNovelty.excludedIdeas = [];
  postNovelty.ideaSelectionContract = {
    schemaVersion: "autophysicist-idea-selection-v1",
    selectionMode: "single",
    journalLevelPotential: "journal_candidate",
    constituentIdeaIds: [rankedIdeas[0].id],
    constituents: [{
      ideaId: rankedIdeas[0].id,
      ideaTitle: rankedIdeas[0].title,
      recommendation: "advance",
      noveltyStatus: "provisionally_novel",
      contribution: "The complete single-idea journal contribution.",
      remainingRisk: "The bounded abstract-only novelty risk remains explicit.",
      evidenceAnchorIdentifiers: [],
    }],
    consolidatedIdea: null,
    selectedIdeaId: rankedIdeas[0].id,
    selectedIdeaTitle: rankedIdeas[0].title,
    synergyIncrement: "No combination is needed because this idea is independently sufficient.",
    minimalSufficiencyRationale: "One idea already reaches the journal-level threshold.",
    antiBundlingRationale: "Adding another direction would increase scope without a necessary contribution.",
    consolidatedNoveltyBoundary: "The selected idea retains its screened novelty boundary.",
    requiresConsolidatedNoveltyRecheck: false,
    selectionRationale: "The first idea is the strongest independently sufficient project.",
  };
  const noveltyArtifactJson = {
    ideaAssessments: [{
      ideaId: rankedIdeas[0].id,
      recommendation: "advance",
      noveltyStatus: "provisionally_novel",
      closestLiteratureAnchors: [],
    }],
  };
  assert.deepEqual(validate(postNovelty, {
    expectedStage: "post_novelty_context",
    expectedRecommendationStatus: "selected",
    noveltyArtifactJson,
  }), []);
});

test("post-novelty regenerate report records an explicit not-selected decision", () => {
  const { report, novelty } = postNoveltyRegenerateArtifact();
  const options = {
    expectedStage: "post_novelty_context" as const,
    expectedRecommendationStatus: "selected" as const,
    selectedIdea: rankedIdeas[0],
    noveltyArtifactJson: novelty,
    selectionEligibleIdeas: rankedIdeas,
    completeIdeaBoard: rankedIdeas,
  };
  assert.deepEqual(
    validateIdeaReportArtifactJson(report, rankedIdeas, options),
    [],
  );

  const falseSelection = structuredClone(report);
  falseSelection.recommendationStatus = "selected";
  assert.ok(
    validateIdeaReportArtifactJson(falseSelection, rankedIdeas, options).includes(
      IDEA_REPORT_MESSAGES.mustBeExactly("recommendationStatus", "not_selected"),
    ),
  );

  const frozenReportIdentity = structuredClone(report);
  frozenReportIdentity.selectedOrProvisionalIdeaId = rankedIdeas[0].id;
  assert.ok(
    validateIdeaReportArtifactJson(frozenReportIdentity, rankedIdeas, options).includes(
      IDEA_REPORT_MESSAGES.mustMatchCurrentSelection("selectedOrProvisionalIdeaId"),
    ),
  );
});

test("post-novelty Idea Report and Selection contract reject narrative full-text selection gates", () => {
  const buildPostNovelty = (): {
    report: Record<string, unknown>;
    novelty: Record<string, unknown>;
  } => {
    const report = req3154ShapedArtifact();
    report.stage = "post_novelty_context";
    report.recommendationStatus = "selected";
    report.excludedIdeas = [];
    report.ideaSelectionContract = {
      schemaVersion: "autophysicist-idea-selection-v1",
      selectionMode: "single",
      journalLevelPotential: "journal_candidate",
      constituentIdeaIds: [rankedIdeas[0].id],
      constituents: [{
        ideaId: rankedIdeas[0].id,
        ideaTitle: rankedIdeas[0].title,
        recommendation: "advance",
        noveltyStatus: "provisionally_novel",
        contribution: "The complete single-idea journal contribution.",
        remainingRisk: "The bounded abstract-only novelty risk remains explicit.",
        evidenceAnchorIdentifiers: [],
      }],
      consolidatedIdea: null,
      selectedIdeaId: rankedIdeas[0].id,
      selectedIdeaTitle: rankedIdeas[0].title,
      synergyIncrement: "No combination is needed because this idea is independently sufficient.",
      minimalSufficiencyRationale: "One idea already reaches the journal-level threshold.",
      antiBundlingRationale: "Adding another direction would increase scope without a necessary contribution.",
      consolidatedNoveltyBoundary: "The selected idea retains its screened novelty boundary.",
      requiresConsolidatedNoveltyRecheck: false,
      selectionRationale: "The first idea is the strongest independently sufficient project.",
    };
    return {
      report,
      novelty: {
        ideaAssessments: [{
          ideaId: rankedIdeas[0].id,
          recommendation: "advance",
          noveltyStatus: "provisionally_novel",
          closestLiteratureAnchors: [],
        }],
      },
    };
  };

  const reportMutation = buildPostNovelty();
  reportMutation.report.selectionRationale =
    "Advance this idea only if full text confirms its eligibility.";
  assert.ok(
    validate(reportMutation.report, {
      expectedStage: "post_novelty_context",
      expectedRecommendationStatus: "selected",
      noveltyArtifactJson: reportMutation.novelty,
    }).includes(
      IDEA_REPORT_MESSAGES.noveltyEvidenceBoundary(
        "Post-novelty Idea Report",
        "selectionRationale",
      ),
    ),
  );

  const contractMutation = buildPostNovelty();
  const contract = contractMutation.report.ideaSelectionContract as Record<string, unknown>;
  (contract.constituents as Array<Record<string, unknown>>)[0].remainingRisk =
    "Reserve this candidate until full-text review establishes selection eligibility.";
  assert.ok(
    validate(contractMutation.report, {
      expectedStage: "post_novelty_context",
      expectedRecommendationStatus: "selected",
      noveltyArtifactJson: contractMutation.novelty,
    }).includes(
      IDEA_REPORT_MESSAGES.noveltyEvidenceBoundary(
        "Idea Selection contract",
        "constituents[0].remainingRisk",
      ),
    ),
  );
});

test("initial Idea Report rejects the legacy three-candidate board", () => {
  const legacyIdeas = rankedIdeas.slice(0, 3);
  const legacyArtifact = req3154ShapedArtifact();
  legacyArtifact.rankedIdeas = (legacyArtifact.rankedIdeas as unknown[]).slice(0, 3);
  const issues = validateIdeaReportArtifactJson(legacyArtifact, legacyIdeas, {
    expectedStage: "idea_generation",
    expectedRecommendationStatus: "provisional",
    selectedIdea: legacyIdeas[0],
  });
  assert.ok(issues.includes(
    `Idea Report candidate board must contain exactly ${IDEA_GENERATION_CANDIDATE_COUNT} usable candidate ideas; received 3`,
  ));
});

test("strict Idea Report validation rejects reordered and mechanically incomplete artifacts", () => {
  const reversed = req3154ShapedArtifact();
  (reversed.rankedIdeas as unknown[]).reverse();
  assert.ok(validate(reversed).includes(
    IDEA_REPORT_MESSAGES.rankedIdeaIdMustPreserveRankOrder(0, rankedIdeas[0].id),
  ));

  const missingField = req3154ShapedArtifact();
  delete ((missingField.rankedIdeas as Array<Record<string, unknown>>)[0]
    .comparativeAssessment);
  assert.ok(validate(missingField).includes(
    IDEA_REPORT_MESSAGES.mustBeNonEmptyString("rankedIdeas[0].comparativeAssessment"),
  ));

  const coercibleValues = req3154ShapedArtifact();
  const coercibleRankedIdeas = coercibleValues.rankedIdeas as Array<Record<string, unknown>>;
  coercibleRankedIdeas[0].sourceDataRoute = { text: "not a native string" };
  coercibleRankedIdeas[1].externalDataRoute = 42;
  coercibleRankedIdeas[2].nextGate = true;
  coercibleValues.selectedOrProvisionalIdeaId = { id: rankedIdeas[0].id };
  const coercionIssues = validate(coercibleValues);
  assert.ok(coercionIssues.includes(
    IDEA_REPORT_MESSAGES.mustBeNonEmptyString("rankedIdeas[0].sourceDataRoute"),
  ));
  assert.ok(coercionIssues.includes(
    IDEA_REPORT_MESSAGES.mustBeNonEmptyString("rankedIdeas[1].externalDataRoute"),
  ));
  assert.ok(coercionIssues.includes(
    IDEA_REPORT_MESSAGES.mustBeNonEmptyString("rankedIdeas[2].nextGate"),
  ));
  assert.ok(coercionIssues.includes(
    IDEA_REPORT_MESSAGES.mustMatchCurrentSelection("selectedOrProvisionalIdeaId"),
  ));

  const missingDecisionFields = req3154ShapedArtifact();
  delete missingDecisionFields.selectionRationale;
  delete missingDecisionFields.unresolvedIssues;
  const missingDecisionIssues = validate(missingDecisionFields);
  assert.ok(missingDecisionIssues.includes(
    IDEA_REPORT_MESSAGES.mustBeNonEmptyString("selectionRationale"),
  ));
  assert.ok(missingDecisionIssues.includes(IDEA_REPORT_MESSAGES.unresolvedIssuesMustBeArray));

  const malformedUnresolvedIssue = req3154ShapedArtifact();
  malformedUnresolvedIssue.unresolvedIssues = [{}];
  assert.ok(validate(malformedUnresolvedIssue).includes(
    IDEA_REPORT_MESSAGES.mustBeNonEmptyString("unresolvedIssues[0]"),
  ));

  const wrongContract = req3154ShapedArtifact();
  wrongContract.stage = "post_novelty_context";
  wrongContract.recommendationStatus = "selected";
  const contractIssues = validate(wrongContract);
  assert.ok(contractIssues.includes(
    IDEA_REPORT_MESSAGES.mustBeExactly("stage", "idea_generation"),
  ));
  assert.ok(contractIssues.includes(
    IDEA_REPORT_MESSAGES.mustBeExactly("recommendationStatus", "provisional"),
  ));
});

test("Idea Report accepts prose, complete objects, and mixed feasibility representations without rewriting the five-idea board", () => {
  for (const representation of ["prose", "object", "mixed"] as const) {
    const report = req3154ShapedArtifact();
    const rows = report.rankedIdeas as Array<Record<string, unknown>>;
    rows.forEach((row, index) => {
      if (representation === "object" || (representation === "mixed" && index % 2 === 0)) {
        const feasibility = completeLoadBearingFeasibility();
        // The shared validator may normalize internally, but accepting a report
        // must not normalize or replace the API's exact assessment in place.
        feasibility.rationale = `  ${feasibility.rationale}\n`;
        row.loadBearingFeasibility = feasibility;
      }
    });
    const reportBefore = structuredClone(report);
    const boardBefore = structuredClone(rankedIdeas);
    assert.deepEqual(validate(report), [], representation);
    assert.equal(rows.length, IDEA_GENERATION_CANDIDATE_COUNT);
    assert.deepEqual(report, reportBefore, `${representation}: API assessment must remain exact`);
    assert.deepEqual(rankedIdeas, boardBefore, `${representation}: candidate authority must remain exact`);
  }
});

test("post-novelty complete feasibility objects do not promote a no-selection decision or change dual-axis authority", () => {
  const { report, novelty } = postNoveltyRegenerateArtifact();
  (report.rankedIdeas as Array<Record<string, unknown>>).forEach((row) => {
    row.loadBearingFeasibility = completeLoadBearingFeasibility();
  });
  const before = structuredClone({ report, novelty, rankedIdeas });
  assert.deepEqual(validate(report, {
    expectedStage: "post_novelty_context",
    expectedRecommendationStatus: "selected",
    noveltyArtifactJson: novelty,
  }), []);
  assert.deepEqual({ report, novelty, rankedIdeas }, before);
  assert.equal(report.recommendationStatus, "not_selected");
  assert.equal(report.selectedOrProvisionalIdeaId, "");
});

const malformedFeasibilityCases: Array<[string, () => unknown]> = [
  ["missing value", () => undefined],
  ["null", () => null],
  ["empty prose", () => ""],
  ["whitespace prose", () => " \n\t "],
  ["number", () => 7],
  ["boolean", () => true],
  ["array", () => [completeLoadBearingFeasibility()]],
  ["empty object", () => ({})],
  ["prose wrapper", () => ({ text: "An assessment is not a complete structured object." })],
  ["missing dependencies", () => ({ ...completeLoadBearingFeasibility(), dependencies: undefined })],
  ["empty dependencies", () => ({ ...completeLoadBearingFeasibility(), dependencies: [] })],
  ["non-array dependencies", () => ({ ...completeLoadBearingFeasibility(), dependencies: {} })],
  ["invalid dependency among valid rows", () => ({
    ...completeLoadBearingFeasibility(),
    dependencies: [...completeLoadBearingFeasibility().dependencies, {}],
  })],
  ["non-object dependency among valid rows", () => ({
    ...completeLoadBearingFeasibility(),
    dependencies: [...completeLoadBearingFeasibility().dependencies, "LB-2"],
  })],
  ["unknown verdict", () => ({ ...completeLoadBearingFeasibility(), verdict: "passed" })],
  ["unknown authority status", () => ({
    ...completeLoadBearingFeasibility(),
    dependencies: [{ ...completeLoadBearingFeasibility().dependencies[0], authorityStatus: "assumed_available" }],
  })],
];
for (const field of ["centralDeliverable", "verdict", "rationale", "journalLevelFallback", "retargetTrigger"] as const) {
  malformedFeasibilityCases.push([
    `empty ${field}`,
    () => ({ ...completeLoadBearingFeasibility(), [field]: " \n " }),
  ]);
}
for (const field of ["id", "description", "role", "authorityStatus", "evidenceRoute", "failureConsequence"] as const) {
  malformedFeasibilityCases.push([
    `missing dependency ${field}`,
    () => ({
      ...completeLoadBearingFeasibility(),
      dependencies: [{ ...completeLoadBearingFeasibility().dependencies[0], [field]: undefined }],
    }),
  ]);
}
for (const [label, buildMalformed] of malformedFeasibilityCases) {
  test(`Idea Report rejects malformed structured feasibility: ${label}`, () => {
    const report = req3154ShapedArtifact();
    (report.rankedIdeas as Array<Record<string, unknown>>)[0].loadBearingFeasibility = buildMalformed();
    const before = structuredClone(report);
    assert.deepEqual(validate(report), [
      IDEA_REPORT_MESSAGES.mustBeCompleteLoadBearingFeasibility("rankedIdeas[0].loadBearingFeasibility"),
    ]);
    assert.deepEqual(report, before, "malformed assessments must not be silently repaired or truncated");
  });
}

test("Idea Report prompt advertises both feasibility forms and scopes compatibility to report rows", () => {
  const source = fs.readFileSync(new URL("../src/services/orchestrator.ts", import.meta.url), "utf8");
  const start = source.indexOf("private async generateApiIdeaReportArtifact(");
  const end = source.indexOf("private async generateApiResearchTargetContractMarkdown(", start);
  assert.ok(start >= 0 && end > start);
  const promptSource = source.slice(start, end);
  assert.match(promptSource, /rankedIdeas\[\]\.loadBearingFeasibility accepts either the complete structured object shown below or a non-empty prose assessment/);
  assert.match(promptSource, /at least one complete dependency/);
  assert.match(promptSource, /not to consolidatedIdea or the original candidate-board contracts/);
  const schemaRow = promptSource.slice(promptSource.indexOf("rankedIdeas: ["), promptSource.indexOf("keyRisk:", promptSource.indexOf("rankedIdeas: [")));
  assert.match(schemaRow, /loadBearingFeasibility: \{/);
  for (const field of ["centralDeliverable", "dependencies", "id", "description", "role", "authorityStatus", "evidenceRoute", "failureConsequence", "verdict", "rationale", "journalLevelFallback", "retargetTrigger"]) {
    assert.match(schemaRow, new RegExp(`\\b${field}:`));
  }
});
