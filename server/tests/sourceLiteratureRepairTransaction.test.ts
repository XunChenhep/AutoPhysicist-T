import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { OrchestratorService } from "../src/services/orchestrator.js";
import type {
  ResearchRepairPacket,
  ResearchRepairReceipt,
  ResearchSession,
  SessionMessage,
} from "../src/types.js";

function session(workspacePath: string, id: string): ResearchSession {
  const now = "2026-08-30T05:00:00.000Z";
  return {
    schemaVersion: "autophysicist-research-session-v1",
    id,
    title: "Source and literature repair transaction",
    createdAt: now,
    updatedAt: now,
    workspacePath,
    autoResearchEnabled: false,
    externalDataAcquisitionEnabled: false,
    workflow: {
      stage: "topic_confirmation",
      topicPrompt: "transaction test",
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

function packet(targetRoute: string, targetStage: ResearchRepairPacket["targetStage"]): ResearchRepairPacket {
  const now = "2026-08-30T05:01:00.000Z";
  return {
    schemaVersion: "autophysicist-repair-packet-v1",
    repairId: `repair-${targetRoute.toLowerCase().replace(/\s+/g, "-")}`,
    sourceGateId: "computation_review",
    sourceGateLabel: "Computation Review",
    targetRoute,
    targetStage,
    mode: "manual",
    attempt: 1,
    maxAttempts: 1,
    summary: `Repair ${targetRoute}.`,
    issues: [{ id: "issue-1", text: "Replace the target authority atomically." }],
    verdictArtifacts: [],
    packetSha256: "a".repeat(64),
    status: "active",
    createdAt: now,
    updatedAt: now,
  };
}

function receipt(repairPacket: ResearchRepairPacket, artifactId: string): ResearchRepairReceipt {
  return {
    schemaVersion: "autophysicist-repair-receipt-v1",
    repairId: repairPacket.repairId,
    reviewedPacketSha256: repairPacket.packetSha256,
    reviewedVerdictHashes: [],
    addressedIssueIds: ["issue-1"],
    unresolvedIssueIds: [],
    revisedArtifactIds: [artifactId],
    effectiveChangeStatus: "changed",
    revisionEvidence: [{
      artifactId,
      changeKind: "content_changed",
      beforeSha256: "1".repeat(64),
      afterSha256: "2".repeat(64),
      summary: "The candidate replaces the previous accepted authority.",
    }],
    stageLabel: repairPacket.targetRoute,
    createdAt: "2026-08-30T05:02:00.000Z",
  };
}

function digest(): Record<string, unknown> {
  return {
    status: "complete",
    conciseSummary: "Complete source digest.",
    sourceRepresentation: "resolved_tex",
    mainQuestions: ["What is the source question?"],
    sourceClaims: ["One source claim."],
    reusableInputs: ["One source input."],
    formulaLedgerPriorities: ["The field equation."],
    dataAndValidationAnchors: ["The source definition."],
    limitationsAndUnknowns: [],
    calibrationAndInferenceAudit: {
      applicability: "not_applicable",
      sourceSignals: [],
      missingAuthorityDimensions: [],
      downstreamDisposition: "not_applicable",
    },
    coverage: {
      reviewedChunkIds: [],
      sourceMaterialReviewed: [],
      unresolvedMaterial: [],
    },
    nextStage: "source_formula_ledger",
  };
}

function ledger(): Record<string, unknown> {
  return {
    status: "complete",
    sourceRepresentations: ["resolved source"],
    coverage: { reviewedChunkIds: [], reviewedMaterial: [], unresolvedMaterial: [] },
    equations: [{
      id: "eq-1",
      sourceLocation: "field equation",
      sourceExactTex: "E=mc^2",
      sourceFaithfulExpression: "",
      symbols: [{ symbol: "E", sourceMeaning: "energy" }],
      role: "source relation",
      executableStatus: "executable",
      missingItems: [],
    }],
    parametersAndQuantities: [],
    statementsAndConstraints: [],
    calibrationAndInferenceProvenance: [],
    baselineReproducibility: {
      status: "partial",
      reasons: ["This transaction fixture does not provide a runnable source baseline."],
      missingRequirements: ["Runnable source inputs are outside this transaction-boundary fixture."],
    },
    sourceConsistencyFindings: [],
    downstreamUseRules: ["Preserve source provenance."],
    nextStage: "literature_survey",
  };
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

function transactionalStorage(
  initial: ResearchSession,
  options: { failSave?: boolean } = {},
): {
  storage: Record<string, unknown>;
  persisted: () => ResearchSession;
} {
  let persisted = structuredClone(initial);
  return {
    storage: {
      loadSettings: async () => ({ workspacePath: initial.workspacePath }),
      readSessionAuthorityRecord: async () => structuredClone(persisted),
      getSession: async () => structuredClone(persisted),
      runSessionMutation: async <T>(_sessionId: string, operation: () => Promise<T>) => operation(),
      saveSession: async (target: ResearchSession) => {
        if (options.failSave) throw new Error("simulated terminal session save failure");
        persisted = structuredClone(target);
        return target;
      },
      appendMessage,
      logMessageActivity: () => undefined,
    },
    persisted: () => persisted,
  };
}

function installPdfWriter(service: OrchestratorService): void {
  const internal = service as unknown as {
    writeWorkflowPdfFallback(pdfPath: string): Promise<boolean>;
  };
  internal.writeWorkflowPdfFallback = async (pdfPath) => {
    await fs.promises.mkdir(path.dirname(pdfPath), { recursive: true });
    await fs.promises.writeFile(pdfPath, "%PDF-1.4\nnew candidate\n", "utf8");
    return true;
  };
}

async function seedOldBundle(
  workspacePath: string,
  sessionId: string,
  directory: string,
  files: string[],
): Promise<Map<string, string>> {
  const root = path.join(workspacePath, "autophysicist-output", sessionId, directory);
  await fs.promises.mkdir(root, { recursive: true });
  const result = new Map<string, string>();
  for (const fileName of files) {
    const filePath = path.join(root, fileName);
    const content = `old:${directory}/${fileName}\n`;
    await fs.promises.writeFile(filePath, content, "utf8");
    result.set(filePath, content);
  }
  return result;
}

async function assertOldBytes(expected: Map<string, string>): Promise<void> {
  for (const [filePath, content] of expected) {
    assert.equal(await fs.promises.readFile(filePath, "utf8"), content);
  }
}

test("Source Digest target promotes candidate files and its exact Repair Receipt in one successful commit", async (t) => {
  const workspacePath = await fs.promises.mkdtemp(path.join(os.tmpdir(), "autophysicist-source-target-"));
  t.after(async () => fs.promises.rm(workspacePath, { recursive: true, force: true }));
  const target = session(workspacePath, "source-target-success");
  const activePacket = packet("Source Digest", "topic_confirmation");
  target.workflow.activeRepairPacket = activePacket;
  const state = transactionalStorage(target);
  const service = new OrchestratorService(state.storage as never, {} as never, {} as never, {} as never);
  installPdfWriter(service);

  const saved = await service.applyManualSourceDigest(target, {
    topicSummary: "New source authority.",
    sourceDigestLatexBody: "\\section*{Source Digest} New source authority.",
    sourceDigestJson: digest(),
    sourceFormulaLedgerLatex: "\\section*{Source Formula Ledger} New ledger.",
    sourceFormulaLedgerJson: ledger(),
    repairReceipt: receipt(activePacket, "source-resolution"),
    modelId: "manual-api",
  });

  const outputRoot = path.join(workspacePath, "autophysicist-output", target.id);
  assert.match(await fs.promises.readFile(path.join(outputRoot, "source-resolution", "source_digest.json"), "utf8"), /Complete source digest/);
  assert.match(await fs.promises.readFile(path.join(outputRoot, "source-formula-ledger", "source_formula_ledger.json"), "utf8"), /eq-1/);
  assert.equal(saved.workflow.activeRepairPacket?.status, "receipt_recorded");
  assert.equal(saved.workflow.activeRepairReceipt?.repairId, activePacket.repairId);
  assert.equal(saved.workflow.validationGateRepairRounds?.computation_review, 1);
  assert.equal(
    await fs.promises.stat(path.join(outputRoot, "repairs", activePacket.repairId, "repair-receipt.json"))
      .then(() => true, () => false),
    true,
  );
});

test("Source Digest terminal save failure restores old source bytes and active repair state", async (t) => {
  const workspacePath = await fs.promises.mkdtemp(path.join(os.tmpdir(), "autophysicist-source-target-fail-"));
  t.after(async () => fs.promises.rm(workspacePath, { recursive: true, force: true }));
  const target = session(workspacePath, "source-target-save-failure");
  const activePacket = packet("Source Digest", "topic_confirmation");
  target.workflow.activeRepairPacket = activePacket;
  const old = new Map([
    ...await seedOldBundle(workspacePath, target.id, "source-resolution", ["source_digest.json", "source_digest.tex"]),
    ...await seedOldBundle(workspacePath, target.id, "source-formula-ledger", ["source_formula_ledger.json", "source_formula_ledger.tex"]),
  ]);
  const state = transactionalStorage(target, { failSave: true });
  const service = new OrchestratorService(state.storage as never, {} as never, {} as never, {} as never);
  installPdfWriter(service);

  await assert.rejects(service.applyManualSourceDigest(target, {
    topicSummary: "Rejected source candidate.",
    sourceDigestLatexBody: "\\section*{Source Digest} Rejected candidate.",
    sourceDigestJson: digest(),
    sourceFormulaLedgerLatex: "\\section*{Source Formula Ledger} Rejected ledger.",
    sourceFormulaLedgerJson: ledger(),
    repairReceipt: receipt(activePacket, "source-resolution"),
    modelId: "manual-api",
  }), /simulated terminal session save failure/);

  await assertOldBytes(old);
  assert.equal(state.persisted().workflow.activeRepairPacket?.status, "active");
  assert.equal(state.persisted().workflow.activeRepairReceipt, undefined);
});

function installLiteraturePrerequisiteBypass(service: OrchestratorService): void {
  const internal = service as unknown as { assertSourceReadyForLiterature(): Promise<void> };
  internal.assertSourceReadyForLiterature = async () => undefined;
}

function literaturePayload(activePacket: ResearchRepairPacket) {
  const comparator = {
    title: "A bounded comparator",
    url: "https://arxiv.org/abs/2501.00001",
    source: "arXiv",
    note: "Relevant comparator metadata.",
  };
  return {
    references: [comparator],
    citationPlan: [{
      bucket: "directly_related" as const,
      label: "Direct comparator",
      rationale: "Establish the nearest metadata-visible comparison.",
      targetSections: ["Introduction"],
      minimumCitationCount: 1,
      references: [comparator],
    }],
    artifactJson: { status: "complete", summary: "New literature authority." },
    pdfLatex: "\\section*{Literature Survey} New literature authority.",
    repairReceipt: receipt(activePacket, "literature-survey"),
    modelId: "manual-api",
  };
}

test("Literature Survey target promotes its candidate bundle and exact Repair Receipt together", async (t) => {
  const workspacePath = await fs.promises.mkdtemp(path.join(os.tmpdir(), "autophysicist-literature-target-"));
  t.after(async () => fs.promises.rm(workspacePath, { recursive: true, force: true }));
  const target = session(workspacePath, "literature-target-success");
  const activePacket = packet("Literature Survey", "literature_confirmation");
  target.workflow.activeRepairPacket = activePacket;
  const state = transactionalStorage(target);
  const service = new OrchestratorService(state.storage as never, {} as never, {} as never, {} as never);
  installPdfWriter(service);
  installLiteraturePrerequisiteBypass(service);

  const saved = await service.applyManualLiteratureSurvey(target, literaturePayload(activePacket));
  const outputRoot = path.join(workspacePath, "autophysicist-output", target.id);
  assert.match(await fs.promises.readFile(path.join(outputRoot, "literature-survey", "literature_survey.json"), "utf8"), /New literature authority/);
  assert.equal(saved.workflow.activeRepairPacket?.status, "receipt_recorded");
  assert.equal(saved.workflow.activeRepairReceipt?.repairId, activePacket.repairId);
  assert.equal(saved.workflow.validationGateRepairRounds?.computation_review, 1);
  assert.equal(
    await fs.promises.stat(path.join(outputRoot, "repairs", activePacket.repairId, "repair-receipt.json"))
      .then(() => true, () => false),
    true,
  );
});

test("Literature Survey receipt-finalize failure restores old canonical bytes and repair state", async (t) => {
  const workspacePath = await fs.promises.mkdtemp(path.join(os.tmpdir(), "autophysicist-literature-target-fail-"));
  t.after(async () => fs.promises.rm(workspacePath, { recursive: true, force: true }));
  const target = session(workspacePath, "literature-target-finalize-failure");
  const activePacket = packet("Literature Survey", "literature_confirmation");
  target.workflow.activeRepairPacket = activePacket;
  const old = await seedOldBundle(workspacePath, target.id, "literature-survey", [
    "literature_survey.json",
    "literature_survey.tex",
    "references.bib",
  ]);
  const state = transactionalStorage(target);
  const service = new OrchestratorService(state.storage as never, {} as never, {} as never, {} as never);
  installPdfWriter(service);
  installLiteraturePrerequisiteBypass(service);
  const internal = service as unknown as {
    finalizeCanonicalRepairPacketFile(): Promise<void>;
  };
  internal.finalizeCanonicalRepairPacketFile = async () => {
    throw new Error("simulated Repair Receipt finalization failure");
  };

  await assert.rejects(
    service.applyManualLiteratureSurvey(target, literaturePayload(activePacket)),
    /simulated Repair Receipt finalization failure/,
  );
  await assertOldBytes(old);
  assert.equal(state.persisted().workflow.activeRepairPacket?.status, "active");
  assert.equal(state.persisted().workflow.activeRepairReceipt, undefined);
});
