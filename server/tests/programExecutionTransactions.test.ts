import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { OrchestratorService } from "../src/services/orchestrator.js";
import { PaperRunRuntimeRegistry } from "../src/services/paperRunRuntime.js";
import {
  buildProgramExecutionApprovalTarget,
  recordProgramExecutionApproval,
} from "../src/services/programExecutionApproval.js";
import { ProgramRunRuntimeRegistry } from "../src/services/programRunRuntime.js";
import type { StorageService } from "../src/services/storage.js";
import { WorkflowGenerationRunRuntimeRegistry } from "../src/services/workflowGenerationRunRuntime.js";
import type {
  ActivityEvent,
  ModelConfig,
  ResearchDataArtifact,
  ResearchDerivationNote,
  ResearchProgramDraft,
  ResearchSession,
  SessionMessage,
} from "../src/types.js";

function programDraft(): ResearchProgramDraft {
  const content = "from pathlib import Path\nPath('result.txt').write_text('ok\\n', encoding='utf-8')\n";
  return {
    id: "program-execution-transaction-program",
    proposerModelId: "chair",
    proposerLabel: "Chair",
    proposerType: "ai",
    title: "Program execution transaction fixture",
    summary: "Writes one deterministic result.",
    language: "python",
    code: content,
    notebook: "",
    files: [{ path: "top-program.py", type: "python", content }],
    outputs: ["result.txt"],
    aiScores: [],
    aggregateScore: { correctness: 0, reproducibility: 0, researchValue: 0, total: 0 },
  };
}

function programExecutionSession(workspacePath: string, id: string): ResearchSession {
  const now = new Date().toISOString();
  const program = programDraft();
  const derivation = {
    id: "program-execution-transaction-derivation",
    proposerModelId: "chair",
    proposerLabel: "Chair",
    proposerType: "ai",
    title: "Derivation",
    summary: "Accepted derivation.",
    figurePlan: [],
    rank: 1,
  } as ResearchDerivationNote;
  const data = {
    id: "program-execution-transaction-data",
    proposerModelId: "chair",
    proposerLabel: "Chair",
    proposerType: "ai",
    title: "Data",
    summary: "No external data are required.",
    dataRequired: false,
    generatedDataFiles: [],
    generatedDataEntries: [],
    rank: 1,
  } as ResearchDataArtifact;
  const session = {
    schemaVersion: "autophysicist-research-session-v1",
    id,
    title: "Program Execution transaction test",
    createdAt: now,
    updatedAt: now,
    workspacePath,
    autoResearchEnabled: false,
    externalDataAcquisitionEnabled: false,
    workflowRevision: 1,
    workflow: {
      stage: "program_feedback_choice",
      programs: [program],
      topProgramId: program.id,
      derivations: [derivation],
      topDerivationId: derivation.id,
      dataArtifacts: [data],
      topDataId: data.id,
      validationGateRepairRounds: {},
    },
    authors: [],
    documents: [],
    messages: [],
    pendingWrites: [],
    pendingCommands: [],
    isolatedRuns: [],
    activity: [],
  } as ResearchSession;
  recordProgramExecutionApproval(
    session.workflow,
    buildProgramExecutionApprovalTarget(program.id, program.files ?? []),
    "workflow_continue",
    now,
  );
  return session;
}

class TransactionStorage {
  private mutationTail: Promise<void> = Promise.resolve();
  failRunningSave = false;
  failNextTerminalCheckpointSave = false;
  terminalCheckpointSaveFailures = 0;
  runtimeInfoError: Error | undefined;

  constructor(public session: ResearchSession) {}

  async runSessionMutation<T>(_sessionId: string, operation: () => Promise<T>): Promise<T> {
    const previous = this.mutationTail;
    let release!: () => void;
    this.mutationTail = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      return await operation();
    } finally {
      release();
    }
  }

  async getSession(sessionId: string): Promise<ResearchSession> {
    assert.equal(sessionId, this.session.id);
    return structuredClone(this.session);
  }

  async saveSession(session: ResearchSession): Promise<ResearchSession> {
    if (this.failRunningSave && session.workflow.programRun?.status === "running") {
      throw new Error("injected running-marker persistence failure");
    }
    if (
      this.failNextTerminalCheckpointSave &&
      session.workflow.programCheck?.status === "execution_complete"
    ) {
      this.failNextTerminalCheckpointSave = false;
      this.terminalCheckpointSaveFailures += 1;
      throw new Error("injected terminal checkpoint persistence failure");
    }
    const saved = structuredClone(session);
    saved.workflowRevision = Math.max(
      Number(this.session.workflowRevision ?? 0) || 0,
      Number(session.workflowRevision ?? 0) || 0,
    ) + 1;
    saved.updatedAt = new Date().toISOString();
    this.session = saved;
    return structuredClone(saved);
  }

  async loadSettings(): Promise<{ workspacePath: string }> {
    return { workspacePath: this.session.workspacePath };
  }

  async getRuntimeInfo(): Promise<{ python: { executable: string } }> {
    if (this.runtimeInfoError) throw this.runtimeInfoError;
    return { python: { executable: "python" } };
  }

  appendMessage(
    session: ResearchSession,
    input: Omit<SessionMessage, "id" | "createdAt">,
  ): SessionMessage {
    const message = {
      id: `message-${session.messages.length + 1}`,
      createdAt: new Date().toISOString(),
      ...input,
    } as SessionMessage;
    session.messages.push(message);
    return message;
  }

  appendActivity(
    session: ResearchSession,
    input: Omit<ActivityEvent, "id" | "createdAt">,
  ): ActivityEvent {
    const activity = {
      id: `activity-${session.activity.length + 1}`,
      createdAt: new Date().toISOString(),
      ...input,
    } as ActivityEvent;
    session.activity.unshift(activity);
    return activity;
  }

  logMessageActivity(): void {}
}

type ProgramPreparation = {
  workspacePath: string;
  validationDirectory: string;
  programFileName: string;
  programPythonFiles: string[];
  expectedOutputs: string[];
  expectedGraphics: string[];
  baselineFiles: Set<string>;
  commandDisplay: string;
};

type ProgramExecutionInternals = {
  startBackgroundProgramCheck(
    session: ResearchSession,
    models: ModelConfig[],
    derivation: ResearchDerivationNote,
    program: ResearchProgramDraft,
    chairAiModelId?: string,
  ): Promise<ResearchSession>;
  prepareProgramValidationWorkspace(
    session: ResearchSession,
    program: ResearchProgramDraft,
    derivation: ResearchDerivationNote,
    runId: string,
  ): Promise<ProgramPreparation>;
  runProgramValidationInBackground(
    sessionId: string,
    runId: string,
    programId: string,
    validationDirectory: string,
    workspacePath: string,
    programFileName: string,
    programPythonFiles: string[],
    expectedOutputs: string[],
    expectedGraphics: string[],
    baselineFiles: Set<string>,
    chairAiModelId?: string,
  ): Promise<void>;
};

function harness(session: ResearchSession): {
  storage: TransactionStorage;
  registry: ProgramRunRuntimeRegistry;
  service: OrchestratorService;
  internal: ProgramExecutionInternals;
} {
  const storage = new TransactionStorage(session);
  const registry = new ProgramRunRuntimeRegistry();
  const service = new OrchestratorService(
    storage as unknown as StorageService,
    registry,
    new PaperRunRuntimeRegistry(),
    new WorkflowGenerationRunRuntimeRegistry(),
  );
  return {
    storage,
    registry,
    service,
    internal: service as unknown as ProgramExecutionInternals,
  };
}

const models = [{ id: "chair", label: "Chair" }] as ModelConfig[];

test("concurrent Program Execution admission stages and launches the approved package exactly once", async (t) => {
  const workspacePath = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-program-admission-"));
  t.after(async () => fs.rm(workspacePath, { recursive: true, force: true }));
  const baseSession = programExecutionSession(workspacePath, "program-admission-session");
  const { storage, registry, internal } = harness(structuredClone(baseSession));
  let preparationCount = 0;
  let backgroundLaunchCount = 0;
  internal.prepareProgramValidationWorkspace = async (session, _program, _derivation, runId) => {
    preparationCount += 1;
    const validationDirectory = path.join(
      workspacePath,
      "autophysicist-output",
      session.id,
      "program-check",
      runId,
    );
    await fs.mkdir(validationDirectory, { recursive: true });
    await fs.writeFile(path.join(validationDirectory, "top-program.py"), "print('ok')\n", "utf8");
    return {
      workspacePath,
      validationDirectory,
      programFileName: "top-program.py",
      programPythonFiles: ["top-program.py"],
      expectedOutputs: ["result.txt"],
      expectedGraphics: [],
      baselineFiles: new Set(["top-program.py"]),
      commandDisplay: "python top-program.py",
    };
  };
  internal.runProgramValidationInBackground = async () => {
    backgroundLaunchCount += 1;
  };

  const program = baseSession.workflow.programs[0]!;
  const derivation = baseSession.workflow.derivations[0]!;
  const [left, right] = await Promise.all([
    internal.startBackgroundProgramCheck(structuredClone(baseSession), models, derivation, program, "chair"),
    internal.startBackgroundProgramCheck(structuredClone(baseSession), models, derivation, program, "chair"),
  ]);

  assert.equal(preparationCount, 1);
  assert.equal(backgroundLaunchCount, 1);
  assert.equal(left.workflow.programRun?.id, right.workflow.programRun?.id);
  assert.equal(storage.session.workflow.programRun?.status, "running");
  assert.equal(registry.getBySession(baseSession.id)?.runId, storage.session.workflow.programRun?.id);
  registry.release(storage.session.workflow.programRun!.id);
});

test("a failed running-marker save removes the exact staged run directory and launches no runtime", async (t) => {
  const workspacePath = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-program-save-failure-"));
  t.after(async () => fs.rm(workspacePath, { recursive: true, force: true }));
  const session = programExecutionSession(workspacePath, "program-save-failure-session");
  const { storage, registry, internal } = harness(session);
  storage.failRunningSave = true;
  internal.prepareProgramValidationWorkspace = async (targetSession, _program, _derivation, runId) => {
    const validationDirectory = path.join(
      workspacePath,
      "autophysicist-output",
      targetSession.id,
      "program-check",
      runId,
    );
    await fs.mkdir(validationDirectory, { recursive: true });
    await fs.writeFile(path.join(validationDirectory, "partial.txt"), "partial\n", "utf8");
    return {
      workspacePath,
      validationDirectory,
      programFileName: "top-program.py",
      programPythonFiles: ["top-program.py"],
      expectedOutputs: [],
      expectedGraphics: [],
      baselineFiles: new Set(),
      commandDisplay: "python top-program.py",
    };
  };

  await assert.rejects(
    internal.startBackgroundProgramCheck(
      structuredClone(session),
      models,
      session.workflow.derivations[0]!,
      session.workflow.programs[0]!,
      "chair",
    ),
    /injected running-marker persistence failure/,
  );

  const programCheckRoot = path.join(
    workspacePath,
    "autophysicist-output",
    session.id,
    "program-check",
  );
  assert.deepEqual(await fs.readdir(programCheckRoot).catch(() => []), []);
  assert.equal(registry.getBySession(session.id), null);
  assert.equal(storage.session.workflow.programRun, undefined);
});

test("a partial staging failure is cleaned exactly and persists a tracked pre-launch checkpoint", async (t) => {
  const workspacePath = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-program-stage-failure-"));
  t.after(async () => fs.rm(workspacePath, { recursive: true, force: true }));
  const session = programExecutionSession(workspacePath, "program-stage-failure-session");
  const { storage, registry, internal } = harness(session);
  internal.prepareProgramValidationWorkspace = async (targetSession, _program, _derivation, runId) => {
    const validationDirectory = path.join(
      workspacePath,
      "autophysicist-output",
      targetSession.id,
      "program-check",
      runId,
    );
    await fs.mkdir(validationDirectory, { recursive: true });
    await fs.writeFile(path.join(validationDirectory, "partial.txt"), "partial\n", "utf8");
    throw new Error("injected staging failure");
  };

  const saved = await internal.startBackgroundProgramCheck(
    structuredClone(session),
    models,
    session.workflow.derivations[0]!,
    session.workflow.programs[0]!,
    "chair",
  );

  const programCheckRoot = path.join(
    workspacePath,
    "autophysicist-output",
    session.id,
    "program-check",
  );
  assert.deepEqual(await fs.readdir(programCheckRoot).catch(() => []), []);
  assert.equal(saved.workflow.programRun?.status, "failed");
  assert.match(saved.workflow.programRun?.summary ?? "", /staging failed before launch/i);
  assert.equal(saved.workflow.programRun?.absoluteCwd, "");
  assert.equal(saved.workflow.validationGateRepairRounds?.computation_review ?? 0, 0);
  assert.equal(registry.getBySession(session.id), null);
  assert.equal(storage.session.workflow.programRun?.id, saved.workflow.programRun?.id);
});

test("a pre-launch transport exception does not consume the scientific repair round", async (t) => {
  const workspacePath = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-program-transport-"));
  t.after(async () => fs.rm(workspacePath, { recursive: true, force: true }));
  const session = programExecutionSession(workspacePath, "program-transport-session");
  session.workflow.activeRepairPacket = {
    schemaVersion: "autophysicist-repair-packet-v1",
    repairId: "program-transport-repair",
    sourceGateId: "computation_review",
    sourceGateLabel: "Computation Review",
    targetRoute: "Program Execution",
    targetStage: "program_feedback_choice",
    mode: "automatic",
    attempt: 1,
    status: "active",
    summary: "Repeat Program Execution once.",
    issues: ["Prior execution needs factual replacement evidence."],
    artifactPaths: [],
    verdictHashes: ["a".repeat(64)],
    packetSha256: "b".repeat(64),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  const runId = "11111111-1111-4111-8111-111111111111";
  const validationDirectory = path.join(
    workspacePath,
    "autophysicist-output",
    session.id,
    "program-check",
    runId,
  );
  await fs.mkdir(validationDirectory, { recursive: true });
  await fs.writeFile(path.join(validationDirectory, "top-program.py"), "print('never launched')\n", "utf8");
  session.workflow.programRun = {
    id: runId,
    mode: "validation",
    status: "running",
    programId: session.workflow.programs[0]!.id,
    programTitle: session.workflow.programs[0]!.title,
    participantModelIds: ["chair"],
    chairAiModelId: "chair",
    command: "python top-program.py",
    absoluteCwd: validationDirectory,
    relativeCwd: path.relative(workspacePath, validationDirectory),
    timeoutSeconds: 60,
    expectedOutputs: [],
    startedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    generatedFiles: [],
    latestStdout: "",
    latestStderr: "",
    summary: "running",
    issues: [],
  };
  const { storage, registry, internal } = harness(session);
  storage.runtimeInfoError = new Error("injected Python runtime discovery failure");
  registry.start(runId, session.id, 60_000);

  await internal.runProgramValidationInBackground(
    session.id,
    runId,
    session.workflow.programs[0]!.id,
    validationDirectory,
    workspacePath,
    "top-program.py",
    ["top-program.py"],
    [],
    [],
    new Set(["top-program.py"]),
    "chair",
  );

  assert.equal(storage.session.workflow.validationGateRepairRounds?.computation_review ?? 0, 0);
  assert.equal(storage.session.workflow.programRun?.status, "failed");
  assert.match(storage.session.workflow.programRun?.summary ?? "", /failed before completion/i);
  assert.equal(registry.get(runId), null);
});

test("a terminal checkpoint persistence failure after child close does not consume the scientific repair round", async (t) => {
  const workspacePath = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-program-terminal-save-"));
  t.after(async () => fs.rm(workspacePath, { recursive: true, force: true }));
  const session = programExecutionSession(workspacePath, "program-terminal-save-session");
  session.workflow.activeRepairPacket = {
    schemaVersion: "autophysicist-repair-packet-v1",
    repairId: "program-terminal-save-repair",
    sourceGateId: "computation_review",
    sourceGateLabel: "Computation Review",
    targetRoute: "Program Execution",
    targetStage: "program_feedback_choice",
    mode: "automatic",
    attempt: 1,
    status: "active",
    summary: "Repeat Program Execution once.",
    issues: ["Prior execution needs factual replacement evidence."],
    artifactPaths: [],
    verdictHashes: ["e".repeat(64)],
    packetSha256: "f".repeat(64),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  const runId = "33333333-3333-4333-8333-333333333333";
  const validationDirectory = path.join(
    workspacePath,
    "autophysicist-output",
    session.id,
    "program-check",
    runId,
  );
  await fs.mkdir(validationDirectory, { recursive: true });
  await fs.writeFile(
    path.join(validationDirectory, "top-program.py"),
    "from pathlib import Path\nPath('result.txt').write_text('ok\\n', encoding='utf-8')\n",
    "utf8",
  );
  session.workflow.programRun = {
    id: runId,
    mode: "validation",
    status: "running",
    programId: session.workflow.programs[0]!.id,
    programTitle: session.workflow.programs[0]!.title,
    participantModelIds: ["chair"],
    chairAiModelId: "chair",
    command: "python top-program.py",
    absoluteCwd: validationDirectory,
    relativeCwd: path.relative(workspacePath, validationDirectory),
    timeoutSeconds: 60,
    expectedOutputs: ["result.txt"],
    startedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    generatedFiles: [],
    latestStdout: "",
    latestStderr: "",
    summary: "running",
    issues: [],
  };
  const { storage, registry, internal } = harness(session);
  storage.failNextTerminalCheckpointSave = true;
  registry.start(runId, session.id, 60_000);

  await internal.runProgramValidationInBackground(
    session.id,
    runId,
    session.workflow.programs[0]!.id,
    validationDirectory,
    workspacePath,
    "top-program.py",
    ["top-program.py"],
    ["result.txt"],
    [],
    new Set(["top-program.py"]),
    "chair",
  );

  assert.equal(storage.terminalCheckpointSaveFailures, 1);
  assert.equal(storage.session.workflow.validationGateRepairRounds?.computation_review ?? 0, 0);
  assert.equal(storage.session.workflow.programRun?.status, "failed");
  assert.match(
    storage.session.workflow.programRun?.summary ?? "",
    /terminal checkpoint persistence failure/i,
  );
  assert.equal(registry.get(runId), null);
});

test("a deterministic syntax-preflight terminal outcome consumes the active repair round", async (t) => {
  const workspacePath = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-program-terminal-"));
  t.after(async () => fs.rm(workspacePath, { recursive: true, force: true }));
  const session = programExecutionSession(workspacePath, "program-terminal-session");
  session.workflow.activeRepairPacket = {
    schemaVersion: "autophysicist-repair-packet-v1",
    repairId: "program-terminal-repair",
    sourceGateId: "computation_review",
    sourceGateLabel: "Computation Review",
    targetRoute: "Program Execution",
    targetStage: "program_feedback_choice",
    mode: "automatic",
    attempt: 1,
    status: "active",
    summary: "Repeat Program Execution once.",
    issues: ["Prior execution needs factual replacement evidence."],
    artifactPaths: [],
    verdictHashes: ["c".repeat(64)],
    packetSha256: "d".repeat(64),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  const runId = "22222222-2222-4222-8222-222222222222";
  const validationDirectory = path.join(
    workspacePath,
    "autophysicist-output",
    session.id,
    "program-check",
    runId,
  );
  await fs.mkdir(validationDirectory, { recursive: true });
  await fs.writeFile(path.join(validationDirectory, "top-program.py"), "def broken(:\n", "utf8");
  session.workflow.programRun = {
    id: runId,
    mode: "validation",
    status: "running",
    programId: session.workflow.programs[0]!.id,
    programTitle: session.workflow.programs[0]!.title,
    participantModelIds: ["chair"],
    chairAiModelId: "chair",
    command: "python top-program.py",
    absoluteCwd: validationDirectory,
    relativeCwd: path.relative(workspacePath, validationDirectory),
    timeoutSeconds: 60,
    expectedOutputs: [],
    startedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    generatedFiles: [],
    latestStdout: "",
    latestStderr: "",
    summary: "running",
    issues: [],
  };
  const { storage, registry, internal } = harness(session);
  registry.start(runId, session.id, 60_000);

  await internal.runProgramValidationInBackground(
    session.id,
    runId,
    session.workflow.programs[0]!.id,
    validationDirectory,
    workspacePath,
    "top-program.py",
    ["top-program.py"],
    [],
    [],
    new Set(["top-program.py"]),
    "chair",
  );

  assert.equal(storage.session.workflow.validationGateRepairRounds?.computation_review, 1);
  assert.equal(storage.session.workflow.programRun?.status, "failed");
  assert.match(storage.session.workflow.programRun?.summary ?? "", /syntax preflight failed/i);
  assert.equal(registry.get(runId), null);
});
