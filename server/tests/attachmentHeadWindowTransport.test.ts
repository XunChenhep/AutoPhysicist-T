import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { ChatModelAdapter } from "../src/adapters/base.js";
import {
  invalidateArtifactAccessReadyContext,
  OrchestratorService,
  prepareArtifactAccessContext,
  resolveHeadWindowCompleteBodyArtifact,
} from "../src/services/orchestrator.js";
import {
  applyWorkflowAttachmentHeadWindow,
  isWorkflowAttachmentHeadWindowLabel,
  parseWorkflowAttachmentHeadWindowLine,
  sha256Text,
} from "../src/services/workflow/attachmentPolicy.js";
import {
  readWorkflowArtifactCatalog,
  readWorkflowArtifactsByIds,
  registerWorkflowArtifactObjects,
} from "../src/services/workflowArtifactStore.js";
import {
  buildWorkflowArtifactPack,
  parseWorkflowArtifactMarkers,
  parseWorkflowArtifactReferenceMarkers,
} from "../src/services/workflowPromptInput.js";
import {
  findRequiredScientificStateArtifactAccessGaps,
  findUncoveredScientificStateArtifacts,
  type ApiAuthoredScientificStatePack,
} from "../src/services/scientificStatePack.js";
import type { ModelConfig, NormalizedModelMessage, ResearchSession } from "../src/types.js";

type BundleBuilder = {
  resolveWorkflowWorkspacePath(session: ResearchSession): Promise<string>;
  readWorkflowCriticalArtifactForPrompt(filePath?: string, session?: ResearchSession): Promise<string>;
  buildCriticalWorkflowArtifactBundleForPrompt(
    artifacts: Array<{
      id?: string;
      label: string;
      path?: string;
      content?: string;
      required?: boolean;
      preserveId?: boolean;
    }>,
    session?: ResearchSession,
  ): Promise<string>;
};

function makeBundleBuilder(workspacePath: string): BundleBuilder {
  const service = Object.create(OrchestratorService.prototype) as BundleBuilder;
  service.resolveWorkflowWorkspacePath = async () => workspacePath;
  service.readWorkflowCriticalArtifactForPrompt = async () => "";
  return service;
}

function makeSession(workspacePath: string, sessionId: string, pinned = true): ResearchSession {
  return {
    id: sessionId,
    workspacePath,
    workflow: pinned ? { stage: "data_intake_validation", attachmentPolicyVersion: "v1" } : { stage: "data_intake_validation" },
  } as unknown as ResearchSession;
}

async function withInlineBudget<T>(chars: string, task: () => Promise<T>): Promise<T> {
  const previous = process.env.AP_ATTACHMENT_HEAD_WINDOW_INLINE_BUDGET_CHARS;
  process.env.AP_ATTACHMENT_HEAD_WINDOW_INLINE_BUDGET_CHARS = chars;
  try {
    return await task();
  } finally {
    if (previous === undefined) delete process.env.AP_ATTACHMENT_HEAD_WINDOW_INLINE_BUDGET_CHARS;
    else process.env.AP_ATTACHMENT_HEAD_WINDOW_INLINE_BUDGET_CHARS = previous;
  }
}

test("the critical bundle windows only above its inline budget, never a pinned identity, and keeps the pinned catalog body intact", async () => {
  const workspacePath = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-head-window-bundle-"));
  try {
    const sessionId = "head-window-bundle";
    const session = makeSession(workspacePath, sessionId);
    const service = makeBundleBuilder(workspacePath);
    const pinnedText = "pinned text line\n".repeat(4_000);
    const freeText = "free text line\n".repeat(4_000);
    // The pinned body is already registered in the catalog under its bare id (as a
    // previous full inline would have registered it).
    await registerWorkflowArtifactObjects({
      workspacePath,
      sessionId,
      stageLabel: "Earlier Stage",
      artifacts: [{ id: "pinned-authority", label: "Pinned authority", content: pinnedText, required: true }],
    });
    const artifacts = [
      { id: "pinned-authority", label: "Pinned authority", content: pinnedText, required: true, preserveId: true },
      { id: "free-text", label: "Free text", content: freeText, required: true },
    ];

    // Direct-first: within the inline budget nothing is windowed.
    const direct = await withInlineBudget("1000000", () => service.buildCriticalWorkflowArtifactBundleForPrompt(artifacts, session));
    assert.equal(parseWorkflowArtifactMarkers(direct).some((marker) => isWorkflowAttachmentHeadWindowLabel(marker.label)), false);

    // Above the budget only the free text is windowed; the pinned identity stays complete.
    const bounded = await withInlineBudget("40000", () => service.buildCriticalWorkflowArtifactBundleForPrompt(artifacts, session));
    const markers = parseWorkflowArtifactMarkers(bounded);
    const pinned = markers.find((marker) => marker.id === "pinned-authority");
    assert.ok(pinned);
    assert.equal(pinned.content, pinnedText);
    assert.equal(isWorkflowAttachmentHeadWindowLabel(pinned.label), false);
    const windowed = markers.find((marker) => isWorkflowAttachmentHeadWindowLabel(marker.label));
    assert.ok(windowed, "the free text is windowed");
    assert.equal(windowed.required, true);
    const header = parseWorkflowAttachmentHeadWindowLine(windowed.content);
    assert.ok(header);
    assert.equal(header.sourceArtifactSha256, sha256Text(freeText));
    assert.notEqual(header.artifactStoreId, windowed.id, "the window entry never shares its id with the complete body");

    const catalog = await readWorkflowArtifactCatalog(workspacePath, sessionId);
    const pinnedEntry = catalog?.artifacts.find((artifact) => artifact.id === "pinned-authority");
    assert.equal(pinnedEntry?.sha256, sha256Text(pinnedText), "the pinned catalog entry keeps the complete body");
    const bodyEntry = catalog?.artifacts.find((artifact) => artifact.id === header.artifactStoreId);
    assert.equal(bodyEntry?.sha256, sha256Text(freeText));
    assert.equal(bodyEntry?.artifactClass, "canonical");
    assert.equal(bodyEntry?.stage, "Data Intake Validation");

    // A legacy session attaches everything complete regardless of the budget.
    const legacy = await withInlineBudget("40000", () =>
      service.buildCriticalWorkflowArtifactBundleForPrompt(artifacts, makeSession(workspacePath, sessionId, false)),
    );
    assert.equal(parseWorkflowArtifactMarkers(legacy).some((marker) => isWorkflowAttachmentHeadWindowLabel(marker.label)), false);
  } finally {
    await fs.rm(workspacePath, { recursive: true, force: true });
  }
});

test("a required head-window entry is satisfied by an exact read of its complete body, which the planner can see", async () => {
  const workspacePath = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-head-window-planner-"));
  try {
    const sessionId = "head-window-planner";
    const stageLabel = "Head Window Planner Test";
    const body = "acquired text line\n".repeat(4_000);
    const storeId = `acquired-text-1-${sha256Text(body).slice(0, 12)}`;
    await registerWorkflowArtifactObjects({
      workspacePath,
      sessionId,
      stageLabel,
      artifacts: [{ id: storeId, label: "Acquired text 1", content: body, sourcePath: "raw/text_representations/one.txt" }],
    });
    const windowInput = applyWorkflowAttachmentHeadWindow({
      input: { id: "acquired-text-1", label: "Acquired text 1", content: body, sourcePath: "raw/text_representations/one.txt", required: true, mode: "full" },
      capChars: 24_000,
      artifactStoreId: storeId,
    });
    const pack = buildWorkflowArtifactPack([{ ...windowInput, stage: stageLabel }]);
    const windowEntryId = parseWorkflowArtifactMarkers(pack.text)[0]!.id;
    const messages: NormalizedModelMessage[] = [{ role: "user", content: pack.text }];
    const model: ModelConfig = {
      id: "head-window-model",
      label: "Head Window Model",
      provider: "openai-compatible",
      model: "head-window-model",
      baseUrl: "http://127.0.0.1:1",
      contextWindowTokens: 200_000,
      maxOutputTokens: 20_000,
    };
    const seenPlanningMessages: NormalizedModelMessage[][] = [];
    const adapter: ChatModelAdapter = {
      complete: async (_model, planningMessages) => {
        seenPlanningMessages.push(planningMessages);
        return JSON.stringify({
          action: "ready",
          scientificStatePack: {
            schemaVersion: "autophysicist-scientific-state-v1",
            targetStage: stageLabel,
            researchTarget: { question: "Does a read of the complete body satisfy the window entry?" },
            activeClaims: [],
            equations: [],
            dataAssets: [],
            constraints: [],
            unresolvedIssues: [],
            requiredReads: [{
              requestId: "final-body-read",
              operation: "read",
              artifactId: storeId,
              locator: { type: "line_range", start: 1, end: 5 },
              reason: "Read the complete body named by the head window.",
            }],
            coverage: {
              consideredArtifactIds: [windowEntryId],
              deferredArtifacts: [],
              requiredArtifactBlockers: [],
              conflicts: [],
            },
          },
        });
      },
    };
    const result = await prepareArtifactAccessContext({
      adapter,
      model,
      stageLabel,
      messages,
      auditDirectory: path.join(workspacePath, "audit"),
      auditOptions: { stageLabel, sessionId, workspacePath },
      inputBudgetTokens: 100_000,
      activatePlanning: true,
      activationReason: "bounded_required_attachment",
      overBudget: false,
    });
    assert.ok(result?.used, "planning completes in one round without a required-read gap notice");
    assert.equal(seenPlanningMessages.length, 1);
    assert.ok(result.retrievedArtifactIds.includes(storeId));
    const planningUserMessage = seenPlanningMessages[0]!.map((message) => message.content).join("\n");
    assert.ok(planningUserMessage.includes(storeId), "the complete-body id is visible to the planner");
    assert.match(planningUserMessage, /Head-window entries of this call and the Artifact Store ids of their complete bodies/);
    assert.match(planningUserMessage, /Input budget of the final stage call: 100000 tokens/);
  } finally {
    await fs.rm(workspacePath, { recursive: true, force: true });
  }
});

test("a required head-window entry is discharged only by its complete body (read or blocker), never by re-reading the window", () => {
  const windowId = "acquired-text-1-aaaaaaaaaaaa";
  const storeId = "acquired-text-1-bbbbbbbbbbbb";
  const aliases = { [windowId]: [storeId] };
  const pack = (reads: string[], blockers: string[] = [], considered: string[] = []): ApiAuthoredScientificStatePack =>
    ({
      schemaVersion: "autophysicist-scientific-state-v1",
      targetStage: "Head Window Gap Test",
      researchTarget: {},
      activeClaims: [],
      equations: [],
      dataAssets: [],
      constraints: [],
      unresolvedIssues: [],
      requiredReads: reads.map((artifactId, index) => ({
        requestId: `read-${index}`,
        operation: "read",
        artifactId,
        locator: { type: "line_range", start: 1, end: 3 },
        reason: "test",
      })),
      coverage: {
        consideredArtifactIds: considered,
        deferredArtifacts: [],
        requiredArtifactBlockers: blockers.map((artifactId) => ({ artifactId, reason: "blocked", stageImpact: "none" })),
        conflicts: [],
      },
    }) as unknown as ApiAuthoredScientificStatePack;
  assert.deepEqual(findRequiredScientificStateArtifactAccessGaps(pack([windowId]), [windowId], aliases), [windowId]);
  assert.deepEqual(findRequiredScientificStateArtifactAccessGaps(pack([storeId]), [windowId], aliases), []);
  assert.deepEqual(findRequiredScientificStateArtifactAccessGaps(pack([], [windowId]), [windowId], aliases), []);
  assert.deepEqual(findRequiredScientificStateArtifactAccessGaps(pack([], [storeId]), [windowId], aliases), []);
  // Without aliases a plain required entry is still satisfied by its own read.
  assert.deepEqual(findRequiredScientificStateArtifactAccessGaps(pack([windowId]), [windowId]), []);
  // Coverage: classifying the complete body covers the window entry.
  assert.deepEqual(findUncoveredScientificStateArtifacts(pack([], [], [storeId]), [windowId], aliases), []);
  assert.deepEqual(findUncoveredScientificStateArtifacts(pack([], [], []), [windowId], aliases), [windowId]);
});

test("byte-identical twins share one window body and the second twin folds into a reference under its own label", async () => {
  const workspacePath = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-head-window-twins-"));
  try {
    const sessionId = "head-window-twins";
    const session = makeSession(workspacePath, sessionId);
    const service = makeBundleBuilder(workspacePath);
    const text = "shared text line\n".repeat(4_000);
    const bounded = await withInlineBudget("30000", () =>
      service.buildCriticalWorkflowArtifactBundleForPrompt(
        [
          { id: "twin-a", label: "Twin A", content: text, required: false },
          { id: "twin-b", label: "Twin B", content: text, required: false },
        ],
        session,
      ),
    );
    const windows = parseWorkflowArtifactMarkers(bounded).filter((marker) => isWorkflowAttachmentHeadWindowLabel(marker.label));
    assert.equal(windows.length, 1, "one window body for one set of bytes");
    assert.match(windows[0]!.label, /^Twin A /);
    const [reference] = parseWorkflowArtifactReferenceMarkers(bounded);
    assert.ok(reference, "the twin folds into a reference");
    assert.equal(reference.duplicateOf, windows[0]!.id);
    assert.match(reference.label, /^Twin B /);
    assert.equal(isWorkflowAttachmentHeadWindowLabel(reference.label), true);
    const header = parseWorkflowAttachmentHeadWindowLine(windows[0]!.content);
    assert.ok(header);
    const catalog = await readWorkflowArtifactCatalog(workspacePath, sessionId);
    assert.equal(catalog?.artifacts.filter((artifact) => artifact.sha256 === sha256Text(text)).length, 1, "the body is registered once");
  } finally {
    await fs.rm(workspacePath, { recursive: true, force: true });
  }
});

test("a stored head-window entry resolves to its complete body when loaded as an authority", async () => {
  const workspacePath = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-head-window-resolve-"));
  try {
    const sessionId = "head-window-resolve";
    const body = "authority text line\n".repeat(4_000);
    const storeId = `authority-text-${sha256Text(body).slice(0, 12)}`;
    const windowInput = applyWorkflowAttachmentHeadWindow({
      input: { id: "authority-text", label: "Authority text", content: body, sourcePath: "raw/text_representations/a.txt", required: true, mode: "full" },
      capChars: 24_000,
      artifactStoreId: storeId,
    });
    await registerWorkflowArtifactObjects({
      workspacePath,
      sessionId,
      stageLabel: "Stage",
      artifacts: [
        { id: storeId, label: "Authority text", content: body, sourcePath: "raw/text_representations/a.txt" },
        { id: "authority-text-window", label: windowInput.label, content: windowInput.content, mode: "metadata" },
      ],
    });
    const [windowEntry] = await readWorkflowArtifactsByIds({ workspacePath, sessionId, artifactIds: ["authority-text-window"] });
    assert.ok(windowEntry);
    const resolved = await resolveHeadWindowCompleteBodyArtifact(workspacePath, sessionId, windowEntry);
    assert.equal(resolved.entry.id, storeId);
    assert.equal(resolved.content, body);
    const [plain] = await readWorkflowArtifactsByIds({ workspacePath, sessionId, artifactIds: [storeId] });
    assert.ok(plain);
    assert.equal((await resolveHeadWindowCompleteBodyArtifact(workspacePath, sessionId, plain)).entry.id, storeId);
  } finally {
    await fs.rm(workspacePath, { recursive: true, force: true });
  }
});

test("a provider rejection of a planned final request sets the ready context aside and leaves the verdict for the next planner", async () => {
  const auditDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-provider-rejection-"));
  try {
    const runDirectory = path.join(auditDirectory, "run");
    await fs.mkdir(path.join(auditDirectory, "artifact-access"), { recursive: true });
    await fs.mkdir(runDirectory, { recursive: true });
    await fs.writeFile(
      path.join(auditDirectory, "artifact-access", "run-pointer.json"),
      JSON.stringify({ schemaVersion: "autophysicist-artifact-access-run-pointer-v1", cacheKey: "k", stableRunDirectory: runDirectory }),
      "utf8",
    );
    await fs.writeFile(path.join(runDirectory, "ready-context.json"), "{}", "utf8");
    await fs.writeFile(path.join(runDirectory, "conversation-checkpoint.json"), "{}", "utf8");
    assert.equal(await invalidateArtifactAccessReadyContext(auditDirectory, "maximum context length is 200000 tokens"), true);
    const files = await fs.readdir(runDirectory);
    assert.equal(files.includes("ready-context.json"), false);
    assert.equal(files.includes("conversation-checkpoint.json"), false);
    assert.ok(files.some((name) => name.startsWith("ready-context.rejected-")));
    assert.ok(files.some((name) => name.startsWith("conversation-checkpoint.terminated-")));
    const rejection = JSON.parse(await fs.readFile(path.join(runDirectory, "provider-rejection.json"), "utf8")) as { providerMessage: string };
    assert.equal(rejection.providerMessage, "maximum context length is 200000 tokens");
    // Without a run pointer nothing happens.
    assert.equal(await invalidateArtifactAccessReadyContext(path.join(auditDirectory, "missing"), "x"), false);
  } finally {
    await fs.rm(auditDirectory, { recursive: true, force: true });
  }
});
