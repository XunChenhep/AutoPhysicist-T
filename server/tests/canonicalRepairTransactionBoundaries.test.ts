import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { OrchestratorService } from "../src/services/orchestrator.js";
import {
  buildProgramExecutionApprovalTarget,
  recordProgramExecutionApproval,
} from "../src/services/programExecutionApproval.js";
import type {
  ResearchDerivationNote,
  ResearchProgramDraft,
  ResearchRepairPacket,
  ResearchRepairReceipt,
  ResearchSession,
  SessionMessage,
} from "../src/types.js";

function repairSession(workspacePath: string, id: string): ResearchSession {
  const now = "2026-08-30T04:00:00.000Z";
  return {
    schemaVersion: "autophysicist-research-session-v1",
    id,
    title: "Canonical repair transaction boundary",
    createdAt: now,
    updatedAt: now,
    workspacePath,
    autoResearchEnabled: false,
    externalDataAcquisitionEnabled: false,
    workflow: {
      stage: "program_feedback_choice",
      topicPrompt: "transaction boundary",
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

function repairPacket(
  targetRoute: string,
  targetStage: ResearchRepairPacket["targetStage"],
  repairId = `repair-${targetStage}`,
): ResearchRepairPacket {
  const now = "2026-08-30T04:01:00.000Z";
  return {
    schemaVersion: "autophysicist-repair-packet-v1",
    repairId,
    sourceGateId: "computation_review",
    sourceGateLabel: "Computation Review",
    targetRoute,
    targetStage,
    mode: "automatic",
    attempt: 1,
    maxAttempts: 1,
    summary: `Repair ${targetRoute}.`,
    issues: [{ id: `${repairId}-issue`, text: "The routed artifact must be repaired." }],
    verdictArtifacts: [],
    packetSha256: repairId.padEnd(64, "a").slice(0, 64),
    status: "active",
    createdAt: now,
    updatedAt: now,
  };
}

function receiptFor(packet: ResearchRepairPacket, artifactId: string): ResearchRepairReceipt {
  return {
    schemaVersion: "autophysicist-repair-receipt-v1",
    repairId: packet.repairId,
    reviewedPacketSha256: packet.packetSha256,
    reviewedVerdictHashes: [],
    addressedIssueIds: packet.issues.map((issue) => issue.id),
    unresolvedIssueIds: [],
    revisedArtifactIds: [artifactId],
    effectiveChangeStatus: "changed",
    revisionEvidence: [{
      artifactId,
      changeKind: "content_changed",
      beforeSha256: "1".repeat(64),
      afterSha256: "2".repeat(64),
      summary: "The operation changed the routed artifact.",
    }],
    stageLabel: packet.targetRoute,
    createdAt: "2026-08-30T04:02:00.000Z",
  };
}

function appendMessage(
  session: ResearchSession,
  input: Pick<SessionMessage, "role" | "content" | "modelId">,
): void {
  session.messages.push({
    id: `message-${session.messages.length + 1}`,
    createdAt: new Date().toISOString(),
    ...input,
  });
}

function targetRollbackInternals(service: OrchestratorService): {
  withCanonicalRepairTargetRollback<T>(
    session: ResearchSession,
    stageLabel: string,
    operation: () => Promise<T>,
  ): Promise<T>;
} {
  return service as unknown as ReturnType<typeof targetRollbackInternals>;
}

test("manual Program Execution terminal success keeps new program-check evidence and spends the active repair round", async (t) => {
  const workspacePath = await fs.promises.mkdtemp(path.join(os.tmpdir(), "autophysicist-program-terminal-"));
  t.after(async () => fs.promises.rm(workspacePath, { recursive: true, force: true }));
  const session = repairSession(workspacePath, "manual-program-terminal-success");
  const packet = repairPacket("Program Execution", "program_feedback_choice");
  session.workflow.activeRepairPacket = packet;

  const program: ResearchProgramDraft = {
    id: "api-program-terminal-success",
    proposerModelId: "manual-api",
    proposerLabel: "Manual API",
    proposerType: "ai",
    title: "Terminal success program",
    summary: "Writes one factual result.",
    language: "python",
    code: "from pathlib import Path\nPath('result.txt').write_text('new evidence\\n', encoding='utf-8')\n",
    notebook: "",
    files: [{
      path: "top-program.py",
      type: "python",
      content: "from pathlib import Path\nPath('result.txt').write_text('new evidence\\n', encoding='utf-8')\n",
    }],
    outputs: ["result.txt"],
    aiScores: [],
    aggregateScore: { correctness: 0, reproducibility: 0, researchValue: 0, total: 0 },
  };
  const derivation = {
    id: "derivation-terminal-success",
    title: "Derivation",
    summary: "Accepted upstream derivation.",
    proposerModelId: "manual-api",
    proposerLabel: "Manual API",
    proposerType: "ai",
    rank: 1,
  } as ResearchDerivationNote;
  session.workflow.programs = [program];
  session.workflow.topProgramId = program.id;
  session.workflow.derivations = [derivation];
  session.workflow.topDerivationId = derivation.id;
  const approvalTarget = buildProgramExecutionApprovalTarget(program.id, program.files ?? []);
  recordProgramExecutionApproval(
    session.workflow,
    approvalTarget,
    "manual_endpoint",
    "2026-08-30T04:03:00.000Z",
  );

  const storage = {
    loadSettings: async () => ({ workspacePath }),
    getSession: async () => session,
    getRuntimeInfo: async () => ({ python: { executable: "python" } }),
    saveSession: async (target: ResearchSession) => target,
    runSessionMutation: async <T>(_sessionId: string, operation: () => Promise<T>) => operation(),
    appendMessage,
    logMessageActivity: () => undefined,
  };
  const service = new OrchestratorService(storage as never, {} as never, {} as never, {} as never);
  const internal = service as unknown as {
    prepareProgramValidationWorkspace(
      targetSession: ResearchSession,
      topProgram: ResearchProgramDraft,
      topDerivation: ResearchDerivationNote,
      runId: string,
    ): Promise<{
      workspacePath: string;
      validationDirectory: string;
      programFileName: string;
      programPythonFiles: string[];
      expectedOutputs: string[];
      expectedGraphics: string[];
      baselineFiles: Set<string>;
      commandDisplay: string;
    }>;
  };
  internal.prepareProgramValidationWorkspace = async (_session, topProgram, _derivation, runId) => {
    const validationDirectory = path.join(
      workspacePath,
      "autophysicist-output",
      session.id,
      "program-check",
      runId,
    );
    await fs.promises.mkdir(validationDirectory, { recursive: true });
    await fs.promises.writeFile(
      path.join(validationDirectory, "top-program.py"),
      topProgram.files?.[0]?.content ?? topProgram.code,
      "utf8",
    );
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

  const saved = await service.applyManualBoundedProgramExecution(session, { modelId: "manual-api" });

  assert.equal(saved.workflow.programRun?.status, "completed");
  assert.equal(saved.workflow.programCheck?.status, "execution_complete");
  assert.equal(saved.workflow.activeRepairPacket?.repairId, packet.repairId);
  assert.equal(saved.workflow.activeRepairPacket?.status, "active");
  assert.equal(saved.workflow.validationGateRepairRounds?.computation_review, 1);
  assert.equal(saved.workflow.activeRepairReceipt, undefined);
  assert.equal(
    await fs.promises.stat(path.join(saved.workflow.programRun!.absoluteCwd, "result.txt"))
      .then(() => true, () => false),
    true,
  );
});

test("an ordinary repair-target writer restores old bytes on throw but keeps a successful return without a receipt", async (t) => {
  const workspacePath = await fs.promises.mkdtemp(path.join(os.tmpdir(), "autophysicist-ordinary-writer-"));
  t.after(async () => fs.promises.rm(workspacePath, { recursive: true, force: true }));
  const session = repairSession(workspacePath, "ordinary-writer-boundary");
  session.workflow.activeRepairPacket = repairPacket("Data Contract", "data_contract");
  const storage = {
    loadSettings: async () => ({ workspacePath }),
    getSession: async () => session,
    runSessionMutation: async <T>(_sessionId: string, operation: () => Promise<T>) => operation(),
  };
  const service = new OrchestratorService(storage as never, {} as never, {} as never, {} as never);
  const internal = targetRollbackInternals(service);
  const directory = path.join(workspacePath, "autophysicist-output", session.id, "data-contract");
  const canonicalPath = path.join(directory, "data-contract.json");
  await fs.promises.mkdir(directory, { recursive: true });
  await fs.promises.writeFile(canonicalPath, "old bytes\n", "utf8");

  await assert.rejects(
    internal.withCanonicalRepairTargetRollback(session, "Data Contract", async () => {
      await fs.promises.writeFile(canonicalPath, "failed candidate\n", "utf8");
      throw new Error("manual writer failed before its terminal save");
    }),
    /manual writer failed/,
  );
  assert.equal(await fs.promises.readFile(canonicalPath, "utf8"), "old bytes\n");

  await internal.withCanonicalRepairTargetRollback(session, "Data Contract", async () => {
    await fs.promises.writeFile(canonicalPath, "successful result\n", "utf8");
    return session;
  });
  assert.equal(await fs.promises.readFile(canonicalPath, "utf8"), "successful result\n");
  assert.equal(session.workflow.activeRepairReceipt, undefined);
});

test("a source-review terminal save or close failure restores the old canonical verdict bytes", async (t) => {
  const workspacePath = await fs.promises.mkdtemp(path.join(os.tmpdir(), "autophysicist-source-review-bytes-"));
  t.after(async () => fs.promises.rm(workspacePath, { recursive: true, force: true }));
  const session = repairSession(workspacePath, "source-review-byte-rollback");
  session.workflow.activeRepairPacket = repairPacket("Program Execution", "program_feedback_choice");
  const storage = {
    loadSettings: async () => ({ workspacePath }),
    getSession: async () => session,
    runSessionMutation: async <T>(_sessionId: string, operation: () => Promise<T>) => operation(),
  };
  const service = new OrchestratorService(storage as never, {} as never, {} as never, {} as never);
  const internal = targetRollbackInternals(service);
  const directory = path.join(workspacePath, "autophysicist-output", session.id, "computation-review");
  const canonicalPath = path.join(directory, "computation_review.json");
  await fs.promises.mkdir(directory, { recursive: true });
  await fs.promises.writeFile(canonicalPath, "old source verdict\n", "utf8");

  await assert.rejects(
    internal.withCanonicalRepairTargetRollback(session, "Computation Review", async () => {
      await fs.promises.writeFile(canonicalPath, "new but not durable\n", "utf8");
      throw new Error("source review close save failed");
    }),
    /source review close save failed/,
  );
  assert.equal(await fs.promises.readFile(canonicalPath, "utf8"), "old source verdict\n");
});

test("concurrent operation scopes cannot consume or clear each other's staged receipt", async (t) => {
  const workspacePath = await fs.promises.mkdtemp(path.join(os.tmpdir(), "autophysicist-operation-scope-"));
  t.after(async () => fs.promises.rm(workspacePath, { recursive: true, force: true }));
  const session = repairSession(workspacePath, "operation-scope-isolation");
  const packet = repairPacket("Data Contract", "data_contract", "repair-scope-isolation");
  const service = new OrchestratorService({} as never, {} as never, {} as never, {} as never);
  const internal = service as unknown as {
    createCanonicalRepairOperationScope(targetSession: ResearchSession): string;
    stageCanonicalRepairCompletion(
      targetSession: ResearchSession,
      packet: ResearchRepairPacket,
      options: { scope: string; receipt: ResearchRepairReceipt; receiptNeedsCommit: boolean },
    ): void;
    findStagedCanonicalRepairCompletion(
      targetSession: ResearchSession,
      scope: string,
    ): { repairId: string; receipt?: ResearchRepairReceipt } | undefined;
    clearStagedCanonicalRepairCompletionsForScope(sessionId: string, scope: string): void;
    stagedCanonicalRepairCompletions: Map<string, unknown>;
  };
  const scopeA = internal.createCanonicalRepairOperationScope(session);
  const scopeB = internal.createCanonicalRepairOperationScope(session);
  assert.notEqual(scopeA, scopeB);

  session.workflow.activeRepairPacket = packet;
  internal.stageCanonicalRepairCompletion(session, packet, {
    scope: scopeA,
    receipt: receiptFor(packet, "data-contract-a"),
    receiptNeedsCommit: true,
  });
  internal.stageCanonicalRepairCompletion(session, packet, {
    scope: scopeB,
    receipt: receiptFor(packet, "data-contract-b"),
    receiptNeedsCommit: true,
  });

  assert.equal(internal.findStagedCanonicalRepairCompletion(session, scopeA)?.receipt?.revisedArtifactIds[0], "data-contract-a");
  assert.equal(internal.findStagedCanonicalRepairCompletion(session, scopeB)?.receipt?.revisedArtifactIds[0], "data-contract-b");
  internal.clearStagedCanonicalRepairCompletionsForScope(session.id, scopeA);
  assert.equal(internal.findStagedCanonicalRepairCompletion(session, scopeB)?.receipt?.repairId, packet.repairId);
  assert.equal(internal.stagedCanonicalRepairCompletions.size, 1);
});

test("canonical repair registry declares source and literature artifact roots", () => {
  const service = new OrchestratorService({} as never, {} as never, {} as never, {} as never);
  const internal = service as unknown as {
    canonicalRepairTargetArtifactPaths(stageLabel: string): string[];
  };
  assert.deepEqual(
    internal.canonicalRepairTargetArtifactPaths("Source Resolution"),
    ["source-resolution", "source-formula-ledger"],
  );
  assert.deepEqual(
    internal.canonicalRepairTargetArtifactPaths("Source Digest"),
    ["source-resolution", "source-formula-ledger"],
  );
  assert.deepEqual(
    internal.canonicalRepairTargetArtifactPaths("Source Formula Ledger"),
    ["source-resolution", "source-formula-ledger"],
  );
  assert.deepEqual(internal.canonicalRepairTargetArtifactPaths("Literature Survey"), ["literature-survey"]);
});

test("program rollback rejects a Python file whose parent directory is a symbolic link", async (t) => {
  const workspacePath = await fs.promises.mkdtemp(path.join(os.tmpdir(), "autophysicist-symlink-parent-"));
  const externalPath = await fs.promises.mkdtemp(path.join(os.tmpdir(), "autophysicist-symlink-external-"));
  t.after(async () => {
    await fs.promises.rm(workspacePath, { recursive: true, force: true });
    await fs.promises.rm(externalPath, { recursive: true, force: true });
  });
  const session = repairSession(workspacePath, "program-symlink-parent");
  session.workflow.activeRepairPacket = repairPacket("Code Generation", "program_feedback_choice");
  session.workflow.programs = [{
    id: "api-program-symlink-parent",
    proposerModelId: "manual-api",
    proposerLabel: "Manual API",
    proposerType: "ai",
    title: "Symlink parent package",
    summary: "Must never follow an external package directory.",
    language: "python",
    code: "from nested.helper import VALUE\nprint(VALUE)\n",
    notebook: "",
    files: [
      { path: "top-program.py", type: "python", content: "from nested.helper import VALUE\nprint(VALUE)\n" },
      { path: "nested/helper.py", type: "python", content: "VALUE = 1\n" },
    ],
    outputs: [],
    aiScores: [],
    aggregateScore: { correctness: 0, reproducibility: 0, researchValue: 0, total: 0 },
  }];
  session.workflow.topProgramId = "api-program-symlink-parent";

  const outputRoot = path.join(workspacePath, "autophysicist-output", session.id);
  await fs.promises.mkdir(outputRoot, { recursive: true });
  await fs.promises.writeFile(path.join(externalPath, "helper.py"), "VALUE = 'external'\n", "utf8");
  try {
    await fs.promises.symlink(
      externalPath,
      path.join(outputRoot, "nested"),
      process.platform === "win32" ? "junction" : "dir",
    );
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (["EPERM", "EACCES", "ENOSYS"].includes(code ?? "")) {
      t.skip(`symlink creation is unavailable: ${code}`);
      return;
    }
    throw error;
  }

  const storage = {
    loadSettings: async () => ({ workspacePath }),
    getSession: async () => session,
    runSessionMutation: async <T>(_sessionId: string, operation: () => Promise<T>) => operation(),
  };
  const service = new OrchestratorService(storage as never, {} as never, {} as never, {} as never);
  const internal = targetRollbackInternals(service);
  let operationCalled = false;
  await assert.rejects(
    internal.withCanonicalRepairTargetRollback(session, "Code Generation", async () => {
      operationCalled = true;
      return session;
    }),
    /symbolic link|symlink/i,
  );
  assert.equal(operationCalled, false);
  assert.equal(await fs.promises.readFile(path.join(externalPath, "helper.py"), "utf8"), "VALUE = 'external'\n");
});
