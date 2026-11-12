import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  promoteValidatedWorkflowFiles,
  withWorkflowIdeaArtifactPendingBundle,
} from "../src/services/orchestrator.js";
import { syncWorkflowArtifactClassificationManifest } from "../src/services/workflowArtifactClassification.js";
import type { ResearchSession } from "../src/types.js";

const TRANSACTION_ID = "123e4567-e89b-42d3-a456-426614174000";

function classificationSession(
  workspacePath: string,
  sessionId: string,
  outputRoot: string,
): ResearchSession {
  return {
    id: sessionId,
    workspacePath,
    workflowRevision: 1,
    workflow: {
      noveltyContextCheckJsonPath: path.join(
        outputRoot,
        "novelty-context-check",
        "novelty_context_check.json",
      ),
      noveltyContextCheckTexPath: path.join(
        outputRoot,
        "novelty-context-check",
        "novelty_context_check.tex",
      ),
      noveltyContextCheckPath: path.join(
        outputRoot,
        "novelty-context-check",
        "novelty_context_check.pdf",
      ),
    },
  } as unknown as ResearchSession;
}

function assertNoTransientClassificationPaths(paths: string[]): void {
  assert.equal(
    paths.some((relativePath) =>
      relativePath.split("/").some((segment) =>
        segment.endsWith(".tmp") ||
        /\.(?:pending|backup|rollback|tmp)(?:-|\.|$)/i.test(segment) ||
        segment.startsWith(".") &&
          /(?:^|[.-])(?:pending|backup|rollback|tmp)(?:-|\.|$)/i.test(segment),
      )),
    false,
    `classification manifest leaked a transient path: ${paths.join(", ")}`,
  );
}

async function writeNoveltyBundle(
  root: string,
  value: string,
): Promise<void> {
  const directory = path.join(root, "novelty-context-check");
  await fs.mkdir(directory, { recursive: true });
  await Promise.all([
    fs.writeFile(path.join(directory, "novelty_context_check.json"), `${value}:json`, "utf8"),
    fs.writeFile(path.join(directory, "novelty_context_check.tex"), `${value}:tex`, "utf8"),
    fs.writeFile(path.join(directory, "novelty_context_check.pdf"), `${value}:pdf`, "utf8"),
  ]);
}

test("classification manifest separates current authority, presentation, and inactive history without moving files", async () => {
  const workspacePath = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-artifact-classes-"));
  const sessionId = "session-classification";
  const outputRoot = path.join(workspacePath, "autophysicist-output", sessionId);
  try {
    const currentJson = path.join(outputRoot, "data-intake-validation", "data-intake-validation.json");
    const currentPdf = path.join(outputRoot, "data-intake-validation", "data-intake-validation.pdf");
    const sourceTex = path.join(outputRoot, "source-resolution", "source-bundle", "main.tex");
    const programPreparation = path.join(outputRoot, "program-data-preparation", "program-data-preparation.json");
    const codeGenerationHandoff = path.join(outputRoot, "program-data-preparation", "code_generation_handoff.json");
    const dataBindingManifest = path.join(outputRoot, "program-data-preparation", "data_binding_manifest.json");
    const staleJson = path.join(outputRoot, "old-run", "stale.json");
    const stalePdf = path.join(outputRoot, "old-run", "stale.pdf");
    const compileLog = path.join(outputRoot, "data-intake-validation", "data-intake-validation.log");
    for (const [filePath, content] of [
      [currentJson, "{}"],
      [currentPdf, "%PDF fixture"],
      [sourceTex, "\\documentclass{article}"],
      [programPreparation, "{}"],
      [codeGenerationHandoff, "{}"],
      [dataBindingManifest, "{}"],
      [staleJson, "{}"],
      [stalePdf, "%PDF stale fixture"],
      [compileLog, "compile trace"],
    ] as const) {
      await fs.mkdir(path.dirname(filePath), { recursive: true });
      await fs.writeFile(filePath, content, "utf8");
    }

    const session = {
      id: sessionId,
      workspacePath,
      workflowRevision: 7,
      workflow: {
        dataIntakeValidationJsonPath: currentJson,
        dataIntakeValidationPath: currentPdf,
        programDataPreparationJsonPath: programPreparation,
      },
    } as unknown as ResearchSession;
    const synced = await syncWorkflowArtifactClassificationManifest({ workspacePath, session });
    assert.ok(synced);
    const byPath = new Map(synced.manifest.entries.map((entry) => [entry.relativePath, entry]));
    assert.equal(
      byPath.get("data-intake-validation/data-intake-validation.json")?.artifactClass,
      "canonical",
    );
    assert.equal(
      byPath.get("data-intake-validation/data-intake-validation.pdf")?.artifactClass,
      "presentation",
    );
    assert.equal(byPath.get("source-resolution/source-bundle/main.tex")?.artifactClass, "canonical");
    assert.equal(
      byPath.get("program-data-preparation/code_generation_handoff.json")?.artifactClass,
      "canonical",
    );
    assert.equal(
      byPath.get("program-data-preparation/data_binding_manifest.json")?.artifactClass,
      "canonical",
    );
    assert.equal(byPath.get("old-run/stale.json")?.artifactClass, "history_debug");
    assert.equal(byPath.get("old-run/stale.pdf")?.artifactClass, "history_debug");
    assert.equal(
      byPath.get("data-intake-validation/data-intake-validation.log")?.artifactClass,
      "history_debug",
    );
    assert.equal(await fs.readFile(currentJson, "utf8"), "{}");
    assert.equal(await fs.readFile(currentPdf, "utf8"), "%PDF fixture");
    assert.equal(synced.manifest.policy.filesMovedOrDeleted, false);
  } finally {
    await fs.rm(workspacePath, { recursive: true, force: true });
  }
});

test("classification materialization excludes transaction staging while preserving real history", async () => {
  const workspacePath = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-artifact-transients-"));
  const sessionId = "session-transient-classification";
  const outputRoot = path.join(workspacePath, "autophysicist-output", sessionId);
  try {
    await writeNoveltyBundle(outputRoot, "accepted");
    const historyPath = path.join(outputRoot, "workflow-history", "accepted-debug.json");
    const transientPaths = [
      path.join(
        outputRoot,
        `.idea-artifacts.novelty-context-check.pending-run-${TRANSACTION_ID}`,
        "novelty-context-check",
        "novelty_context_check.json",
      ),
      path.join(
        outputRoot,
        "novelty-context-check",
        `.novelty_context_check.json.backup-${TRANSACTION_ID}`,
      ),
      path.join(outputRoot, "novelty-context-check", `render.pending-${TRANSACTION_ID}.pdf`),
      path.join(outputRoot, "novelty-context-check", `render.rollback-${TRANSACTION_ID}.json`),
      path.join(outputRoot, "novelty-context-check", `render.tmp-${TRANSACTION_ID}`),
      path.join(outputRoot, "novelty-context-check", "render.snapshot.tmp"),
      path.join(
        outputRoot,
        `.literature-survey.auto-pending-${TRANSACTION_ID}`,
        "literature_survey.json",
      ),
    ];
    for (const filePath of [historyPath, ...transientPaths]) {
      await fs.mkdir(path.dirname(filePath), { recursive: true });
      await fs.writeFile(filePath, "fixture", "utf8");
    }

    const synced = await syncWorkflowArtifactClassificationManifest({
      workspacePath,
      session: classificationSession(workspacePath, sessionId, outputRoot),
    });
    assert.ok(synced);
    const paths = synced.manifest.entries.map((entry) => entry.relativePath);
    assertNoTransientClassificationPaths(paths);
    assert.equal(paths.includes("workflow-history/accepted-debug.json"), true);
    assert.equal(
      synced.manifest.entries.find((entry) =>
        entry.relativePath === "workflow-history/accepted-debug.json")?.artifactClass,
      "history_debug",
    );
    assert.equal(paths.includes("novelty-context-check/novelty_context_check.json"), true);
    for (const transientPath of transientPaths) {
      assert.equal(await fs.readFile(transientPath, "utf8"), "fixture");
    }
  } finally {
    await fs.rm(workspacePath, { recursive: true, force: true });
  }
});

test("successful Idea-stage commit cannot snapshot pending directories or file backups", async () => {
  const workspacePath = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-artifact-success-"));
  const sessionId = "session-successful-commit";
  const outputRoot = path.join(workspacePath, "autophysicist-output", sessionId);
  const session = classificationSession(workspacePath, sessionId, outputRoot);
  try {
    await writeNoveltyBundle(outputRoot, "accepted");
    let commitManifestPaths: string[] = [];
    await withWorkflowIdeaArtifactPendingBundle(
      outputRoot,
      "novelty-context-check",
      "classification-success-run",
      (pendingRoot) => writeNoveltyBundle(pendingRoot, "candidate"),
      (entries) => promoteValidatedWorkflowFiles(entries, {
        commit: async () => {
          const synced = await syncWorkflowArtifactClassificationManifest({ workspacePath, session });
          assert.ok(synced);
          commitManifestPaths = synced.manifest.entries.map((entry) => entry.relativePath);
        },
      }),
    );

    assertNoTransientClassificationPaths(commitManifestPaths);
    const persistedManifest = JSON.parse(await fs.readFile(
      path.join(outputRoot, "artifact-classification.json"),
      "utf8",
    )) as { entries: Array<{ relativePath: string }> };
    const persistedPaths = persistedManifest.entries.map((entry) => entry.relativePath);
    assert.deepEqual(persistedPaths.sort(), commitManifestPaths.sort());
    assertNoTransientClassificationPaths(persistedPaths);
    for (const entry of persistedManifest.entries) {
      await fs.access(path.join(outputRoot, entry.relativePath));
    }
    assert.equal(
      await fs.readFile(
        path.join(outputRoot, "novelty-context-check", "novelty_context_check.json"),
        "utf8",
      ),
      "candidate:json",
    );
  } finally {
    await fs.rm(workspacePath, { recursive: true, force: true });
  }
});

test("Idea-stage save failure rollback preserves the prior manifest and leaves no transient entries", async () => {
  const workspacePath = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-artifact-rollback-"));
  const sessionId = "session-save-failure-rollback";
  const outputRoot = path.join(workspacePath, "autophysicist-output", sessionId);
  const session = classificationSession(workspacePath, sessionId, outputRoot);
  try {
    await writeNoveltyBundle(outputRoot, "accepted");
    const initial = await syncWorkflowArtifactClassificationManifest({ workspacePath, session });
    assert.ok(initial);
    const manifestPath = path.join(outputRoot, "artifact-classification.json");
    const beforeManifest = await fs.readFile(manifestPath, "utf8");

    await assert.rejects(
      withWorkflowIdeaArtifactPendingBundle(
        outputRoot,
        "novelty-context-check",
        "classification-save-failure-run",
        (pendingRoot) => writeNoveltyBundle(pendingRoot, "candidate"),
        (entries) => promoteValidatedWorkflowFiles(entries, {
          commit: async () => {
            throw new Error("injected saveSession failure before classification refresh");
          },
        }),
      ),
      /injected saveSession failure/,
    );

    assert.equal(await fs.readFile(manifestPath, "utf8"), beforeManifest);
    const persisted = JSON.parse(beforeManifest) as { entries: Array<{ relativePath: string }> };
    assertNoTransientClassificationPaths(persisted.entries.map((entry) => entry.relativePath));
    for (const entry of persisted.entries) {
      await fs.access(path.join(outputRoot, entry.relativePath));
    }
    assert.equal(
      await fs.readFile(
        path.join(outputRoot, "novelty-context-check", "novelty_context_check.json"),
        "utf8",
      ),
      "accepted:json",
    );
  } finally {
    await fs.rm(workspacePath, { recursive: true, force: true });
  }
});

test("restart refresh removes stale transient manifest entries without dropping durable history", async () => {
  const workspacePath = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-artifact-restart-"));
  const sessionId = "session-restart-refresh";
  const outputRoot = path.join(workspacePath, "autophysicist-output", sessionId);
  const session = classificationSession(workspacePath, sessionId, outputRoot);
  try {
    await writeNoveltyBundle(outputRoot, "accepted");
    const historyPath = path.join(outputRoot, "workflow-history", "durable-debug.json");
    await fs.mkdir(path.dirname(historyPath), { recursive: true });
    await fs.writeFile(historyPath, "durable", "utf8");
    await fs.writeFile(
      path.join(outputRoot, "artifact-classification.json"),
      JSON.stringify({
        schemaVersion: "autophysicist-artifact-classification-v1",
        sessionId,
        entries: [
          { relativePath: `novelty-context-check/.novelty_context_check.json.backup-${TRANSACTION_ID}` },
          { relativePath: `.idea-artifacts.novelty-context-check.pending-run-${TRANSACTION_ID}/novelty-context-check/novelty_context_check.json` },
        ],
      }),
      "utf8",
    );

    const refreshed = await syncWorkflowArtifactClassificationManifest({ workspacePath, session });
    assert.ok(refreshed);
    const paths = refreshed.manifest.entries.map((entry) => entry.relativePath);
    assertNoTransientClassificationPaths(paths);
    assert.equal(paths.includes("workflow-history/durable-debug.json"), true);
    assert.equal(paths.includes("novelty-context-check/novelty_context_check.json"), true);
    for (const entry of refreshed.manifest.entries) {
      await fs.access(path.join(outputRoot, entry.relativePath));
    }
  } finally {
    await fs.rm(workspacePath, { recursive: true, force: true });
  }
});
