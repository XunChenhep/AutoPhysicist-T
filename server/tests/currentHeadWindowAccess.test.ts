import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { ChatModelAdapter } from "../src/adapters/base.js";
import type { ModelConfig, NormalizedModelMessage } from "../src/types.js";
import { prepareArtifactAccessContext } from "../src/services/orchestrator.js";
import { projectCurrentHeadWindowAccessCatalog } from "../src/services/workflowHeadWindowAccess.js";
import { applyWorkflowAttachmentHeadWindow, sha256Text } from "../src/services/workflow/attachmentPolicy.js";
import { buildWorkflowArtifactPack, parseWorkflowArtifactMarkers } from "../src/services/workflowPromptInput.js";
import {
  buildWorkflowArtifactCatalogEnvelope, executeWorkflowArtifactAccessRequests,
  readWorkflowArtifactCatalog, registerWorkflowArtifactObjects, registerWorkflowPromptArtifacts,
  type RegisteredWorkflowPromptArtifacts, type WorkflowArtifactAccessRequest,
} from "../src/services/workflowArtifactStore.js";

const stageLabel = "Current Head Window Access Test";
const model: ModelConfig = {
  id: "offline-head-window", label: "Offline only", provider: "openai-compatible",
  model: "offline", baseUrl: "http://127.0.0.1:1", contextWindowTokens: 200_000, maxOutputTokens: 20_000,
};

async function fixture() {
  const workspacePath = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-current-window-"));
  const sessionId = "current-window-sandbox";
  const outputRoot = path.join(workspacePath, "autophysicist-output", sessionId);
  const bodies = [0, 1].map((index) => Array.from({ length: 70 }, (_, line) =>
    `BODY-${index}-LINE-${line + 1}: exact source value ${index + line}; no validation implied.`).join("\n"));
  const sourcePaths = bodies.map((_, i) => `autophysicist-output/${sessionId}/data-auto-acquisition/raw_public_data/text_representations/refresh/run-${i}.txt`);
  const bodyIds = bodies.map((body, i) => `current-body-${i}-${sha256Text(body).slice(0, 12)}`);
  for (let i = 0; i < bodies.length; i++) {
    const file = path.join(workspacePath, sourcePaths[i]!);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, bodies[i]!, "utf8");
  }
  const unrelatedId = "unrelated-historical-evidence";
  await registerWorkflowArtifactObjects({ workspacePath, sessionId, stageLabel: "Data Auto Acquisition", artifacts: [
    ...bodies.map((content, i) => ({ id: bodyIds[i]!, label: `Full body ${i}`, content,
      sourcePath: sourcePaths[i], mode: "full", required: true, artifactClass: "canonical" as const })),
    { id: unrelatedId, label: "Unrelated history", content: "DO_NOT_AUTOLOAD_HISTORICAL_CONTENT", artifactClass: "history_debug" },
  ] });
  // Reproduce the real cause: a valid but earlier classification manifest has no
  // entries for newly materialized nested text files. Catalog reload demotes them.
  await fs.writeFile(path.join(outputRoot, "artifact-classification.json"), JSON.stringify({
    schemaVersion: "autophysicist-artifact-classification-v1", sessionId, entries: [],
  }), "utf8");
  const windows = bodies.map((content, i) => applyWorkflowAttachmentHeadWindow({
    input: { id: `current-window-${i}`, label: `Current text ${i}`, content, sourcePath: sourcePaths[i], required: true, mode: "full" },
    capChars: 120, artifactStoreId: bodyIds[i]!,
  }));
  const makeMessages = (inputs = windows): NormalizedModelMessage[] => [{ role: "user",
    content: buildWorkflowArtifactPack(inputs.map((input) => ({ ...input, stage: stageLabel }))).text }];
  const messages = makeMessages();
  const windowIds = parseWorkflowArtifactMarkers(messages[0]!.content).map((marker) => marker.id);
  const register = async (requestMessages = messages) => {
    const registered = await registerWorkflowPromptArtifacts({ workspacePath, sessionId, stageLabel, messages: requestMessages });
    assert.ok(registered);
    return registered;
  };
  const project = (registered: RegisteredWorkflowPromptArtifacts, requestMessages = messages) => projectCurrentHeadWindowAccessCatalog({
    storeRoot: registered.storeRoot, catalog: registered.catalog, currentArtifactIds: registered.currentArtifactIds,
    content: requestMessages.map((message) => message.content).join("\n"),
  });
  const reads = (ids = bodyIds): WorkflowArtifactAccessRequest[] => ids.map((artifactId, index) => ({
    requestId: `read-${index}`, operation: "read", artifactId, locator: { type: "line_range", start: 11, end: 13 },
    reason: "Inspect exact source lines selected by this API test fixture.",
  }));
  const ready = (ids = bodyIds) => JSON.stringify({ action: "ready", scientificStatePack: {
    schemaVersion: "autophysicist-scientific-state-v1", targetStage: stageLabel,
    researchTarget: { question: "Does bounded access preserve its exact source?" }, activeClaims: [], equations: [], dataAssets: [],
    constraints: [], unresolvedIssues: [], requiredReads: reads(ids),
    coverage: { consideredArtifactIds: bodyIds, deferredArtifacts: [], requiredArtifactBlockers: [], conflicts: [] },
  } });
  const request = () => JSON.stringify({ action: "request_artifacts", artifactReadCheckpoint: {
    schemaVersion: "autophysicist-artifact-read-checkpoint-v1", targetStage: stageLabel, cumulativeFindings: [],
    inspectedEvidence: [], unresolvedQuestions: [], coverageProgress: {},
  }, requests: [...reads(), { requestId: "blocked-unrelated", operation: "read", artifactId: unrelatedId,
    locator: { type: "all" }, reason: "Verify that unrelated historical evidence stays blocked." }] });
  const prepare = (adapter: ChatModelAdapter) => prepareArtifactAccessContext({
    adapter, model, stageLabel, messages, auditDirectory: path.join(workspacePath, "audit"),
    auditOptions: { stageLabel, sessionId, workspacePath }, inputBudgetTokens: 100_000,
    activatePlanning: true, activationReason: "bounded_required_attachment", overBudget: false,
  });
  const cleanup = async () => {
    assert.ok(workspacePath.startsWith(path.join(os.tmpdir(), "autophysicist-current-window-")));
    for (let attempt = 0; attempt < 3; attempt++) {
      try { await fs.rm(workspacePath, { recursive: true, force: true, maxRetries: 0 }); return; }
      catch (error) {
        if (!["EBUSY", "EPERM", "ENOTEMPTY"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
        if (attempt === 2) console.warn(`Locked test sandbox retained: ${workspacePath}`);
      }
    }
  };
  return { workspacePath, sessionId, bodies, bodyIds, sourcePaths, unrelatedId, windows, windowIds, messages,
    makeMessages, register, project, reads, ready, request, prepare, cleanup };
}

test("current exact windows expose only their verified bodies in a non-persistent catalog view", async () => {
  const f = await fixture();
  try {
    const registered = await f.register();
    const before = JSON.stringify(registered.catalog);
    for (const id of f.bodyIds) assert.equal(registered.catalog.artifacts.find((a) => a.id === id)?.artifactClass, "history_debug");
    const rawCatalog = await fs.readFile(registered.catalogPath, "utf8");
    const catalog = await f.project(registered);
    assert.equal(JSON.stringify(registered.catalog), before, "input catalog is not mutated");
    assert.equal(await fs.readFile(registered.catalogPath, "utf8"), rawCatalog, "no persistent classification promotion");
    const envelope = JSON.parse(buildWorkflowArtifactCatalogEnvelope({ catalog, currentArtifactIds: registered.currentArtifactIds,
      catalogPath: registered.catalogPath, additionalVisibleArtifactIds: f.bodyIds }));
    for (const id of f.bodyIds) assert.ok(envelope.artifacts.some((a: { id: string }) => a.id === id));
    assert.ok(!envelope.artifacts.some((a: { id: string }) => a.id === f.unrelatedId));
    const results = await executeWorkflowArtifactAccessRequests({ storeRoot: registered.storeRoot, catalog,
      requests: [...f.reads(), { requestId: "unrelated", operation: "read", artifactId: f.unrelatedId, reason: "remain excluded" }] });
    for (let i = 0; i < 2; i++) {
      assert.equal(results[i]?.status, "ok");
      assert.equal(results[i]?.content, f.bodies[i]!.split("\n").slice(10, 13).join("\n"));
    }
    assert.equal(results[2]?.status, "invalid_request");
    assert.equal(results[2]?.content, undefined);
    const noCurrent = await projectCurrentHeadWindowAccessCatalog({ storeRoot: registered.storeRoot, catalog: registered.catalog,
      currentArtifactIds: [], content: f.messages[0]!.content });
    assert.equal(noCurrent, registered.catalog, "historical windows do not open their bodies without a current attachment");
  } finally { await f.cleanup(); }
});

test("hash, source-path, count and positional mismatches fail closed before body promotion", async () => {
  const f = await fixture();
  try {
    for (const [name, change] of [
      ["hash", (header: Record<string, unknown>) => { header.sourceArtifactSha256 = "0".repeat(64); }],
      ["path", (header: Record<string, unknown>) => { header.sourceArtifactPath = "unrelated/file.txt"; }],
      ["count", (header: Record<string, unknown>) => { header.charCount = 1; }],
    ] as const) {
      const first = f.windows[0]!;
      const newline = first.content.indexOf("\n");
      const header = JSON.parse(first.content.slice(0, newline));
      change(header);
      const messages = f.makeMessages([{ ...first, content: JSON.stringify(header) + first.content.slice(newline) }, f.windows[1]!]);
      const registered = await f.register(messages);
      await assert.rejects(f.project(registered, messages), /complete-body integrity verification/, name);
    }
    const first = f.windows[0]!;
    const tampered = f.makeMessages([{ ...first, content: first.content.replace("BODY-0-LINE-1", "FALSE-0-LINE-1") }, f.windows[1]!]);
    const registered = await f.register(tampered);
    await assert.rejects(f.project(registered, tampered), /head\/tail bytes/);
  } finally { await f.cleanup(); }
});

test("presentations and nested windows cannot masquerade as current complete bodies", async () => {
  const f = await fixture();
  try {
    for (const patch of [{ artifactClass: "presentation" as const }, { label: f.windows[0]!.label }, { mode: "metadata" }]) {
      const registered = await f.register();
      const body = registered.catalog.artifacts.find((a) => a.id === f.bodyIds[0]);
      assert.ok(body);
      Object.assign(body, patch);
      await assert.rejects(f.project(registered), /missing, presentation-only, or another window/);
    }
  } finally { await f.cleanup(); }
});

test("planner, final read and cached-ready restart all read the exact complete bodies without opening unrelated history", async () => {
  const f = await fixture();
  try {
    let calls = 0;
    const adapter: ChatModelAdapter = { complete: async (_model, messages) => {
      calls++;
      const text = messages.map((m) => m.content).join("\n");
      assert.ok(calls <= 2, "no mechanical repair loop");
      if (calls === 1) {
        for (const id of f.bodyIds) assert.ok(text.includes(`"id": "${id}"`), "complete metadata, not only an alias id, is visible");
        return f.request();
      }
      assert.ok(text.includes("BODY-0-LINE-11") && text.includes("BODY-1-LINE-11"), "actual planner receives both selected bodies");
      assert.ok(text.includes("invalid_request"));
      assert.ok(!text.includes("DO_NOT_AUTOLOAD_HISTORICAL_CONTENT"));
      return f.ready();
    } };
    const result = await f.prepare(adapter);
    assert.equal(calls, 2);
    assert.equal(result?.used, true);
    const final = result.messages!.map((m) => m.content).join("\n");
    assert.ok(final.includes("BODY-0-LINE-11") && final.includes("BODY-1-LINE-11"));
    assert.ok(!final.includes("DO_NOT_AUTOLOAD_HISTORICAL_CONTENT"));
    const reloaded = await readWorkflowArtifactCatalog(f.workspacePath, f.sessionId);
    for (const id of f.bodyIds) assert.equal(reloaded?.artifacts.find((a) => a.id === id)?.artifactClass, "history_debug");
    const cached = await f.prepare({ complete: async () => { throw new Error("cached ready must not call a model"); } });
    assert.equal(cached?.used, true);
    assert.deepEqual(cached.messages, result.messages);
    assert.ok(cached.retrievedArtifactIds.includes(f.bodyIds[0]!));
    // Even a cached-ready context may not skip byte integrity on restart.
    const entry = reloaded!.artifacts.find((a) => a.id === f.bodyIds[0])!;
    const store = path.join(f.workspacePath, "autophysicist-output", f.sessionId, "artifact-store");
    await fs.writeFile(path.join(store, entry.storedPath), "CORRUPTED", "utf8");
    await assert.rejects(f.prepare({ complete: async () => { throw new Error("must reject before a provider call"); } }),
      /immutable complete-body bytes or lengths do not match/);
  } finally { await f.cleanup(); }
});

test("an interrupted planner resumes its exact read checkpoint with current full-body access restored", async () => {
  const f = await fixture();
  try {
    let calls = 0;
    await assert.rejects(f.prepare({ complete: async () => {
      calls++;
      if (calls === 1) return f.request();
      throw new Error("simulated provider interruption after durable exact reads");
    } }), /simulated provider interruption/);
    let resumedCalls = 0;
    const resumed = await f.prepare({ complete: async (_model, messages) => {
      resumedCalls++;
      const text = messages.map((m) => m.content).join("\n");
      assert.ok(text.includes("BODY-0-LINE-11") && text.includes("BODY-1-LINE-11"));
      return f.ready();
    } });
    assert.equal(resumedCalls, 1);
    assert.equal(resumed?.used, true);
    assert.ok(resumed.messages!.some((m) => m.content.includes("BODY-1-LINE-13")));
  } finally { await f.cleanup(); }
});

test("reading the current head window still cannot discharge its required complete-body obligation", async () => {
  const f = await fixture();
  try {
    let calls = 0;
    const result = await f.prepare({ complete: async (_model, messages) => {
      calls++;
      assert.ok(calls <= 2, "one honest access correction, not an unbounded loop");
      if (calls === 1) return f.ready(f.windowIds);
      const text = messages.map((m) => m.content).join("\n");
      assert.ok(text.includes("required") && text.includes(f.windowIds[0]!));
      return f.ready();
    } });
    assert.equal(calls, 2);
    assert.equal(result?.used, true);
    assert.ok(result.retrievedArtifactIds.includes(f.bodyIds[1]!));
  } finally { await f.cleanup(); }
});
