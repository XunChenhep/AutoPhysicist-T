import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { ChatModelAdapter } from "../src/adapters/base.js";
import { prepareArtifactAccessContext } from "../src/services/orchestrator.js";
import {
  buildRollingWorkflowArtifactAccessMessages,
  buildWorkflowArtifactCatalogEnvelope,
  buildWorkflowArtifactAccessResultManifest,
  deduplicateWorkflowArtifactAccessResults,
  executeWorkflowArtifactAccessRequests,
  parseApiAuthoredArtifactReadCheckpoint,
  readWorkflowArtifactCatalog,
  readWorkflowArtifactsByIds,
  registerWorkflowArtifactObjects,
  registerWorkflowPromptArtifacts,
  resolveCurrentWorkflowArtifactRevision,
  selectWorkflowJsonPointerContent,
} from "../src/services/workflowArtifactStore.js";
import {
  findRequiredScientificStateArtifactAccessGaps,
  findUncoveredScientificStateArtifacts,
  isScientificStatePackCompatibleWithArtifacts,
  loadLatestScientificStatePack,
  parseApiAuthoredScientificStatePack,
  saveApiAuthoredScientificStatePack,
} from "../src/services/scientificStatePack.js";
import { buildWorkflowArtifactPack } from "../src/services/workflowPromptInput.js";
import type { ModelConfig, NormalizedModelMessage } from "../src/types.js";

test("artifact store preserves exact prompt artifacts and replaces inline bodies with references", async () => {
  const workspacePath = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-artifact-store-"));
  try {
    const exactContent = [
      "\\begin{equation}",
      "E = mc^2",
      "\\label{eq:energy}",
      "\\end{equation}",
      "provenance line",
    ].join("\n");
    const pack = buildWorkflowArtifactPack([
      {
        id: "source-equation",
        label: "Source equation",
        content: exactContent,
        sourcePath: "source.tex",
        stage: "source-formula-ledger",
        required: true,
      },
    ]);
    const registered = await registerWorkflowPromptArtifacts({
      workspacePath,
      sessionId: "session-1",
      stageLabel: "Derivation Execution",
      messages: [{ role: "user", content: `contract\n${pack.text}` }],
    });

    assert.ok(registered);
    assert.equal(registered.catalog.artifacts.length, 1);
    assert.doesNotMatch(registered.messages[0]?.content ?? "", /E = mc\^2/);
    assert.match(registered.messages[0]?.content ?? "", /AP_ARTIFACT_STORED/);

    const entry = registered.catalog.artifacts[0];
    assert.ok(entry);
    const stored = await fs.readFile(path.join(registered.storeRoot, entry.storedPath), "utf8");
    assert.equal(stored, exactContent);

    const results = await executeWorkflowArtifactAccessRequests({
      storeRoot: registered.storeRoot,
      catalog: registered.catalog,
      requests: [
        {
          requestId: "read-equation",
          operation: "read",
          artifactId: entry.id,
          locator: { type: "latex_label", value: "eq:energy" },
          reason: "Verify the exact source equation.",
        },
        {
          requestId: "search-provenance",
          operation: "search",
          artifactId: entry.id,
          query: "provenance",
          reason: "Locate provenance.",
        },
      ],
    });
    assert.equal(results[0]?.status, "ok");
    assert.match(results[0]?.content ?? "", /E = mc\^2/);
    assert.equal(results[1]?.matches?.[0]?.line, 5);
  } finally {
    await fs.rm(workspacePath, { recursive: true, force: true });
  }
});

test("artifact store coverage includes explicit missing scientific obligations", async () => {
  const workspacePath = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-artifact-missing-"));
  try {
    const pack = buildWorkflowArtifactPack([
      {
        id: "present-authority",
        label: "Present authority",
        content: "exact authority bytes",
        sourcePath: "authority.json",
        required: true,
      },
      {
        id: "missing-load-bearing-record",
        label: "Missing load-bearing record",
        sourcePath: "records/missing.jsonl",
        required: false,
      },
    ]);
    const registered = await registerWorkflowPromptArtifacts({
      workspacePath,
      sessionId: "session-missing",
      stageLabel: "Coverage fixture",
      messages: [{ role: "user", content: pack.text }],
    });

    assert.ok(registered);
    assert.equal(registered.catalog.artifacts.length, 1);
    assert.deepEqual(
      new Set(registered.currentArtifactIds),
      new Set(pack.artifacts.map((artifact) => artifact.id)),
    );
    assert.match(registered.messages[0]?.content ?? "", /AP_ARTIFACT_MISSING/);
  } finally {
    await fs.rm(workspacePath, { recursive: true, force: true });
  }
});

test("content-only current authorities remain canonical when a classification manifest exists", async () => {
  const workspacePath = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-content-authority-"));
  const sessionId = "session-content-authority";
  try {
    const registered = await registerWorkflowPromptArtifacts({
      workspacePath,
      sessionId,
      stageLabel: "Program Planning Handoff",
      messages: [{
        role: "user",
        content: buildWorkflowArtifactPack([{
          id: "complete-source-package",
          preserveId: true,
          label: "Complete source package",
          content: "immutable source-package bytes",
          artifactClass: "canonical",
          required: true,
        }]).text,
      }],
    });
    assert.ok(registered);

    const outputRoot = path.join(workspacePath, "autophysicist-output", sessionId);
    await fs.writeFile(
      path.join(outputRoot, "artifact-classification.json"),
      `${JSON.stringify({
        schemaVersion: "autophysicist-artifact-classification-v1",
        sessionId,
        entries: [],
      })}\n`,
      "utf8",
    );

    const catalog = await readWorkflowArtifactCatalog(workspacePath, sessionId);
    assert.equal(catalog?.artifacts[0]?.artifactClass, "canonical");
    assert.equal(
      (await readWorkflowArtifactsByIds({
        workspacePath,
        sessionId,
        artifactIds: ["complete-source-package"],
      }))[0]?.content,
      "immutable source-package bytes",
    );
  } finally {
    await fs.rm(workspacePath, { recursive: true, force: true });
  }
});

test("canonical content-only re-registration drops a stale session-output source path", async () => {
  const workspacePath = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-content-reregister-"));
  const sessionId = "session-content-reregister";
  try {
    const content = "current API-authored decision bytes";
    const withPath = buildWorkflowArtifactPack([{
      id: "decision-index",
      preserveId: true,
      label: "Decision index",
      sourcePath: `autophysicist-output/${sessionId}/program-data-preparation/program-data-preparation.json`,
      content,
      artifactClass: "canonical",
      required: true,
    }]);
    await registerWorkflowPromptArtifacts({
      workspacePath,
      sessionId,
      stageLabel: "Code Generation",
      messages: [{ role: "user", content: withPath.text }],
    });

    const contentOnly = buildWorkflowArtifactPack([{
      id: "decision-index",
      preserveId: true,
      label: "Decision index",
      content,
      artifactClass: "canonical",
      required: true,
    }]);
    const registered = await registerWorkflowPromptArtifacts({
      workspacePath,
      sessionId,
      stageLabel: "Code Generation",
      messages: [{ role: "user", content: contentOnly.text }],
    });

    assert.ok(registered);
    const entry = registered.catalog.artifacts.find((artifact) => artifact.id === "decision-index");
    assert.equal(entry?.artifactClass, "canonical");
    assert.equal(entry?.sourcePath, undefined);
  } finally {
    await fs.rm(workspacePath, { recursive: true, force: true });
  }
});

test("JSON Pointer selector views preserve only the exact requested immutable subtree", () => {
  const source = JSON.stringify({
    derivation: {
      artifactJson: {
        equations: ["eq-a", "eq-b"],
        nested: { "a/b": "escaped-key" },
      },
      presentation: "not selected",
    },
    selectedPlan: "must not leak into the selector view",
  });

  const selected = selectWorkflowJsonPointerContent(source, "/derivation/artifactJson");
  assert.ok(selected);
  assert.deepEqual(JSON.parse(selected), {
    equations: ["eq-a", "eq-b"],
    nested: { "a/b": "escaped-key" },
  });
  assert.doesNotMatch(selected, /selectedPlan|not selected/);
  assert.equal(
    selectWorkflowJsonPointerContent(source, "/derivation/artifactJson/nested/a~1b"),
    JSON.stringify("escaped-key", null, 2),
  );
  assert.equal(selectWorkflowJsonPointerContent(source, "/missing/path"), undefined);
  assert.equal(selectWorkflowJsonPointerContent("not-json", "/derivation"), undefined);
});

test("artifact store catalogs all roles but exposes only canonical artifacts to scientific access by default", async () => {
  const workspacePath = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-artifact-role-store-"));
  try {
    const pack = buildWorkflowArtifactPack([
      {
        id: "authority",
        label: "Canonical authority",
        content: "canonical evidence",
        sourcePath: "autophysicist-output/session-role/stage/authority.json",
        required: true,
      },
      {
        id: "rendering",
        label: "Presentation rendering",
        content: "human presentation",
        sourcePath: "autophysicist-output/session-role/stage/authority.pdf",
      },
    ]);
    const registered = await registerWorkflowPromptArtifacts({
      workspacePath,
      sessionId: "session-role",
      stageLabel: "Role fixture",
      messages: [{ role: "user", content: pack.text }],
    });
    assert.ok(registered);
    assert.equal(registered.catalog.artifacts.length, 2);
    assert.equal(registered.currentArtifactIds.length, 1);
    assert.equal(
      registered.catalog.artifacts.find((entry) => entry.artifactClass === "presentation")?.label,
      "Presentation rendering",
    );

    const listed = await executeWorkflowArtifactAccessRequests({
      storeRoot: registered.storeRoot,
      catalog: registered.catalog,
      requests: [{ requestId: "list", operation: "list", reason: "List scientific inputs." }],
    });
    assert.deepEqual(listed[0]?.artifacts?.map((entry) => entry.artifactClass), ["canonical"]);

    const presentationId = registered.catalog.artifacts.find(
      (entry) => entry.artifactClass === "presentation",
    )?.id;
    assert.ok(presentationId);
    const denied = await executeWorkflowArtifactAccessRequests({
      storeRoot: registered.storeRoot,
      catalog: registered.catalog,
      requests: [{
        requestId: "read-presentation",
        operation: "read",
        artifactId: presentationId,
        reason: "Attempt a default scientific read.",
      }],
    });
    assert.equal(denied[0]?.status, "invalid_request");
    assert.match(denied[0]?.error ?? "", /classified as presentation/);
  } finally {
    await fs.rm(workspacePath, { recursive: true, force: true });
  }
});

test("only the byte-current revision of one active source path remains canonical", async () => {
  const workspacePath = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-artifact-revision-store-"));
  const sessionId = "session-revision";
  try {
    const outputRoot = path.join(workspacePath, "autophysicist-output", sessionId);
    const currentPath = path.join(outputRoot, "data-intake-validation", "data-intake-validation.json");
    await fs.mkdir(path.dirname(currentPath), { recursive: true });
    await fs.writeFile(currentPath, "{\"revision\":2}\n", "utf8");
    await fs.writeFile(
      path.join(outputRoot, "artifact-classification.json"),
      `${JSON.stringify({
        schemaVersion: "autophysicist-artifact-classification-v1",
        sessionId,
        entries: [{
          relativePath: "data-intake-validation/data-intake-validation.json",
          artifactClass: "canonical",
        }],
      })}\n`,
      "utf8",
    );

    const sourcePath = `autophysicist-output/${sessionId}/data-intake-validation/data-intake-validation.json`;
    await registerWorkflowPromptArtifacts({
      workspacePath,
      sessionId,
      stageLabel: "Old validation",
      messages: [{
        role: "user",
        content: buildWorkflowArtifactPack([{
          id: "old-validation",
          preserveId: true,
          label: "Old validation",
          sourcePath,
          content: "{\"revision\":1}\n",
          required: true,
        }]).text,
      }],
    });
    await registerWorkflowPromptArtifacts({
      workspacePath,
      sessionId,
      stageLabel: "Current validation",
      messages: [{
        role: "user",
        content: buildWorkflowArtifactPack([{
          id: "current-validation",
          preserveId: true,
          label: "Current validation",
          sourcePath,
          content: "{\"revision\":2}\n",
          required: true,
        }]).text,
      }],
    });

    const catalog = await readWorkflowArtifactCatalog(workspacePath, sessionId);
    assert.equal(catalog?.artifacts.find((entry) => entry.id === "old-validation")?.artifactClass, "history_debug");
    assert.equal(catalog?.artifacts.find((entry) => entry.id === "current-validation")?.artifactClass, "canonical");
    await assert.rejects(
      readWorkflowArtifactsByIds({ workspacePath, sessionId, artifactIds: ["old-validation"] }),
      /classified as history_debug/,
    );
    assert.equal(
      (await readWorkflowArtifactsByIds({
        workspacePath,
        sessionId,
        artifactIds: ["current-validation"],
      }))[0]?.content,
      "{\"revision\":2}\n",
    );
  } finally {
    await fs.rm(workspacePath, { recursive: true, force: true });
  }
});

test("a stale declared ID resolves only to the canonical revision of its exact source path", () => {
  const sharedPath = "autophysicist-output/session-1/data/data.json";
  const base = {
    label: "Data authority",
    sessionId: "session-1",
    stage: "Data Intake Validation",
    mediaType: "application/json",
    sourcePath: sharedPath,
    storedPath: "objects/example.txt",
    byteLength: 10,
    charCount: 10,
    lineCount: 1,
    estimatedTokens: 3,
    required: true,
    mode: "full",
    supersedes: [],
    contentAuthority: "upstream-artifact" as const,
  };
  const stale = {
    ...base,
    id: "stale-data",
    sha256: "a".repeat(64),
    artifactClass: "history_debug" as const,
    createdAt: "2026-01-01T00:00:00.000Z",
  };
  const current = {
    ...base,
    id: "current-data",
    sha256: "b".repeat(64),
    artifactClass: "canonical" as const,
    createdAt: "2026-01-02T00:00:00.000Z",
  };
  const unrelated = {
    ...base,
    id: "unrelated-data",
    sourcePath: "autophysicist-output/session-1/data/other.json",
    sha256: "c".repeat(64),
    artifactClass: "canonical" as const,
    createdAt: "2026-01-03T00:00:00.000Z",
  };
  const resolution = resolveCurrentWorkflowArtifactRevision({
    schemaVersion: "autophysicist-artifact-catalog-v1",
    sessionId: "session-1",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-03T00:00:00.000Z",
    artifacts: [stale, current, unrelated],
  }, stale);
  assert.equal(resolution.superseded, true);
  assert.equal(resolution.current.id, "current-data");
  assert.equal(resolution.current.sourcePath, sharedPath);
});

test("JSON selector views resolve stable array rows without local scientific interpretation", () => {
  const source = JSON.stringify({
    equations: [
      { id: "temperature", sourceExactTex: "T(z_h)" },
      { id: "density", sourceExactTex: "rho(z_h,mu)" },
      { id: "entropy", sourceExactTex: "s(z_h)" },
    ],
    parametersAndQuantities: [
      { id: "endpoint_temperature", valueOrExpression: "0.110" },
      { id: "endpoint_chemical_potential", valueOrExpression: "0.678" },
    ],
  });

  assert.deepEqual(
    JSON.parse(selectWorkflowJsonPointerContent(source, "/equations[id=density]") ?? "null"),
    { id: "density", sourceExactTex: "rho(z_h,mu)" },
  );
  assert.deepEqual(
    JSON.parse(
      selectWorkflowJsonPointerContent(
        source,
        "/parametersAndQuantities[id=endpoint_temperature|id=endpoint_chemical_potential]",
      ) ?? "null",
    ),
    [
      { id: "endpoint_temperature", valueOrExpression: "0.110" },
      { id: "endpoint_chemical_potential", valueOrExpression: "0.678" },
    ],
  );
  assert.equal(
    selectWorkflowJsonPointerContent(source, "/equations[id=missing]"),
    undefined,
  );
});

test("current-call catalog envelopes keep historical artifacts discoverable without preloading their metadata", async () => {
  const workspacePath = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-catalog-scope-"));
  try {
    await registerWorkflowPromptArtifacts({
      workspacePath,
      sessionId: "session-scope",
      stageLabel: "Historical Stage",
      messages: [{
        role: "user",
        content: buildWorkflowArtifactPack([{
          id: "historical-authority",
          label: "Historical authority",
          content: "historical exact content",
          stage: "Historical Stage",
        }]).text,
      }],
    });
    const current = await registerWorkflowPromptArtifacts({
      workspacePath,
      sessionId: "session-scope",
      stageLabel: "Current Stage",
      messages: [{
        role: "user",
        content: buildWorkflowArtifactPack([{
          id: "current-authority",
          label: "Current authority",
          content: "current exact content",
          stage: "Current Stage",
        }]).text,
      }],
    });
    assert.ok(current);

    const scoped = JSON.parse(buildWorkflowArtifactCatalogEnvelope({
      catalog: current.catalog,
      currentArtifactIds: current.currentArtifactIds,
      catalogPath: current.catalogPath,
    })) as {
      catalogScope: string;
      artifacts: Array<{ id: string }>;
      historicalCatalog: { artifactCount: number; discovery: string };
    };
    assert.equal(scoped.catalogScope, "current_call");
    assert.deepEqual(scoped.artifacts.map((entry: { id: string }) => entry.id), current.currentArtifactIds);
    assert.equal(scoped.historicalCatalog.artifactCount, 1);
    assert.match(scoped.historicalCatalog.discovery, /operation=list/);

    const complete = JSON.parse(buildWorkflowArtifactCatalogEnvelope({
      catalog: current.catalog,
      currentArtifactIds: current.currentArtifactIds,
      catalogPath: current.catalogPath,
      includeCompleteCatalog: true,
    })) as { catalogScope: string; artifacts: Array<{ id: string }> };
    assert.equal(complete.catalogScope, "complete_catalog");
    assert.equal(complete.artifacts.length, 2);
  } finally {
    await fs.rm(workspacePath, { recursive: true, force: true });
  }
});

test("artifact catalog updates are additive and deduplicate immutable object bodies", async () => {
  const workspacePath = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-artifact-catalog-"));
  try {
    for (const [id, content] of [["first", "alpha"], ["second", "beta"]] as const) {
      const pack = buildWorkflowArtifactPack([{ id, label: id, content, required: true }]);
      await registerWorkflowPromptArtifacts({
        workspacePath,
        sessionId: "session-2",
        stageLabel: "fixture",
        messages: [{ role: "user", content: pack.text }],
      });
    }
    const catalog = JSON.parse(
      await fs.readFile(
        path.join(workspacePath, "autophysicist-output", "session-2", "artifact-store", "catalog.json"),
        "utf8",
      ),
    ) as { artifacts: Array<{ id: string }> };
    assert.equal(catalog.artifacts.length, 2);
    assert.ok(catalog.artifacts.some((entry) => entry.id.startsWith("first-")));
    assert.ok(catalog.artifacts.some((entry) => entry.id.startsWith("second-")));
  } finally {
    await fs.rm(workspacePath, { recursive: true, force: true });
  }
});

test("stored artifact ids can be preserved and reloaded exactly for module-scoped code generation", async () => {
  const workspacePath = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-module-artifacts-"));
  try {
    const content = JSON.stringify({ status: "ready", equations: ["eq-a", "eq-b"] }, null, 2);
    const initialPack = buildWorkflowArtifactPack([{
      id: "module-authority",
      label: "Module authority",
      content,
      sourcePath: "authority.json",
      required: true,
    }]);
    const registered = await registerWorkflowPromptArtifacts({
      workspacePath,
      sessionId: "session-module",
      stageLabel: "Program Data Preparation",
      messages: [{ role: "user", content: initialPack.text }],
    });
    assert.ok(registered);
    const originalId = registered.catalog.artifacts[0]?.id;
    assert.ok(originalId);

    const loaded = await readWorkflowArtifactsByIds({
      workspacePath,
      sessionId: "session-module",
      artifactIds: [originalId, originalId],
    });
    assert.equal(loaded.length, 1);
    assert.equal(loaded[0]?.content, content);

    const modulePack = buildWorkflowArtifactPack([{
      id: originalId,
      preserveId: true,
      label: "Exact module authority",
      content: loaded[0]?.content,
      sourcePath: loaded[0]?.entry.sourcePath,
      required: true,
    }]);
    assert.equal(modulePack.artifacts[0]?.id, originalId);
    assert.match(modulePack.text, new RegExp(`id=${originalId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
  } finally {
    await fs.rm(workspacePath, { recursive: true, force: true });
  }
});

test("artifact access uses an API-authored rolling checkpoint without accumulating old exact result bodies", () => {
  const checkpoint = parseApiAuthoredArtifactReadCheckpoint({
    schemaVersion: "autophysicist-artifact-read-checkpoint-v1",
    targetStage: "Program Data Preparation",
    cumulativeFindings: [{ finding: "The complete formula ledger remains required." }],
    inspectedEvidence: [{ artifactId: "ledger-a", locator: { type: "json_pointer", value: "/equations" } }],
    unresolvedQuestions: ["Inspect the numeric input table next."],
    coverageProgress: { consideredArtifactIds: ["ledger-a"] },
  });
  assert.ok(checkpoint);

  const firstResults = [{
    requestId: "first-read",
    operation: "read" as const,
    status: "ok" as const,
    artifactId: "ledger-a",
    sha256: "ledger-sha",
    locator: { type: "all" as const },
    content: "FIRST_EXACT_BODY",
  }];
  const secondResults = [{
    requestId: "second-read",
    operation: "read" as const,
    status: "ok" as const,
    artifactId: "data-b",
    sha256: "data-sha",
    locator: { type: "all" as const },
    content: "SECOND_EXACT_BODY",
  }];
  const baseMessages = [
    { role: "system" as const, content: "planner contract" },
    { role: "user" as const, content: "artifact catalog" },
  ];
  const firstRound = buildRollingWorkflowArtifactAccessMessages({
    baseMessages,
    checkpoint,
    priorResultManifest: buildWorkflowArtifactAccessResultManifest(firstResults),
    latestResults: firstResults,
  });
  assert.match(JSON.stringify(firstRound), /FIRST_EXACT_BODY/);

  const cumulativeResults = deduplicateWorkflowArtifactAccessResults([
    ...firstResults,
    ...firstResults,
    ...secondResults,
  ]);
  assert.equal(cumulativeResults.length, 2);
  const secondRound = buildRollingWorkflowArtifactAccessMessages({
    baseMessages,
    checkpoint,
    priorResultManifest: buildWorkflowArtifactAccessResultManifest(cumulativeResults),
    latestResults: secondResults,
  });
  const serialized = JSON.stringify(secondRound);
  assert.doesNotMatch(serialized, /FIRST_EXACT_BODY/);
  assert.match(serialized, /SECOND_EXACT_BODY/);
  assert.match(serialized, /The complete formula ledger remains required/);
  assert.equal(secondRound.length, baseMessages.length + 1);
});

test("scientific state packs remain API-authored and require explicit artifact coverage", async () => {
  const workspacePath = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-state-pack-"));
  try {
    const state = parseApiAuthoredScientificStatePack({
      schemaVersion: "autophysicist-scientific-state-v1",
      targetStage: "Derivation Execution",
      researchTarget: { question: "Test the source relation." },
      activeClaims: [],
      equations: [],
      dataAssets: [],
      constraints: [],
      unresolvedIssues: [],
      requiredReads: [],
      coverage: {
        consideredArtifactIds: ["artifact-a"],
        deferredArtifacts: [{ artifactId: "artifact-b", reason: "Not used by this stage." }],
        requiredArtifactBlockers: [],
        conflicts: [],
      },
    });
    assert.ok(state);
    assert.deepEqual(findUncoveredScientificStateArtifacts(state, ["artifact-a", "artifact-b"]), []);
    assert.deepEqual(findUncoveredScientificStateArtifacts(state, ["artifact-a", "artifact-c"]), ["artifact-c"]);
    assert.deepEqual(findRequiredScientificStateArtifactAccessGaps(state, ["artifact-a"]), ["artifact-a"]);

    const stateWithRequiredRead = parseApiAuthoredScientificStatePack({
      ...state,
      requiredReads: [{
        requestId: "required-a",
        operation: "read",
        artifactId: "artifact-a",
        locator: { type: "all" },
        reason: "Exact authority required by the stage.",
      }],
    });
    assert.ok(stateWithRequiredRead);
    assert.deepEqual(findRequiredScientificStateArtifactAccessGaps(stateWithRequiredRead, ["artifact-a"]), []);

    const stateWithExplicitBlocker = parseApiAuthoredScientificStatePack({
      ...state,
      coverage: {
        ...state.coverage,
        requiredArtifactBlockers: [{
          artifactId: "artifact-a",
          reason: "The immutable object cannot be read.",
          stageImpact: "The stage must preserve an unresolved source-authority blocker.",
        }],
      },
    });
    assert.ok(stateWithExplicitBlocker);
    assert.deepEqual(findRequiredScientificStateArtifactAccessGaps(stateWithExplicitBlocker, ["artifact-a"]), []);

    const saved = await saveApiAuthoredScientificStatePack({
      workspacePath,
      sessionId: "session-3",
      targetStage: "Derivation Execution",
      stageContractSha256: "contract-v1",
      basedOnArtifactIds: ["artifact-a", "artifact-b"],
      state,
    });
    const latest = await loadLatestScientificStatePack(workspacePath, "session-3");
    assert.equal(latest?.packId, saved.pack.packId);
    assert.deepEqual(latest?.apiAuthoredState, state);
    assert.equal(isScientificStatePackCompatibleWithArtifacts(saved.pack, ["artifact-a", "artifact-b"]), true);
    assert.equal(
      isScientificStatePackCompatibleWithArtifacts(
        saved.pack,
        ["artifact-a", "artifact-b"],
        "contract-v1",
      ),
      true,
    );
    assert.equal(
      isScientificStatePackCompatibleWithArtifacts(
        saved.pack,
        ["artifact-a", "artifact-b"],
        "contract-v2",
      ),
      false,
    );
    assert.equal(isScientificStatePackCompatibleWithArtifacts(saved.pack, ["artifact-a"]), false);
    assert.equal(isScientificStatePackCompatibleWithArtifacts(saved.pack, ["artifact-a", "artifact-c"]), false);
    assert.equal(isScientificStatePackCompatibleWithArtifacts(saved.pack, []), false);

    const otherState = parseApiAuthoredScientificStatePack({
      ...state,
      targetStage: "Computation Review",
      researchTarget: { question: "Review a completed computation." },
    });
    assert.ok(otherState);
    const otherSaved = await saveApiAuthoredScientificStatePack({
      workspacePath,
      sessionId: "session-3",
      targetStage: "Computation Review",
      basedOnArtifactIds: ["artifact-a"],
      state: otherState,
    });
    assert.equal(
      (await loadLatestScientificStatePack(workspacePath, "session-3"))?.packId,
      otherSaved.pack.packId,
    );
    assert.equal(
      (await loadLatestScientificStatePack(workspacePath, "session-3", "Derivation Execution"))?.packId,
      saved.pack.packId,
    );
    assert.equal(
      await loadLatestScientificStatePack(workspacePath, "session-3", "Evidence Synthesis"),
      undefined,
    );
  } finally {
    await fs.rm(workspacePath, { recursive: true, force: true });
  }
});

const SELECTED_AUTHORITY_SENTINEL = "API_SELECTED_AUTHORITY_BODY";
const DEFERRED_AUTHORITY_SENTINEL = "DEFERRED_AUTHORITY_FULL_BODY_MUST_NOT_REACH_STAGE";

async function createDeferredHardExclusionFixture(name: string): Promise<{
  workspacePath: string;
  selectedArtifactId: string;
  deferredArtifactId: string;
  deferredReason: string;
  run: (adapter: ChatModelAdapter) => ReturnType<typeof prepareArtifactAccessContext>;
  readReadyContext: () => Promise<Record<string, unknown>>;
  writeReadyContext: (value: Record<string, unknown>) => Promise<void>;
}> {
  const workspacePath = await fs.mkdtemp(
    path.join(os.tmpdir(), `autophysicist-deferred-hard-exclusion-${name}-`),
  );
  const sessionId = `deferred-hard-exclusion-${name}`;
  const stageLabel = "Deferred Artifact Hard Exclusion Test";
  const selectedArtifactId = "selected-authority";
  const deferredArtifactId = "deferred-authority";
  const deferredReason = "The API judged this broad background unnecessary for the current stage.";
  const pack = buildWorkflowArtifactPack([
    {
      id: selectedArtifactId,
      label: "API-selected authority",
      content: JSON.stringify({ selected: SELECTED_AUTHORITY_SENTINEL }),
      sourcePath: "selected-authority.json",
      required: true,
      preserveId: true,
    },
    {
      id: deferredArtifactId,
      label: "API-deferred broad authority",
      content: JSON.stringify({ deferred: DEFERRED_AUTHORITY_SENTINEL }),
      sourcePath: "deferred-authority.json",
      required: false,
      preserveId: true,
    },
  ]);
  const messages: NormalizedModelMessage[] = [{ role: "user", content: pack.text }];
  const model: ModelConfig = {
    id: "deferred-hard-exclusion-model",
    label: "Deferred Hard Exclusion Model",
    provider: "openai-compatible",
    model: "deferred-hard-exclusion-model",
    baseUrl: "http://127.0.0.1:1",
    contextWindowTokens: 1_100_000,
    maxOutputTokens: 20_000,
  };
  let invocation = 0;
  const runsRoot = path.join(
    workspacePath,
    "autophysicist-output",
    sessionId,
    "artifact-store",
    "runs",
  );
  const readyContextPath = async (): Promise<string> => {
    const runDirectories = await fs.readdir(runsRoot);
    assert.equal(runDirectories.length, 1, "the fixture must create one semantic-cache run");
    return path.join(runsRoot, runDirectories[0]!, "ready-context.json");
  };

  return {
    workspacePath,
    selectedArtifactId,
    deferredArtifactId,
    deferredReason,
    run: (adapter) => {
      invocation += 1;
      return prepareArtifactAccessContext({
        adapter,
        model,
        stageLabel,
        messages,
        auditDirectory: path.join(workspacePath, `audit-${invocation}`),
        auditOptions: {
          stageLabel,
          sessionId,
          workspacePath,
        },
        // A generous window used to trigger local budget promotion of every deferred artifact.
        inputBudgetTokens: 1_000_000,
        activatePlanning: true,
      });
    },
    readReadyContext: async () =>
      JSON.parse(await fs.readFile(await readyContextPath(), "utf8")) as Record<string, unknown>,
    writeReadyContext: async (value) => {
      await fs.writeFile(await readyContextPath(), `${JSON.stringify(value, null, 2)}\n`, "utf8");
    },
  };
}

function readyWithOneSelectedAndOneDeferred(options: {
  selectedArtifactId: string;
  deferredArtifactId: string;
  deferredReason: string;
}): string {
  return JSON.stringify({
    action: "ready",
    scientificStatePack: {
      schemaVersion: "autophysicist-scientific-state-v1",
      targetStage: "Deferred Artifact Hard Exclusion Test",
      researchTarget: { question: "Use only the API-selected exact authority." },
      activeClaims: [],
      equations: [],
      dataAssets: [],
      constraints: [],
      unresolvedIssues: [],
      requiredReads: [{
        requestId: "final-read-selected",
        operation: "read",
        artifactId: options.selectedArtifactId,
        locator: { type: "all" },
        reason: "The API selected this exact authority for the final stage call.",
      }],
      coverage: {
        consideredArtifactIds: [options.selectedArtifactId],
        deferredArtifacts: [{
          artifactId: options.deferredArtifactId,
          reason: options.deferredReason,
        }],
        requiredArtifactBlockers: [],
        conflicts: [],
      },
    },
  });
}

test("artifact-access honors API deferredArtifacts even when the input window is generous", async () => {
  const fixture = await createDeferredHardExclusionFixture("fresh");
  try {
    let plannerCalls = 0;
    const adapter: ChatModelAdapter = {
      complete: async () => {
        plannerCalls += 1;
        return readyWithOneSelectedAndOneDeferred(fixture);
      },
    };
    const prepared = await fixture.run(adapter);
    assert.equal(plannerCalls, 1);
    assert.ok(prepared?.messages);
    const finalContext = prepared.messages.map((message) => message.content).join("\n");
    assert.match(finalContext, new RegExp(SELECTED_AUTHORITY_SENTINEL));
    assert.doesNotMatch(finalContext, new RegExp(DEFERRED_AUTHORITY_SENTINEL));
    assert.match(finalContext, new RegExp(fixture.deferredArtifactId));
    assert.match(finalContext, new RegExp(fixture.deferredReason));

    const ready = await fixture.readReadyContext();
    assert.equal(Object.hasOwn(ready, "budgetPromotedRetrievals"), false);
    assert.equal(Object.hasOwn(ready, "budgetPromotedArtifacts"), false);
    assert.deepEqual(
      (ready.retrievals as Array<{ artifactId?: string }>).map((entry) => entry.artifactId),
      [fixture.selectedArtifactId],
    );
  } finally {
    await fs.rm(fixture.workspacePath, { recursive: true, force: true });
  }
});

test("artifact-access cache reuse ignores legacy budget-promoted deferred content", async () => {
  const fixture = await createDeferredHardExclusionFixture("legacy-cache");
  try {
    const firstAdapter: ChatModelAdapter = {
      complete: async () => readyWithOneSelectedAndOneDeferred(fixture),
    };
    const first = await fixture.run(firstAdapter);
    assert.ok(first?.messages);

    const legacyReady = await fixture.readReadyContext();
    legacyReady.budgetPromotedRetrievals = [{
      requestId: `budget-promoted-read-${fixture.deferredArtifactId}`,
      operation: "read",
      status: "ok",
      artifactId: fixture.deferredArtifactId,
      locator: { type: "all" },
      content: DEFERRED_AUTHORITY_SENTINEL,
    }];
    legacyReady.budgetPromotedArtifacts = [{
      artifactId: fixture.deferredArtifactId,
      outcome: "promoted",
    }];
    await fixture.writeReadyContext(legacyReady);

    let unexpectedPlannerCalls = 0;
    const cacheOnlyAdapter: ChatModelAdapter = {
      complete: async () => {
        unexpectedPlannerCalls += 1;
        throw new Error("a complete ready context should have been reused");
      },
    };
    const reused = await fixture.run(cacheOnlyAdapter);
    assert.equal(unexpectedPlannerCalls, 0);
    assert.ok(reused?.messages);
    const finalContext = reused.messages.map((message) => message.content).join("\n");
    assert.match(finalContext, new RegExp(SELECTED_AUTHORITY_SENTINEL));
    assert.doesNotMatch(finalContext, new RegExp(DEFERRED_AUTHORITY_SENTINEL));
    assert.match(finalContext, new RegExp(fixture.deferredReason));
  } finally {
    await fs.rm(fixture.workspacePath, { recursive: true, force: true });
  }
});

test("registerWorkflowArtifactObjects stores a complete body by hash and merges its catalog entry", async () => {
  const workspacePath = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-artifact-objects-"));
  try {
    const content = "alpha\nbeta\ngamma\n".repeat(500);
    const registered = await registerWorkflowArtifactObjects({
      workspacePath,
      sessionId: "session-objects",
      stageLabel: "Data Intake Validation",
      artifacts: [{
        id: "acquired-text-1-abc",
        label: "Acquired payload text representation 1",
        content,
        sourcePath: "raw/text_representations/one.txt",
        required: true,
      }],
    });
    assert.ok(registered);
    assert.equal(registered.entries.length, 1);
    const entry = registered.entries[0];
    assert.equal(entry.id, "acquired-text-1-abc");
    assert.equal(entry.charCount, content.length);
    assert.equal(entry.required, true);
    assert.equal(entry.mode, "full");
    assert.equal(entry.stage, "Data Intake Validation");
    assert.equal(entry.mediaType, "text/plain");
    assert.equal(entry.contentAuthority, "upstream-artifact");
    const stored = await fs.readFile(path.join(path.dirname(registered.catalogPath), entry.storedPath), "utf8");
    assert.equal(stored, content);
    const catalog = await readWorkflowArtifactCatalog(workspacePath, "session-objects");
    assert.ok(catalog?.artifacts.some((artifact) => artifact.id === "acquired-text-1-abc" && artifact.sha256 === entry.sha256));
    // Re-registering the same bytes is idempotent; an empty body is ignored.
    const again = await registerWorkflowArtifactObjects({
      workspacePath,
      sessionId: "session-objects",
      stageLabel: "Derivation Plan",
      artifacts: [
        { id: "acquired-text-1-abc", label: "same body", content },
        { id: "empty-body", label: "empty", content: "" },
      ],
    });
    assert.equal(again?.entries.length, 1);
    const after = await readWorkflowArtifactCatalog(workspacePath, "session-objects");
    assert.equal(after?.artifacts.filter((artifact) => artifact.id === "acquired-text-1-abc").length, 1);
    assert.equal(
      await registerWorkflowArtifactObjects({ workspacePath, sessionId: "session-objects", stageLabel: "x", artifacts: [] }),
      undefined,
    );
  } finally {
    await fs.rm(workspacePath, { recursive: true, force: true });
  }
});
