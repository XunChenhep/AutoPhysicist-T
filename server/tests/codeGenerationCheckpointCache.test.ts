import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  CODE_GENERATION_CHECKPOINT_CACHE_DIRECTORY_NAME,
  CODE_GENERATION_CHECKPOINT_CACHE_INDEX_FILE_NAME,
  CODE_GENERATION_CHECKPOINT_CACHE_SCHEMA_VERSION,
  CODE_GENERATION_CHECKPOINT_REUSE_ENV,
  appendCodeGenerationRejectedSidecar,
  buildCodeGenerationIntegrationReviewRepairGuidance,
  buildCodeGenerationManifestRepairGuidance,
  buildCodeGenerationMechanicalRepairMessage,
  integrationReviewRejectedSidecarFileName,
  isCodeGenerationCheckpointReuseEnabled,
  parseCodeGenerationClosureIssueLines,
  persistCodeGenerationCheckpointCache,
  resolveCodeGenerationCheckpointCacheRoot,
  restoreCodeGenerationCheckpointCache,
  summarizeCodeGenerationUnresolvedIssueCounts,
} from "../src/services/workflow/codeGenerationCheckpointCache.js";

const FINGERPRINT = "a".repeat(40) + "b".repeat(24);

async function write(filePath: string, content: string): Promise<void> {
  await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
  await fs.promises.writeFile(filePath, content, "utf8");
}

test("checkpoint cache root is the dot-prefixed program directory keyed by the fingerprint prefix", () => {
  const root = resolveCodeGenerationCheckpointCacheRoot(path.join("ws", "out", "s1"), FINGERPRINT);
  assert.equal(
    root,
    path.join("ws", "out", "s1", "program", CODE_GENERATION_CHECKPOINT_CACHE_DIRECTORY_NAME, FINGERPRINT.slice(0, 24)),
  );
  assert.ok(CODE_GENERATION_CHECKPOINT_CACHE_DIRECTORY_NAME.startsWith("."));
  assert.equal(integrationReviewRejectedSidecarFileName(2), "integration-review-002.rejected.json");
  assert.equal(isCodeGenerationCheckpointReuseEnabled({}), true);
  assert.equal(isCodeGenerationCheckpointReuseEnabled({ [CODE_GENERATION_CHECKPOINT_REUSE_ENV]: "1" }), true);
  assert.equal(isCodeGenerationCheckpointReuseEnabled({ [CODE_GENERATION_CHECKPOINT_REUSE_ENV]: "0" }), false);
  assert.equal(isCodeGenerationCheckpointReuseEnabled({ [CODE_GENERATION_CHECKPOINT_REUSE_ENV]: " 0 " }), false);
});

test("restore is gated by the off switch, a present pending checkpoint, and the exact input fingerprint, and never overwrites pending files", async (t) => {
  const workspacePath = await fs.promises.mkdtemp(path.join(os.tmpdir(), "autophysicist-cg-cache-"));
  t.after(async () => fs.promises.rm(workspacePath, { recursive: true, force: true }));
  const canonical = path.join(workspacePath, "autophysicist-output", "s1");
  const cacheRoot = resolveCodeGenerationCheckpointCacheRoot(canonical, FINGERPRINT);
  const pendingA = path.join(canonical, ".pending-a", "program", "code-generation");

  assert.deepEqual(
    await restoreCodeGenerationCheckpointCache({ cacheRoot, checkpointRoot: pendingA, inputFingerprint: FINGERPRINT }),
    { restored: false, fileCount: 0, reason: "no_cache" },
  );
  assert.equal(
    (await persistCodeGenerationCheckpointCache({
      checkpointRoot: pendingA,
      cacheRoot,
      inputFingerprint: FINGERPRINT,
      sessionId: "s1",
    })).reason,
    "no_checkpoints",
  );

  await write(path.join(pendingA, "package-manifest.json"), "manifest-a");
  await write(path.join(pendingA, "packages", "p1", "whole-package.json"), "package-a");
  await write(path.join(pendingA, "package-manifest-revision-required.json"), "rejection-a");
  const persisted = await persistCodeGenerationCheckpointCache({
    checkpointRoot: pendingA,
    cacheRoot,
    inputFingerprint: FINGERPRINT,
    sessionId: "s1",
  });
  assert.deepEqual(persisted, { persisted: true, fileCount: 3, reason: "persisted" });
  const index = JSON.parse(
    await fs.promises.readFile(path.join(cacheRoot, CODE_GENERATION_CHECKPOINT_CACHE_INDEX_FILE_NAME), "utf8"),
  ) as Record<string, unknown>;
  assert.equal(index.schemaVersion, CODE_GENERATION_CHECKPOINT_CACHE_SCHEMA_VERSION);
  assert.equal(index.inputFingerprint, FINGERPRINT);
  assert.equal(index.sessionId, "s1");
  assert.equal(index.fileCount, 3);

  // A pending root that already carries a manifest checkpoint is left alone.
  assert.equal(
    (await restoreCodeGenerationCheckpointCache({ cacheRoot, checkpointRoot: pendingA, inputFingerprint: FINGERPRINT })).reason,
    "pending_checkpoint_present",
  );

  // A fresh pending root receives the cache; a pre-existing pending file is never overwritten
  // and the cache index itself does not travel.
  const pendingB = path.join(canonical, ".pending-b", "program", "code-generation");
  await write(path.join(pendingB, "packages", "p1", "whole-package.json"), "package-b-local");
  const restored = await restoreCodeGenerationCheckpointCache({
    cacheRoot,
    checkpointRoot: pendingB,
    inputFingerprint: FINGERPRINT,
  });
  assert.deepEqual(restored, { restored: true, fileCount: 3, reason: "restored" });
  assert.equal(await fs.promises.readFile(path.join(pendingB, "package-manifest.json"), "utf8"), "manifest-a");
  assert.equal(await fs.promises.readFile(path.join(pendingB, "package-manifest-revision-required.json"), "utf8"), "rejection-a");
  assert.equal(await fs.promises.readFile(path.join(pendingB, "packages", "p1", "whole-package.json"), "utf8"), "package-b-local");
  assert.equal(fs.existsSync(path.join(pendingB, CODE_GENERATION_CHECKPOINT_CACHE_INDEX_FILE_NAME)), false);

  // The directory name is only a prefix: the index must name the same full fingerprint.
  const pendingC = path.join(canonical, ".pending-c", "program", "code-generation");
  assert.equal(
    (await restoreCodeGenerationCheckpointCache({
      cacheRoot,
      checkpointRoot: pendingC,
      inputFingerprint: `${FINGERPRINT.slice(0, 24)}${"c".repeat(40)}`,
    })).reason,
    "cache_index_mismatch",
  );
  assert.equal(fs.existsSync(pendingC), false);

  // The off switch disables both directions.
  const off = { [CODE_GENERATION_CHECKPOINT_REUSE_ENV]: "0" };
  assert.equal(
    (await restoreCodeGenerationCheckpointCache({ cacheRoot, checkpointRoot: pendingC, inputFingerprint: FINGERPRINT, env: off })).reason,
    "reuse_disabled",
  );
  assert.equal(
    (await persistCodeGenerationCheckpointCache({
      checkpointRoot: pendingA,
      cacheRoot,
      inputFingerprint: FINGERPRINT,
      sessionId: "s1",
      env: off,
    })).reason,
    "reuse_disabled",
  );
});

test("closure issue lines, unresolved counts, guidance, and the repair message are engine-mechanical", () => {
  assert.deepEqual(
    parseCodeGenerationClosureIssueLines("Label does not close:\n- first defect\n- second defect\n- first defect"),
    ["first defect", "second defect"],
  );
  assert.deepEqual(parseCodeGenerationClosureIssueLines("single sentence failure"), ["single sentence failure"]);
  assert.deepEqual(parseCodeGenerationClosureIssueLines("   "), []);

  const counts = summarizeCodeGenerationUnresolvedIssueCounts([
    { path: "top-program.py", unresolvedIssues: [] },
    { path: "science.py", unresolvedIssues: ["one", "  ", "two"] },
    { path: "bare.py" },
  ]);
  assert.deepEqual(counts, [
    { path: "top-program.py", unresolvedIssueCount: 0 },
    { path: "science.py", unresolvedIssueCount: 2 },
    { path: "bare.py", unresolvedIssueCount: 0 },
  ]);

  const reviewGuidance = buildCodeGenerationIntegrationReviewRepairGuidance(counts);
  assert.equal(reviewGuidance.length, 3);
  assert.ok(reviewGuidance[0].includes(JSON.stringify(counts)));
  assert.match(reviewGuidance[1], /^status=passed is mechanically invalid while any listed unresolvedIssueCount is non-zero/);
  assert.match(reviewGuidance[1], /The API decides between status=needs_revision .* and status=blocked_upstream/);
  assert.doesNotMatch(reviewGuidance.join("\n"), /you should|we recommend|prefer/i);
  assert.match(reviewGuidance[2], /moduleFindings must contain exactly one entry per manifest module path/);

  const manifestGuidance = buildCodeGenerationManifestRepairGuidance({ availableArtifactIds: ["a-1", "b-2"] });
  assert.match(manifestGuidance[0], /engine-enumerated exact set\): a-1, b-2$/);
  assert.match(buildCodeGenerationManifestRepairGuidance({ availableArtifactIds: [] })[0], /\[none\]$/);
  assert.match(manifestGuidance[1], /required_code_modules set exactly/);

  const message = buildCodeGenerationMechanicalRepairMessage({
    stageLabel: "Code Generation [integration review 1]",
    issues: ["first defect", "second defect"],
    rejectedResponse: '{"status":"passed"}',
    guidance: reviewGuidance,
  });
  const sections = message.split("\n\n");
  assert.match(sections[0], /^Mechanical validation rejected the previous Code Generation \[integration review 1\] response\./);
  assert.match(sections[0], /not a new scientific review/);
  assert.equal(sections[1], "Mechanical defects (engine validator output, verbatim):\n- first defect\n- second defect");
  assert.deepEqual(sections.slice(2, 5), reviewGuidance);
  assert.equal(sections[5], 'Previous response (verbatim, for correction):\n{"status":"passed"}');
  assert.match(
    buildCodeGenerationMechanicalRepairMessage({ stageLabel: "S", issues: [], rejectedResponse: "x" }),
    /- \[no defect text was captured\]/,
  );
});

test("rejected sidecar appends attempts under one schema and never throws", async (t) => {
  const workspacePath = await fs.promises.mkdtemp(path.join(os.tmpdir(), "autophysicist-cg-sidecar-"));
  t.after(async () => fs.promises.rm(workspacePath, { recursive: true, force: true }));
  const filePath = path.join(workspacePath, "packages", "p1", integrationReviewRejectedSidecarFileName(1));
  const header = { schemaVersion: "schema-v1", reviewRound: 1, counts: [{ path: "a.py", unresolvedIssueCount: 1 }] };
  const attempt = (n: number) => ({
    attempt: n,
    modelId: "m",
    modelLabel: "M",
    issues: [`defect ${n}`],
    rawResponse: `raw ${n}`,
    rejectedAt: "2026-09-03T00:00:00.000Z",
  });
  assert.equal(await appendCodeGenerationRejectedSidecar(filePath, header, attempt(1)), filePath);
  assert.equal(await appendCodeGenerationRejectedSidecar(filePath, header, attempt(2)), filePath);
  const record = JSON.parse(await fs.promises.readFile(filePath, "utf8")) as Record<string, unknown>;
  assert.equal(record.schemaVersion, "schema-v1");
  assert.deepEqual(record.counts, header.counts);
  assert.deepEqual(record.attempts, [attempt(1), attempt(2)]);

  // A foreign schema at the same path starts a fresh attempts list instead of merging.
  await write(filePath, JSON.stringify({ schemaVersion: "other", attempts: [attempt(9)] }));
  await appendCodeGenerationRejectedSidecar(filePath, header, attempt(3));
  const replaced = JSON.parse(await fs.promises.readFile(filePath, "utf8")) as Record<string, unknown>;
  assert.deepEqual(replaced.attempts, [attempt(3)]);

  // A write failure (the parent path is a file) returns undefined rather than throwing.
  const blocked = path.join(workspacePath, "blocked");
  await write(blocked, "file");
  assert.equal(await appendCodeGenerationRejectedSidecar(path.join(blocked, "x.json"), header, attempt(1)), undefined);
});
