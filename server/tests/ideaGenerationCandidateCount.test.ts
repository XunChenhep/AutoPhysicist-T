import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  IDEA_GENERATION_CANDIDATE_COUNT,
  OrchestratorService,
  validateIdeaGenerationCandidateCount,
  validateIdeaGenerationNoveltyEvidenceBoundary,
  validateIdeaReportArtifactJson,
} from "../src/services/orchestrator.js";
import { parseWorkflowArtifactMarkers } from "../src/services/workflowPromptInput.js";
import type { ModelConfig, ResearchIdea, ResearchSession } from "../src/types.js";

function idea(index: number): ResearchIdea {
  const loadBearingFeasibility: NonNullable<ResearchIdea["loadBearingFeasibility"]> = {
    centralDeliverable: `Validated physical prediction ${index}.`,
    dependencies: [{
      id: `LB-${index}`,
      description: `Accepted source equation ${index}.`,
      role: "load-bearing",
      authorityStatus: "available_in_source",
      evidenceRoute: "Source Formula Ledger.",
      failureConsequence: "The prediction cannot be derived.",
    }],
    verdict: "plausible",
    rationale: `The source authority ${index} has a concrete validation route.`,
    journalLevelFallback: "A bounded negative result after the same validation.",
    retargetTrigger: "Return to Idea Generation if the source equation fails validation.",
  };
  return {
    id: `idea-${index}`,
    proposerModelId: "test-model",
    proposerLabel: "Test Model",
    proposerType: "ai",
    title: `Distinct candidate ${index}`,
    summary: `A distinct falsifiable research direction ${index}.`,
    motivation: "It targets a journal-level physical result.",
    firstStep: "Derive the decisive observable.",
    risks: "The evidence route may fail.",
    scientificTargetIdentityProjection: {
      schemaVersion: "scientificTargetIdentityProjection_v1",
      physicalSystem: `Physical system ${index}`,
      regime: `Registered regime ${index}`,
      researchQuestion: `Does observable ${index} change under the registered perturbation?`,
      primaryObservableOrEstimand: `Dimensionless observable ${index}`,
      noveltyDeltaOverSource: `A new falsifiable observable ${index}.`,
      allowedClaims: [`The conditional prediction ${index} after all gates pass.`],
      forbiddenClaims: ["No unconditional universality claim."],
      centralDeliverable: loadBearingFeasibility.centralDeliverable,
      minimalPublishableProject: `Derive and validate prediction ${index}.`,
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
    sourcePaperSummary: "Source summary.",
    references: [],
    aiScores: [],
    aggregateScore: {
      novelty: 0,
      feasibility: 0,
      researchValue: 0,
      total: 0,
    },
    rank: index,
  } as ResearchIdea;
}

function ideaReport(ideas: ResearchIdea[]): Record<string, unknown> {
  return {
    stage: "idea_generation",
    recommendationStatus: "provisional",
    selectedOrProvisionalIdeaId: ideas[0]?.id ?? "",
    selectedOrProvisionalIdeaTitle: ideas[0]?.title ?? "",
    rankedIdeas: ideas.map((entry) => ({
      ideaId: entry.id,
      title: entry.title,
      comparativeAssessment: "A complete comparative assessment.",
      sourceDataRoute: "A source-grounded evidence route.",
      externalDataRoute: "A concrete public-data route if required.",
      loadBearingFeasibility: "Dependencies, failure consequences, fallback, and retarget trigger.",
      keyRisk: "The load-bearing authority may fail.",
      nextGate: "Novelty Context Check.",
    })),
    selectionRationale: "The first entry is the provisional leader before novelty screening.",
    unresolvedIssues: [],
  };
}

test("Idea Generation candidate contract requires exactly five distinct records", () => {
  assert.equal(IDEA_GENERATION_CANDIDATE_COUNT, 5);
  assert.deepEqual(validateIdeaGenerationCandidateCount([1, 2, 3, 4, 5].map(idea)), []);
  assert.match(validateIdeaGenerationCandidateCount([1, 2, 3, 4].map(idea)).join(" "), /exactly 5/);
  assert.match(validateIdeaGenerationCandidateCount([1, 2, 3, 4, 5, 6].map(idea)).join(" "), /exactly 5/);

  const duplicateTitle = [1, 2, 3, 4, 5].map(idea);
  duplicateTitle[4] = { ...duplicateTitle[4], title: duplicateTitle[0].title };
  assert.match(validateIdeaGenerationCandidateCount(duplicateTitle).join(" "), /duplicate candidate titles/);
});

test("Idea Generation mechanically separates bounded novelty screening from later full-text authority acquisition", () => {
  const forbidden = validateIdeaGenerationNoveltyEvidenceBoundary([
    {
      risks: "If full-text review shows that the same comparison already exists, retarget the idea.",
      requiredSourceData: "Novelty screening and exact full-text acquisition are mandatory.",
    },
  ]).join(" ");
  assert.match(forbidden, /must not bind novelty/);
  assert.match(forbidden, /risks/);
  assert.match(forbidden, /requiredSourceData/);

  for (const decision of [
    "Select this candidate only if full text supports the decision.",
    "Advance this idea only if full text supports the decision.",
    "Reserve this target until full-text review is complete.",
    "Shortlist this project after reading the full text.",
    "Full text determines the candidate eligibility.",
  ]) {
    assert.match(
      validateIdeaGenerationNoveltyEvidenceBoundary({ decision }).join(" "),
      /must not bind novelty/,
      decision,
    );
  }

  assert.deepEqual(
    validateIdeaGenerationNoveltyEvidenceBoundary([
      {
        requiredSourceData:
          "After target selection, acquire the full text through a separately contracted D-ID to quote Equation (7), extract its parameter table, and verify solver implementation details.",
        risks:
          "Novelty uses titles, abstracts, stable identifiers, and metadata only. Full text is not used for novelty.",
      },
    ]),
    [],
  );
  assert.deepEqual(
    validateIdeaGenerationNoveltyEvidenceBoundary({
      evidenceRoute:
        "After final selection, read the full text only to extract equations, numerical data, citations, and implementation details.",
    }),
    [],
  );

  const invalidBoard = [1, 2, 3, 4, 5].map(idea);
  invalidBoard[0] = {
    ...invalidBoard[0],
    risks: "Read the paper body to decide whether this calculation has already been done.",
  };
  assert.match(
    validateIdeaGenerationCandidateCount(invalidBoard).join(" "),
    /paper-body reading/,
  );
});

test("initial Idea Report refuses to normalize a partial board into a valid artifact", () => {
  const partialBoard = [1, 2, 3, 4].map(idea);
  const issues = validateIdeaReportArtifactJson(ideaReport(partialBoard), partialBoard, {
    expectedStage: "idea_generation",
    expectedRecommendationStatus: "provisional",
    selectedIdea: partialBoard[0],
  });
  assert.match(issues.join(" "), /Idea Report candidate board must contain exactly 5/);

  const completeBoard = [1, 2, 3, 4, 5].map(idea);
  assert.deepEqual(
    validateIdeaReportArtifactJson(ideaReport(completeBoard), completeBoard, {
      expectedStage: "idea_generation",
      expectedRecommendationStatus: "provisional",
      selectedIdea: completeBoard[0],
    }),
    [],
  );

  const forbiddenReport = ideaReport(completeBoard);
  forbiddenReport.selectionRationale =
    "Novelty screening and exact full-text acquisition are mandatory before the provisional leader can advance.";
  assert.match(
    validateIdeaReportArtifactJson(forbiddenReport, completeBoard, {
      expectedStage: "idea_generation",
      expectedRecommendationStatus: "provisional",
      selectedIdea: completeBoard[0],
    }).join(" "),
    /Initial Idea Report selectionRationale must not bind novelty/,
  );
});

test("manual Idea Generation rejects four candidates before session persistence", async () => {
  let saveCalls = 0;
  const service = new OrchestratorService({
    async saveSession(session: ResearchSession) {
      saveCalls += 1;
      return session;
    },
  } as never, {} as never, {} as never, {} as never);
  const mutable = service as unknown as {
    assertSourceReadyForLiterature(session: ResearchSession): Promise<void>;
    workflowArtifactFileExists(path: string | undefined, session: ResearchSession): Promise<boolean>;
  };
  mutable.assertSourceReadyForLiterature = async () => undefined;
  mutable.workflowArtifactFileExists = async () => true;

  const now = "2026-08-16T00:00:00.000Z";
  const session = {
    id: "idea-count-transaction",
    title: "Idea count transaction",
    createdAt: now,
    updatedAt: now,
    workspacePath: "C:\\workspace",
    autoResearchEnabled: false,
    workflow: {
      stage: "literature_confirmation",
      documentSummary: "Accepted source digest.",
      literatureReferences: [{ id: "ref-1", title: "Accepted reference", authors: [], year: 2025 }],
      literatureBibPath: "literature.bib",
      literatureSelectedReferencesPath: "selected.json",
      literatureSurveyJsonPath: "survey.json",
      literatureSurveyMarkdownPath: "survey.tex",
      literatureSurveyPdfPath: "survey.pdf",
      messages: [],
      ideas: [],
      ideaLedger: [],
      topIdeaIds: [],
      rejectedIdeaIds: [],
    },
    authors: [],
    documents: [],
    messages: [],
    activity: [],
    pendingWrites: [],
    pendingCommands: [],
    isolatedRuns: [],
  } as unknown as ResearchSession;
  const before = structuredClone(session);

  await assert.rejects(
    service.applyManualIdeaGeneration(session, {
      ideas: [1, 2, 3, 4].map((index) => ({
        id: `idea-${index}`,
        title: `Distinct candidate ${index}`,
        summary: `A distinct falsifiable research direction ${index}.`,
        motivation: "A journal-level result.",
        firstStep: "Derive the decisive observable.",
        risks: "The route may fail.",
      })),
      artifactJson: {},
      pdfLatex: "\\section*{Idea Report}",
    }),
    /must contain exactly 5 usable candidate ideas; received 4/,
  );
  assert.deepEqual(session, before);
  assert.equal(saveCalls, 0);

  await assert.rejects(
    service.applyManualIdeaGeneration(session, {
      ideas: [1, 2, 3, 4, 5].map((index) => ({
        id: `idea-${index}`,
        title: `Distinct candidate ${index}`,
        summary: `A distinct falsifiable research direction ${index}.`,
        motivation: "A journal-level result.",
        firstStep: "Derive the decisive observable.",
        risks:
          index === 1
            ? "If full-text review shows the same comparison already exists, return to Idea Generation."
            : "The route may fail.",
      })),
      artifactJson: {},
      pdfLatex: "\\section*{Idea Report}",
    }),
    /must not bind novelty/,
  );
  assert.deepEqual(session, before);
  assert.equal(saveCalls, 0);
});

test("automatic Idea Generation exhausts repair but cannot publish a partial or novelty/full-text-bound board", async () => {
  let saveCalls = 0;
  const service = new OrchestratorService({
    async saveSession(session: ResearchSession) {
      saveCalls += 1;
      return session;
    },
  } as never, {} as never, {} as never, {} as never);
  const model = {
    id: "test-model",
    label: "Test Model",
    provider: "openai-compatible",
    model: "test-model",
    baseUrl: "http://127.0.0.1:1",
  } as never;
  const apiDraft = (index: number) => ({
    title: `Automatic candidate ${index}`,
    summary: `A distinct automatic research direction ${index}.`,
    summaryLatex: `A distinct automatic research direction ${index}.`,
    motivation: "It targets a journal-level physical result.",
    motivationLatex: "It targets a journal-level physical result.",
    firstStep: "Derive the decisive observable.",
    firstStepLatex: "Derive the decisive observable.",
    risks: "The authority route may fail.",
    risksLatex: "The authority route may fail.",
    requiredSourceData: "The accepted source equation.",
    requiredSourceDataLatex: "The accepted source equation.",
    optionalData: "No optional data.",
    optionalDataLatex: "No optional data.",
    dataSufficiency: "conditional_source_theory",
    dataSufficiencyLatex: "Conditional source and theory authority.",
    loadBearingFeasibility: {
      centralDeliverable: "A validated physical prediction.",
      dependencies: [{
        id: `LB-${index}`,
        description: "Accepted source equation.",
        role: "load-bearing",
        authorityStatus: "available_in_source",
        evidenceRoute: "Source Formula Ledger.",
        failureConsequence: "The prediction cannot be derived.",
      }],
      verdict: "plausible",
      rationale: "The source authority has a concrete validation route.",
      journalLevelFallback: "A bounded negative result after the same validation.",
      retargetTrigger: "Return to Idea Generation if the source equation fails validation.",
    },
    scientificTargetIdentityProjection: {
      schemaVersion: "scientificTargetIdentityProjection_v1",
      physicalSystem: `Automatic physical system ${index}`,
      regime: `Automatic registered regime ${index}`,
      researchQuestion: `Does automatic observable ${index} change under the registered perturbation?`,
      primaryObservableOrEstimand: `Automatic dimensionless observable ${index}`,
      noveltyDeltaOverSource: `A new automatic falsifiable observable ${index}.`,
      allowedClaims: [`The conditional automatic prediction ${index} after all gates pass.`],
      forbiddenClaims: ["No unconditional universality claim."],
      centralDeliverable: "A validated physical prediction.",
      minimalPublishableProject: `Derive and validate automatic prediction ${index}.`,
      journalTargetClass: "specialized_article",
      loadBearingScientificInterpretation: {
        feasibilityVerdict: "plausible",
        rationale: "The source authority has a concrete validation route.",
        criticalDependencies: [{
          description: "Accepted source equation.",
          authorityStatus: "available_in_source",
          evidenceRoute: "Source Formula Ledger.",
          failureConsequence: "The prediction cannot be derived.",
        }],
      },
    },
    references: [],
  });
  let activeDrafts = [1, 2, 3, 4].map(apiDraft);
  let activeCompletion = JSON.stringify({ ideas: activeDrafts });

  const mutable = service as unknown as {
    getWorkflowCompletionAuditOptions(): Promise<Record<string, unknown>>;
    getIdeaWorkflowModelPools(): {
      chair: typeof model;
      scoringModels: Array<typeof model>;
      replacementModels: Array<typeof model>;
      repairSeedModels: Array<typeof model>;
    };
    buildIdeaGenerationPromptContext(): Promise<Record<string, string>>;
    completeWorkflowStageWithChairFailover(): Promise<{ chair: typeof model; completion: string }>;
    repairIdeaResponseWithModelFallback(): Promise<{
      parsed: { sourcePaperSummary: string; ideas: typeof activeDrafts };
      repairModel?: typeof model;
    }>;
    completeIdeaGenerationCompactRecovery(): Promise<string>;
    generateIdeaCandidates(
      session: ResearchSession,
      models: Array<typeof model>,
      chairAiModelId?: string,
    ): Promise<ResearchIdea[]>;
  };
  mutable.getWorkflowCompletionAuditOptions = async () => ({});
  mutable.getIdeaWorkflowModelPools = () => ({
    chair: model,
    scoringModels: [model],
    replacementModels: [model],
    repairSeedModels: [model],
  });
  mutable.buildIdeaGenerationPromptContext = async () => ({
    sourceScientificState: "source",
    sourceFormulaLedgerState: "ledger",
    literatureScientificState: "literature",
    exactArtifactPack: "artifacts",
  });
  mutable.completeWorkflowStageWithChairFailover = async () => ({
    chair: model,
    completion: activeCompletion,
  });
  mutable.repairIdeaResponseWithModelFallback = async () => ({
    parsed: { sourcePaperSummary: "", ideas: activeDrafts },
    repairModel: model,
  });
  mutable.completeIdeaGenerationCompactRecovery = async () => activeCompletion;

  const sentinelIdea = idea(99);
  const session = {
    id: "automatic-idea-count-transaction",
    externalDataAcquisitionEnabled: false,
    workflow: {
      stage: "literature_confirmation",
      paperStyle: "article",
      scientificRepairContext: "",
      ideas: [sentinelIdea],
      ideaLedger: [],
      topIdeaIds: [sentinelIdea.id],
      rejectedIdeaIds: [],
      ideaReportPath: "canonical/idea-report.pdf",
      ideaReportJsonPath: "canonical/idea-report.json",
    },
    messages: [],
    activity: [],
  } as unknown as ResearchSession;
  const scientificStateBefore = structuredClone({
    ideas: session.workflow.ideas,
    topIdeaIds: session.workflow.topIdeaIds,
    ideaReportPath: session.workflow.ideaReportPath,
    ideaReportJsonPath: session.workflow.ideaReportJsonPath,
  });

  await assert.rejects(
    mutable.generateIdeaCandidates(session, [model], model.id),
    /did not complete the fixed candidate board.*must contain exactly 5 usable candidate ideas; received 4/,
  );
  assert.deepEqual({
    ideas: session.workflow.ideas,
    topIdeaIds: session.workflow.topIdeaIds,
    ideaReportPath: session.workflow.ideaReportPath,
    ideaReportJsonPath: session.workflow.ideaReportJsonPath,
  }, scientificStateBefore);
  assert.deepEqual(session.messages, []);
  assert.equal(saveCalls, 0);

  activeDrafts = [1, 2, 3, 4, 5].map(apiDraft);
  activeDrafts[0] = {
    ...activeDrafts[0],
    risks: "If full-text review shows that the same comparison already exists, retarget the idea.",
    risksLatex:
      "If full-text review shows that the same comparison already exists, retarget the idea.",
  };
  activeCompletion = JSON.stringify({ ideas: activeDrafts });

  await assert.rejects(
    mutable.generateIdeaCandidates(session, [model], model.id),
    /did not complete the fixed candidate board.*must not bind novelty/,
  );
  assert.deepEqual({
    ideas: session.workflow.ideas,
    topIdeaIds: session.workflow.topIdeaIds,
    ideaReportPath: session.workflow.ideaReportPath,
    ideaReportJsonPath: session.workflow.ideaReportJsonPath,
  }, scientificStateBefore);
  assert.deepEqual(session.messages, []);
  assert.equal(saveCalls, 0);
});

const orchestratorSourceText = fs.readFileSync(path.resolve("src/services/orchestrator.ts"), "utf8");

// Read an engine limit straight out of its declaration so a descriptor assertion below
// tracks the constant instead of restating a number that could silently drift from it.
function orchestratorNumericConstant(name: string): number {
  const declaration = orchestratorSourceText.match(new RegExp(`^const ${name} =\\s*([^;]+);`, "m"));
  assert.ok(declaration, `${name} must remain a top-level numeric constant in orchestrator.ts`);
  const factors = declaration[1]
    .split("*")
    .map((factor) => Number(factor.replace(/_/g, "").trim()));
  assert.ok(
    factors.length > 0 && factors.every((factor) => Number.isFinite(factor)),
    `${name} must remain a product of numeric literals`,
  );
  return factors.reduce((product, factor) => product * factor, 1);
}

const LITERATURE_SURVEY_JSON_PATH = "C:\\workspace\\literature-survey\\literature_survey.json";
const LITERATURE_CANDIDATE_POOL_PATH = "C:\\workspace\\literature-survey\\literature_candidates.json";

type IdeaPromptContext = {
  sourceScientificState: string;
  sourceFormulaLedgerState: string;
  literatureScientificState: string;
  exactArtifactPack: string;
};

type IdeaPromptContextInternals = {
  readWorkflowCriticalArtifactForPrompt(filePath?: string): Promise<string>;
  buildIdeaGenerationPromptContext(session: ResearchSession): Promise<IdeaPromptContext>;
};

// The real buildIdeaGenerationPromptContext runs; only the artifact reader is replaced so the
// fixture bytes stand in for the accepted canonical files.
function ideaPromptContextService(artifactContentByPath: Record<string, string>): IdeaPromptContextInternals {
  const service = new OrchestratorService({} as never, {} as never, {} as never, {} as never);
  const internal = service as unknown as IdeaPromptContextInternals;
  internal.readWorkflowCriticalArtifactForPrompt = async (filePath) =>
    (filePath ? artifactContentByPath[filePath] ?? "" : "");
  return internal;
}

function ideaPromptSession(workflow: Record<string, unknown>): ResearchSession {
  return {
    id: "idea-prompt-context-session",
    workspacePath: "C:\\workspace",
    documents: [],
    messages: [],
    activity: [],
    workflow: {
      stage: "idea_generation_confirmation",
      paperStyle: "article",
      topicSummary: "An accepted topic summary.",
      documentSummary: "",
      ...workflow,
    },
  } as unknown as ResearchSession;
}

// Candidate 1 is API-carried, 2 and 3 are preserved source context under the two spellings the
// shared predicate accepts, and 4 is a screened-out row the survey declined to carry.
function literatureSurveyFixtureJson(): string {
  return JSON.stringify(
    {
      schemaVersion: "autophysicist-literature-survey-v1",
      status: "complete",
      summary: "An API-authored survey summary.",
      carryForwardCandidateNumbers: [1],
      referenceInventory: [
        {
          candidateNumber: 1,
          title: "API carried candidate",
          identifier: "arXiv:2501.00001",
          bibtexKey: "Carried:2025",
        },
        {
          candidateNumber: 2,
          title: "Preserved source-context prior art",
          classification: "Preserved_Source_Context",
          identifier: "arXiv:2401.00002",
        },
        {
          candidateNumber: 3,
          title: "Source-context flagged prior art",
          sourceContext: true,
          identifier: "arXiv:2301.00003",
        },
        {
          candidateNumber: 4,
          title: "Screened out candidate",
          identifier: "arXiv:2201.00004",
        },
      ],
      referenceAssessments: [
        { candidateNumber: 1, judgement: "Directly related to the source observable." },
        { candidateNumber: 2, judgement: "Prior art the source article itself builds on." },
        { candidateNumber: 4, judgement: "Screened out as unrelated to the source question." },
      ],
    },
    null,
    2,
  );
}

type ProjectedIdeaLiteratureState = {
  schemaVersion: string;
  apiAuthoredLiteratureSurvey: Record<string, unknown>;
  carryForwardReferences: Array<Record<string, unknown>>;
  carryForwardReferenceAssessments: Array<Record<string, unknown>>;
  exactInventoryPolicy: string;
};

async function projectIdeaLiteratureState(): Promise<ProjectedIdeaLiteratureState> {
  const internal = ideaPromptContextService({
    [LITERATURE_SURVEY_JSON_PATH]: literatureSurveyFixtureJson(),
  });
  const context = await internal.buildIdeaGenerationPromptContext(
    ideaPromptSession({ literatureSurveyJsonPath: LITERATURE_SURVEY_JSON_PATH }),
  );
  return JSON.parse(context.literatureScientificState) as ProjectedIdeaLiteratureState;
}

test("Idea Generation literature state retains preserved source-context rows the API never carried forward", async () => {
  const state = await projectIdeaLiteratureState();
  assert.equal(state.schemaVersion, "autophysicist-idea-literature-state-v1");
  assert.deepEqual(
    state.carryForwardReferences.map((entry) => entry.candidateNumber),
    [1, 2, 3],
    "both source-context spellings must survive alongside the API carry-forward selection",
  );
  assert.equal(state.carryForwardReferences[1]?.identifier, "arXiv:2401.00002");
  assert.equal(state.carryForwardReferences[2]?.identifier, "arXiv:2301.00003");
});

test("Idea Generation literature state re-emits survey assessments for retained rows only", async () => {
  const state = await projectIdeaLiteratureState();
  assert.deepEqual(
    state.carryForwardReferenceAssessments.map((entry) => entry.candidateNumber),
    [1, 2],
    "the survey's own judgement travels with retained rows, and only with retained rows",
  );
  assert.equal(
    state.carryForwardReferenceAssessments.some((entry) => entry.candidateNumber === 4),
    false,
    "a declined candidate must not arrive with an assessment the idea board can read",
  );
  assert.equal(
    state.carryForwardReferenceAssessments.some((entry) => entry.candidateNumber === 3),
    false,
    "a retained row the survey never assessed must stay silent rather than gain an implied judgement",
  );
  assert.equal("referenceInventory" in state.apiAuthoredLiteratureSurvey, false);
  assert.equal("referenceAssessments" in state.apiAuthoredLiteratureSurvey, false);
});

test("Idea Generation literature state still excludes a row that is neither carried nor source context", async () => {
  const state = await projectIdeaLiteratureState();
  assert.equal(
    state.carryForwardReferences.some((entry) => entry.candidateNumber === 4),
    false,
    "retention is carry-forward plus source context, never every inventory row",
  );
});

function candidatePoolMarker(exactArtifactPack: string) {
  return parseWorkflowArtifactMarkers(exactArtifactPack).find((marker) =>
    marker.id.startsWith("candidate-literature-references-json"),
  );
}

test("Idea Generation marks the literature candidate pool required whenever its path exists", async () => {
  const internal = ideaPromptContextService({
    [LITERATURE_SURVEY_JSON_PATH]: literatureSurveyFixtureJson(),
    [LITERATURE_CANDIDATE_POOL_PATH]: JSON.stringify({
      schemaVersion: "autophysicist-literature-candidate-pool-v1",
      candidates: [{ candidateNumber: 1, title: "API carried candidate", abstract: "Discovery-time abstract." }],
    }),
  });
  const context = await internal.buildIdeaGenerationPromptContext(
    ideaPromptSession({
      literatureSurveyJsonPath: LITERATURE_SURVEY_JSON_PATH,
      literatureCandidateReferencesPath: LITERATURE_CANDIDATE_POOL_PATH,
    }),
  );
  const marker = candidatePoolMarker(context.exactArtifactPack);
  assert.ok(marker, "the candidate pool must be registered in the Idea Generation artifact pack");
  assert.equal(
    marker.required,
    true,
    "a registered candidate pool must force an explicit read or an explicit blocker, never a silent drop",
  );
  assert.match(marker.content, /Discovery-time abstract/);
});

test("Idea Generation leaves the literature candidate pool not required when no pool path exists", async () => {
  const internal = ideaPromptContextService({
    [LITERATURE_SURVEY_JSON_PATH]: literatureSurveyFixtureJson(),
  });
  const context = await internal.buildIdeaGenerationPromptContext(
    ideaPromptSession({ literatureSurveyJsonPath: LITERATURE_SURVEY_JSON_PATH }),
  );
  assert.equal(candidatePoolMarker(context.exactArtifactPack), undefined);
  const missingMarker = context.exactArtifactPack.match(
    /\[\[AP_ARTIFACT_MISSING id=candidate-literature-references-json-[^\s]+ required=(true|false)/,
  );
  assert.ok(missingMarker, "an absent candidate pool must still be declared as a missing artifact");
  assert.equal(
    missingMarker[1],
    "false",
    "an unset pool path is not a blocker, so the entry must not be reported as a required gap",
  );
});

test("Idea Generation reports an unreadable candidate pool as a required gap rather than dropping it", async () => {
  const internal = ideaPromptContextService({
    [LITERATURE_SURVEY_JSON_PATH]: literatureSurveyFixtureJson(),
  });
  const context = await internal.buildIdeaGenerationPromptContext(
    ideaPromptSession({
      literatureSurveyJsonPath: LITERATURE_SURVEY_JSON_PATH,
      literatureCandidateReferencesPath: LITERATURE_CANDIDATE_POOL_PATH,
    }),
  );
  const missingMarker = context.exactArtifactPack.match(
    /\[\[AP_ARTIFACT_MISSING id=candidate-literature-references-json-[^\s]+ required=(true|false)/,
  );
  assert.ok(missingMarker, "a pool path that reads empty must still be declared as a missing artifact");
  assert.equal(missingMarker[1], "true");
});

type IdeaGenerationInternals = {
  getWorkflowCompletionAuditOptions(): Promise<Record<string, unknown>>;
  getIdeaWorkflowModelPools(): {
    chair: ModelConfig;
    scoringModels: ModelConfig[];
    replacementModels: ModelConfig[];
    repairSeedModels: ModelConfig[];
  };
  buildIdeaGenerationPromptContext(): Promise<IdeaPromptContext>;
  completeWorkflowStageWithChairFailover(
    session: ResearchSession,
    models: ModelConfig[],
    chairAiModelId: string,
    stageLabel: string,
    buildMessages: () => Array<{ role: string; content: string }>,
  ): Promise<{ chair: ModelConfig; completion: string }>;
  repairIdeaResponseWithModelFallback(): Promise<{
    parsed: { sourcePaperSummary: string; ideas: unknown[] };
    repairModel?: ModelConfig;
  }>;
  completeIdeaGenerationCompactRecovery(chair: ModelConfig, prompt: string): Promise<string>;
  generateIdeaCandidates(
    session: ResearchSession,
    models: ModelConfig[],
    chairAiModelId?: string,
  ): Promise<ResearchIdea[]>;
};

// Both Idea Generation prompts are captured from the real generateIdeaCandidates path: an empty
// board drives the seed prompt and then the compact retry prompt before the stage refuses.
async function captureIdeaGenerationPrompts(
  externalDataAcquisitionEnabled: boolean,
): Promise<{ fullPrompt: string; compactPrompt: string }> {
  const service = new OrchestratorService(
    {
      async saveSession(session: ResearchSession) {
        return session;
      },
    } as never,
    {} as never,
    {} as never,
    {} as never,
  );
  const model = {
    id: "test-model",
    label: "Test Model",
    provider: "openai-compatible",
    model: "test-model",
    baseUrl: "http://127.0.0.1:1",
  } as ModelConfig;
  let fullPrompt = "";
  let compactPrompt = "";
  const internal = service as unknown as IdeaGenerationInternals;
  internal.getWorkflowCompletionAuditOptions = async () => ({});
  internal.getIdeaWorkflowModelPools = () => ({
    chair: model,
    scoringModels: [model],
    replacementModels: [model],
    repairSeedModels: [model],
  });
  internal.buildIdeaGenerationPromptContext = async () => ({
    sourceScientificState: "source state",
    sourceFormulaLedgerState: "ledger state",
    literatureScientificState: "literature state",
    exactArtifactPack: "artifact pack",
  });
  internal.completeWorkflowStageWithChairFailover = async (
    _session,
    _models,
    _chairAiModelId,
    _stageLabel,
    buildMessages,
  ) => {
    fullPrompt = buildMessages()
      .map((message) => message.content)
      .join("\n");
    return { chair: model, completion: JSON.stringify({ ideas: [] }) };
  };
  internal.repairIdeaResponseWithModelFallback = async () => ({
    parsed: { sourcePaperSummary: "", ideas: [] },
    repairModel: model,
  });
  internal.completeIdeaGenerationCompactRecovery = async (_chair, prompt) => {
    compactPrompt = prompt;
    return JSON.stringify({ ideas: [] });
  };

  const session = {
    id: "idea-capability-descriptor-session",
    externalDataAcquisitionEnabled,
    workflow: {
      stage: "literature_confirmation",
      paperStyle: "article",
      scientificRepairContext: "",
      ideas: [],
      ideaLedger: [],
      topIdeaIds: [],
      rejectedIdeaIds: [],
    },
    messages: [],
    activity: [],
  } as unknown as ResearchSession;

  await assert.rejects(internal.generateIdeaCandidates(session, [model], model.id));
  assert.ok(fullPrompt, "the full Idea Generation seed prompt must have been built");
  assert.ok(compactPrompt, "the compact Idea Generation retry prompt must have been built");
  return { fullPrompt, compactPrompt };
}

function runtimeCapabilityDescriptorLines(prompt: string): string[] {
  const lines = prompt.split("\n");
  const start = lines.findIndex((line) => line.startsWith("Factual execution-capability descriptor"));
  const end = lines.findIndex((line) => line.startsWith("- Judge dataSufficiency"));
  assert.ok(
    start >= 0 && end > start,
    "the Idea Generation prompt must carry the runtime execution-capability descriptor",
  );
  return lines.slice(start, end + 1);
}

test("both Idea Generation prompt builders state the runtime execution-capability descriptor", async () => {
  const { fullPrompt, compactPrompt } = await captureIdeaGenerationPrompts(false);
  const fullDescriptor = runtimeCapabilityDescriptorLines(fullPrompt);
  const compactDescriptor = runtimeCapabilityDescriptorLines(compactPrompt);
  assert.ok(fullDescriptor.length > 5);
  assert.deepEqual(
    compactDescriptor,
    fullDescriptor,
    "the compact retry shortens instructions only; it must not drop or reword execution facts",
  );
});

test("the runtime capability descriptor differs between acquisition modes only in the acquisition line", async () => {
  const off = runtimeCapabilityDescriptorLines((await captureIdeaGenerationPrompts(false)).fullPrompt);
  const on = runtimeCapabilityDescriptorLines((await captureIdeaGenerationPrompts(true)).fullPrompt);
  assert.equal(on.length, off.length);
  const differing = on
    .map((line, index) => (line === off[index] ? -1 : index))
    .filter((index) => index >= 0);
  assert.deepEqual(differing, [1], "only the acquisition-mode line may depend on the mode");
  assert.match(off[1], /External data acquisition is Off: the engine performs no external data acquisition/);
  assert.match(on[1], /External data acquisition is On:/);
});

test("every numeric limit in the runtime capability descriptor is interpolated from its engine constant", async () => {
  const acquisitionAttempts = orchestratorNumericConstant("MAX_DATA_AUTO_ACQUISITION_ATTEMPTS");
  const acquisitionDowngrades = orchestratorNumericConstant("MAX_DATA_AUTO_ACQUISITION_DOWNGRADES");
  const maxRedirects = orchestratorNumericConstant("PUBLIC_DATA_DOWNLOAD_MAX_REDIRECTS");
  const maxMiB = Math.round(orchestratorNumericConstant("PUBLIC_DATA_DOWNLOAD_MAX_BYTES") / (1024 * 1024));
  const maxMinutes = Math.round(orchestratorNumericConstant("PUBLIC_DATA_DOWNLOAD_TIMEOUT_MS") / 60_000);
  const programRepairLimit = orchestratorNumericConstant("PROGRAM_EXECUTION_REPAIR_LIMIT");
  const runTimeoutSeconds = Math.max(
    orchestratorNumericConstant("PROGRAM_RUN_DEFAULT_TIMEOUT_SECONDS"),
    orchestratorNumericConstant("PROGRAM_RUN_AUTO_TIMEOUT_SECONDS"),
  );
  const silentStallSeconds = orchestratorNumericConstant("PROGRAM_RUN_SILENT_STALL_SECONDS");
  const outputTailLimit = orchestratorNumericConstant("PROGRAM_RUN_OUTPUT_TAIL_LIMIT");

  const descriptor = runtimeCapabilityDescriptorLines(
    (await captureIdeaGenerationPrompts(true)).fullPrompt,
  ).join("\n");

  for (const expected of [
    new RegExp(`at most ${acquisitionAttempts} acquisition pass`),
    new RegExp(`at most ${acquisitionDowngrades} time`),
    new RegExp(`through at most ${maxRedirects} redirects`),
    new RegExp(`at most ${maxMiB} MiB and ${maxMinutes} minutes per file`),
    new RegExp(`exactly ${programRepairLimit} repair round`),
    new RegExp(`default wall-clock deadline of ${runTimeoutSeconds} seconds`),
    new RegExp(`after ${silentStallSeconds} seconds with no stdout`),
    new RegExp(`only the last ${outputTailLimit} characters`),
  ]) {
    assert.match(descriptor, expected);
  }

  const statedNumbers = [...descriptor.matchAll(/\d+/g)].map((match) => Number(match[0]));
  const constantNumbers = new Set([
    acquisitionAttempts,
    acquisitionDowngrades,
    maxRedirects,
    maxMiB,
    maxMinutes,
    programRepairLimit,
    runTimeoutSeconds,
    silentStallSeconds,
    outputTailLimit,
  ]);
  for (const stated of statedNumbers) {
    assert.ok(
      constantNumbers.has(stated),
      `the descriptor states ${stated}, which no engine constant produces; every limit must be interpolated`,
    );
  }
});

test("the runtime capability descriptor states that the engine cannot digitize a figure or plot", async () => {
  for (const externalDataAcquisitionEnabled of [false, true]) {
    const descriptor = runtimeCapabilityDescriptorLines(
      (await captureIdeaGenerationPrompts(externalDataAcquisitionEnabled)).fullPrompt,
    ).join("\n");
    assert.match(
      descriptor,
      /The engine has no figure, plot, image, or curve digitization capability of any kind\./,
      `the ${externalDataAcquisitionEnabled ? "On" : "Off"} descriptor must deny figure digitization`,
    );
    assert.match(descriptor, /A quantity that exists only as a picture cannot become numbers here\./);
  }
});

test("external-data ideation does not promise unimplemented figure digitization outside its capability descriptor", async () => {
  const { fullPrompt, compactPrompt } = await captureIdeaGenerationPrompts(true);
  assert.match(fullPrompt, /This engine cannot digitize figures/);
  assert.match(fullPrompt, /a figure-only dependency remains unavailable in this run/);
  assert.match(fullPrompt, /future capability requirement, never as acquired or executable numerical evidence/);
  for (const prompt of [fullPrompt, compactPrompt]) {
    assert.doesNotMatch(prompt, /Figure digitization may be proposed only/);
    assert.match(prompt, /no figure, plot, image, or curve digitization capability/);
  }
});

// The retained set is wider than carry-forward plus source context: the citation plan and the
// cross-source companion list are separate API-authored authorities whose rows must stay inline
// with their identifiers. Pin them so a "simplification" of the retention rule cannot drop them.
test("Idea Generation literature state also retains citation-plan and companion rows named by the survey", async () => {
  const survey = JSON.parse(literatureSurveyFixtureJson()) as Record<string, unknown>;
  (survey.referenceInventory as Array<Record<string, unknown>>).push(
    { candidateNumber: 5, title: "Citation-plan row", identifier: "arXiv:2101.00005" },
    { candidateNumber: 6, title: "Companion source candidate", identifier: "arXiv:2001.00006" },
  );
  survey.citationPlan = [{ bucket: "directly_related", candidateNumbers: [5] }];
  survey.companionSourceCandidates = [{ candidateNumber: 6, title: "Companion source candidate" }];
  const internal = ideaPromptContextService({
    [LITERATURE_SURVEY_JSON_PATH]: JSON.stringify(survey),
  });
  const context = await internal.buildIdeaGenerationPromptContext(
    ideaPromptSession({ literatureSurveyJsonPath: LITERATURE_SURVEY_JSON_PATH }),
  );
  const state = JSON.parse(context.literatureScientificState) as ProjectedIdeaLiteratureState;
  assert.deepEqual(
    state.carryForwardReferences.map((entry) => entry.candidateNumber),
    [1, 2, 3, 5, 6],
  );
  assert.equal(
    state.carryForwardReferences.some((entry) => entry.candidateNumber === 4),
    false,
  );
});
