import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  OrchestratorService,
  workflowAuthorityCommitToken,
} from "../src/services/orchestrator.js";
import type {
  ResearchProgramDraft,
  ResearchRepairPacket,
  ResearchSession,
  ResearchWorkflowGenerationRunState,
} from "../src/types.js";

function programGenerationSession(
  workspacePath: string,
  runId: string,
  status: ResearchWorkflowGenerationRunState["status"] = "running",
): ResearchSession {
  const now = "2026-08-30T08:00:00.000Z";
  return {
    schemaVersion: "autophysicist-research-session-v1",
    id: "program-generation-candidate-session",
    title: "Program candidate transaction",
    createdAt: now,
    updatedAt: now,
    workspacePath,
    autoResearchEnabled: false,
    externalDataAcquisitionEnabled: false,
    workflow: {
      stage: "program_feedback_choice",
      topicPrompt: "Program candidate transaction",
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
      plans: [],
      derivations: [],
      programPlans: [],
      programs: [],
      dataArtifacts: [],
      validationGateRepairRounds: {},
      generationRun: {
        id: runId,
        kind: "program",
        status,
        participantModelIds: ["test-model"],
        chairAiModelId: "test-model",
        startedAt: now,
        updatedAt: now,
        lastProgressAt: now,
        summary: status,
        issues: [],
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

function programDraft(): ResearchProgramDraft {
  return {
    id: "candidate-program",
    proposerModelId: "test-model",
    proposerLabel: "Test model",
    proposerType: "ai",
    title: "Candidate package",
    summary: "A two-module candidate package.",
    language: "python",
    code: "from support.helper import answer\nprint(answer())\n",
    notebook: "",
    files: [
      {
        path: "top-program.py",
        type: "python",
        content: "from support.helper import answer\nprint(answer())\n",
      },
      {
        path: "support/helper.py",
        type: "python",
        content: "def answer():\n    return 42\n",
      },
    ],
    outputs: ["stdout"],
    aiScores: [],
    aggregateScore: {
      correctness: 0,
      reproducibility: 0,
      researchValue: 0,
      total: 0,
    },
  };
}

function generationTransactionInternals(service: OrchestratorService): {
  finalizeGenerationRunSession(
    sessionId: string,
    runId: string,
    updater: (
      session: ResearchSession,
      generationRun: ResearchWorkflowGenerationRunState,
    ) => Promise<void> | void,
  ): Promise<ResearchSession | null>;
  finalizeGenerationRunWithWorkflowFiles(
    sessionId: string,
    runId: string,
    authorityToken: string,
    authoritySessionSnapshot: ResearchSession,
    entries: Array<{ sourcePath: string; targetPath: string }>,
    updater: (
      session: ResearchSession,
      generationRun: ResearchWorkflowGenerationRunState,
    ) => Promise<void> | void,
  ): Promise<ResearchSession | null>;
  persistProgramDraftToWorkspace(
    session: ResearchSession,
    program: ResearchProgramDraft,
    outputDirectoryOverride?: string,
  ): Promise<void>;
} {
  return service as unknown as ReturnType<typeof generationTransactionInternals>;
}

test("a stopped generation run cannot late-finalize its session", async () => {
  const workspacePath = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-stopped-finalize-"));
  try {
    const session = programGenerationSession(workspacePath, "stopped-run", "stopped");
    let updaterCalled = false;
    let saves = 0;
    const storage = {
      runSessionMutation: async <T>(_sessionId: string, operation: () => Promise<T>) => operation(),
      getSession: async () => session,
      saveSession: async (target: ResearchSession) => {
        saves += 1;
        return target;
      },
    };
    const service = new OrchestratorService(storage as never, {} as never, {} as never, {} as never);

    const result = await generationTransactionInternals(service).finalizeGenerationRunSession(
      session.id,
      "stopped-run",
      () => {
        updaterCalled = true;
      },
    );

    assert.equal(result, null);
    assert.equal(updaterCalled, false);
    assert.equal(saves, 0);
    assert.equal(session.workflow.generationRun?.status, "stopped");
  } finally {
    await fs.rm(workspacePath, { recursive: true, force: true });
  }
});

test("a taken-over run cannot promote its candidate over the current winner", async () => {
  const workspacePath = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-program-takeover-"));
  try {
    const authoritySnapshot = programGenerationSession(workspacePath, "old-run");
    const currentSession = programGenerationSession(workspacePath, "new-run");
    const candidatePath = path.join(workspacePath, "candidate", "top-program.py");
    const canonicalPath = path.join(
      workspacePath,
      "autophysicist-output",
      currentSession.id,
      "top-program.py",
    );
    await fs.mkdir(path.dirname(candidatePath), { recursive: true });
    await fs.mkdir(path.dirname(canonicalPath), { recursive: true });
    await fs.writeFile(candidatePath, "print('late old run')\n", "utf8");
    await fs.writeFile(canonicalPath, "print('new winner')\n", "utf8");
    let updaterCalled = false;
    let saves = 0;
    const storage = {
      runSessionMutation: async <T>(_sessionId: string, operation: () => Promise<T>) => operation(),
      getSession: async () => currentSession,
      saveSession: async (target: ResearchSession) => {
        saves += 1;
        return target;
      },
    };
    const service = new OrchestratorService(storage as never, {} as never, {} as never, {} as never);

    const result = await generationTransactionInternals(service).finalizeGenerationRunWithWorkflowFiles(
      currentSession.id,
      "old-run",
      workflowAuthorityCommitToken(authoritySnapshot),
      authoritySnapshot,
      [{ sourcePath: candidatePath, targetPath: canonicalPath }],
      () => {
        updaterCalled = true;
      },
    );

    assert.equal(result, null);
    assert.equal(updaterCalled, false);
    assert.equal(saves, 0);
    assert.equal(await fs.readFile(canonicalPath, "utf8"), "print('new winner')\n");
  } finally {
    await fs.rm(workspacePath, { recursive: true, force: true });
  }
});

test("authority loss at the in-promotion fence restores the accepted program", async () => {
  const workspacePath = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-program-mid-commit-"));
  try {
    const preflightSession = programGenerationSession(workspacePath, "old-run");
    const takenOverSession = programGenerationSession(workspacePath, "new-run");
    const candidatePath = path.join(workspacePath, "candidate", "top-program.py");
    const canonicalPath = path.join(
      workspacePath,
      "autophysicist-output",
      preflightSession.id,
      "top-program.py",
    );
    await fs.mkdir(path.dirname(candidatePath), { recursive: true });
    await fs.mkdir(path.dirname(canonicalPath), { recursive: true });
    await fs.writeFile(candidatePath, "print('late old run')\n", "utf8");
    await fs.writeFile(canonicalPath, "print('accepted winner')\n", "utf8");
    let updaterCalled = false;
    let saves = 0;
    const storage = {
      runSessionMutation: async <T>(_sessionId: string, operation: () => Promise<T>) => operation(),
      getSession: async () => preflightSession,
      readSessionAuthorityRecord: async () => takenOverSession,
      saveSession: async (target: ResearchSession) => {
        saves += 1;
        return target;
      },
    };
    const service = new OrchestratorService(storage as never, {} as never, {} as never, {} as never);

    const result = await generationTransactionInternals(service).finalizeGenerationRunWithWorkflowFiles(
      preflightSession.id,
      "old-run",
      workflowAuthorityCommitToken(preflightSession),
      structuredClone(preflightSession),
      [{ sourcePath: candidatePath, targetPath: canonicalPath }],
      () => {
        updaterCalled = true;
      },
    );

    assert.equal(result, null);
    assert.equal(updaterCalled, false);
    assert.equal(saves, 0);
    assert.equal(await fs.readFile(canonicalPath, "utf8"), "print('accepted winner')\n");
  } finally {
    await fs.rm(workspacePath, { recursive: true, force: true });
  }
});

test("a failed session commit rolls promoted program files back to the prior winner", async () => {
  const workspacePath = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-program-rollback-"));
  try {
    const session = programGenerationSession(workspacePath, "candidate-run");
    const candidatePath = path.join(workspacePath, "candidate", "top-program.py");
    const canonicalPath = path.join(
      workspacePath,
      "autophysicist-output",
      session.id,
      "top-program.py",
    );
    await fs.mkdir(path.dirname(candidatePath), { recursive: true });
    await fs.mkdir(path.dirname(canonicalPath), { recursive: true });
    await fs.writeFile(candidatePath, "print('candidate')\n", "utf8");
    await fs.writeFile(canonicalPath, "print('accepted winner')\n", "utf8");
    const storage = {
      runSessionMutation: async <T>(_sessionId: string, operation: () => Promise<T>) => operation(),
      getSession: async () => session,
      readSessionAuthorityRecord: async () => session,
      saveSession: async () => {
        throw new Error("session save failed");
      },
    };
    const service = new OrchestratorService(storage as never, {} as never, {} as never, {} as never);

    await assert.rejects(
      generationTransactionInternals(service).finalizeGenerationRunWithWorkflowFiles(
        session.id,
        "candidate-run",
        workflowAuthorityCommitToken(session),
        structuredClone(session),
        [{ sourcePath: candidatePath, targetPath: canonicalPath }],
        (_session, generationRun) => {
          generationRun.status = "completed";
        },
      ),
      /session save failed/,
    );

    assert.equal(await fs.readFile(canonicalPath, "utf8"), "print('accepted winner')\n");
  } finally {
    await fs.rm(workspacePath, { recursive: true, force: true });
  }
});

test("a Code Generation repair without its exact staged receipt cannot replace canonical files", async () => {
  const workspacePath = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-program-receipt-fence-"));
  try {
    const session = programGenerationSession(workspacePath, "repair-run");
    const now = "2026-08-30T08:01:00.000Z";
    session.workflow.activeRepairPacket = {
      schemaVersion: "autophysicist-repair-packet-v1",
      repairId: "code-generation-repair",
      sourceGateId: "computation_review",
      sourceGateLabel: "Computation Review",
      targetRoute: "Code Generation",
      targetStage: "program_feedback_choice",
      mode: "automatic",
      attempt: 1,
      maxAttempts: 1,
      summary: "Repair the complete generated package.",
      issues: [{ id: "code-issue", text: "The accepted package must be revised." }],
      verdictArtifacts: [],
      packetSha256: "a".repeat(64),
      status: "active",
      createdAt: now,
      updatedAt: now,
    } satisfies ResearchRepairPacket;
    const candidatePath = path.join(workspacePath, "candidate", "top-program.py");
    const canonicalPath = path.join(
      workspacePath,
      "autophysicist-output",
      session.id,
      "top-program.py",
    );
    await fs.mkdir(path.dirname(candidatePath), { recursive: true });
    await fs.mkdir(path.dirname(canonicalPath), { recursive: true });
    await fs.writeFile(candidatePath, "print('unreceipted repair')\n", "utf8");
    await fs.writeFile(canonicalPath, "print('accepted winner')\n", "utf8");
    let updaterCalled = false;
    const storage = {
      runSessionMutation: async <T>(_sessionId: string, operation: () => Promise<T>) => operation(),
      getSession: async () => session,
      saveSession: async (target: ResearchSession) => target,
    };
    const service = new OrchestratorService(storage as never, {} as never, {} as never, {} as never);

    await assert.rejects(
      generationTransactionInternals(service).finalizeGenerationRunWithWorkflowFiles(
        session.id,
        "repair-run",
        workflowAuthorityCommitToken(session),
        structuredClone(session),
        [{ sourcePath: candidatePath, targetPath: canonicalPath }],
        () => {
          updaterCalled = true;
        },
      ),
      /cannot commit without its exact staged Repair Receipt/,
    );

    assert.equal(updaterCalled, false);
    assert.equal(await fs.readFile(canonicalPath, "utf8"), "print('accepted winner')\n");
  } finally {
    await fs.rm(workspacePath, { recursive: true, force: true });
  }
});

test("program persistence can stage a complete package without touching canonical files", async () => {
  const workspacePath = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-program-candidate-"));
  try {
    const session = programGenerationSession(workspacePath, "candidate-run");
    const canonicalRoot = path.join(workspacePath, "autophysicist-output", session.id);
    const candidateRoot = path.join(canonicalRoot, ".program-generation.pending-test");
    const canonicalEntry = path.join(canonicalRoot, "top-program.py");
    await fs.mkdir(candidateRoot, { recursive: true });
    await fs.writeFile(canonicalEntry, "print('accepted winner')\n", "utf8");
    const storage = {
      loadSettings: async () => ({ workspacePath }),
      writeFileDirect: async (
        _session: ResearchSession,
        input: { absolutePath: string; content: string },
      ) => {
        await fs.mkdir(path.dirname(input.absolutePath), { recursive: true });
        await fs.writeFile(input.absolutePath, input.content, "utf8");
      },
    };
    const service = new OrchestratorService(storage as never, {} as never, {} as never, {} as never);

    await generationTransactionInternals(service).persistProgramDraftToWorkspace(
      session,
      programDraft(),
      candidateRoot,
    );

    assert.equal(await fs.readFile(canonicalEntry, "utf8"), "print('accepted winner')\n");
    assert.match(await fs.readFile(path.join(candidateRoot, "top-program.py"), "utf8"), /answer/);
    assert.match(await fs.readFile(path.join(candidateRoot, "support", "helper.py"), "utf8"), /return 42/);
  } finally {
    await fs.rm(workspacePath, { recursive: true, force: true });
  }
});
