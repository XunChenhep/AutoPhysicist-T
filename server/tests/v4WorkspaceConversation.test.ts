/** Offline projection regressions: temporary records and a synthetic single provider reply only. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { V4Controller } from "../src/v4/controller.js";
import { V4SessionStore } from "../src/v4/sessionStore.js";
import { V4AutomaticDriver } from "../src/v4/automaticDriver.js";
import { V4OriginalWorkspaceRuntime } from "../src/v4/originalWorkspaceRuntime.js";
import { V4WorkspaceProjects } from "../src/v4/workspaceProjects.js";
import { V4WorkspaceMetadataStore } from "../src/v4/workspaceMetadata.js";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { manualSourceContext } from "../src/v4/manualSourceStages.js";
import { buildSourcePackage } from "../src/v4/sourcePackage.js";
import { stageContract } from "../src/v4/contract.js";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { providedSourceTestResult } from "./helpers/v4ProvidedSourceFixture.js";
import type { V4ProviderRequest } from "../src/v4/types.js";
import type { ModelConfig } from "../src/types.js";

const model: ModelConfig = { id: "offline-conversation-model", model: "synthetic-provider", label: "Offline fixture", provider: "openai-compatible", baseUrl: "https://not-dispatched.invalid/v1" };
const source = String.raw`\documentclass{article}\begin{document}Synthetic test only. Define real scalars \(q\) and \(r\).\begin{equation}q=2r.\end{equation}No empirical data or novelty claim.\end{document}`;
const sourceFile = { fileName: "source.tex", mediaType: "application/x-tex", contentBase64: Buffer.from(source).toString("base64") };
async function files(directory: string): Promise<Record<string, string>> {
  const result: Record<string, string> = {};
  async function visit(current: string) {
    for (const entry of await fs.readdir(current, { withFileTypes: true })) {
      const filename = path.join(current, entry.name);
      assert.equal(entry.isSymbolicLink(), false);
      if (entry.isDirectory()) await visit(filename);
      else result[path.relative(directory, filename)] = createHash("sha256").update(await fs.readFile(filename)).digest("hex");
    }
  }
  await visit(directory); return result;
}
async function fixture(t: TestContext) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "v4-conversation-test-"));
  const store = new V4SessionStore(path.join(root, "sessions")), projects = new V4WorkspaceProjects(path.join(root, "projects"));
  const metadata = new V4WorkspaceMetadataStore({ rootPath: path.join(root, "metadata") });
  const controller = new V4Controller({ store, stageProtocols: [manualResearchProtocol], provider: { mode: "simulation", complete: async () => { throw new Error("No legacy provider."); } } });
  let calls = 0, modelReads = 0, id: string | null = null;
  const readModels = async () => { modelReads++; return [model]; };
  const driver = new V4AutomaticDriver({ rootPath: path.join(root, "transport"), controller, readModels, resolveModel: async () => model,
    fetch: (async () => {
      calls++; const session = (await controller.read(id!))!, attempt = session.attempts.find(item => item.id === session.activeAttemptId)!;
      assert.equal(session.stageId, "source_resolution_digest");
      const request: V4ProviderRequest = { stageProtocolId: session.stageProtocolId, sessionId: session.id, attemptId: attempt.id,
        stageId: attempt.stageId, kind: attempt.kind, modelId: attempt.modelId, inputFingerprint: attempt.inputFingerprint,
        subject: attempt.subject, artifacts: session.artifacts, requiredArtifactKinds: stageContract(attempt.stageId).requiredArtifactKinds,
        repairIssues: session.repairIssues, signal: new AbortController().signal, manualProvider: session.manualProvider, preparedInput: attempt.preparedInput };
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(providedSourceTestResult(request, manualSourceContext(request))) }, finish_reason: "stop" }] }), { status: 200 });
    }) as typeof fetch });
  const runtime = new V4OriginalWorkspaceRuntime({ projects, controller, driver, metadata, readModels, workspacePath: async () => path.join(root, "workspace"),
    acquire: async () => { throw new Error("No actual source acquisition."); }, retrieve: async () => { throw new Error("No actual search."); } });
  t.after(async () => {
    runtime.dispose(); if (id) await runtime.settle(id); controller.dispose();
    assert.equal(path.dirname(root), path.resolve(os.tmpdir())); assert.match(path.basename(root), /^v4-conversation-test-/);
    await fs.rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  });
  const draft = async () => {
    const created = await runtime.create(); id = created.draft!.id;
    const edited = await runtime.edit(id, { expectedRevision: created.draft!.revision, title: "Offline conversation fixture", authors: [{ id: "author", name: "Synthetic Author", affiliation: "Fixture", address: "", email: "", orcid: "", fund: "" }] });
    await runtime.file(id, { expectedRevision: edited.draft!.revision, ...sourceFile });
    return id;
  };
  return { root, store, projects, metadata, controller, driver, runtime, draft, calls: () => calls, modelReads: () => modelReads };
}
test("actual draft activation keeps exact user message IDs/text/timestamps after draft becomes null and across refresh", async t => {
  const f = await fixture(t), id = await f.draft(), initial = (await f.projects.read(id))!;
  const saved = { id: "existing-user-message", content: "Existing user text\n原文完整保留：\\(q=2r\\)\nNo synthesized history.", createdAt: initial.createdAt };
  await f.projects.update(id, initial.revision, project => { project.messages.push(saved); });
  const before = await f.runtime.read(id);
  assert.equal(before.session, null); assert.deepEqual(before.conversation, { sessionId: id, projectRevision: before.draft!.revision, messages: [saved] });
  const sent = "Start this synthetic single-stage test.";
  await f.runtime.action(id, { action: "turn", expectedRevision: before.draft!.revision, modelId: model.id, content: sent });
  await f.runtime.settle(id);
  const activated = await f.runtime.read(id), project = (await f.projects.read(id))!;
  assert.equal(activated.runtime.error, null); assert(activated.session); assert.equal(activated.draft, null); assert.equal(f.calls(), 1);
  assert.deepEqual(activated.conversation, { sessionId: id, projectRevision: project.revision, messages: project.messages });
  assert.deepEqual(activated.conversation!.messages[0], saved);
  assert.equal(activated.conversation!.messages[1].content, sent); assert.equal(activated.conversation!.messages.length, 2);
  const snapshot = await files(f.root), science = structuredClone(activated.session), transport = await f.driver.read(id), reads = f.modelReads();
  for (let i = 0; i < 3; i++) assert.deepEqual((await f.runtime.read(id)).conversation, activated.conversation);
  const restarted = new V4OriginalWorkspaceRuntime({ projects: new V4WorkspaceProjects(f.projects.rootPath), controller: f.controller, driver: f.driver, metadata: f.metadata,
    readModels: async () => { throw new Error("Refresh must not inspect model configuration."); }, workspacePath: async () => { throw new Error("Refresh must not create project metadata."); } });
  assert.deepEqual((await restarted.read(id)).conversation, activated.conversation);
  assert.deepEqual(await f.controller.read(id), science); assert.deepEqual(await f.driver.read(id), transport);
  assert.equal(f.modelReads(), reads); assert.equal(f.calls(), 1); assert.deepEqual(await files(f.root), snapshot);
});
test("conversation is detached, identity-bound and never merges another project's user records or rewrites revisions", async t => {
  const f = await fixture(t), one = await f.draft(), two = (await f.runtime.create()).draft!.id;
  for (const [id, content] of [[one, "First exact user input"], [two, "Second distinct user input"]]) {
    const project = (await f.projects.read(id))!;
    await f.projects.update(id, project.revision, next => { next.messages.push({ id: `${id}-user`, content, createdAt: project.createdAt }); });
  }
  const snapshot = await files(f.root), first = await f.runtime.read(one), second = await f.runtime.read(two);
  assert.equal(first.conversation!.sessionId, one); assert.equal(second.conversation!.sessionId, two);
  assert.equal(first.conversation!.messages[0].content, "First exact user input"); assert.equal(second.conversation!.messages[0].content, "Second distinct user input");
  first.conversation!.messages[0].content = "Mutated response copy"; first.conversation!.messages.push({ id: "invented", content: "Not persisted", createdAt: 0 });
  assert.equal(first.draft!.messages[0].content, "First exact user input", "draft and conversation projections do not alias");
  assert.deepEqual((await f.runtime.read(one)).conversation!.messages, (await f.projects.read(one))!.messages);
  assert.deepEqual(await files(f.root), snapshot); assert.equal(f.calls(), 0);
});
test("existing scientific session with no project metadata returns conversation null without inventing or creating history", async t => {
  const f = await fixture(t), seed = await buildSourcePackage({ files: [sourceFile] });
  const session = await f.controller.create({ seed, stageProtocolId: "manual-research-v1", manualProvider: fixedManualProvider(model.id) });
  assert.equal(await f.projects.read(session.id), null);
  const snapshot = await files(f.root), before = await f.controller.read(session.id);
  const view = await f.runtime.read(session.id);
  assert.equal(view.conversation, null); assert.equal(view.draft, null); assert.deepEqual(view.session, before);
  assert.equal(await f.projects.read(session.id), null); assert.deepEqual(await files(f.root), snapshot); assert.equal(f.calls(), 0); assert.equal(f.modelReads(), 0);
});
