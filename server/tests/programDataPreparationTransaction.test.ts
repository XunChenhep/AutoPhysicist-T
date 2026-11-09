import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { OrchestratorService } from "../src/services/orchestrator.js";
import type {
  ModelConfig,
  ResearchRepairPacket,
  ResearchRepairReceipt,
  ResearchSession,
  SessionMessage,
} from "../src/types.js";

const model: ModelConfig = {
  id: "pdp-api",
  label: "PDP API",
  provider: "openai",
  model: "test-model",
} as ModelConfig;

function activePacket(): ResearchRepairPacket {
  return {
    schemaVersion: "autophysicist-repair-packet-v1",
    repairId: "repair-program-data-preparation",
    sourceGateId: "computation_review",
    sourceGateLabel: "Computation Review",
    targetRoute: "Program Data Preparation",
    targetStage: "program_data_preparation",
    mode: "automatic",
    attempt: 1,
    maxAttempts: 1,
    summary: "Repair the data binding handoff.",
    issues: [{ id: "issue-pdp", text: "The prior handoff omitted required execution authority." }],
    verdictArtifacts: [],
    packetSha256: "b".repeat(64),
    status: "active",
    createdAt: "2026-08-30T06:00:00.000Z",
    updatedAt: "2026-08-30T06:00:00.000Z",
  };
}

function repairReceipt(packet: ResearchRepairPacket): ResearchRepairReceipt {
  return {
    schemaVersion: "autophysicist-repair-receipt-v1",
    repairId: packet.repairId,
    reviewedPacketSha256: packet.packetSha256,
    reviewedVerdictHashes: [],
    addressedIssueIds: ["issue-pdp"],
    unresolvedIssueIds: [],
    revisedArtifactIds: ["program-data-preparation"],
    effectiveChangeStatus: "changed",
    revisionEvidence: [{
      artifactId: "program-data-preparation",
      changeKind: "content_changed",
      beforeSha256: "1".repeat(64),
      afterSha256: "2".repeat(64),
      summary: "The complete binding handoff changed.",
    }],
    stageLabel: "Program Data Preparation",
    createdAt: "2026-08-30T06:01:00.000Z",
  };
}

function researchSession(workspacePath: string, id: string): ResearchSession {
  const now = "2026-08-30T06:00:00.000Z";
  const plan = {
    id: "api-program-plan-transaction",
    proposerModelId: model.id,
    proposerLabel: model.label,
    proposerType: "ai",
    title: "Transaction plan",
    summary: "Prepare one complete package.",
    objective: "Preserve atomic data authority.",
    programSteps: [],
    finalOutputs: [],
    globalConstraints: [],
    implementationStrategy: [],
    requiredLocalInputs: [],
    requiredDataBindings: [],
    implementationConstraints: [],
    expectedOutputs: [],
    smokeTestChecklist: [],
    publicationViabilityGate: {
      manuscriptDraftingRequirements: [],
      blockingConditions: [],
      repairRoutes: [],
    },
  };
  const data = {
    id: "data-transaction",
    title: "Accepted data baseline",
    summary: "No external numerical payload is required.",
    dataRequired: false,
    generatedDataFiles: [],
    generatedDataEntries: [],
    datasetContracts: [],
    rank: 1,
  };
  const derivation = {
    id: "derivation-transaction",
    title: "Accepted derivation",
    summary: "Upstream derivation authority.",
    proposerModelId: model.id,
    proposerLabel: model.label,
    proposerType: "ai",
    figurePlan: [],
    rank: 1,
  };
  return {
    schemaVersion: "autophysicist-research-session-v1",
    id,
    title: "Program Data Preparation transaction",
    createdAt: now,
    updatedAt: now,
    workspacePath,
    autoResearchEnabled: false,
    externalDataAcquisitionEnabled: false,
    workflow: {
      stage: "program_data_preparation",
      topicPrompt: "transaction",
      topicNotes: [],
      potentialDirections: [],
      literatureReferences: [],
      literatureCitationPlan: [],
      literatureSurveyNotes: [],
      ideas: [],
      ideaLedger: [],
      topIdeaIds: [],
      rejectedIdeaIds: [],
      papers: [],
      programPlans: [plan],
      topProgramPlanId: plan.id,
      dataArtifacts: [data],
      topDataId: data.id,
      derivations: [derivation],
      topDerivationId: derivation.id,
      programs: [],
      validationGateRepairRounds: { computation_review: 0 },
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

function appendMessage(
  target: ResearchSession,
  input: Pick<SessionMessage, "role" | "content" | "modelId">,
): void {
  target.messages.push({
    id: `message-${target.messages.length + 1}`,
    createdAt: new Date().toISOString(),
    ...input,
  });
}

function apiCompletion(): string {
  return JSON.stringify({
    artifactJson: {
      title: "Program Data Preparation",
      summary: "The complete package binding is ready.",
      status: "ready_for_code_generation",
      dataBindingManifest: {
        authorship: "api",
        program_plan_id: "api-program-plan-transaction",
        source_data_artifact_id: "data-transaction",
        required_inputs: [],
        formula_bindings: [],
        numeric_bindings: [],
        semantic_bindings: [],
        materialization_bindings: [],
        context_only_inputs: [],
        blocking_or_optional_items: [],
      },
      codeGenerationHandoff: {
        executionStrategy: { mode: "whole_package_first", reason: "The package is bounded." },
        must_read: [],
        may_read: [],
        do_not_treat_as_science: [],
        required_code_modules: ["top-program.py"],
        output_contract: [],
        output_obligations: [],
        runtime_records: [],
        materialization_smoke_tests: [],
        concise_notes: [],
        upstream_repair_route: "",
      },
      coverageManifest: [],
      planCoverageManifest: [],
      repairCoverageManifest: [{
        issueId: "issue-pdp",
        status: "addressed",
        reason: "The replacement handoff restores complete authority.",
      }],
      conflicts: [],
      blockers: [],
      revisionNote: "Atomic replacement.",
      warnings: [],
    },
    pdfLatex: "\\section*{Program Data Preparation} Complete candidate.",
  });
}

function storageHarness(
  initial: ResearchSession,
  options: { failTerminalSave?: boolean } = {},
): { storage: Record<string, unknown>; persisted: () => ResearchSession } {
  let persisted = structuredClone(initial);
  return {
    storage: {
      loadSettings: async () => ({ workspacePath: initial.workspacePath }),
      loadModelsForRuntime: async () => [model],
      readSessionAuthorityRecord: async () => structuredClone(persisted),
      getSession: async () => structuredClone(persisted),
      runSessionMutation: async <T>(_sessionId: string, operation: () => Promise<T>) => operation(),
      saveSession: async (target: ResearchSession) => {
        if (options.failTerminalSave && target.workflow.activeRepairPacket?.status === "receipt_recorded") {
          throw new Error("simulated Program Data Preparation terminal save failure");
        }
        persisted = structuredClone(target);
        return target;
      },
      appendMessage,
      logMessageActivity: () => undefined,
    },
    persisted: () => persisted,
  };
}

function installLightweightStageDependencies(
  service: OrchestratorService,
  provider: "success" | "failure",
): void {
  const internal = service as unknown as {
    loadCurrentProgramPlanningRepairContext(): Promise<undefined>;
    buildCriticalWorkflowArtifactBundleForPrompt(): Promise<string>;
    buildCompletePreparedDataArtifactPack(): Promise<string>;
    completeWorkflowStageWithChairFailover(): Promise<{ chair: ModelConfig; completion: string }>;
    writeWorkflowPdfFallback(pdfPath: string): Promise<boolean>;
  };
  internal.loadCurrentProgramPlanningRepairContext = async () => undefined;
  internal.buildCriticalWorkflowArtifactBundleForPrompt = async () => "";
  internal.buildCompletePreparedDataArtifactPack = async () => "";
  internal.completeWorkflowStageWithChairFailover = async () => {
    if (provider === "failure") throw new Error("simulated provider failure");
    return { chair: model, completion: apiCompletion() };
  };
  internal.writeWorkflowPdfFallback = async (pdfPath) => {
    await fs.promises.mkdir(path.dirname(pdfPath), { recursive: true });
    await fs.promises.writeFile(pdfPath, "%PDF-1.4\nPDP candidate\n", "utf8");
    return true;
  };
}

async function seedCanonicalSupport(
  workspacePath: string,
  sessionId: string,
): Promise<Map<string, string>> {
  const root = path.join(workspacePath, "autophysicist-output", sessionId, "program-data-preparation");
  await fs.promises.mkdir(root, { recursive: true });
  const old = new Map<string, string>();
  for (const fileName of [
    "program-data-preparation.json",
    "data_binding_manifest.json",
    "code_generation_handoff.json",
    "local_mechanical_manifest.json",
    "program-data-preparation-input.json",
  ]) {
    const filePath = path.join(root, fileName);
    const content = `old:${fileName}\n`;
    await fs.promises.writeFile(filePath, content, "utf8");
    old.set(filePath, content);
  }
  return old;
}

async function assertBytes(old: Map<string, string>): Promise<void> {
  for (const [filePath, expected] of old) {
    assert.equal(await fs.promises.readFile(filePath, "utf8"), expected);
  }
}

async function assertNoPendingDirectory(workspacePath: string, sessionId: string): Promise<void> {
  const outputRoot = path.join(workspacePath, "autophysicist-output", sessionId);
  const names = await fs.promises.readdir(outputRoot).catch(() => []);
  assert.equal(names.some((name) => name.startsWith(".program-data-preparation.pending-")), false);
}

test("Program Data Preparation provider failure never changes accepted support bytes", async (t) => {
  const workspacePath = await fs.promises.mkdtemp(path.join(os.tmpdir(), "autophysicist-pdp-provider-fail-"));
  t.after(async () => fs.promises.rm(workspacePath, { recursive: true, force: true }));
  const target = researchSession(workspacePath, "pdp-provider-failure");
  const old = await seedCanonicalSupport(workspacePath, target.id);
  const harness = storageHarness(target);
  const service = new OrchestratorService(harness.storage as never, {} as never, {} as never, {} as never);
  installLightweightStageDependencies(service, "failure");

  const saved = await service.applyProgramDataPreparation(target, model.id);

  await assertBytes(old);
  await assertNoPendingDirectory(workspacePath, target.id);
  assert.match(saved.messages.at(-1)?.content ?? "", /Needs Retry/);
});

test("Program Data Preparation terminal save failure restores support bytes and active Repair Packet", async (t) => {
  const workspacePath = await fs.promises.mkdtemp(path.join(os.tmpdir(), "autophysicist-pdp-save-fail-"));
  t.after(async () => fs.promises.rm(workspacePath, { recursive: true, force: true }));
  const target = researchSession(workspacePath, "pdp-terminal-save-failure");
  const packet = activePacket();
  target.workflow.activeRepairPacket = packet;
  const old = await seedCanonicalSupport(workspacePath, target.id);
  const harness = storageHarness(target, { failTerminalSave: true });
  const service = new OrchestratorService(harness.storage as never, {} as never, {} as never, {} as never);
  installLightweightStageDependencies(service, "success");
  const internal = service as unknown as {
    createCanonicalRepairOperationScope(targetSession: ResearchSession): string;
    stageCanonicalRepairCompletion(
      targetSession: ResearchSession,
      repairPacket: ResearchRepairPacket,
      options: { scope: string; receipt: ResearchRepairReceipt; receiptNeedsCommit: boolean },
    ): void;
    applyProgramDataPreparationWithoutRepairRollback(
      targetSession: ResearchSession,
      chairAiModelId: string,
      signal: undefined,
      operationScope: string,
    ): Promise<ResearchSession>;
  };
  const scope = internal.createCanonicalRepairOperationScope(target);
  internal.stageCanonicalRepairCompletion(target, packet, {
    scope,
    receipt: repairReceipt(packet),
    receiptNeedsCommit: true,
  });

  await assert.rejects(
    internal.applyProgramDataPreparationWithoutRepairRollback(target, model.id, undefined, scope),
    /simulated Program Data Preparation terminal save failure/,
  );
  await assertBytes(old);
  await assertNoPendingDirectory(workspacePath, target.id);
  assert.equal(harness.persisted().workflow.activeRepairPacket?.status, "active");
  assert.equal(harness.persisted().workflow.activeRepairReceipt, undefined);
});

test("Program Data Preparation promotes support files and Repair Receipt only after terminal acceptance", async (t) => {
  const workspacePath = await fs.promises.mkdtemp(path.join(os.tmpdir(), "autophysicist-pdp-success-"));
  t.after(async () => fs.promises.rm(workspacePath, { recursive: true, force: true }));
  const target = researchSession(workspacePath, "pdp-success");
  const packet = activePacket();
  target.workflow.activeRepairPacket = packet;
  await seedCanonicalSupport(workspacePath, target.id);
  const harness = storageHarness(target);
  const service = new OrchestratorService(harness.storage as never, {} as never, {} as never, {} as never);
  installLightweightStageDependencies(service, "success");
  const internal = service as unknown as {
    createCanonicalRepairOperationScope(targetSession: ResearchSession): string;
    stageCanonicalRepairCompletion(
      targetSession: ResearchSession,
      repairPacket: ResearchRepairPacket,
      options: { scope: string; receipt: ResearchRepairReceipt; receiptNeedsCommit: boolean },
    ): void;
    applyProgramDataPreparationWithoutRepairRollback(
      targetSession: ResearchSession,
      chairAiModelId: string,
      signal: undefined,
      operationScope: string,
    ): Promise<ResearchSession>;
  };
  const scope = internal.createCanonicalRepairOperationScope(target);
  internal.stageCanonicalRepairCompletion(target, packet, {
    scope,
    receipt: repairReceipt(packet),
    receiptNeedsCommit: true,
  });

  const saved = await internal.applyProgramDataPreparationWithoutRepairRollback(
    target,
    model.id,
    undefined,
    scope,
  );
  const canonicalRoot = path.join(workspacePath, "autophysicist-output", target.id, "program-data-preparation");
  assert.match(await fs.promises.readFile(path.join(canonicalRoot, "program-data-preparation.json"), "utf8"), /complete package binding is ready/i);
  assert.match(await fs.promises.readFile(path.join(canonicalRoot, "data_binding_manifest.json"), "utf8"), /program_plan_id/);
  assert.equal(saved.workflow.programDataPreparationJsonPath, path.join(canonicalRoot, "program-data-preparation.json"));
  assert.equal(saved.workflow.activeRepairPacket?.status, "receipt_recorded");
  assert.equal(saved.workflow.activeRepairReceipt?.repairId, packet.repairId);
  assert.equal(saved.workflow.validationGateRepairRounds?.computation_review, 1);
  await assertNoPendingDirectory(workspacePath, target.id);
});
