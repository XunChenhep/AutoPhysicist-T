import assert from "node:assert/strict";
import test from "node:test";
import { OrchestratorService } from "../src/services/orchestrator.js";
import {
  buildProgramExecutionApprovalTarget,
  explicitProgramExecutionApprovalMatches,
  hasValidProgramExecutionApproval,
  normalizeProgramExecutionApprovalReceipts,
  recordProgramExecutionApproval,
  setProgramExecutionAwaitingApproval,
} from "../src/services/programExecutionApproval.js";
import type {
  ModelConfig,
  ResearchDerivationNote,
  ResearchProgramDraft,
  ResearchSession,
  ResearchWorkflowState,
  SessionMessage,
} from "../src/types.js";

function program(content = "print('approved package')\n"): ResearchProgramDraft {
  return {
    id: "api-program-approval-test",
    proposerModelId: "test-model",
    proposerLabel: "Test API",
    proposerType: "ai",
    title: "Approval test",
    summary: "A test-only package that is never executed.",
    language: "python",
    code: content,
    notebook: "",
    files: [{ path: "top-program.py", type: "python", content }],
    outputs: [],
    aiScores: [],
    aggregateScore: { correctness: 0, reproducibility: 0, researchValue: 0, total: 0 },
  };
}

function workflow(topProgram: ResearchProgramDraft): ResearchWorkflowState {
  return {
    stage: "program_feedback_choice",
    programs: [topProgram],
    topProgramId: topProgram.id,
  } as ResearchWorkflowState;
}

function session(topProgram: ResearchProgramDraft, autoResearchEnabled = true): ResearchSession {
  return {
    schemaVersion: "autophysicist-research-session-v1",
    id: "approval-session",
    title: "Approval session",
    createdAt: "2026-08-16T00:00:00.000Z",
    updatedAt: "2026-08-16T00:00:00.000Z",
    workspacePath: "X:\\approval-test",
    autoResearchEnabled,
    externalDataAcquisitionEnabled: false,
    workflow: workflow(topProgram),
    authors: [],
    documents: [],
    messages: [],
    pendingWrites: [],
    pendingCommands: [],
    isolatedRuns: [],
    activity: [],
  };
}

test("approval target is deterministic and any executed package-byte change invalidates it", () => {
  const original = buildProgramExecutionApprovalTarget("program-1", [
    { path: "worker.py", type: "python", content: "VALUE = 1\n" },
    { path: "top-program.py", type: "python", content: "from worker import VALUE\nprint(VALUE)\n" },
  ]);
  const reordered = buildProgramExecutionApprovalTarget("program-1", [
    { path: "top-program.py", type: "python", content: "from worker import VALUE\nprint(VALUE)\n" },
    { path: "worker.py", type: "python", content: "VALUE = 1" },
  ]);
  const changed = buildProgramExecutionApprovalTarget("program-1", [
    { path: "top-program.py", type: "python", content: "from worker import VALUE\nprint(VALUE)\n" },
    { path: "worker.py", type: "python", content: "VALUE = 2\n" },
  ]);

  assert.equal(original.packageSha256, reordered.packageSha256);
  assert.notEqual(original.packageSha256, changed.packageSha256);
  assert.equal(original.packageSha256.length, 64);
  assert.throws(
    () => buildProgramExecutionApprovalTarget("program-1", [
      { path: "Worker.py", type: "python", content: "VALUE = 1\n" },
      { path: "worker.py", type: "python", content: "VALUE = 2\n" },
    ]),
    /case-colliding path/,
  );
});

test("a persisted receipt authorizes only its exact program id and package hash", () => {
  const state = workflow(program());
  const target = buildProgramExecutionApprovalTarget("program-1", [
    { path: "top-program.py", type: "python", content: "print(1)\n" },
  ]);
  setProgramExecutionAwaitingApproval(state, target, "2026-08-16T00:00:00.000Z");

  assert.equal(hasValidProgramExecutionApproval(state, target), false);
  assert.equal(
    explicitProgramExecutionApprovalMatches(
      { approved: true, programId: target.programId, packageSha256: target.packageSha256 },
      target,
    ),
    true,
  );
  assert.equal(
    explicitProgramExecutionApprovalMatches(
      { approved: true, programId: target.programId, packageSha256: "0".repeat(64) },
      target,
    ),
    false,
  );

  const receipt = recordProgramExecutionApproval(
    state,
    target,
    "manual_endpoint",
    "2026-08-16T00:01:00.000Z",
  );
  assert.equal(receipt.programId, target.programId);
  assert.equal(receipt.packageSha256, target.packageSha256);
  assert.equal(state.programExecutionApprovalRequest, undefined);
  assert.equal(hasValidProgramExecutionApproval(state, target), true);
  assert.equal(hasValidProgramExecutionApproval(state, { ...target, programId: "program-2" }), false);
  assert.equal(
    hasValidProgramExecutionApproval(state, { ...target, packageSha256: "f".repeat(64) }),
    false,
  );
});

test("only well-formed user approval receipts survive persistence normalization", () => {
  const state = workflow(program());
  const target = buildProgramExecutionApprovalTarget("program-1", [
    { path: "top-program.py", type: "python", content: "print(1)\n" },
  ]);
  const valid = recordProgramExecutionApproval(
    state,
    target,
    "workflow_continue",
    "2026-08-16T00:01:00.000Z",
  );
  const normalized = normalizeProgramExecutionApprovalReceipts([
    valid,
    { ...valid, receiptId: "forged", approvedBy: "model" as "user" },
    { ...valid, receiptId: "bad-hash", packageSha256: "not-a-hash" },
  ]);
  assert.deepEqual(normalized, [valid]);
});

test("Auto Research without a receipt pauses before workspace preparation or runtime creation", async () => {
  const selectedProgram = program();
  const researchSession = session(selectedProgram, true);
  const calls: string[] = [];
  const storage = {
    async runSessionMutation<T>(_sessionId: string, operation: () => Promise<T>) {
      return operation();
    },
    async getSession() {
      return researchSession;
    },
    appendMessage(target: ResearchSession, input: Pick<SessionMessage, "role" | "content" | "modelId">) {
      target.messages.push({
        id: `message-${target.messages.length + 1}`,
        createdAt: new Date().toISOString(),
        ...input,
      });
    },
    logMessageActivity() {
      calls.push("message");
    },
    async saveSession(target: ResearchSession) {
      calls.push("save");
      return target;
    },
  };
  const programRuntime = {
    start() {
      calls.push("runtime-start");
      throw new Error("runtime must not start");
    },
    abort() {
      calls.push("runtime-abort");
    },
  };
  const service = new OrchestratorService(
    storage as never,
    programRuntime as never,
    {} as never,
    {} as never,
  );
  const internal = service as unknown as {
    prepareProgramValidationWorkspace(): Promise<never>;
    startBackgroundProgramCheck(
      targetSession: ResearchSession,
      models: ModelConfig[],
      derivation: ResearchDerivationNote,
      topProgram: ResearchProgramDraft,
      chairAiModelId?: string,
    ): Promise<ResearchSession>;
  };
  internal.prepareProgramValidationWorkspace = async () => {
    calls.push("prepare");
    throw new Error("workspace must not be prepared");
  };

  const saved = await internal.startBackgroundProgramCheck(
    researchSession,
    [],
    {} as ResearchDerivationNote,
    selectedProgram,
    "chair",
  );

  assert.equal(saved.autoResearchEnabled, false);
  assert.equal(saved.workflow.programRun, undefined);
  assert.equal(saved.workflow.programExecutionApprovalRequest?.status, "awaiting_approval");
  assert.equal(saved.workflow.programExecutionApprovalRequest?.programId, selectedProgram.id);
  assert.equal(calls.includes("prepare"), false);
  assert.equal(calls.includes("runtime-start"), false);
  assert.match(saved.messages.at(-1)?.content ?? "", /Package SHA-256: [a-f0-9]{64}/);
});

test("manual execution endpoint without its explicit approval object cannot reach preparation or spawn", async () => {
  const selectedProgram = program();
  const researchSession = session(selectedProgram, false);
  const calls: string[] = [];
  const storage = {
    async runSessionMutation<T>(_sessionId: string, operation: () => Promise<T>) {
      return operation();
    },
    appendMessage(target: ResearchSession, input: Pick<SessionMessage, "role" | "content" | "modelId">) {
      target.messages.push({
        id: `message-${target.messages.length + 1}`,
        createdAt: new Date().toISOString(),
        ...input,
      });
    },
    logMessageActivity() {
      calls.push("message");
    },
    async saveSession(target: ResearchSession) {
      calls.push("save");
      return target;
    },
  };
  const service = new OrchestratorService(
    storage as never,
    { abort() {}, start() { calls.push("runtime-start"); } } as never,
    {} as never,
    {} as never,
  );
  const internal = service as unknown as {
    prepareProgramValidationWorkspace(): Promise<never>;
  };
  internal.prepareProgramValidationWorkspace = async () => {
    calls.push("prepare");
    throw new Error("workspace must not be prepared");
  };

  const saved = await service.applyManualBoundedProgramExecution(researchSession, {
    modelId: "manual-test",
  });

  assert.equal(saved.autoResearchEnabled, false);
  assert.equal(saved.workflow.programRun, undefined);
  assert.equal(saved.workflow.programExecutionApprovalReceipts?.length ?? 0, 0);
  assert.equal(saved.workflow.programExecutionApprovalRequest?.status, "awaiting_approval");
  assert.equal(calls.includes("prepare"), false);
  assert.equal(calls.includes("runtime-start"), false);
});

test("an exact explicit approval is durably saved as a user receipt before execution can continue", async () => {
  const selectedProgram = program();
  const researchSession = session(selectedProgram, false);
  const target = buildProgramExecutionApprovalTarget(selectedProgram.id, selectedProgram.files ?? []);
  setProgramExecutionAwaitingApproval(researchSession.workflow, target, "2026-08-16T00:00:00.000Z");
  let savedReceiptCount = 0;
  const storage = {
    appendMessage(targetSession: ResearchSession, input: Pick<SessionMessage, "role" | "content" | "modelId">) {
      targetSession.messages.push({
        id: `message-${targetSession.messages.length + 1}`,
        createdAt: new Date().toISOString(),
        ...input,
      });
    },
    logMessageActivity() {},
    async saveSession(targetSession: ResearchSession) {
      savedReceiptCount = targetSession.workflow.programExecutionApprovalReceipts?.length ?? 0;
      return targetSession;
    },
  };
  const service = new OrchestratorService(storage as never, {} as never, {} as never, {} as never);
  const internal = service as unknown as {
    persistProgramExecutionApproval(
      targetSession: ResearchSession,
      topProgram: ResearchProgramDraft,
      source: "workflow_continue",
      modelId?: string,
    ): Promise<ResearchSession>;
  };

  const saved = await internal.persistProgramExecutionApproval(
    researchSession,
    selectedProgram,
    "workflow_continue",
    "chair",
  );

  assert.equal(savedReceiptCount, 1);
  assert.equal(saved.workflow.programExecutionApprovalRequest, undefined);
  assert.equal(saved.workflow.programExecutionApprovalReceipts?.[0]?.programId, selectedProgram.id);
  assert.equal(saved.workflow.programExecutionApprovalReceipts?.[0]?.packageSha256, target.packageSha256);
  assert.equal(saved.workflow.programExecutionApprovalReceipts?.[0]?.approvedBy, "user");
});
