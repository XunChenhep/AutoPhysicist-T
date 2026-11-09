import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { ResearchSession } from "../src/types.js";

test("new-board control persists its reset before a stopped or failed provider can return", async () => {
  const originalWorkingDirectory = process.cwd();
  const isolatedRoot = await fs.promises.mkdtemp(
    path.join(os.tmpdir(), "autophysicist-new-board-persistence-"),
  );
  const isolatedServerDirectory = path.join(isolatedRoot, "server");
  await fs.promises.mkdir(isolatedServerDirectory, { recursive: true });
  process.chdir(isolatedServerDirectory);

  let deferredError: unknown;
  let hasDeferredError = false;
  try {
    const moduleNonce = `${Date.now()}-${Math.random()}`;
    const [{ StorageService }, { OrchestratorService }] = await Promise.all([
      import(`../src/services/storage.js?new-board-persistence=${moduleNonce}`),
      import(`../src/services/orchestrator.js?new-board-persistence=${moduleNonce}`),
    ]);
    const storage = new StorageService();
    const service = new OrchestratorService(storage, {} as never, {} as never, {} as never);
    const observedBeforeProvider: Array<Record<string, unknown>> = [];
    const internal = service as unknown as {
      startBackgroundWorkflowGenerationRun(
        session: ResearchSession,
        models: Array<Record<string, unknown>>,
        kind: string,
        chairAiModelId?: string,
      ): Promise<ResearchSession>;
    };
    let simulatedStatus: "stopped" | "failed" = "stopped";
    internal.startBackgroundWorkflowGenerationRun = async (session, _models, kind, chairAiModelId) => {
      observedBeforeProvider.push(structuredClone(session.workflow));
      const now = new Date().toISOString();
      session.workflow.generationRun = {
        id: `new-board-${simulatedStatus}`,
        kind,
        status: simulatedStatus,
        participantModelIds: [chairAiModelId ?? "chair"],
        chairAiModelId: chairAiModelId ?? "chair",
        startedAt: now,
        updatedAt: now,
        finishedAt: now,
      };
      return storage.saveSession(session as never);
    };

    const chairModel = {
      id: "chair",
      label: "Chair",
      provider: "openai-compatible",
      model: "chair",
      baseUrl: "http://127.0.0.1:9/v1",
    };
    for (const status of ["stopped", "failed"] as const) {
      simulatedStatus = status;
      const now = new Date().toISOString();
      const workspacePath = path.join(isolatedRoot, `workspace-${status}`);
      await fs.promises.mkdir(workspacePath, { recursive: true });
      const oldRepairPacket = {
        schemaVersion: "autophysicist-repair-packet-v1",
        repairId: `old-target-repair-${status}`,
        sourceGateId: "novelty_context_check",
        sourceGateLabel: "Novelty Context Check",
        targetRoute: "Research Contract",
        targetStage: "idea_selected",
        mode: "automatic",
        attempt: 1,
        maxAttempts: 1,
        summary: "Superseded target repair",
        issues: ["Old target novelty did not close."],
        verdictArtifacts: [],
        packetSha256: `old-target-packet-${status}`,
        status: "active",
        createdAt: now,
        updatedAt: now,
      };
      const initialSession = {
        schemaVersion: "autophysicist-research-session-v1",
        id: `new-board-persistence-${status}-${Date.now()}`,
        title: "New board persistence regression",
        createdAt: now,
        updatedAt: now,
        workspacePath,
        autoResearchEnabled: false,
        externalDataAcquisitionEnabled: false,
        workflow: {
          stage: "idea_selected",
          ideas: [{ id: "idea-old", title: "Old idea", summary: "Old target", rank: 1 }],
          ideaLedger: [],
          topIdeaIds: ["idea-old"],
          rejectedIdeaIds: [],
          selectedIdeaId: "idea-old",
          plans: [],
          derivations: [],
          dataArtifacts: [],
          programPlans: [],
          programs: [],
          papers: [],
          researchTargetContractPath: "old-target.pdf",
          researchTargetContractMarkdownPath: "old-target.tex",
          researchTargetContractJsonPath: "old-target.json",
          activeResearchTargetTitle: "Old target",
          activeResearchTargetSummary: "Old target summary",
          researchTargetNoveltyCheckRequired: true,
          researchTargetNoveltyRepairRequired: true,
          noveltyContextRouteRetryRequired: true,
          researchTargetNoveltyCheckedSignature: "old-checked-signature",
          validationGateTargetSignature: "old-target-signature",
          validationGateRepairRounds: { novelty_context_check: 1 },
          continuedValidationGateIds: ["novelty_context_check"],
          dataIntakeReacquisitionRounds: 1,
          targetNoveltyClosureRetries: 1,
          claimEvidenceContractAttempts: 2,
          researchTargetExternalOffRegenerationCount: 1,
          planRevisionCount: 2,
          derivationRevisionCount: 2,
          dataRevisionCount: 2,
          programRevisionCount: 2,
          programPlanningHandoffPath: "old-program-planning-handoff.pdf",
          programPlanningHandoffMarkdownPath: "old-program-planning-handoff.tex",
          programPlanningHandoffJsonPath: "old-program-planning-handoff.json",
          paperRevisionCount: 2,
          paperCheckAttemptCount: 2,
          computationReviewRepairRounds: 1,
          claimReconciliationRepairRounds: 1,
          journalFitRouteExecutionRounds: 1,
          stageRerunFailures: { topic: 1, idea_check: 2, claim_evidence_contract: 2 },
          activeRepairPacket: oldRepairPacket,
          activeRepairPacketPath: "old-repair-packet.json",
          repairHistory: [{
            repairId: oldRepairPacket.repairId,
            sourceGateId: oldRepairPacket.sourceGateId,
            sourceGateLabel: oldRepairPacket.sourceGateLabel,
            targetRoute: oldRepairPacket.targetRoute,
            targetStage: oldRepairPacket.targetStage,
            packetPath: "old-repair-packet.json",
            status: "active",
            createdAt: now,
            updatedAt: now,
          }],
          messages: [],
        },
        authors: [],
        documents: [],
        messages: [],
        pendingWrites: [],
        pendingCommands: [],
        isolatedRuns: [],
        activity: [],
        workflowRevision: 1,
      };
      const persistedInitial = await storage.saveSession(initialSession as never);
      const result = await service.regenerateWorkflowTopFive(
        persistedInitial,
        [chairModel as never],
        chairModel.id,
      );
      const reloaded = await storage.readSession(result.id);
      const observed = observedBeforeProvider.at(-1)!;

      for (const workflow of [observed, reloaded.workflow]) {
        assert.equal(workflow.selectedIdeaId, undefined, status);
        assert.deepEqual(workflow.ideas, [], status);
        assert.equal(workflow.researchTargetContractJsonPath, undefined, status);
        assert.equal(workflow.researchTargetNoveltyCheckRequired, false, status);
        assert.equal(workflow.researchTargetNoveltyRepairRequired, false, status);
        assert.equal(workflow.noveltyContextRouteRetryRequired, false, status);
        assert.equal(workflow.researchTargetNoveltyCheckedSignature, undefined, status);
        assert.match(String(workflow.validationGateTargetSignature ?? ""), /^target-pending-/, status);
        const validationRounds = workflow.validationGateRepairRounds as Record<string, number> | undefined;
        assert.ok(Object.values(validationRounds ?? {}).every((rounds) => rounds === 0), status);
        assert.equal(validationRounds?.novelty_context_check ?? 0, 0, status);
        assert.deepEqual(workflow.continuedValidationGateIds, [], status);
        assert.equal(workflow.dataIntakeReacquisitionRounds, 0, status);
        assert.equal(workflow.targetNoveltyClosureRetries, 0, status);
        assert.equal(workflow.claimEvidenceContractAttempts, 0, status);
        assert.equal(workflow.researchTargetExternalOffRegenerationCount, 0, status);
        assert.equal(workflow.planRevisionCount, 0, status);
        assert.equal(workflow.derivationRevisionCount, 0, status);
        assert.equal(workflow.dataRevisionCount, 0, status);
        assert.equal(workflow.programRevisionCount, 0, status);
        assert.equal(workflow.programPlanningHandoffPath, undefined, status);
        assert.equal(workflow.programPlanningHandoffMarkdownPath, undefined, status);
        assert.equal(workflow.programPlanningHandoffJsonPath, undefined, status);
        assert.equal(workflow.paperRevisionCount, 0, status);
        assert.equal(workflow.paperCheckAttemptCount, 0, status);
        assert.deepEqual(workflow.stageRerunFailures, { topic: 1 }, status);
        assert.equal(workflow.activeRepairPacket, undefined, status);
        assert.equal(workflow.activeRepairPacketPath, undefined, status);
        assert.equal(
          (workflow.repairHistory as Array<{ repairId: string; status: string }> | undefined)
            ?.find((entry) => entry.repairId === oldRepairPacket.repairId)?.status,
          "superseded",
          status,
        );
      }
      assert.equal(reloaded.workflow.generationRun?.kind, "idea_generation", status);
      assert.equal(reloaded.workflow.generationRun?.status, status, status);
    }
  } catch (error) {
    deferredError = error;
    hasDeferredError = true;
  } finally {
    process.chdir(originalWorkingDirectory);
    // A loader/compiler child can retain its inherited Windows cwd after this
    // process restores its own cwd, surfacing as EBUSY on rmdir. Node retries
    // recursive rm separately at each directory level, so large maxRetries can
    // multiply into minutes. Retry the whole cleanup at most three times with
    // no nested retries, then retain only a locked temp directory for the OS.
    // Cleanup must neither weaken state assertions nor replace their failures.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        await fs.promises.rm(isolatedRoot, {
          recursive: true,
          force: true,
          maxRetries: 0,
        });
        break;
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code !== "EBUSY" && code !== "EPERM" && code !== "ENOTEMPTY") {
          if (!hasDeferredError) {
            deferredError = error;
            hasDeferredError = true;
          }
          break;
        }
        if (attempt < 2) {
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
      }
    }
  }
  if (hasDeferredError) {
    throw deferredError;
  }
});
