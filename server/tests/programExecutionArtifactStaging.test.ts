import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import {
  collectProgramExecutionRequiredBindings,
  discoverProgramExecutionManifestDependencies,
  resolveProgramExecutionArtifact,
  stageProgramExecutionArtifact,
} from "../src/services/programExecutionArtifactStaging.js";
import { stageProgramExecutionSelectorViews } from "../src/services/orchestrator.js";

// Post-M8 sweep review (M8-12, lightweight flow): each run of this file left eight temporary directories in the system
// temporary directory. They are removed once the file's tests have ended; what the tests do and assert is unchanged.
const temporaryRoots: string[] = [];
async function temporaryRoot(prefix: string): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  temporaryRoots.push(root);
  return root;
}
after(async () => {
  await Promise.all(temporaryRoots.map(root => fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })));
});

test("stages every API-authorized execution dependency without first-N or required-only loss", () => {
  const shared = {
    artifactId: "data-a",
    sourcePath: "session/data-a.json",
    sha256: "a".repeat(64),
  };
  const smokeOnly = {
    data_need_id: "D2",
    artifactId: "novelty-authority",
    sourcePath: "session/novelty.json",
    sha256: "b".repeat(64),
  };
  const mustReadOnly = {
    artifactId: "program-authority",
    sourcePath: "session/program-authority.json",
    sha256: "c".repeat(64),
  };
  const mayReadOnly = {
    artifactId: "protected-heldout-input",
    sourcePath: "session/heldout.json",
    sha256: "d".repeat(64),
  };
  const bindings = collectProgramExecutionRequiredBindings({
    dataBindingManifest: { required_inputs: [shared] },
    codeGenerationHandoff: {
      materialization_smoke_tests: [shared, smokeOnly],
      must_read: [mustReadOnly],
      may_read: [mayReadOnly],
    },
  });

  assert.deepEqual(bindings, [
    { artifactId: "data-a", declaredPath: "session/data-a.json", expectedSha256: "a".repeat(64) },
    { artifactId: "novelty-authority", declaredPath: "session/novelty.json", expectedSha256: "b".repeat(64) },
    {
      artifactId: "program-authority",
      declaredPath: "session/program-authority.json",
      expectedSha256: "c".repeat(64),
    },
    {
      artifactId: "protected-heldout-input",
      declaredPath: "session/heldout.json",
      expectedSha256: "d".repeat(64),
    },
  ]);
});

test("rejects conflicting API-authored execution bindings for one artifact identity", () => {
  assert.throws(
    () => collectProgramExecutionRequiredBindings({
      dataBindingManifest: {
        required_inputs: [{
          artifactId: "shared",
          sourcePath: "session/a.json",
          sha256: "a".repeat(64),
        }],
      },
      codeGenerationHandoff: {
        materialization_smoke_tests: [{
          artifactId: "shared",
          sourcePath: "session/b.json",
          sha256: "b".repeat(64),
        }],
      },
    }),
    /Conflicting execution bindings/,
  );
});

function sha256Text(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function sha256Bytes(value: Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}

async function writeStoredArtifact(options: {
  workspace: string;
  sessionId: string;
  artifactId: string;
  sourcePath: string;
  content: string;
}): Promise<void> {
  const storeRoot = path.join(options.workspace, "autophysicist-output", options.sessionId, "artifact-store");
  const objectRelativePath = `objects/${options.artifactId}.txt`;
  await fs.mkdir(path.join(storeRoot, "objects"), { recursive: true });
  await fs.writeFile(path.join(storeRoot, objectRelativePath), options.content, "utf8");
  const now = new Date().toISOString();
  await fs.writeFile(path.join(storeRoot, "catalog.json"), JSON.stringify({
    schemaVersion: "autophysicist-artifact-catalog-v1",
    sessionId: options.sessionId,
    createdAt: now,
    updatedAt: now,
    artifacts: [{
      id: options.artifactId,
      label: options.artifactId,
      sessionId: options.sessionId,
      stage: "test",
      mediaType: "application/json",
      sourcePath: options.sourcePath,
      storedPath: objectRelativePath,
      sha256: sha256Text(options.content),
      byteLength: Buffer.byteLength(options.content),
      charCount: options.content.length,
      lineCount: 1,
      estimatedTokens: 1,
      required: true,
      mode: "full",
      supersedes: [],
      createdAt: now,
      contentAuthority: "upstream-artifact",
    }],
  }, null, 2), "utf8");
}

test("stages an immutable historical revision without overwriting the current mutable path", async () => {
  const root = await temporaryRoot("ap-stage-");
  const workspace = path.join(root, "workspace");
  const validation = path.join(root, "validation");
  const sessionId = "session-1";
  const declaredPath = `autophysicist-output/${sessionId}/program-data-preparation/data_binding_manifest.json`;
  const historical = '{"revision":"historical"}\n';
  const current = '{"revision":"current"}\n';
  await writeStoredArtifact({
    workspace,
    sessionId,
    artifactId: "historical-binding",
    sourcePath: declaredPath,
    content: historical,
  });
  const currentPath = path.join(validation, ...declaredPath.split("/"));
  await fs.mkdir(path.dirname(currentPath), { recursive: true });
  await fs.writeFile(currentPath, current, "utf8");

  const resolved = await resolveProgramExecutionArtifact({
    workspaceRoot: workspace,
    sessionId,
    artifactId: "historical-binding",
    declaredPath,
    expectedSha256: sha256Text(historical),
  });
  const staged = await stageProgramExecutionArtifact({ validationDirectory: validation, resolved });

  assert.equal(staged.authority, "artifact-store");
  assert.equal(staged.declaredPathStatus, "preserved_conflicting_current");
  assert.equal(await fs.readFile(currentPath, "utf8"), current);
  assert.equal(
    await fs.readFile(path.join(validation, ...staged.immutableRelativePath.split("/")), "utf8"),
    historical,
  );
});

test("falls back to an exact workspace path when the Artifact Store object is unavailable", async () => {
  const root = await temporaryRoot("ap-stage-fallback-");
  const workspace = path.join(root, "workspace");
  const validation = path.join(root, "validation");
  const sessionId = "session-2";
  const declaredPath = `autophysicist-output/${sessionId}/data/input.csv`;
  const content = "quantity,value\na,1\n";
  const workspacePath = path.join(workspace, ...declaredPath.split("/"));
  await fs.mkdir(path.dirname(workspacePath), { recursive: true });
  await fs.writeFile(workspacePath, content, "utf8");

  const resolved = await resolveProgramExecutionArtifact({
    workspaceRoot: workspace,
    sessionId,
    artifactId: "legacy-input",
    declaredPath,
    expectedSha256: sha256Text(content),
  });
  const staged = await stageProgramExecutionArtifact({ validationDirectory: validation, resolved });

  assert.equal(staged.authority, "workspace-path");
  assert.equal(staged.declaredPathStatus, "written");
  assert.equal(await fs.readFile(path.join(validation, ...declaredPath.split("/")), "utf8"), content);
});

test("stages an Artifact Store binding with a missing mutable path under a safe synthetic path", async () => {
  const root = await temporaryRoot("ap-stage-store-only-");
  const workspace = path.join(root, "workspace");
  const validation = path.join(root, "validation");
  const sessionId = "session-store-only";
  const artifactId = "source-package";
  const content = "complete immutable source package";
  await writeStoredArtifact({
    workspace,
    sessionId,
    artifactId,
    sourcePath: `artifact-store://${artifactId}`,
    content,
  });

  const resolved = await resolveProgramExecutionArtifact({
    workspaceRoot: workspace,
    sessionId,
    artifactId,
    declaredPath: ".",
    expectedSha256: sha256Text(content),
  });
  const staged = await stageProgramExecutionArtifact({ validationDirectory: validation, resolved });

  assert.equal(staged.authority, "artifact-store");
  assert.match(staged.declaredRelativePath, /^\.autophysicist-artifacts\/inputs\/source-package-/);
  assert.equal(staged.declaredPathStatus, "written");
  assert.equal(
    await fs.readFile(
      path.join(validation, ...staged.declaredRelativePath.split("/")),
      "utf8",
    ),
    content,
  );
});

test("stages raw binary bytes rather than the prompt-only attachment descriptor", async () => {
  const root = await temporaryRoot("ap-stage-binary-");
  const workspace = path.join(root, "workspace");
  const validation = path.join(root, "validation");
  const sessionId = "session-binary";
  const artifactId = "binary-waveform";
  const declaredPath = `${sessionId}/data/waveform.h5`;
  const rawBytes = Buffer.concat([
    Buffer.from([0x89, 0x48, 0x44, 0x46, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.from("test-binary-payload", "utf8"),
  ]);
  const rawSha256 = sha256Bytes(rawBytes);
  const descriptor = [
    "[BINARY ATTACHMENT METADATA ONLY; RAW BYTES OMITTED FROM MODEL CONTEXT]",
    "File name: waveform.h5",
    `Byte size: ${rawBytes.length}`,
    `SHA-256: ${rawSha256}`,
    "The attachment remains available at the recorded path.",
  ].join("\n");
  const rawPath = path.join(
    workspace,
    "autophysicist-output",
    ...declaredPath.split("/"),
  );
  await fs.mkdir(path.dirname(rawPath), { recursive: true });
  await fs.writeFile(rawPath, rawBytes);
  await writeStoredArtifact({
    workspace,
    sessionId,
    artifactId,
    sourcePath: `artifact-store://${artifactId}`,
    content: descriptor,
  });

  const resolved = await resolveProgramExecutionArtifact({
    workspaceRoot: workspace,
    sessionId,
    artifactId,
    declaredPath,
    expectedSha256: sha256Text(descriptor),
  });
  const staged = await stageProgramExecutionArtifact({
    validationDirectory: validation,
    resolved,
  });

  assert.equal(staged.authority, "workspace-binary-source");
  assert.equal(staged.expectedSha256, rawSha256);
  assert.equal(staged.descriptorSha256, sha256Text(descriptor));
  assert.deepEqual(
    await fs.readFile(
      path.join(validation, ...staged.immutableRelativePath.split("/")),
    ),
    rawBytes,
  );
  assert.deepEqual(
    await fs.readFile(path.join(validation, ...declaredPath.split("/"))),
    rawBytes,
  );
});

test("rejects unsafe paths even when an Artifact Store object exists", async () => {
  const root = await temporaryRoot("ap-stage-unsafe-");
  const workspace = path.join(root, "workspace");
  const sessionId = "session-3";
  const content = "exact";
  await writeStoredArtifact({
    workspace,
    sessionId,
    artifactId: "unsafe-input",
    sourcePath: "../outside.json",
    content,
  });

  await assert.rejects(
    resolveProgramExecutionArtifact({
      workspaceRoot: workspace,
      sessionId,
      artifactId: "unsafe-input",
      declaredPath: "../outside.json",
      expectedSha256: sha256Text(content),
    }),
    /Unsafe program input path/,
  );
});

test("expands every exact path and hash in an API-authored materialization companion manifest", () => {
  const manifest = {
    schemaVersion: "autophysicist-materialization-companion-manifest-v1",
    records: [
      {
        payloadPath: "session/data/input-a.h5",
        payloadSha256: "a".repeat(64),
        companionPath: "session/data/input-a.json",
        companionSha256: "b".repeat(64),
      },
      {
        payloadPath: "session/data/input-b.h5",
        payloadSha256: "c".repeat(64),
        companionPath: "session/data/input-b.json",
        companionSha256: "d".repeat(64),
      },
    ],
  };
  const dependencies = discoverProgramExecutionManifestDependencies({
    artifactId: "companion-manifest",
    bytes: Buffer.from(`\uFEFF${JSON.stringify(manifest)}`, "utf8"),
  });

  assert.equal(dependencies.length, 4);
  assert.deepEqual(
    dependencies.map((entry) => entry.declaredPath).sort(),
    [
      "session/data/input-a.h5",
      "session/data/input-a.json",
      "session/data/input-b.h5",
      "session/data/input-b.json",
    ],
  );
  assert.ok(dependencies.every((entry) => entry.sourceManifestArtifactId === "companion-manifest"));
  assert.ok(dependencies.every((entry) => entry.sourcePointer.startsWith("/records/")));
});

test("does not infer nested files from an unrelated JSON artifact", () => {
  const dependencies = discoverProgramExecutionManifestDependencies({
    artifactId: "ordinary-authority",
    bytes: Buffer.from(JSON.stringify({
      schemaVersion: "ordinary-scientific-record-v1",
      resultPath: "results/value.json",
      resultSha256: "e".repeat(64),
    }), "utf8"),
  });
  assert.deepEqual(dependencies, []);
});

async function prepareSelectorViewFixture(options: {
  suffix: string;
  manifest: Record<string, unknown>;
  sourceContent: string;
}): Promise<{
  sessionOutputDirectory: string;
  validationDirectory: string;
}> {
  const root = await temporaryRoot(`ap-selector-${options.suffix}-`);
  const workspace = path.join(root, "workspace");
  const validationDirectory = path.join(root, "validation");
  const sessionId = `session-${options.suffix}`;
  const sessionOutputDirectory = path.join(workspace, "autophysicist-output", sessionId);
  const preparationDirectory = path.join(sessionOutputDirectory, "program-data-preparation");
  const sourcePath = `autophysicist-output/${sessionId}/authority/source.json`;
  const sourceFilePath = path.join(workspace, ...sourcePath.split("/"));
  await fs.mkdir(path.dirname(sourceFilePath), { recursive: true });
  await fs.mkdir(preparationDirectory, { recursive: true });
  await fs.mkdir(validationDirectory, { recursive: true });
  await fs.writeFile(sourceFilePath, options.sourceContent, "utf8");
  await fs.writeFile(
    path.join(preparationDirectory, "code_generation_handoff.json"),
    `${JSON.stringify({ must_read: [] }, null, 2)}\n`,
    "utf8",
  );
  await fs.writeFile(
    path.join(preparationDirectory, "data_binding_manifest.json"),
    `${JSON.stringify({
      required_inputs: [],
      formula_bindings: [],
      numeric_bindings: [],
      semantic_bindings: [],
      ...options.manifest,
    }, null, 2)}\n`,
    "utf8",
  );
  return { sessionOutputDirectory, validationDirectory };
}

test("retains an immutable parent and unresolved receipt for a missing descriptive semantic selector", async () => {
  const artifactId = "semantic-authority";
  const sourceContent = `${JSON.stringify({
    claimEvidenceBoundary: { allowed: ["C-SOURCE-REGRESSION"] },
  }, null, 2)}\n`;
  const sha256 = sha256Text(sourceContent);
  const fixture = await prepareSelectorViewFixture({
    suffix: "semantic",
    sourceContent,
    manifest: {
      semantic_bindings: [
        {
          artifactId,
          sha256,
          sourcePath: `autophysicist-output/session-semantic/authority/source.json`,
          binding_type: "categorical",
          table_selector: "/claimEvidenceBoundary/allowed/0",
          semantic_key: "C-SOURCE-REGRESSION",
          value: "authorized_internal_diagnostic",
          api_instruction_to_code: "Preserve the exact allowed claim boundary.",
        },
        {
          artifactId,
          sha256,
          sourcePath: `autophysicist-output/session-semantic/authority/source.json`,
          binding_type: "categorical",
          table_selector: "/scientificStatePack/constraints/RUN-DISPOSITION",
          semantic_key: "RUN-DISPOSITION",
          value: "binding_required",
          api_instruction_to_code: "Keep the run diagnostic-only.",
        },
      ],
    },
  });

  await stageProgramExecutionSelectorViews(
    fixture.sessionOutputDirectory,
    fixture.validationDirectory,
  );

  const receipt = JSON.parse(await fs.readFile(
    path.join(fixture.validationDirectory, "code-generation-selector-bindings.json"),
    "utf8",
  )) as { bindings: Array<Record<string, unknown>> };
  assert.equal(receipt.bindings.length, 2);
  const resolved = receipt.bindings.find(
    (entry) => entry.selector === "/claimEvidenceBoundary/allowed/0",
  );
  assert.equal(resolved?.status, "resolved");
  assert.equal(typeof resolved?.selectedPath, "string");

  const unresolved = receipt.bindings.find((entry) => entry.semanticKey === "RUN-DISPOSITION");
  assert.equal(unresolved?.selectorKind, "api_descriptive");
  assert.equal(unresolved?.status, "unresolved_descriptive_selector_bound_to_immutable_parent");
  assert.equal(unresolved?.selectedArtifactId, null);
  assert.equal(unresolved?.selectedPath, null);
  assert.equal(unresolved?.selectedSha256, null);
  assert.equal(unresolved?.apiDeclaredValue, "binding_required");
  assert.equal(unresolved?.apiInstruction, "Keep the run diagnostic-only.");
  assert.equal(unresolved?.immutableParentSha256, sha256);
  const immutableParentPath = String(unresolved?.immutableParentPath ?? "");
  assert.ok(immutableParentPath.startsWith(".autophysicist-artifacts/sources/"));
  assert.equal(
    await fs.readFile(path.join(fixture.validationDirectory, ...immutableParentPath.split("/")), "utf8"),
    sourceContent,
  );
});

test("continues to reject missing exact formula and numeric selectors", async () => {
  const sourceContent = `${JSON.stringify({
    equations: [{ id: "EQ-1" }],
    parametersAndQuantities: [{ symbol: "a", value: "1" }],
  }, null, 2)}\n`;
  const sha256 = sha256Text(sourceContent);
  for (const binding of [
    {
      suffix: "formula",
      key: "formula_bindings",
      entry: { formula_id: "formula", row_selector: "/missing/equations" },
    },
    {
      suffix: "numeric",
      key: "numeric_bindings",
      entry: { binding_type: "numeric_scalar", table_selector: "/missing/parameter" },
    },
  ] as const) {
    const artifactId = `${binding.suffix}-authority`;
    const sourcePath = `autophysicist-output/session-${binding.suffix}/authority/source.json`;
    const fixture = await prepareSelectorViewFixture({
      suffix: binding.suffix,
      sourceContent,
      manifest: {
        [binding.key]: [{
          artifactId,
          sha256,
          sourcePath,
          ...binding.entry,
        }],
      },
    });

    await assert.rejects(
      stageProgramExecutionSelectorViews(
        fixture.sessionOutputDirectory,
        fixture.validationDirectory,
      ),
      /API-authored JSON selector .* did not resolve/,
    );
  }
});

test("collects a path-less Artifact Store binding by identity and still rejects a missing SHA-256", () => {
  const bindings = collectProgramExecutionRequiredBindings({
    dataBindingManifest: { required_inputs: [] },
    codeGenerationHandoff: {
      materialization_smoke_tests: [],
      must_read: [],
      may_read: [{ artifactId: "embedded-transport-artifact", sha256: "e".repeat(64) }],
    },
  });
  assert.deepEqual(bindings, [
    { artifactId: "embedded-transport-artifact", declaredPath: "", expectedSha256: "e".repeat(64) },
  ]);
  assert.throws(
    () => collectProgramExecutionRequiredBindings({
      dataBindingManifest: { required_inputs: [] },
      codeGenerationHandoff: { may_read: [{ artifactId: "embedded-transport-artifact", sourcePath: "session/x.json" }] },
    }),
    /must provide artifactId and an exact SHA-256/,
  );
});
