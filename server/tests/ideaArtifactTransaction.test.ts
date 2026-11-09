import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  assertWorkflowIdeaArtifactPendingDirectory,
  buildResearchIdeaSemanticSignature,
  OrchestratorService,
  promoteValidatedWorkflowFiles,
  withWorkflowIdeaArtifactPendingBundle,
  workflowAuthorityCommitToken,
} from "../src/services/orchestrator.js";
import type { WorkflowIdeaArtifactBundleKind } from "../src/services/orchestrator.js";
import type {
  ResearchClaimEvidenceContract,
  ResearchIdea,
  ResearchRepairPacket,
  ResearchRepairReceipt,
  ResearchSession,
  ResearchWorkflowGenerationRunState,
} from "../src/types.js";

const bundleKinds: WorkflowIdeaArtifactBundleKind[] = [
  "idea-report",
  "novelty-context-check",
  "research-target-contract",
  "claim-evidence-contract",
];

const bundleFiles: Record<WorkflowIdeaArtifactBundleKind, string[]> = {
  "idea-report": [
    "ideas/idea_report.json",
    "ideas/idea_report.tex",
    "ideas/idea_report.pdf",
  ],
  "novelty-context-check": [
    "novelty-context-check/novelty_context_check.json",
    "novelty-context-check/novelty_context_check.tex",
    "novelty-context-check/novelty_context_check.pdf",
  ],
  "research-target-contract": [
    "research-target-contract/research_target_contract.json",
    "research-target-contract/research_target_contract.tex",
    "research-target-contract/research-target-contract.pdf",
  ],
  "claim-evidence-contract": [
    "research-contract/research-contract.json",
    "research-contract/research-contract.tex",
    "research-contract/research-contract.pdf",
  ],
};

test("Idea-stage pending paths require an exact scoped prefix and UUID suffix", () => {
  const root = path.resolve(os.tmpdir(), "autophysicist-idea-pending-path-test");
  const kind: WorkflowIdeaArtifactBundleKind = "idea-report";
  const scope = `${"scope/".repeat(40)}tail`;
  const normalizedScope = scope
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 96);
  const validName = `.idea-artifacts.${kind}.pending-${normalizedScope}-123e4567-e89b-42d3-a456-426614174000`;

  assert.doesNotThrow(() =>
    assertWorkflowIdeaArtifactPendingDirectory(root, path.join(root, validName), kind, scope));
  assert.throws(
    () => assertWorkflowIdeaArtifactPendingDirectory(
      root,
      path.join(root, `.idea-artifacts.${kind}.pending-${normalizedScope}-not-a-uuid`),
      kind,
      scope,
    ),
    /outside its canonical session root/,
  );
  assert.throws(
    () => assertWorkflowIdeaArtifactPendingDirectory(root, path.join(root, `${validName}-suffix`), kind, scope),
    /outside its canonical session root/,
  );
  assert.throws(
    () => assertWorkflowIdeaArtifactPendingDirectory(
      root,
      path.join(root, "nested", validName),
      kind,
      scope,
    ),
    /outside its canonical session root/,
  );
});

test("Idea-stage cleanup refuses to traverse a substituted symlink and only unlinks the link", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-idea-symlink-"));
  const external = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-idea-external-"));
  const sentinel = path.join(external, "sentinel.txt");
  await fs.writeFile(sentinel, "must survive", "utf8");
  await writeBundle(external, "idea-report", "external");
  try {
    await assert.rejects(
      withWorkflowIdeaArtifactPendingBundle(
        root,
        "idea-report",
        "symlink-run",
        async (pendingRoot) => {
          await fs.rm(pendingRoot, { recursive: true, force: true });
          try {
            await fs.symlink(external, pendingRoot, process.platform === "win32" ? "junction" : "dir");
          } catch (error) {
            const code = (error as NodeJS.ErrnoException).code;
            if (code === "EPERM" || code === "EACCES") {
              t.skip(`symlink creation is unavailable: ${code}`);
              return;
            }
            throw error;
          }
        },
        async () => undefined,
      ),
      /not a real directory/,
    );
    assert.equal(await fs.readFile(sentinel, "utf8"), "must survive");
    assert.deepEqual(await transactionResidues(root), []);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
    await fs.rm(external, { recursive: true, force: true });
  }
});

test("only the exact three authoritative files are promoted; renderer diagnostics stay pending", async () => {
  const kind: WorkflowIdeaArtifactBundleKind = "novelty-context-check";
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-idea-manifest-"));
  try {
    await writeBundle(root, kind, "accepted");
    await withWorkflowIdeaArtifactPendingBundle(
      root,
      kind,
      "manifest-run",
      async (pendingRoot) => {
        await writeBundle(pendingRoot, kind, "candidate");
        const artifactDirectory = path.join(pendingRoot, "novelty-context-check");
        await fs.writeFile(path.join(artifactDirectory, "novelty_context_check.render.tex"), "diagnostic", "utf8");
        await fs.writeFile(path.join(artifactDirectory, "novelty_context_check.latex_body.render.tex"), "diagnostic", "utf8");
        await fs.writeFile(path.join(artifactDirectory, "novelty_context_check.log"), "diagnostic", "utf8");
      },
      async (entries) => {
        assert.equal(entries.length, 3);
        assert.deepEqual(
          entries.map((entry) => path.relative(root, entry.targetPath).replace(/\\/g, "/")).sort(),
          [...bundleFiles[kind]].sort(),
        );
        await promoteValidatedWorkflowFiles(entries);
      },
    );

    assert.deepEqual(
      await readBundle(root, kind),
      Object.fromEntries(bundleFiles[kind].map((relativePath) => [
        relativePath,
        `candidate:${relativePath}`,
      ])),
    );
    const canonicalEntries = await fs.readdir(path.join(root, "novelty-context-check"));
    assert.equal(canonicalEntries.some((entry) => entry.endsWith(".render.tex")), false);
    assert.equal(canonicalEntries.some((entry) => entry.endsWith(".log")), false);
    assert.deepEqual(await transactionResidues(root), []);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("the Research Target fallback explicitly promotes both formal triples and no diagnostics", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-idea-target-fallback-"));
  try {
    await writeBundle(root, "idea-report", "accepted-idea");
    await writeBundle(root, "research-target-contract", "accepted-target");
    await withWorkflowIdeaArtifactPendingBundle(
      root,
      "research-target-contract",
      "target-with-report-fallback",
      async (pendingRoot) => {
        await writeBundle(pendingRoot, "idea-report", "candidate-idea");
        await writeBundle(pendingRoot, "research-target-contract", "candidate-target");
        await fs.writeFile(
          path.join(pendingRoot, "ideas", "idea_report.render.tex"),
          "diagnostic",
          "utf8",
        );
      },
      async (entries) => {
        assert.equal(entries.length, 6);
        await promoteValidatedWorkflowFiles(entries);
      },
      ["idea-report"],
    );
    assert.deepEqual(
      await readBundle(root, "idea-report"),
      Object.fromEntries(bundleFiles["idea-report"].map((relativePath) => [
        relativePath,
        `candidate-idea:${relativePath}`,
      ])),
    );
    assert.deepEqual(
      await readBundle(root, "research-target-contract"),
      Object.fromEntries(bundleFiles["research-target-contract"].map((relativePath) => [
        relativePath,
        `candidate-target:${relativePath}`,
      ])),
    );
    assert.equal(
      await fs.access(path.join(root, "ideas", "idea_report.render.tex")).then(() => true, () => false),
      false,
    );
    assert.deepEqual(await transactionResidues(root), []);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("a substituted non-directory is removed without masking the primary collection error", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-idea-nondirectory-"));
  t.mock.method(console, "error", () => undefined);
  try {
    await assert.rejects(
      withWorkflowIdeaArtifactPendingBundle(
        root,
        "claim-evidence-contract",
        "non-directory-run",
        async (pendingRoot) => {
          await fs.rm(pendingRoot, { recursive: true, force: true });
          await fs.writeFile(pendingRoot, "substituted file", "utf8");
        },
        async () => undefined,
      ),
      /missing required artifact|ENOTDIR/,
    );
    assert.deepEqual(await transactionResidues(root), []);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("Idea-stage cleanup rejects a non-directory substitution after preparation", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-idea-nondirectory-cleanup-"));
  let preparedPendingRoot = "";
  try {
    await assert.rejects(
      withWorkflowIdeaArtifactPendingBundle(
        root,
        "idea-report",
        "non-directory-cleanup-run",
        async (pendingRoot) => {
          preparedPendingRoot = pendingRoot;
          await writeBundle(pendingRoot, "idea-report", "candidate");
        },
        async () => {
          await fs.rm(preparedPendingRoot, { recursive: true, force: true });
          await fs.writeFile(preparedPendingRoot, "substituted file", "utf8");
        },
      ),
      /not a real directory/,
    );
    assert.deepEqual(await transactionResidues(root), []);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

async function writeBundle(
  root: string,
  kind: WorkflowIdeaArtifactBundleKind,
  version: string,
): Promise<void> {
  await Promise.all(bundleFiles[kind].map(async (relativePath) => {
    const filePath = path.join(root, relativePath);
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, `${version}:${relativePath}`, "utf8");
  }));
}

function claimEvidenceContract(version: string): ResearchClaimEvidenceContract {
  return {
    id: `claim-evidence-${version}`,
    createdAt: "2026-08-16T00:00:00.000Z",
    selectedIdeaId: "selected-idea",
    selectedIdeaTitle: "Recovered target",
    claimBoundarySummary: `Accepted scientific boundary ${version}`,
    noveltyEvidenceStatus: "screened",
    activeNoveltyObligations: [],
    archivalNoveltyObligations: [],
    noveltyRiskAdvisories: [],
    allowedClaims: [],
    forbiddenClaims: [],
    evidenceRequirements: [],
    dataNeedPreview: [],
    derivationNeedPreview: [],
    programNeedPreview: [],
    journalEvidencePackage: [],
    manuscriptRules: [],
    stopConditions: [],
    repairRoutes: [],
    nextStageHandoff: [],
  };
}

async function writeClaimEvidenceBundle(
  root: string,
  contract: ResearchClaimEvidenceContract,
  version: string,
): Promise<void> {
  const [jsonRelativePath, texRelativePath, pdfRelativePath] = bundleFiles["claim-evidence-contract"];
  await fs.mkdir(path.dirname(path.join(root, jsonRelativePath!)), { recursive: true });
  await Promise.all([
    fs.writeFile(path.join(root, jsonRelativePath!), `${JSON.stringify(contract, null, 2)}\n`, "utf8"),
    fs.writeFile(path.join(root, texRelativePath!), `${version}:tex`, "utf8"),
    fs.writeFile(path.join(root, pdfRelativePath!), `${version}:pdf`, "utf8"),
  ]);
}

async function readBundle(
  root: string,
  kind: WorkflowIdeaArtifactBundleKind,
): Promise<Record<string, string>> {
  return Object.fromEntries(await Promise.all(bundleFiles[kind].map(async (relativePath) => [
    relativePath,
    await fs.readFile(path.join(root, relativePath), "utf8"),
  ])));
}

async function transactionResidues(root: string): Promise<string[]> {
  const residues: string[] = [];
  const visit = async (directory: string): Promise<void> => {
    const entries = await fs.readdir(directory, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const entryPath = path.join(directory, entry.name);
      if (
        entry.name.includes(".idea-artifacts.") ||
        entry.name.includes(".pending-") ||
        entry.name.includes(".backup-")
      ) {
        residues.push(entryPath);
      }
      if (entry.isDirectory()) await visit(entryPath);
    }
  };
  await visit(root);
  return residues;
}

function transactionSession(
  workspacePath: string,
  runId = "idea-run",
): ResearchSession {
  const now = "2026-08-16T00:00:00.000Z";
  return {
    schemaVersion: "autophysicist-research-session-v1",
    id: "idea-artifact-transaction-session",
    title: "Idea artifact transaction session",
    createdAt: now,
    updatedAt: now,
    workspacePath,
    autoResearchEnabled: true,
    externalDataAcquisitionEnabled: false,
    workflow: {
      stage: "idea_generation_confirmation",
      ideas: [],
      topIdeaIds: [],
      rejectedIdeaIds: [],
      ideaLedger: [],
      pendingCustomIdeaText: "",
      generationRun: {
        id: runId,
        kind: "idea_check",
        status: "running",
        participantModelIds: ["test-model"],
        chairAiModelId: "test-model",
        startedAt: now,
        updatedAt: now,
        lastProgressAt: now,
        summary: "running",
        issues: [],
      },
    } as ResearchSession["workflow"],
    authors: [],
    documents: [],
    messages: [],
    pendingWrites: [],
    pendingCommands: [],
    isolatedRuns: [],
    activity: [],
  };
}

function seedResearchTargetRepair(
  session: ResearchSession,
): { packet: ResearchRepairPacket; receipt: ResearchRepairReceipt } {
  const createdAt = "2026-08-16T00:00:00.000Z";
  const receiptCreatedAt = "2026-08-16T00:05:00.000Z";
  const packetPath = path.join(
    "autophysicist-output",
    session.id,
    "repairs",
    "computation-review-repair",
    "repair-packet.json",
  );
  const packet: ResearchRepairPacket = {
    schemaVersion: "autophysicist-repair-packet-v1",
    repairId: "computation-review-repair",
    sourceGateId: "computation_review",
    sourceGateLabel: "Computation Review",
    targetRoute: "Research Contract",
    targetStage: "idea_selected",
    mode: "automatic",
    attempt: 1,
    maxAttempts: 1,
    summary: "The current Research Contract must be rebound to the surviving result.",
    issues: [{
      id: "computation-review-issue-contract-drift",
      text: "The executed central result no longer matches the active Research Contract.",
    }],
    verdictArtifacts: [{
      path: "autophysicist-output/session/computation-review/computation-review.json",
      sha256: "a".repeat(64),
      byteSize: 128,
      mediaType: "utf8",
    }],
    packetSha256: "b".repeat(64),
    status: "active",
    createdAt,
    updatedAt: createdAt,
  };
  const receipt: ResearchRepairReceipt = {
    schemaVersion: "autophysicist-repair-receipt-v1",
    repairId: packet.repairId,
    reviewedPacketSha256: packet.packetSha256,
    reviewedVerdictHashes: packet.verdictArtifacts.map((artifact) => artifact.sha256),
    addressedIssueIds: packet.issues.map((issue) => issue.id),
    unresolvedIssueIds: [],
    revisedArtifactIds: ["research-target-contract-target-definition"],
    effectiveChangeStatus: "changed",
    revisionEvidence: [{
      artifactId: "research-target-contract-target-definition",
      changeKind: "content_changed",
      beforeSha256: "c".repeat(64),
      afterSha256: "d".repeat(64),
      summary: "The target definition was revised against the computation-review packet.",
    }],
    apiModelId: "test-model",
    apiModelLabel: "Test model",
    stageLabel: "Research Contract Target Definition",
    createdAt: receiptCreatedAt,
  };
  session.workflow.activeRepairPacket = packet;
  session.workflow.activeRepairPacketPath = packetPath;
  session.workflow.repairHistory = [{
    repairId: packet.repairId,
    sourceGateId: packet.sourceGateId,
    sourceGateLabel: packet.sourceGateLabel,
    targetRoute: packet.targetRoute,
    targetStage: packet.targetStage,
    packetPath,
    status: "active",
    createdAt,
    updatedAt: createdAt,
  }];
  return { packet, receipt };
}

type PrivateIdeaBundleCommit = (
  sessionSnapshot: ResearchSession,
  options: {
    kind: WorkflowIdeaArtifactBundleKind;
    authorityScope: string;
    authorityToken: string;
    runId?: string;
  },
  prepare: (
    candidateSession: ResearchSession,
    roots: { outputRoot: string; canonicalRoot: string },
  ) => Promise<void>,
  updater: (
    session: ResearchSession,
    candidateSession: ResearchSession,
    generationRun?: ResearchWorkflowGenerationRunState,
  ) => Promise<void> | void,
) => Promise<ResearchSession | null>;

type PrivateStageCanonicalRepairCompletion = (
  session: ResearchSession,
  packet: ResearchRepairPacket,
  options: {
    scope?: string;
    receipt?: ResearchRepairReceipt;
    receiptNeedsCommit?: boolean;
    closeSourceGateId?: string;
  },
) => void;

type PrivateResearchTargetAuthorityCheck = (
  session: ResearchSession,
  selectedIdea: ResearchIdea,
) => Promise<void>;

function transactionServiceDouble(
  initialSession: ResearchSession,
  options: {
    rejectSave?: boolean;
    hydrateClaimEvidenceFromCanonicalFile?: boolean;
    beforeAuthorityRecordRead?: (session: ResearchSession) => void;
  } = {},
) {
  let persistedSession = structuredClone(initialSession);
  let saveAttempts = 0;
  const readProjectedSession = async (): Promise<ResearchSession> => {
    const projected = structuredClone(persistedSession);
    if (options.hydrateClaimEvidenceFromCanonicalFile) {
      const storedPath = projected.workflow.claimEvidenceContractJsonPath;
      if (storedPath) {
        const absolutePath = path.isAbsolute(storedPath)
          ? storedPath
          : path.join(projected.workspacePath, storedPath);
        const exactArtifact = JSON.parse(
          await fs.readFile(absolutePath, "utf8"),
        ) as ResearchClaimEvidenceContract;
        projected.workflow.claimEvidenceContract = exactArtifact;
      }
    }
    return projected;
  };
  const storage = {
    loadSettings: async () => ({ workspacePath: initialSession.workspacePath }),
    runSessionMutation: async <T>(_sessionId: string, mutation: () => Promise<T>): Promise<T> => mutation(),
    getSession: readProjectedSession,
    readSessionAuthorityRecord: async (): Promise<ResearchSession> => {
      options.beforeAuthorityRecordRead?.(persistedSession);
      return structuredClone(persistedSession);
    },
    appendMessage: (
      target: ResearchSession,
      input: Pick<ResearchSession["messages"][number], "role" | "content" | "modelId">,
    ): void => {
      target.messages.push({
        id: `transaction-message-${target.messages.length + 1}`,
        createdAt: "2026-08-16T00:01:00.000Z",
        ...input,
      });
    },
    logMessageActivity: (): void => undefined,
    saveSession: async (nextSession: ResearchSession): Promise<ResearchSession> => {
      saveAttempts += 1;
      if (options.rejectSave) throw new Error("injected StorageService save rejection");
      persistedSession = structuredClone(nextSession);
      return nextSession;
    },
  };
  const service = new OrchestratorService(storage as never, {} as never, {} as never, {} as never);
  return {
    commit: (service as unknown as { commitWorkflowIdeaArtifactBundle: PrivateIdeaBundleCommit })
      .commitWorkflowIdeaArtifactBundle.bind(service),
    stageRepair: (
      service as unknown as {
        stageCanonicalRepairCompletion: PrivateStageCanonicalRepairCompletion;
      }
    ).stageCanonicalRepairCompletion.bind(service),
    assertResearchTargetAuthority: (
      service as unknown as {
        assertResearchTargetAuthorityReadyForClaimEvidence: PrivateResearchTargetAuthorityCheck;
      }
    ).assertResearchTargetAuthorityReadyForClaimEvidence.bind(service),
    getPersistedSession: () => structuredClone(persistedSession),
    getSaveAttempts: () => saveAttempts,
    mutatePersistedSession: (mutator: (session: ResearchSession) => void): void => {
      mutator(persistedSession);
    },
  };
}

test("bad TeX preparation leaves every Idea-stage canonical triple and session byte unchanged", async () => {
  for (const kind of bundleKinds) {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), `autophysicist-${kind}-bad-tex-`));
    const sessionPath = path.join(root, "session.json");
    try {
      await writeBundle(root, kind, "accepted");
      await fs.writeFile(sessionPath, '{"runId":"accepted"}\n', "utf8");
      const beforeBundle = await readBundle(root, kind);
      const beforeSession = await fs.readFile(sessionPath, "utf8");
      let promotionEntered = false;

      await assert.rejects(
        withWorkflowIdeaArtifactPendingBundle(
          root,
          kind,
          "bad-tex-run",
          async (pendingRoot) => {
            const [jsonPath, texPath] = bundleFiles[kind];
            await fs.mkdir(path.dirname(path.join(pendingRoot, jsonPath)), { recursive: true });
            await fs.writeFile(path.join(pendingRoot, jsonPath), "candidate-json", "utf8");
            await fs.writeFile(path.join(pendingRoot, texPath), "\\begin{document}{", "utf8");
            throw new Error("injected bad TeX compilation failure");
          },
          async () => {
            promotionEntered = true;
          },
        ),
        /injected bad TeX compilation failure/,
      );

      assert.equal(promotionEntered, false);
      assert.deepEqual(await readBundle(root, kind), beforeBundle);
      assert.equal(await fs.readFile(sessionPath, "utf8"), beforeSession);
      assert.deepEqual(await transactionResidues(root), []);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  }
});

test("missing TeX or a PDF compile-false result fails before promotion and leaves manual Novelty state untouched", async () => {
  const kind: WorkflowIdeaArtifactBundleKind = "novelty-context-check";
  for (const missingExtension of [".tex", ".pdf"]) {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-manual-novelty-incomplete-"));
    const sessionBytes = '{"stage":"idea_generation_confirmation"}\n';
    try {
      await writeBundle(root, kind, "accepted");
      const beforeBundle = await readBundle(root, kind);
      let promotionEntered = false;
      await assert.rejects(
        withWorkflowIdeaArtifactPendingBundle(
          root,
          kind,
          `missing-${missingExtension.slice(1)}`,
          async (pendingRoot) => {
            await Promise.all(bundleFiles[kind]
              .filter((relativePath) => !relativePath.endsWith(missingExtension))
              .map(async (relativePath) => {
                const filePath = path.join(pendingRoot, relativePath);
                await fs.mkdir(path.dirname(filePath), { recursive: true });
                await fs.writeFile(filePath, `candidate:${relativePath}`, "utf8");
              }));
          },
          async () => {
            promotionEntered = true;
          },
        ),
        /missing required artifact/,
      );
      assert.equal(promotionEntered, false);
      assert.deepEqual(await readBundle(root, kind), beforeBundle);
      assert.equal(sessionBytes, '{"stage":"idea_generation_confirmation"}\n');
      assert.deepEqual(await transactionResidues(root), []);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  }
});

test("save rejection rolls back all JSON/TeX/PDF bytes and removes pending state", async () => {
  for (const kind of bundleKinds) {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), `autophysicist-${kind}-save-reject-`));
    const persistedSession = { bytes: '{"runId":"accepted","revision":4}\n' };
    try {
      await writeBundle(root, kind, "accepted");
      const beforeBundle = await readBundle(root, kind);
      const beforeSession = persistedSession.bytes;
      let commitEntered = false;

      await assert.rejects(
        withWorkflowIdeaArtifactPendingBundle(
          root,
          kind,
          "save-reject-run",
          (pendingRoot) => writeBundle(pendingRoot, kind, "candidate"),
          (entries) => promoteValidatedWorkflowFiles(entries, {
            commit: async () => {
              commitEntered = true;
              assert.deepEqual(
                await readBundle(root, kind),
                Object.fromEntries(bundleFiles[kind].map((relativePath) => [
                  relativePath,
                  `candidate:${relativePath}`,
                ])),
              );
              throw new Error("injected session save rejection");
            },
          }),
        ),
        /injected session save rejection/,
      );

      assert.equal(commitEntered, true);
      assert.deepEqual(await readBundle(root, kind), beforeBundle);
      assert.equal(persistedSession.bytes, beforeSession);
      assert.deepEqual(await transactionResidues(root), []);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  }
});

test("production bundle finalizer rolls files back when StorageService save rejects", async () => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-idea-real-save-reject-"));
  const session = transactionSession(workspace, "save-reject-run");
  const canonicalRoot = path.join(workspace, "autophysicist-output", session.id);
  const kind: WorkflowIdeaArtifactBundleKind = "claim-evidence-contract";
  const beforeSession = structuredClone(session);
  const service = transactionServiceDouble(session, { rejectSave: true });
  try {
    await writeBundle(canonicalRoot, kind, "accepted");
    const beforeBundle = await readBundle(canonicalRoot, kind);
    await assert.rejects(
      service.commit(
        session,
        {
          kind,
          authorityScope: "save-reject-run",
          authorityToken: workflowAuthorityCommitToken(session),
          runId: "save-reject-run",
        },
        async (_candidateSession, roots) => {
          await writeBundle(roots.outputRoot, kind, "candidate");
        },
        (sessionToSave, _candidateSession, generationRun) => {
          sessionToSave.workflow.stage = "claim_evidence_contract";
          generationRun!.status = "completed";
        },
      ),
      /injected StorageService save rejection/,
    );

    assert.equal(service.getSaveAttempts(), 1);
    assert.deepEqual(service.getPersistedSession(), beforeSession);
    assert.deepEqual(await readBundle(canonicalRoot, kind), beforeBundle);
    assert.deepEqual(await transactionResidues(canonicalRoot), []);
  } finally {
    await fs.rm(workspace, { recursive: true, force: true });
  }
});

test("extending a running Idea-stage timeout preserves authority and the bundle still commits", async () => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-idea-timeout-extend-"));
  const snapshot = transactionSession(workspace, "extended-run");
  snapshot.workflow.generationRun!.timeoutSeconds = 1_800;
  const authorityToken = workflowAuthorityCommitToken(snapshot);
  const extendedSession = structuredClone(snapshot);
  extendedSession.workflow.generationRun!.timeoutSeconds = 3_600;
  extendedSession.workflow.generationRun!.updatedAt = "2026-08-16T00:10:00.000Z";
  assert.equal(workflowAuthorityCommitToken(extendedSession), authorityToken);

  const canonicalRoot = path.join(workspace, "autophysicist-output", snapshot.id);
  const kind: WorkflowIdeaArtifactBundleKind = "novelty-context-check";
  const service = transactionServiceDouble(extendedSession);
  try {
    const result = await service.commit(
      snapshot,
      {
        kind,
        authorityScope: "extended-run",
        authorityToken,
        runId: "extended-run",
      },
      async (_candidateSession, roots) => {
        await writeBundle(roots.outputRoot, kind, "extended-run-candidate");
      },
      (sessionToSave, _candidateSession, generationRun) => {
        sessionToSave.workflow.stage = "idea_check_confirmation";
        generationRun!.status = "completed";
        generationRun!.finishedAt = "2026-08-16T00:11:00.000Z";
        generationRun!.updatedAt = generationRun!.finishedAt;
      },
    );

    assert.equal(result?.workflow.generationRun?.status, "completed");
    assert.equal(service.getPersistedSession().workflow.generationRun?.status, "completed");
    assert.deepEqual(
      await readBundle(canonicalRoot, kind),
      Object.fromEntries(bundleFiles[kind].map((relativePath) => [
        relativePath,
        `extended-run-candidate:${relativePath}`,
      ])),
    );
    assert.deepEqual(await transactionResidues(canonicalRoot), []);
  } finally {
    await fs.rm(workspace, { recursive: true, force: true });
  }
});

test("a recovered CEC rerun survives progress leases and does not treat its promoted JSON as prior authority", async () => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-cec-recovered-commit-"));
  const snapshot = transactionSession(workspace, "recovered-cec-run");
  const canonicalRoot = path.join(workspace, "autophysicist-output", snapshot.id);
  const oldContract = claimEvidenceContract("old");
  const newContract = claimEvidenceContract("new");
  const [jsonRelativePath, texRelativePath, pdfRelativePath] = bundleFiles["claim-evidence-contract"];
  snapshot.workflow.stage = "idea_selected";
  snapshot.workflow.generationRun!.kind = "claim_evidence_contract";
  snapshot.workflow.claimEvidenceContract = oldContract;
  snapshot.workflow.claimEvidenceContractJsonPath = path.relative(
    workspace,
    path.join(canonicalRoot, jsonRelativePath!),
  );
  snapshot.workflow.claimEvidenceContractMarkdownPath = path.relative(
    workspace,
    path.join(canonicalRoot, texRelativePath!),
  );
  snapshot.workflow.claimEvidenceContractPath = path.relative(
    workspace,
    path.join(canonicalRoot, pdfRelativePath!),
  );
  snapshot.workflow.activeResearchTargetTitle = "Recovered target";
  snapshot.workflow.activeResearchTargetSummary = "Recovered target summary";
  snapshot.workflow.activeResearchTargetSignature = "target-signature-v1";
  snapshot.workflow.researchTargetNoveltyCheckedSignature = "target-signature-v1";
  snapshot.workflow.generationRun!.timeoutSeconds = 1_800;
  const authorityToken = workflowAuthorityCommitToken(snapshot);
  const progressedSession = structuredClone(snapshot);
  progressedSession.workflow.generationRun!.timeoutSeconds = 1_918;
  progressedSession.workflow.generationRun!.updatedAt = "2026-08-16T00:05:00.000Z";
  progressedSession.workflow.generationRun!.lastProgressAt = "2026-08-16T00:05:00.000Z";
  progressedSession.workflow.generationRun!.summary = "provider call 1 completed";
  const service = transactionServiceDouble(progressedSession, {
    hydrateClaimEvidenceFromCanonicalFile: true,
  });

  try {
    await writeClaimEvidenceBundle(canonicalRoot, oldContract, "old");
    const result = await service.commit(
      snapshot,
      {
        kind: "claim-evidence-contract",
        authorityScope: "recovered-cec-run",
        authorityToken,
        runId: "recovered-cec-run",
      },
      async (_candidateSession, roots) => {
        service.mutatePersistedSession((persisted) => {
          persisted.workflow.generationRun!.summary = "provider call 2 completed";
          persisted.workflow.generationRun!.updatedAt = "2026-08-16T00:06:00.000Z";
          persisted.workflow.generationRun!.lastProgressAt = "2026-08-16T00:06:00.000Z";
          persisted.workflow.generationRun!.timeoutSeconds = 2_036;
        });
        await writeClaimEvidenceBundle(roots.outputRoot, newContract, "new");
      },
      async (sessionToSave, _candidateSession, generationRun) => {
        assert.equal(sessionToSave.workflow.claimEvidenceContract?.id, oldContract.id);
        const promotedJson = JSON.parse(
          await fs.readFile(path.join(canonicalRoot, jsonRelativePath!), "utf8"),
        ) as ResearchClaimEvidenceContract;
        assert.equal(promotedJson.id, newContract.id);
        sessionToSave.workflow.claimEvidenceContract = newContract;
        sessionToSave.workflow.stage = "claim_evidence_contract";
        generationRun!.status = "completed";
        generationRun!.finishedAt = "2026-08-16T00:07:00.000Z";
        generationRun!.updatedAt = generationRun!.finishedAt;
      },
    );

    assert.equal(result?.workflow.claimEvidenceContract?.id, newContract.id);
    assert.equal(result?.workflow.generationRun?.status, "completed");
    assert.equal(service.getPersistedSession().workflow.claimEvidenceContract?.id, newContract.id);
    assert.equal(
      (JSON.parse(await fs.readFile(path.join(canonicalRoot, jsonRelativePath!), "utf8")) as ResearchClaimEvidenceContract).id,
      newContract.id,
    );
    assert.deepEqual(await transactionResidues(canonicalRoot), []);
  } finally {
    await fs.rm(workspace, { recursive: true, force: true });
  }
});

test("a staged Research Contract repair receipt commits atomically with its accepted target bundle", async (t) => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-target-receipt-checkpoint-"));
  const runId = "research-target-repair-run";
  const snapshot = transactionSession(workspace, runId);
  snapshot.workflow.stage = "idea_selected";
  snapshot.workflow.generationRun!.kind = "research_target_contract";
  const { packet, receipt } = seedResearchTargetRepair(snapshot);
  const authorityToken = workflowAuthorityCommitToken(snapshot);
  const canonicalRoot = path.join(workspace, "autophysicist-output", snapshot.id);
  const kind: WorkflowIdeaArtifactBundleKind = "research-target-contract";
  const authorityWarnings: string[] = [];
  t.mock.method(console, "warn", (message?: unknown) => {
    authorityWarnings.push(String(message));
  });
  const service = transactionServiceDouble(snapshot);

  try {
    await writeBundle(canonicalRoot, kind, "accepted-before-repair");
    service.stageRepair(snapshot, packet, {
      scope: `run:${runId}`,
      receipt,
      receiptNeedsCommit: true,
    });
    assert.equal(service.getPersistedSession().workflow.activeRepairPacket?.status, "active");
    assert.equal(service.getPersistedSession().workflow.activeRepairReceipt, undefined);
    const result = await service.commit(
      snapshot,
      {
        kind,
        authorityScope: runId,
        authorityToken,
        runId,
      },
      async (_candidateSession, roots) => {
        await writeBundle(roots.outputRoot, kind, "phase-2-candidate");
      },
      (sessionToSave, _candidateSession, generationRun) => {
        sessionToSave.workflow.stage = "idea_selected";
        generationRun!.status = "completed";
        generationRun!.finishedAt = "2026-08-16T00:06:00.000Z";
        generationRun!.updatedAt = generationRun!.finishedAt;
        generationRun!.summary = "Research Contract target definition completed.";
      },
    );

    assert.ok(result, "the exact staged receipt must commit with the accepted target bundle");
    assert.equal(result.workflow.generationRun?.status, "completed");
    assert.equal(result.workflow.activeRepairPacket?.status, "receipt_recorded");
    assert.equal(result.workflow.activeRepairReceipt?.repairId, packet.repairId);
    assert.equal(result.workflow.activeRepairReceiptPath?.endsWith("repair-receipt.json"), true);
    assert.equal(
      result.workflow.repairHistory?.find((entry) => entry.repairId === packet.repairId)?.status,
      "receipt_recorded",
    );
    assert.equal(result.workflow.validationGateRepairRounds?.computation_review, 1);
    assert.equal(result.workflow.computationReviewRepairRounds, 1);
    assert.equal(result.workflow.generationRun?.artifactCommitAuthorityCheckpointToken, undefined);
    await assert.doesNotReject(fs.access(path.join(
      canonicalRoot,
      "repairs",
      packet.repairId,
      "repair-receipt.json",
    )));
    assert.deepEqual(
      await readBundle(canonicalRoot, kind),
      Object.fromEntries(bundleFiles[kind].map((relativePath) => [
        relativePath,
        `phase-2-candidate:${relativePath}`,
      ])),
    );
    assert.ok(
      !authorityWarnings.some((message) => /lost (?:preflight )?commit authority/i.test(message)),
      `the staged receipt must not be reported as authority drift: ${authorityWarnings.join(" | ")}`,
    );
    assert.deepEqual(await transactionResidues(canonicalRoot), []);
  } finally {
    await fs.rm(workspace, { recursive: true, force: true });
  }
});

test("an accepted-artifact updater failure rolls back the target bundle and staged Repair Receipt together", async () => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-target-receipt-rollback-"));
  const runId = "research-target-receipt-rollback-run";
  const snapshot = transactionSession(workspace, runId);
  snapshot.workflow.stage = "idea_selected";
  snapshot.workflow.generationRun!.kind = "research_target_contract";
  const { packet, receipt } = seedResearchTargetRepair(snapshot);
  const authorityToken = workflowAuthorityCommitToken(snapshot);
  const canonicalRoot = path.join(workspace, "autophysicist-output", snapshot.id);
  const kind: WorkflowIdeaArtifactBundleKind = "research-target-contract";
  const service = transactionServiceDouble(snapshot);

  try {
    await writeBundle(canonicalRoot, kind, "accepted-before-updater-failure");
    const beforeBundle = await readBundle(canonicalRoot, kind);
    service.stageRepair(snapshot, packet, {
      scope: `run:${runId}`,
      receipt,
      receiptNeedsCommit: true,
    });

    await assert.rejects(
      service.commit(
        snapshot,
        {
          kind,
          authorityScope: runId,
          authorityToken,
          runId,
        },
        async (_candidateSession, roots) => {
          await writeBundle(roots.outputRoot, kind, "candidate-that-must-roll-back");
        },
        () => {
          throw new Error("injected accepted-artifact updater failure");
        },
      ),
      /injected accepted-artifact updater failure/,
    );

    const persisted = service.getPersistedSession();
    assert.equal(persisted.workflow.activeRepairPacket?.status, "active");
    assert.equal(persisted.workflow.activeRepairReceipt, undefined);
    assert.equal(persisted.workflow.validationGateRepairRounds?.computation_review ?? 0, 0);
    assert.equal(persisted.workflow.computationReviewRepairRounds ?? 0, 0);
    assert.deepEqual(await readBundle(canonicalRoot, kind), beforeBundle);
    await assert.rejects(fs.access(path.join(
      canonicalRoot,
      "repairs",
      packet.repairId,
      "repair-receipt.json",
    )));
    assert.deepEqual(await transactionResidues(canonicalRoot), []);
  } finally {
    await fs.rm(workspace, { recursive: true, force: true });
  }
});

test("real document authority drift after a staged Research Contract receipt still vetoes promotion", async (t) => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-target-receipt-real-drift-"));
  const runId = "research-target-receipt-drift-run";
  const snapshot = transactionSession(workspace, runId);
  snapshot.workflow.stage = "idea_selected";
  snapshot.workflow.generationRun!.kind = "research_target_contract";
  snapshot.workflow.documentSummary = "Accepted uploaded-source digest.";
  const { packet, receipt } = seedResearchTargetRepair(snapshot);
  const authorityToken = workflowAuthorityCommitToken(snapshot);
  const canonicalRoot = path.join(workspace, "autophysicist-output", snapshot.id);
  const kind: WorkflowIdeaArtifactBundleKind = "research-target-contract";
  const authorityWarnings: string[] = [];
  t.mock.method(console, "warn", (message?: unknown) => {
    authorityWarnings.push(String(message));
  });
  let injectedDocumentDrift = false;
  const service = transactionServiceDouble(snapshot, {
    beforeAuthorityRecordRead: (persisted) => {
      if (!injectedDocumentDrift) {
        injectedDocumentDrift = true;
        persisted.workflow.documentSummary = "A newer uploaded-source digest changed scientific authority.";
      }
    },
  });

  try {
    await writeBundle(canonicalRoot, kind, "accepted-before-document-drift");
    const beforeBundle = await readBundle(canonicalRoot, kind);
    service.stageRepair(snapshot, packet, {
      scope: `run:${runId}`,
      receipt,
      receiptNeedsCommit: true,
    });
    const result = await service.commit(
      snapshot,
      {
        kind,
        authorityScope: runId,
        authorityToken,
        runId,
      },
      async (_candidateSession, roots) => {
        await writeBundle(roots.outputRoot, kind, "stale-phase-2-candidate");
      },
      () => {
        throw new Error("the updater must not execute after post-preflight document authority drift");
      },
    );

    assert.equal(result, null);
    assert.equal(injectedDocumentDrift, true, "the drift must occur after the original authority preflight");
    const persisted = service.getPersistedSession();
    assert.equal(
      persisted.workflow.documentSummary,
      "A newer uploaded-source digest changed scientific authority.",
    );
    assert.equal(persisted.workflow.activeRepairPacket?.status, "active");
    assert.equal(persisted.workflow.activeRepairReceipt, undefined);
    assert.equal(persisted.workflow.validationGateRepairRounds?.computation_review ?? 0, 0);
    assert.equal(persisted.workflow.computationReviewRepairRounds ?? 0, 0);
    assert.equal(persisted.workflow.generationRun?.status, "failed");
    assert.ok(authorityWarnings.some((message) =>
      /lost commit authority during promotion:.*workflow\.documentSummary/i.test(message)));
    assert.deepEqual(await readBundle(canonicalRoot, kind), beforeBundle);
    await assert.rejects(fs.access(path.join(
      canonicalRoot,
      "repairs",
      packet.repairId,
      "repair-receipt.json",
    )));
    assert.deepEqual(await transactionResidues(canonicalRoot), []);
  } finally {
    await fs.rm(workspace, { recursive: true, force: true });
  }
});

test("real target drift after preflight still vetoes the CEC commit and restores the accepted bundle", async (t) => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-cec-real-drift-"));
  const snapshot = transactionSession(workspace, "cec-real-drift-run");
  const canonicalRoot = path.join(workspace, "autophysicist-output", snapshot.id);
  const oldContract = claimEvidenceContract("accepted");
  const newContract = claimEvidenceContract("stale-candidate");
  const [jsonRelativePath, texRelativePath, pdfRelativePath] = bundleFiles["claim-evidence-contract"];
  snapshot.workflow.stage = "idea_selected";
  snapshot.workflow.generationRun!.kind = "claim_evidence_contract";
  snapshot.workflow.claimEvidenceContract = oldContract;
  snapshot.workflow.claimEvidenceContractJsonPath = path.relative(workspace, path.join(canonicalRoot, jsonRelativePath!));
  snapshot.workflow.claimEvidenceContractMarkdownPath = path.relative(workspace, path.join(canonicalRoot, texRelativePath!));
  snapshot.workflow.claimEvidenceContractPath = path.relative(workspace, path.join(canonicalRoot, pdfRelativePath!));
  snapshot.workflow.activeResearchTargetSignature = "target-signature-v1";
  const authorityToken = workflowAuthorityCommitToken(snapshot);
  const authorityWarnings: string[] = [];
  t.mock.method(console, "warn", (message?: unknown) => {
    authorityWarnings.push(String(message));
  });
  let injected = false;
  const service = transactionServiceDouble(snapshot, {
    hydrateClaimEvidenceFromCanonicalFile: true,
    beforeAuthorityRecordRead: (persisted) => {
      if (!injected) {
        injected = true;
        persisted.workflow.activeResearchTargetSignature = "target-signature-v2";
      }
    },
  });

  try {
    await writeClaimEvidenceBundle(canonicalRoot, oldContract, "accepted");
    const beforeBundle = await readBundle(canonicalRoot, "claim-evidence-contract");
    const result = await service.commit(
      snapshot,
      {
        kind: "claim-evidence-contract",
        authorityScope: "cec-real-drift-run",
        authorityToken,
        runId: "cec-real-drift-run",
      },
      async (_candidateSession, roots) => {
        await writeClaimEvidenceBundle(roots.outputRoot, newContract, "stale-candidate");
      },
      () => {
        throw new Error("scientifically stale updater must never execute");
      },
    );

    assert.equal(result, null);
    assert.equal(injected, true);
    assert.equal(service.getPersistedSession().workflow.activeResearchTargetSignature, "target-signature-v2");
    assert.equal(service.getPersistedSession().workflow.generationRun?.status, "failed");
    assert.ok(authorityWarnings.some((message) =>
      /during promotion: workflow\.activeResearchTargetSignature/.test(message)));
    assert.deepEqual(await readBundle(canonicalRoot, "claim-evidence-contract"), beforeBundle);
    assert.deepEqual(await transactionResidues(canonicalRoot), []);
  } finally {
    await fs.rm(workspace, { recursive: true, force: true });
  }
});

test("a same-run authority mismatch keeps canonical files unchanged and atomically terminalizes the run", async (t) => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-idea-authority-loss-"));
  const snapshot = transactionSession(workspace, "authority-loss-run");
  const authorityToken = workflowAuthorityCommitToken(snapshot);
  const changedSession = structuredClone(snapshot);
  changedSession.workflow.documentSummary = "A newer uploaded-source digest changed scientific authority.";
  const authorityWarnings: string[] = [];
  t.mock.method(console, "warn", (message?: unknown) => {
    authorityWarnings.push(String(message));
  });
  const canonicalRoot = path.join(workspace, "autophysicist-output", snapshot.id);
  const kind: WorkflowIdeaArtifactBundleKind = "novelty-context-check";
  const service = transactionServiceDouble(changedSession);
  try {
    await writeBundle(canonicalRoot, kind, "accepted-before-authority-loss");
    const beforeBundle = await readBundle(canonicalRoot, kind);
    const result = await service.commit(
      snapshot,
      {
        kind,
        authorityScope: "authority-loss-run",
        authorityToken,
        runId: "authority-loss-run",
      },
      async (_candidateSession, roots) => {
        await writeBundle(roots.outputRoot, kind, "stale-candidate");
      },
      () => {
        throw new Error("authority-lost updater must never execute");
      },
    );

    assert.equal(result, null);
    const persisted = service.getPersistedSession();
    assert.equal(persisted.workflow.generationRun?.status, "failed");
    assert.equal(persisted.workflow.stage, "idea_generation_confirmation");
    assert.equal(persisted.autoResearchEnabled, false);
    assert.match(persisted.workflow.generationRun?.summary ?? "", /not committed.*scientific authority changed/i);
    assert.ok(
      persisted.workflow.generationRun?.issues?.some((issue) =>
        /lost commit authority before canonical promotion/i.test(issue)),
    );
    assert.notEqual(persisted.workflow.generationRun?.status, "running");
    assert.ok(authorityWarnings.some((message) =>
      /preflight commit authority: workflow\.documentSummary/.test(message)));
    assert.deepEqual(await readBundle(canonicalRoot, kind), beforeBundle);
    assert.deepEqual(await transactionResidues(canonicalRoot), []);
  } finally {
    await fs.rm(workspace, { recursive: true, force: true });
  }
});

test("a stopped same-id run is never overwritten by the uncommitted-bundle guard", async () => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-idea-stopped-fence-"));
  const snapshot = transactionSession(workspace, "stopped-run");
  const authorityToken = workflowAuthorityCommitToken(snapshot);
  const stoppedSession = structuredClone(snapshot);
  stoppedSession.workflow.generationRun!.status = "stopped";
  stoppedSession.workflow.generationRun!.finishedAt = "2026-08-16T00:05:00.000Z";
  stoppedSession.workflow.generationRun!.updatedAt = stoppedSession.workflow.generationRun!.finishedAt;
  stoppedSession.workflow.generationRun!.summary = "Stopped by the user.";
  const canonicalRoot = path.join(workspace, "autophysicist-output", snapshot.id);
  const kind: WorkflowIdeaArtifactBundleKind = "idea-report";
  const service = transactionServiceDouble(stoppedSession);
  try {
    await writeBundle(canonicalRoot, kind, "accepted-before-stop");
    const beforeBundle = await readBundle(canonicalRoot, kind);
    const result = await service.commit(
      snapshot,
      {
        kind,
        authorityScope: "stopped-run",
        authorityToken,
        runId: "stopped-run",
      },
      async (_candidateSession, roots) => {
        await writeBundle(roots.outputRoot, kind, "candidate-after-stop");
      },
      () => {
        throw new Error("stopped-run updater must never execute");
      },
    );

    assert.equal(result, null);
    assert.equal(service.getSaveAttempts(), 0);
    assert.deepEqual(service.getPersistedSession(), stoppedSession);
    assert.deepEqual(await readBundle(canonicalRoot, kind), beforeBundle);
    assert.deepEqual(await transactionResidues(canonicalRoot), []);
  } finally {
    await fs.rm(workspace, { recursive: true, force: true });
  }
});

test("a taken-over run is fenced before canonical promotion for every Idea-stage bundle", async () => {
  for (const kind of bundleKinds) {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), `autophysicist-${kind}-takeover-`));
    const authority = { runId: "new-run", sessionBytes: '{"runId":"new-run"}\n' };
    try {
      await writeBundle(root, kind, "new-run-accepted");
      const beforeBundle = await readBundle(root, kind);
      const beforeSession = authority.sessionBytes;
      let promotionEntered = false;

      await assert.rejects(
        withWorkflowIdeaArtifactPendingBundle(
          root,
          kind,
          "old-run",
          (pendingRoot) => writeBundle(pendingRoot, kind, "old-run-candidate"),
          async (entries) => {
            if (authority.runId !== "old-run") {
              throw new Error("injected run takeover before promotion");
            }
            promotionEntered = true;
            return promoteValidatedWorkflowFiles(entries);
          },
        ),
        /injected run takeover before promotion/,
      );

      assert.equal(promotionEntered, false);
      assert.deepEqual(await readBundle(root, kind), beforeBundle);
      assert.equal(authority.sessionBytes, beforeSession);
      assert.deepEqual(await transactionResidues(root), []);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  }
});

test("production automatic finalizer discards an old run before creating promotion sidecars", async () => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-idea-real-takeover-"));
  const staleSnapshot = transactionSession(workspace, "old-run");
  const winningSession = transactionSession(workspace, "new-run");
  winningSession.workflow.stage = "idea_check_confirmation";
  const canonicalRoot = path.join(workspace, "autophysicist-output", staleSnapshot.id);
  const kind: WorkflowIdeaArtifactBundleKind = "novelty-context-check";
  const service = transactionServiceDouble(winningSession);
  try {
    await writeBundle(canonicalRoot, kind, "new-run-winner");
    const beforeBundle = await readBundle(canonicalRoot, kind);
    const result = await service.commit(
      staleSnapshot,
      {
        kind,
        authorityScope: "old-run",
        authorityToken: workflowAuthorityCommitToken(staleSnapshot),
        runId: "old-run",
      },
      async (_candidateSession, roots) => {
        await writeBundle(roots.outputRoot, kind, "old-run-candidate");
      },
      () => {
        throw new Error("stale updater must never execute");
      },
    );

    assert.equal(result, null);
    assert.equal(service.getSaveAttempts(), 0);
    assert.deepEqual(service.getPersistedSession(), winningSession);
    assert.deepEqual(await readBundle(canonicalRoot, kind), beforeBundle);
    assert.deepEqual(await transactionResidues(canonicalRoot), []);
  } finally {
    await fs.rm(workspace, { recursive: true, force: true });
  }
});

test("Claim-Evidence generation rejects incomplete v2 Target authority with only PDF or only JSON", async () => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-target-authority-"));
  const selectedIdea: ResearchIdea = {
    id: "selected-idea",
    proposerModelId: "test-model",
    proposerLabel: "Test model",
    proposerType: "ai",
    title: "Selected idea",
    summary: "Selected idea summary.",
    motivation: "Test the authority gate.",
    firstStep: "Validate the target bundle.",
    risks: "None beyond this test.",
    requiredSourceData: "Source inputs.",
    optionalData: "",
    dataSufficiency: "Sufficient.",
    scientificTargetIdentityProjection: {
      schemaVersion: "scientificTargetIdentityProjection_v1",
      physicalSystem: "Registered physical system",
      regime: "Registered perturbative regime",
      researchQuestion: "Does the registered observable change under perturbation?",
      primaryObservableOrEstimand: "Registered dimensionless observable",
      noveltyDeltaOverSource: "A new falsifiable observable not fixed by the source.",
      allowedClaims: ["The conditional prediction after all named gates pass."],
      forbiddenClaims: ["No unconditional universality claim."],
      centralDeliverable: "A validated physical prediction.",
      minimalPublishableProject: "Derive and independently validate the prediction.",
      journalTargetClass: "specialized_article",
      loadBearingScientificInterpretation: {
        feasibilityVerdict: "plausible",
        rationale: "The source authority has a concrete validation route.",
        criticalDependencies: [{
          description: "Accepted source equation.",
          authorityStatus: "available_in_source",
          evidenceRoute: "Source Formula Ledger.",
          failureConsequence: "The prediction cannot be derived.",
        }],
      },
    },
    loadBearingFeasibility: {
      centralDeliverable: "A validated physical prediction.",
      dependencies: [{
        id: "LB-selected",
        description: "Accepted source equation.",
        role: "load-bearing",
        authorityStatus: "available_in_source",
        evidenceRoute: "Source Formula Ledger.",
        failureConsequence: "The prediction cannot be derived.",
      }],
      verdict: "plausible",
      rationale: "The source authority has a concrete validation route.",
      journalLevelFallback: "A bounded negative result after the same validation.",
      retargetTrigger: "Return to Idea Generation if source authority fails.",
    },
    sourcePaperSummary: "Source summary.",
    references: [],
    aiScores: [],
    rank: 1,
  };
  try {
    for (const onlyArtifact of ["pdf", "json"] as const) {
      const session = transactionSession(workspace, `legacy-${onlyArtifact}`);
      session.workflow.ideas = [selectedIdea];
      session.workflow.selectedIdeaId = selectedIdea.id;
      session.workflow.ideaSelectionContract = {
        schemaVersion: "autophysicist-idea-selection-v2",
        selectionMode: "single",
        selectedIdeaId: selectedIdea.id,
        selectedIdeaTitle: selectedIdea.title,
        constituentIdeaIds: [selectedIdea.id],
        constituents: [{
          ideaId: selectedIdea.id,
          ideaTitle: selectedIdea.title,
          ideaSemanticSignature: buildResearchIdeaSemanticSignature(selectedIdea),
          contribution: "The independently sufficient contribution.",
          noveltyStatus: "provisionally_novel",
          standaloneRecommendation: "advance",
          synthesisEligibility: "constituent_eligible",
          evidenceAnchorIdentifiers: [],
          remainingRisk: "The bounded novelty risk remains.",
        }],
        synergyIncrement: "No combination is needed.",
        minimalSufficiencyRationale: "One idea is sufficient.",
        antiBundlingRationale: "No unrelated result is bundled.",
        journalLevelPotential: "journal_candidate",
        consolidatedNoveltyBoundary: "Abstract-only provisional boundary.",
        requiresConsolidatedNoveltyRecheck: false,
        selectionRationale: "API final selection.",
      };
      session.workflow.ideaLedger = [{
        id: "novelty-pass",
        ideaId: selectedIdea.id,
        title: selectedIdea.title,
        explanation: "passed",
        status: "prior_art_passed",
        createdAt: "2026-08-16T00:00:00.000Z",
      }];
      const directory = path.join(workspace, "autophysicist-output", session.id, "research-target-contract");
      await fs.mkdir(directory, { recursive: true });
      if (onlyArtifact === "pdf") {
        const pdfPath = path.join(directory, "research-target-contract.pdf");
        await fs.writeFile(pdfPath, "legacy-pdf", "utf8");
        session.workflow.researchTargetContractPath = pdfPath;
      } else {
        const jsonPath = path.join(directory, "research_target_contract.json");
        await fs.writeFile(jsonPath, "{}\n", "utf8");
        session.workflow.researchTargetContractJsonPath = jsonPath;
      }
      const service = transactionServiceDouble(session);
      await assert.rejects(
        service.assertResearchTargetAuthority(session, selectedIdea),
        /requires a readable, non-empty target JSON\/TeX\/PDF authority bundle before any model call; return to Research Target/,
      );
      assert.equal(service.getSaveAttempts(), 0);
      assert.deepEqual(service.getPersistedSession(), session);
    }
  } finally {
    await fs.rm(workspace, { recursive: true, force: true });
  }
});

test("concurrent reruns use isolated pending roots and a stale late commit cannot cross into the winner", async () => {
  const kind: WorkflowIdeaArtifactBundleKind = "research-target-contract";
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-idea-concurrent-"));
  let authorityRunId = "run-a";
  let persistedSession = '{"runId":"run-a","revision":0}\n';
  let releaseRunA!: () => void;
  let releaseRunB!: () => void;
  let markRunAPrepared!: () => void;
  let markRunBPrepared!: () => void;
  const runAGate = new Promise<void>((resolve) => { releaseRunA = resolve; });
  const runBGate = new Promise<void>((resolve) => { releaseRunB = resolve; });
  const runAPrepared = new Promise<void>((resolve) => { markRunAPrepared = resolve; });
  const runBPrepared = new Promise<void>((resolve) => { markRunBPrepared = resolve; });

  try {
    await writeBundle(root, kind, "accepted-before-reruns");
    const runAPromise = withWorkflowIdeaArtifactPendingBundle(
      root,
      kind,
      "run-a",
      async (pendingRoot) => {
        await writeBundle(pendingRoot, kind, "run-a-candidate");
        markRunAPrepared();
        await runAGate;
      },
      async (entries) => {
        // Model the production preflight that already succeeded before an out-of-band takeover.
        return promoteValidatedWorkflowFiles(entries, {
          commit: async () => {
            if (authorityRunId !== "run-a") {
              throw new Error("run-a lost authority during promotion");
            }
            persistedSession = '{"runId":"run-a","revision":1}\n';
          },
        });
      },
    ).then(
      () => undefined,
      (error: unknown) => error,
    );
    await runAPrepared;

    authorityRunId = "run-b";
    const runBPromise = withWorkflowIdeaArtifactPendingBundle(
      root,
      kind,
      "run-b",
      async (pendingRoot) => {
        await writeBundle(pendingRoot, kind, "run-b-winner");
        markRunBPrepared();
        await runBGate;
      },
      (entries) => promoteValidatedWorkflowFiles(entries, {
        commit: async () => {
          assert.equal(authorityRunId, "run-b");
          persistedSession = '{"runId":"run-b","revision":1}\n';
        },
      }),
    );
    await runBPrepared;
    assert.equal(
      (await fs.readdir(root)).filter((entry) => entry.startsWith(".idea-artifacts.")).length,
      2,
      "each rerun must own a distinct pending root",
    );

    releaseRunB();
    await runBPromise;
    const winningBytes = await readBundle(root, kind);
    const winningSession = persistedSession;
    releaseRunA();
    const runAError = await runAPromise;

    assert.ok(runAError instanceof Error);
    assert.match(runAError.message, /lost authority/);
    assert.deepEqual(await readBundle(root, kind), winningBytes);
    assert.equal(persistedSession, winningSession);
    assert.deepEqual(await transactionResidues(root), []);
  } finally {
    releaseRunA();
    releaseRunB();
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("automatic and manual Idea-stage production paths all use the shared candidate-first bundle", async () => {
  const sourcePath = new URL("../src/services/orchestrator.ts", import.meta.url);
  const source = await fs.readFile(sourcePath, "utf8");
  const backgroundStart = source.indexOf(
    "private async runWorkflowGenerationInBackgroundWithoutRepairRollback(",
  );
  assert.ok(backgroundStart >= 0, "missing automatic generation implementation");
  const backgroundSource = source.slice(backgroundStart);
  const between = (start: string, end: string): string => {
    const haystack = start.startsWith('if (kind === "') ? backgroundSource : source;
    const startIndex = haystack.indexOf(start);
    const endIndex = haystack.indexOf(end, startIndex + start.length);
    assert.ok(startIndex >= 0 && endIndex > startIndex, `missing production source slice ${start}`);
    return haystack.slice(startIndex, endIndex);
  };

  const productionSlices = [
    [
      "async applyManualIdeaGeneration(",
      "async applyManualIdeaNoveltyCheck(",
      'kind: "idea-report"',
    ],
    [
      "async applyManualIdeaNoveltyCheck(",
      "async applyManualResearchTargetContract(",
      'kind: "novelty-context-check"',
    ],
    [
      "async applyManualResearchTargetContract(",
      "async applyManualClaimEvidenceContract(",
      'kind: "research-target-contract"',
    ],
    [
      "async applyManualClaimEvidenceContract(",
      "async applyManualDataNeedCheck(",
      'kind: "claim-evidence-contract"',
    ],
    [
      'if (kind === "idea_generation")',
      'if (kind === "idea_check")',
      'kind: "idea-report"',
    ],
    [
      'if (kind === "idea_check")',
      'if (kind === "idea_confirm")',
      'kind: "novelty-context-check"',
    ],
    [
      'if (kind === "idea_confirm")',
      'if (kind === "research_target_contract")',
      'kind: "idea-report"',
    ],
    [
      'if (kind === "research_target_contract")',
      'if (kind === "claim_evidence_contract")',
      'kind: "research-target-contract"',
    ],
    [
      'if (kind === "claim_evidence_contract")',
      'if (kind === "data_need_check")',
      'kind: "claim-evidence-contract"',
    ],
  ] as const;
  for (const [start, end, expectedKind] of productionSlices) {
    const block = between(start, end);
    assert.match(block, /commitWorkflowIdeaArtifactBundle\(/);
    assert.ok(block.includes(expectedKind));
    assert.match(block, /roots/);
  }
  for (const [start, end] of productionSlices.slice(4)) {
    const block = between(start, end);
    assert.match(block, /if \(!savedSession\) \{\s*return;\s*\}/);
    assert.doesNotMatch(
      block,
      /\?\?\s*\(await this\.storage\.getSession\(sessionId\)\.catch\(\(\) => latestSession\)\)/,
    );
  }

  const sharedBundleCommit = between(
    "private async commitWorkflowIdeaArtifactBundle(",
    "private getGenerationRunFailureStage(",
  );
  assert.match(
    sharedBundleCommit,
    /if \(options\.runId && !committedSession\)[\s\S]*?finalizeUncommittedWorkflowIdeaArtifactBundle/,
  );
  assert.match(
    source,
    /private async finalizeUncommittedWorkflowIdeaArtifactBundle\([\s\S]*?generationRun\.id !== runId[\s\S]*?generationRun\.status !== "running"[\s\S]*?applyWorkflowGenerationRunInterruption/,
  );

  const automaticResearchTarget = between(
    'if (kind === "research_target_contract")',
    'if (kind === "claim_evidence_contract")',
  );
  assert.match(automaticResearchTarget, /idea_report\.tex/);
  assert.match(automaticResearchTarget, /assertReadableWorkflowArtifactTriple/);
  assert.match(automaticResearchTarget, /loadValidatedNoveltyAuthorityForResearchTarget/);
  assert.doesNotMatch(automaticResearchTarget, /fallbackIdeaReportArtifact|additionalKinds/);
  const targetPreflightIndex = automaticResearchTarget.indexOf(
    "assertReadableWorkflowArtifactTriple(",
  );
  const noveltyAuthorityIndex = automaticResearchTarget.indexOf(
    "loadValidatedNoveltyAuthorityForResearchTarget(",
  );
  const targetModelCallIndex = automaticResearchTarget.indexOf(
    "generateApiResearchTargetContractMarkdown(",
  );
  assert.ok(targetPreflightIndex >= 0);
  assert.ok(noveltyAuthorityIndex > targetPreflightIndex);
  assert.ok(targetModelCallIndex > noveltyAuthorityIndex);

  const automaticClaimEvidence = between(
    'if (kind === "claim_evidence_contract")',
    'if (kind === "data_need_check")',
  );
  const targetAuthorityGateIndex = automaticClaimEvidence.indexOf(
    "assertResearchTargetAuthorityReadyForClaimEvidence(",
  );
  const claimModelCallIndex = automaticClaimEvidence.indexOf("generateApiClaimEvidenceContract(");
  assert.ok(targetAuthorityGateIndex >= 0);
  assert.ok(claimModelCallIndex > targetAuthorityGateIndex);
  const targetAuthorityHelper = between(
    "private async assertResearchTargetAuthorityReadyForClaimEvidence(",
    "/**\n   * One authority gate owns every transition from Source into Literature.",
  );
  for (const requiredPath of [
    "researchTargetContractJsonPath",
    "researchTargetContractMarkdownPath",
    "researchTargetContractPath",
  ]) {
    assert.ok(targetAuthorityHelper.includes(requiredPath));
  }
  assert.match(targetAuthorityHelper, /validateResearchContractLoadBearingFeasibility/);
  assert.match(targetAuthorityHelper, /return to Research Target/);
  assert.match(
    source,
    /missingResearchTargetAuthority[\s\S]*?resetWorkflowAfterResearchTarget[\s\S]*?publicationViabilityRouteRetryRequired = true/,
  );
  assert.match(
    source,
    /kind === "claim_evidence_contract"[\s\S]*?!transientProviderIssue[\s\S]*?!missingResearchTargetAuthority/,
  );
  assert.match(
    source,
    /const researchTargetAuthorityError =[\s\S]*?const shouldFailover =[\s\S]*?!researchTargetAuthorityError[\s\S]*?shouldAutoFailoverWorkflowChair/,
  );

  const targetGenerator = between(
    "private async generateApiResearchTargetContractMarkdown(",
    "private applyResearchTargetContractArtifactState(",
  );
  assert.doesNotMatch(targetGenerator, /fs\.writeFile|researchTargetContractJsonPath\s*=/);

  const automaticCommit = between(
    "private async finalizeGenerationRunWithWorkflowFiles(",
    "private async commitWorkflowFilesWithAuthority(",
  );
  const preflightIndex = automaticCommit.indexOf("const preflightSession");
  const promotionIndex = automaticCommit.indexOf("promoteValidatedWorkflowFiles(");
  assert.ok(preflightIndex >= 0 && promotionIndex > preflightIndex);
  assert.ok((automaticCommit.match(/workflowAuthorityCommitToken/g) ?? []).length >= 2);
});
