import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import {
  createLiteratureSurveyPendingDirectory,
  OrchestratorService,
  promoteValidatedWorkflowFiles,
  removeLiteratureSurveyPendingDirectory,
  workflowAuthorityCommitToken,
} from "../src/services/orchestrator.js";
import type {
  ModelConfig,
  ResearchIdea,
  ResearchCitationPlanEntry,
  ResearchReference,
  ResearchSession,
  SessionMessage,
} from "../src/types.js";

const CANONICAL_LITERATURE_FILES = [
  "references.bib",
  "selected_references.json",
  "selected_references.bib",
  "literature_survey.json",
  "literature_survey.tex",
  "literature_survey.pdf",
  "literature_reference_map.tex",
] as const;

function reference(title: string, suffix: string): ResearchReference {
  return {
    title,
    url: `https://example.test/${suffix}`,
    source: "Literature Survey",
    authors: "Test Author",
    year: "2024",
    journal: "Test Journal",
    bibtexKey: `Test:${suffix}`,
    note: "Candidate metadata used only by this regression test.",
  };
}

function citationPlan(entry: ResearchReference): ResearchCitationPlanEntry[] {
  return [
    {
      bucket: "directly_related",
      label: "Directly related work",
      rationale: "Required context for the manuscript introduction.",
      targetSections: ["Introduction"],
      minimumCitationCount: 1,
      references: [entry],
    },
  ];
}

function session(
  workspacePath: string,
  acceptedReference: ResearchReference,
  literatureDirectory: string,
): ResearchSession {
  return {
    id: "literature-candidate-first-session",
    title: "Literature candidate-first test",
    createdAt: "2026-08-16T00:00:00.000Z",
    updatedAt: "2026-08-16T00:00:00.000Z",
    workspacePath,
    autoResearchEnabled: false,
    externalDataAcquisitionEnabled: true,
    workflow: {
      stage: "literature_confirmation",
      topicPrompt: "",
      topicSummary: "",
      topicNotes: [],
      paperStyle: "article",
      literatureSurveyMode: "background",
      literatureSurveyNotes: [],
      literatureSurveyRound: 1,
      literatureNoGrowthCount: 0,
      literatureReferences: [acceptedReference],
      literatureCitationPlan: citationPlan(acceptedReference),
      literatureBibEntries: ["accepted-bib-entry"],
      literatureBibPath: path.join(literatureDirectory, "references.bib"),
      literatureSelectedReferencesPath: path.join(literatureDirectory, "selected_references.json"),
      literatureSurveyJsonPath: path.join(literatureDirectory, "literature_survey.json"),
      literatureSurveyMarkdownPath: path.join(literatureDirectory, "literature_survey.tex"),
      literatureSurveyPdfPath: path.join(literatureDirectory, "literature_survey.pdf"),
      generationRun: {
        id: "literature-run",
        kind: "literature",
        status: "running",
        participantModelIds: ["test-chair"],
        chairAiModelId: "test-chair",
        startedAt: "2026-08-16T00:00:00.000Z",
        updatedAt: "2026-08-16T00:00:00.000Z",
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

function storageDouble(
  calls: string[],
  saveError?: Error,
  authoritySession?: ResearchSession,
) {
  return {
    async runSessionMutation<T>(_sessionId: string, worker: () => Promise<T>) {
      return worker();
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
      if (saveError) {
        throw saveError;
      }
      return target;
    },
    async readSessionAuthorityRecord() {
      if (!authoritySession) {
        throw new Error("authority session fixture is required");
      }
      return structuredClone(authoritySession);
    },
    async loadSettings() {
      throw new Error("workspacePath fixture should make loadSettings unnecessary");
    },
  };
}

test("workflow authority tokens ignore heartbeat noise but invalidate scientific state changes", () => {
  const acceptedReference = reference("Accepted reference", "accepted");
  const accepted = session("C:\\workspace", acceptedReference, "C:\\workspace\\literature");
  accepted.workflow.documentSummary = "Accepted uploaded-source digest";
  const acceptedToken = workflowAuthorityCommitToken(accepted);

  const heartbeatOnly = structuredClone(accepted);
  if (!heartbeatOnly.workflow.generationRun) {
    throw new Error("test fixture is missing its generation run");
  }
  heartbeatOnly.workflow.generationRun.updatedAt = "2026-08-16T00:10:00.000Z";
  heartbeatOnly.workflow.generationRun.lastProgressAt = "2026-08-16T00:10:00.000Z";
  heartbeatOnly.workflow.generationRun.summary = "Still running";
  heartbeatOnly.workflow.generationRun.issues = ["transient provider retry"];
  heartbeatOnly.workflow.generationRun.timeoutSeconds = 3_600;
  heartbeatOnly.workflow.generationRun.activity = "waiting_for_model";
  heartbeatOnly.workflow.generationRun.progress = {
    phase: "artifact_binding",
    completed: 1,
    total: 2,
  };
  assert.equal(workflowAuthorityCommitToken(heartbeatOnly), acceptedToken);

  const changedRunStatus = structuredClone(accepted);
  changedRunStatus.workflow.generationRun!.status = "stopped";
  assert.notEqual(workflowAuthorityCommitToken(changedRunStatus), acceptedToken);

  const changedRunId = structuredClone(accepted);
  changedRunId.workflow.generationRun!.id = "replacement-literature-run";
  assert.notEqual(workflowAuthorityCommitToken(changedRunId), acceptedToken);

  const changedRunOwnership = structuredClone(accepted);
  changedRunOwnership.workflow.generationRun!.participantModelIds = ["replacement-chair"];
  changedRunOwnership.workflow.generationRun!.chairAiModelId = "replacement-chair";
  assert.notEqual(workflowAuthorityCommitToken(changedRunOwnership), acceptedToken);

  const changedUploadAuthority = structuredClone(accepted);
  changedUploadAuthority.workflow.documentSummary = "";
  assert.notEqual(workflowAuthorityCommitToken(changedUploadAuthority), acceptedToken);

  const advancedStage = structuredClone(accepted);
  advancedStage.workflow.stage = "idea_generation";
  assert.notEqual(workflowAuthorityCommitToken(advancedStage), acceptedToken);
});

async function writeAcceptedFixture(literatureDirectory: string): Promise<Map<string, Buffer>> {
  await fs.promises.mkdir(literatureDirectory, { recursive: true });
  const snapshot = new Map<string, Buffer>();
  for (const fileName of CANONICAL_LITERATURE_FILES) {
    const bytes = Buffer.from(`accepted:${fileName}\n`, "utf8");
    await fs.promises.writeFile(path.join(literatureDirectory, fileName), bytes);
    snapshot.set(fileName, bytes);
  }
  return snapshot;
}

async function assertAcceptedFixtureUnchanged(
  literatureDirectory: string,
  snapshot: ReadonlyMap<string, Buffer>,
): Promise<void> {
  for (const [fileName, expected] of snapshot) {
    assert.deepEqual(await fs.promises.readFile(path.join(literatureDirectory, fileName)), expected);
  }
}

async function writeLiteratureCandidateBundle(
  pendingDirectory: string,
  marker: string,
  renderDelayMs = 0,
): Promise<Map<string, Buffer>> {
  const candidate = new Map<string, Buffer>();
  for (const fileName of CANONICAL_LITERATURE_FILES.filter((entry) => entry !== "literature_survey.pdf")) {
    const bytes = Buffer.from(`${marker}:${fileName}\n`, "utf8");
    await fs.promises.writeFile(path.join(pendingDirectory, fileName), bytes);
    candidate.set(fileName, bytes);
  }
  if (renderDelayMs > 0) {
    await new Promise((resolve) => setTimeout(resolve, renderDelayMs));
    for (const [fileName, expected] of candidate) {
      assert.deepEqual(
        await fs.promises.readFile(path.join(pendingDirectory, fileName)),
        expected,
        `${fileName} disappeared while the PDF renderer was still running`,
      );
    }
  }
  const pdfBytes = Buffer.from(`%PDF-1.4\n% ${marker}:literature_survey.pdf\n`, "utf8");
  await fs.promises.writeFile(path.join(pendingDirectory, "literature_survey.pdf"), pdfBytes);
  candidate.set("literature_survey.pdf", pdfBytes);
  return candidate;
}

test("dedicated automatic Literature bundle survives a delayed render and promotes all seven files", async () => {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "autophysicist-literature-directory-"));
  const literatureDirectory = path.join(root, "literature-survey");
  await writeAcceptedFixture(literatureDirectory);
  const pendingDirectory = await createLiteratureSurveyPendingDirectory(literatureDirectory, "auto");

  try {
    assert.equal(path.dirname(pendingDirectory), literatureDirectory);
    assert.match(
      path.basename(pendingDirectory),
      /^\.literature-survey\.auto-pending-[0-9a-f-]{36}$/i,
    );
    const candidate = await writeLiteratureCandidateBundle(pendingDirectory, "candidate", 75);
    let commitEntered = false;
    await promoteValidatedWorkflowFiles(
      CANONICAL_LITERATURE_FILES.map((fileName) => ({
        sourcePath: path.join(pendingDirectory, fileName),
        targetPath: path.join(literatureDirectory, fileName),
      })),
      {
        commit: async () => {
          commitEntered = true;
          for (const [fileName, expected] of candidate) {
            assert.deepEqual(await fs.promises.readFile(path.join(literatureDirectory, fileName)), expected);
            assert.deepEqual(await fs.promises.readFile(path.join(pendingDirectory, fileName)), expected);
          }
        },
      },
    );
    assert.equal(commitEntered, true);
    for (const [fileName, expected] of candidate) {
      assert.deepEqual(await fs.promises.readFile(path.join(literatureDirectory, fileName)), expected);
    }
  } finally {
    await removeLiteratureSurveyPendingDirectory(literatureDirectory, pendingDirectory, "auto");
    await fs.promises.rm(root, { recursive: true, force: true });
  }
});

test("automatic Literature bundle rolls all seven accepted files back when session save fails", async () => {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "autophysicist-literature-directory-save-"));
  const literatureDirectory = path.join(root, "literature-survey");
  const acceptedSnapshot = await writeAcceptedFixture(literatureDirectory);
  const pendingDirectory = await createLiteratureSurveyPendingDirectory(literatureDirectory, "auto");

  try {
    await writeLiteratureCandidateBundle(pendingDirectory, "rejected-candidate", 25);
    await assert.rejects(
      promoteValidatedWorkflowFiles(
        CANONICAL_LITERATURE_FILES.map((fileName) => ({
          sourcePath: path.join(pendingDirectory, fileName),
          targetPath: path.join(literatureDirectory, fileName),
        })),
        {
          commit: async () => {
            throw new Error("injected Literature session save failure");
          },
        },
      ),
      /injected Literature session save failure/,
    );
    await assertAcceptedFixtureUnchanged(literatureDirectory, acceptedSnapshot);
    const directoryEntries = await fs.promises.readdir(literatureDirectory);
    assert.equal(directoryEntries.some((entry) => entry.includes(".pending-")), false);
    assert.equal(directoryEntries.some((entry) => entry.includes(".backup-")), false);
  } finally {
    await removeLiteratureSurveyPendingDirectory(literatureDirectory, pendingDirectory, "auto");
    await fs.promises.rm(root, { recursive: true, force: true });
  }
});

test("manual Literature Survey rejects missing TeX before changing accepted files or session", async () => {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "autophysicist-literature-manual-"));
  const literatureDirectory = path.join(root, "autophysicist-output", "literature-candidate-first-session", "literature-survey");
  const acceptedSnapshot = await writeAcceptedFixture(literatureDirectory);
  const acceptedReference = reference("Accepted reference", "accepted");
  const targetSession = session(root, acceptedReference, literatureDirectory);
  const originalSession = structuredClone(targetSession);
  const replacement = reference("Replacement reference", "replacement");
  const calls: string[] = [];
  const service = new OrchestratorService(
    storageDouble(calls) as never,
    {} as never,
    {} as never,
    {} as never,
  );

  try {
    await assert.rejects(
      service.applyManualLiteratureSurvey(targetSession, {
        references: [replacement],
        citationPlan: citationPlan(replacement),
        artifactJson: { status: "complete" },
      }),
      /requires API-authored artifactJson and pdfLatex/i,
    );
    assert.deepEqual(targetSession, originalSession);
    assert.equal(calls.includes("save"), false);
    await assertAcceptedFixtureUnchanged(literatureDirectory, acceptedSnapshot);
  } finally {
    await fs.promises.rm(root, { recursive: true, force: true });
  }
});

test("manual Literature Survey restores accepted files and caller state when session save rejects", async () => {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "autophysicist-literature-save-reject-"));
  const literatureDirectory = path.join(root, "autophysicist-output", "literature-candidate-first-session", "literature-survey");
  const acceptedSnapshot = await writeAcceptedFixture(literatureDirectory);
  const acceptedReference = reference("Accepted reference", "accepted-save-reject");
  const targetSession = session(root, acceptedReference, literatureDirectory);
  const originalSession = structuredClone(targetSession);
  const replacement = reference("Replacement reference", "replacement-save-reject");
  const calls: string[] = [];
  const service = new OrchestratorService(
    storageDouble(calls, new Error("injected session save failure"), targetSession) as never,
    {} as never,
    {} as never,
    {} as never,
  );
  const internal = service as unknown as {
    writeWorkflowPdfFallback(pdfPath: string): Promise<boolean>;
  };
  let observedPendingDirectory = "";
  internal.writeWorkflowPdfFallback = async (pdfPath) => {
    observedPendingDirectory = path.dirname(pdfPath);
    assert.equal(path.dirname(observedPendingDirectory), literatureDirectory);
    assert.match(
      path.basename(observedPendingDirectory),
      /^\.literature-survey\.manual-pending-[0-9a-f-]{36}$/i,
    );
    await new Promise((resolve) => setTimeout(resolve, 25));
    for (const fileName of [
      "references.bib",
      "selected_references.json",
      "selected_references.bib",
      "literature_survey.json",
      "literature_survey.tex",
    ]) {
      assert.equal(
        await fs.promises.stat(path.join(observedPendingDirectory, fileName)).then((stats) => stats.isFile()),
        true,
        `${fileName} disappeared during the delayed manual render`,
      );
    }
    await fs.promises.writeFile(pdfPath, "%PDF-1.4\n% deterministic test artifact\n", "utf8");
    return true;
  };

  try {
    await assert.rejects(
      service.applyManualLiteratureSurvey(targetSession, {
        references: [replacement],
        citationPlan: citationPlan(replacement),
        artifactJson: { status: "complete", summary: "Replacement survey" },
        pdfLatex: "\\documentclass{article}\\begin{document}Replacement survey.\\end{document}",
      }),
      /injected session save failure/,
    );
    assert.equal(calls.filter((entry) => entry === "save").length, 1);
    assert.deepEqual(targetSession, originalSession);
    await assertAcceptedFixtureUnchanged(literatureDirectory, acceptedSnapshot);
    assert.ok(observedPendingDirectory);
    await assert.rejects(fs.promises.access(observedPendingDirectory));
    const directoryEntries = await fs.promises.readdir(literatureDirectory);
    assert.equal(directoryEntries.some((entry) => entry.includes(".pending-")), false);
    assert.equal(directoryEntries.some((entry) => entry.includes(".backup-")), false);
    assert.equal(
      directoryEntries.some((entry) => entry.startsWith(".literature-survey.manual-pending-")),
      false,
    );
  } finally {
    await fs.promises.rm(root, { recursive: true, force: true });
  }
});

test("automatic Literature Survey provider/artifact failure preserves the accepted canonical bundle", async () => {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "autophysicist-literature-auto-"));
  const literatureDirectory = path.join(root, "autophysicist-output", "literature-candidate-first-session", "literature-survey");
  const acceptedSnapshot = await writeAcceptedFixture(literatureDirectory);
  const acceptedReference = reference("Accepted reference", "accepted-auto");
  const targetSession = session(root, acceptedReference, literatureDirectory);
  const originalSession = structuredClone(targetSession);
  const calls: string[] = [];
  const service = new OrchestratorService(
    storageDouble(calls) as never,
    {} as never,
    {} as never,
    {} as never,
  );
  const internal = service as unknown as {
    recoverKnownWorkflowArtifactPaths(target: ResearchSession): Promise<void>;
    getWorkflowCompletionAuditOptions(target: ResearchSession, stage: string): Promise<Record<string, unknown>>;
    runWorkflowLiteratureSurvey(
      target: ResearchSession,
      models: ModelConfig[],
      chairAiModelId?: string,
      signal?: AbortSignal,
    ): Promise<ResearchSession>;
  };
  internal.recoverKnownWorkflowArtifactPaths = async () => undefined;
  internal.getWorkflowCompletionAuditOptions = async () => ({
    stageLabel: "Literature Survey",
    sessionId: targetSession.id,
    workspacePath: root,
    skipArtifactAccess: true,
  });

  const chair: ModelConfig = {
    id: "test-chair",
    label: "Test Chair",
    provider: "openai-compatible",
    model: "test-model",
    baseUrl: "https://provider.invalid/v1",
    apiKey: "test-only",
    contextWindowTokens: 64_000,
    maxOutputTokens: 8_000,
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.includes("/chat/completions")) {
      return new Response(
        JSON.stringify({ choices: [{ message: { content: "[]" }, finish_reason: "stop" }] }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    if (url.includes("inspirehep.net")) {
      return new Response(JSON.stringify({ hits: { hits: [] } }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response("<?xml version=\"1.0\"?><feed xmlns=\"http://www.w3.org/2005/Atom\"></feed>", {
      status: 200,
      headers: { "Content-Type": "application/atom+xml" },
    });
  };

  try {
    const failure = await internal
      .runWorkflowLiteratureSurvey(targetSession, [chair], chair.id)
      .then(
        () => undefined,
        (error: unknown) => error,
      );
    assert.ok(failure instanceof Error, "a rejected survey artifact must abort the stage");
    // With no accepted artifact the citation plan is empty as a CONSEQUENCE, so the plan's
    // structural assert used to fire first and send the operator to fix a plan that was never
    // the problem. The artifact guard now runs where the rejection is detected.
    assert.equal(
      failure.message,
      "Literature Survey did not return a complete API-authored JSON/LaTeX artifact.",
    );
    assert.doesNotMatch(failure.message, /citation-plan bucket/i);
    assert.deepEqual(targetSession, originalSession);
    assert.equal(calls.includes("save"), false);
    await assertAcceptedFixtureUnchanged(literatureDirectory, acceptedSnapshot);
    assert.equal(await fs.promises.stat(path.join(literatureDirectory, "candidate_references.json")).then(() => true), true);
    assert.equal(await fs.promises.stat(path.join(literatureDirectory, "candidate_references.bib")).then(() => true), true);
  } finally {
    globalThis.fetch = originalFetch;
    await fs.promises.rm(root, { recursive: true, force: true });
  }
});

test("a re-issued Literature Survey round recovers the persisted pool and its spent queries", async () => {
  // Two independent losses used to hit the same re-issued call: workflow.literatureReferences
  // is overwritten with the API-SELECTED subset once a survey commits (and a manual stage retry
  // wipes it and the round counter outright), so the next round saw an almost empty pool and
  // reported round 1; and the query builder received no round information at all, so it
  // re-issued the same queries against the same pool. Both are recovered from the lossless
  // candidate artifact that the previous round already persisted.
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "autophysicist-literature-reissue-"));
  const literatureDirectory = path.join(
    root,
    "autophysicist-output",
    "literature-candidate-first-session",
    "literature-survey",
  );
  await fs.promises.mkdir(literatureDirectory, { recursive: true });
  const candidateReferencesJsonPath = path.join(literatureDirectory, "candidate_references.json");
  const persistedPool = Array.from({ length: 6 }, (_, index) =>
    reference(`Persisted pool reference ${index + 1}`, `persisted-${index + 1}`),
  );
  const persistedQueries = [
    "closest prior work on the studied system",
    "validity conditions stated but never tested",
  ];
  await fs.promises.writeFile(
    candidateReferencesJsonPath,
    JSON.stringify({
      schemaVersion: "autophysicist-literature-candidates-v1",
      generatedAt: "2026-08-16T00:00:00.000Z",
      queryPlan: persistedQueries.map((query) => ({ query, origin: "api_authored" })),
      surveyRound: 1,
      referenceCount: persistedPool.length,
      references: persistedPool,
    }),
    "utf8",
  );

  // The degraded/retry starting point: only one record survives in workflow state, and the
  // round counter has been reset the way a manual stage retry resets it.
  const acceptedReference = reference("Accepted reference", "accepted-reissue");
  const targetSession = session(root, acceptedReference, literatureDirectory);
  targetSession.workflow.literatureCandidateReferencesPath = candidateReferencesJsonPath;
  targetSession.workflow.literatureSurveyRound = 0;

  const calls: string[] = [];
  const service = new OrchestratorService(
    storageDouble(calls) as never,
    {} as never,
    {} as never,
    {} as never,
  );
  const internal = service as unknown as {
    recoverKnownWorkflowArtifactPaths(target: ResearchSession): Promise<void>;
    getWorkflowCompletionAuditOptions(target: ResearchSession, stage: string): Promise<Record<string, unknown>>;
    runWorkflowLiteratureSurvey(
      target: ResearchSession,
      models: ModelConfig[],
      chairAiModelId?: string,
      signal?: AbortSignal,
    ): Promise<ResearchSession>;
  };
  internal.recoverKnownWorkflowArtifactPaths = async () => undefined;
  internal.getWorkflowCompletionAuditOptions = async () => ({
    stageLabel: "Literature Survey",
    sessionId: targetSession.id,
    workspacePath: root,
    skipArtifactAccess: true,
  });

  const chair: ModelConfig = {
    id: "test-chair",
    label: "Test Chair",
    provider: "openai-compatible",
    model: "test-model",
    baseUrl: "https://provider.invalid/v1",
    apiKey: "test-only",
    contextWindowTokens: 64_000,
    maxOutputTokens: 8_000,
  };
  const promptsSent: string[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.includes("/chat/completions")) {
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        messages?: Array<{ content?: string }>;
      };
      for (const message of body.messages ?? []) {
        promptsSent.push(String(message.content ?? ""));
      }
      return new Response(
        JSON.stringify({ choices: [{ message: { content: "[]" }, finish_reason: "stop" }] }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    if (url.includes("inspirehep.net")) {
      return new Response(JSON.stringify({ hits: { hits: [] } }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response("<?xml version=\"1.0\"?><feed xmlns=\"http://www.w3.org/2005/Atom\"></feed>", {
      status: 200,
      headers: { "Content-Type": "application/atom+xml" },
    });
  };

  try {
    // The run still fails downstream (no API artifact), but the candidate artifact is written
    // before the artifact phase, so both recoveries are observable.
    await assert.rejects(internal.runWorkflowLiteratureSurvey(targetSession, [chair], chair.id));

    const queryPrompt = promptsSent.find((prompt) => prompt.includes("PREVIOUSLY ATTEMPTED QUERIES"));
    assert.ok(queryPrompt, "the re-issued round must be told which queries are already spent");
    for (const query of persistedQueries) {
      assert.ok(queryPrompt.includes(query), `the prompt must name the spent query: ${query}`);
    }
    assert.match(queryPrompt, /this is round 2 of this scan stage/);

    const rewritten = JSON.parse(await fs.promises.readFile(candidateReferencesJsonPath, "utf8")) as {
      references: ResearchReference[];
      surveyRound?: number;
      queryHistory?: string[];
    };
    const rewrittenTitles = new Set(rewritten.references.map((entry) => entry.title));
    for (const entry of persistedPool) {
      assert.ok(
        rewrittenTitles.has(entry.title),
        `the re-seeded pool must retain ${entry.title}`,
      );
    }
    assert.equal(rewritten.surveyRound, 2, "the factual round index must not reset with the scientific budget");
    for (const query of persistedQueries) {
      assert.ok(rewritten.queryHistory?.includes(query), "older attempted queries survive the next persisted round");
    }
    const retrievalReceipt = JSON.parse(await fs.promises.readFile(path.join(literatureDirectory, "retrieval_manifest.json"), "utf8"));
    assert.equal(retrievalReceipt.surveyRound, 2);
    assert.equal(retrievalReceipt.evidenceScope, "provider_metadata_retrieval_only_not_full_text_or_novelty_verification");
    assert.ok(Array.isArray(retrievalReceipt.queries));
  } finally {
    globalThis.fetch = originalFetch;
    await fs.promises.rm(root, { recursive: true, force: true });
  }
});

for (const mode of ["background", "selected_idea"] as const) {
  test(`a complete ${mode} API search plan is executed once without count-padding after zero hits`, async (t) => {
    const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "autophysicist-literature-query-plan-"));
    const literatureDirectory = path.join(root, "autophysicist-output", "literature-candidate-first-session", "literature-survey");
    const acceptedReference = reference("Accepted reference", "accepted-query-plan");
    const targetSession = session(root, acceptedReference, literatureDirectory);
    targetSession.workflow.literatureSurveyMode = mode;
    targetSession.workflow.topicSummary = "Precision oscillator spectroscopy calibration uncertainty";
    targetSession.documents = [{
      id: "query-plan-source", name: "source-paper.pdf", mimeType: "application/pdf", fileType: "pdf",
      uploadedAt: "2026-08-16T00:00:00.000Z", pageCount: 1, charCount: 100,
      pdfPath: path.join(root, "source-paper.pdf"), textPath: path.join(root, "source-paper.txt"),
      excerpt: "Precision oscillator spectroscopy\nAbstract\nCalibration uncertainty and response measurement.",
    }];
    if (mode === "selected_idea") {
      targetSession.workflow.selectedIdeaId = "query-plan-idea";
      targetSession.workflow.ideas = [{
        id: "query-plan-idea", title: "Precision oscillator spectroscopy", summary: "Calibration uncertainty",
        motivation: "Quantify response", firstStep: "Study calibration evidence",
      } as ResearchIdea];
    }
    await fs.promises.mkdir(literatureDirectory, { recursive: true });
    const candidatePath = path.join(literatureDirectory, "candidate_references.json");
    const historicalQuery = "historical transport-failed query";
    await fs.promises.writeFile(candidatePath, JSON.stringify({
      schemaVersion: "autophysicist-literature-candidates-v1", surveyRound: 1,
      queryHistory: [historicalQuery], references: [acceptedReference],
    }));
    targetSession.workflow.literatureCandidateReferencesPath = candidatePath;
    const originalSession = structuredClone(targetSession);
    const service = new OrchestratorService(storageDouble([]) as never, {} as never, {} as never, {} as never);
    const internal = service as unknown as {
      recoverKnownWorkflowArtifactPaths(target: ResearchSession): Promise<void>;
      getWorkflowCompletionAuditOptions(target: ResearchSession, stage: string): Promise<Record<string, unknown>>;
      runWorkflowLiteratureSurvey(target: ResearchSession, models: ModelConfig[], chairAiModelId: string): Promise<ResearchSession>;
    };
    internal.recoverKnownWorkflowArtifactPaths = async () => undefined;
    internal.getWorkflowCompletionAuditOptions = async () => ({
      stageLabel: "Literature Survey", sessionId: targetSession.id, workspacePath: root, skipArtifactAccess: true,
    });
    const chair: ModelConfig = {
      id: "test-chair", label: "Test Chair", provider: "openai-compatible", model: "test-model",
      baseUrl: "https://provider.invalid/v1", apiKey: "test-only", contextWindowTokens: 64_000, maxOutputTokens: 8_000,
    };
    const queries = [
      "oscillator calibration", "spectroscopy uncertainty", "response measurement", "quantum metrology",
      ...(mode === "selected_idea" ? ["frequency stability", "instrument noise", "parameter identifiability"] : []),
    ];
    const modelPrompts: string[] = [];
    const inspireQueries: string[] = [];
    const arxivQueries: string[] = [];
    t.mock.timers.enable({ apis: ["setTimeout"] });
    let lastSearchAt = 0;
    const ticker = setInterval(() => {
      if (lastSearchAt && Date.now() - lastSearchAt < 100) t.mock.timers.tick(3_200);
    }, 5);
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/chat/completions")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as { messages?: Array<{ content?: string }> };
        const prompt = (body.messages ?? []).map((entry) => entry.content ?? "").join("\n");
        modelPrompts.push(prompt);
        const content = prompt.includes('Schema: {"queries":[""]}') ? JSON.stringify({ queries }) : "[]";
        return new Response(JSON.stringify({ choices: [{ message: { content }, finish_reason: "stop" }] }), {
          status: 200, headers: { "Content-Type": "application/json" },
        });
      }
      lastSearchAt = Date.now();
      if (url.hostname === "inspirehep.net") {
        inspireQueries.push(url.searchParams.get("q") ?? "");
        return new Response(JSON.stringify({ hits: { total: 0, hits: [] } }), {
          status: 200, headers: { "Content-Type": "application/json" },
        });
      }
      assert.ok(url.hostname.endsWith("arxiv.org"), `unexpected external boundary ${url.hostname}`);
      arxivQueries.push(url.searchParams.get("search_query") ?? url.searchParams.get("query") ?? "");
      return new Response('<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom" xmlns:opensearch="http://a9.com/-/spec/opensearch/1.1/"><opensearch:totalResults>0</opensearch:totalResults></feed>', {
        status: 200, headers: { "Content-Type": "application/atom+xml" },
      });
    };
    try {
      // Stop on the deliberately absent synthesis artifact, after the real
      // collection path has written its receipt. No scientific content is faked.
      await assert.rejects(internal.runWorkflowLiteratureSurvey(targetSession, [chair], chair.id), /did not return a complete API-authored/);
      const receipt = JSON.parse(await fs.promises.readFile(path.join(literatureDirectory, "retrieval_manifest.json"), "utf8")) as {
        queries: Array<{ query: string; returnedRecordCount: number; providers: Array<{ status: string }> }>;
      };
      assert.deepEqual(receipt.queries.map((entry) => entry.query), queries, "no emergency/publication/count-target query branch runs");
      assert.ok(receipt.queries.every((entry) => entry.returnedRecordCount === 0));
      assert.ok(receipt.queries.every((entry) => entry.providers.length === 2));
      assert.ok(receipt.queries.every((entry) => entry.providers.every((provider) => provider.status === "zero_results")));
      assert.equal(arxivQueries.length, queries.length, "each planned query reaches arXiv once");
      assert.deepEqual(inspireQueries, queries, "each planned query reaches INSPIRE once");
      const saved = JSON.parse(await fs.promises.readFile(candidatePath, "utf8")) as {
        queryPlan: Array<{ query: string; origin: string }>; queryHistory: string[];
      };
      assert.deepEqual(saved.queryPlan, queries.map((query) => ({ query, origin: "api_authored" })));
      assert.deepEqual(saved.queryHistory, [historicalQuery, ...queries]);
      assert.equal(modelPrompts.filter((prompt) => prompt.includes('Schema: {"queries":[""]}')).length, 1);
      assert.deepEqual(targetSession, originalSession, "collection does not mutate the accepted caller state");
    } finally {
      globalThis.fetch = originalFetch;
      clearInterval(ticker);
      t.mock.timers.reset();
      await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  });
}

interface LiteratureSplitTransportRun {
  observedPool: Array<{ candidateNumber: number; title: string; sourceContext: boolean; note?: string }>;
  firstArtifact: Record<string, unknown> | undefined;
  repairPrompts: string[];
  latexPrompts: string[];
  acceptedRecord: { artifactJson: { referenceInventory: Array<Record<string, unknown>> } & Record<string, unknown> };
  bindingRecord: Record<string, unknown>;
  materializationDiff: { schemaVersion: string; stage: string; entryCount: number; entries: Array<{ path: string; apiAuthored: unknown; accepted: unknown }> };
  // Contents of local-render-rejection.json beside the binding, when the local-first LaTeX
  // phase persisted one; whether rejected-local-render.tex exists beside it.
  localRenderRejection: Record<string, unknown> | undefined;
  rejectedLocalRenderPersisted: boolean;
}

// Drives one automatic Literature Survey through the split transport against a mocked
// provider: the first JSON-phase artifact mislabels every inventory entry and leaves one
// searched candidate unassessed (so exactly one completeness repair runs), the repaired
// artifact is accepted, and the LaTeX phase then takes whichever path the local-first
// routing selects. The dual audit directory is read back before the temp root is removed.
async function runLiteratureSplitTransport(
  t: TestContext,
  options: { openQuestions?: unknown[]; localReportLatexSwitch?: string },
): Promise<LiteratureSplitTransportRun> {
  const savedLocalReportLatexSwitch = process.env.AP_LOCAL_REPORT_LATEX;
  if (options.localReportLatexSwitch === undefined) {
    delete process.env.AP_LOCAL_REPORT_LATEX;
  } else {
    process.env.AP_LOCAL_REPORT_LATEX = options.localReportLatexSwitch;
  }
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "autophysicist-literature-materialize-"));
  const literatureDirectory = path.join(
    root,
    "autophysicist-output",
    "literature-candidate-first-session",
    "literature-survey",
  );
  await fs.promises.mkdir(literatureDirectory, { recursive: true });
  const candidateReferencesJsonPath = path.join(literatureDirectory, "candidate_references.json");
  // Searched records are re-seeded from the persisted pool; the preserved source context comes
  // from the session's uploaded source document, exactly as in a live run.
  const persistedPool: ResearchReference[] = Array.from({ length: 3 }, (_, index) =>
    reference(`Searched reference ${index + 1}`, `searched-${index + 1}`),
  );
  await fs.promises.writeFile(
    candidateReferencesJsonPath,
    JSON.stringify({
      schemaVersion: "autophysicist-literature-candidates-v1",
      generatedAt: "2026-08-16T00:00:00.000Z",
      queryPlan: [{ query: "closest prior work on the studied system", origin: "api_authored" }],
      surveyRound: 1,
      referenceCount: persistedPool.length,
      references: persistedPool,
    }),
    "utf8",
  );
  const acceptedReference = reference("Accepted reference", "accepted-materialize");
  const targetSession = session(root, acceptedReference, literatureDirectory);
  targetSession.workflow.literatureCandidateReferencesPath = candidateReferencesJsonPath;
  targetSession.workflow.literatureSurveyRound = 0;
  targetSession.documents = [
    {
      id: "source-document",
      name: "source-paper.pdf",
      mimeType: "application/pdf",
      fileType: "pdf",
      uploadedAt: "2026-08-16T00:00:00.000Z",
      pageCount: 1,
      charCount: 64,
      pdfPath: path.join(root, "source-paper.pdf"),
      textPath: path.join(root, "source-paper.txt"),
      excerpt: "A source paper title for the transport regression\nAbstract\nThe studied system.",
    },
  ];

  const calls: string[] = [];
  const service = new OrchestratorService(
    storageDouble(calls) as never,
    {} as never,
    {} as never,
    {} as never,
  );
  const internal = service as unknown as {
    recoverKnownWorkflowArtifactPaths(target: ResearchSession): Promise<void>;
    getWorkflowCompletionAuditOptions(target: ResearchSession, stage: string): Promise<Record<string, unknown>>;
    writeWorkflowPdfFallback(pdfPath: string): Promise<boolean>;
    runWorkflowLiteratureSurvey(
      target: ResearchSession,
      models: ModelConfig[],
      chairAiModelId?: string,
      signal?: AbortSignal,
    ): Promise<ResearchSession>;
  };
  internal.recoverKnownWorkflowArtifactPaths = async () => undefined;
  internal.getWorkflowCompletionAuditOptions = async () => ({
    stageLabel: "Literature Survey",
    sessionId: targetSession.id,
    workspacePath: root,
    skipArtifactAccess: true,
  });
  internal.writeWorkflowPdfFallback = async (pdfPath) => {
    await fs.promises.mkdir(path.dirname(pdfPath), { recursive: true });
    await fs.promises.writeFile(pdfPath, "%PDF-1.4\n% deterministic test artifact\n", "utf8");
    return true;
  };

  const chair: ModelConfig = {
    id: "test-chair",
    label: "Test Chair",
    provider: "openai-compatible",
    model: "test-model",
    baseUrl: "https://provider.invalid/v1",
    apiKey: "test-only",
    contextWindowTokens: 64_000,
    maxOutputTokens: 8_000,
  };

  type PoolEntry = { candidateNumber: number; title: string; sourceContext: boolean; note?: string };
  let observedPool: PoolEntry[] = [];
  let firstArtifact: Record<string, unknown> | undefined;
  const repairPrompts: string[] = [];
  const latexPrompts: string[] = [];
  // The API-authored artifact, as written: every inventory entry carries the opposite
  // sourceContext flag and a "supporting" label, the assessments say "core", and (before the
  // repair) the last searched candidate has no assessment at all.
  const authorArtifact = (pool: PoolEntry[], repaired: boolean): Record<string, unknown> => {
    const searchedNumbers = pool.filter((entry) => !entry.sourceContext).map((entry) => entry.candidateNumber);
    const assessedNumbers = repaired ? searchedNumbers : searchedNumbers.slice(0, -1);
    return {
      status: "complete",
      summary: "Field synthesis for the transport regression.",
      referenceInventory: pool.map((entry) => ({
        candidateNumber: entry.candidateNumber,
        title: entry.title,
        sourceContext: !entry.sourceContext,
        classification: "supporting",
        reason: "as written by the API",
      })),
      referenceAssessments: assessedNumbers.map((candidateNumber) => ({
        candidateNumber,
        classification: "core",
        reason: "closest prior work",
        downstreamUse: "novelty",
      })),
      carryForwardCandidateNumbers: searchedNumbers,
      coverage: {
        reviewedCandidateNumbers: assessedNumbers,
        unreviewedCandidateNumbers: searchedNumbers.filter((candidateNumber) => !assessedNumbers.includes(candidateNumber)),
      },
      citationPlan: [
        {
          bucket: "directly_related",
          label: "Directly related work",
          rationale: "Required context for the manuscript introduction.",
          targetSections: ["Introduction"],
          minimumCitationCount: 1,
          candidateNumbers: searchedNumbers.slice(0, 1),
        },
      ],
      defensibleOpenQuestions: options.openQuestions ?? [],
    };
  };
  // The uploaded document seeds document-driven search queries, and the arXiv adapter paces
  // consecutive requests with a multi-second setTimeout cadence. Only setTimeout is faked
  // (Date stays real, so the cadence arithmetic is untouched) and virtual time is advanced
  // from a real interval only while arXiv requests are actively flowing, which keeps the
  // test to well under a second without touching engine throttle code.
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let lastSearchRequestAt = 0;
  const throttleTicker = setInterval(() => {
    if (lastSearchRequestAt && Date.now() - lastSearchRequestAt < 100) {
      t.mock.timers.tick(3_200);
    }
  }, 5);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.includes("/chat/completions")) {
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        messages?: Array<{ content?: string }>;
      };
      const prompt = (body.messages ?? []).map((message) => String(message.content ?? "")).join("\n");
      let content = "[]";
      if (prompt.includes("OUTPUT PHASE 2 OF 2")) {
        latexPrompts.push(prompt);
        content = "\\documentclass{article}\\begin{document}Survey.\\end{document}";
      } else if (prompt.includes("OUTPUT PHASE 1 API ARTIFACT COMPLETENESS REPAIR.")) {
        repairPrompts.push(prompt);
        content = JSON.stringify({ artifactJson: authorArtifact(observedPool, true) });
      } else if (prompt.includes("OUTPUT PHASE 1 OF 2")) {
        const poolStart = prompt.indexOf("Complete candidate pool");
        const poolText = prompt.slice(prompt.indexOf("[", poolStart), prompt.indexOf("\n]", poolStart) + 2);
        observedPool = JSON.parse(poolText) as PoolEntry[];
        firstArtifact = authorArtifact(observedPool, false);
        content = JSON.stringify({ artifactJson: firstArtifact });
      }
      return new Response(
        JSON.stringify({ choices: [{ message: { content }, finish_reason: "stop" }] }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    lastSearchRequestAt = Date.now();
    if (url.includes("inspirehep.net")) {
      return new Response(JSON.stringify({ hits: { hits: [] } }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response("<?xml version=\"1.0\"?><feed xmlns=\"http://www.w3.org/2005/Atom\"></feed>", {
      status: 200,
      headers: { "Content-Type": "application/atom+xml" },
    });
  };

  try {
    // Only the transport is under test here; whatever the stage does after accepting the
    // artifact is not asserted on, so a downstream rejection does not fail this contract.
    await internal.runWorkflowLiteratureSurvey(targetSession, [chair], chair.id).catch(() => undefined);
    clearInterval(throttleTicker);
    t.mock.timers.reset();

    const callInputsRoot = path.join(root, "autophysicist-output", targetSession.id, "call-inputs");
    const bindingDirectories = (await fs.promises.readdir(callInputsRoot)).filter((entry) =>
      entry.includes("dual-artifact-binding"),
    );
    assert.equal(bindingDirectories.length, 1, bindingDirectories.join(", "));
    const bindingDirectory = path.join(callInputsRoot, bindingDirectories[0]!);
    const readJson = async <T,>(fileName: string): Promise<T> =>
      JSON.parse(await fs.promises.readFile(path.join(bindingDirectory, fileName), "utf8")) as T;
    const exists = (fileName: string): Promise<boolean> =>
      fs.promises.access(path.join(bindingDirectory, fileName)).then(() => true, () => false);
    return {
      observedPool,
      firstArtifact,
      repairPrompts,
      latexPrompts,
      acceptedRecord: await readJson("accepted-artifact-json.json"),
      bindingRecord: await readJson("dual-artifact-binding.json"),
      materializationDiff: await readJson("materialization-diff.json"),
      localRenderRejection: (await exists("local-render-rejection.json"))
        ? await readJson("local-render-rejection.json")
        : undefined,
      rejectedLocalRenderPersisted: await exists("rejected-local-render.tex"),
    };
  } finally {
    clearInterval(throttleTicker);
    t.mock.timers.reset();
    globalThis.fetch = originalFetch;
    if (savedLocalReportLatexSwitch === undefined) {
      delete process.env.AP_LOCAL_REPORT_LATEX;
    } else {
      process.env.AP_LOCAL_REPORT_LATEX = savedLocalReportLatexSwitch;
    }
    await fs.promises.rm(root, { recursive: true, force: true });
  }
}

test("the split transport echoes the API's own artifact into the completeness repair and accepts the engine-projected inventory", async (t) => {
  // Behavioural contract for the in-transport inventory projection: the first JSON-phase
  // artifact mislabels every inventory entry and leaves one searched candidate unassessed, so
  // the completeness validator must send it back for one API repair. The repair request must
  // echo the artifact exactly as the API wrote it (never the engine projection), and the
  // artifact accepted after the repair must carry the pool facts projected by the engine while
  // every non-source classification is the API's own assessment copied verbatim.
  const run = await runLiteratureSplitTransport(t, {});
  const { observedPool, firstArtifact, repairPrompts, latexPrompts, acceptedRecord, bindingRecord, materializationDiff } = run;

  // The compact pool flags the uploaded source record mechanically.
  const sourceNumbers = observedPool.filter((entry) => entry.sourceContext).map((entry) => entry.candidateNumber);
  const searchedNumbers = observedPool.filter((entry) => !entry.sourceContext).map((entry) => entry.candidateNumber);
  assert.ok(sourceNumbers.length >= 1 && searchedNumbers.length >= 2, JSON.stringify(observedPool));
  assert.ok(firstArtifact, "the JSON phase must have been called");

  // Exactly one completeness repair, and it echoes the API's own artifact byte-for-byte:
  // the mislabelled inventory as written, not the engine projection of it.
  assert.equal(repairPrompts.length, 1, "one in-transport completeness repair round");
  const repairPrompt = repairPrompts[0]!;
  assert.match(repairPrompt, /referenceAssessments must cover every non-source candidate; 1 of \d+ are unassessed/);
  const echoStart = repairPrompt.indexOf("Previous API-authored artifactJson:\n");
  assert.ok(echoStart >= 0, "the repair request must echo the previous artifact");
  const echoedArtifact = JSON.parse(
    repairPrompt.slice(echoStart + "Previous API-authored artifactJson:\n".length),
  ) as Record<string, unknown>;
  assert.equal(JSON.stringify(echoedArtifact), JSON.stringify(firstArtifact));

  // The accepted artifact (the one bound to the LaTeX phase and written to the audit record)
  // carries the projected pool facts; every searched label is the API's own assessment.
  const acceptedInventory = acceptedRecord.artifactJson.referenceInventory;
  assert.equal(acceptedInventory.length, observedPool.length);
  for (const entry of acceptedInventory) {
    const candidateNumber = Number(entry.candidateNumber);
    if (sourceNumbers.includes(candidateNumber)) {
      assert.equal(entry.sourceContext, true, `candidate ${candidateNumber} is preserved source context`);
      assert.equal(entry.classification, "preserved_source_context");
    } else {
      assert.equal(entry.sourceContext, false, `candidate ${candidateNumber} is a searched record`);
      assert.equal(entry.classification, "core", "the API's own assessment, copied verbatim");
    }
    assert.equal(entry.reason, "as written by the API", "no other inventory field is touched");
  }
  // The LaTeX phase is local-first for the Literature Survey: the accepted artifact is
  // renderable, so its deterministic renderer serializes it, no API LaTeX call is made, the
  // binding names the local path, and no rejection sidecar exists.
  assert.equal(bindingRecord.latexLocalFirst, true, "the accepted artifact renders locally");
  assert.equal(bindingRecord.localRenderer, "stage_renderer", "the Literature Survey renders through its own local renderer");
  assert.equal(bindingRecord.localFirstRoute, "stage_renderer");
  assert.equal(bindingRecord.transport, "local_deterministic_render");
  assert.equal(latexPrompts.length, 0, "no API LaTeX phase call when the local render is accepted");
  assert.equal(
    bindingRecord.artifactJsonSha256,
    createHash("sha256").update(JSON.stringify(acceptedRecord.artifactJson, null, 2), "utf8").digest("hex"),
    "the local render is bound to the accepted artifact",
  );
  assert.equal(run.localRenderRejection, undefined, "an accepted local render writes no rejection sidecar");
  assert.equal(run.rejectedLocalRenderPersisted, false);

  // Every value the materialization hook replaced is audited in a sidecar beside the
  // binding (computed against the repaired API artifact), and never on the artifact or
  // the accepted-artifact record themselves.
  assert.equal(materializationDiff.schemaVersion, "autophysicist-artifact-materialization-diff-v1");
  assert.match(materializationDiff.stage, /^Literature Survey/);
  assert.equal(materializationDiff.entryCount, materializationDiff.entries.length);
  assert.ok(materializationDiff.entries.length > 0, "the flipped inventory flags are recorded");
  for (const entry of materializationDiff.entries) {
    assert.match(entry.path, /^artifactJson\.referenceInventory\[\d+\]\.(?:sourceContext|classification)$/, entry.path);
  }
  const flippedSourceEntry = materializationDiff.entries.find((entry) =>
    entry.path === `artifactJson.referenceInventory[${observedPool.findIndex((candidate) => candidate.sourceContext)}].sourceContext`,
  );
  assert.deepEqual(
    flippedSourceEntry && { apiAuthored: flippedSourceEntry.apiAuthored, accepted: flippedSourceEntry.accepted },
    { apiAuthored: false, accepted: true },
    "the diff records the repaired API value against the accepted projection",
  );
  assert.ok(!("materializationDiff" in acceptedRecord), "the accepted-artifact record carries no diff");
  assert.ok(!("materializationDiff" in acceptedRecord.artifactJson), "the artifact carries no diff");
  assert.ok(!JSON.stringify(acceptedRecord).includes("autophysicist-artifact-materialization-diff-v1"));
});

test("a locally unrenderable accepted artifact routes the LaTeX phase to the API and persists the rejection", async (t) => {
  // The completeness validator accepts this artifact (it checks inventory/assessment/citation
  // structure only), but the Literature renderer's pre-check declines the open question's
  // numeric candidate syntax. The pre-check is a path decision: the accepted artifact is
  // untouched, the rejection is written beside the binding, and the API LaTeX phase is
  // handed exactly the accepted artifact.
  const run = await runLiteratureSplitTransport(t, {
    openQuestions: ["G1: compare references 12 through 15 as a block."],
  });
  assert.equal(run.repairPrompts.length, 1, "the JSON phase is unchanged: one completeness repair");
  assert.deepEqual(
    run.acceptedRecord.artifactJson.defensibleOpenQuestions,
    ["G1: compare references 12 through 15 as a block."],
    "the accepted artifact keeps the open question exactly as the API wrote it",
  );
  const { bindingRecord } = run;
  assert.equal(bindingRecord.latexLocalFirst, false);
  assert.equal(bindingRecord.localFirstRoute, "stage_renderer", "the route was taken");
  assert.equal(bindingRecord.localFirstAttempted, true, "the local render was attempted before the API phase");
  assert.equal(bindingRecord.transport, "separate_json_and_latex_api_calls");
  const bindingRejection = bindingRecord.localRenderRejection as Record<string, unknown>;
  assert.ok(bindingRejection, "the binding records the rejection summary");
  assert.equal(bindingRejection.renderer, "none", "the stage renderer declined and no generic fallback was enabled");
  assert.equal(bindingRejection.rejectedPdfLatexSha256, null, "no document was rendered");
  assert.equal(bindingRejection.sidecar, "local-render-rejection.json");
  assert.deepEqual(bindingRejection.issues, ["stage renderer pre-check: the accepted artifactJson is not locally renderable"]);
  const sidecar = run.localRenderRejection;
  assert.ok(sidecar, "local-render-rejection.json is written beside the binding");
  assert.equal(sidecar.schemaVersion, "autophysicist-local-render-rejection-v1");
  assert.match(String(sidecar.stage), /^Literature Survey/);
  assert.equal(sidecar.route, "stage_renderer");
  assert.equal(sidecar.renderer, "none");
  assert.deepEqual(sidecar.issues, bindingRejection.issues);
  assert.equal("rejectedPdfLatexSha256" in sidecar, false);
  assert.match(String(sidecar.rejectedAt), /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(run.rejectedLocalRenderPersisted, false, "a declined pre-check has no rejected document to persist");
  // The API LaTeX phase ran once and received the accepted artifact verbatim.
  assert.equal(run.latexPrompts.length, 1, "exactly one API LaTeX phase call after the local decline");
  const latexEcho = run.latexPrompts[0]!.slice(
    run.latexPrompts[0]!.indexOf("Accepted API-authored artifactJson:\n") + "Accepted API-authored artifactJson:\n".length,
  );
  assert.equal(JSON.stringify(JSON.parse(latexEcho)), JSON.stringify(run.acceptedRecord.artifactJson));
});

test("AP_LOCAL_REPORT_LATEX=0 disables the local-first LaTeX phase and leaves no rejection sidecar", async (t) => {
  const run = await runLiteratureSplitTransport(t, { localReportLatexSwitch: "0" });
  const { bindingRecord } = run;
  assert.equal(bindingRecord.latexLocalFirst, false);
  assert.equal(bindingRecord.localFirstRoute, "explicitly_disabled");
  assert.equal(bindingRecord.localFirstAttempted, false, "no local render is attempted under the explicit switch");
  assert.equal("localRenderRejection" in bindingRecord, false, "nothing was rejected, so nothing is recorded");
  assert.equal(bindingRecord.transport, "separate_json_and_latex_api_calls");
  assert.equal(run.localRenderRejection, undefined);
  assert.equal(run.rejectedLocalRenderPersisted, false);
  assert.equal(run.latexPrompts.length, 1, "the API LaTeX phase serializes the accepted artifact");
  const latexEcho = run.latexPrompts[0]!.slice(
    run.latexPrompts[0]!.indexOf("Accepted API-authored artifactJson:\n") + "Accepted API-authored artifactJson:\n".length,
  );
  assert.equal(JSON.stringify(JSON.parse(latexEcho)), JSON.stringify(run.acceptedRecord.artifactJson));
});

const orchestratorDepthSourceText = fs.readFileSync(path.resolve("src/services/orchestrator.ts"), "utf8");

// Drive the fixtures off the engine constants so raising or lowering the floor cannot leave
// these regressions asserting against a number the engine no longer uses.
function orchestratorNumericConstant(name: string): number {
  const declaration = orchestratorDepthSourceText.match(new RegExp(`^const ${name} =\\s*([^;]+);`, "m"));
  assert.ok(declaration, `${name} must remain a top-level numeric constant in orchestrator.ts`);
  const factors = declaration[1].split("*").map((factor) => Number(factor.replace(/_/g, "").trim()));
  assert.ok(
    factors.length > 0 && factors.every((factor) => Number.isFinite(factor)),
    `${name} must remain a product of numeric literals`,
  );
  return factors.reduce((product, factor) => product * factor, 1);
}

const API_ASSESSED_CANDIDATE_FLOOR = orchestratorNumericConstant(
  "MIN_API_ASSESSED_LITERATURE_CANDIDATE_COUNT",
);
const DEPTH_DEEPENING_MAX_ROUNDS = orchestratorNumericConstant("LITERATURE_DEPTH_DEEPENING_MAX_ROUNDS");
const BACKGROUND_MAX_ROUNDS = orchestratorNumericConstant("BACKGROUND_LITERATURE_MAX_ROUNDS");
const NON_SOURCE_REFERENCE_TARGET = orchestratorNumericConstant(
  "MIN_NON_SOURCE_LITERATURE_REFERENCE_COUNT",
);

function surveyCoverageJson(apiAssessedCandidateCount: number): string {
  return JSON.stringify({
    schemaVersion: "autophysicist-literature-survey-v1",
    status: "complete",
    summary: "An API-authored survey summary.",
    coverage: {
      reviewedCandidateNumbers: Array.from({ length: apiAssessedCandidateCount }, (_, index) => index + 1),
      reviewRequiredCandidateCount: apiAssessedCandidateCount,
    },
  });
}

// Every reference here is non-source, so the advisory coverage target is met and the depth floor
// is the only thing that can route another round.
function coverageMeetingReferences(): ResearchReference[] {
  return Array.from({ length: NON_SOURCE_REFERENCE_TARGET }, (_, index) =>
    reference(`Screened reference ${index + 1}`, `depth-${index + 1}`),
  );
}

async function runLiteratureDepthRouting(options: {
  surveyJson?: string;
  surveyRound: number;
  surveyAbortCount?: number;
  generationRunIssues?: string[];
}): Promise<{ startedRunKinds: string[]; routed: ResearchSession; messages: string[] }> {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "autophysicist-literature-depth-"));
  const literatureDirectory = path.join(
    root,
    "autophysicist-output",
    "literature-candidate-first-session",
    "literature-survey",
  );
  await fs.promises.mkdir(literatureDirectory, { recursive: true });
  if (options.surveyJson !== undefined) {
    await fs.promises.writeFile(
      path.join(literatureDirectory, "literature_survey.json"),
      options.surveyJson,
      "utf8",
    );
  }
  const routed = session(root, reference("Accepted reference", "depth-accepted"), literatureDirectory);
  routed.workflow.literatureReferences = coverageMeetingReferences();
  routed.workflow.literatureSurveyRound = options.surveyRound;
  routed.workflow.literatureNoGrowthCount = 0;
  if (options.surveyAbortCount !== undefined) {
    routed.workflow.literatureSurveyAbortCount = options.surveyAbortCount;
  }
  if (options.generationRunIssues && routed.workflow.generationRun) {
    routed.workflow.generationRun.issues = [...options.generationRunIssues];
  }

  const calls: string[] = [];
  const service = new OrchestratorService(
    storageDouble(calls) as never,
    {} as never,
    {} as never,
    {} as never,
  );
  const startedRunKinds: string[] = [];
  const internal = service as unknown as {
    assertSourceReadyForLiterature(target: ResearchSession): Promise<void>;
    startBackgroundWorkflowGenerationRun(
      target: ResearchSession,
      models: ModelConfig[],
      kind: string,
      chairAiModelId?: string,
    ): Promise<ResearchSession>;
    continueFromLiteratureToIdeaWorkflow(
      target: ResearchSession,
      models: ModelConfig[],
      chairAiModelId?: string,
    ): Promise<ResearchSession>;
  };
  internal.assertSourceReadyForLiterature = async () => undefined;
  internal.startBackgroundWorkflowGenerationRun = async (started, _models, kind) => {
    startedRunKinds.push(kind);
    return started;
  };
  const chair = {
    id: "test-chair",
    label: "Test Chair",
    provider: "openai-compatible",
    model: "test-model",
    baseUrl: "http://127.0.0.1:1",
  } as ModelConfig;

  try {
    await internal.continueFromLiteratureToIdeaWorkflow(routed, [chair], chair.id);
    return {
      startedRunKinds,
      routed,
      messages: routed.messages.map((message) => message.content),
    };
  } finally {
    await fs.promises.rm(root, { recursive: true, force: true });
  }
}

test("a Literature Survey below the API-assessed depth floor buys one more bounded round instead of throwing", async () => {
  const { startedRunKinds, routed, messages } = await runLiteratureDepthRouting({
    surveyJson: surveyCoverageJson(API_ASSESSED_CANDIDATE_FLOOR - 1),
    surveyRound: BACKGROUND_MAX_ROUNDS,
  });
  assert.deepEqual(startedRunKinds, ["literature"]);
  assert.equal(routed.workflow.stage, "literature_confirmation");
  const deepeningMessage = messages.join("\n");
  assert.match(deepeningMessage, new RegExp(`below the depth floor of ${API_ASSESSED_CANDIDATE_FLOOR}`));
  assert.match(
    deepeningMessage,
    new RegExp(
      `another literature-search round \\(${BACKGROUND_MAX_ROUNDS + DEPTH_DEEPENING_MAX_ROUNDS}/${BACKGROUND_MAX_ROUNDS + DEPTH_DEEPENING_MAX_ROUNDS}\\)`,
    ),
  );
  assert.match(deepeningMessage, /bounded literature deepening and not a quality verdict/);
});

test("a Literature Survey at the API-assessed depth floor proceeds to Idea Generation untouched", async () => {
  const { startedRunKinds, routed, messages } = await runLiteratureDepthRouting({
    surveyJson: surveyCoverageJson(API_ASSESSED_CANDIDATE_FLOOR),
    surveyRound: BACKGROUND_MAX_ROUNDS,
  });
  assert.deepEqual(startedRunKinds, ["idea_generation"]);
  assert.equal(routed.workflow.stage, "idea_generation_confirmation");
  assert.equal(routed.workflow.carriedCaveats, undefined);
  assert.doesNotMatch(messages.join("\n"), /depth floor/);
});

test("a second consecutive thin Literature Survey ends the deepening with a caveat instead of looping", async () => {
  const { startedRunKinds, routed, messages } = await runLiteratureDepthRouting({
    surveyJson: surveyCoverageJson(API_ASSESSED_CANDIDATE_FLOOR - 1),
    surveyRound: BACKGROUND_MAX_ROUNDS + DEPTH_DEEPENING_MAX_ROUNDS,
  });
  assert.deepEqual(
    startedRunKinds,
    ["idea_generation"],
    "the deepening allowance never grows past one extra round however thin the survey stays",
  );
  assert.equal(routed.workflow.stage, "idea_generation_confirmation");
  const caveats = routed.workflow.carriedCaveats ?? [];
  assert.equal(caveats.length, 1);
  assert.match(caveats[0], new RegExp(`below the floor of ${API_ASSESSED_CANDIDATE_FLOOR}`));
  assert.ok(
    (routed.workflow.generationRun?.issues ?? []).includes(caveats[0]),
    "the unmet depth floor must travel with the generation run as a named limitation",
  );
  assert.doesNotMatch(messages.join("\n"), /another literature-search round/);
});

test("an unreadable or coverage-less Literature Survey disarms the depth floor instead of blocking", async () => {
  for (const surveyJson of [undefined, "accepted:literature_survey.json", JSON.stringify({ status: "complete" })]) {
    const { startedRunKinds, routed, messages } = await runLiteratureDepthRouting({
      surveyJson,
      surveyRound: BACKGROUND_MAX_ROUNDS,
    });
    assert.deepEqual(
      startedRunKinds,
      ["idea_generation"],
      `an absent depth signal (${String(surveyJson).slice(0, 24)}) must not fire the floor`,
    );
    assert.equal(routed.workflow.carriedCaveats, undefined);
    assert.doesNotMatch(messages.join("\n"), /depth floor/);
  }
});

const MAX_SURVEY_ABORT_AUTO_ROUNDS = orchestratorNumericConstant(
  "MAX_LITERATURE_SURVEY_ABORT_AUTO_ROUNDS",
);

test("a session that never aborted routes exactly as before: the abort fuse is dead code", async () => {
  // Behavioural-equivalence guard for FIX B. The counter defaults to 0, so on any session
  // that never aborted both new gates are unreachable and every existing routing decision at
  // this junction is taken on an identical path.
  const absent = await runLiteratureDepthRouting({
    surveyJson: surveyCoverageJson(API_ASSESSED_CANDIDATE_FLOOR),
    surveyRound: BACKGROUND_MAX_ROUNDS,
  });
  const zeroed = await runLiteratureDepthRouting({
    surveyJson: surveyCoverageJson(API_ASSESSED_CANDIDATE_FLOOR),
    surveyRound: BACKGROUND_MAX_ROUNDS,
    surveyAbortCount: 0,
  });
  assert.deepEqual(absent.startedRunKinds, ["idea_generation"]);
  assert.deepEqual(zeroed.startedRunKinds, absent.startedRunKinds);
  assert.equal(zeroed.routed.workflow.stage, absent.routed.workflow.stage);
  assert.deepEqual(zeroed.messages, absent.messages);
  assert.equal(zeroed.routed.workflow.carriedCaveats, undefined);
});

test("a Literature Survey abort still buys one bounded automatic repair round", async () => {
  // A survey that THROWS commits neither its round nor its references, so the no-growth and
  // round-budget exits can never observe it. At the cap minus one the engine must still
  // relaunch: an abort commits nothing, so forcing forward on the first one would give the
  // stage zero automatic repair.
  const { startedRunKinds, routed } = await runLiteratureDepthRouting({
    surveyJson: surveyCoverageJson(API_ASSESSED_CANDIDATE_FLOOR - 1),
    surveyRound: 0,
    surveyAbortCount: MAX_SURVEY_ABORT_AUTO_ROUNDS,
  });
  assert.deepEqual(startedRunKinds, ["literature"]);
  assert.equal(routed.workflow.carriedCaveats, undefined);
});

test("a Literature Survey stuck aborting takes the forward route instead of re-entering search/survey", async () => {
  const recordedCause =
    "Artifact attempt 1/1: referenceInventory must cover every one of the 138 candidate(s) exactly once; " +
    "1 candidateNumber(s) are absent: 138. Add one referenceInventory entry per missing candidateNumber.";
  const { startedRunKinds, routed, messages } = await runLiteratureDepthRouting({
    surveyJson: surveyCoverageJson(API_ASSESSED_CANDIDATE_FLOOR - 1),
    surveyRound: 0,
    surveyAbortCount: MAX_SURVEY_ABORT_AUTO_ROUNDS + 1,
    generationRunIssues: [recordedCause],
  });
  assert.deepEqual(
    startedRunKinds,
    ["idea_generation"],
    "the abort allowance never grows however many times the survey aborts",
  );
  assert.equal(routed.workflow.stage, "idea_generation_confirmation");

  const caveats = routed.workflow.carriedCaveats ?? [];
  assert.equal(caveats.length, 1);
  assert.match(caveats[0]!, /Literature Survey did not complete: 2 automatic attempt\(s\) ended in a stage abort/);
  assert.match(caveats[0]!, /Downstream stages inherit an unscreened literature base/);
  assert.ok(
    caveats[0]!.endsWith(`Last recorded cause: ${recordedCause}`),
    "the caveat must carry the exact recorded structural defect forward verbatim",
  );
  assert.ok(
    (routed.workflow.generationRun?.issues ?? []).includes(caveats[0]!),
    "the abort limitation must travel with the generation run",
  );

  const transcript = messages.join("\n");
  assert.match(transcript, /Literature Survey Did Not Complete: Continuing/);
  assert.match(transcript, /rather than re-entering the same search\/survey pair indefinitely/);
  assert.match(transcript, /re-arms the survey budget automatically/);
  assert.doesNotMatch(transcript, /another literature-search round/);
});

test("an explicit operator resurvey still overrides a spent abort fuse", async () => {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "autophysicist-literature-force-"));
  const literatureDirectory = path.join(
    root,
    "autophysicist-output",
    "literature-candidate-first-session",
    "literature-survey",
  );
  await fs.promises.mkdir(literatureDirectory, { recursive: true });
  const routed = session(root, reference("Accepted reference", "force-accepted"), literatureDirectory);
  routed.workflow.literatureSurveyAbortCount = MAX_SURVEY_ABORT_AUTO_ROUNDS + 5;
  const calls: string[] = [];
  const service = new OrchestratorService(
    storageDouble(calls) as never,
    {} as never,
    {} as never,
    {} as never,
  );
  const startedRunKinds: string[] = [];
  const internal = service as unknown as {
    assertSourceReadyForLiterature(target: ResearchSession): Promise<void>;
    startBackgroundWorkflowGenerationRun(
      target: ResearchSession,
      models: ModelConfig[],
      kind: string,
    ): Promise<ResearchSession>;
    continueFromLiteratureToIdeaWorkflow(
      target: ResearchSession,
      models: ModelConfig[],
      chairAiModelId?: string,
      signal?: AbortSignal,
      forceResurvey?: boolean,
    ): Promise<ResearchSession>;
  };
  internal.assertSourceReadyForLiterature = async () => undefined;
  internal.startBackgroundWorkflowGenerationRun = async (started, _models, kind) => {
    startedRunKinds.push(kind);
    return started;
  };
  const chair = {
    id: "test-chair",
    label: "Test Chair",
    provider: "openai-compatible",
    model: "test-model",
    baseUrl: "http://127.0.0.1:1",
  } as ModelConfig;

  try {
    await internal.continueFromLiteratureToIdeaWorkflow(routed, [chair], chair.id, undefined, true);
    assert.deepEqual(startedRunKinds, ["literature"]);
    assert.equal(routed.workflow.carriedCaveats, undefined);
  } finally {
    await fs.promises.rm(root, { recursive: true, force: true });
  }
});
