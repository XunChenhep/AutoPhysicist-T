import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import ts from "typescript";
import {
  OrchestratorService,
  RESEARCH_CONTRACT_SOURCE_FORMULA_LEDGER_FORMS_RULE,
  RESEARCH_CONTRACT_TARGET_DEFINITION_STAGE_LABEL,
  SOURCE_FORMULA_LEDGER_INDEX_COMPLETE_SECTION_KEYS,
  SOURCE_FORMULA_LEDGER_INDEX_PROJECTED_ENTRY_KEYS,
  SOURCE_FORMULA_LEDGER_INDEX_PROJECTION_ATTACHMENT_LABEL,
  SOURCE_FORMULA_LEDGER_INDEX_PROJECTION_SCHEMA_VERSION,
  applyWorkflowCallInputManifestDegradedArtifactDirective,
  buildSourceFormulaLedgerIndexProjection,
  buildWorkflowDegradedArtifactRunRecord,
  stageRerunDegradedArtifactDirectiveArmed,
  workflowCallMessagesCarryDegradedArtifactDirective,
} from "../src/services/orchestrator.js";
import type { WorkflowCallInputManifest } from "../src/services/workflowPromptInput.js";
import { normalizeWorkflow } from "../src/services/storage.js";
import type {
  NormalizedModelMessage,
  ResearchIdea,
  ResearchSession,
  ResearchWorkflowGenerationKind,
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

function ledgerFixture(): Record<string, unknown> {
  return {
    status: "complete",
    sourceRepresentations: ["resolved-source-text"],
    coverage: {
      reviewedChunkIds: ["chunk-1", "chunk-2"],
      reviewedMaterial: ["section 1", "section 2"],
      unresolvedMaterial: ["[calibration-authority:cal-1:objectiveFunction] not stated"],
    },
    equations: [
      {
        id: "eq-chunk-1-display-1",
        templateId: "chunk-1:display:1",
        sourceChunkId: "chunk-1",
        displayIndexInChunk: 1,
        environmentKind: "equation",
        sourceExactTex: "a = b + c",
        sourceFaithfulExpression: "",
        sourceLocation: "Eq. (1)",
        symbols: [
          { symbol: "a", sourceMeaning: "left-hand quantity" },
          { symbol: "b", sourceMeaning: "first term" },
        ],
        role: "defining relation",
        executableStatus: "executable",
        effectiveExecutableStatus: "executable",
        missingItems: [],
      },
      "not-a-record",
      {
        id: "eq-chunk-2-display-1",
        templateId: "chunk-2:display:1",
        sourceChunkId: "chunk-2",
        displayIndexInChunk: 1,
        environmentKind: "align",
        sourceExactTex: "d = e",
        sourceLocation: "Eq. (2)",
        symbols: [{ symbol: "d", sourceMeaning: "second quantity" }],
        role: "auxiliary relation",
        executableStatus: "partial",
        effectiveExecutableStatus: "partial",
        missingItems: ["boundary value"],
      },
    ],
    inlineMathEntries: [
      {
        id: "inline-chunk-1-3",
        templateId: "chunk-1:inline:3",
        sourceChunkId: "chunk-1",
        inlineIndexInChunk: 3,
        delimiterKind: "dollar",
        sourcePartPath: "part-1",
        sourceStartOffset: 10,
        sourceEndOffset: 20,
        sourceExactTex: "x_0",
        sourceLocation: "Section 2 text",
        symbols: [{ symbol: "x_0", sourceMeaning: "reference value" }],
        role: "reference value used later",
        executableStatus: "executable",
        effectiveExecutableStatus: "executable",
        missingItems: [],
      },
    ],
    parametersAndQuantities: [
      {
        id: "param-1",
        sourceLocation: "Table I row 1",
        symbol: "p",
        valueOrExpression: "0.5",
        unit: "not stated",
        role: "model parameter",
        computationalUse: "direct",
        sourceProvenanceClass: "calibrated",
        sourceAuthorityRole: "source_reported_baseline",
        extrapolationUse: "conditional",
        provenanceIds: ["cal-1"],
      },
    ],
    statementsAndConstraints: [
      {
        id: "stmt-1",
        sourceLocation: "Section 3",
        statement: "The model holds only inside the stated range.",
        classification: "valid_range",
        downstreamSensitivityCheck: "required",
        provenanceIds: [],
      },
    ],
    reportedTables: [
      {
        id: "table-1",
        sourceLocation: "Table I",
        title: "Reported values",
        columns: [{ id: "col-value", label: "Value", unit: "not stated" }],
        rows: [
          {
            id: "row-1",
            sourceLocation: "Table I row 1",
            role: "baseline",
            computationalUse: "direct",
            cells: [{ columnId: "col-value", valueOrExpression: "0.5" }],
          },
        ],
      },
    ],
    calibrationAndInferenceProvenance: [
      {
        id: "cal-1",
        methodType: "calibration",
        sourceLocation: "Section 3",
        parameterIds: ["param-1"],
        dependentQuantityOrStatementIds: ["stmt-1"],
      },
    ],
    baselineReproducibility: { status: "partial", reasons: ["missing grid"], missingRequirements: ["grid"] },
    sourceConsistencyFindings: [
      { id: "finding-1", classification: "consistent", sourceLocations: ["Section 3"], finding: "consistent" },
    ],
    downstreamUseRules: ["rule one", "rule two"],
    nextStage: "literature_survey",
  };
}

test("the ledger index projection keeps ids and locators, never the exact TeX, and copies the complete sections verbatim", () => {
  const ledger = ledgerFixture();
  const before = structuredClone(ledger);
  const { projection, indexedEntryCounts } = buildSourceFormulaLedgerIndexProjection(ledger, {
    sourceLedgerPath: "C:\\workspace\\autophysicist-output\\s\\source-formula-ledger\\source_formula_ledger.json",
  });
  assert.deepEqual(ledger, before, "the input ledger is not mutated");
  assert.equal(projection.schemaVersion, SOURCE_FORMULA_LEDGER_INDEX_PROJECTION_SCHEMA_VERSION);
  assert.equal(
    projection.sourceLedgerPath,
    "autophysicist-output/s/source-formula-ledger/source_formula_ledger.json",
  );
  const serialized = JSON.stringify(projection);
  assert.doesNotMatch(serialized, /sourceExactTex/);
  assert.doesNotMatch(serialized, /sourceFaithfulExpression/);
  assert.doesNotMatch(serialized, /a = b \+ c/);
  assert.doesNotMatch(serialized, /valueOrExpression/);
  assert.doesNotMatch(serialized, /"cells"/);
  assert.doesNotMatch(serialized, /The model holds only inside the stated range/);
  assert.doesNotMatch(serialized, /sourceMeaning/);
  assert.deepEqual(indexedEntryCounts, {
    equations: 2,
    inlineMathEntries: 1,
    parametersAndQuantities: 1,
    statementsAndConstraints: 1,
    reportedTables: 1,
  });
  const projected = projection.ledger as Record<string, unknown>;
  assert.deepEqual(projected.equations, [
    {
      id: "eq-chunk-1-display-1",
      templateId: "chunk-1:display:1",
      sourceChunkId: "chunk-1",
      displayIndexInChunk: 1,
      sourceLocation: "Eq. (1)",
      role: "defining relation",
      executableStatus: "executable",
      effectiveExecutableStatus: "executable",
      symbols: ["a", "b"],
    },
    {
      id: "eq-chunk-2-display-1",
      templateId: "chunk-2:display:1",
      sourceChunkId: "chunk-2",
      displayIndexInChunk: 1,
      sourceLocation: "Eq. (2)",
      role: "auxiliary relation",
      executableStatus: "partial",
      effectiveExecutableStatus: "partial",
      symbols: ["d"],
    },
  ], "entries keep order, malformed entries are dropped, symbols reduce to names");
  assert.deepEqual(projected.inlineMathEntries, [
    {
      id: "inline-chunk-1-3",
      templateId: "chunk-1:inline:3",
      sourceChunkId: "chunk-1",
      inlineIndexInChunk: 3,
      sourceLocation: "Section 2 text",
      role: "reference value used later",
      executableStatus: "executable",
      effectiveExecutableStatus: "executable",
      symbols: ["x_0"],
    },
  ]);
  assert.deepEqual(projected.parametersAndQuantities, [
    { id: "param-1", sourceLocation: "Table I row 1", symbol: "p", role: "model parameter" },
  ]);
  assert.deepEqual(projected.statementsAndConstraints, [
    { id: "stmt-1", sourceLocation: "Section 3", classification: "valid_range" },
  ]);
  assert.deepEqual(projected.reportedTables, [
    {
      id: "table-1",
      sourceLocation: "Table I",
      title: "Reported values",
      columnIds: ["col-value"],
      rows: [{ id: "row-1", sourceLocation: "Table I row 1", role: "baseline" }],
    },
  ]);
  for (const section of SOURCE_FORMULA_LEDGER_INDEX_COMPLETE_SECTION_KEYS) {
    assert.deepEqual(projected[section], ledger[section], `${section} is copied verbatim`);
  }
  assert.equal(projected.status, "complete");
  assert.deepEqual(projected.sourceRepresentations, ["resolved-source-text"]);
  assert.equal(projected.nextStage, "literature_survey");
  assert.deepEqual(projection.completeSections, [...SOURCE_FORMULA_LEDGER_INDEX_COMPLETE_SECTION_KEYS]);
  const indexedSections = projection.indexedSections as Record<string, { entryCount: number; projectedKeys: string[] }>;
  assert.deepEqual(indexedSections.equations.projectedKeys, [...SOURCE_FORMULA_LEDGER_INDEX_PROJECTED_ENTRY_KEYS.equations]);
  assert.equal(indexedSections.reportedTables.entryCount, 1);
});

test("the ledger index projection tolerates missing sections and an empty ledger", () => {
  const { projection, indexedEntryCounts } = buildSourceFormulaLedgerIndexProjection({
    status: "incomplete_source",
    equations: "not-an-array",
  });
  assert.deepEqual(indexedEntryCounts, {});
  assert.deepEqual(projection.completeSections, []);
  assert.deepEqual(projection.indexedSections, {});
  assert.deepEqual(projection.ledger, { status: "incomplete_source", equations: "not-an-array" });
  assert.equal("sourceLedgerPath" in projection, false);
});

function selectedIdeaFixture(): ResearchIdea {
  return {
    id: "idea-selected-0001",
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
    title: "Research contract ledger index",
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
      topIdeaIds: ["idea-selected-0001"],
      selectedIdeaId: "idea-selected-0001",
      rejectedIdeaIds: [],
      ideaReportJsonPath: path.join(root, "autophysicist-output", sessionId, "ideas", "idea_report.json"),
      sourceFormulaLedgerJsonPath: path.join(
        root,
        "autophysicist-output",
        sessionId,
        "source-formula-ledger",
        "source_formula_ledger.json",
      ),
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
}

async function captureTargetDefinitionCall(session: ResearchSession): Promise<CapturedTargetCall> {
  const storage = {
    async loadSettings() {
      return { workspacePath: session.workspacePath };
    },
    async saveSession(candidate: ResearchSession) {
      return candidate;
    },
  };
  const service = new OrchestratorService(storage as never, {} as never, {} as never, {} as never);
  const captured: CapturedTargetCall = { bundleInputs: [], prompt: "", stageLabel: "" };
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
    ) => {
      captured.prompt = prompt;
      captured.stageLabel = stageLabel;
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
  const noveltyAuthority = {
    upstreamEvidenceLevel: "abstract_metadata_review_complete",
    requiresProvisionalBoundary: true,
    unresolvedEvidenceItems: [],
    riskAdvisories: [],
    constituentIdeaIds: ["idea-selected-0001"],
    forceTargetNoveltyRecheck: false,
    candidateBoardAuthorityVersion: "candidateBoardAuthority_v1:test",
    noveltyAuthorityVersion: "noveltyContextAuthority_v1:test",
  };
  await assert.rejects(
    generate(session, session.workflow.ideas[0], { id: "chair", label: "Chair" }, noveltyAuthority),
    (error: unknown) => error === sentinel,
  );
  assert.ok(captured.prompt, "the target-definition prompt must reach the transport");
  return captured;
}

async function withWorkspace<T>(prefix: string, run: (root: string) => Promise<T>): Promise<T> {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), prefix));
  try {
    return await run(root);
  } finally {
    await fs.promises.rm(root, { recursive: true, force: true });
  }
}

async function withLedgerIndexAttachmentEnabled<T>(run: () => Promise<T>): Promise<T> {
  const previous = process.env.AP_RESEARCH_CONTRACT_LEDGER_INDEX;
  process.env.AP_RESEARCH_CONTRACT_LEDGER_INDEX = "1";
  try {
    return await run();
  } finally {
    if (previous === undefined) delete process.env.AP_RESEARCH_CONTRACT_LEDGER_INDEX;
    else process.env.AP_RESEARCH_CONTRACT_LEDGER_INDEX = previous;
  }
}

test("the ledger index attachment is opt-in: by default neither the index nor the two-forms rule is sent", async () => {
  await withWorkspace("target-ledger-index-default-", async (root) => {
    const session = contractSessionFixture(root, "session-ledger-index-default");
    const ledgerPath = session.workflow.sourceFormulaLedgerJsonPath!;
    await fs.promises.mkdir(path.dirname(ledgerPath), { recursive: true });
    await fs.promises.writeFile(ledgerPath, JSON.stringify(ledgerFixture(), null, 2), "utf8");
    const previous = process.env.AP_RESEARCH_CONTRACT_LEDGER_INDEX;
    delete process.env.AP_RESEARCH_CONTRACT_LEDGER_INDEX;
    try {
      const captured = await captureTargetDefinitionCall(session);
      assert.ok(
        !captured.bundleInputs.some((entry) => entry.id === "research-target-source-formula-ledger-index"),
        "no index attachment unless the operator opts in",
      );
      assert.ok(
        captured.bundleInputs.some((entry) => entry.label === "Source Formula Ledger JSON"),
        "the complete ledger is still attached in full",
      );
      assert.ok(!captured.prompt.includes(RESEARCH_CONTRACT_SOURCE_FORMULA_LEDGER_FORMS_RULE), "the two-forms rule is not stated when only one form is sent");
    } finally {
      if (previous !== undefined) process.env.AP_RESEARCH_CONTRACT_LEDGER_INDEX = previous;
    }
  });
});

test("target definition attaches the ledger index projection immediately before the complete ledger and states both forms", async () => {
  await withWorkspace("target-ledger-index-", async (root) => {
    const session = contractSessionFixture(root, "session-ledger-index");
    const ledgerPath = session.workflow.sourceFormulaLedgerJsonPath!;
    await fs.promises.mkdir(path.dirname(ledgerPath), { recursive: true });
    await fs.promises.writeFile(ledgerPath, JSON.stringify(ledgerFixture(), null, 2), "utf8");
    const captured = await withLedgerIndexAttachmentEnabled(() => captureTargetDefinitionCall(session));
    assert.equal(captured.stageLabel, RESEARCH_CONTRACT_TARGET_DEFINITION_STAGE_LABEL);
    const indexPosition = captured.bundleInputs.findIndex(
      (entry) => entry.id === "research-target-source-formula-ledger-index",
    );
    assert.ok(indexPosition >= 0, "the index projection is registered as its own attachment");
    const indexInput = captured.bundleInputs[indexPosition]!;
    assert.equal(indexInput.label, SOURCE_FORMULA_LEDGER_INDEX_PROJECTION_ATTACHMENT_LABEL);
    assert.equal(indexInput.required, true);
    assert.equal(indexInput.mode, "full");
    const completeLedger = captured.bundleInputs[indexPosition + 1];
    assert.equal(completeLedger?.label, "Source Formula Ledger JSON", "the complete ledger follows the index");
    assert.equal(completeLedger?.path, ledgerPath, "the complete ledger stays attached in full");
    const projection = JSON.parse(indexInput.content ?? "{}") as Record<string, unknown>;
    assert.equal(projection.schemaVersion, SOURCE_FORMULA_LEDGER_INDEX_PROJECTION_SCHEMA_VERSION);
    assert.doesNotMatch(indexInput.content ?? "", /sourceExactTex/);
    assert.doesNotMatch(indexInput.content ?? "", /a = b \+ c/);
    assert.ok(captured.prompt.includes(RESEARCH_CONTRACT_SOURCE_FORMULA_LEDGER_FORMS_RULE));
  });
});

test("a missing ledger JSON leaves the complete-ledger attachment as the sole ledger input", async () => {
  await withWorkspace("target-ledger-missing-", async (root) => {
    const session = contractSessionFixture(root, "session-ledger-missing");
    const captured = await captureTargetDefinitionCall(session);
    assert.ok(
      !captured.bundleInputs.some((entry) => entry.id === "research-target-source-formula-ledger-index"),
      "no projection without a readable ledger",
    );
    assert.ok(
      captured.bundleInputs.some((entry) => entry.label === "Source Formula Ledger JSON"),
      "the complete ledger attachment is unchanged",
    );
  });
});

test("inherited v3 compatibility: claim-evidence mapping registers the ledger index before the complete ledger and both prompts carry the two-forms rule", () => {
  const cec = methodText("generateApiClaimEvidenceContract");
  const indexAt = cec.indexOf("\"claim-evidence-source-formula-ledger-index\"");
  const completeAt = cec.indexOf("id: \"claim-evidence-source-formula-authority\"");
  assert.ok(indexAt >= 0, "the CEC registers the ledger index projection");
  assert.ok(completeAt > indexAt, "the complete ledger attachment stays and follows the index");
  assert.match(cec, /label: "Source Formula Ledger JSON \(exact source-equation authority\)"/);
  assert.match(cec, /RESEARCH_CONTRACT_SOURCE_FORMULA_LEDGER_FORMS_RULE/);
  const target = methodText("generateApiResearchTargetContractMarkdown");
  assert.match(target, /"research-target-source-formula-ledger-index"/);
  assert.match(target, /\{ label: "Source Formula Ledger JSON", path: session\.workflow\.sourceFormulaLedgerJsonPath \}/);
  assert.match(target, /RESEARCH_CONTRACT_SOURCE_FORMULA_LEDGER_FORMS_RULE/);
  const helper = methodText("buildSourceFormulaLedgerIndexProjectionAttachment");
  assert.match(helper, /buildSourceFormulaLedgerIndexProjection\(ledgerRecord/);
  assert.match(helper, /return \[\];/);
  assert.match(RESEARCH_CONTRACT_SOURCE_FORMULA_LEDGER_FORMS_RULE, /complete ledger JSON, which remains the exact/);
  assert.match(charterText, /autophysicist-source-formula-ledger-index-projection-v1/);
  assert.match(charterText, /degradedArtifactRuns/);
  assert.match(charterText, /degradedArtifactDirective/);
});

test("the degraded-artifact directive is armed by the same predicate that records the committed run", () => {
  assert.equal(stageRerunDegradedArtifactDirectiveArmed("program", 2), true);
  assert.equal(stageRerunDegradedArtifactDirectiveArmed("program", 1), false, "within budget: no directive");
  assert.equal(
    stageRerunDegradedArtifactDirectiveArmed("research_target_contract", 2),
    false,
    "a kind with a caveated-forward degrade route never carries the directive",
  );
  const record = buildWorkflowDegradedArtifactRunRecord({
    generationKind: "program",
    runId: "run-1",
    failedRounds: 2,
    committedAt: "2026-09-02T00:00:00.000Z",
  });
  assert.deepEqual(record, {
    generationKind: "program",
    runId: "run-1",
    failedRounds: 2,
    directive: "degraded_artifact",
    committedAt: "2026-09-02T00:00:00.000Z",
  });
});

test("the call-input manifest records the degraded-artifact directive only for calls whose messages carry it", () => {
  const directive = "DEGRADED-ARTIFACT DIRECTIVE (bounded-return policy). Program generation has failed 2 times ...";
  const armed = {
    degradedArtifactDirective: directive,
    degradedArtifactDirectiveContext: { generationKind: "program" as const, failedRounds: 2 },
  };
  const stageMessages: NormalizedModelMessage[] = [
    { role: "system", content: "You are ChairAI performing the stage." },
    { role: "user", content: "Stage contract and inputs." },
  ];
  // The transport prepends the directive as its own system message on an artifact call.
  const carriedMessages: NormalizedModelMessage[] = [{ role: "system", content: directive }, ...stageMessages];
  assert.equal(workflowCallMessagesCarryDegradedArtifactDirective(carriedMessages, armed), true);
  const stamped = {} as unknown as WorkflowCallInputManifest;
  applyWorkflowCallInputManifestDegradedArtifactDirective(stamped, carriedMessages, armed);
  assert.deepEqual(stamped.degradedArtifactDirective, {
    applied: true,
    generationKind: "program",
    failedRounds: 2,
  });
  // The JSON phase and the completeness repair extend the carried messages and stay stamped.
  const jsonPhaseMessages: NormalizedModelMessage[] = [
    ...carriedMessages,
    { role: "user", content: "OUTPUT PHASE 1 OF 2: MACHINE-READABLE SCIENTIFIC ARTIFACT." },
  ];
  const jsonPhase = {} as unknown as WorkflowCallInputManifest;
  applyWorkflowCallInputManifestDegradedArtifactDirective(jsonPhase, jsonPhaseMessages, {
    ...armed,
    dualArtifactPhase: "json",
  });
  assert.equal(jsonPhase.degradedArtifactDirective?.applied, true);
  // The LaTeX phase and the serialization repairs are built from fresh transport-only
  // messages: the stage options are still armed, but the call does not carry the directive.
  const latexPhaseMessages: NormalizedModelMessage[] = [
    { role: "system", content: "You are ChairAI performing transport-only LaTeX serialization for the stage." },
    { role: "user", content: "Accepted artifactJson: {}" },
  ];
  assert.equal(workflowCallMessagesCarryDegradedArtifactDirective(latexPhaseMessages, armed), false);
  const latexPhase = {} as unknown as WorkflowCallInputManifest;
  applyWorkflowCallInputManifestDegradedArtifactDirective(latexPhase, latexPhaseMessages, {
    ...armed,
    dualArtifactPhase: "latex",
    skipArtifactAccess: true,
  });
  assert.equal(
    "degradedArtifactDirective" in latexPhase,
    false,
    "an armed stage does not stamp a transport-only call that never carried the directive",
  );
  // A helper call of an armed stage that is not an artifact-contract request never had the
  // directive prepended, so its manifest stays unstamped as well.
  const armedButNotCarried = {} as unknown as WorkflowCallInputManifest;
  applyWorkflowCallInputManifestDegradedArtifactDirective(armedButNotCarried, stageMessages, armed);
  assert.equal("degradedArtifactDirective" in armedButNotCarried, false);
  // The directive text in a user message is not the transport's system-level directive.
  const quotedInUser = {} as unknown as WorkflowCallInputManifest;
  applyWorkflowCallInputManifestDegradedArtifactDirective(
    quotedInUser,
    [...stageMessages, { role: "user", content: directive }],
    armed,
  );
  assert.equal("degradedArtifactDirective" in quotedInUser, false);
  const withoutContext = {} as unknown as WorkflowCallInputManifest;
  applyWorkflowCallInputManifestDegradedArtifactDirective(withoutContext, carriedMessages, {
    degradedArtifactDirective: directive,
  });
  assert.deepEqual(withoutContext.degradedArtifactDirective, { applied: true });
  const untouched = {} as unknown as WorkflowCallInputManifest;
  applyWorkflowCallInputManifestDegradedArtifactDirective(untouched, carriedMessages, {});
  assert.equal("degradedArtifactDirective" in untouched, false);
  applyWorkflowCallInputManifestDegradedArtifactDirective(untouched, carriedMessages, undefined);
  assert.equal("degradedArtifactDirective" in untouched, false);
});

test("normalizeWorkflow carries degradedArtifactRuns, drops malformed entries, and leaves legacy sessions without it", () => {
  const workflow = {
    stage: "idea_selected",
    degradedArtifactRuns: [
      {
        generationKind: "program",
        runId: "run-1",
        failedRounds: 2,
        directive: "degraded_artifact",
        committedAt: "2026-09-02T00:00:00.000Z",
      },
      { generationKind: "program", runId: "", failedRounds: 2, directive: "degraded_artifact" },
      { generationKind: "program", runId: "run-2", failedRounds: "x", directive: "other" },
      null,
    ],
  } as unknown as ResearchWorkflowState;
  const normalized = normalizeWorkflow(workflow);
  assert.deepEqual(normalized.degradedArtifactRuns, [
    {
      generationKind: "program",
      runId: "run-1",
      failedRounds: 2,
      directive: "degraded_artifact",
      committedAt: "2026-09-02T00:00:00.000Z",
    },
  ]);
  const roundTrip = normalizeWorkflow(normalized);
  assert.deepEqual(roundTrip.degradedArtifactRuns, normalized.degradedArtifactRuns, "a second rebuild loses nothing");
  const legacy = normalizeWorkflow({ stage: "idea_selected" } as unknown as ResearchWorkflowState);
  assert.equal(legacy.degradedArtifactRuns, undefined, "legacy sessions carry no record");
});

test("the transport stamps the directive from the outgoing messages and the committed run is recorded before the fuse resets", () => {
  const wrapper = functionText("completeWithTimeout");
  assert.match(wrapper, /\{ role: "system" as const, content: auditOptions\.degradedArtifactDirective \},/);
  assert.doesNotMatch(
    orchestratorText,
    /degradedArtifactDirectiveApplied/,
    "no inherited flag decides the manifest marker; the outgoing messages do",
  );
  const inner = functionText("completeWithTimeoutInner");
  assert.match(
    inner,
    /applyWorkflowCallInputManifestDegradedArtifactDirective\(initialPrepared\.manifest, messages, auditOptions\)/,
    "the initial manifest is judged against the messages that go out",
  );
  assert.match(
    inner,
    /applyWorkflowCallInputManifestDegradedArtifactDirective\(\s*prepared\.manifest,\s*artifactAccess\.messages,\s*auditOptions,\s*\)/,
    "the artifact-access manifest is judged against the rebuilt messages",
  );
  const stamps = inner.match(/applyWorkflowCallInputManifestDegradedArtifactDirective\(/g) ?? [];
  assert.equal(stamps.length, 2, "both the initial and the artifact-access manifests are stamped");
  const helper = functionText("applyWorkflowCallInputManifestDegradedArtifactDirective");
  assert.match(helper, /workflowCallMessagesCarryDegradedArtifactDirective\(messages, options\)/);
  const arming = methodText("getWorkflowCompletionAuditOptions");
  assert.match(arming, /spentStageRerunRounds > STAGE_RERUN_FAILURE_LIMIT &&\s*!STAGE_RERUN_DEGRADE_ROUTES\[activeRunKind\]/);
  // The arming condition has three clauses beyond the budget: no degrade route, not an
  // operator-decision kind, and (when the counted failures carry call labels) the call
  // being armed is one that failed.
  assert.match(arming, /!STAGE_RERUN_OPERATOR_DECISION_KINDS\.has\(activeRunKind\) &&\s*stageRerunFailureLabelsAdmitStage\(spentStageRerunStageLabels, stageLabel\)/);
  assert.match(arming, /degradedArtifactDirectiveContext = \{\s*generationKind: activeRunKind,\s*failedRounds: spentStageRerunRounds,/);
  const predicate = functionText("stageRerunDegradedArtifactDirectiveArmed");
  assert.match(
    predicate,
    /spentStageRerunRounds > STAGE_RERUN_FAILURE_LIMIT && !STAGE_RERUN_DEGRADE_ROUTES\[kind\] &&\s*!STAGE_RERUN_OPERATOR_DECISION_KINDS\.has\(kind\) &&\s*stageRerunFailureLabelsAdmitStage\(options\.failedStageLabels, options\.stageLabel\)/,
    "the commit-side predicate carries the same budget, route, operator-decision, and call-label clauses as the arming site; at commit time no call label is named, so the kind-level clauses decide the record",
  );
  // The single reset site writes the record, then erases the count, then advances the epoch;
  // every commit path (finalize, manual-stage commit, applyManual* successes, the settle step
  // at the next run start, and the post-run continuation fallback) calls it.
  const reset = functionText("resetStageRerunFuseForCommittedKind");
  const recordAt = reset.indexOf("buildWorkflowDegradedArtifactRunRecord(");
  const resetAt = reset.indexOf("delete rounds[kind];");
  const epochAt = reset.indexOf("fuseEpochs[kind] = (fuseEpochs[kind] ?? 0) + 1;");
  assert.ok(recordAt >= 0 && resetAt > recordAt && epochAt > resetAt, "the record is written before the count it rests on is erased, and the epoch advances last");
  assert.match(reset, /stageRerunDegradedArtifactDirectiveArmed\(kind as ResearchWorkflowGenerationKind, failedRounds\)/);
  const commit = methodText("continueAutoResearchAfterGenerationRun");
  assert.match(commit, /resetStageRerunFuseForCommittedKind\(latestSavedSession, kind, runId\)/);
  assert.match(methodText("finalizeGenerationRunSession"), /resetStageRerunFuseForCommittedKind\(latestSession, latestGenerationRun\.kind, runId\)/);
  assert.match(methodText("finishManualStageArtifact"), /resetStageRerunFuseForCommittedKind\(session, options\.run\.kind, session\.workflow\.generationRun\.id\)/);
  assert.match(methodText("startBackgroundWorkflowGenerationRun"), /resetStageRerunFuseForCommittedKind\(session, effectiveKind, session\.workflow\.generationRun\.id\)/);
  assert.doesNotMatch(
    orchestratorText,
    /artifactJson\.degradedArtifact|artifactJson\["degradedArtifact"\]/,
    "the artifactJson is never marked by the engine",
  );
});

interface CommittedRunHarness {
  session: ResearchSession;
  saveCount: number;
  checkpointCalls: number;
  continueAfterRun(kind: ResearchWorkflowGenerationKind): Promise<void>;
}

function committedRunHarness(input: {
  kind: ResearchWorkflowGenerationKind;
  spentRounds: number;
  existingDegradedRuns?: ResearchWorkflowState["degradedArtifactRuns"];
}): CommittedRunHarness {
  const now = "2026-09-02T00:00:00.000Z";
  const session = {
    id: "session-committed-run",
    title: "Committed run degraded marker",
    createdAt: now,
    updatedAt: now,
    workspacePath: "C:\\temporary-workspace",
    autoResearchEnabled: false,
    externalDataAcquisitionEnabled: false,
    workflow: {
      stage: "program_generation_confirmation",
      ideas: [],
      ideaLedger: [],
      generationRun: {
        id: "run-1",
        kind: input.kind,
        status: "completed",
        participantModelIds: ["chair"],
        chairAiModelId: "chair",
        startedAt: now,
        updatedAt: now,
        finishedAt: now,
        lastProgressAt: now,
        timeoutSeconds: 1_800,
        summary: "completed",
        issues: [],
      },
      stageRerunFailures: { [input.kind]: input.spentRounds },
      stageRerunFuseResetEpochs: { [input.kind]: 3 },
      degradedArtifactRuns: input.existingDegradedRuns,
    },
    authors: [],
    documents: [],
    messages: [],
    activity: [],
    pendingWrites: [],
    pendingCommands: [],
    isolatedRuns: [],
  } as unknown as ResearchSession;
  const harness: CommittedRunHarness = {
    session,
    saveCount: 0,
    checkpointCalls: 0,
    continueAfterRun: async () => undefined,
  };
  const storage = {
    async getSession(sessionId: string) {
      assert.equal(sessionId, harness.session.id);
      return harness.session;
    },
    async saveSession(candidate: ResearchSession) {
      harness.saveCount += 1;
      harness.session = candidate;
      return candidate;
    },
    async loadSettings() {
      return { workspacePath: harness.session.workspacePath };
    },
  };
  const service = new OrchestratorService(storage as never, {} as never, {} as never, {} as never);
  Object.assign(service as unknown as Record<string, unknown>, {
    appendManualCheckpointAfterGenerationRun: async () => {
      harness.checkpointCalls += 1;
    },
  });
  const internal = service as unknown as {
    continueAutoResearchAfterGenerationRun(
      sessionId: string,
      runId: string,
      kind: ResearchWorkflowGenerationKind,
      models: never[],
      chairAiModelId?: string,
    ): Promise<void>;
  };
  harness.continueAfterRun = (kind) =>
    internal.continueAutoResearchAfterGenerationRun(harness.session.id, "run-1", kind, [], "chair");
  return harness;
}

test("a committed run past its budget is recorded on the workflow, deduplicated by run id, and persisted before the fuse resets", async () => {
  const harness = committedRunHarness({
    kind: "program",
    spentRounds: 2,
    existingDegradedRuns: [
      {
        generationKind: "program",
        runId: "run-1",
        failedRounds: 9,
        directive: "degraded_artifact",
        committedAt: "2026-01-01T00:00:00.000Z",
      },
      {
        generationKind: "derivation",
        runId: "run-0",
        failedRounds: 2,
        directive: "degraded_artifact",
        committedAt: "2026-01-01T00:00:00.000Z",
      },
    ],
  });
  await harness.continueAfterRun("program");
  assert.equal(harness.saveCount, 1, "the record rides the existing fuse-reset save");
  assert.equal(harness.checkpointCalls, 1, "manual mode still reaches its checkpoint");
  const runs = harness.session.workflow.degradedArtifactRuns ?? [];
  assert.equal(runs.length, 2, "the stale record for the same run id is replaced, other runs stay");
  assert.deepEqual(runs[0], {
    generationKind: "derivation",
    runId: "run-0",
    failedRounds: 2,
    directive: "degraded_artifact",
    committedAt: "2026-01-01T00:00:00.000Z",
  });
  assert.equal(runs[1]?.generationKind, "program");
  assert.equal(runs[1]?.runId, "run-1");
  assert.equal(runs[1]?.failedRounds, 2, "the failed rounds are the count the fuse is about to erase");
  assert.equal(runs[1]?.directive, "degraded_artifact");
  assert.match(runs[1]?.committedAt ?? "", /^\d{4}-\d{2}-\d{2}T/);
  assert.equal("program" in (harness.session.workflow.stageRerunFailures ?? {}), false, "the fuse is reset");
  assert.equal(harness.session.workflow.stageRerunFuseResetEpochs?.program, 4, "the reset epoch is bumped");
  assert.deepEqual(
    normalizeWorkflow(harness.session.workflow).degradedArtifactRuns,
    runs,
    "the persisted record survives the field-by-field rebuild",
  );
  // A second continuation of the same committed run finds the fuse already reset and
  // writes nothing more.
  await harness.continueAfterRun("program");
  assert.equal(harness.saveCount, 1);
  assert.equal((harness.session.workflow.degradedArtifactRuns ?? []).length, 2);
});

test("a committed run within its budget, or of a kind with a degrade route, resets the fuse without a degraded record", async () => {
  const withinBudget = committedRunHarness({ kind: "program", spentRounds: 1 });
  await withinBudget.continueAfterRun("program");
  assert.equal(withinBudget.saveCount, 1, "the fuse reset itself is still persisted");
  assert.equal(withinBudget.session.workflow.degradedArtifactRuns, undefined);
  assert.equal("program" in (withinBudget.session.workflow.stageRerunFailures ?? {}), false);

  const routed = committedRunHarness({ kind: "research_target_contract", spentRounds: 2 });
  await routed.continueAfterRun("research_target_contract");
  assert.equal(routed.saveCount, 1);
  assert.equal(routed.session.workflow.degradedArtifactRuns, undefined);
  assert.equal(
    "research_target_contract" in (routed.session.workflow.stageRerunFailures ?? {}),
    false,
  );
});
