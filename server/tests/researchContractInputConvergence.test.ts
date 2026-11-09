import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import ts from "typescript";
import {
  IDEA_REPORT_SELECTION_PROJECTION_SCHEMA_VERSION,
  OrchestratorService,
  REJECTED_ARTIFACT_JSON_FILE_NAME,
  REJECTED_ARTIFACT_JSON_SCHEMA_VERSION,
  RESEARCH_CONTRACT_CLAIM_EVIDENCE_STAGE_LABEL,
  RESEARCH_CONTRACT_TARGET_DEFINITION_STAGE_LABEL,
  WORKFLOW_STAGE_RETRY_REPAIR_STAGE_LABELS,
  applyWorkflowCallInputManifestRetryMode,
  buildIdeaReportSelectionProjection,
  buildWorkflowRejectedArtifactJsonRecord,
  buildWorkflowStageRetryRepairPromptSection,
  clearWorkflowRejectedArtifactJson,
  resolveWorkflowRejectedArtifactJsonPath,
  resolveWorkflowRejectedArtifactStageLabel,
  writeWorkflowRejectedArtifactJson,
} from "../src/services/orchestrator.js";
import type { WorkflowCallInputManifest } from "../src/services/workflowPromptInput.js";
import { normalizeWorkflow } from "../src/services/storage.js";
import type {
  ResearchIdea,
  ResearchIdeaSelectionContract,
  ResearchSession,
  ResearchWorkflowState,
} from "../src/types.js";

const projectRoot = path.resolve("..");
const orchestratorPath = path.resolve("src/services/orchestrator.ts");
const orchestratorText = fs.readFileSync(orchestratorPath, "utf8");
const charterText = fs.readFileSync(
  path.join(projectRoot, "docs/archive/autophysicist-design-charter-v3-2.0.md"),
  "utf8",
);
const sourceFile = ts.createSourceFile(
  orchestratorPath,
  orchestratorText,
  ts.ScriptTarget.Latest,
  true,
  ts.ScriptKind.TS,
);

function methodText(name: string): string {
  for (const statement of sourceFile.statements) {
    if (!ts.isClassDeclaration(statement)) continue;
    for (const member of statement.members) {
      if (ts.isMethodDeclaration(member) && member.name.getText(sourceFile) === name) {
        return member.getText(sourceFile);
      }
    }
  }
  assert.fail(`Method ${name} was not found.`);
}

function functionText(name: string): string {
  for (const statement of sourceFile.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name?.getText(sourceFile) === name) {
      return statement.getText(sourceFile);
    }
  }
  assert.fail(`Function ${name} was not found.`);
}

const SELECTED_ID = "idea-selected-0001";
const COMPANION_ID = "idea-companion-0002";
const OTHER_RANKED_ID = "idea-other-0003";
const EXCLUDED_ID = "idea-excluded-0004";

function ideaReportFixture(): Record<string, unknown> {
  return {
    stage: "post_novelty_context",
    recommendationStatus: "selected",
    selectedOrProvisionalIdeaId: SELECTED_ID,
    selectedOrProvisionalIdeaTitle: "Selected candidate",
    rankedIdeas: [
      { ideaId: SELECTED_ID, title: "Selected candidate", comparativeAssessment: "central" },
      { ideaId: OTHER_RANKED_ID, title: "Another ranked candidate", comparativeAssessment: "not selected" },
      { ideaId: COMPANION_ID, title: "Companion candidate", comparativeAssessment: "companion" },
    ],
    excludedIdeas: [
      { ideaId: EXCLUDED_ID, title: "Excluded candidate", exclusionReason: "out of scope" },
    ],
    selectionRationale: "Rationale text kept as written.",
    unresolvedIssues: ["issue one", "issue two"],
    ideaSelectionContract: { schemaVersion: "autophysicist-idea-selection-v2", selectionMode: "single" },
  };
}

function selectionContractFixture(withCompanion: boolean): ResearchIdeaSelectionContract {
  return {
    schemaVersion: "autophysicist-idea-selection-v2",
    selectionMode: "single",
    selectedIdeaId: SELECTED_ID,
    selectedIdeaTitle: "Selected candidate",
    constituentIdeaIds: [SELECTED_ID],
    constituents: [{
      ideaId: SELECTED_ID,
      ideaTitle: "Selected candidate",
      ideaSemanticSignature: "scientificTargetIdentityProjection_v1:selected",
      contribution: "The independently sufficient contribution.",
      noveltyStatus: "provisionally_novel",
      standaloneRecommendation: "advance",
      synthesisEligibility: "constituent_eligible",
      evidenceAnchorIdentifiers: [],
      riskAdvisories: [],
      prohibitedOverclaims: [],
      unresolvedObligations: [],
      remainingRisk: "bounded",
    }],
    synergyIncrement: "none",
    minimalSufficiencyRationale: "sufficient",
    antiBundlingRationale: "nothing bundled",
    journalLevelPotential: "journal_candidate",
    consolidatedNoveltyBoundary: "provisional",
    requiresConsolidatedNoveltyRecheck: false,
    selectionRationale: "rationale",
    companionSections: withCompanion
      ? [{
          ideaId: COMPANION_ID,
          ideaTitle: "Companion candidate",
          ideaSemanticSignature: "scientificTargetIdentityProjection_v1:companion",
          standaloneRecommendation: "standalone_insufficient",
          synthesisEligibility: "companion_only",
          sectionScope: "one bounded section",
          scientificPurpose: "supporting context",
          incrementalCost: "small",
          costJustification: "cheap",
          evidenceAnchorIdentifiers: [],
          riskAdvisories: [],
          prohibitedOverclaims: [],
          unresolvedObligations: [],
          removalTest: {
            centralQuestionUnchanged: true,
            primaryObservableUnchanged: true,
            centralClaimUnchanged: true,
            minimumEvidencePackageUnchanged: true,
            journalTargetClassUnchanged: true,
            rationale: "removable",
          },
        }]
      : [],
  } as unknown as ResearchIdeaSelectionContract;
}

test("buildIdeaReportSelectionProjection keeps every top-level field and only the committed selection's records", () => {
  const report = ideaReportFixture();
  const before = JSON.stringify(report);
  const { projection, retainedIdeaIds, omittedIdeaIds } = buildIdeaReportSelectionProjection(
    report,
    selectionContractFixture(true),
    { sourceIdeaReportPath: "C:/workspace/autophysicist-output/session/ideas/idea_report.json" },
  );
  assert.equal(JSON.stringify(report), before, "the input report is not mutated");
  assert.equal(projection.schemaVersion, IDEA_REPORT_SELECTION_PROJECTION_SCHEMA_VERSION);
  assert.equal(projection.sourceIdeaReportPath, "autophysicist-output/session/ideas/idea_report.json");
  assert.deepEqual(retainedIdeaIds, [SELECTED_ID, COMPANION_ID]);
  assert.deepEqual(omittedIdeaIds, [OTHER_RANKED_ID, EXCLUDED_ID]);
  const projected = projection.ideaReport as Record<string, unknown>;
  assert.deepEqual(
    (projected.rankedIdeas as Array<{ ideaId: string }>).map((entry) => entry.ideaId),
    [SELECTED_ID, COMPANION_ID],
    "ranked records are filtered by id and keep their original order",
  );
  assert.deepEqual(projected.excludedIdeas, []);
  for (const key of [
    "stage",
    "recommendationStatus",
    "selectedOrProvisionalIdeaId",
    "selectedOrProvisionalIdeaTitle",
    "selectionRationale",
    "unresolvedIssues",
    "ideaSelectionContract",
  ]) {
    assert.deepEqual(projected[key], report[key], `${key} passes through as written`);
  }
  assert.match(String(projection.projectionAuthority), /No record is summarized, reordered, or rewritten/);
});

test("buildIdeaReportSelectionProjection retains constituents without companions and tolerates malformed records", () => {
  const report = ideaReportFixture();
  (report.rankedIdeas as unknown[]).push("not a record", { title: "no id" });
  const { projection, retainedIdeaIds, omittedIdeaIds } = buildIdeaReportSelectionProjection(
    report,
    selectionContractFixture(false),
  );
  assert.deepEqual(retainedIdeaIds, [SELECTED_ID]);
  assert.deepEqual(omittedIdeaIds, [OTHER_RANKED_ID, COMPANION_ID, EXCLUDED_ID]);
  const projected = projection.ideaReport as Record<string, unknown>;
  assert.deepEqual(
    (projected.rankedIdeas as Array<{ ideaId: string }>).map((entry) => entry.ideaId),
    [SELECTED_ID],
  );
  assert.equal("sourceIdeaReportPath" in projection, false);
});

test("the rejected-artifact record copies the API-authored artifact verbatim and the sidecar path is stage-keyed", () => {
  const sidecarOptions = { sessionId: "session-1", workspacePath: path.resolve(os.tmpdir(), "autophysicist-rejected-artifact-fixture") };
  const authored = { artifactJson: { nested: [1, 2, { deep: "value" }] }, viability: "journal_candidate" };
  const record = buildWorkflowRejectedArtifactJsonRecord({
    stageLabel: RESEARCH_CONTRACT_TARGET_DEFINITION_STAGE_LABEL,
    model: { id: "chair", model: "chair-model" },
    issues: ["defect one", "defect one", "defect two"],
    apiAuthoredArtifactJson: authored,
    acceptedCandidateArtifactJson: { ...authored, engineField: "materialized" },
    repairRounds: 1.7,
    rejectedAt: "2026-09-02T00:00:00.000Z",
    artifactJsonValidationId: " research-target-contract-v2-abc ",
  });
  assert.equal(record.schemaVersion, REJECTED_ARTIFACT_JSON_SCHEMA_VERSION);
  assert.equal(record.stage, RESEARCH_CONTRACT_TARGET_DEFINITION_STAGE_LABEL);
  assert.equal(record.modelId, "chair");
  assert.equal(record.modelName, "chair-model");
  assert.equal(record.artifactJsonValidationId, "research-target-contract-v2-abc", "the contract identity is bound to the sidecar");
  assert.equal(record.repairRounds, 1);
  const unbound = buildWorkflowRejectedArtifactJsonRecord({
    stageLabel: `${RESEARCH_CONTRACT_TARGET_DEFINITION_STAGE_LABEL} [envelope repair]`,
    model: { id: "chair", model: "chair-model" },
    issues: [],
    apiAuthoredArtifactJson: {},
    acceptedCandidateArtifactJson: {},
    repairRounds: 0,
  });
  assert.equal(unbound.stage, RESEARCH_CONTRACT_TARGET_DEFINITION_STAGE_LABEL, "a transport sub-round records the base stage");
  assert.equal("artifactJsonValidationId" in unbound, false, "no identity is written when the call carried none");

  // Transport sub-rounds of one stage share that stage's single sidecar.
  assert.equal(resolveWorkflowRejectedArtifactStageLabel(`${RESEARCH_CONTRACT_TARGET_DEFINITION_STAGE_LABEL} [envelope repair]`), RESEARCH_CONTRACT_TARGET_DEFINITION_STAGE_LABEL);
  assert.equal(resolveWorkflowRejectedArtifactStageLabel(`${RESEARCH_CONTRACT_CLAIM_EVIDENCE_STAGE_LABEL} [API artifact completeness repair]`), RESEARCH_CONTRACT_CLAIM_EVIDENCE_STAGE_LABEL);
  assert.equal(resolveWorkflowRejectedArtifactStageLabel(RESEARCH_CONTRACT_TARGET_DEFINITION_STAGE_LABEL), RESEARCH_CONTRACT_TARGET_DEFINITION_STAGE_LABEL);
  assert.equal(
    resolveWorkflowRejectedArtifactJsonPath(`${RESEARCH_CONTRACT_TARGET_DEFINITION_STAGE_LABEL} [envelope repair]`, sidecarOptions),
    resolveWorkflowRejectedArtifactJsonPath(RESEARCH_CONTRACT_TARGET_DEFINITION_STAGE_LABEL, sidecarOptions),
    "an envelope-repair round resolves to the base stage's sidecar",
  );
  assert.deepEqual(record.issues, ["defect one", "defect two"]);
  assert.deepEqual(record.apiAuthoredArtifactJson, authored);
  assert.notEqual(record.apiAuthoredArtifactJson, authored, "the record holds a copy, not the live object");
  assert.equal((record.acceptedCandidateArtifactJson as Record<string, unknown>).engineField, "materialized");

  const sidecar = resolveWorkflowRejectedArtifactJsonPath(RESEARCH_CONTRACT_TARGET_DEFINITION_STAGE_LABEL, sidecarOptions);
  assert.equal(
    sidecar,
    path.join(sidecarOptions.workspacePath, "autophysicist-output", "session-1", "call-inputs", "rejected-artifacts",
      "research-contract-target-definition", REJECTED_ARTIFACT_JSON_FILE_NAME),
  );
  // The two Research Contract stages lead the table; the four data stages follow (M2-P0), and
  // Manuscript Review closes it (M4: identity bound to the tex/bib/plan SHA-256s).
  assert.deepEqual(
    [...WORKFLOW_STAGE_RETRY_REPAIR_STAGE_LABELS].slice(0, 2),
    [RESEARCH_CONTRACT_TARGET_DEFINITION_STAGE_LABEL, RESEARCH_CONTRACT_CLAIM_EVIDENCE_STAGE_LABEL],
  );
  assert.deepEqual(
    [...WORKFLOW_STAGE_RETRY_REPAIR_STAGE_LABELS].slice(2),
    ["Data-Need Check", "Data Contract", "Data Auto Acquisition", "Data Intake Validation", "Manuscript Review"],
  );
});

test("the retry-repair prompt section states the fresh case and supplies the rejected artifact verbatim", () => {
  const fresh = buildWorkflowStageRetryRepairPromptSection(undefined).join("\n");
  assert.match(fresh, /Previous rejected artifactJson from the last attempt of this stage, when present:/);
  assert.match(fresh, /\[none; this is a fresh authoring of the stage\]/);

  const authored = { selectedIdeaId: SELECTED_ID, allowedClaims: ["claim text"] };
  const section = buildWorkflowStageRetryRepairPromptSection({
    stageLabel: RESEARCH_CONTRACT_CLAIM_EVIDENCE_STAGE_LABEL,
    retryMode: "repair_from_previous",
    rejectedArtifactPath: "autophysicist-output/s/call-inputs/rejected-artifacts/x/rejected-artifact-json.json",
    rejectedAt: "2026-09-02T00:00:00.000Z",
    issues: ["evidenceRequirements[0].claimIds must be non-empty"],
    apiAuthoredArtifactJson: authored,
  }).join("\n");
  assert.match(section, /Retry mode repair_from_previous/);
  assert.match(section, /not accepted authority and carries no scientific endorsement/);
  assert.match(section, /local code fills, infers, deletes, or rewrites nothing/);
  assert.match(section, /- evidenceRequirements\[0\]\.claimIds must be non-empty/);
  assert.ok(section.includes(JSON.stringify(authored, null, 2)), "the rejected artifact is supplied verbatim");
  const emptyIssues = buildWorkflowStageRetryRepairPromptSection({
    stageLabel: RESEARCH_CONTRACT_CLAIM_EVIDENCE_STAGE_LABEL,
    retryMode: "repair_from_previous",
    rejectedArtifactPath: "x.json",
    rejectedAt: "",
    issues: [],
    apiAuthoredArtifactJson: {},
  }).join("\n");
  assert.match(emptyIssues, /\[no defect text was recorded\]/);
  assert.match(emptyIssues, /\[time not recorded\]/);
});

test("normalizeWorkflow carries stageRetryRepairContexts and drops malformed entries", () => {
  const workflow = {
    stage: "idea_selected",
    stageRetryRepairContexts: [
      {
        stageLabel: RESEARCH_CONTRACT_TARGET_DEFINITION_STAGE_LABEL,
        retryMode: "repair_from_previous",
        rejectedArtifactPath: "autophysicist-output/s/call-inputs/rejected-artifacts/t/rejected-artifact-json.json",
        requestedAt: "2026-09-02T00:00:00.000Z",
      },
      { stageLabel: "", retryMode: "repair_from_previous", rejectedArtifactPath: "x" },
      { stageLabel: "Stage", retryMode: "fresh", rejectedArtifactPath: "x" },
      null,
    ],
  } as unknown as ResearchWorkflowState;
  const normalized = normalizeWorkflow(workflow);
  assert.deepEqual(normalized.stageRetryRepairContexts, [
    {
      stageLabel: RESEARCH_CONTRACT_TARGET_DEFINITION_STAGE_LABEL,
      retryMode: "repair_from_previous",
      rejectedArtifactPath: "autophysicist-output/s/call-inputs/rejected-artifacts/t/rejected-artifact-json.json",
      requestedAt: "2026-09-02T00:00:00.000Z",
    },
  ]);
  const legacy = normalizeWorkflow({ stage: "idea_selected" } as unknown as ResearchWorkflowState);
  assert.equal(legacy.stageRetryRepairContexts, undefined, "legacy sessions carry no marker");
});

function selectedIdeaFixture(): ResearchIdea {
  return {
    id: SELECTED_ID,
    title: "Selected candidate",
    proposerModelId: "chair",
    proposerLabel: "Chair",
    proposerType: "chair",
    summary: "Summary",
    motivation: "Motivation",
    firstStep: "First step",
    risks: "Risks",
    requiredSourceData: "Required source data",
    optionalData: "",
    dataSufficiency: "Sufficient",
    revisionNote: "",
    references: [],
    aiScores: [],
    aggregateScore: { innovation: 0, researchValue: 0, feasibility: 0, total: 0 },
    rank: 1,
  } as unknown as ResearchIdea;
}

function contractSessionFixture(root: string, sessionId: string): ResearchSession {
  const now = "2026-09-02T00:00:00.000Z";
  return {
    id: sessionId,
    title: "Research contract input convergence",
    createdAt: now,
    updatedAt: now,
    workspacePath: root,
    autoResearchEnabled: false,
    externalDataAcquisitionEnabled: false,
    workflow: {
      stage: "idea_selected",
      topicPrompt: "source",
      topicSummary: "source",
      topicNotes: [],
      documentSummary: "source digest",
      potentialDirections: [],
      literatureReferences: [],
      literatureCitationPlan: [],
      literatureSurveyNotes: [],
      literatureSurveyRound: 1,
      userScoringState: "skipped",
      ideas: [selectedIdeaFixture()],
      ideaLedger: [],
      topIdeaIds: [SELECTED_ID],
      selectedIdeaId: SELECTED_ID,
      rejectedIdeaIds: [],
      ideaReportJsonPath: path.join(root, "autophysicist-output", sessionId, "ideas", "idea_report.json"),
      papers: [],
    },
    authors: [],
    documents: [],
    messages: [],
    activity: [],
    pendingWrites: [],
    pendingCommands: [],
    isolatedRuns: [],
  } as unknown as ResearchSession;
}

interface CapturedTargetCall {
  bundleInputs: Array<{ id?: string; label: string; path?: string; content?: string; required?: boolean; mode?: string }>;
  prompt: string;
  stageLabel: string;
  options: Record<string, unknown>;
}

async function captureTargetDefinitionCall(
  session: ResearchSession,
  noveltyAuthority: Record<string, unknown>,
): Promise<CapturedTargetCall> {
  const storage = {
    async loadSettings() {
      return { workspacePath: session.workspacePath };
    },
    async saveSession(candidate: ResearchSession) {
      return candidate;
    },
  };
  const service = new OrchestratorService(storage as never, {} as never, {} as never, {} as never);
  const captured: CapturedTargetCall = { bundleInputs: [], prompt: "", stageLabel: "", options: {} };
  const sentinel = new Error("prompt captured; the transport is not exercised here");
  Object.assign(service as unknown as Record<string, unknown>, {
    buildCriticalWorkflowArtifactBundleForPrompt: async (inputs: CapturedTargetCall["bundleInputs"]) => {
      if (!captured.bundleInputs.length) {
        captured.bundleInputs = inputs;
      }
      return "[upstream bundle omitted by the test]";
    },
    readWorkflowCriticalArtifactForPrompt: async () => "",
    generateApiBackHalfArtifactPayload: async (
      _model: unknown,
      stageLabel: string,
      prompt: string,
      _signal: unknown,
      _minOutputTokens: unknown,
      _session: unknown,
      options: Record<string, unknown>,
    ) => {
      captured.prompt = prompt;
      captured.stageLabel = stageLabel;
      captured.options = options ?? {};
      throw sentinel;
    },
  });
  const generate = (
    service as unknown as {
      generateApiResearchTargetContractMarkdown(
        session: ResearchSession,
        selectedIdea: ResearchIdea,
        model: unknown,
        noveltyAuthority: unknown,
      ): Promise<unknown>;
    }
  ).generateApiResearchTargetContractMarkdown.bind(service);
  await assert.rejects(
    generate(session, session.workflow.ideas[0], { id: "chair", label: "Chair" }, noveltyAuthority),
    (error: unknown) => error === sentinel,
  );
  assert.ok(captured.prompt, "the target-definition prompt must reach the transport");
  return captured;
}

function baseNoveltyAuthority(forceTargetNoveltyRecheck: boolean): Record<string, unknown> {
  return {
    upstreamEvidenceLevel: "abstract_metadata_review_complete",
    requiresProvisionalBoundary: true,
    unresolvedEvidenceItems: [],
    riskAdvisories: [],
    constituentIdeaIds: [SELECTED_ID],
    forceTargetNoveltyRecheck,
    candidateBoardAuthorityVersion: "candidateBoardAuthority_v1:test",
    noveltyAuthorityVersion: "noveltyContextAuthority_v1:test",
  };
}

async function withWorkspace<T>(prefix: string, run: (root: string) => Promise<T>): Promise<T> {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), prefix));
  try {
    return await run(root);
  } finally {
    await fs.promises.rm(root, { recursive: true, force: true });
  }
}

test("target definition attaches the source package first and the Idea Report as an id-level projection when companions exist", async () => {
  await withWorkspace("target-projection-", async (root) => {
    const session = contractSessionFixture(root, "session-projection");
    session.workflow.ideaSelectionContract = selectionContractFixture(true);
    await fs.promises.mkdir(path.dirname(session.workflow.ideaReportJsonPath!), { recursive: true });
    await fs.promises.writeFile(
      session.workflow.ideaReportJsonPath!,
      JSON.stringify(ideaReportFixture(), null, 2),
      "utf8",
    );
    const captured = await captureTargetDefinitionCall(session, baseNoveltyAuthority(false));
    assert.equal(captured.stageLabel, RESEARCH_CONTRACT_TARGET_DEFINITION_STAGE_LABEL);
    assert.equal(captured.bundleInputs[0]?.id, "research-target-original-source-package");
    assert.equal(captured.bundleInputs[0]?.label, "Complete original source-package text");
    assert.equal(captured.bundleInputs[0]?.mode, "full");
    assert.equal(captured.bundleInputs[0]?.required, false, "no source document in this fixture");
    const projectionInput = captured.bundleInputs.find((entry) => entry.id === "idea-report-selection-projection-json");
    assert.ok(projectionInput, "the projection is registered as its own artifact");
    assert.equal(projectionInput.required, true);
    assert.match(projectionInput.label, /exact v2 Idea Selection contract/);
    assert.match(projectionInput.label, /limited to the 2 selected, constituent, and companion ideaId\(s\)/);
    const projection = JSON.parse(projectionInput.content ?? "{}") as Record<string, unknown>;
    assert.equal(projection.schemaVersion, IDEA_REPORT_SELECTION_PROJECTION_SCHEMA_VERSION);
    assert.deepEqual(projection.retainedIdeaIds, [SELECTED_ID, COMPANION_ID]);
    assert.deepEqual(projection.omittedIdeaIds, [OTHER_RANKED_ID, EXCLUDED_ID]);
    assert.ok(
      !captured.bundleInputs.some((entry) => entry.label === "Idea Report JSON with exact v2 Idea Selection contract"),
      "the complete report is not attached alongside the projection",
    );
    // No source document in this fixture: the source-delta rule states that limitation
    // honestly instead of claiming an attachment that is not there.
    assert.match(captured.prompt, /SOURCE-DELTA VERIFICATION AGAINST THE FULL SOURCE: the session carries no source document, so no complete original source package is attached and no absence claim can be verified here/);
    assert.doesNotMatch(captured.prompt, /the complete original source package is attached in the upstream artifact bundle of this request/);
    assert.match(captured.prompt, /\[none; this is a fresh authoring of the stage\]/);
    assert.doesNotMatch(captured.prompt, /RETRY FROM THE PREVIOUS ATTEMPT/);
    assert.equal(captured.options.retryMode, undefined);
  });
});

test("a forced target-specific recheck keeps the complete Idea Report attachment", async () => {
  await withWorkspace("target-full-report-", async (root) => {
    const session = contractSessionFixture(root, "session-full-report");
    session.workflow.ideaSelectionContract = selectionContractFixture(true);
    await fs.promises.mkdir(path.dirname(session.workflow.ideaReportJsonPath!), { recursive: true });
    await fs.promises.writeFile(session.workflow.ideaReportJsonPath!, JSON.stringify(ideaReportFixture()), "utf8");
    const captured = await captureTargetDefinitionCall(session, baseNoveltyAuthority(true));
    const fullReport = captured.bundleInputs.find(
      (entry) => entry.label === "Idea Report JSON with exact v2 Idea Selection contract",
    );
    assert.ok(fullReport, "the complete report stays attached for a forced recheck");
    assert.equal(fullReport.path, session.workflow.ideaReportJsonPath);
    assert.ok(!captured.bundleInputs.some((entry) => entry.id === "idea-report-selection-projection-json"));
  });
});

test("a single selection without companions attaches neither the report nor a projection", async () => {
  await withWorkspace("target-no-companion-", async (root) => {
    const session = contractSessionFixture(root, "session-no-companion");
    session.workflow.ideaSelectionContract = selectionContractFixture(false);
    const captured = await captureTargetDefinitionCall(session, baseNoveltyAuthority(false));
    assert.ok(!captured.bundleInputs.some((entry) => /Idea Report JSON/.test(entry.label)));
    assert.equal(captured.bundleInputs[0]?.id, "research-target-original-source-package");
  });
});

test("an armed repair_from_previous marker re-supplies the rejected target artifact and stamps the retry mode", async () => {
  await withWorkspace("target-retry-", async (root) => {
    const session = contractSessionFixture(root, "session-retry");
    session.workflow.ideaSelectionContract = selectionContractFixture(false);
    const sidecarPath = resolveWorkflowRejectedArtifactJsonPath(RESEARCH_CONTRACT_TARGET_DEFINITION_STAGE_LABEL, {
      sessionId: session.id,
      workspacePath: root,
    });
    // The contract identity the transport would validate against is the engine's own hash;
    // capture it from a fresh call so the sidecar can be bound to it exactly.
    const baseline = await captureTargetDefinitionCall(session, baseNoveltyAuthority(false));
    const validationId = String(baseline.options.artifactJsonValidationId ?? "");
    assert.match(validationId, /^research-target-contract-v2-[0-9a-f]{64}$/);
    const rejected = buildWorkflowRejectedArtifactJsonRecord({
      stageLabel: RESEARCH_CONTRACT_TARGET_DEFINITION_STAGE_LABEL,
      model: { id: "chair", model: "chair-model" },
      issues: ["minimumPublishableDependencyGraph.criticalPath must contain a deliverable node"],
      apiAuthoredArtifactJson: { projectTitle: "Previous attempt title", selectedIdeaId: SELECTED_ID },
      acceptedCandidateArtifactJson: { projectTitle: "Previous attempt title", selectedIdeaId: SELECTED_ID },
      repairRounds: 1,
      rejectedAt: "2026-09-02T00:00:00.000Z",
      artifactJsonValidationId: validationId,
    });
    const writeSidecar = (record: Record<string, unknown>) =>
      fs.promises.writeFile(sidecarPath, JSON.stringify(record, null, 2), "utf8");
    await fs.promises.mkdir(path.dirname(sidecarPath), { recursive: true });
    await writeSidecar(rejected);
    const relativeSidecar = `autophysicist-output/${session.id}/call-inputs/rejected-artifacts/research-contract-target-definition/${REJECTED_ARTIFACT_JSON_FILE_NAME}`;
    session.workflow.stageRetryRepairContexts = [{
      stageLabel: RESEARCH_CONTRACT_TARGET_DEFINITION_STAGE_LABEL,
      retryMode: "repair_from_previous",
      rejectedArtifactPath: relativeSidecar,
      requestedAt: "2026-09-02T00:00:01.000Z",
    }];
    const captured = await captureTargetDefinitionCall(session, baseNoveltyAuthority(false));
    assert.equal(captured.options.retryMode, "repair_from_previous");
    assert.equal(captured.options.retryRejectedArtifactPath, relativeSidecar);
    assert.equal(captured.options.artifactJsonValidationId, validationId, "the retry validates against the same identity");
    assert.match(captured.prompt, /RETRY FROM THE PREVIOUS ATTEMPT \(repair_from_previous\)/);
    assert.match(captured.prompt, /Retry mode repair_from_previous/);
    assert.match(captured.prompt, /- minimumPublishableDependencyGraph\.criticalPath must contain a deliverable node/);
    assert.ok(captured.prompt.includes(JSON.stringify(rejected.apiAuthoredArtifactJson, null, 2)));
    assert.ok(captured.prompt.includes(`recorded at ${relativeSidecar}`), "the sidecar locator is reported unchanged");
    assert.doesNotMatch(captured.prompt, /\[none; this is a fresh authoring of the stage\]/);

    // A sidecar validated under another contract identity (another selection/target) is not
    // this stage's previous attempt.
    await writeSidecar({ ...rejected, artifactJsonValidationId: "research-target-contract-v2-other" });
    const otherIdentity = await captureTargetDefinitionCall(session, baseNoveltyAuthority(false));
    assert.equal(otherIdentity.options.retryMode, undefined);
    assert.match(otherIdentity.prompt, /\[none; this is a fresh authoring of the stage\]/);
    assert.doesNotMatch(otherIdentity.prompt, /Previous attempt title/);

    // A sidecar with no recorded identity is never offered back.
    const { artifactJsonValidationId: _omitted, ...withoutIdentity } = rejected;
    assert.ok(_omitted);
    await writeSidecar(withoutIdentity);
    const unbound = await captureTargetDefinitionCall(session, baseNoveltyAuthority(false));
    assert.equal(unbound.options.retryMode, undefined);

    // A sidecar written after the operator's retry request was not what the operator retried.
    await writeSidecar({ ...rejected, rejectedAt: "2026-09-02T00:00:02.000Z" });
    const laterSidecar = await captureTargetDefinitionCall(session, baseNoveltyAuthority(false));
    assert.equal(laterSidecar.options.retryMode, undefined);
    assert.match(laterSidecar.prompt, /\[none; this is a fresh authoring of the stage\]/);

    // A changed selection identity changes the hash itself, so the same sidecar goes inert.
    await writeSidecar(rejected);
    const changedSelection = await captureTargetDefinitionCall(session, {
      ...baseNoveltyAuthority(false),
      candidateBoardAuthorityVersion: "candidateBoardAuthority_v1:changed",
    });
    assert.notEqual(changedSelection.options.artifactJsonValidationId, validationId);
    assert.equal(changedSelection.options.retryMode, undefined);

    // A marker whose sidecar is gone (the stage was accepted since) is inert.
    await fs.promises.rm(sidecarPath, { force: true });
    const fresh = await captureTargetDefinitionCall(session, baseNoveltyAuthority(false));
    assert.equal(fresh.options.retryMode, undefined);
    assert.match(fresh.prompt, /\[none; this is a fresh authoring of the stage\]/);

    // A sidecar recorded for a different stage is never offered to this one.
    await fs.promises.mkdir(path.dirname(sidecarPath), { recursive: true });
    await writeSidecar({ ...rejected, stage: RESEARCH_CONTRACT_CLAIM_EVIDENCE_STAGE_LABEL });
    const mismatched = await captureTargetDefinitionCall(session, baseNoveltyAuthority(false));
    assert.equal(mismatched.options.retryMode, undefined);
  });
});

test("retryWorkflowStage arms repair_from_previous markers only for sidecars that exist", async () => {
  await withWorkspace("retry-arming-", async (root) => {
    const session = contractSessionFixture(root, "session-arming");
    session.workflow.ideas = [];
    session.workflow.selectedIdeaId = undefined;
    session.workflow.topIdeaIds = [];
    // A stage whose retry keeps the current selection authority.
    session.workflow.stage = "claim_evidence_contract";
    const storage = {
      async loadSettings() {
        return { workspacePath: root };
      },
      async saveSession(candidate: ResearchSession) {
        return candidate;
      },
      appendMessage() {},
      logMessageActivity() {},
    };
    const service = new OrchestratorService(storage as never, {} as never, {} as never, {} as never);
    const startedKinds: string[] = [];
    Object.assign(service as unknown as Record<string, unknown>, {
      recoverKnownWorkflowArtifactPaths: async () => false,
      startBackgroundWorkflowGenerationRun: async (candidate: ResearchSession, _models: unknown, kind: string) => {
        startedKinds.push(kind);
        return candidate;
      },
    });
    const cecSidecar = resolveWorkflowRejectedArtifactJsonPath(RESEARCH_CONTRACT_CLAIM_EVIDENCE_STAGE_LABEL, {
      sessionId: session.id,
      workspacePath: root,
    });
    await fs.promises.mkdir(path.dirname(cecSidecar), { recursive: true });
    await fs.promises.writeFile(cecSidecar, JSON.stringify({ schemaVersion: REJECTED_ARTIFACT_JSON_SCHEMA_VERSION }), "utf8");
    session.workflow.stageRetryRepairContexts = [{
      stageLabel: "Stale marker",
      retryMode: "repair_from_previous",
      rejectedArtifactPath: "stale.json",
      requestedAt: "2026-01-01T00:00:00.000Z",
    }];
    await service.retryWorkflowStage(session, [], "chair");
    assert.ok(startedKinds.length >= 1, "the retry still routes to a generation run");
    assert.deepEqual(
      (session.workflow.stageRetryRepairContexts ?? []).map((entry) => [entry.stageLabel, entry.retryMode, entry.rejectedArtifactPath]),
      [[
        RESEARCH_CONTRACT_CLAIM_EVIDENCE_STAGE_LABEL,
        "repair_from_previous",
        `autophysicist-output/${session.id}/call-inputs/rejected-artifacts/research-contract-claim-evidence-mapping/${REJECTED_ARTIFACT_JSON_FILE_NAME}`,
      ]],
      "only the existing sidecar is armed and the stale marker is replaced",
    );
    await fs.promises.rm(cecSidecar, { force: true });
    await service.retryWorkflowStage(session, [], "chair");
    assert.equal(session.workflow.stageRetryRepairContexts, undefined, "no sidecar, no marker");

    // A retry that re-opens the selection authority (idea_selected without a committed
    // selection reruns selection) clears every marker: the previous attempt belonged to
    // the superseded selection.
    await fs.promises.mkdir(path.dirname(cecSidecar), { recursive: true });
    await fs.promises.writeFile(cecSidecar, JSON.stringify({ schemaVersion: REJECTED_ARTIFACT_JSON_SCHEMA_VERSION }), "utf8");
    session.workflow.stage = "idea_selected";
    await service.retryWorkflowStage(session, [], "chair");
    assert.equal(session.workflow.stageRetryRepairContexts, undefined, "a selection rerun clears the markers");
    assert.ok(
      /stageRetryRepairContexts = undefined;/.test(functionText("clearIdeaSelectionAuthority")),
      "clearIdeaSelectionAuthority drops the markers together with the selection authority",
    );
  });
});

test("the rejected-artifact sidecar is written and cleared on disk, and a write failure is swallowed", async () => {
  await withWorkspace("sidecar-io-", async (root) => {
    const options = { sessionId: "session-io", workspacePath: root };
    const record = buildWorkflowRejectedArtifactJsonRecord({
      stageLabel: `${RESEARCH_CONTRACT_CLAIM_EVIDENCE_STAGE_LABEL} [envelope repair]`,
      model: { id: "chair", model: "chair-model" },
      issues: ["defect"],
      apiAuthoredArtifactJson: { allowedClaims: ["claim"] },
      acceptedCandidateArtifactJson: { allowedClaims: ["claim"] },
      repairRounds: 1,
      rejectedAt: "2026-09-02T00:00:00.000Z",
      artifactJsonValidationId: "claim-evidence-id",
    });
    const written = await writeWorkflowRejectedArtifactJson(
      `${RESEARCH_CONTRACT_CLAIM_EVIDENCE_STAGE_LABEL} [envelope repair]`,
      record,
      options,
    );
    const expectedPath = resolveWorkflowRejectedArtifactJsonPath(RESEARCH_CONTRACT_CLAIM_EVIDENCE_STAGE_LABEL, options);
    assert.equal(written, expectedPath, "a sub-round writes the base stage's sidecar");
    assert.ok(fs.existsSync(expectedPath));
    assert.deepEqual(JSON.parse(fs.readFileSync(expectedPath, "utf8")), record);

    await clearWorkflowRejectedArtifactJson(RESEARCH_CONTRACT_CLAIM_EVIDENCE_STAGE_LABEL, options);
    assert.equal(fs.existsSync(expectedPath), false, "acceptance removes the sidecar");
    await clearWorkflowRejectedArtifactJson(RESEARCH_CONTRACT_CLAIM_EVIDENCE_STAGE_LABEL, options);
    assert.equal(fs.existsSync(expectedPath), false, "clearing a missing sidecar does not throw");

    // A file where the sidecar directory should be makes mkdir fail; the write reports
    // undefined instead of throwing, so the rejection outcome is never masked.
    const blockedOptions = { sessionId: "session-blocked", workspacePath: root };
    const blockedDirectory = path.dirname(
      resolveWorkflowRejectedArtifactJsonPath(RESEARCH_CONTRACT_CLAIM_EVIDENCE_STAGE_LABEL, blockedOptions),
    );
    await fs.promises.mkdir(path.dirname(blockedDirectory), { recursive: true });
    await fs.promises.writeFile(blockedDirectory, "not a directory", "utf8");
    const blocked = await writeWorkflowRejectedArtifactJson(
      RESEARCH_CONTRACT_CLAIM_EVIDENCE_STAGE_LABEL,
      record,
      blockedOptions,
    );
    assert.equal(blocked, undefined);

    // Without a session the sidecar lands under the workspace's app-data call-input root.
    const bare = resolveWorkflowRejectedArtifactJsonPath(RESEARCH_CONTRACT_TARGET_DEFINITION_STAGE_LABEL, {
      workspacePath: root,
    });
    assert.equal(
      bare.replace(/\\/g, "/"),
      `${root.replace(/\\/g, "/")}/app-data/workflow-call-inputs/rejected-artifacts/research-contract-target-definition/${REJECTED_ARTIFACT_JSON_FILE_NAME}`,
    );
  });
});

test("the call-input manifest carries the retry mode and the sidecar locator unchanged", () => {
  const relativeSidecar = "autophysicist-output/session-x/call-inputs/rejected-artifacts/research-contract-target-definition/rejected-artifact-json.json";
  const manifest = {} as unknown as WorkflowCallInputManifest;
  applyWorkflowCallInputManifestRetryMode(manifest, {
    retryMode: "repair_from_previous",
    retryRejectedArtifactPath: relativeSidecar,
  });
  assert.equal(manifest.retryMode, "repair_from_previous");
  assert.equal(manifest.retryRejectedArtifactPath, relativeSidecar, "an already workspace-relative locator is not truncated");
  const absolute = {} as unknown as WorkflowCallInputManifest;
  applyWorkflowCallInputManifestRetryMode(absolute, {
    retryMode: "repair_from_previous",
    retryRejectedArtifactPath: `C:\\workspace\\${relativeSidecar.replace(/\//g, "\\")}`,
  });
  assert.equal(absolute.retryRejectedArtifactPath, relativeSidecar, "an absolute locator is reported workspace-relative");
  const untouched = {} as unknown as WorkflowCallInputManifest;
  applyWorkflowCallInputManifestRetryMode(untouched, {});
  assert.equal("retryMode" in untouched, false, "a fresh call stamps nothing");
});

test("the target-definition source-delta rule states exactly what the request carries", () => {
  const generator = methodText("generateApiResearchTargetContractMarkdown");
  assert.match(generator, /const sourceDeltaAttachmentStatement = completeOriginalSourcePackageAttached\s*\?/);
  assert.match(generator, /the complete original source package is attached in the upstream artifact bundle of this request \(Complete original source-package text\)\./);
  assert.match(generator, /the session carries source documents, but no complete original source package could be attached to this request, so no absence claim can be verified here/);
  assert.match(generator, /the session carries no source document, so no complete original source package is attached and no absence claim can be verified here/);
  assert.match(generator, /SOURCE-DELTA VERIFICATION AGAINST THE FULL SOURCE: \$\{sourceDeltaAttachmentStatement\}/);
  assert.match(generator, /console\.warn\(/, "a source-package build failure is logged rather than swallowed silently");
  // The contract identity is computed before the retry marker is resolved so the sidecar
  // can be checked against it.
  const identityIndex = generator.indexOf("const targetContractArtifactJsonValidationId =");
  const retryIndex = generator.indexOf("const retryRepair = await this.resolveWorkflowStageRetryRepairContext(");
  assert.ok(identityIndex >= 0 && retryIndex > identityIndex, "the identity precedes the retry-marker resolution");
  assert.match(generator, /resolveWorkflowStageRetryRepairContext\(\s*session,\s*RESEARCH_CONTRACT_TARGET_DEFINITION_STAGE_LABEL,\s*targetContractArtifactJsonValidationId,\s*\)/);
  const claimEvidence = methodText("generateApiClaimEvidenceContract");
  assert.match(claimEvidence, /resolveWorkflowStageRetryRepairContext\(\s*session,\s*RESEARCH_CONTRACT_CLAIM_EVIDENCE_STAGE_LABEL,\s*claimEvidenceArtifactJsonValidationId,\s*\)/);
  assert.match(claimEvidence, /artifactJsonValidationId: claimEvidenceArtifactJsonValidationId,/);
  const transport = functionText("completeSplitWorkflowDualArtifact");
  assert.match(transport, /artifactJsonValidationId: auditOptions\?\.artifactJsonValidationId,/, "the sidecar is bound to the call's contract identity");
});

test("the dual-artifact transport persists the rejected artifact before failing and clears it on acceptance", () => {
  const transport = functionText("completeSplitWorkflowDualArtifact");
  const writeIndex = transport.indexOf("await writeWorkflowRejectedArtifactJson(");
  const throwIndex = transport.indexOf("remained mechanically incomplete after one API repair");
  assert.ok(writeIndex >= 0, "the sidecar write is present");
  assert.ok(throwIndex > writeIndex, "the sidecar is written before the contract error is thrown");
  assert.match(transport, /buildWorkflowRejectedArtifactJsonRecord\(\{[\s\S]*?apiAuthoredArtifactJson,[\s\S]*?acceptedCandidateArtifactJson: artifactJson,/);
  const clearIndex = transport.indexOf("await clearWorkflowRejectedArtifactJson(stageLabel, auditOptions);");
  assert.ok(clearIndex > throwIndex, "acceptance clears the stage's sidecar after the rejection branch");
  const writer = functionText("writeWorkflowRejectedArtifactJson");
  assert.match(writer, /catch \{[\s\S]*?return undefined;/, "a sidecar write failure never masks the stage outcome");
  const transportInner = functionText("completeWithTimeoutInner");
  assert.equal(
    transportInner.split("applyWorkflowCallInputManifestRetryMode(").length - 1,
    2,
    "both prepared manifests (initial and artifact-access rebuild) carry the retry mode",
  );
});

test("inherited v3 compatibility: claim-evidence mapping no longer attaches the Literature Survey and declares the source-package boundary honestly", () => {
  const cec = methodText("generateApiClaimEvidenceContract");
  assert.doesNotMatch(cec, /claim-evidence-broad-literature-background/);
  assert.doesNotMatch(cec, /literatureSurveyJsonPath/);
  assert.match(cec, /The survey itself is not attached to this request/);
  assert.match(cec, /This request does not attach the source package, so no new absence claim can be verified here/);
  assert.match(cec, /Do not contract a completion\/extension claim whose premise about the source's content has not been verified in the target definition/);
  assert.match(cec, /RESEARCH_CONTRACT_CLAIM_EVIDENCE_STAGE_LABEL/);
  assert.match(cec, /resolveWorkflowStageRetryRepairContext\(\s*session,\s*RESEARCH_CONTRACT_CLAIM_EVIDENCE_STAGE_LABEL/);
  assert.match(cec, /buildWorkflowStageRetryRepairPromptSection\(retryRepair\)/);
  assert.match(cec, /retryRejectedArtifactPath: retryRepair\.rejectedArtifactPath/);

  const target = methodText("generateApiResearchTargetContractMarkdown");
  assert.match(target, /buildSourceFormulaLedgerContext\(\s*session\.documents,\s*session\.workflow\.sourcePromptPolicyVersion/);
  assert.match(target, /id: "research-target-original-source-package"/);
  assert.match(target, /search that attached source text for the observable/);
  assert.match(target, /resolveWorkflowStageRetryRepairContext\(\s*session,\s*RESEARCH_CONTRACT_TARGET_DEFINITION_STAGE_LABEL/);
  const arming = methodText("retryWorkflowStage");
  assert.match(arming, /await this\.armWorkflowStageRetryRepairContexts\(session\);/);

  assert.match(charterText, /repair_from_previous/);
  assert.match(charterText, /rejected-artifact-json\.json/);
  assert.match(charterText, /id-level projection/);
});
