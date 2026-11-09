import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type {
  ResearchRepairPacket,
  ResearchRepairReceipt,
  ResearchSession,
  ResearchWorkflowState,
} from "../src/types.js";

function workflow(
  packet: ResearchRepairPacket,
  packetPath: string,
  receiptPath: string,
  receipt?: ResearchRepairReceipt,
): ResearchWorkflowState {
  return {
    stage: "idea_selected",
    topicPrompt: "Repair recovery regression",
    topicNotes: [],
    topicSummary: "Repair recovery regression",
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
    activeResearchTargetSignature: "researchTargetSignature_v1:repair-recovery",
    researchTargetAcceptanceId: "researchTargetAcceptance_v1:repair-recovery",
    validationGateRepairRounds: { novelty_context_check: 0 },
    activeRepairPacket: packet,
    activeRepairPacketPath: packetPath,
    activeRepairReceipt: receipt,
    activeRepairReceiptPath: receiptPath,
    repairHistory: [{
      repairId: packet.repairId,
      sourceGateId: packet.sourceGateId,
      sourceGateLabel: packet.sourceGateLabel,
      targetRoute: packet.targetRoute,
      targetStage: packet.targetStage,
      packetPath,
      receiptPath: receipt ? receiptPath : undefined,
      status: packet.status,
      createdAt: packet.createdAt,
      updatedAt: packet.updatedAt,
    }],
  } as ResearchWorkflowState;
}

function session(
  id: string,
  workspacePath: string,
  workflowState: ResearchWorkflowState,
): ResearchSession {
  return {
    schemaVersion: "autophysicist-research-session-v1",
    id,
    title: "Repair recovery regression",
    createdAt: "2026-08-30T08:00:00.000Z",
    updatedAt: "2026-08-30T08:00:00.000Z",
    workspacePath,
    autoResearchEnabled: false,
    externalDataAcquisitionEnabled: false,
    workflow: workflowState,
    authors: [],
    documents: [],
    messages: [],
    pendingWrites: [],
    pendingCommands: [],
    isolatedRuns: [],
    activity: [],
    workflowRevision: 1,
  };
}

function repairPacket(
  repairId: string,
  status: ResearchRepairPacket["status"],
): ResearchRepairPacket {
  return {
    schemaVersion: "autophysicist-repair-packet-v1",
    repairId,
    sourceGateId: "novelty_context_check",
    sourceGateLabel: "Novelty Context Check",
    targetRoute: "Research Contract",
    targetStage: "idea_selected",
    mode: "automatic",
    attempt: 1,
    maxAttempts: 1,
    summary: "Revise the Research Contract before rechecking novelty.",
    issues: [{ id: "NVC-1", text: "The novelty boundary is incomplete." }],
    verdictArtifacts: [],
    packetSha256: "a".repeat(64),
    status,
    createdAt: "2026-08-30T08:01:00.000Z",
    updatedAt: "2026-08-30T08:01:00.000Z",
  };
}

function repairReceipt(packet: ResearchRepairPacket): ResearchRepairReceipt {
  return {
    schemaVersion: "autophysicist-repair-receipt-v1",
    repairId: packet.repairId,
    reviewedPacketSha256: packet.packetSha256,
    reviewedVerdictHashes: [],
    addressedIssueIds: ["NVC-1"],
    unresolvedIssueIds: [],
    revisedArtifactIds: ["research-contract.json"],
    effectiveChangeStatus: "changed",
    revisionEvidence: [{
      artifactId: "research-contract.json",
      changeKind: "content_changed",
      beforeSha256: "b".repeat(64),
      afterSha256: "c".repeat(64),
      summary: "The accepted contract now states the novelty boundary.",
    }],
    stageLabel: "Research Contract",
    createdAt: "2026-08-30T08:02:00.000Z",
  };
}

test("restart does not promote an orphan Repair Receipt or spend its repair round", async () => {
  const originalWorkingDirectory = process.cwd();
  const isolatedRoot = await fs.promises.mkdtemp(
    path.join(os.tmpdir(), "autophysicist-orphan-receipt-"),
  );
  const isolatedServerDirectory = path.join(isolatedRoot, "server");
  await fs.promises.mkdir(isolatedServerDirectory, { recursive: true });
  process.chdir(isolatedServerDirectory);
  let testFailure: unknown;
  let failed = false;

  try {
    const moduleNonce = `${Date.now()}-${Math.random()}`;
    const { StorageService } = await import(
      `../src/services/storage.js?orphan-receipt=${moduleNonce}`
    );
    const storage = new StorageService();
    const sessionId = `orphan-receipt-${Date.now()}`;
    const workspacePath = path.join(isolatedRoot, `workspace-${sessionId}`);
    const repairDirectory = path.join(workspacePath, "repair");
    const packetPath = path.join(repairDirectory, "repair-packet.json");
    const receiptPath = path.join(repairDirectory, "repair-receipt.json");
    const persistedActivePacket = repairPacket("orphan-receipt-repair", "active");

    await storage.saveSession(session(
      sessionId,
      workspacePath,
      workflow(persistedActivePacket, packetPath, receiptPath),
    ));

    const orphanPacket = {
      ...persistedActivePacket,
      status: "receipt_recorded" as const,
      updatedAt: "2026-08-30T08:02:00.000Z",
    };
    const orphanReceipt = repairReceipt(orphanPacket);
    await fs.promises.mkdir(repairDirectory, { recursive: true });
    await Promise.all([
      fs.promises.writeFile(packetPath, JSON.stringify(orphanPacket, null, 2), "utf8"),
      fs.promises.writeFile(receiptPath, JSON.stringify(orphanReceipt, null, 2), "utf8"),
    ]);

    const restartedStorage = new StorageService();
    const recovered = await restartedStorage.getSession(sessionId);
    assert.equal(recovered.workflow.activeRepairPacket?.status, "active");
    assert.equal(recovered.workflow.activeRepairReceipt, undefined);
    assert.equal(recovered.workflow.validationGateRepairRounds?.novelty_context_check ?? 0, 0);
    assert.equal(recovered.workflow.repairHistory?.[0]?.status, "active");

    const persisted = await restartedStorage.readSessionAuthorityRecord(sessionId);
    assert.equal(persisted.workflow.activeRepairPacket?.status, "active");
    assert.equal(persisted.workflow.activeRepairReceipt, undefined);
    assert.equal(persisted.workflow.validationGateRepairRounds?.novelty_context_check ?? 0, 0);

    const legacySessionId = `committed-receipt-${Date.now()}`;
    const legacyWorkspacePath = path.join(isolatedRoot, `workspace-${legacySessionId}`);
    const legacyRepairDirectory = path.join(legacyWorkspacePath, "repair");
    const legacyPacketPath = path.join(legacyRepairDirectory, "repair-packet.json");
    const legacyReceiptPath = path.join(legacyRepairDirectory, "repair-receipt.json");
    const committedPacket = repairPacket("committed-receipt-repair", "receipt_recorded");
    const committedReceipt = repairReceipt(committedPacket);

    await storage.saveSession(session(
      legacySessionId,
      legacyWorkspacePath,
      workflow(committedPacket, legacyPacketPath, legacyReceiptPath),
    ));
    await fs.promises.mkdir(legacyRepairDirectory, { recursive: true });
    await Promise.all([
      fs.promises.writeFile(legacyPacketPath, JSON.stringify(committedPacket, null, 2), "utf8"),
      fs.promises.writeFile(legacyReceiptPath, JSON.stringify(committedReceipt, null, 2), "utf8"),
    ]);

    const legacyRecovered = await restartedStorage.getSession(legacySessionId);
    assert.equal(legacyRecovered.workflow.activeRepairPacket?.status, "receipt_recorded");
    assert.equal(legacyRecovered.workflow.activeRepairReceipt?.repairId, committedPacket.repairId);
    const legacyNormalized = await restartedStorage.getSession(legacySessionId);
    assert.equal(legacyNormalized.workflow.validationGateRepairRounds?.novelty_context_check, 1);
  } catch (error) {
    failed = true;
    testFailure = error;
  } finally {
    process.chdir(originalWorkingDirectory);
    // A compiler child can retain the temporary cwd on Windows. Bound whole
    // tree retries instead of multiplying rm retries at every directory level.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        await fs.promises.rm(isolatedRoot, { recursive: true, force: true, maxRetries: 0 });
        break;
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (!["EBUSY", "EPERM", "ENOTEMPTY"].includes(code ?? "")) {
          if (!failed) { failed = true; testFailure = error; }
          break;
        }
        if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
  }
  if (failed) throw testFailure;
});
