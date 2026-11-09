import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { OrchestratorService } from "../src/services/orchestrator.js";
import type { ResearchSession } from "../src/types.js";

function finalizedSession(workspacePath: string, generatedFile: string): ResearchSession {
  const now = "2026-08-16T00:00:00.000Z";
  return {
    id: "final-cleanup-session",
    title: "Final cleanup transaction test",
    createdAt: now,
    updatedAt: now,
    workspacePath,
    autoResearchEnabled: false,
    externalDataAcquisitionEnabled: true,
    workflow: {
      stage: "final_report",
      artifactPolicy: {
        schemaVersion: "autophysicist-artifact-policy-v1",
        readiness: "internal_draft",
        generatedAt: now,
      },
      topicPrompt: "",
      topicSummary: "",
      topicNotes: [],
      documentSummary: "Accepted source digest",
      potentialDirections: [],
      literatureReferences: [],
      literatureCitationPlan: [],
      literatureSurveyNotes: [],
      literatureSurveyRound: 0,
      userScoringState: "skipped",
      ideas: [],
      ideaLedger: [],
      papers: [],
      programRun: {
        id: "program-run",
        status: "completed",
        startedAt: now,
        updatedAt: now,
        generatedFiles: [generatedFile],
      },
      finalReport: {
        id: "final-report-final-cle",
        createdAt: now,
        status: "completed",
        achievedLevel: "internal_only",
        contractAlignmentStatus: "aligned",
        implementationValidityStatus: "validated",
        scientificContributionReadiness: "internal_only",
        submissionBlockers: [],
        selectedIdeaId: "idea",
        selectedIdeaTitle: "Idea",
        completedStages: [],
        skippedStages: [],
        workflowStageSummary: [],
        keyArtifacts: [],
        remainingWarnings: [],
        summary: "Accepted final report",
        finalRecommendation: "Keep internal",
      },
      finalReportPath: path.join(workspacePath, "autophysicist-output", "final-cleanup-session", "final-report", "final-report.pdf"),
      finalReportMarkdownPath: path.join(workspacePath, "autophysicist-output", "final-cleanup-session", "final-report", "final-report.tex"),
      finalReportJsonPath: path.join(workspacePath, "autophysicist-output", "final-cleanup-session", "final-report", "final-report.json"),
      generationRun: {
        id: "final-run",
        kind: "final_report",
        status: "completed",
        participantModelIds: ["test-model"],
        chairAiModelId: "test-model",
        startedAt: now,
        updatedAt: now,
        finishedAt: now,
      },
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

function cleanupMethod(service: OrchestratorService) {
  return service as unknown as {
    cleanupFinalizedWorkflowTransientOutputs(
      session: ResearchSession,
      workspacePath: string,
    ): Promise<ResearchSession>;
  };
}

test("Final cleanup remaps the latest session without resurrecting concurrent source state", async () => {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "autophysicist-final-cleanup-"));
  const programCheckFile = path.join(
    root,
    "autophysicist-output",
    "final-cleanup-session",
    "program-check",
    "results",
    "measurement.csv",
  );
  await fs.promises.mkdir(path.dirname(programCheckFile), { recursive: true });
  await fs.promises.writeFile(programCheckFile, "x,y\n1,2\n", "utf8");
  const accepted = finalizedSession(root, programCheckFile);
  const latest = structuredClone(accepted);
  latest.workflow.documentSummary = "Digest replaced by a concurrent upload";
  let persisted: ResearchSession | undefined;
  const storage = {
    async runSessionMutation<T>(_sessionId: string, worker: () => Promise<T>) {
      return worker();
    },
    async getSession() {
      return structuredClone(latest);
    },
    async saveSession(session: ResearchSession) {
      persisted = structuredClone(session);
      return structuredClone(session);
    },
  };
  const service = new OrchestratorService(storage as never, {} as never, {} as never, {} as never);

  try {
    const cleaned = await cleanupMethod(service).cleanupFinalizedWorkflowTransientOutputs(accepted, root);
    const canonicalFile = path.join(
      root,
      "autophysicist-output",
      "final-cleanup-session",
      "program",
      "results",
      "measurement.csv",
    );
    assert.equal(cleaned.workflow.documentSummary, "Digest replaced by a concurrent upload");
    assert.equal(persisted?.workflow.documentSummary, "Digest replaced by a concurrent upload");
    assert.deepEqual(persisted?.workflow.programRun?.generatedFiles, [canonicalFile]);
    assert.equal(await fs.promises.readFile(canonicalFile, "utf8"), "x,y\n1,2\n");
    await assert.rejects(fs.promises.access(path.dirname(path.dirname(programCheckFile))));
  } finally {
    await fs.promises.rm(root, { recursive: true, force: true });
  }
});

test("Final cleanup retains program-check when the remapped latest session cannot be saved", async () => {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "autophysicist-final-cleanup-save-"));
  const programCheckFile = path.join(
    root,
    "autophysicist-output",
    "final-cleanup-session",
    "program-check",
    "results",
    "measurement.csv",
  );
  await fs.promises.mkdir(path.dirname(programCheckFile), { recursive: true });
  await fs.promises.writeFile(programCheckFile, "accepted evidence", "utf8");
  const accepted = finalizedSession(root, programCheckFile);
  const storage = {
    async runSessionMutation<T>(_sessionId: string, worker: () => Promise<T>) {
      return worker();
    },
    async getSession() {
      return structuredClone(accepted);
    },
    async saveSession() {
      throw new Error("injected remap save failure");
    },
  };
  const service = new OrchestratorService(storage as never, {} as never, {} as never, {} as never);

  try {
    await assert.rejects(
      cleanupMethod(service).cleanupFinalizedWorkflowTransientOutputs(accepted, root),
      /injected remap save failure/,
    );
    assert.equal(await fs.promises.readFile(programCheckFile, "utf8"), "accepted evidence");
  } finally {
    await fs.promises.rm(root, { recursive: true, force: true });
  }
});

test("Final cleanup skips deletion when a newer Final Report authority won the race", async () => {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "autophysicist-final-cleanup-rerun-"));
  const programCheckFile = path.join(
    root,
    "autophysicist-output",
    "final-cleanup-session",
    "program-check",
    "results",
    "measurement.csv",
  );
  await fs.promises.mkdir(path.dirname(programCheckFile), { recursive: true });
  await fs.promises.writeFile(programCheckFile, "accepted evidence", "utf8");
  const accepted = finalizedSession(root, programCheckFile);
  const latest = structuredClone(accepted);
  if (!latest.workflow.finalReport) {
    throw new Error("test fixture is missing its final report");
  }
  latest.workflow.finalReport.summary = "Newer rerun authority";
  let saveCalls = 0;
  const storage = {
    async runSessionMutation<T>(_sessionId: string, worker: () => Promise<T>) {
      return worker();
    },
    async getSession() {
      return structuredClone(latest);
    },
    async saveSession(session: ResearchSession) {
      saveCalls += 1;
      return session;
    },
  };
  const service = new OrchestratorService(storage as never, {} as never, {} as never, {} as never);

  try {
    const result = await cleanupMethod(service).cleanupFinalizedWorkflowTransientOutputs(accepted, root);
    assert.equal(result.workflow.finalReport?.summary, "Newer rerun authority");
    assert.equal(saveCalls, 0);
    assert.equal(await fs.promises.readFile(programCheckFile, "utf8"), "accepted evidence");
  } finally {
    await fs.promises.rm(root, { recursive: true, force: true });
  }
});
