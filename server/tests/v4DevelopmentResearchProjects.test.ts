/** Offline catalogue isolation tests; no provider, production project or program execution. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { DevelopmentResearchProjects, developmentResearchPaths } from "../src/v4/developmentResearchProjects.js";
import { V4WorkspaceProjects } from "../src/v4/workspaceProjects.js";
import type { V4PendingWorkspaceTool } from "../src/v4/types.js";

const hash = (text: string) => createHash("sha256").update(text).digest("hex");
const binding = { caseId: "c".repeat(64), sessionId: "v4-devprobe-project-fixture" };
async function fixture(t: TestContext) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "v4-development-projects-"));
  t.after(async () => {
    assert.equal(path.dirname(path.resolve(root)), path.resolve(os.tmpdir()));
    assert.match(path.basename(root), /^v4-development-projects-/);
    await fs.rm(root, { recursive: true, force: true });
  });
  const outputRoot = path.join(root, "development-source-probes");
  const projects = new DevelopmentResearchProjects(outputRoot, binding);
  return { root, outputRoot, projects };
}

test("development project reads are passive; only its top-level private metadata id is mapped", async t => {
  const f = await fixture(t), { projects } = f;
  assert.equal(await projects.read(binding.sessionId), null);
  assert.deepEqual(await projects.list(), []);
  await assert.rejects(fs.stat(f.outputRoot), { code: "ENOENT" });
  const initial = await projects.create(projects.paths.workspace, binding.sessionId);
  assert.equal(initial.id, binding.sessionId);
  assert.notEqual(projects.metadataId, binding.sessionId);
  const stored = await new V4WorkspaceProjects(projects.rootPath).read(projects.metadataId);
  assert.equal(stored!.id, projects.metadataId);
  assert.deepEqual(await projects.create(projects.paths.workspace, binding.sessionId), initial);
  assert.equal((await projects.list()).length, 1);
});

test("nested tool identity and dev-namespaced receipt blobs survive metadata updates and restart", async t => {
  const { projects, outputRoot } = await fixture(t);
  let project = await projects.create(projects.paths.workspace, binding.sessionId);
  const tool: V4PendingWorkspaceTool = { schemaVersion: "v4-pending-workspace-tool-v1", stageId: "literature_survey",
    attemptId: "dev-attempt-literature", responseSha256: "a".repeat(64), inputFingerprint: "b".repeat(64),
    policyArtifactId: "external:synthetic-policy", policySha256: "d".repeat(64), tool: "literature_search",
    queries: [{ id: "Q1", provider: "inspire", query: "synthetic offline source", maxResults: 1 }] };
  const claimId = `tool:${hash(`${tool.attemptId}\0${tool.responseSha256}`)}`;
  project = await projects.update(project.id, project.revision, next => {
    assert.equal(next.id, binding.sessionId);
    next.externalDataAcquisitionEnabled = true;
    next.retrievalClaims = [{ id: claimId, state: "claimed", workspaceTool: tool,
      sourceScopeSha256: "e".repeat(64), checkpointFingerprint: tool.inputFingerprint }];
  });
  const bytes = Buffer.from(JSON.stringify({ synthetic: true, sessionId: binding.sessionId, tool }));
  const ref = await projects.blobs.put(binding.sessionId, bytes);
  project = await projects.update(project.id, project.revision, next => {
    next.retrievalClaims![0].state = "recorded"; next.retrievalClaims![0].receipt = ref;
  });
  const reopened = new DevelopmentResearchProjects(outputRoot, binding);
  const read = (await reopened.read(binding.sessionId))!;
  assert.deepEqual(read.retrievalClaims![0].workspaceTool, tool);
  assert.deepEqual(await reopened.blobs.read(binding.sessionId, read.retrievalClaims![0].receipt!), bytes);
  await assert.rejects(reopened.blobs.read(reopened.metadataId, ref));
  const stored = (await new V4WorkspaceProjects(projects.rootPath).read(projects.metadataId))!;
  assert.deepEqual(stored.retrievalClaims, project.retrievalClaims);
  await assert.rejects(projects.update(project.id, 0, () => undefined), /changed/i);
});

test("development adapter rejects other identities, source replacement, linked creation and workspace escape", async t => {
  const { projects, root } = await fixture(t);
  const project = await projects.create(projects.paths.workspace, binding.sessionId);
  await assert.rejects(projects.read("v4-00000000-0000-0000-0000-000000000000"), /another/);
  await assert.rejects(projects.create(projects.paths.workspace), /another research identity/);
  await assert.rejects(projects.create(root, binding.sessionId), /isolated/);
  await assert.rejects(projects.update(project.id, project.revision, next => { next.id = projects.metadataId; }), /another/);
  await assert.rejects(projects.update(project.id, project.revision, next => { next.workspacePath = root; }), /isolated/);
  await assert.rejects(projects.source(project), /immutable scientific seed/);
  await assert.rejects(projects.saveSource(project, { files: [] }), /replacement/);
  await assert.rejects(projects.createLinked(project, "v4-devprobe-unwanted"), /linked research/);
  assert.deepEqual(await projects.read(project.id), project);
  assert.throws(() => developmentResearchPaths(path.join(root, "app-data", "development-source-probes"), binding.caseId), /dedicated/);
  assert.throws(() => new DevelopmentResearchProjects(path.join(root, "development-source-probes"), { ...binding, sessionId: "v4-production" }), /existing probe/);
});
