import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { OrchestratorService, workflowAuthorityCommitToken } from "../src/services/orchestrator.js";
import { ProgramRunRuntimeRegistry } from "../src/services/programRunRuntime.js";
import { PaperRunRuntimeRegistry } from "../src/services/paperRunRuntime.js";
import { WorkflowGenerationRunRuntimeRegistry } from "../src/services/workflowGenerationRunRuntime.js";
import type { ModelConfig, ResearchSession } from "../src/types.js";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((accept, decline) => {
    resolve = accept;
    reject = decline;
  });
  return { promise, resolve, reject };
}

function recoverySession(): ResearchSession {
  const now = "2026-09-07T10:00:00.000Z";
  return {
    schemaVersion: "autophysicist-research-session-v1",
    id: "recovery-audit-session",
    title: "Isolated recovery audit",
    createdAt: now,
    updatedAt: now,
    workspacePath: "C:\\temporary-workspace",
    workflowRevision: 1,
    autoResearchEnabled: true,
    externalDataAcquisitionEnabled: false,
    authors: [], documents: [], messages: [], activity: [],
    pendingWrites: [], pendingCommands: [], isolatedRuns: [],
    workflow: {
      stage: "program_feedback_choice",
      topicSummary: "Accepted topic", documentSummary: "Accepted source",
      topicPrompt: "Recovery audit", topicNotes: [], potentialDirections: [],
      literatureReferences: [], literatureCitationPlan: [], literatureSurveyNotes: [],
      ideas: [{ id: "idea-1", title: "Accepted idea", summary: "Accepted idea summary" }], selectedIdeaId: "idea-1",
      ideaLedger: [], topIdeaIds: [], rejectedIdeaIds: [],
      plans: [{ id: "plan-1", title: "Accepted plan" }], selectedPlanId: "plan-1",
      derivations: [{ id: "derivation-1", title: "Accepted derivation" }], topDerivationId: "derivation-1",
      programPlans: [], programs: [{ id: "program-1", title: "Accepted package", outputs: [] }],
      topProgramId: "program-1", dataArtifacts: [],
      papers: [{ id: "accepted-paper", title: "Accepted manuscript", rank: 1 }],
      topPaperId: "accepted-paper",
      validationGateRepairRounds: { computation_review: 0 },
      programRun: {
        id: "program-run-1", mode: "validation", status: "running", programId: "program-1",
        participantModelIds: ["test-model"], chairAiModelId: "test-model",
        startedAt: now, updatedAt: now, generatedFiles: [], issues: [],
      },
      paperRun: {
        id: "paper-run-1", mode: "draft", status: "running",
        participantModelIds: ["test-model"], chairAiModelId: "test-model",
        startedAt: now, updatedAt: now, issues: [],
      },
    },
  } as unknown as ResearchSession;
}

function recoveryHarness() {
  let persisted = recoverySession();
  let saves = 0;
  const savedSnapshots: ResearchSession[] = [];
  const storage = {
    runSessionMutation: async <T>(_sessionId: string, worker: () => Promise<T>) => worker(),
    getSession: async () => structuredClone(persisted),
    readSession: async () => structuredClone(persisted),
    loadSettings: async () => ({ workspacePath: persisted.workspacePath }),
    saveSession: async (session: ResearchSession) => {
      saves += 1;
      persisted = structuredClone(session);
      savedSnapshots.push(structuredClone(persisted));
      return structuredClone(persisted);
    },
    appendMessage: (session: ResearchSession, message: object) => {
      session.messages.push({ id: `message-${session.messages.length}`, createdAt: new Date().toISOString(), ...message } as never);
    },
    appendActivity: (session: ResearchSession, activity: object) => {
      session.activity.push({ id: `activity-${session.activity.length}`, createdAt: new Date().toISOString(), ...activity } as never);
    },
    logMessageActivity: () => undefined,
    retitleFromFirstUserMessage: () => undefined,
    getRuntimeInfo: async () => ({ python: { executable: "unused" } }),
  };
  const programs = new ProgramRunRuntimeRegistry();
  const papers = new PaperRunRuntimeRegistry();
  const generations = new WorkflowGenerationRunRuntimeRegistry();
  const service = new OrchestratorService(storage as never, programs, papers, generations);
  return { storage, programs, papers, generations, service, savedSnapshots, current: () => structuredClone(persisted), saveCount: () => saves };
}

type RecoveryInternals = {
  runWorkflowGenerationInBackground(...args: unknown[]): Promise<void>;
  recoverKnownWorkflowArtifactPaths(session: ResearchSession): Promise<boolean>;
  ensureAutoResearchMonitoring(session: ResearchSession): void;
  continueAutoResearchAfterGenerationRun(...args: unknown[]): Promise<void>;
  generateApiDerivationReviewPayload(...args: unknown[]): Promise<unknown>;
  generateAndExportTheoryDerivationAddendum(session: ResearchSession, ...args: unknown[]): Promise<void>;
  writeWorkflowPdfFallback(pdfPath: string, ...args: unknown[]): Promise<boolean>;
  runProgramValidationInBackground(...args: unknown[]): Promise<void>;
  continueProgramExecutionToComputationReview(session: ResearchSession, ...args: unknown[]): Promise<ResearchSession>;
  updatePaperRunSession(sessionId: string, runId: string, updater: (session: ResearchSession, run: NonNullable<ResearchSession["workflow"]["paperRun"]>) => void): Promise<ResearchSession | null>;
  runPaperDraftingInBackground(...args: unknown[]): Promise<void>;
  generatePaperBoard(...args: unknown[]): Promise<ResearchSession["workflow"]["papers"]>;
  queuePaperCheckContinuation(...args: unknown[]): void;
  finalizeGenerationRunSession(sessionId: string, runId: string, updater: (session: ResearchSession, run: NonNullable<ResearchSession["workflow"]["generationRun"]>) => Promise<void> | void): Promise<ResearchSession | null>;
  generationAuthorityBaselines: Map<string, string>;
  generationArtifactRoots: Map<string, { outputRoot: string; canonicalRoot: string }>;
  updateGenerationRunSession(sessionId: string, runId: string, updater: (session: ResearchSession, run: NonNullable<ResearchSession["workflow"]["generationRun"]>) => void): Promise<ResearchSession | null>;
  applyBackgroundAuthoredStage(inputSession: ResearchSession, runId: string, stageLabel: string, apply: (current: ResearchSession) => Promise<ResearchSession>): Promise<ResearchSession | null>;
};

function acceptedReviewPayload() {
  return {
    artifactJson: {
      status: "passed_with_minor_conditions", summary: "The bounded derivation is accepted with a downstream evidence caveat.",
      recommendation: "Continue with the unresolved evidence caveat preserved.", repairRoute: "none",
      artifactReadiness: "ready_for_limited_internal_calculation", projectPublicationReadiness: "not_publication_ready",
      journalLevelStatus: "needs_repair", blockingFailure: false, centralClaimDerivationGap: "none",
      checks: [{ id: "bounded-check", label: "Bounded handoff", status: "pass_with_condition", evidence: "The derivation is present." }],
      journalLevelIssues: ["Numerical evidence is pending."], requiredJournalActions: ["Verify the downstream evidence."],
      journalLevelChecks: ["Checked the bounded derivation handoff."],
      loadBearingStepAudit: [{ step: "Derive the bounded relation.", status: "derived_here", loadBearing: true }],
    },
    artifactLatex: "\\section*{Derivation Review}\nAccepted with an explicit downstream evidence caveat.",
  };
}

for (const resumeMode of ["manual", "auto", "target_changed", "target_changed_review_failure"] as const) {
  test(`review Addendum ${resumeMode} recovery never persists premature completion or reruns an unchanged accepted review`, async (t) => {
    const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-review-addendum-"));
    t.after(async () => fs.rm(workspace, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }));
    const audit = recoveryHarness();
    const session = audit.current();
    session.workspacePath = workspace;
    session.workflow.stage = "derivation_review";
    session.workflow.programRun = undefined;
    session.workflow.paperRun = undefined;
    session.workflow.derivationUserFeedbackNotes = [];
    session.workflow.generationRun = {
      id: "addendum-run-1", kind: "derivation_review", status: "running", participantModelIds: ["test-model"],
      chairAiModelId: "test-model", startedAt: session.createdAt, updatedAt: session.createdAt,
    };
    await audit.storage.saveSession(session);
    const internal = audit.service as unknown as RecoveryInternals;
    // The fixture supplies its already-accepted upstream authority directly. No
    // source rescans, PDF toolchain, scheduler, or scientific provider is invoked.
    internal.recoverKnownWorkflowArtifactPaths = async () => false;
    internal.ensureAutoResearchMonitoring = () => undefined;
    internal.continueAutoResearchAfterGenerationRun = async () => undefined;
    internal.writeWorkflowPdfFallback = async (pdfPath) => {
      await fs.writeFile(pdfPath, "%PDF-1.4\n%%EOF\n", "utf8");
      return true;
    };
    let reviewCalls = 0;
    internal.generateApiDerivationReviewPayload = async () => {
      reviewCalls += 1;
      if (resumeMode === "target_changed_review_failure" && reviewCalls === 2) {
        throw new Error("isolated replacement review contract failure");
      }
      return acceptedReviewPayload();
    };
    let addendumCalls = 0;
    const addendumEntered = deferred<void>();
    const releaseFirstAddendum = deferred<void>();
    t.after(() => { releaseFirstAddendum.resolve(); audit.generations.release("addendum-run-1"); });
    internal.generateAndExportTheoryDerivationAddendum = async (current, ...args) => {
      addendumCalls += 1;
      if (addendumCalls === 1) {
        assert.ok(audit.savedSnapshots.every((snapshot) => snapshot.workflow.generationRun?.status === "running"),
          "every durable save before the Addendum provider must remain running, including the review apply save");
        assert.ok(audit.savedSnapshots.every((snapshot) => snapshot.workflow.stage === "derivation_review"));
        assert.equal(audit.current().workflow.generationRun?.finishedAt, undefined);
        assert.ok(audit.current().workflow.generationRun?.artifactCommitAuthorityCheckpointToken);
        addendumEntered.resolve();
        await releaseFirstAddendum.promise;
        throw new Error("isolated Addendum provider failure");
      }
      const roots = args.at(-1) as { outputRoot: string; canonicalRoot: string };
      const directory = path.join(roots.outputRoot, "derivation-addendum");
      await fs.mkdir(directory, { recursive: true });
      await fs.writeFile(path.join(directory, "theory.json"), JSON.stringify({ status: "accepted" }), "utf8");
      current.workflow.derivationAddendumJsonPath = path.join(roots.canonicalRoot, "derivation-addendum", "theory.json");
    };
    const models = [{ id: "test-model", label: "Synthetic Chair", enabled: true }] as ModelConfig[];
    audit.generations.start("addendum-run-1", session.id, 60_000);
    const runBackground = internal.runWorkflowGenerationInBackground.bind(internal);
    const firstRun = runBackground(session.id, "addendum-run-1", models, "derivation_review", "idea-1", "plan-1", "test-model");
    await Promise.race([addendumEntered.promise, firstRun.then(() => { throw new Error("Review ended before Addendum provider"); })]);
    const paused = await audit.service.advanceResearchWorkflow(audit.current(), models, "pause auto research", "test-model", undefined, { skipUserMessage: true });
    assert.equal(paused.autoResearchEnabled, false);
    assert.equal(paused.workflow.generationRun?.status, "running");
    assert.equal(paused.workflow.stage, "derivation_review");
    const continued = await audit.service.advanceResearchWorkflow(audit.current(), models, "continue", "test-model", undefined, { skipUserMessage: true });
    assert.equal(continued.workflow.generationRun?.id, "addendum-run-1");
    assert.equal(continued.workflow.generationRun?.status, "running");
    assert.equal(continued.workflow.stage, "derivation_review");
    assert.equal(reviewCalls, 1);
    assert.equal(addendumCalls, 1);
    releaseFirstAddendum.resolve();
    await firstRun;
    assert.equal(audit.current().workflow.generationRun?.status, "failed");
    assert.equal(audit.current().workflow.stage, "derivation_review");
    assert.equal(audit.current().workflow.stageRerunFailures?.derivation_review ?? 0, 0,
      "a post-acceptance Addendum failure must not exhaust or bypass the scientific review gate");
    assert.equal(audit.current().workflow.pendingValidationGateDecision, undefined);
    assert.ok(audit.savedSnapshots.every((snapshot) => snapshot.workflow.generationRun?.status !== "completed"));
    let resumedRun: Promise<void> | undefined;
    internal.runWorkflowGenerationInBackground = (...args) => { resumedRun = runBackground(...args); return resumedRun; };
    if (resumeMode === "auto") {
      const retry = audit.current();
      retry.autoResearchEnabled = true;
      await audit.service.resumeWorkflowAutomation(retry, models, "test-model");
    } else {
      if (resumeMode.startsWith("target_changed")) {
        const changed = audit.current();
        changed.workflow.activeResearchTargetSignature = "new-target-needs-new-review";
        await audit.storage.saveSession(changed);
      }
      await audit.service.advanceResearchWorkflow(audit.current(), models, "continue", "test-model", undefined, { skipUserMessage: true });
    }
    assert.ok(resumedRun, "the actual resume dispatcher must relaunch the pending review/Addendum run");
    await resumedRun;
    assert.equal(reviewCalls, resumeMode.startsWith("target_changed") ? 2 : 1,
      "the accepted review is reusable only with its exact scientific authority checkpoint");
    if (resumeMode === "target_changed_review_failure") {
      assert.equal(addendumCalls, 1);
      assert.equal(audit.current().workflow.generationRun?.status, "failed");
      assert.equal(audit.current().workflow.generationRun?.progress, undefined);
      assert.equal(audit.current().workflow.generationRun?.artifactCommitAuthorityCheckpointToken, undefined);
      assert.equal(audit.current().workflow.stageRerunFailures?.derivation_review, 1,
        "a rejected new review must not inherit the old accepted-review failure exemption");
      return;
    }
    assert.equal(addendumCalls, 2);
    assert.equal(audit.current().workflow.generationRun?.status, "completed");
    assert.equal(audit.current().workflow.stage, "calculation_need_check");
    assert.equal(audit.current().workflow.generationRun?.progress?.completed, 1);
    assert.ok(await fs.readFile(audit.current().workflow.derivationAddendumJsonPath!, "utf8"));
  });
}

test("a delayed execution setup failure after user Stop cannot start Computation Review", async () => {
  const audit = recoveryHarness();
  const setupEntered = deferred<void>();
  const setup = deferred<{ python: { executable: string } }>();
  audit.storage.getRuntimeInfo = async () => {
    setupEntered.resolve();
    return setup.promise;
  };
  const runtime = audit.programs.start("program-run-1", "recovery-audit-session", 60_000);
  const internal = audit.service as unknown as RecoveryInternals;
  const reviewContinuations: ResearchSession[] = [];
  internal.continueProgramExecutionToComputationReview = async (session) => {
    reviewContinuations.push(structuredClone(session));
    return session;
  };
  const background = internal.runProgramValidationInBackground(
    "recovery-audit-session", "program-run-1", "program-1", "unused", "unused",
    "top-program.py", ["top-program.py"], [], [], new Set<string>(), "test-model",
  );
  await setupEntered.promise;
  await audit.service.stopWorkflowProgramRun(audit.current());
  setup.reject(new Error("isolated injected runtime discovery failure"));
  await background;
  assert.equal(runtime.signal.aborted, true);
  assert.equal(reviewContinuations.length, 0, "late failure callbacks must honor the stopped checkpoint");
  assert.equal(audit.current().workflow.stage, "program_feedback_choice");
  assert.equal(audit.current().workflow.programRun?.status, "stopped");
  assert.equal(audit.current().autoResearchEnabled, false);
  assert.equal(audit.current().workflow.validationGateRepairRounds?.computation_review, 0);
});

test("a delayed execution setup failure for a superseded run cannot mutate its replacement", async () => {
  const audit = recoveryHarness();
  const setupEntered = deferred<void>();
  const setup = deferred<{ python: { executable: string } }>();
  audit.storage.getRuntimeInfo = async () => {
    setupEntered.resolve();
    return setup.promise;
  };
  audit.programs.start("program-run-1", "recovery-audit-session", 60_000);
  const internal = audit.service as unknown as RecoveryInternals;
  let reviewContinuations = 0;
  internal.continueProgramExecutionToComputationReview = async (session) => {
    reviewContinuations += 1;
    return session;
  };
  const background = internal.runProgramValidationInBackground(
    "recovery-audit-session", "program-run-1", "program-1", "unused", "unused",
    "top-program.py", ["top-program.py"], [], [], new Set<string>(), "test-model",
  );
  await setupEntered.promise;
  const replacement = audit.current();
  replacement.workflow.programRun!.id = "program-run-2";
  await audit.storage.saveSession(replacement);
  setup.reject(new Error("old run setup failed after replacement"));
  await background;
  assert.equal(reviewContinuations, 0);
  assert.equal(audit.current().workflow.programRun?.id, "program-run-2");
  assert.equal(audit.current().workflow.programRun?.status, "running");
});

test("paper checkpoint callbacks cannot replace accepted manuscript after user Stop", async () => {
  const audit = recoveryHarness();
  audit.papers.start("paper-run-1", "recovery-audit-session", 60_000);
  await audit.service.stopWorkflowPaperRun(audit.current());
  const savesBeforeLateCallback = audit.saveCount();
  const internal = audit.service as unknown as RecoveryInternals;
  let callbackRan = false;
  const result = await internal.updatePaperRunSession("recovery-audit-session", "paper-run-1", (session, run) => {
    callbackRan = true;
    session.workflow.papers = [{ id: "late-paper", title: "Discarded late candidate" }] as never;
    session.workflow.topPaperId = "late-paper";
    run.summary = "Late checkpoint";
  });
  audit.papers.release("paper-run-1");
  assert.equal(callbackRan, false, "stopped paper runs have no authority to publish checkpoints");
  assert.equal(result, null);
  assert.equal(audit.saveCount(), savesBeforeLateCallback);
  assert.equal(audit.current().workflow.topPaperId, "accepted-paper");
});

test("a late paper generation result after Stop cannot complete or trigger another model call", async () => {
  const audit = recoveryHarness();
  audit.papers.start("paper-run-1", "recovery-audit-session", 60_000);
  const generated = deferred<ResearchSession["workflow"]["papers"]>();
  const generationEntered = deferred<void>();
  const internal = audit.service as unknown as RecoveryInternals;
  internal.generatePaperBoard = async () => {
    generationEntered.resolve();
    return generated.promise;
  };
  let continuations = 0;
  internal.queuePaperCheckContinuation = () => { continuations += 1; };
  const background = internal.runPaperDraftingInBackground(
    "recovery-audit-session", "paper-run-1", [], "plan-1", "derivation-1", "program-1", "test-model",
  );
  await Promise.race([
    generationEntered.promise,
    background.then(() => { throw new Error("Paper run ended before the mocked generation phase"); }),
  ]);
  await audit.service.stopWorkflowPaperRun(audit.current());
  generated.resolve([{ id: "late-paper", title: "Late result", rank: 1, aiScores: [] }] as never);
  await background;
  assert.equal(audit.current().workflow.paperRun?.status, "stopped");
  assert.equal(audit.current().workflow.topPaperId, "accepted-paper");
  assert.equal(continuations, 0);
});

test("Stop records a resumable checkpoint even when program and paper runtime owners were lost", async () => {
  const audit = recoveryHarness();
  const stoppedProgram = await audit.service.stopWorkflowProgramRun(audit.current());
  assert.equal(stoppedProgram.workflow.programRun?.status, "stopped");
  assert.equal(stoppedProgram.autoResearchEnabled, false);
  const stoppedPaper = await audit.service.stopWorkflowPaperRun(audit.current());
  assert.equal(stoppedPaper.workflow.paperRun?.status, "stopped");
  assert.equal(stoppedPaper.workflow.topPaperId, "accepted-paper");
});

test("a Stop request for an old run leaves the newer runtime and checkpoint intact", async () => {
  const audit = recoveryHarness();
  const oldSnapshot = audit.current();
  const replacement = audit.current();
  replacement.workflow.programRun!.id = "replacement-run";
  await audit.storage.saveSession(replacement);
  const runtime = audit.programs.start("replacement-run", replacement.id, 60_000);
  const stopped = await audit.service.stopWorkflowProgramRun(oldSnapshot);
  audit.programs.release("replacement-run");
  assert.equal(stopped.workflow.programRun?.id, "replacement-run");
  assert.equal(stopped.workflow.programRun?.status, "running");
  assert.equal(runtime.signal.aborted, false);
});

test("generation progress and failure callbacks cannot overwrite an already-stopped generation", async () => {
  const audit = recoveryHarness();
  const stopped = audit.current();
  stopped.workflow.generationRun = {
    id: "data-run", kind: "data_need_check", status: "stopped",
    participantModelIds: ["test-model"], startedAt: stopped.createdAt, updatedAt: stopped.createdAt,
  } as never;
  await audit.storage.saveSession(stopped);
  const internal = audit.service as unknown as RecoveryInternals;
  let updated = false;
  const result = await internal.updateGenerationRunSession(stopped.id, "data-run", (_session, run) => {
    updated = true;
    run.status = "failed";
  });
  assert.equal(result, null);
  assert.equal(updated, false);
  assert.equal(audit.current().workflow.generationRun?.status, "stopped");
});

for (const [kind, directory] of [
  ["data_need_check", "data-need-check"],
  ["data_contract", "data-contract"],
  ["data_auto_acquisition", "data-auto-acquisition"],
  ["data_intake_validation", "data-intake-validation"],
] as const) {
  test(`${kind} restores accepted artifact bytes when ordinary rerun final persistence fails`, async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-generic-finalize-"));
    try {
      const audit = recoveryHarness();
      const active = audit.current();
      active.workspacePath = root;
      active.workflow.generationRun = {
        id: "data-run", kind, status: "running", participantModelIds: ["test-model"],
        startedAt: active.createdAt, updatedAt: active.createdAt,
      } as never;
      await audit.storage.saveSession(active);
      const acceptedPath = path.join(root, "autophysicist-output", active.id, directory, "accepted.json");
      const newCandidatePath = path.join(path.dirname(acceptedPath), "uncommitted.tex");
      await fs.mkdir(path.dirname(acceptedPath), { recursive: true });
      await fs.writeFile(acceptedPath, "previous accepted scientific authority", "utf8");
      audit.storage.saveSession = async () => { throw new Error("injected final persistence failure"); };
      const internal = audit.service as unknown as RecoveryInternals;
      await assert.rejects(internal.finalizeGenerationRunSession(active.id, "data-run", async (_session, run) => {
        await fs.writeFile(acceptedPath, "uncommitted candidate scientific authority", "utf8");
        await fs.writeFile(newCandidatePath, "uncommitted presentation", "utf8");
        run.status = "completed";
      }), /injected final persistence failure/);
      assert.equal(await fs.readFile(acceptedPath, "utf8"), "previous accepted scientific authority");
      await assert.rejects(fs.access(newCandidatePath));
      assert.equal(audit.current().workflow.generationRun?.status, "running");
    } finally {
      await fs.rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
    }
  });
}

test("data-stage completion rejects changed scientific authority before its exporter runs", async () => {
  const audit = recoveryHarness();
  const active = audit.current();
  active.workflow.generationRun = {
    id: "data-run", kind: "data_need_check", status: "running", participantModelIds: ["test-model"],
    startedAt: active.createdAt, updatedAt: active.createdAt,
  } as never;
  await audit.storage.saveSession(active);
  const internal = audit.service as unknown as RecoveryInternals;
  internal.generationAuthorityBaselines.set("data-run", workflowAuthorityCommitToken(active));
  const changed = audit.current();
  changed.workflow.topicPrompt = "A different accepted scientific target";
  await audit.storage.saveSession(changed);
  let exporterRan = false;
  await assert.rejects(internal.finalizeGenerationRunSession(active.id, "data-run", () => {
    exporterRan = true;
  }), /scientific inputs changed/);
  assert.equal(exporterRan, false);
  assert.equal(audit.current().workflow.topicPrompt, "A different accepted scientific target");
});

for (const stopPhase of ["syntax_preflight", "executing"] as const) {
  test(`Program Stop during ${stopPhase} preserves canonical outputs and cannot spend a review round`, { timeout: 15_000 }, async (context) => {
    const python = process.env.PYTHON || "python";
    if (spawnSync(python, ["--version"], { windowsHide: true }).status !== 0) {
      context.skip("A local Python interpreter is needed for the isolated execution-stop regression.");
      return;
    }
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-program-stop-"));
    const audit = recoveryHarness();
    const internal = audit.service as unknown as RecoveryInternals;
    const runtime = audit.programs.start("program-run-1", "recovery-audit-session", 10_000);
    let stopPromise: Promise<ResearchSession> | undefined;
    try {
      const active = audit.current();
      active.workspacePath = root;
      await audit.storage.saveSession(active);
      const validation = path.join(root, "autophysicist-output", active.id, "program-check", "program-run-1");
      const canonical = path.join(root, "autophysicist-output", active.id, "program", "result.txt");
      await fs.mkdir(validation, { recursive: true });
      await fs.mkdir(path.dirname(canonical), { recursive: true });
      await fs.writeFile(canonical, "previous accepted result", "utf8");
      await fs.writeFile(path.join(validation, "top-program.py"), stopPhase === "syntax_preflight"
        ? "def invalid(:\n"
        : "from pathlib import Path\nimport time\nPath('result.txt').write_text('unreviewed partial result')\nprint('ready-to-stop', flush=True)\ntime.sleep(30)\n", "utf8");
      audit.storage.getRuntimeInfo = async () => {
        if (stopPhase === "syntax_preflight") await audit.service.stopWorkflowProgramRun(audit.current());
        return { python: { executable: python } };
      };
      const attachChild = runtime.setChild.bind(runtime);
      runtime.setChild = (child) => {
        attachChild(child);
        child.stdout.on("data", (chunk: Buffer | string) => {
          if (String(chunk).includes("ready-to-stop") && !stopPromise) {
            stopPromise = audit.service.stopWorkflowProgramRun(audit.current());
          }
        });
      };
      let continuations = 0;
      internal.continueProgramExecutionToComputationReview = async (session) => {
        continuations += 1;
        return session;
      };
      await internal.runProgramValidationInBackground(
        active.id, "program-run-1", "program-1", validation, root,
        "top-program.py", ["top-program.py"], ["result.txt"], [], new Set(["top-program.py"]), "test-model",
      );
      await stopPromise;
      assert.equal(audit.current().workflow.programRun?.status, "stopped");
      assert.equal(audit.current().workflow.stage, "program_feedback_choice");
      assert.equal(audit.current().autoResearchEnabled, false);
      assert.equal(continuations, 0);
      assert.equal(await fs.readFile(canonical, "utf8"), "previous accepted result");
      assert.equal(audit.current().workflow.validationGateRepairRounds?.computation_review, 0);
    } finally {
      runtime.abort("Isolated test cleanup");
      audit.programs.release("program-run-1");
      await fs.rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
    }
  });
}

test("a Program Execution terminal commit failure rolls output bytes back and does not retry the review transition", { timeout: 15_000 }, async (context) => {
  const python = process.env.PYTHON || "python";
  if (spawnSync(python, ["--version"], { windowsHide: true }).status !== 0) {
    context.skip("A local Python interpreter is needed for the isolated execution transaction regression.");
    return;
  }
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-program-commit-"));
  const audit = recoveryHarness();
  const runtime = audit.programs.start("program-run-1", "recovery-audit-session", 10_000);
  try {
    const active = audit.current();
    active.workspacePath = root;
    active.workflow.derivations[0].figurePlan = [];
    active.workflow.dataArtifacts = [{ id: "data-1", generatedDataFiles: [], issues: [] }] as never;
    active.workflow.topDataId = "data-1";
    active.workflow.programs[0].language = "python";
    active.workflow.programs[0].code = "print('isolated test')\n";
    active.workflow.programs[0].notebook = "";
    active.workflow.programs[0].files = [];
    await audit.storage.saveSession(active);
    const validation = path.join(root, "autophysicist-output", active.id, "program-check", "program-run-1");
    const canonical = path.join(root, "autophysicist-output", active.id, "program", "result.txt");
    await fs.mkdir(validation, { recursive: true });
    await fs.mkdir(path.dirname(canonical), { recursive: true });
    await fs.writeFile(canonical, "previous accepted result", "utf8");
    await fs.writeFile(path.join(validation, "top-program.py"), "from pathlib import Path\nPath('result.txt').write_text('new runtime output')\n", "utf8");
    audit.storage.getRuntimeInfo = async () => ({ python: { executable: python } });
    const internal = audit.service as unknown as RecoveryInternals;
    let continuations = 0;
    internal.continueProgramExecutionToComputationReview = async (session) => {
      continuations += 1;
      throw new Error(`isolated terminal commit failed: ${session.workflow.programRun?.issues?.join(" | ") ?? ""}`);
    };
    await internal.runProgramValidationInBackground(
      active.id, "program-run-1", "program-1", validation, root,
      "top-program.py", ["top-program.py"], ["result.txt"], [], new Set(["top-program.py"]), "test-model",
    );
    assert.equal(continuations, 1, "a persistence failure must not be reinterpreted as a second reviewable execution");
    assert.equal(await fs.readFile(canonical, "utf8"), "previous accepted result");
    assert.equal(audit.current().workflow.stage, "program_feedback_choice");
    assert.equal(audit.current().workflow.programRun?.status, "failed");
    assert.equal(audit.current().autoResearchEnabled, false);
    assert.equal(audit.current().workflow.validationGateRepairRounds?.computation_review, 0);
  } finally {
    runtime.abort("Isolated test cleanup");
    audit.programs.release("program-run-1");
    await fs.rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  }
});

for (const outcome of ["reject", "resolve"] as const) {
  test(`a Paper engine timeout with a late provider ${outcome} becomes failed and pauses automation`, async () => {
    const audit = recoveryHarness();
    const runtime = audit.papers.start("paper-run-1", "recovery-audit-session", 60_000);
    const generated = deferred<ResearchSession["workflow"]["papers"]>();
    const entered = deferred<void>();
    const internal = audit.service as unknown as RecoveryInternals;
    internal.generatePaperBoard = async () => { entered.resolve(); return generated.promise; };
    let continuations = 0;
    internal.queuePaperCheckContinuation = () => { continuations += 1; };
    const background = internal.runPaperDraftingInBackground(
      "recovery-audit-session", "paper-run-1", [], "plan-1", "derivation-1", "program-1", "test-model",
    );
    await entered.promise;
    runtime.abort("Paper run exceeded its 60s time budget.");
    if (outcome === "reject") generated.reject(new Error("The provider request was aborted."));
    else generated.resolve([{ id: "late-paper", title: "Late paper", aiScores: [] }] as never);
    await background;
    assert.equal(audit.current().workflow.paperRun?.status, "failed");
    assert.match(audit.current().workflow.paperRun?.summary ?? "", /time budget/);
    assert.equal(audit.current().workflow.topPaperId, "accepted-paper");
    assert.equal(audit.current().autoResearchEnabled, false);
    assert.equal(audit.papers.get("paper-run-1"), null);
    assert.equal(continuations, 0);
  });
}

test("a late Paper result cannot replace accepted manuscript after same-run scientific target drift", async () => {
  const audit = recoveryHarness();
  audit.papers.start("paper-run-1", "recovery-audit-session", 60_000);
  const generated = deferred<ResearchSession["workflow"]["papers"]>();
  const entered = deferred<void>();
  const internal = audit.service as unknown as RecoveryInternals;
  internal.generatePaperBoard = async () => { entered.resolve(); return generated.promise; };
  let continuations = 0;
  internal.queuePaperCheckContinuation = () => { continuations += 1; };
  const background = internal.runPaperDraftingInBackground(
    "recovery-audit-session", "paper-run-1", [], "plan-1", "derivation-1", "program-1", "test-model",
  );
  await entered.promise;
  const changed = audit.current();
  changed.workflow.activeResearchTargetSignature = "revised-scientific-target";
  await audit.storage.saveSession(changed);
  generated.resolve([{ id: "late-paper", title: "Late paper", aiScores: [] }] as never);
  await background;
  assert.equal(audit.current().workflow.topPaperId, "accepted-paper");
  assert.equal(audit.current().workflow.activeResearchTargetSignature, "revised-scientific-target");
  assert.equal(audit.current().workflow.paperRun?.status, "failed");
  assert.equal(continuations, 0);
});

test("a Program engine timeout during setup is recorded without launching a subprocess or a review", async () => {
  const audit = recoveryHarness();
  const runtime = audit.programs.start("program-run-1", "recovery-audit-session", 60_000);
  audit.storage.getRuntimeInfo = async () => {
    runtime.abort("Program run exceeded its 60s time budget.");
    return { python: { executable: "must-not-launch" } };
  };
  const internal = audit.service as unknown as RecoveryInternals;
  let continuations = 0;
  internal.continueProgramExecutionToComputationReview = async (session) => { continuations += 1; return session; };
  await internal.runProgramValidationInBackground(
    "recovery-audit-session", "program-run-1", "program-1", "unused", "unused",
    "top-program.py", ["top-program.py"], [], [], new Set<string>(), "test-model",
  );
  assert.equal(audit.current().workflow.programRun?.status, "failed");
  assert.match(audit.current().workflow.programRun?.summary ?? "", /time budget/);
  assert.equal(audit.current().autoResearchEnabled, false);
  assert.equal(audit.programs.get("program-run-1"), null);
  assert.equal(continuations, 0);
});

for (const [kind, directory] of [["plan", "plan"], ["derivation", "derivation"], ["program_plan", "programming-plan"]] as const) {
  test(`${kind} candidate files cannot replace accepted authority when the final session write fails`, async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-stage-candidate-"));
    try {
      const audit = recoveryHarness();
      const active = audit.current();
      active.workspacePath = root;
      active.workflow.generationRun = {
        id: "candidate-run", kind, status: "running", participantModelIds: ["test-model"],
        startedAt: active.createdAt, updatedAt: active.createdAt,
      } as never;
      await audit.storage.saveSession(active);
      const canonicalRoot = path.join(root, "autophysicist-output", active.id);
      const outputRoot = path.join(canonicalRoot, `.stage-artifacts.${kind}.pending-test`);
      const accepted = path.join(canonicalRoot, directory, "authority.json");
      const candidate = path.join(outputRoot, directory, "authority.json");
      await fs.mkdir(path.dirname(accepted), { recursive: true });
      await fs.mkdir(path.dirname(candidate), { recursive: true });
      await fs.writeFile(accepted, "old accepted authority", "utf8");
      await fs.writeFile(candidate, "new candidate authority", "utf8");
      const internal = audit.service as unknown as RecoveryInternals;
      internal.generationArtifactRoots.set("candidate-run", { outputRoot, canonicalRoot });
      internal.generationAuthorityBaselines.set("candidate-run", workflowAuthorityCommitToken(active));
      audit.storage.saveSession = async () => { throw new Error("injected candidate final save failure"); };
      await assert.rejects(internal.finalizeGenerationRunSession(active.id, "candidate-run", (_session, run) => {
        run.status = "completed";
      }), /injected candidate final save failure/);
      assert.equal(await fs.readFile(accepted, "utf8"), "old accepted authority");
      assert.equal(audit.current().workflow.generationRun?.status, "running");
    } finally {
      await fs.rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
    }
  });
}

for (const [kind, stageLabel] of [["derivation_review", "Derivation Review"], ["calculation_need_check", "Calculation-Need Check"]] as const) {
  for (const interruption of ["stopped", "target_changed"] as const) {
    test(`${stageLabel} cannot apply a generated payload after ${interruption}`, async () => {
      const audit = recoveryHarness();
      const input = audit.current();
      input.workflow.generationRun = {
        id: "review-run", kind, status: "running", participantModelIds: ["test-model"],
        startedAt: input.createdAt, updatedAt: input.createdAt,
      } as never;
      await audit.storage.saveSession(input);
      const current = audit.current();
      if (interruption === "stopped") current.workflow.generationRun!.status = "stopped";
      else current.workflow.activeResearchTargetSignature = "a-different-target";
      await audit.storage.saveSession(current);
      let applied = false;
      const operation = (audit.service as unknown as RecoveryInternals).applyBackgroundAuthoredStage(input, "review-run", stageLabel, async (session) => {
        applied = true;
        return session;
      });
      if (interruption === "stopped") assert.equal(await operation, null);
      else await assert.rejects(operation, /inputs changed/);
      assert.equal(applied, false);
      assert.equal(audit.current().workflow.validationGateRepairRounds?.computation_review, 0);
    });
  }
}
