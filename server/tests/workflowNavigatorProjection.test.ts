import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { projectWorkflowNavigator } from "../src/services/workflowNavigatorProjection.js";
import type { ResearchSession, ResearchWorkflowState } from "../src/types.js";

function baseWorkflow(overrides: Partial<ResearchWorkflowState> = {}): ResearchWorkflowState {
  return {
    stage: "topic_input",
    topicPrompt: "",
    topicNotes: [],
    topicSummary: "",
    potentialDirections: [],
    documentSummary: "",
    literatureReferences: [],
    literatureCitationPlan: [],
    literatureSurveyNotes: [],
    literatureSurveyRound: 0,
    userScoringState: "undecided",
    ideas: [],
    ideaLedger: [],
    topIdeaIds: [],
    plans: [],
    topPlanIds: [],
    planFeedbackState: "undecided",
    planUserFeedbackNotes: [],
    derivations: [],
    derivationFeedbackState: "undecided",
    derivationUserFeedbackNotes: [],
    dataArtifacts: [],
    dataFeedbackState: "undecided",
    dataUserFeedbackNotes: [],
    programPlans: [],
    programPlanFeedbackState: "undecided",
    programPlanUserFeedbackNotes: [],
    programs: [],
    programFeedbackState: "undecided",
    programUserFeedbackNotes: [],
    programScoringState: "undecided",
    papers: [],
    paperFeedbackState: "undecided",
    paperUserFeedbackNotes: [],
    paperScoringState: "undecided",
    ...overrides,
  };
}

function session(workflow: Partial<ResearchWorkflowState>, withSource = true): ResearchSession {
  const timestamp = "2026-07-21T12:00:00.000Z";
  // Most cases exercise downstream navigator behavior. Give them an explicit,
  // durable Source prefix instead of relying on later checkpoints to imply it.
  const completedSourcePrefix: Partial<ResearchWorkflowState> = withSource
    ? {
        sourceDigestMarkdownPath: "source-resolution/source_digest.tex",
        sourceDigestJsonPath: "source-resolution/source_digest.json",
        sourceDigestPdfPath: "source-resolution/source_digest.pdf",
        sourceFormulaLedgerMarkdownPath: "source-formula-ledger/source_formula_ledger.tex",
        sourceFormulaLedgerJsonPath: "source-formula-ledger/source_formula_ledger.json",
        sourceFormulaLedgerPath: "source-formula-ledger/source_formula_ledger.pdf",
        literatureSurveyMarkdownPath: "literature-survey/literature_survey.tex",
        literatureSurveyJsonPath: "literature-survey/literature_survey.json",
        literatureSurveyPdfPath: "literature-survey/literature_survey.pdf",
      }
    : {};
  return {
    schemaVersion: "autophysicist-research-session-v1",
    id: "navigator-test",
    title: "Navigator test",
    createdAt: timestamp,
    updatedAt: timestamp,
    workspacePath: "E:\\workspace",
    autoResearchEnabled: false,
    externalDataAcquisitionEnabled: false,
    workflowRevision: 7,
    workflow: baseWorkflow({ ...completedSourcePrefix, ...workflow }),
    authors: [],
    documents: withSource
      ? [{ id: "source", fileType: "source", name: "paper.tex" } as ResearchSession["documents"][number]]
      : [],
    messages: [],
    pendingWrites: [],
    pendingCommands: [],
    isolatedRuns: [],
    activity: [],
  };
}

test("a later Literature Survey artifact cannot conceal a missing Formula Ledger prerequisite", () => {
  const result = projectWorkflowNavigator(session({
    stage: "literature_confirmation",
    sourceFormulaLedgerMarkdownPath: undefined,
    sourceFormulaLedgerJsonPath: undefined,
    sourceFormulaLedgerPath: undefined,
    literatureReferences: [{} as ResearchWorkflowState["literatureReferences"][number]],
  }));

  assert.equal(result.reason, "checkpoint");
  assert.equal(result.activeStageId, "source_formula_ledger");
  assert.equal(projectedStage(result, "reference_intake").status, "done");
  assert.equal(projectedStage(result, "source_resolution_digest").status, "done");
  assert.equal(projectedStage(result, "source_formula_ledger").status, "current");
  assert.equal(projectedStage(result, "literature_survey").status, "upcoming");
  assert.match(
    result.invariantIssues.join("\n"),
    /source prerequisite gap: Source Formula Ledger artifact is missing while stage evidence exists for Literature Survey/,
  );
});

for (const testCase of [
  {
    label: "Source Digest",
    expectedStageId: "source_resolution_digest",
    missingPath: { sourceDigestPdfPath: undefined },
  },
  {
    label: "Source Formula Ledger",
    expectedStageId: "source_formula_ledger",
    missingPath: { sourceFormulaLedgerPath: undefined },
  },
  {
    label: "Literature Survey",
    expectedStageId: "literature_survey",
    missingPath: { literatureSurveyPdfPath: undefined },
  },
] satisfies Array<{
  label: string;
  expectedStageId: "source_resolution_digest" | "source_formula_ledger" | "literature_survey";
  missingPath: Partial<ResearchWorkflowState>;
}>) {
  test(`${testCase.label} remains incomplete when only part of its durable three-file set exists`, () => {
    const result = projectWorkflowNavigator(session({
      stage: "literature_confirmation",
      ...testCase.missingPath,
    }));

    assert.equal(result.activeStageId, testCase.expectedStageId);
    assert.equal(projectedStage(result, testCase.expectedStageId).status, "current");
    assert.match(result.invariantIssues.join("\n"), new RegExp(`source prerequisite gap: .*${testCase.label}`));
  });
}

test("in-memory Source state does not complete a stage without its durable artifact", () => {
  const result = projectWorkflowNavigator(session({
    stage: "literature_confirmation",
    sourceDigestMarkdownPath: undefined,
    sourceDigestJsonPath: undefined,
    sourceDigestPdfPath: undefined,
    sourceFormulaLedgerMarkdownPath: undefined,
    sourceFormulaLedgerJsonPath: undefined,
    sourceFormulaLedgerPath: undefined,
    literatureSurveyMarkdownPath: undefined,
    literatureSurveyJsonPath: undefined,
    literatureSurveyPdfPath: undefined,
    topicSummary: "An in-memory digest that was never committed.",
    literatureReferences: [{} as ResearchWorkflowState["literatureReferences"][number]],
  }));

  assert.equal(result.activeStageId, "source_resolution_digest");
  assert.equal(projectedStage(result, "source_resolution_digest").status, "current");
  assert.equal(projectedStage(result, "source_formula_ledger").status, "upcoming");
  assert.equal(projectedStage(result, "literature_survey").status, "upcoming");
  assert.match(result.invariantIssues.join("\n"), /source prerequisite gap: Source Resolution \/ Source Digest artifact is missing/);
});

function projectedStage(result: ReturnType<typeof projectWorkflowNavigator>, stageId: string) {
  const stage = result.stages.find((entry) => entry.id === stageId);
  assert.ok(stage, `missing projected stage ${stageId}`);
  return stage;
}

test("a completed checkpoint labels the next stage ready rather than active", () => {
  const result = projectWorkflowNavigator(session({
    stage: "literature_confirmation",
    topicSummary: "Source digest",
    sourceFormulaLedgerPath: "formula-ledger.pdf",
    literatureSurveyPdfPath: "literature-survey.pdf",
    literatureReferences: [{} as ResearchWorkflowState["literatureReferences"][number]],
  }));

  assert.equal(result.reason, "checkpoint");
  assert.equal(result.activeStageId, "idea_generation");
  assert.equal(projectedStage(result, "idea_generation").status, "current");
  assert.equal(projectedStage(result, "idea_generation").statusLabel, "ready");
});

test("an empty project labels Reference Intake as waiting for source", () => {
  const result = projectWorkflowNavigator(session({}, false));

  assert.equal(result.reason, "waiting_for_source");
  assert.equal(result.activeStageId, "reference_intake");
  assert.equal(projectedStage(result, "reference_intake").statusLabel, "waiting for source");
});

test("a target-definition subartifact keeps the unified Research Contract active", () => {
  const result = projectWorkflowNavigator(session({
    stage: "idea_selected",
    topicSummary: "Source digest",
    sourceFormulaLedgerPath: "formula-ledger.pdf",
    literatureReferences: [{} as ResearchWorkflowState["literatureReferences"][number]],
    ideas: [{ id: "idea-1" } as ResearchWorkflowState["ideas"][number]],
    ideaLedger: [{ status: "prior_art_passed" } as ResearchWorkflowState["ideaLedger"][number]],
    selectedIdeaId: "idea-1",
    noveltyContextCheckPath: "novelty.pdf",
    researchTargetContractPath: "target.pdf",
    researchTargetNoveltyCheckRequired: false,
    activeRepairPacket: {
      status: "receipt_recorded",
      targetRoute: "Research Target Contract",
    } as ResearchWorkflowState["activeRepairPacket"],
  }));

  assert.equal(result.activeStageId, "research_target_contract");
  assert.equal(result.badge, "Research Contract");
  assert.equal(projectedStage(result, "research_target_contract").status, "current");
  assert.deepEqual(result.invariantIssues, []);
});

test("a revised target requiring a novelty recheck overrides retained target artifacts", () => {
  const result = projectWorkflowNavigator(session({
    stage: "idea_selected",
    topicSummary: "Source digest",
    sourceFormulaLedgerPath: "formula-ledger.pdf",
    literatureReferences: [{} as ResearchWorkflowState["literatureReferences"][number]],
    ideas: [{ id: "idea-1" } as ResearchWorkflowState["ideas"][number]],
    ideaLedger: [{ status: "prior_art_passed" } as ResearchWorkflowState["ideaLedger"][number]],
    selectedIdeaId: "idea-1",
    noveltyContextCheckPath: "historical-novelty.pdf",
    researchTargetContractPath: "revised-target.pdf",
    researchTargetNoveltyCheckRequired: true,
  }));

  assert.equal(result.reason, "checkpoint");
  assert.equal(result.activeStageId, "novelty_context_check");
  assert.equal(result.badge, "Novelty Context Check");
  assert.equal(projectedStage(result, "novelty_context_check").status, "current");
  assert.equal(projectedStage(result, "novelty_context_check").statusLabel, "ready");
  assert.equal(projectedStage(result, "research_target_contract").status, "upcoming");
  assert.deepEqual(result.invariantIssues, []);
});

function compositeIdeaSelectionState(
  overrides: Partial<ResearchWorkflowState> = {},
): Partial<ResearchWorkflowState> {
  const candidate = (id: string, title: string) => ({
    id,
    title,
  }) as ResearchWorkflowState["ideas"][number];
  const constituent = (ideaId: string, ideaTitle: string) => ({
    ideaId,
    ideaTitle,
    contribution: `Indispensable contribution from ${ideaTitle}`,
    noveltyStatus: "incremental" as const,
    recommendation: "reserve" as const,
    evidenceAnchorIdentifiers: [`anchor-${ideaId}`],
    remainingRisk: `Risk retained for ${ideaTitle}`,
  });
  const consolidatedIdea = {
    id: "idea-composite",
    title: "Unified publishable target",
    summary: "One physical question answered by a coherent integration.",
    motivation: "The integration closes the journal-level evidence chain.",
    firstStep: "Derive the shared observable.",
    risks: "Integration-level risk remains explicit.",
    requiredSourceData: "Source inputs",
    optionalData: "Optional comparison",
    dataSufficiency: "conditional_source_theory",
    loadBearingFeasibility: {
      centralDeliverable: "One journal-level result",
      dependencies: [],
      verdict: "plausible" as const,
      rationale: "The two constituents are jointly sufficient.",
      journalLevelFallback: "A bounded analytic result.",
      retargetTrigger: "The shared observable cannot be derived.",
    },
    references: [],
  };
  return {
    stage: "idea_selected",
    ideas: [candidate("idea-1", "Candidate one"), candidate("idea-2", "Candidate two"), candidate("idea-composite", consolidatedIdea.title)],
    ideaLedger: [
      { ideaId: "idea-1", status: "prior_art_passed" },
      { ideaId: "idea-2", status: "prior_art_provisional" },
    ] as ResearchWorkflowState["ideaLedger"],
    selectedIdeaId: "idea-composite",
    noveltyContextCheckPath: "historical-novelty.pdf",
    researchTargetContractPath: "consolidated-target.pdf",
    researchTargetNoveltyCheckRequired: true,
    ideaSelectionContract: {
      schemaVersion: "autophysicist-idea-selection-v1",
      selectionMode: "composite",
      constituentIdeaIds: ["idea-1", "idea-2"],
      constituents: [
        constituent("idea-1", "Candidate one"),
        constituent("idea-2", "Candidate two"),
      ],
      synergyIncrement: "The shared observable connects the two mechanisms.",
      minimalSufficiencyRationale: "Either candidate alone misses a necessary calculation.",
      antiBundlingRationale: "Both constituents feed the same claim and result figure.",
      journalLevelPotential: "journal_candidate",
      consolidatedNoveltyBoundary: "Bounded abstract-level review of the combined target.",
      requiresConsolidatedNoveltyRecheck: true,
      selectionRationale: "This is the smallest publishable combination.",
      consolidatedIdea,
    },
    ...overrides,
  };
}

function regenerateRequiredSelectionState(
  contractOverrides: Record<string, unknown> = {},
  workflowOverrides: Partial<ResearchWorkflowState> = {},
): Partial<ResearchWorkflowState> {
  return {
    stage: "idea_generation_confirmation",
    ideas: [{ id: "idea-1", title: "Board candidate" } as ResearchWorkflowState["ideas"][number]],
    ideaLedger: [{
      ideaId: "idea-1",
      status: "prior_art_provisional",
    } as ResearchWorkflowState["ideaLedger"][number]],
    noveltyContextCheckPath: "novelty-context.pdf",
    selectedIdeaId: undefined,
    ideaSelectionContract: {
      schemaVersion: "autophysicist-idea-selection-v2",
      selectionMode: "none",
      selectedIdeaId: "",
      selectedIdeaTitle: "",
      constituentIdeaIds: [],
      constituents: [],
      companionSections: [],
      synergyIncrement: "No admissible set creates the missing journal-level capability.",
      loadBearingIntegrationMechanism: "",
      minimalSufficiencyRationale: "No non-empty subset is scientifically sufficient.",
      antiBundlingRationale: "No unrelated result is bundled to force selection.",
      journalLevelPotential: "regenerate_required",
      consolidatedNoveltyBoundary: "The completed screens apply only to the rejected board.",
      requiresConsolidatedNoveltyRecheck: false,
      selectionRationale: "Generate a new five-idea board.",
      ...contractOverrides,
    } as NonNullable<ResearchWorkflowState["ideaSelectionContract"]>,
    ...workflowOverrides,
  };
}

test("a canonical regenerate-required selection is a clean zero-constituent checkpoint", () => {
  const result = projectWorkflowNavigator(session(regenerateRequiredSelectionState()));

  assert.equal(result.activeStageId, "idea_confirmation");
  assert.equal(projectedStage(result, "idea_confirmation").status, "current");
  assert.equal(projectedStage(result, "idea_confirmation").statusLabel, "regeneration required");
  assert.deepEqual(result.invariantIssues, []);
});

for (const testCase of [
  {
    label: "v1 schema",
    contractOverrides: { schemaVersion: "autophysicist-idea-selection-v1" },
    expectedIssue: /must use v2 schema/,
  },
  {
    label: "single selection mode",
    contractOverrides: { selectionMode: "single" },
    expectedIssue: /must use none mode/,
  },
  {
    label: "bound constituent",
    contractOverrides: { constituentIdeaIds: ["idea-1"] },
    expectedIssue: /must not bind constituents/,
  },
  {
    label: "missing constituent arrays",
    contractOverrides: { constituentIdeaIds: undefined, constituents: undefined },
    expectedIssue: /must use explicit empty constituent arrays/,
  },
  {
    label: "selected contract target",
    contractOverrides: { selectedIdeaId: "idea-1", selectedIdeaTitle: "Board candidate" },
    expectedIssue: /must not bind a selected target/,
  },
  {
    label: "bound companion",
    contractOverrides: { companionSections: [{ ideaId: "idea-1" }] },
    expectedIssue: /must not bind companion sections/,
  },
  {
    label: "missing companion array",
    contractOverrides: { companionSections: undefined },
    expectedIssue: /must use an explicit empty companionSections array/,
  },
  {
    label: "consolidated target property",
    contractOverrides: { consolidatedIdea: null },
    expectedIssue: /must omit consolidatedIdea/,
  },
  {
    label: "missing false recheck decision",
    contractOverrides: { requiresConsolidatedNoveltyRecheck: undefined },
    expectedIssue: /must set requiresConsolidatedNoveltyRecheck=false/,
  },
  {
    label: "non-empty integration mechanism",
    contractOverrides: { loadBearingIntegrationMechanism: "stale integration" },
    expectedIssue: /must leave loadBearingIntegrationMechanism empty/,
  },
  {
    label: "non-string integration mechanism",
    contractOverrides: { loadBearingIntegrationMechanism: 42 },
    expectedIssue: /loadBearingIntegrationMechanism must be a string when present/,
  },
] satisfies Array<{
  label: string;
  contractOverrides: Record<string, unknown>;
  expectedIssue: RegExp;
}>) {
  test(`regenerate-required selection rejects ${testCase.label}`, () => {
    const result = projectWorkflowNavigator(session(
      regenerateRequiredSelectionState(testCase.contractOverrides),
    ));

    assert.match(result.invariantIssues.join("\n"), testCase.expectedIssue);
  });
}

for (const testCase of [
  {
    label: "Research Target artifact",
    workflowOverrides: { researchTargetContractPath: "stale-research-target.pdf" },
  },
  {
    label: "active Research Target identity",
    workflowOverrides: { activeResearchTargetSignature: "stale-target-signature" },
  },
  {
    label: "selected workflow target",
    workflowOverrides: { selectedIdeaId: "idea-1" },
    expectedIssue: /regenerate-required Idea Selection must not bind a selected target/,
  },
  {
    label: "Claim-Evidence Contract authority",
    workflowOverrides: { claimEvidenceContractPath: "stale-cec.pdf" },
  },
  {
    label: "Data Contract authority",
    workflowOverrides: { dataContractPath: "stale-data-contract.pdf" },
  },
  {
    label: "Final Report authority",
    workflowOverrides: { finalReportPath: "stale-final-report.pdf" },
  },
] satisfies Array<{
  label: string;
  workflowOverrides: Partial<ResearchWorkflowState>;
  expectedIssue?: RegExp;
}>) {
  test(`regenerate-required selection rejects coexisting ${testCase.label}`, () => {
    const result = projectWorkflowNavigator(session(
      regenerateRequiredSelectionState({}, testCase.workflowOverrides),
    ));

    assert.match(
      result.invariantIssues.join("\n"),
      testCase.expectedIssue ??
        /regenerate-required Idea Selection must not coexist with Research Target or downstream authority/,
    );
  });
}

test("a composite selection keeps its consolidated target novelty recheck visible before CEC", () => {
  const result = projectWorkflowNavigator(session(compositeIdeaSelectionState()));

  assert.equal(result.activeStageId, "novelty_context_check");
  assert.equal(projectedStage(result, "novelty_context_check").statusLabel, "reviewing combined 2-idea target");
  assert.equal(projectedStage(result, "idea_confirmation").status, "upcoming");
  assert.equal(
    projectedStage(result, "idea_confirmation").statusLabel,
    "combined 2 ideas / awaiting target review",
  );
  assert.deepEqual(result.invariantIssues, []);
});

test("a rechecked composite remains one selected target while the navigator discloses its two constituents", () => {
  const result = projectWorkflowNavigator(session(compositeIdeaSelectionState({
    researchTargetNoveltyCheckRequired: false,
  })));

  assert.equal(result.activeStageId, "research_target_contract");
  assert.equal(projectedStage(result, "idea_confirmation").status, "done");
  assert.equal(projectedStage(result, "idea_confirmation").statusLabel, "combined 2 ideas");
  assert.deepEqual(result.invariantIssues, []);
});

test("Idea Selection eligibility scans each constituent's complete ledger history", () => {
  const result = projectWorkflowNavigator(session(compositeIdeaSelectionState({
    ideaLedger: [
      { ideaId: "idea-1", status: "generated" },
      { ideaId: "idea-1", status: "prior_art_passed" },
      { ideaId: "idea-1", status: "selected" },
      { ideaId: "idea-2", status: "generated" },
      { ideaId: "idea-2", status: "prior_art_provisional" },
      { ideaId: "idea-2", status: "selected" },
    ] as ResearchWorkflowState["ideaLedger"],
  })));

  assert.deepEqual(result.invariantIssues, []);
});

for (const testCase of [
  {
    label: "has no completed novelty assessment",
    statuses: ["generated", "selected"],
  },
  {
    label: "was rejected before selection",
    statuses: ["generated", "prior_art_rejected", "selected"],
  },
] satisfies Array<{
  label: string;
  statuses: Array<ResearchWorkflowState["ideaLedger"][number]["status"]>;
}>) {
  test(`Idea Selection reports a constituent that ${testCase.label}`, () => {
    const result = projectWorkflowNavigator(session(compositeIdeaSelectionState({
      ideaLedger: [
        { ideaId: "idea-1", status: "generated" },
        { ideaId: "idea-1", status: "prior_art_passed" },
        { ideaId: "idea-1", status: "selected" },
        ...testCase.statuses.map((status) => ({ ideaId: "idea-2", status })),
      ] as ResearchWorkflowState["ideaLedger"],
    })));
    const issues = result.invariantIssues.join("\n");

    assert.match(issues, /idea-2 lacks an eligible completed novelty assessment/);
    assert.doesNotMatch(issues, /idea-1 lacks an eligible completed novelty assessment/);
  });
}

test("Idea Selection eligibility is implemented as a full-ledger existence check", () => {
  const projectionSource = fs.readFileSync(
    new URL("../src/services/workflowNavigatorProjection.ts", import.meta.url),
    "utf8",
  );
  const functionStart = projectionSource.indexOf("function ideaSelectionInvariantIssues");
  const functionEnd = projectionSource.indexOf("export function projectWorkflowNavigator", functionStart);
  assert.notEqual(functionStart, -1);
  assert.notEqual(functionEnd, -1);
  const invariantSource = projectionSource.slice(functionStart, functionEnd);

  assert.match(invariantSource, /workflow\.ideaLedger\.some\(/);
  assert.doesNotMatch(invariantSource, /workflow\.ideaLedger\.find\(/);
  assert.match(invariantSource, /new Set\(\["prior_art_passed", "prior_art_provisional"\]\)/);
});

test("navigator reports mechanically invalid or unchecked composite constituents", () => {
  const invalid = compositeIdeaSelectionState();
  invalid.ideaSelectionContract = {
    ...invalid.ideaSelectionContract!,
    constituentIdeaIds: ["idea-1", "idea-2", "idea-3", "idea-4"],
    constituents: invalid.ideaSelectionContract!.constituents,
  };
  invalid.ideaLedger = [
    { ideaId: "idea-1", status: "prior_art_passed" },
    { ideaId: "idea-2", status: "prior_art_rejected" },
  ] as ResearchWorkflowState["ideaLedger"];

  const result = projectWorkflowNavigator(session(invalid));
  const issues = result.invariantIssues.join("\n");
  assert.match(issues, /must bind 1-3 constituents, found 4/);
  assert.match(issues, /idea-2 lacks an eligible completed novelty assessment/);
  assert.match(issues, /idea-3 is missing from the candidate board/);
  assert.match(issues, /idea-4 lacks an eligible completed novelty assessment/);
});

test("the unified Research Contract completes only after its claim-evidence mapping exists", () => {
  const result = projectWorkflowNavigator(session({
    stage: "data_need_check",
    researchTargetContractPath: "target.pdf",
    claimEvidenceContractPath: "research-contract.pdf",
    claimEvidenceContract: {
      id: "contract-1",
      allowedClaims: [],
      forbiddenClaims: [],
      evidenceRequirements: [],
    } as ResearchWorkflowState["claimEvidenceContract"],
  }));

  assert.equal(projectedStage(result, "research_target_contract").status, "done");
  assert.equal(result.activeStageId, "data_need_check");
});

test("a source-only Data Contract skips acquisition when every declared input is already mapped", () => {
  const result = projectWorkflowNavigator(session({
    stage: "data_contract",
    dataContractPath: "data-contract.pdf",
    dataNeedCheckPath: "data-need-check.pdf",
    dataNeedCheck: {
      overallStatus: "ready_for_derivation_plan",
      inputs: [
        { id: "D1", status: "available" },
        { id: "D2", status: "deferred" },
      ],
    } as ResearchWorkflowState["dataNeedCheck"],
  }));

  assert.equal(result.activeStageId, "data_intake_validation");
  assert.equal(projectedStage(result, "data_contract").status, "done");
  assert.equal(projectedStage(result, "data_auto_acquisition").status, "skipped");
  assert.equal(projectedStage(result, "data_intake_validation").status, "current");
});

test("a source-only Data Contract keeps acquisition current when source materialization is pending", () => {
  const result = projectWorkflowNavigator(session({
    stage: "data_contract",
    dataContractPath: "data-contract.pdf",
    dataNeedCheckPath: "data-need-check.pdf",
    dataNeedCheck: {
      overallStatus: "needs_extraction_before_derivation",
      inputs: [{ id: "D1", status: "candidate_needs_extraction" }],
    } as ResearchWorkflowState["dataNeedCheck"],
  }));

  assert.equal(result.activeStageId, "data_auto_acquisition");
  assert.equal(projectedStage(result, "data_auto_acquisition").status, "current");
});

test("an enabled external-data route skips acquisition when the API marked no work", () => {
  const currentSession = session({
    stage: "data_contract",
    dataContractPath: "data-contract.pdf",
    dataNeedCheckPath: "data-need-check.pdf",
    dataNeedCheck: {
      overallStatus: "ready_for_derivation_plan",
      inputs: [{ id: "D1", status: "available" }],
    } as ResearchWorkflowState["dataNeedCheck"],
  });
  currentSession.externalDataAcquisitionEnabled = true;
  const result = projectWorkflowNavigator(currentSession);

  assert.equal(result.activeStageId, "data_intake_validation");
  assert.equal(projectedStage(result, "data_auto_acquisition").status, "skipped");
});

test("an enabled external-data route activates acquisition for an API-marked input", () => {
  const currentSession = session({
    stage: "data_contract",
    dataContractPath: "data-contract.pdf",
    dataNeedCheckPath: "data-need-check.pdf",
    dataNeedCheck: {
      overallStatus: "needs_extraction_before_derivation",
      inputs: [{ id: "D1", status: "requires_api_acquisition" }],
    } as ResearchWorkflowState["dataNeedCheck"],
  });
  currentSession.externalDataAcquisitionEnabled = true;
  const result = projectWorkflowNavigator(currentSession);

  assert.equal(result.activeStageId, "data_auto_acquisition");
  assert.equal(projectedStage(result, "data_auto_acquisition").status, "current");
});

test("a no-calculation decision skips the complete program branch and activates Evidence Synthesis", () => {
  const result = projectWorkflowNavigator(session({
    stage: "calculation_need_check",
    calculationNeedCheckPath: "calculation-need-check.pdf",
    calculationNeedCheckJsonPath: "calculation-need-check.json",
    calculationNeedCheck: {
      status: "no_calculation_required",
      summary: "The accepted claims are fully analytic.",
    } as ResearchWorkflowState["calculationNeedCheck"],
  }));

  assert.equal(result.activeStageId, "evidence_synthesis");
  assert.equal(projectedStage(result, "calculation_need_check").status, "done");
  for (const stageId of [
    "programming_plan",
    "program_data_preparation",
    "program_execution",
    "computation_review",
  ]) {
    assert.equal(projectedStage(result, stageId).status, "skipped", `${stageId} should be skipped`);
  }
  assert.equal(projectedStage(result, "evidence_synthesis").status, "current");
});

test("completed execution with real PDF figures activates Computation Review", () => {
  const result = projectWorkflowNavigator(session({
    stage: "computation_review",
    topProgramId: "program-1",
    programs: [{
      id: "program-1",
      rank: 1,
      outputs: ["figures/figure_a.pdf", "figures/figure_b.pdf"],
    } as ResearchWorkflowState["programs"][number]],
    programRun: {
      id: "run-1",
      mode: "validation",
      status: "completed",
      programId: "program-1",
      programTitle: "Program",
      participantModelIds: ["model"],
      command: "python main.py",
      absoluteCwd: "E:\\workspace\\run",
      relativeCwd: "run",
      startedAt: "2026-07-21T11:00:00.000Z",
      updatedAt: "2026-07-21T12:00:00.000Z",
      finishedAt: "2026-07-21T12:00:00.000Z",
      timeoutSeconds: 3600,
      expectedOutputs: ["figures/figure_a.pdf", "figures/figure_b.pdf"],
      generatedFiles: ["figures/figure_a.pdf", "figures/figure_b.pdf"],
    },
  }));

  assert.equal(projectedStage(result, "program_execution").status, "done");
  assert.equal(projectedStage(result, "computation_review").status, "current");
  assert.equal(result.activeStageId, "computation_review");
});

test("declared-output PDFs without fig/plot names still count as figures", () => {
  const result = projectWorkflowNavigator(session({
    stage: "computation_review",
    topProgramId: "program-1",
    programs: [{
      id: "program-1",
      rank: 1,
      outputs: ["outputs/deltap_map.pdf", "outputs/reproduction_table.pdf"],
    } as ResearchWorkflowState["programs"][number]],
    programRun: {
      id: "run-1",
      mode: "validation",
      status: "completed",
      programId: "program-1",
      programTitle: "Program",
      participantModelIds: ["model"],
      command: "python main.py",
      absoluteCwd: "E:\\workspace\\run",
      relativeCwd: "run",
      startedAt: "2026-07-21T11:00:00.000Z",
      updatedAt: "2026-07-21T12:00:00.000Z",
      finishedAt: "2026-07-21T12:00:00.000Z",
      timeoutSeconds: 3600,
      expectedOutputs: ["outputs/deltap_map.pdf", "outputs/reproduction_table.pdf"],
      generatedFiles: ["outputs/deltap_map.pdf", "outputs/reproduction_table.pdf"],
    },
  }));

  assert.equal(projectedStage(result, "program_execution").status, "done");
  assert.equal(projectedStage(result, "computation_review").status, "current");
});

test("missing required figure outputs are reported at Program Execution", () => {
  const result = projectWorkflowNavigator(session({
    stage: "computation_review",
    topProgramId: "program-1",
    programs: [{
      id: "program-1",
      rank: 1,
      outputs: ["figures/required_result.pdf"],
    } as ResearchWorkflowState["programs"][number]],
    programRun: {
      status: "completed",
      generatedFiles: ["results/result.json"],
    } as ResearchWorkflowState["programRun"],
  }));

  assert.equal(result.activeStageId, "program_execution");
  assert.equal(projectedStage(result, "program_execution").status, "failed");
  assert.equal(projectedStage(result, "program_execution").statusLabel, "needs figure outputs");
  assert.equal(result.stages.some((stage) => stage.id === "figures"), false);
});

test("Evidence Synthesis remains active until final claim decisions are saved", () => {
  const inventoryOnly = projectWorkflowNavigator(session({
    stage: "claim_reconciliation",
    evidenceLedgerPath: "evidence-inventory.pdf",
  }));
  assert.equal(inventoryOnly.activeStageId, "evidence_synthesis");
  assert.equal(projectedStage(inventoryOnly, "evidence_synthesis").status, "current");

  const completed = projectWorkflowNavigator(session({
    stage: "manuscript_draft",
    evidenceLedgerPath: "evidence-inventory.pdf",
    claimReconciliationPath: "evidence-synthesis.pdf",
  }));
  assert.equal(projectedStage(completed, "evidence_synthesis").status, "done");
  assert.equal(completed.activeStageId, "manuscript_draft");
});

test("a complete first-pass package completes the merged Program Execution stage", () => {
  const result = projectWorkflowNavigator(session({
    stage: "computation_review",
    programDataPreparationJsonPath: "program-data-preparation.json",
    topProgramId: "program-1",
    programs: [{ id: "program-1", rank: 1, outputs: ["results/result.json"] } as ResearchWorkflowState["programs"][number]],
    programRun: {
      status: "completed",
      generatedFiles: ["results/result.json"],
      expectedOutputs: ["results/result.json"],
    } as ResearchWorkflowState["programRun"],
    programCheck: { status: "execution_complete" } as ResearchWorkflowState["programCheck"],
  }));

  assert.equal(projectedStage(result, "program_execution").status, "done");
  assert.equal(projectedStage(result, "computation_review").status, "current");
});

test("completed Program Data Preparation advances directly to Program Execution", () => {
  const currentSession = session({
    stage: "program_data_preparation",
    programDataPreparationJsonPath: "outputs/program-data-preparation.json",
    programDataBindingManifestPath: "outputs/data-binding.json",
  });
  const result = projectWorkflowNavigator(currentSession);
  assert.equal(result.activeStageId, "program_execution");
  assert.equal(projectedStage(result, "program_execution").status, "current");
});

test("a generated whole-package program advances the navigator to Program Execution", () => {
  const result = projectWorkflowNavigator(session({
    stage: "program_feedback_choice",
    programDataPreparationJsonPath: "outputs/program-data-preparation.json",
    programDataBindingManifestPath: "outputs/data-binding.json",
    topProgramId: "program-1",
    programs: [{ id: "program-1", rank: 1, outputs: ["results/result.json"] } as ResearchWorkflowState["programs"][number]],
  }));

  assert.equal(projectedStage(result, "program_execution").status, "current");
  assert.equal(result.activeStageId, "program_execution");
});

test("a completed Computation Review that requests repair is not labelled as still reviewing", () => {
  const result = projectWorkflowNavigator(session({
    stage: "computation_review",
    programRun: {
      status: "completed",
      generatedFiles: ["figures/result.pdf"],
    } as ResearchWorkflowState["programRun"],
    computationReviewPath: "computation-review.pdf",
    computationReview: {
      id: "review-1",
      checkedAt: "2026-07-21T12:00:00.000Z",
      status: "needs_repair",
      summary: "A bounded repair is required.",
      checkedOutputs: ["figures/result.pdf"],
      missingOutputs: [],
      passedChecks: [],
      failedChecks: ["The contracted consequence is incomplete."],
      allowedEvidence: [],
      forbiddenClaims: [],
      manuscriptUse: [],
      repairRoute: "programming_plan",
      repairAttempt: 1,
      maxRepairAttempts: 1,
      allowedToProceed: false,
      nextStageRecommendation: "Return to Programming Plan.",
    },
  }));

  assert.equal(result.activeStageId, "computation_review");
  assert.equal(projectedStage(result, "computation_review").status, "current");
  assert.equal(projectedStage(result, "computation_review").statusLabel, "needs repair");
});

test("an active upstream repair hides retained downstream artifacts", () => {
  const result = projectWorkflowNavigator(session({
    stage: "final_report",
    finalReportPath: "final-report.pdf",
    manuscriptDraftPath: "manuscript.pdf",
    evidenceLedgerPath: "evidence.pdf",
    activeRepairPacket: {
      status: "active",
      targetRoute: "Derivation Plan",
      targetStage: "plan_feedback_choice",
    } as ResearchWorkflowState["activeRepairPacket"],
  }));

  assert.equal(result.reason, "repair");
  assert.equal(result.activeStageId, "derivation_plan");
  assert.equal(projectedStage(result, "derivation_plan").status, "current");
  assert.equal(projectedStage(result, "evidence_synthesis").status, "upcoming");
  assert.equal(projectedStage(result, "final_report").status, "upcoming");
});

test("a running generation stage overrides historical completion artifacts", () => {
  const result = projectWorkflowNavigator(session({
    stage: "evidence_ledger",
    finalReportPath: "historical-final-report.pdf",
    generationRun: {
      id: "run-1",
      kind: "idea_check",
      status: "running",
      participantModelIds: ["model"],
      startedAt: "2026-07-21T11:59:00.000Z",
      updatedAt: "2026-07-21T12:00:00.000Z",
    },
  }));

  assert.equal(result.reason, "running");
  assert.equal(result.activeStageId, "novelty_context_check");
  assert.equal(projectedStage(result, "novelty_context_check").status, "current");
  assert.equal(projectedStage(result, "evidence_synthesis").status, "upcoming");
});

test("a hidden finalization subactivity stays on its owning navigator stage with an accurate label", () => {
  const result = projectWorkflowNavigator(session({
    stage: "derivation_review",
    generationRun: {
      id: "derivation-review-run",
      kind: "derivation_review",
      status: "running",
      participantModelIds: ["model"],
      startedAt: "2026-07-21T11:59:00.000Z",
      updatedAt: "2026-07-21T12:00:00.000Z",
      activity: "finalizing",
      summary: "Generating the manuscript-facing derivation output.",
    },
  }));

  assert.equal(result.reason, "running");
  assert.equal(result.activeStageId, "derivation_review");
  assert.equal(projectedStage(result, "derivation_review").status, "current");
  assert.equal(projectedStage(result, "derivation_review").statusLabel, "finalizing");
  assert.equal(projectedStage(result, "calculation_need_check").status, "upcoming");
});

test("an exhausted validation gate is represented as one failed current stage", () => {
  const result = projectWorkflowNavigator(session({
    stage: "derivation_review",
    pendingValidationGateDecision: {
      gateId: "derivation_review",
      gateLabel: "Derivation Review",
      recommendedRoute: "Derivation Plan",
      continueStage: "derivation_review",
      summary: "One issue remains.",
      issues: ["issue"],
      automaticRepairRounds: 1,
      maxAutomaticRepairRounds: 1,
      createdAt: "2026-07-21T12:00:00.000Z",
    },
  }));

  assert.equal(result.reason, "gate_decision");
  assert.equal(result.activeStageId, "derivation_review");
  assert.equal(projectedStage(result, "derivation_review").status, "failed");
  assert.equal(result.stages.filter((stage) => stage.status === "failed" || stage.status === "current").length, 1);
});

test("a completed non-passing review remains the failed current gate before route execution", () => {
  const result = projectWorkflowNavigator(session({
    stage: "derivation_review",
    derivationReviewPath: "derivation-review.pdf",
    generationRun: {
      id: "run-derivation-review",
      kind: "derivation_review",
      status: "completed",
      participantModelIds: ["model"],
      startedAt: "2026-07-21T11:59:00.000Z",
      updatedAt: "2026-07-21T12:00:00.000Z",
      finishedAt: "2026-07-21T12:00:00.000Z",
      issues: ["DR-04"],
    },
  }));

  assert.equal(result.reason, "gate_decision");
  assert.equal(result.activeStageId, "derivation_review");
  assert.equal(projectedStage(result, "derivation_review").status, "failed");
  assert.equal(projectedStage(result, "calculation_need_check").status, "upcoming");
});

test("a source-free project always starts at Reference Intake", () => {
  const result = projectWorkflowNavigator(session({}, false));
  assert.equal(result.reason, "waiting_for_source");
  assert.equal(result.activeStageId, "reference_intake");
  assert.equal(projectedStage(result, "reference_intake").status, "current");
});
