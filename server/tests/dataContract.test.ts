import assert from "node:assert/strict";
import test from "node:test";
import {
  DATA_CONTRACT_MESSAGES,
  resolveDataIntakeSourceAuthorityRequirements,
  validateDataContractArtifactJson,
} from "../src/services/dataContract.js";
import {
  collectDataIntakeRoutingStructureIssues,
  collectDataIntakeRevalidationStructureIssues,
  isAcceptedCanonicalRepairSourceReviewStatus,
  OrchestratorService,
  resolveDataContractCaveatedForwardStage,
  resolveDataContractNextGenerationStage,
} from "../src/services/orchestrator.js";
import { normalizeWorkflow } from "../src/services/storage.js";
import type {
  ResearchDataIntakeValidationArtifact,
  ResearchDataNeedCheckArtifact,
  ResearchRepairPacket,
  ResearchRepairReceipt,
  ResearchSession,
  ResearchWorkflowState,
} from "../src/types.js";

function makeDataNeedCheck(): ResearchDataNeedCheckArtifact {
  return {
    id: "data-need-1",
    createdAt: "2026-01-01T00:00:00.000Z",
    selectedIdeaId: "idea-1",
    selectedIdeaTitle: "Generic journal-level project",
    overallStatus: "needs_extraction_before_derivation",
    summary: "One source input is available and one scholarly authority must be acquired.",
    inputs: [
      {
        id: "D1",
        label: "Source-defined quantity",
        purpose: "Fixes one declared input used by the accepted claim.",
        requiredForClaimIds: ["C1"],
        requiredEvidenceIds: ["E-SOURCE"],
        role: "load_bearing",
        inputKind: "source_material",
        provenanceClass: "source_explicit",
        expectedFields: ["value", "unit", "source location"],
        sourceCandidates: ["The submitted source package."],
        status: "available",
        extractionRoute: "Read the exact source artifact.",
        validationCheck: "Check the source locator and convention.",
        fallbackIfMissing: "Return to Research Contract.",
      },
      {
        id: "D2",
        label: "Public scholarly authority",
        purpose: "Supports the interpretation boundary of the accepted claim.",
        requiredForClaimIds: ["C1"],
        requiredEvidenceIds: ["E-LITERATURE"],
        role: "supporting",
        inputKind: "literature_evidence",
        provenanceClass: "external",
        expectedFields: ["stable identifier", "full-text locator"],
        sourceCandidates: ["A public scholarly record."],
        status: "requires_api_acquisition",
        extractionRoute: "Retrieve the public full text and exact locator.",
        validationCheck: "Verify stable identity and the cited passage.",
        fallbackIfMissing: "Keep the obligation unresolved and route API repair.",
      },
    ],
    availableEvidenceIds: [],
    downstreamGeneratedEvidenceIds: ["E-DERIVATION", "E-PROGRAM", "E-REVIEW"],
    blockers: [],
    userDataTemplate: [],
    recommendedNextStage: "Data Contract",
    repairRoutes: [],
  };
}

function makeRequirement(
  input: ResearchDataNeedCheckArtifact["inputs"][number],
): Record<string, unknown> {
  return {
    dataNeedId: input.id,
    purpose: input.purpose,
    requiredForClaimIds: input.requiredForClaimIds,
    requiredEvidenceIds: input.requiredEvidenceIds,
    role: input.role,
    inputKind: input.inputKind,
    provenanceClass: input.provenanceClass,
    status: input.status,
    requiredFields: input.expectedFields,
    unitsAndNormalization: "Use the exact convention declared by the accepted authority.",
    uncertaintyRequirement: "Preserve any stated uncertainty and record when none is supplied.",
    acceptedSources: input.sourceCandidates,
    rejectedSubstitutes: [],
    validationChecks: [input.validationCheck],
    authorityDependencies: [],
    materializationStage: input.status === "available"
      ? "Data Contract"
      : "Data Auto Acquisition",
    materializationRoute: input.extractionRoute,
    missingAction: input.fallbackIfMissing,
  };
}

function makeValidArtifact(): Record<string, unknown> {
  const dataNeedCheck = makeDataNeedCheck();
  return {
    id: "data-contract-1",
    selectedIdeaId: "idea-1",
    selectedIdeaTitle: "Generic journal-level project",
    sourceDataNeedCheckId: dataNeedCheck.id,
    status: "needs_materialization",
    requirements: dataNeedCheck.inputs.map(makeRequirement),
    downstreamGeneratedEvidenceIds: dataNeedCheck.downstreamGeneratedEvidenceIds,
    csvPolicy: {
      generateCsv: false,
      reason: "Neither current input is an API-materialized simple numeric table.",
      columns: [],
    },
    simpleNumericCsvRows: [],
    issues: [],
    nextStage: "Data Auto Acquisition",
  };
}

test("a complete Data Contract preserves every current D-ID and future evidence identity", () => {
  assert.deepEqual(
    validateDataContractArtifactJson(makeValidArtifact(), makeDataNeedCheck(), "idea-1"),
    [],
  );
});

test("the validator rejects altered or incomplete upstream identities without judging the science", () => {
  const artifact = makeValidArtifact();
  const requirements = artifact.requirements as Array<Record<string, unknown>>;
  requirements[0].purpose = "A different purpose.";
  requirements[0].role = "optional";
  requirements[0].status = "missing";
  requirements[0].requiredForClaimIds = ["C-OTHER"];
  requirements[0].requiredEvidenceIds = ["E-OTHER"];
  requirements.push({ ...requirements[1] });

  const dataNeedCheck = makeDataNeedCheck();
  const upstream = dataNeedCheck.inputs[0];
  const issues = validateDataContractArtifactJson(
    artifact,
    dataNeedCheck,
    "idea-1",
  );
  assert.ok(issues.includes(
    DATA_CONTRACT_MESSAGES.requirementFieldMustPreserveUpstream("requirements[0]", "purpose", upstream.purpose),
  ));
  assert.ok(issues.includes(
    DATA_CONTRACT_MESSAGES.requirementFieldMustPreserveUpstream("requirements[0]", "role", upstream.role),
  ));
  assert.ok(issues.includes(
    DATA_CONTRACT_MESSAGES.requirementFieldMustPreserveUpstream("requirements[0]", "status", upstream.status),
  ));
  assert.ok(issues.includes(DATA_CONTRACT_MESSAGES.requirementClaimIdsMustPreserveSet("requirements[0]")));
  assert.ok(issues.includes(DATA_CONTRACT_MESSAGES.requirementEvidenceIdsMustPreserveSet("requirements[0]")));
  assert.ok(issues.includes(DATA_CONTRACT_MESSAGES.requirementsDuplicateDataNeedId("D2")));
  assert.ok(issues.includes(DATA_CONTRACT_MESSAGES.requirementsMustCoverEveryDataNeedId));
});

test("the validator preserves the complete upstream materialization contract while allowing additive refinements", () => {
  const artifact = makeValidArtifact();
  const requirements = artifact.requirements as Array<Record<string, unknown>>;
  requirements[0].requiredFields = ["replacement field"];
  requirements[0].acceptedSources = ["replacement source"];
  requirements[0].validationChecks = ["replacement validation"];
  requirements[0].materializationRoute = "A rewritten route.";
  requirements[0].missingAction = "A rewritten fallback.";

  const dataNeedCheck = makeDataNeedCheck();
  const upstream = dataNeedCheck.inputs[0];
  const issues = validateDataContractArtifactJson(artifact, dataNeedCheck, "idea-1");
  assert.ok(issues.includes(
    DATA_CONTRACT_MESSAGES.requirementArrayMustIncludeUpstreamEntries(
      "requirements[0]",
      "requiredFields",
      "expectedFields",
    ),
  ));
  assert.ok(issues.includes(
    DATA_CONTRACT_MESSAGES.requirementArrayMustIncludeUpstreamEntries(
      "requirements[0]",
      "acceptedSources",
      "sourceCandidates",
    ),
  ));
  assert.ok(issues.includes(
    DATA_CONTRACT_MESSAGES.requirementArrayMustIncludeUpstreamEntries(
      "requirements[0]",
      "validationChecks",
      "validationCheck",
    ),
  ));
  assert.ok(issues.includes(
    DATA_CONTRACT_MESSAGES.requirementFieldMustPreserveUpstream(
      "requirements[0]",
      "materializationRoute",
      upstream.extractionRoute,
    ),
  ));
  assert.ok(issues.includes(
    DATA_CONTRACT_MESSAGES.requirementFieldMustPreserveUpstream(
      "requirements[0]",
      "missingAction",
      upstream.fallbackIfMissing,
    ),
  ));

  const additiveArtifact = makeValidArtifact();
  const additiveRequirement = (additiveArtifact.requirements as Array<Record<string, unknown>>)[0];
  additiveRequirement.requiredFields = [...upstream.expectedFields, "additional contract field"];
  additiveRequirement.acceptedSources = [...upstream.sourceCandidates, "additional accepted source"];
  additiveRequirement.validationChecks = [upstream.validationCheck, "additional validation check"];
  assert.deepEqual(
    validateDataContractArtifactJson(additiveArtifact, dataNeedCheck, "idea-1"),
    [],
  );
});

test("Data Contract authority dependencies are required, enum-bounded, and unique", () => {
  const missingArtifact = makeValidArtifact();
  delete (missingArtifact.requirements as Array<Record<string, unknown>>)[0].authorityDependencies;
  assert.ok(validateDataContractArtifactJson(missingArtifact, makeDataNeedCheck(), "idea-1").includes(
    DATA_CONTRACT_MESSAGES.arrayRequired("requirements[0].authorityDependencies"),
  ));

  const invalidArtifact = makeValidArtifact();
  (invalidArtifact.requirements as Array<Record<string, unknown>>)[0].authorityDependencies = [
    "source mapping",
    { artifactKind: "source_manifest", use: "source_variable_mapping" },
    { artifactKind: "source_formula_ledger", use: "general_context" },
  ];
  const invalidIssues = validateDataContractArtifactJson(invalidArtifact, makeDataNeedCheck(), "idea-1");
  assert.ok(invalidIssues.includes(
    DATA_CONTRACT_MESSAGES.authorityDependencyMustBeObject("requirements[0]", 0),
  ));
  assert.ok(invalidIssues.includes(
    DATA_CONTRACT_MESSAGES.authorityDependencyArtifactKindUnsupported(
      "requirements[0]",
      1,
      "source_manifest",
    ),
  ));
  assert.ok(invalidIssues.includes(
    DATA_CONTRACT_MESSAGES.authorityDependencyUseUnsupported(
      "requirements[0]",
      2,
      "general_context",
    ),
  ));

  const duplicateArtifact = makeValidArtifact();
  (duplicateArtifact.requirements as Array<Record<string, unknown>>)[1].authorityDependencies = [
    { artifactKind: "source_formula_ledger", use: "source_variable_mapping" },
    { artifactKind: "source_formula_ledger", use: "source_variable_mapping" },
  ];
  assert.ok(validateDataContractArtifactJson(duplicateArtifact, makeDataNeedCheck(), "idea-1").includes(
    DATA_CONTRACT_MESSAGES.authorityDependencyDuplicate(
      "requirements[1]",
      "source_formula_ledger",
      "source_variable_mapping",
    ),
  ));
});

test("Data Intake source authorities use structured markers rather than mapping prose", () => {
  const dataNeedCheck = makeDataNeedCheck();
  dataNeedCheck.inputs = [{
    ...dataNeedCheck.inputs[1],
    inputKind: "theory_authority",
    purpose: "Map the external density convention to the source variables.",
    extractionRoute: "Inspect the full text and establish the source-variable mapping.",
  }];
  const unmarkedContract = {
    requirements: [{
      dataNeedId: "D2",
      purpose: "This prose also says mapping, but carries no authority marker.",
      authorityDependencies: [],
    }],
  };
  assert.deepEqual(
    resolveDataIntakeSourceAuthorityRequirements(dataNeedCheck, unmarkedContract),
    {
      needsSourceManifest: false,
      needsSourceFormulaLedger: false,
      sourceVariableMappingDataNeedIds: [],
    },
  );

  const markedContract = structuredClone(unmarkedContract);
  markedContract.requirements[0].authorityDependencies = [
    { artifactKind: "source_formula_ledger", use: "source_variable_mapping" },
  ];
  assert.deepEqual(
    resolveDataIntakeSourceAuthorityRequirements(dataNeedCheck, markedContract),
    {
      needsSourceManifest: false,
      needsSourceFormulaLedger: true,
      sourceVariableMappingDataNeedIds: ["D2"],
    },
  );
});

test("source-bound Data Intake requirements retain both source authorities", () => {
  const dataNeedCheck = makeDataNeedCheck();
  dataNeedCheck.inputs = [dataNeedCheck.inputs[0]];
  assert.deepEqual(
    resolveDataIntakeSourceAuthorityRequirements(dataNeedCheck, {
      requirements: [{ dataNeedId: "D1", authorityDependencies: [] }],
    }),
    {
      needsSourceManifest: true,
      needsSourceFormulaLedger: true,
      sourceVariableMappingDataNeedIds: [],
    },
  );
});

test("downstream-generated evidence remains separate from acquisition requirements", () => {
  const artifact = makeValidArtifact();
  artifact.downstreamGeneratedEvidenceIds = ["E-DERIVATION", "E-PROGRAM"];

  const issues = validateDataContractArtifactJson(
    artifact,
    makeDataNeedCheck(),
    "idea-1",
  );
  assert.ok(issues.includes(DATA_CONTRACT_MESSAGES.downstreamGeneratedEvidenceIdsMustPreserveSet));
});

test("CSV rows are accepted only for already materialized simple numerical inputs", () => {
  const artifact = makeValidArtifact();
  artifact.csvPolicy = {
    generateCsv: true,
    reason: "Serialize an API-authored row.",
    columns: ["data_need_id", "value"],
  };
  artifact.simpleNumericCsvRows = [{ data_need_id: "D2", value: "1.0" }];

  const dataNeedCheck = makeDataNeedCheck();
  const upstream = dataNeedCheck.inputs[1];
  const issues = validateDataContractArtifactJson(
    artifact,
    dataNeedCheck,
    "idea-1",
  );
  assert.ok(issues.includes(
    DATA_CONTRACT_MESSAGES.csvRowIncompatibleInputKind(0, upstream.inputKind, upstream.id),
  ));
  assert.ok(issues.includes(
    DATA_CONTRACT_MESSAGES.csvRowNotYetAcquired(0, upstream.id, upstream.status),
  ));
});

test("a blocked Data Contract may route to either owning upstream authority", () => {
  const dataNeedRepair = makeValidArtifact();
  dataNeedRepair.status = "blocked";
  dataNeedRepair.nextStage = "Data-Need Check";
  dataNeedRepair.issues = ["The inherited D-ID claim/evidence binding is inconsistent."];
  assert.deepEqual(
    validateDataContractArtifactJson(dataNeedRepair, makeDataNeedCheck(), "idea-1"),
    [],
  );

  const researchContractRepair = makeValidArtifact();
  researchContractRepair.status = "blocked";
  researchContractRepair.nextStage = "Research Contract";
  researchContractRepair.issues = ["The upstream claim boundary must change."];
  assert.deepEqual(
    validateDataContractArtifactJson(researchContractRepair, makeDataNeedCheck(), "idea-1"),
    [],
  );
});

test("a replacement Data Contract cannot skip revalidation while current D-IDs remain", () => {
  const dataNeedCheck = makeDataNeedCheck();
  dataNeedCheck.overallStatus = "ready_for_derivation_plan";
  dataNeedCheck.inputs = dataNeedCheck.inputs.map((input) => ({
    ...input,
    status: input.id === "D1" ? "available" : "deferred",
  }));
  const artifact = makeValidArtifact();
  artifact.status = "no_data_handoff_required";
  artifact.nextStage = "Derivation Plan";
  artifact.requirements = dataNeedCheck.inputs.map(makeRequirement);

  const issues = validateDataContractArtifactJson(artifact, dataNeedCheck, "idea-1");
  assert.ok(issues.includes(DATA_CONTRACT_MESSAGES.noDataHandoffRequiresExplicitUpstreamSkip));
});

test("an explicit empty Data-Need handoff may still advance directly to Derivation Plan", () => {
  const dataNeedCheck = makeDataNeedCheck();
  dataNeedCheck.overallStatus = "ready_for_derivation_plan_no_data_handoff";
  dataNeedCheck.inputs = [];
  const artifact = makeValidArtifact();
  artifact.status = "no_data_handoff_required";
  artifact.nextStage = "Derivation Plan";
  artifact.requirements = [];

  assert.deepEqual(validateDataContractArtifactJson(artifact, dataNeedCheck, "idea-1"), []);
});

test("ready_for_intake cannot bypass mode-permitted or scholarly materialization", () => {
  const scholarlyNeed = makeDataNeedCheck();
  const scholarlyArtifact = makeValidArtifact();
  scholarlyArtifact.status = "ready_for_intake";
  scholarlyArtifact.nextStage = "Data Intake Validation";
  const scholarlyIssues = validateDataContractArtifactJson(
    scholarlyArtifact,
    scholarlyNeed,
    "idea-1",
    { externalDataAcquisitionEnabled: false },
  );
  assert.ok(scholarlyIssues.includes(DATA_CONTRACT_MESSAGES.readyForIntakeCannotSkipMaterialization));

  const externalNeed = makeDataNeedCheck();
  externalNeed.inputs[1] = {
    ...externalNeed.inputs[1],
    inputKind: "numerical_data",
  };
  const externalArtifact = makeValidArtifact();
  externalArtifact.status = "ready_for_intake";
  externalArtifact.nextStage = "Data Intake Validation";
  externalArtifact.requirements = externalNeed.inputs.map(makeRequirement);
  const externalIssues = validateDataContractArtifactJson(
    externalArtifact,
    externalNeed,
    "idea-1",
    { externalDataAcquisitionEnabled: true },
  );
  assert.ok(externalIssues.includes(DATA_CONTRACT_MESSAGES.readyForIntakeCannotSkipMaterialization));

  const settledNeed = makeDataNeedCheck();
  settledNeed.inputs = settledNeed.inputs.map((input) => ({
    ...input,
    status: input.id === "D1" ? "available" : "deferred",
  }));
  const settledArtifact = makeValidArtifact();
  settledArtifact.status = "ready_for_intake";
  settledArtifact.nextStage = "Data Intake Validation";
  settledArtifact.requirements = settledNeed.inputs.map(makeRequirement);
  assert.deepEqual(
    validateDataContractArtifactJson(
      settledArtifact,
      settledNeed,
      "idea-1",
      { externalDataAcquisitionEnabled: true },
    ),
    [],
  );
});

function makeDataContractRoutingSession(autoResearchEnabled = false): ResearchSession {
  const now = new Date().toISOString();
  return {
    schemaVersion: "autophysicist-research-session-v1",
    id: "session-data-contract-route",
    title: "Data Contract route test",
    createdAt: now,
    updatedAt: now,
    workspacePath: "C:\\temporary-workspace",
    autoResearchEnabled,
    externalDataAcquisitionEnabled: true,
    workflow: {
      stage: "data_contract",
      topicPrompt: "Generic topic",
      topicSummary: "Generic topic summary",
      topicNotes: [],
      documentSummary: "Generic source summary",
      ideas: [{ id: "idea-1", title: "Generic journal-level project" }],
      selectedIdeaId: "idea-1",
      ideaLedger: [],
      plans: [],
      derivations: [],
      dataArtifacts: [],
      programPlans: [],
      programs: [],
      papers: [],
      literatureReferences: [],
      literatureCitationPlan: [],
      literatureSurveyRound: 0,
      claimEvidenceContract: {
        id: "claim-evidence-1",
        allowedClaims: [],
        forbiddenClaims: [],
        evidenceRequirements: [],
      },
      dataNeedCheck: makeDataNeedCheck(),
      dataNeedCheckPath: "data-need-check.pdf",
      dataNeedCheckJsonPath: "data-need-check.json",
      dataContractPath: "data-contract.pdf",
      dataContractJsonPath: "data-contract.json",
    },
    authors: [],
    documents: [],
    messages: [],
    pendingWrites: [],
    pendingCommands: [],
    isolatedRuns: [],
    activity: [],
    workflowRevision: 1,
  } as ResearchSession;
}

function attachRouteTestStorage(internal: { storage: unknown }, session: ResearchSession): void {
  internal.storage = {
    async getSession(): Promise<ResearchSession> {
      return session;
    },
    async saveSession(saved: ResearchSession): Promise<ResearchSession> {
      return saved;
    },
    appendMessage(saved: ResearchSession, message: Record<string, unknown>): void {
      saved.messages.push({
        id: `message-${saved.messages.length + 1}`,
        createdAt: new Date().toISOString(),
        ...message,
      } as ResearchSession["messages"][number]);
    },
    logMessageActivity(): void {},
    retitleFromFirstUserMessage(): void {},
  };
}

test("runtime routing honors a blocked Data Contract before Data-Need acquisition flags", () => {
  const session = makeDataContractRoutingSession();
  assert.equal(resolveDataContractNextGenerationStage(session), "data_auto_acquisition");
  assert.equal(
    resolveDataContractNextGenerationStage(session, {
      status: "blocked",
      nextStage: "Data-Need Check",
    }),
    "data_need_check",
  );
  assert.equal(
    resolveDataContractNextGenerationStage(session, {
      status: "blocked",
      nextStage: "Research Contract",
    }),
    "research_target_contract",
  );
});

test("runtime routing fail-closes a stale ready_for_intake contract to required materialization", () => {
  const session = makeDataContractRoutingSession();
  assert.equal(
    resolveDataContractNextGenerationStage(session, {
      status: "ready_for_intake",
      nextStage: "Data Intake Validation",
    }),
    "data_auto_acquisition",
  );

  session.workflow.dataNeedCheck = {
    ...makeDataNeedCheck(),
    inputs: makeDataNeedCheck().inputs.map((input) => ({
      ...input,
      status: input.id === "D1" ? "available" : "deferred",
    })),
  };
  assert.equal(
    resolveDataContractNextGenerationStage(session, {
      status: "ready_for_intake",
      nextStage: "Data Intake Validation",
    }),
    "data_intake_validation",
  );
});

test("runtime routing fails closed to Data Intake when a populated contract tries to skip revalidation", () => {
  const session = makeDataContractRoutingSession();
  session.workflow.dataNeedCheck = {
    ...makeDataNeedCheck(),
    overallStatus: "ready_for_derivation_plan",
    inputs: makeDataNeedCheck().inputs.map((input) => ({
      ...input,
      status: input.id === "D1" ? "available" : "deferred",
    })),
  };
  assert.equal(
    resolveDataContractNextGenerationStage(session, {
      status: "no_data_handoff_required",
      nextStage: "Derivation Plan",
    }),
    "data_intake_validation",
  );

  session.workflow.dataNeedCheck = {
    ...session.workflow.dataNeedCheck,
    overallStatus: "ready_for_derivation_plan_no_data_handoff",
    inputs: [],
  };
  assert.equal(
    resolveDataContractNextGenerationStage(session, {
      status: "no_data_handoff_required",
      nextStage: "Derivation Plan",
    }),
    "plan",
  );
});

test("caveated Data Contract forwarding follows the current Data-Need handoff rather than the blocked route", () => {
  const acquisitionSession = makeDataContractRoutingSession();
  assert.equal(resolveDataContractCaveatedForwardStage(acquisitionSession), "data_auto_acquisition");

  const noHandoffSession = makeDataContractRoutingSession();
  noHandoffSession.workflow.dataNeedCheck = {
    ...makeDataNeedCheck(),
    overallStatus: "ready_for_derivation_plan_no_data_handoff",
    inputs: [],
  };
  assert.equal(resolveDataContractCaveatedForwardStage(noHandoffSession), "plan_selection");
});

test("a repaired Data Contract closes canonical lineage only for one of its three accepted statuses", () => {
  for (const status of [
    "ready_for_intake",
    "needs_materialization",
    "no_data_handoff_required",
  ]) {
    assert.equal(isAcceptedCanonicalRepairSourceReviewStatus("data_contract", status), true);
  }
  assert.equal(isAcceptedCanonicalRepairSourceReviewStatus("data_contract", "blocked"), false);
  assert.equal(isAcceptedCanonicalRepairSourceReviewStatus("data_intake_validation", "needs_materialization"), false);
});

test("Data Contract source revalidation closes a recorded repair receipt on accepted status but not while blocked", async () => {
  const session = makeDataContractRoutingSession();
  const packet: ResearchRepairPacket = {
    schemaVersion: "autophysicist-repair-packet-v1",
    repairId: "data-contract-repair-1",
    sourceGateId: "data_contract",
    sourceGateLabel: "Data Contract",
    targetRoute: "Data-Need Check",
    targetStage: "data_need_check",
    mode: "automatic",
    attempt: 1,
    maxAttempts: 1,
    summary: "Repair the D-ID map.",
    issues: [{ id: "issue-1", text: "D-ID map is inconsistent." }],
    verdictArtifacts: [],
    packetSha256: "a".repeat(64),
    status: "receipt_recorded",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:01:00.000Z",
  };
  const receipt: ResearchRepairReceipt = {
    schemaVersion: "autophysicist-repair-receipt-v1",
    repairId: packet.repairId,
    reviewedPacketSha256: packet.packetSha256,
    reviewedVerdictHashes: [],
    addressedIssueIds: ["issue-1"],
    unresolvedIssueIds: [],
    revisedArtifactIds: ["data-need-check.json"],
    effectiveChangeStatus: "changed",
    revisionEvidence: [],
    stageLabel: "Data-Need Check",
    createdAt: "2026-01-01T00:01:00.000Z",
  };
  session.workflow.activeRepairPacket = packet;
  session.workflow.activeRepairReceipt = receipt;
  let closeCount = 0;
  const internal = Object.create(OrchestratorService.prototype) as {
    closeCanonicalRepairAfterPassedReview(
      session: ResearchSession,
      stageLabel: string,
      completion: string,
    ): Promise<void>;
    closeCanonicalRepairPacket(session: ResearchSession, sourceGateId: string): Promise<void>;
  };
  internal.closeCanonicalRepairPacket = async (_started, sourceGateId) => {
    assert.equal(sourceGateId, "data_contract");
    closeCount += 1;
  };

  await internal.closeCanonicalRepairAfterPassedReview(
    session,
    "Data Contract",
    JSON.stringify({ artifactJson: { status: "needs_materialization" } }),
  );
  assert.equal(closeCount, 1);

  await internal.closeCanonicalRepairAfterPassedReview(
    session,
    "Data Contract",
    JSON.stringify({ artifactJson: { status: "blocked" } }),
  );
  assert.equal(closeCount, 1);
});

test("the shared transition fails closed when the accepted Data Contract JSON is unreadable", async () => {
  const session = makeDataContractRoutingSession();
  session.workflow.dataContractJsonPath = "missing-data-contract.json";
  const internal = Object.create(OrchestratorService.prototype) as {
    continueFromDataContractRoutingDecision(
      session: ResearchSession,
      models: never[],
      chairAiModelId: string,
    ): Promise<ResearchSession>;
  };
  await assert.rejects(
    internal.continueFromDataContractRoutingDecision(session, [], "chair"),
    /missing or unreadable.*refusing to infer a downstream route/i,
  );
});

test("the shared Data Contract transition clears stale handoff state and regenerates Data-Need Check", async () => {
  const session = makeDataContractRoutingSession();
  let retriedStage = "";
  let activatedRepairRoute = "";
  const internal = Object.create(OrchestratorService.prototype) as {
    storage: unknown;
    continueFromDataContractRoutingDecision(
      session: ResearchSession,
      models: never[],
      chairAiModelId: string,
      dataContract: Record<string, unknown>,
    ): Promise<ResearchSession>;
    retryWorkflowStage(session: ResearchSession): Promise<ResearchSession>;
    activateCanonicalRepairPacket(
      session: ResearchSession,
      input: Record<string, unknown>,
    ): Promise<Record<string, unknown>>;
  };
  attachRouteTestStorage(internal, session);
  internal.activateCanonicalRepairPacket = async (_started, input) => {
    activatedRepairRoute = String(input.targetRoute ?? "");
    return input;
  };
  internal.retryWorkflowStage = async (started) => {
    retriedStage = started.workflow.stage;
    return started;
  };

  await internal.continueFromDataContractRoutingDecision(session, [], "chair", {
    status: "blocked",
    nextStage: "Data-Need Check",
    issues: ["D5 carries a claim outside its E8 authority; D6-D9 mix E8 and E9."],
  });

  assert.equal(retriedStage, "data_need_check");
  assert.equal(activatedRepairRoute, "Data-Need Check");
  assert.equal(session.workflow.stage, "data_need_check");
  assert.equal(session.workflow.dataNeedCheck, undefined);
  assert.equal(session.workflow.dataNeedCheckJsonPath, undefined);
  assert.equal(session.workflow.dataContractJsonPath, undefined);
  assert.match(session.workflow.scientificRepairContext ?? "", /D5 carries a claim/);
  assert.match(session.messages.at(-1)?.content ?? "", /API Validation Repair Route Activated/);
});

test("the shared Data Contract transition preserves blocked routing to Research Contract", async () => {
  const session = makeDataContractRoutingSession();
  let retriedStage = "";
  let activatedRepairRoute = "";
  const internal = Object.create(OrchestratorService.prototype) as {
    storage: unknown;
    continueFromDataContractRoutingDecision(
      session: ResearchSession,
      models: never[],
      chairAiModelId: string,
      dataContract: Record<string, unknown>,
    ): Promise<ResearchSession>;
    retryWorkflowStage(session: ResearchSession): Promise<ResearchSession>;
    activateCanonicalRepairPacket(
      session: ResearchSession,
      input: Record<string, unknown>,
    ): Promise<Record<string, unknown>>;
  };
  attachRouteTestStorage(internal, session);
  internal.activateCanonicalRepairPacket = async (_started, input) => {
    activatedRepairRoute = String(input.targetRoute ?? "");
    return input;
  };
  internal.retryWorkflowStage = async (started) => {
    retriedStage = started.workflow.stage;
    return started;
  };

  await internal.continueFromDataContractRoutingDecision(session, [], "chair", {
    status: "blocked",
    nextStage: "Research Contract",
    issues: ["The accepted claim boundary must change."],
  });

  assert.equal(retriedStage, "idea_selected");
  assert.equal(activatedRepairRoute, "Research Target Contract");
  assert.equal(session.workflow.stage, "idea_selected");
  assert.equal(session.workflow.dataNeedCheck, undefined);
  assert.match(session.workflow.researchTargetRepairContext ?? "", /claim boundary must change/);
});

test("an exhausted blocked Data Contract stays non-passing and exposes the standard manual 1/2 decision", async () => {
  const session = makeDataContractRoutingSession(false);
  session.workflow.validationGateRepairRounds = { data_contract: 1 };
  let launched = false;
  let activated = false;
  const internal = Object.create(OrchestratorService.prototype) as {
    storage: unknown;
    continueFromDataContractRoutingDecision(
      session: ResearchSession,
      models: never[],
      chairAiModelId: string,
      dataContract: Record<string, unknown>,
    ): Promise<ResearchSession>;
    startBackgroundWorkflowGenerationRun(): Promise<ResearchSession>;
    activateCanonicalRepairPacket(): Promise<Record<string, unknown>>;
  };
  attachRouteTestStorage(internal, session);
  internal.startBackgroundWorkflowGenerationRun = async () => {
    launched = true;
    return session;
  };
  internal.activateCanonicalRepairPacket = async () => {
    activated = true;
    return {};
  };

  const result = await internal.continueFromDataContractRoutingDecision(session, [], "chair", {
    status: "blocked",
    nextStage: "Data-Need Check",
    issues: ["D6-D9 still mix the E8 and E9 authority bindings."],
  });

  assert.equal(launched, false);
  assert.equal(activated, false);
  assert.equal(result.workflow.stage, "data_contract");
  assert.ok(result.workflow.dataNeedCheck);
  assert.equal(result.workflow.dataContractJsonPath, "data-contract.json");
  assert.equal(result.workflow.pendingValidationGateDecision?.gateId, "data_contract");
  assert.equal(result.workflow.pendingValidationGateDecision?.automaticRepairRounds, 1);
  assert.equal(result.workflow.pendingValidationGateDecision?.recommendedRoute, "Data-Need Check");
  assert.match(result.messages.at(-1)?.content ?? "", /Automatic repair budget: 1\/1/);
  assert.match(result.messages.at(-1)?.content ?? "", /reply \\texttt\{1\} or \\texttt\{continue\}/);
  assert.match(result.messages.at(-1)?.content ?? "", /Reply \\texttt\{2\} or \\texttt\{rerun\}/);
});

test("Data Contract gate budget and operator decision survive workflow normalization", () => {
  const session = makeDataContractRoutingSession(false);
  session.workflow.validationGateRepairRounds = { data_contract: 1 };
  session.workflow.continuedValidationGateIds = ["data_contract"];
  session.workflow.pendingValidationGateDecision = {
    gateId: "data_contract",
    gateLabel: "Data Contract",
    recommendedRoute: "Data-Need Check",
    continueStage: "data_auto_acquisition",
    summary: "The Data Contract remains blocked.",
    issues: ["D-ID mapping remains unresolved."],
    automaticRepairRounds: 1,
    maxAutomaticRepairRounds: 1,
    createdAt: "2026-01-01T00:00:00.000Z",
  };

  const normalized = normalizeWorkflow(session.workflow);
  assert.equal(normalized.validationGateRepairRounds?.data_contract, 1);
  assert.deepEqual(normalized.continuedValidationGateIds, ["data_contract"]);
  assert.equal(normalized.pendingValidationGateDecision?.gateId, "data_contract");
});

test("Auto Research caveated-forwards an exhausted blocked Data Contract without another upstream loop", async () => {
  const session = makeDataContractRoutingSession(true);
  session.workflow.validationGateRepairRounds = { data_contract: 1 };
  let retriedStage = "";
  let activated = false;
  const internal = Object.create(OrchestratorService.prototype) as {
    storage: unknown;
    continueFromDataContractRoutingDecision(
      session: ResearchSession,
      models: never[],
      chairAiModelId: string,
      dataContract: Record<string, unknown>,
    ): Promise<ResearchSession>;
    retryWorkflowStage(session: ResearchSession): Promise<ResearchSession>;
    activateCanonicalRepairPacket(): Promise<Record<string, unknown>>;
  };
  attachRouteTestStorage(internal, session);
  internal.retryWorkflowStage = async (started) => {
    retriedStage = started.workflow.stage;
    return started;
  };
  internal.activateCanonicalRepairPacket = async () => {
    activated = true;
    return {};
  };

  const result = await internal.continueFromDataContractRoutingDecision(session, [], "chair", {
    status: "blocked",
    nextStage: "Data-Need Check",
    issues: ["D6-D9 still mix the E8 and E9 authority bindings."],
  });

  assert.equal(activated, false);
  assert.equal(retriedStage, "data_auto_acquisition");
  assert.equal(result.workflow.stage, "data_auto_acquisition");
  assert.equal(result.workflow.validationGateRepairRounds?.data_contract, 1);
  assert.equal(result.workflow.pendingValidationGateDecision, undefined);
  assert.ok(result.workflow.continuedValidationGateIds?.includes("data_contract"));
  assert.ok(result.workflow.dataNeedCheck);
  assert.equal(result.workflow.dataContractJsonPath, "data-contract.json");
  assert.match(result.workflow.carriedCaveats?.at(-1) ?? "", /status=blocked/);
  assert.match(result.workflow.carriedCaveats?.at(-1) ?? "", /D6-D9 still mix/);
  assert.match(result.workflow.carriedCaveats?.at(-1) ?? "", /data-contract\.json/);
});

test("manual 2 executes one extra upstream repair without resetting the Data Contract 1/1 budget", async () => {
  const session = makeDataContractRoutingSession(false);
  session.workflow.validationGateRepairRounds = { data_contract: 1 };
  let activatedMode = "";
  let activatedRoute = "";
  let retriedStage = "";
  const internal = Object.create(OrchestratorService.prototype) as {
    storage: unknown;
    continueFromDataContractRoutingDecision(
      session: ResearchSession,
      models: never[],
      chairAiModelId: string,
      dataContract: Record<string, unknown>,
      exhaustedDecisionAction: "continue" | "rerun",
    ): Promise<ResearchSession>;
    activateCanonicalRepairPacket(
      session: ResearchSession,
      input: Record<string, unknown>,
    ): Promise<Record<string, unknown>>;
    retryWorkflowStage(session: ResearchSession): Promise<ResearchSession>;
  };
  attachRouteTestStorage(internal, session);
  internal.activateCanonicalRepairPacket = async (_started, input) => {
    activatedMode = String(input.mode ?? "");
    activatedRoute = String(input.targetRoute ?? "");
    return input;
  };
  internal.retryWorkflowStage = async (started) => {
    retriedStage = started.workflow.stage;
    return started;
  };

  const result = await internal.continueFromDataContractRoutingDecision(
    session,
    [],
    "chair",
    {
      status: "blocked",
      nextStage: "Data-Need Check",
      issues: ["D5 still carries the wrong claim map."],
    },
    "rerun",
  );

  assert.equal(activatedMode, "manual");
  assert.equal(activatedRoute, "Data-Need Check");
  assert.equal(retriedStage, "data_need_check");
  assert.equal(result.workflow.stage, "data_need_check");
  assert.equal(result.workflow.validationGateRepairRounds?.data_contract, 1);
  assert.equal(result.workflow.pendingValidationGateDecision, undefined);
  assert.match(result.workflow.scientificRepairContext ?? "", /manual repair requested/);
});

test("a newer blocked Data Contract decision caveated-forwards instead of replaying an older repair receipt", async () => {
  const session = makeDataContractRoutingSession(false);
  session.workflow.validationGateRepairRounds = { data_contract: 1 };
  session.workflow.pendingValidationGateDecision = {
    gateId: "data_contract",
    gateLabel: "Data Contract",
    recommendedRoute: "Data-Need Check",
    continueStage: "data_auto_acquisition",
    summary: "The revalidated Data Contract is still blocked.",
    issues: ["D5 still carries the wrong claim map."],
    artifactPaths: ["data-contract.json"],
    automaticRepairRounds: 1,
    maxAutomaticRepairRounds: 1,
    createdAt: "2026-01-01T00:02:00.000Z",
  };
  session.workflow.activeRepairPacket = {
    schemaVersion: "autophysicist-repair-packet-v1",
    repairId: "data-contract-repair-older",
    sourceGateId: "data_contract",
    sourceGateLabel: "Data Contract",
    targetRoute: "Data-Need Check",
    targetStage: "data_need_check",
    mode: "manual",
    attempt: 1,
    maxAttempts: 1,
    summary: "Older upstream repair.",
    issues: [{ id: "issue-1", text: "Repair the D-ID map." }],
    verdictArtifacts: [],
    packetSha256: "b".repeat(64),
    status: "receipt_recorded",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:01:00.000Z",
  };
  session.workflow.activeRepairReceipt = {
    schemaVersion: "autophysicist-repair-receipt-v1",
    repairId: "data-contract-repair-older",
    reviewedPacketSha256: "b".repeat(64),
    reviewedVerdictHashes: [],
    addressedIssueIds: ["issue-1"],
    unresolvedIssueIds: [],
    revisedArtifactIds: ["data-need-check.json"],
    effectiveChangeStatus: "changed",
    revisionEvidence: [],
    stageLabel: "Data-Need Check",
    createdAt: "2026-01-01T00:01:00.000Z",
  };
  let retriedStage = "";
  let closedGate = "";
  let archivedStatus = "";
  const internal = Object.create(OrchestratorService.prototype) as {
    storage: unknown;
    handlePendingValidationGateDecision(
      session: ResearchSession,
      models: never[],
      chairAiModelId: string,
      userContent: string,
    ): Promise<ResearchSession | null>;
    closeCanonicalRepairPacket(session: ResearchSession, sourceGateId: string): Promise<void>;
    loadExactCanonicalRepairPacket(session: ResearchSession): Promise<ResearchRepairPacket | null>;
    writeCanonicalRepairPacketFile(session: ResearchSession, packet: ResearchRepairPacket): Promise<string>;
    retryWorkflowStage(session: ResearchSession): Promise<ResearchSession>;
  };
  attachRouteTestStorage(internal, session);
  internal.closeCanonicalRepairPacket = async (started, sourceGateId) => {
    closedGate = sourceGateId;
    started.workflow.activeRepairPacket = undefined;
    started.workflow.activeRepairReceipt = undefined;
  };
  internal.loadExactCanonicalRepairPacket = async (started) => started.workflow.activeRepairPacket ?? null;
  internal.writeCanonicalRepairPacketFile = async (_started, packet) => {
    archivedStatus = packet.status;
    return "repairs/data-contract-repair-older/repair-packet.json";
  };
  internal.retryWorkflowStage = async (started) => {
    retriedStage = started.workflow.stage;
    return started;
  };

  const result = await internal.handlePendingValidationGateDecision(session, [], "chair", "continue");
  assert.ok(result);
  assert.equal(closedGate, "");
  assert.equal(archivedStatus, "superseded");
  assert.equal(result.workflow.validationGateRepairRounds?.data_contract, 1);
  assert.equal(retriedStage, "data_auto_acquisition");
  assert.equal(result.workflow.stage, "data_auto_acquisition");
  assert.ok(result.workflow.continuedValidationGateIds?.includes("data_contract"));
  assert.match(result.workflow.carriedCaveats?.at(-1) ?? "", /still blocked/);
});

test("manual continue and Auto Research share the Data Contract routing decision", async () => {
  const manualSession = makeDataContractRoutingSession(false);
  const manualInternal = Object.create(OrchestratorService.prototype) as {
    storage: unknown;
    recoverKnownWorkflowArtifactPaths(session: ResearchSession): Promise<boolean>;
    continueFromDataContractRoutingDecision(
      session: ResearchSession,
      models: unknown[],
      chairAiModelId?: string,
    ): Promise<ResearchSession>;
    advanceResearchWorkflow(
      session: ResearchSession,
      models: unknown[],
      userContent: string,
      chairAiModelId?: string,
      signal?: AbortSignal,
      options?: { skipUserMessage?: boolean },
    ): Promise<ResearchSession>;
  };
  attachRouteTestStorage(manualInternal, manualSession);
  manualInternal.recoverKnownWorkflowArtifactPaths = async () => false;
  let manualTransitions = 0;
  manualInternal.continueFromDataContractRoutingDecision = async (started) => {
    manualTransitions += 1;
    started.workflow.stage = "data_need_check";
    return started;
  };
  await manualInternal.advanceResearchWorkflow(
    manualSession,
    [{ id: "chair", label: "Chair" }],
    "continue",
    "chair",
    undefined,
    { skipUserMessage: true },
  );
  assert.equal(manualTransitions, 1);
  assert.equal(manualSession.workflow.stage, "data_need_check");

  const autoSession = makeDataContractRoutingSession(true);
  autoSession.workflow.generationRun = {
    id: "data-contract-run",
    kind: "data_contract",
    status: "completed",
    participantModelIds: ["chair"],
    chairAiModelId: "chair",
    startedAt: autoSession.createdAt,
    updatedAt: autoSession.createdAt,
    finishedAt: autoSession.createdAt,
    summary: "Blocked Data Contract saved.",
    issues: [],
  };
  const autoInternal = Object.create(OrchestratorService.prototype) as {
    storage: unknown;
    continueFromDataContractRoutingDecision(
      session: ResearchSession,
      models: unknown[],
      chairAiModelId?: string,
    ): Promise<ResearchSession>;
    continueAutoResearchAfterGenerationRun(
      sessionId: string,
      runId: string,
      kind: "data_contract",
      models: unknown[],
      chairAiModelId?: string,
    ): Promise<void>;
  };
  attachRouteTestStorage(autoInternal, autoSession);
  let autoTransitions = 0;
  autoInternal.continueFromDataContractRoutingDecision = async (started) => {
    autoTransitions += 1;
    started.workflow.stage = "data_need_check";
    return started;
  };
  await autoInternal.continueAutoResearchAfterGenerationRun(
    autoSession.id,
    "data-contract-run",
    "data_contract",
    [{ id: "chair", label: "Chair" }],
    "chair",
  );
  assert.equal(autoTransitions, 1);
  assert.equal(autoSession.workflow.stage, "data_need_check");
});

function makeIntakeArtifact(
  overrides: Partial<ResearchDataIntakeValidationArtifact>,
): ResearchDataIntakeValidationArtifact {
  return {
    id: "div-1",
    createdAt: "2026-01-01T00:00:00.000Z",
    selectedIdeaId: "idea-1",
    selectedIdeaTitle: "Generic journal-level project",
    status: "ready_with_documented_limitations",
    summary: "Generic validation summary.",
    inputFiles: [],
    rowCount: 0,
    verifiedRowCount: 0,
    correctedRowCount: 0,
    unresolvedRowCount: 0,
    missingRequiredFieldCount: 0,
    optionalMissingCount: 0,
    externalSourceCount: 0,
    acceptedEvidence: [],
    validationRecords: [],
    declaredScopeReady: true,
    loadBearingInputsReady: true,
    supportingOrOptionalGaps: [],
    issues: [],
    nextStageRecommendation: "Derivation Plan",
    ...overrides,
  } as ResearchDataIntakeValidationArtifact;
}

function makeIntakeWorkflow(overrides: Partial<ResearchWorkflowState>): ResearchWorkflowState {
  return {
    stage: "data_intake_validation",
    ideas: [],
    plans: [],
    derivations: [],
    dataArtifacts: [],
    programPlans: [],
    programs: [],
    papers: [],
    literatureReferences: [],
    literatureCitationPlan: [],
    literatureSurveyRound: 0,
    ...overrides,
  } as ResearchWorkflowState;
}

test("reacquisitionRequests must reference known, unique Data-Need IDs with non-empty reasons", () => {
  const unknownIssues = collectDataIntakeRoutingStructureIssues(
    makeIntakeArtifact({
      reacquisitionRequests: [{ dataNeedId: "D9", reason: "The payload lacks the contracted values." }],
    }),
    makeDataNeedCheck(),
  );
  assert.ok(unknownIssues.some((issue) => issue.includes("unknown reacquisitionRequests Data-Need IDs: D9")));

  const duplicateIssues = collectDataIntakeRoutingStructureIssues(
    makeIntakeArtifact({
      reacquisitionRequests: [
        { dataNeedId: "D2", reason: "First stated reason." },
        { dataNeedId: "D2", reason: "Second stated reason." },
      ],
    }),
    makeDataNeedCheck(),
  );
  assert.ok(duplicateIssues.some((issue) => issue.includes("duplicate reacquisitionRequests Data-Need IDs: D2")));

  const emptyReasonIssues = collectDataIntakeRoutingStructureIssues(
    makeIntakeArtifact({
      reacquisitionRequests: [{ dataNeedId: "D2", reason: "   " }],
    }),
    makeDataNeedCheck(),
  );
  assert.ok(emptyReasonIssues.some((issue) => issue.includes("reacquisitionRequests entry D2 must include a non-empty reason")));

  const cleanIssues = collectDataIntakeRoutingStructureIssues(
    makeIntakeArtifact({
      reacquisitionRequests: [{ dataNeedId: "D2", reason: "The payload lacks the contracted values." }],
    }),
    makeDataNeedCheck(),
  );
  assert.equal(cleanIssues.some((issue) => issue.includes("reacquisitionRequests")), false);
});

test("a revalidation with downstream consumers must not carry reacquisitionRequests", () => {
  const artifact = makeIntakeArtifact({
    reacquisitionRequests: [{ dataNeedId: "D2", reason: "The payload lacks the contracted values." }],
  });

  const revalidationIssues = collectDataIntakeRevalidationStructureIssues(
    artifact,
    makeIntakeWorkflow({
      derivations: [{ id: "derivation-1" } as ResearchWorkflowState["derivations"][number]],
    }),
  );
  assert.ok(revalidationIssues.some((issue) => issue.includes("must not carry reacquisitionRequests")));

  const initialIssues = collectDataIntakeRevalidationStructureIssues(
    artifact,
    makeIntakeWorkflow({}),
  );
  assert.equal(initialIssues.some((issue) => issue.includes("reacquisitionRequests")), false);
});
