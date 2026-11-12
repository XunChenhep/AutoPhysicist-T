import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { syncWorkflowArtifactClassificationManifest } from "../src/services/workflowArtifactClassification.js";
import type { ResearchSession } from "../src/types.js";

test("an active internal closure is pinned as control authority and becomes retained history after explicit reopen", async (t) => {
  const workspacePath = await fs.mkdtemp(path.join(os.tmpdir(), "ap-closure-classification-"));
  t.after(() => fs.rm(workspacePath, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }));
  const sessionId = "offline-closure-classification";
  const artifactPath = path.join(workspacePath, "autophysicist-output", sessionId, "internal-closures", "closed.json");
  await fs.mkdir(path.dirname(artifactPath), { recursive: true });
  const bytes = '{"artifactClass":"control","scientificAuthority":false}\n';
  await fs.writeFile(artifactPath, bytes, "utf8");
  const session = { id: sessionId, workspacePath, workflow: {
    stage: "final_report", candidateNoveltyClosure: { status: "closed", artifactPath },
  } } as ResearchSession;
  const closed = await syncWorkflowArtifactClassificationManifest({ workspacePath, session });
  const current = closed?.manifest.entries.find(entry => entry.relativePath === "internal-closures/closed.json");
  assert.equal(current?.artifactClass, "canonical");
  assert.equal(current?.activeReference, true);
  assert.equal(current?.reason, "active_internal_closure_control_not_scientific_evidence");
  session.workflow.candidateNoveltyClosure!.status = "reopened";
  const reopened = await syncWorkflowArtifactClassificationManifest({ workspacePath, session });
  const historical = reopened?.manifest.entries.find(entry => entry.relativePath === "internal-closures/closed.json");
  assert.equal(historical?.artifactClass, "history_debug");
  assert.equal(historical?.activeReference, false);
  assert.equal(await fs.readFile(artifactPath, "utf8"), bytes);
});
