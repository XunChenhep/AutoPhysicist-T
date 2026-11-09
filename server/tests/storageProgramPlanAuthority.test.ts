import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { ResearchSession, ResearchWorkflowState } from "../src/types.js";

test("StorageService preserves structured Program Plan step ownership across save and restart", async () => {
  const originalWorkingDirectory = process.cwd();
  const isolatedRoot = await fs.promises.mkdtemp(
    path.join(os.tmpdir(), "autophysicist-program-plan-storage-"),
  );
  const isolatedServerDirectory = path.join(isolatedRoot, "server");
  await fs.promises.mkdir(isolatedServerDirectory, { recursive: true });
  process.chdir(isolatedServerDirectory);
  let testFailure: unknown;
  let failed = false;

  try {
    const moduleNonce = `${Date.now()}-${Math.random()}`;
    const { StorageService } = await import(
      `../src/services/storage.js?program-plan-storage=${moduleNonce}`
    );
    const workflow = {
      stage: "program_plan_feedback_choice",
      topicPrompt: "Program Plan storage authority regression",
      topicNotes: [],
      topicSummary: "Program Plan storage authority regression",
      ideas: [],
      plans: [],
      derivations: [],
      dataArtifacts: [],
      programPlans: [{
        id: "plan-structured-storage",
        proposerModelId: "api",
        proposerLabel: "API",
        title: "Structured plan",
        summary: "Preserve exact ownership arrays.",
        objective: "Exercise storage normalization.",
        programSteps: [
          {
            id: "step-1",
            title: "Owned execution",
            goal: "Execute the accepted calculation.",
            requiredLocalInputs: ["authority.json"],
            codeScope: "Accepted scope.",
            expectedOutputs: ["results/output.json"],
            acceptanceChecks: ["The output is traceable."],
            fallback: "Return to Programming Plan.",
            authorizedCalculationIds: ["CALC-1"],
            materializationIds: [],
            outputIds: ["OUT-1"],
          },
          {
            id: "step-legacy",
            title: "Legacy validation",
            goal: "Retain legacy absence semantics.",
            requiredLocalInputs: ["results/output.json"],
            codeScope: "Validation only.",
            expectedOutputs: ["results/check.json"],
            acceptanceChecks: ["The check is recorded."],
            fallback: "Record the failed check.",
          },
        ],
        finalOutputs: ["results/output.json"],
        globalConstraints: ["Preserve authority."],
        implementationStrategy: ["Use one package."],
        requiredLocalInputs: ["authority.json"],
        requiredDataBindings: ["Bind the accepted authority."],
        implementationConstraints: ["Do not invent inputs."],
        expectedOutputs: ["results/output.json"],
        smokeTestChecklist: ["Run the validation step."],
      }],
      programs: [],
      papers: [],
      literatureReferences: [],
      literatureCitationPlan: [],
      literatureSurveyRound: 0,
    } as ResearchWorkflowState;
    const session: ResearchSession = {
      schemaVersion: "autophysicist-research-session-v1",
      id: `program-plan-storage-${Date.now()}`,
      title: "Program Plan storage authority regression",
      createdAt: "2026-09-01T00:00:00.000Z",
      updatedAt: "2026-09-01T00:00:00.000Z",
      workspacePath: path.join(isolatedRoot, "workspace"),
      autoResearchEnabled: false,
      externalDataAcquisitionEnabled: false,
      workflow,
      authors: [],
      documents: [],
      messages: [],
      pendingWrites: [],
      pendingCommands: [],
      isolatedRuns: [],
      activity: [],
      workflowRevision: 1,
    };

    const storage = new StorageService();
    await storage.saveSession(session);
    const restartedStorage = new StorageService();
    const recovered = await restartedStorage.getSession(session.id);
    const [owned, legacy] = recovered.workflow.programPlans[0]!.programSteps;

    assert.deepEqual(owned?.authorizedCalculationIds, ["CALC-1"]);
    assert.deepEqual(owned?.materializationIds, []);
    assert.deepEqual(owned?.outputIds, ["OUT-1"]);
    assert.equal(Object.prototype.hasOwnProperty.call(legacy, "authorizedCalculationIds"), false);
    assert.equal(Object.prototype.hasOwnProperty.call(legacy, "materializationIds"), false);
    assert.equal(Object.prototype.hasOwnProperty.call(legacy, "outputIds"), false);
  } catch (error) {
    failed = true;
    testFailure = error;
  } finally {
    process.chdir(originalWorkingDirectory);
    // A compiler child can retain the temporary cwd on Windows. Bound whole
    // tree retries instead of multiplying rm retries at every directory level.
    // Cleanup must not hide or replace a scientific/state assertion failure.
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
