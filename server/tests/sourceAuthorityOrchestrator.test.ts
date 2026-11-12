import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  buildCompleteWorkflowSourceContext,
  buildSourceDigestDownstreamHandoff,
  buildSourceDigestHandoffCoverage,
  buildSourceFormulaLedgerDigestOrientationPromptSection,
  buildWorkflowSourceInputPackage,
  OrchestratorService,
} from "../src/services/orchestrator.js";
import { SOURCE_BUNDLE_LOCATOR_MANIFEST_TOP_LEVEL_KEYS, sourceBundleManifest } from "../src/utils/sourceBundle.js";
import {
  buildSourceFormulaLedgerInlineMathCandidateTemplate,
  extractSourceFormulaLedgerDisplayEnvironments,
  validateSourceFormulaLedgerResolvedTexFidelity,
} from "../src/services/sourceFormulaLedgerFidelity.js";
import type {
  ModelConfig,
  ResearchReference,
  ResearchSession,
  SessionDocument,
  SessionMessage,
} from "../src/types.js";

const testDirectory = path.dirname(fileURLToPath(import.meta.url));
const orchestratorText = fs.readFileSync(
  path.resolve(testDirectory, "../src/services/orchestrator.ts"),
  "utf8",
);

function methodText(name: string): string {
  const start = [
    `  private async ${name}(`,
    `  async ${name}(`,
    `  private ${name}(`,
    `  ${name}(`,
  ].map((pattern) => orchestratorText.indexOf(pattern)).find((index) => index >= 0) ?? -1;
  assert.notEqual(start, -1, `missing orchestrator method ${name}`);
  const nextMethod = orchestratorText.indexOf("\n  private ", start + 1);
  const nextPublicMethod = orchestratorText.indexOf("\n  async ", start + 1);
  const candidates = [nextMethod, nextPublicMethod].filter((index) => index > start);
  const end = candidates.length ? Math.min(...candidates) : orchestratorText.length;
  return orchestratorText.slice(start, end);
}

test("automatic Source completion checkpoints Digest before Ledger and keeps Ledger failure blocking", () => {
  const backgroundRun = methodText("runWorkflowGenerationInBackgroundWithoutRepairRollback");
  const ledgerGeneration = methodText("generateAndExportSourceFormulaLedger");
  const reusableDigest = methodText("loadReusableSourceDigestCheckpoint");
  const topicStart = backgroundRun.indexOf('if (kind === "topic")');
  const literatureStart = backgroundRun.indexOf('if (kind === "literature")', topicStart + 1);
  const topicBranch = backgroundRun.slice(topicStart, literatureStart);
  const digestCheckpointIndex = topicBranch.indexOf("digestPromotionEntries");
  const ledgerGenerationIndex = topicBranch.indexOf("generateAndExportSourceFormulaLedger");

  assert.match(topicBranch, /\.source-authority\.pending-/);
  assert.ok(digestCheckpointIndex >= 0, "Source Digest has an independent promotion checkpoint");
  assert.ok(
    digestCheckpointIndex < ledgerGenerationIndex,
    "Source Digest is promoted before the Ledger API call starts",
  );
  assert.match(topicBranch, /Source Digest checkpoint accepted/);
  assert.match(topicBranch, /reusableSourceDigest/);
  assert.match(reusableDigest, /sourceDigestInputFingerprint/);
  assert.match(reusableDigest, /validateSourceDigestArtifactJson/);
  assert.match(topicBranch, /collectWorkflowFilePromotionEntries/);
  assert.match(topicBranch, /promoteAndCommitWorkflowFiles/);
  assert.match(ledgerGeneration, /validateSourceFormulaLedgerAgainstResolvedTexChunks/);
  assert.match(topicBranch, /Source resolution, Source Digest, and Source Formula Ledger completed/);
  assert.doesNotMatch(topicBranch, /Source Formula Ledger could not be generated/);
  assert.doesNotMatch(topicBranch, /sourceFormulaLedgerIssue/);
});

test("automatic Source authority uses one complete JSON-only call per artifact and local presentation", () => {
  const backgroundRun = methodText("runWorkflowGenerationInBackgroundWithoutRepairRollback");
  const ledgerGeneration = methodText("generateAndExportSourceFormulaLedger");
  const presentationBundle = methodText("writeSourceAuthorityPresentationBundle");
  const jsonOnlyCompletion = methodText("generateApiJsonOnlyArtifactPayload");
  const topicStart = backgroundRun.indexOf('if (kind === "topic")');
  const literatureStart = backgroundRun.indexOf('if (kind === "literature")', topicStart + 1);
  const topicBranch = backgroundRun.slice(topicStart, literatureStart);

  assert.equal(
    (topicBranch.match(/generateApiJsonOnlyArtifactPayload\(/g) ?? []).length,
    1,
    "Source Digest has one normal API call site",
  );
  assert.equal(
    (ledgerGeneration.match(/generateApiJsonOnlyArtifactPayload\(/g) ?? []).length,
    1,
    "Source Formula Ledger has one normal API call site",
  );
  assert.match(topicBranch, /buildCompleteWorkflowSourceContext/);
  assert.match(ledgerGeneration, /buildCompleteWorkflowSourceContext/);
  assert.match(presentationBundle, /renderSourceFormulaLedgerJsonAsLatex/);
  assert.match(ledgerGeneration, /writeSourceAuthorityPresentationBundle/);
  assert.match(presentationBundle, /writeSourceAuthorityPresentationBinding/);
  assert.match(presentationBundle, /source_authority_json_pdfkit-v1/);
  assert.match(topicBranch, /requiresLosslessInlinePrompt: true/);
  assert.match(ledgerGeneration, /requiresLosslessInlinePrompt: true/);
  assert.doesNotMatch(ledgerGeneration, /generateApiBackHalfArtifactPayload/);
  assert.match(jsonOnlyCompletion, /completeWorkflowJsonOnlyArtifact/);
  assert.doesNotMatch(jsonOnlyCompletion, /pdfLatex[^:]*:\s*artifact/);
});

test("Source failure guidance preserves and conditionally reuses the durable Digest checkpoint", () => {
  assert.equal(
    (orchestratorText.match(/buildSourceDocumentGenerationRetryMessage\(/g) ?? []).length,
    3,
    "one shared helper serves both runtime-interruption and provider-failure paths",
  );
  assert.match(orchestratorText, /function hasRecordedSourceDigestCheckpoint/);
  assert.match(orchestratorText, /A durable Source Digest checkpoint is recorded and remains available/);
  assert.match(orchestratorText, /A matching checkpoint skips the Source Digest API call and resumes at Source Formula Ledger/);
  assert.match(orchestratorText, /a stale checkpoint is regenerated safely/);
});

test("manual Source completion accepts authority JSON and locally renders the bound presentation trio", () => {
  const manualSource = methodText("applyManualSourceDigest");

  assert.match(manualSource, /complete API-authored Source Formula Ledger JSON/);
  assert.doesNotMatch(manualSource, /requires complete API-authored JSON and LaTeX outputs/);
  assert.match(manualSource, /workflow\.sourceDigestJsonPath = sourceResolutionArtifacts\.sourceDigestJsonPath/);
  assert.match(manualSource, /writeSourceAuthorityPresentationBundle/);
  assert.match(manualSource, /validateSourceFormulaLedgerAgainstResolvedTexChunks/);
  assert.match(manualSource, /promoteAndCommitWorkflowFiles/);
});

test("every Literature launcher reuses the shared Source-ready prerequisite", () => {
  const launcher = methodText("startBackgroundWorkflowGenerationRun");
  const paperStyle = methodText("setWorkflowPaperStyle");
  const manualLiterature = methodText("applyManualLiteratureSurvey");
  const literatureContinuation = methodText("continueFromLiteratureToIdeaWorkflow");
  const prerequisite = methodText("assertSourceReadyForLiterature");

  assert.match(launcher, /effectiveKind === "literature"[\s\S]*?assertSourceReadyForLiterature/);
  assert.match(paperStyle, /assertSourceReadyForLiterature/);
  assert.match(manualLiterature, /assertSourceReadyForLiterature/);
  assert.match(literatureContinuation, /assertSourceReadyForLiterature/);
  assert.match(prerequisite, /collectSourceReadyPrerequisiteIssues/);
  assert.match(prerequisite, /validateSourceFormulaLedgerAgainstResolvedTexChunks/);
  assert.match(prerequisite, /Source Digest PDF/);
  assert.match(prerequisite, /Source Formula Ledger PDF/);
});

test("Source export writes lossless bibliography authority instead of rebuilding raw BibTeX", () => {
  const sourceExport = methodText("generateAndExportSourceResolutionArtifacts");

  assert.match(sourceExport, /buildSourceBibliographyArtifacts\(session\.documents\)/);
  assert.match(sourceExport, /entryAuthorities\.map\(\(entry\) => entry\.entry\)/);
  assert.doesNotMatch(
    sourceExport,
    /sourceBibliographyReferences\.map\([\s\S]*?buildBibEntry/,
  );
});

const SOURCE_CHUNK_ID = "document_001_source_chunk_0001";

function sourceDigestJson(): Record<string, unknown> {
  return {
    status: "complete",
    conciseSummary: "Complete source digest used by the transition-gate test.",
    sourceRepresentation: "resolved_tex",
    mainQuestions: ["Test question"],
    sourceClaims: ["Test claim"],
    reusableInputs: ["Test input"],
    formulaLedgerPriorities: ["Test equation"],
    dataAndValidationAnchors: ["Test table"],
    limitationsAndUnknowns: [],
    calibrationAndInferenceAudit: {
      applicability: "not_applicable",
      sourceSignals: [],
      missingAuthorityDimensions: [],
      downstreamDisposition: "not_applicable",
    },
    coverage: {
      reviewedChunkIds: [SOURCE_CHUNK_ID],
      sourceMaterialReviewed: ["Complete test source"],
      unresolvedMaterial: [],
    },
    nextStage: "source_formula_ledger",
  };
}

function sourceLedgerJson(): Record<string, unknown> {
  return {
    status: "complete",
    sourceRepresentations: ["resolved TeX source"],
    coverage: {
      reviewedChunkIds: [SOURCE_CHUNK_ID],
      reviewedMaterial: ["Complete test source"],
      unresolvedMaterial: [],
    },
    equations: [{
      id: `${SOURCE_CHUNK_ID}__display_0001`,
      sourceChunkId: SOURCE_CHUNK_ID,
      displayIndexInChunk: 1,
      environmentKind: "equation",
      sourceLocation: "equation block",
      sourceExactTex: "E=mc^2",
      sourceFaithfulExpression: "",
      symbols: [],
      role: "test relation",
      executableStatus: "executable",
      missingItems: [],
    }],
    parametersAndQuantities: [],
    statementsAndConstraints: [],
    calibrationAndInferenceProvenance: [],
    downstreamUseRules: ["Preserve source authority."],
    nextStage: "literature_survey",
  };
}

test("a persisted Source Digest checkpoint is reusable only for the exact complete source input", async () => {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "autophysicist-source-digest-checkpoint-"));
  const sourcePath = path.join(root, "source.tex");
  await fs.promises.writeFile(
    sourcePath,
    "\\documentclass{article}\n\\begin{document}\nCheckpoint source.\n\\begin{equation}\nE=mc^2\n\\end{equation}\n\\end{document}\n",
    "utf8",
  );
  const session = {
    id: "source-digest-checkpoint-session",
    title: "Source Digest checkpoint",
    createdAt: "2026-09-01T00:00:00.000Z",
    updatedAt: "2026-09-01T00:00:00.000Z",
    workspacePath: root,
    autoResearchEnabled: false,
    externalDataAcquisitionEnabled: true,
    workflow: {
      stage: "topic_input",
      topicPrompt: "checkpoint topic",
      topicNotes: ["preserve exact source"],
      topicSummary: "",
      potentialDirections: [],
      documentSummary: "",
      literatureReferences: [],
      literatureCitationPlan: [],
      ideas: [],
      topIdeaIds: [],
      rejectedIdeaIds: [],
      plans: [],
      derivations: [],
      dataArtifacts: [],
      programs: [],
    },
    authors: [],
    documents: [{
      id: "source-document",
      name: "source.tex",
      mimeType: "application/x-tex",
      fileType: "source",
      uploadedAt: "2026-09-01T00:00:00.000Z",
      pageCount: 0,
      charCount: 120,
      filePath: sourcePath,
      pdfPath: "",
      textPath: sourcePath,
      sourceTexPath: sourcePath,
      sourceResolution: "uploaded_source",
      excerpt: "Checkpoint source.",
    }],
    messages: [],
    activity: [],
    pendingWrites: [],
    pendingCommands: [],
    isolatedRuns: [],
  } as ResearchSession;
  const service = new OrchestratorService(
    transitionStorageDouble(root) as never,
    {} as never,
    {} as never,
    {} as never,
  );
  const internal = service as unknown as {
    generateAndExportSourceResolutionArtifacts(
      targetSession: ResearchSession,
      summary: string,
      latex: string | undefined,
      artifactJson: Record<string, unknown>,
    ): Promise<{
      sourceManifestPath?: string;
      sourceDigestMarkdownPath?: string;
      sourceDigestJsonPath?: string;
      sourceDigestPdfPath?: string;
      sourceBibliographyPath?: string;
      sourceCitationKeysPath?: string;
    }>;
    loadReusableSourceDigestCheckpoint(targetSession: ResearchSession): Promise<{
      artifactJson: Record<string, unknown>;
      summary: string;
    } | undefined>;
    recoverKnownWorkflowArtifactPaths(targetSession: ResearchSession): Promise<boolean>;
  };

  try {
    const artifactJson = sourceDigestJson();
    const paths = await internal.generateAndExportSourceResolutionArtifacts(
      session,
      String(artifactJson.conciseSummary),
      undefined,
      artifactJson,
    );
    Object.assign(session.workflow, paths);

    const reusable = await internal.loadReusableSourceDigestCheckpoint(session);
    assert.equal(reusable?.summary, artifactJson.conciseSummary);
    assert.deepEqual(reusable?.artifactJson, artifactJson);

    session.workflow.topicNotes.push("changed input invalidates the checkpoint");
    assert.equal(await internal.loadReusableSourceDigestCheckpoint(session), undefined);
    session.workflow.topicNotes.pop();

    const digestPath = path.resolve(root, String(paths.sourceDigestJsonPath));
    await fs.promises.writeFile(
      digestPath,
      JSON.stringify({ ...artifactJson, status: "incomplete_source" }),
      "utf8",
    );
    assert.equal(await internal.loadReusableSourceDigestCheckpoint(session), undefined);

    const ledgerDirectory = path.join(
      root,
      "autophysicist-output",
      session.id,
      "source-formula-ledger",
    );
    await fs.promises.mkdir(ledgerDirectory, { recursive: true });
    const oldLedgerPaths = {
      sourceFormulaLedgerMarkdownPath: path.join(ledgerDirectory, "source_formula_ledger.tex"),
      sourceFormulaLedgerJsonPath: path.join(ledgerDirectory, "source_formula_ledger.json"),
      sourceFormulaLedgerPath: path.join(ledgerDirectory, "source_formula_ledger.pdf"),
    };
    await Promise.all([
      fs.promises.writeFile(oldLedgerPaths.sourceFormulaLedgerMarkdownPath, "old ledger", "utf8"),
      fs.promises.writeFile(oldLedgerPaths.sourceFormulaLedgerJsonPath, "{}", "utf8"),
      fs.promises.writeFile(oldLedgerPaths.sourceFormulaLedgerPath, "%PDF-1.4\n", "utf8"),
    ]);
    Object.assign(session.workflow, oldLedgerPaths, {
      generationRun: {
        id: "failed-topic-retry",
        kind: "topic",
        status: "failed",
        participantModelIds: ["test-chair"],
        startedAt: "2026-09-01T00:00:00.000Z",
        updatedAt: "2026-09-01T00:01:00.000Z",
      },
    });
    assert.equal(await internal.recoverKnownWorkflowArtifactPaths(session), true);
    assert.equal(session.workflow.sourceFormulaLedgerMarkdownPath, undefined);
    assert.equal(session.workflow.sourceFormulaLedgerJsonPath, undefined);
    assert.equal(session.workflow.sourceFormulaLedgerPath, undefined);
    for (const oldPath of Object.values(oldLedgerPaths)) {
      assert.equal(fs.existsSync(oldPath), true, "recovery clears only stale pointers, not files");
    }
  } finally {
    await fs.promises.rm(root, { recursive: true, force: true });
  }
});

function literatureReference(index: number): ResearchReference {
  return {
    title: `External reference ${index}`,
    url: `https://example.test/reference-${index}`,
    source: "Literature Survey",
    authors: "Test Author",
    year: "2026",
    journal: "Test Journal",
    bibtexKey: `TestReference${index}`,
  };
}

async function buildLiteratureTransitionFixture(root: string): Promise<ResearchSession> {
  const sourcePath = path.join(root, "source.tex");
  const sourceDirectory = path.join(root, "autophysicist-output", "source-transition-session");
  const digestDirectory = path.join(sourceDirectory, "source-resolution");
  const ledgerDirectory = path.join(sourceDirectory, "source-formula-ledger");
  await Promise.all([
    fs.promises.mkdir(digestDirectory, { recursive: true }),
    fs.promises.mkdir(ledgerDirectory, { recursive: true }),
  ]);
  const paths = {
    sourceDigestMarkdownPath: path.join(digestDirectory, "source_digest.tex"),
    sourceDigestJsonPath: path.join(digestDirectory, "source_digest.json"),
    sourceDigestPdfPath: path.join(digestDirectory, "source_digest.pdf"),
    sourceFormulaLedgerMarkdownPath: path.join(ledgerDirectory, "source_formula_ledger.tex"),
    sourceFormulaLedgerJsonPath: path.join(ledgerDirectory, "source_formula_ledger.json"),
    sourceFormulaLedgerPath: path.join(ledgerDirectory, "source_formula_ledger.pdf"),
  };
  await Promise.all([
    fs.promises.writeFile(
      sourcePath,
      "\\documentclass{article}\n\\begin{document}\nTest source.\n\\begin{equation}\nE=mc^2\n\\end{equation}\n\\end{document}\n",
      "utf8",
    ),
    fs.promises.writeFile(paths.sourceDigestMarkdownPath, "digest", "utf8"),
    fs.promises.writeFile(paths.sourceDigestJsonPath, JSON.stringify(sourceDigestJson()), "utf8"),
    fs.promises.writeFile(paths.sourceDigestPdfPath, "%PDF-1.4\n", "utf8"),
    fs.promises.writeFile(paths.sourceFormulaLedgerMarkdownPath, "ledger", "utf8"),
    fs.promises.writeFile(paths.sourceFormulaLedgerJsonPath, JSON.stringify(sourceLedgerJson()), "utf8"),
    fs.promises.writeFile(paths.sourceFormulaLedgerPath, "%PDF-1.4\n", "utf8"),
  ]);

  return {
    id: "source-transition-session",
    title: "Source transition test",
    createdAt: "2026-08-16T00:00:00.000Z",
    updatedAt: "2026-08-16T00:00:00.000Z",
    workspacePath: root,
    autoResearchEnabled: false,
    externalDataAcquisitionEnabled: true,
    workflow: {
      stage: "literature_confirmation",
      topicPrompt: "test source",
      topicSummary: "test source summary",
      topicNotes: [],
      paperStyle: "article",
      literatureSurveyMode: "background",
      literatureSurveyNotes: [],
      literatureSurveyRound: 1,
      literatureNoGrowthCount: 0,
      literatureReferences: Array.from({ length: 20 }, (_, index) => literatureReference(index + 1)),
      literatureCitationPlan: [],
      literatureBibEntries: [],
      ...paths,
    },
    authors: [],
    documents: [{
      id: "source-document",
      name: "source.tex",
      mimeType: "application/x-tex",
      fileType: "source",
      uploadedAt: "2026-08-16T00:00:00.000Z",
      pageCount: 0,
      charCount: 75,
      filePath: sourcePath,
      pdfPath: "",
      textPath: sourcePath,
      sourceTexPath: sourcePath,
      sourceResolution: "uploaded_source",
      excerpt: "Test source.",
    }],
    messages: [],
    activity: [],
    pendingWrites: [],
    pendingCommands: [],
    isolatedRuns: [],
  } as ResearchSession;
}

function transitionStorageDouble(workspacePath: string) {
  return {
    appendMessage(target: ResearchSession, input: Pick<SessionMessage, "role" | "content" | "modelId">) {
      target.messages.push({
        id: `message-${target.messages.length + 1}`,
        createdAt: new Date().toISOString(),
        ...input,
      });
    },
    logMessageActivity() {},
    async loadSettings() {
      return { workspacePath };
    },
    async listSessions() {
      return [];
    },
    async saveSession(target: ResearchSession) {
      return target;
    },
  };
}

const testChair: ModelConfig = {
  id: "test-chair",
  label: "Test Chair",
  provider: "openai-compatible",
  model: "test-model",
  baseUrl: "https://provider.invalid/v1",
  apiKey: "test-only",
};

test("manual, auto, and round-limit Literature continuations cannot bypass missing Source authority", async () => {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "autophysicist-source-transition-block-"));
  try {
    const baseSession = await buildLiteratureTransitionFixture(root);
    const variants: Array<{ label: string; mutate: (session: ResearchSession) => void }> = [
      { label: "manual", mutate: () => undefined },
      { label: "auto", mutate: (session) => { session.autoResearchEnabled = true; } },
      {
        label: "round-limit",
        mutate: (session) => {
          session.workflow.literatureSurveyRound = 99;
          session.workflow.literatureReferences = [literatureReference(1)];
        },
      },
    ];

    for (const variant of variants) {
      const targetSession = structuredClone(baseSession);
      variant.mutate(targetSession);
      targetSession.workflow.sourceFormulaLedgerMarkdownPath = undefined;
      targetSession.workflow.sourceFormulaLedgerJsonPath = undefined;
      targetSession.workflow.sourceFormulaLedgerPath = undefined;
      const acceptedSnapshot = structuredClone(targetSession);
      const ideaStarts: string[] = [];
      const service = new OrchestratorService(
        transitionStorageDouble(root) as never,
        {} as never,
        {} as never,
        {} as never,
      );
      const internal = service as unknown as {
        continueFromLiteratureToIdeaWorkflow(
          session: ResearchSession,
          models: ModelConfig[],
          chairAiModelId?: string,
        ): Promise<ResearchSession>;
        startBackgroundWorkflowGenerationRun(
          session: ResearchSession,
          models: ModelConfig[],
          kind: string,
        ): Promise<ResearchSession>;
      };
      internal.startBackgroundWorkflowGenerationRun = async (session, _models, kind) => {
        ideaStarts.push(kind);
        return session;
      };

      await assert.rejects(
        internal.continueFromLiteratureToIdeaWorkflow(targetSession, [testChair], testChair.id),
        /Literature Survey is blocked until the complete Source Digest and Source Formula Ledger authority is accepted/i,
        variant.label,
      );
      assert.deepEqual(targetSession, acceptedSnapshot, `${variant.label} continuation mutated the accepted session`);
      assert.deepEqual(ideaStarts, [], `${variant.label} continuation started a downstream generation`);
    }
  } finally {
    await fs.promises.rm(root, { recursive: true, force: true });
  }
});

test("complete Source authority passes the canonical Literature-to-Idea gate", async () => {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "autophysicist-source-transition-pass-"));
  try {
    const targetSession = await buildLiteratureTransitionFixture(root);
    const ideaStarts: string[] = [];
    const service = new OrchestratorService(
      transitionStorageDouble(root) as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const internal = service as unknown as {
      continueFromLiteratureToIdeaWorkflow(
        session: ResearchSession,
        models: ModelConfig[],
        chairAiModelId?: string,
      ): Promise<ResearchSession>;
      startBackgroundWorkflowGenerationRun(
        session: ResearchSession,
        models: ModelConfig[],
        kind: string,
      ): Promise<ResearchSession>;
    };
    internal.startBackgroundWorkflowGenerationRun = async (session, _models, kind) => {
      ideaStarts.push(kind);
      return session;
    };

    const result = await internal.continueFromLiteratureToIdeaWorkflow(
      targetSession,
      [testChair],
      testChair.id,
    );

    assert.equal(result.workflow.stage, "idea_generation_confirmation");
    assert.deepEqual(ideaStarts, ["idea_generation"]);
  } finally {
    await fs.promises.rm(root, { recursive: true, force: true });
  }
});

function writeTarOctal(header: Buffer, offset: number, length: number, value: number): void {
  header.write(value.toString(8).padStart(length - 1, "0") + "\0", offset, length, "ascii");
}

function createTarArchive(entries: Array<{ path: string; content: string | Buffer }>): Buffer {
  const blocks: Buffer[] = [];
  for (const entry of entries) {
    const content = Buffer.isBuffer(entry.content) ? entry.content : Buffer.from(entry.content, "utf8");
    const header = Buffer.alloc(512, 0);
    header.write(entry.path.slice(0, 100), 0, 100, "utf8");
    writeTarOctal(header, 100, 8, 0o644);
    writeTarOctal(header, 108, 8, 0);
    writeTarOctal(header, 116, 8, 0);
    writeTarOctal(header, 124, 12, content.length);
    writeTarOctal(header, 136, 12, 0);
    header.fill(0x20, 148, 156);
    header[156] = "0".charCodeAt(0);
    header.write("ustar\0", 257, 6, "utf8");
    header.write("00", 263, 2, "utf8");
    const checksum = header.reduce((sum, byte) => sum + byte, 0);
    header.write(checksum.toString(8).padStart(6, "0") + "\0 ", 148, 8, "ascii");
    blocks.push(header, content, Buffer.alloc(Math.ceil(content.length / 512) * 512 - content.length, 0));
  }
  blocks.push(Buffer.alloc(1024, 0));
  return Buffer.concat(blocks);
}

test("the locator source context removes manifest hashes without touching the acceptance surface", async () => {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "autophysicist-locator-context-"));
  const archivePath = path.join(root, "source.tar");
  // Resolved TeX plus a data text file: the chunk assembler never mixes them, so one document
  // yields two chunks and the per-document inventory rule is exercised. A binary and a text
  // graphic asset populate the inventory-only line.
  await fs.promises.writeFile(archivePath, createTarArchive([
    {
      path: "main.tex",
      content: [
        "\\documentclass{article}",
        "\\begin{document}",
        "A relation $a=b$ and again $a=b$, then \\(c=d\\).",
        "\\begin{equation}",
        "E=mc^2",
        "\\end{equation}",
        "\\includegraphics{figures/plot}",
        "\\end{document}",
      ].join("\n"),
    },
    { path: "data/table.csv", content: "x,y\n1,2\n" },
    { path: "figures/sketch.svg", content: "<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>\n" },
    { path: "figures/plot.pdf", content: Buffer.from([0x25, 0x50, 0x44, 0x46, 0x00, 0xff]) },
  ]));
  const document: SessionDocument = {
    id: "locator-document",
    name: "source.tar",
    mimeType: "application/x-tar",
    fileType: "source",
    uploadedAt: "2026-09-01T00:00:00.000Z",
    pageCount: 0,
    charCount: 0,
    filePath: archivePath,
    pdfPath: "",
    textPath: archivePath,
    sourceArchivePath: archivePath,
    sourceResolution: "uploaded_source",
    excerpt: "",
  } as SessionDocument;

  try {
    const sha256Hex = /[0-9a-f]{64}/;
    const packageV2 = await buildWorkflowSourceInputPackage([document], "v2");
    const packageV1 = await buildWorkflowSourceInputPackage([document], "v1");
    assert.equal(packageV2.chunks.length, 2);
    const originalChunkTexts = packageV2.chunks.map((chunk) => chunk.text);

    const locatorContext = buildCompleteWorkflowSourceContext(packageV2, { manifestDetail: "locator" });
    const fullContext = buildCompleteWorkflowSourceContext(packageV2, { manifestDetail: "full" });
    const legacyContext = buildCompleteWorkflowSourceContext(packageV1);
    const chunksHeader = "COMPLETE RESOLVED SOURCE CHUNKS";
    const manifestSection = (context: string): string => context.slice(0, context.indexOf(chunksHeader));
    const chunkSection = (context: string): string => context.slice(context.indexOf(chunksHeader));

    // Locator mode: no 64-hex hash anywhere in the manifest; full/legacy modes keep them.
    assert.match(locatorContext, /^MECHANICAL SOURCE BUNDLE MANIFEST:/);
    assert.doesNotMatch(manifestSection(locatorContext), sha256Hex);
    assert.match(manifestSection(fullContext), sha256Hex);
    assert.match(manifestSection(legacyContext), sha256Hex);
    assert.match(manifestSection(locatorContext), /"manifestDetail": "locator"/);
    assert.doesNotMatch(manifestSection(fullContext), /manifestDetail/);
    // The default (no options) path is the legacy complete rendering, byte for byte.
    assert.equal(buildCompleteWorkflowSourceContext(packageV2), fullContext);
    // Locator manifests still carry every chunk/part locator.
    const locatorManifest = JSON.parse(
      manifestSection(locatorContext).replace(/^MECHANICAL SOURCE BUNDLE MANIFEST:\s*/, ""),
    ) as { chunks: Array<{ id: string; parts: Array<Record<string, unknown>> }> };
    assert.deepEqual(
      locatorManifest.chunks.map((chunk) => [chunk.id, chunk.parts.map((part) => part.path)]),
      packageV2.chunks.map((chunk) => [chunk.id, chunk.parts.map((part) => part.path)]),
    );

    // Chunk section: part markers keep their hashes, the inventory list appears once per
    // document without hashes, and the caution line stays on every chunk.
    const locatorChunks = chunkSection(locatorContext);
    const markerCount = (text: string): number => (text.match(/^BEGIN SOURCE FILE PART /gm) ?? []).length;
    assert.equal(markerCount(locatorChunks), markerCount(chunkSection(fullContext)));
    assert.match(locatorChunks, /file_sha256=[0-9a-f]{64} part_sha256=[0-9a-f]{64}/);
    const inventoryLines = locatorChunks.split("\n").filter((line) =>
      line.startsWith("INVENTORY-ONLY BINARY OR GRAPHIC ASSETS:"));
    assert.equal(inventoryLines.length, 2);
    assert.doesNotMatch(inventoryLines[0]!, sha256Hex);
    assert.match(inventoryLines[0]!, /figures\/plot\.pdf/);
    assert.match(inventoryLines[0]!, /figures\/sketch\.svg/);
    assert.match(inventoryLines[1]!, /2 entries, identical to the list printed once under source chunk document_001_source_chunk_0001 of this document/);
    assert.equal(
      (locatorChunks.match(/Do not claim visual inspection from metadata alone\./g) ?? []).length,
      2,
    );

    // The acceptance surface is unchanged: the package chunks are not mutated, and the
    // projected prompt text parses to the same part records, display environments, and
    // inline candidates as the original chunk text, so a ledger that passes against one
    // passes against the other.
    assert.deepEqual(packageV2.chunks.map((chunk) => chunk.text), originalChunkTexts);
    // Chunk texts are joined with blank lines and each starts with its GLOBAL SOURCE CHUNK ID line.
    const projectedChunkTexts = locatorChunks
      .split("\n\nGLOBAL SOURCE CHUNK ID: ")
      .slice(1)
      .map((body) => `GLOBAL SOURCE CHUNK ID: ${body}`);
    assert.equal(projectedChunkTexts.length, 2);
    packageV2.chunks.forEach((chunk, index) => {
      const projected = projectedChunkTexts[index]!;
      assert.deepEqual(
        extractSourceFormulaLedgerDisplayEnvironments(projected),
        extractSourceFormulaLedgerDisplayEnvironments(chunk.text),
      );
      assert.deepEqual(
        buildSourceFormulaLedgerInlineMathCandidateTemplate([{ id: chunk.id, text: projected }]),
        buildSourceFormulaLedgerInlineMathCandidateTemplate([{ id: chunk.id, text: chunk.text }]),
      );
    });
    const texChunk = packageV2.chunks.find((chunk) => chunk.parts.some((part) => part.path === "main.tex"))!;
    const ledger = { equations: [{ id: "eq-1", sourceExactTex: "E=mc^2" }] };
    assert.deepEqual(validateSourceFormulaLedgerResolvedTexFidelity(ledger, texChunk.text), []);
    assert.deepEqual(
      validateSourceFormulaLedgerResolvedTexFidelity(ledger, projectedChunkTexts[packageV2.chunks.indexOf(texChunk)]!),
      [],
    );
    assert.equal(
      buildSourceFormulaLedgerInlineMathCandidateTemplate(packageV2.chunks).length,
      3,
    );
  } finally {
    await fs.promises.rm(root, { recursive: true, force: true });
  }
});

test("the Ledger prompt appends the accepted Digest orientation sections verbatim as upstream orientation only", () => {
  const digest = {
    status: "complete",
    conciseSummary: "A one-paragraph summary that must not be replayed into the ledger prompt twice.",
    formulaLedgerPriorities: ["display relation labelled (3) in section 2", "parameter table in appendix A"],
    dataAndValidationAnchors: ["table 1 baseline values", "figure 2 comparison statement"],
    calibrationAndInferenceAudit: {
      applicability: "unclear",
      sourceSignals: ["section 4 mentions a fitted parameter set"],
      missingAuthorityDimensions: ["objectiveFunction"],
      downstreamDisposition: "source_reported_baseline_with_conditional_extrapolation",
    },
    coverage: { reviewedChunkIds: ["document_001_source_chunk_0001"] },
  };

  const lines = buildSourceFormulaLedgerDigestOrientationPromptSection(digest);
  const section = lines.join("\n");
  assert.equal(lines[0], "");
  assert.match(
    lines[1]!,
    /^Accepted Source Digest orientation \(upstream orientation only; your complete-source review supersedes it\):$/,
  );
  assert.match(section, /do not manufacture or delete provenance/);
  assert.match(section, /record the disagreement in sourceConsistencyFindings and in coverage\.unresolvedMaterial/);
  // The section also states the unchanged Source-ready cross-check: an applicability
  // disagreement is not a passing terminal state, the Source stage stops instead.
  assert.match(
    section,
    /The Source-ready cross-check still requires the digest applicability and this ledger's calibrationAndInferenceProvenance to agree/,
  );
  assert.match(section, /the Source stage stops instead of advancing/);
  // The three sections are copied verbatim (one pretty-printed JSON block as the last prompt
  // element); every other digest field stays out.
  assert.equal(lines.length, 6);
  const projected = JSON.parse(lines[lines.length - 1]!) as Record<string, unknown>;
  assert.deepEqual(Object.keys(projected), [
    "formulaLedgerPriorities",
    "dataAndValidationAnchors",
    "calibrationAndInferenceAudit",
  ]);
  assert.deepEqual(projected.formulaLedgerPriorities, digest.formulaLedgerPriorities);
  assert.deepEqual(projected.dataAndValidationAnchors, digest.dataAndValidationAnchors);
  assert.deepEqual(projected.calibrationAndInferenceAudit, digest.calibrationAndInferenceAudit);
  assert.doesNotMatch(section, /conciseSummary|reviewedChunkIds/);

  // Partial digests project only what they carry; a digest without any orientation section,
  // an empty digest, or no digest at all leaves the Ledger prompt byte-identical.
  const partial = buildSourceFormulaLedgerDigestOrientationPromptSection({
    formulaLedgerPriorities: [],
    conciseSummary: "x",
  });
  assert.equal(partial.length, 6);
  const partialJson = JSON.parse(partial[partial.length - 1]!) as Record<string, unknown>;
  assert.deepEqual(partialJson, { formulaLedgerPriorities: [] });
  assert.deepEqual(buildSourceFormulaLedgerDigestOrientationPromptSection({ conciseSummary: "x" }), []);
  assert.deepEqual(buildSourceFormulaLedgerDigestOrientationPromptSection({}), []);
  assert.deepEqual(buildSourceFormulaLedgerDigestOrientationPromptSection(undefined), []);
});

test("the Ledger call receives the accepted Digest as orientation after the candidate index and before no gate", () => {
  const backgroundRun = methodText("runWorkflowGenerationInBackgroundWithoutRepairRollback");
  const ledgerGeneration = methodText("generateAndExportSourceFormulaLedger");
  const topicStart = backgroundRun.indexOf('if (kind === "topic")');
  const literatureStart = backgroundRun.indexOf('if (kind === "literature")', topicStart + 1);
  const topicBranch = backgroundRun.slice(topicStart, literatureStart);

  assert.match(ledgerGeneration, /sourceDigestHandoff\?: Record<string, unknown>,/);
  const candidateIndex = ledgerGeneration.indexOf("JSON.stringify(inlineMathPromptCandidateGroups),");
  const orientationIndex = ledgerGeneration.indexOf(
    "...buildSourceFormulaLedgerDigestOrientationPromptSection(sourceDigestHandoff),",
  );
  const joinIndex = ledgerGeneration.indexOf('].join("\\n");', candidateIndex);
  assert.ok(candidateIndex >= 0 && orientationIndex > candidateIndex && joinIndex > orientationIndex,
    "the orientation section is the last prompt block");
  // The call site hands over the accepted digest JSON itself; the projection is engine-side.
  assert.match(
    topicBranch,
    /generateAndExportSourceFormulaLedger\(\s*latestSession,\s*sourceDigestSummary,\s*chairAi,\s*runtime\.signal,\s*sourceInputPackage,\s*pendingSourceFormulaLedgerDirectory,\s*canonicalSourceFormulaLedgerDirectory,\s*sourceDigestEnvelope\.artifactJson,?\s*\)/,
  );
  // No contract gate reads the handoff: validation stays on the artifact and the package chunks.
  const validationBlock = ledgerGeneration.slice(ledgerGeneration.indexOf("validateArtifactJson: (artifactJson) => ["));
  assert.doesNotMatch(validationBlock, /sourceDigestHandoff/);
  assert.match(ledgerGeneration, /validateSourceFormulaLedgerArtifactJson\(\s*artifactJson,\s*\{\s*expectedChunkIds,\s*requireChunkQualifiedIds: true,\s*requireMaterializedFields: true,?\s*\},?\s*\)/);
  assert.match(ledgerGeneration, /validateSourceFormulaLedgerAgainstResolvedTexChunks\(\s*artifactJson,\s*sourcePackage\.chunks,?\s*\)/);
});

test("the Source Digest downstream handoff keeps bundle facts and chunk locators without file inventories or hashes", async () => {
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "autophysicist-digest-handoff-"));
  const archivePath = path.join(root, "source.tar");
  await fs.promises.writeFile(archivePath, createTarArchive([
    {
      path: "main.tex",
      content: [
        "\\documentclass{article}",
        "\\input{sections/part}",
        "\\begin{document}",
        "\\begin{equation}",
        "E=mc^2",
        "\\end{equation}",
        "\\includegraphics{figures/plot}",
        "\\end{document}",
      ].join("\n"),
    },
    { path: "sections/part.tex", content: "A relation $a=b$.\n" },
    { path: "data/table.csv", content: "x,y\n1,2\n" },
    { path: "figures/plot.pdf", content: Buffer.from([0x25, 0x50, 0x44, 0x46, 0x00, 0xff]) },
  ]));
  const document: SessionDocument = {
    id: "handoff-document",
    name: "source.tar",
    mimeType: "application/x-tar",
    fileType: "source",
    uploadedAt: "2026-09-01T00:00:00.000Z",
    pageCount: 0,
    charCount: 0,
    filePath: archivePath,
    pdfPath: "",
    textPath: archivePath,
    sourceArchivePath: archivePath,
    sourceResolution: "uploaded_source",
    excerpt: "",
  } as SessionDocument;

  try {
    const sha256Hex = /[0-9a-f]{64}/;
    for (const policy of ["v2", "v1"] as const) {
      const sourcePackage = await buildWorkflowSourceInputPackage([document], policy);
      assert.equal(sourcePackage.chunks.length, 2);
      const digest = {
        status: "complete",
        conciseSummary: "summary",
        formulaLedgerPriorities: ["display relation in main.tex"],
      };
      const handoffText = buildSourceDigestDownstreamHandoff(sourcePackage, digest);
      assert.doesNotMatch(handoffText, sha256Hex);
      assert.doesNotMatch(handoffText, /"files"|"archiveEntries"|Sha256/);
      const handoff = JSON.parse(handoffText) as {
        sourceBundleCoverage: Record<string, unknown>;
        apiAuthoredSourceDigest: Record<string, unknown>;
      };
      assert.deepEqual(handoff.apiAuthoredSourceDigest, digest);
      assert.deepEqual(handoff.sourceBundleCoverage, buildSourceDigestHandoffCoverage(sourcePackage));

      const coverage = handoff.sourceBundleCoverage as {
        coverageStatus: unknown;
        coverageIssues: unknown;
        chunkCount: number;
        chunks: Array<{ id: string; index: number; total: number; documentLabel: string; parts: Array<Record<string, unknown>> }>;
        documents: Array<{ documentId: string; documentName: string; sourceRepresentation: string; resolutionNote: unknown; bundle: Record<string, unknown> }>;
      };
      assert.equal(coverage.coverageStatus, sourcePackage.coverageStatus);
      assert.deepEqual(coverage.coverageIssues, sourcePackage.coverageIssues);
      assert.equal(coverage.chunkCount, 2);
      // Every chunk/part locator survives; the part records carry no hash keys at all.
      assert.deepEqual(
        coverage.chunks.map((chunk) => [chunk.id, chunk.index, chunk.total, chunk.documentLabel, chunk.parts]),
        sourcePackage.chunks.map((chunk) => [
          chunk.id,
          chunk.index,
          chunk.total,
          chunk.documentLabel,
          chunk.parts.map((part) => ({ path: part.path, startLine: part.startLine, endLine: part.endLine })),
        ]),
      );
      // The bundle keeps every non-inventory manifest fact downstream builders read, with the
      // same values as the complete manifest, and nothing else.
      assert.equal(coverage.documents.length, 1);
      const entry = sourcePackage.documents[0]!;
      const completeManifest = sourceBundleManifest(entry.bundle);
      assert.equal(coverage.documents[0]!.documentId, entry.documentId);
      assert.equal(coverage.documents[0]!.documentName, entry.documentName);
      assert.equal(coverage.documents[0]!.sourceRepresentation, entry.sourceRepresentation);
      const bundle = coverage.documents[0]!.bundle;
      const expectedBundleKeys = Object.keys(completeManifest).filter((key) => key !== "files" && key !== "archiveEntries");
      assert.deepEqual(Object.keys(bundle), expectedBundleKeys);
      // The projection is the locator allowlist, so every emitted key is classified there and
      // a later top-level manifest field cannot reach the persisted handoff unclassified.
      assert.deepEqual(
        Object.keys(bundle),
        SOURCE_BUNDLE_LOCATOR_MANIFEST_TOP_LEVEL_KEYS.filter((key) => key in completeManifest),
      );
      for (const key of expectedBundleKeys) {
        assert.deepEqual(bundle[key], completeManifest[key], `bundle.${key} matches the complete manifest`);
      }
      for (const key of [
        "sourceType", "mainFile", "coverageStatus", "coverageIssues", "textFileCount",
        "promptTextFileCount", "unresolvedDependencies", "dependencyOrder", "unreferencedTextFiles",
      ]) {
        assert.ok(key in bundle, `bundle.${key} is kept for downstream readers`);
      }
      assert.equal(bundle.sourceType, "tar_archive");
      assert.equal(bundle.mainFile, "main.tex");
      assert.equal(bundle.textFileCount, 3);
      if (policy === "v2") {
        assert.equal(bundle.promptPolicyVersion, "v2");
      } else {
        assert.equal("promptPolicyVersion" in bundle, false);
      }
      // The complete manifest itself still carries the hashes the persisted manifest needs.
      assert.match(JSON.stringify(completeManifest), sha256Hex);
      // The slim handoff is strictly smaller than the complete-manifest form it replaced.
      assert.ok(handoffText.length < JSON.stringify({ sourceBundleCoverage: { ...buildSourceDigestHandoffCoverage(sourcePackage), documents: [{ bundle: completeManifest }] }, apiAuthoredSourceDigest: digest }, null, 2).length);
    }
  } finally {
    await fs.promises.rm(root, { recursive: true, force: true });
  }
});
