import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  collectStoredScientificStatePackIntegrityIssues,
  loadLatestScientificStatePack,
  loadValidatedScientificStatePackFromPath,
  saveApiAuthoredScientificStatePack,
  type ApiAuthoredScientificStatePack,
} from "../src/services/scientificStatePack.js";

function state(targetStage: string): ApiAuthoredScientificStatePack {
  return {
    schemaVersion: "autophysicist-scientific-state-v1",
    targetStage,
    researchTarget: {},
    activeClaims: [],
    equations: [],
    dataAssets: [],
    constraints: [],
    unresolvedIssues: [],
    requiredReads: [],
    coverage: {
      consideredArtifactIds: ["authority-1"],
      deferredArtifacts: [],
      conflicts: [],
    },
  };
}

test("stored Scientific State Packs are revalidated against identity, authority set, and content hash", async () => {
  const workspacePath = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-state-integrity-"));
  const sessionId = "session-integrity";
  const targetStage = "Program Planning Handoff";
  const stageContractSha256 = "a".repeat(64);
  try {
    const saved = await saveApiAuthoredScientificStatePack({
      workspacePath,
      sessionId,
      targetStage,
      stageContractSha256,
      basedOnArtifactIds: ["authority-1"],
      state: state(targetStage),
    });
    const expected = {
      sessionId,
      targetStage,
      stageContractSha256,
      basedOnArtifactIds: ["authority-1"],
    };
    assert.deepEqual(collectStoredScientificStatePackIntegrityIssues(saved.pack, expected), []);
    assert.equal(
      (await loadValidatedScientificStatePackFromPath({
        workspacePath,
        filePath: saved.filePath,
        expected,
      }))?.packId,
      saved.pack.packId,
    );

    const tampered = structuredClone(saved.pack);
    tampered.apiAuthoredState.constraints.push("locally altered authority");
    assert.ok(
      collectStoredScientificStatePackIntegrityIssues(tampered, expected)
        .some((issue) => issue.includes("state SHA-256 does not match")),
    );
    assert.equal(
      await loadValidatedScientificStatePackFromPath({
        workspacePath,
        filePath: path.join(workspacePath, "outside.json"),
        expected,
      }),
      undefined,
    );

    const statePackRoot = path.dirname(saved.filePath);
    await fs.writeFile(
      path.join(statePackRoot, "latest.json"),
      JSON.stringify({ file: "../../outside.json" }),
      "utf8",
    );
    assert.equal(
      await loadLatestScientificStatePack(workspacePath, sessionId, targetStage),
      undefined,
    );
  } finally {
    await fs.rm(workspacePath, { recursive: true, force: true });
  }
});
