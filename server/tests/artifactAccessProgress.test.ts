import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { ChatModelAdapter } from "../src/adapters/base.js";
import {
  ARTIFACT_ACCESS_FORCE_MIN_BUDGET_FRACTION,
  assertLosslessHardArtifactTransportCapacity,
  buildArtifactAccessGapNoticeSignature,
  prepareArtifactAccessContext,
  resolveArtifactAccessActivation,
  resolveArtifactAccessForceMinBudgetFraction,
} from "../src/services/orchestrator.js";
import type { RequiredScientificStateArtifactReadContract } from "../src/services/scientificStatePack.js";
import { buildWorkflowArtifactPack } from "../src/services/workflowPromptInput.js";
import type { ModelConfig, NormalizedModelMessage } from "../src/types.js";

type PersistedArtifactAccessState = {
  schemaVersion?: string;
  status?: string;
  lastCompletedRound?: number;
  nextRound?: number;
  consecutiveProtocolFailures?: number;
  acceptedEnvelope?: { action?: string };
  acceptedEnvelopeDisposition?: string;
  consumedEnvelope?: { action?: string; round?: number; consumedAt?: string };
  acceptedEnvelopeAction?: string;
  acceptedEnvelopeRound?: number;
  latestNotice?: { schemaVersion?: string };
  reason?: string;
  activationReason?: string;
  repeatedGapNoticeStreak?: number;
  repeatedGapNoticeSignature?: string;
};

type PlannerStep = string | Error | (() => string | Promise<string>);

type ArtifactAccessFixture = {
  workspacePath: string;
  start: (steps: PlannerStep[], options?: {
    requiredWholeArtifactReadIds?: string[];
    requiredArtifactReadContracts?: RequiredScientificStateArtifactReadContract[];
    overBudget?: boolean;
    activatePlanning?: boolean;
    activationReason?: "over_budget" | "forced_above_fraction" | "skipped_below_fraction" | "not_requested";
  }) => {
    callCount: () => number;
    progressEvents: () => string[];
    completion: Promise<unknown>;
    auditDirectory: string;
  };
  readCheckpoint: () => Promise<PersistedArtifactAccessState>;
  readStatus: () => Promise<PersistedArtifactAccessState>;
  readRunJson: <T>(fileName: string) => Promise<T>;
  listRunDirectories: () => Promise<string[]>;
  corruptStoredArtifact: () => Promise<void>;
  restoreStoredArtifact: () => Promise<void>;
};

test("hard whole-read and selector contracts fail closed before semantic context compaction", () => {
  assert.doesNotThrow(() => assertLosslessHardArtifactTransportCapacity({
    overBudget: false,
    preparedEstimatedInputTokens: 120_000,
    inputBudgetTokens: 100_000,
    stageLabel: "Program Planning Handoff",
    requiredWholeArtifactReadIds: ["execution-authority"],
  }));
  assert.doesNotThrow(() => assertLosslessHardArtifactTransportCapacity({
    overBudget: true,
    preparedEstimatedInputTokens: 120_000,
    inputBudgetTokens: 100_000,
    stageLabel: "Soft stage",
  }));
  assert.throws(
    () => assertLosslessHardArtifactTransportCapacity({
      overBudget: true,
      preparedEstimatedInputTokens: 120_000,
      inputBudgetTokens: 100_000,
      stageLabel: "Program Planning Handoff",
      requiredWholeArtifactReadIds: ["execution-authority"],
      requiredArtifactReadContracts: [{
        artifactId: "formula-ledger",
        locator: { type: "json_pointer", value: "/equations" },
      }],
    }),
    (error: unknown) =>
      error instanceof Error &&
      error.name === "ModelTokenCapabilityError" &&
      error.message.includes("hard_artifact_transport_capacity_blocked") &&
      error.message.includes("execution-authority") &&
      error.message.includes("/equations"),
  );
});

test("an over-budget lossless inline prompt fails closed before semantic context compaction", () => {
  assert.throws(
    () => assertLosslessHardArtifactTransportCapacity({
      overBudget: true,
      preparedEstimatedInputTokens: 120_000,
      inputBudgetTokens: 100_000,
      stageLabel: "Source Formula Ledger",
      requiresLosslessInlinePrompt: true,
    }),
    (error: unknown) =>
      error instanceof Error &&
      error.name === "ModelTokenCapabilityError" &&
      error.message.includes("hard_artifact_transport_capacity_blocked") &&
      error.message.includes("Source Formula Ledger") &&
      error.message.includes("requiresLosslessInlinePrompt=true"),
  );
});

async function createArtifactAccessFixture(name: string): Promise<ArtifactAccessFixture> {
  const workspacePath = await fs.mkdtemp(path.join(os.tmpdir(), `autophysicist-artifact-resume-${name}-`));
  const sessionId = `artifact-resume-${name}`;
  const stageLabel = "Artifact Access Resume Test";
  const pack = buildWorkflowArtifactPack([{
    id: "resume-authority",
    label: "Resume authority",
    content: JSON.stringify({
      authority: "exact persisted bytes",
      details: "second exact selector payload",
    }),
    sourcePath: "resume-authority.json",
    stage: stageLabel,
    required: true,
    preserveId: true,
  }]);
  const messages: NormalizedModelMessage[] = [{ role: "user", content: pack.text }];
  const model: ModelConfig = {
    id: "artifact-resume-model",
    label: "Artifact Resume Model",
    provider: "openai-compatible",
    model: "artifact-resume-model",
    baseUrl: "http://127.0.0.1:1",
    contextWindowTokens: 200_000,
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
  const readRunJson = async <T>(fileName: string): Promise<T> => {
    const runDirectories = await fs.readdir(runsRoot);
    assert.equal(runDirectories.length, 1, "the fixture must create one stable artifact-access run");
    return JSON.parse(
      await fs.readFile(path.join(runsRoot, runDirectories[0]!, fileName), "utf8"),
    ) as T;
  };
  let corruptedArtifact: { filePath: string; exactContent: string } | undefined;

  const corruptStoredArtifact = async (): Promise<void> => {
    const catalog = await readRunJson<{
      artifacts?: Array<{ id?: string; storedPath?: string }>;
    }>("catalog-snapshot.json");
    const stored = catalog.artifacts?.find((artifact) => artifact.id === "resume-authority");
    assert.ok(stored?.storedPath, "the required stored artifact must exist in the catalog snapshot");
    const filePath = path.resolve(path.dirname(runsRoot), stored.storedPath);
    const exactContent = await fs.readFile(filePath, "utf8");
    corruptedArtifact = { filePath, exactContent };
    await fs.writeFile(filePath, `${exactContent}\nSIMULATED_POST_ACCEPTANCE_CORRUPTION`, "utf8");
  };

  const restoreStoredArtifact = async (): Promise<void> => {
    if (!corruptedArtifact) return;
    await fs.writeFile(corruptedArtifact.filePath, corruptedArtifact.exactContent, "utf8");
    corruptedArtifact = undefined;
  };

  return {
    workspacePath,
    start: (steps, startOptions) => {
      let calls = 0;
      const progressEvents: string[] = [];
      const pendingSteps = [...steps];
      const adapter: ChatModelAdapter = {
        complete: async () => {
          calls += 1;
          const step = pendingSteps.shift();
          assert.notEqual(step, undefined, "the planner made an unexpected provider call");
          if (step instanceof Error) throw step;
          return typeof step === "function" ? await step() : step!;
        },
      };
      invocation += 1;
      const auditDirectory = path.join(workspacePath, `audit-${invocation}`);
      return {
        callCount: () => calls,
        progressEvents: () => [...progressEvents],
        auditDirectory,
        completion: prepareArtifactAccessContext({
          adapter,
          model,
          stageLabel,
          messages,
          auditDirectory,
          auditOptions: {
            stageLabel,
            sessionId,
            workspacePath,
            requiredWholeArtifactReadIds: startOptions?.requiredWholeArtifactReadIds,
            requiredArtifactReadContracts: startOptions?.requiredArtifactReadContracts,
            onProviderProgress: (summary) => {
              progressEvents.push(summary);
            },
          },
          inputBudgetTokens: 100_000,
          activatePlanning: startOptions?.activatePlanning ?? true,
          activationReason: startOptions?.activationReason,
          overBudget: startOptions?.overBudget,
        }),
      };
    },
    readCheckpoint: () => readRunJson<PersistedArtifactAccessState>("conversation-checkpoint.json"),
    readStatus: () => readRunJson<PersistedArtifactAccessState>("status.json"),
    readRunJson,
    listRunDirectories: () => fs.readdir(runsRoot),
    corruptStoredArtifact,
    restoreStoredArtifact,
  };
}

const nonActionPlannerResponse = JSON.stringify({ artifactJson: { note: "not an access action" } });

function artifactRequestResponse(targetStage: string): string {
  return JSON.stringify({
    action: "request_artifacts",
    artifactReadCheckpoint: {
      schemaVersion: "autophysicist-artifact-read-checkpoint-v1",
      targetStage,
      cumulativeFindings: [],
      inspectedEvidence: [],
      unresolvedQuestions: [],
      coverageProgress: {},
    },
    requests: [{
      requestId: "list-current-authority",
      operation: "list",
      reason: "Inspect the registered current authority.",
    }],
  });
}

function artifactReadRequestResponse(targetStage: string): string {
  return JSON.stringify({
    action: "request_artifacts",
    artifactReadCheckpoint: {
      schemaVersion: "autophysicist-artifact-read-checkpoint-v1",
      targetStage,
      cumulativeFindings: [],
      inspectedEvidence: [],
      unresolvedQuestions: [],
      coverageProgress: {},
    },
    requests: [{
      requestId: "read-current-authority",
      operation: "read",
      artifactId: "resume-authority",
      locator: { type: "all" },
      reason: "Exercise the accepted action before its post-retrieval checkpoint.",
    }],
  });
}

function readyStateResponse(targetStage: string): string {
  return JSON.stringify({
    action: "ready",
    scientificStatePack: {
      schemaVersion: "autophysicist-scientific-state-v1",
      targetStage,
      researchTarget: { question: "Can the accepted ready action survive an interrupted final read?" },
      activeClaims: [],
      equations: [],
      dataAssets: [],
      constraints: [],
      unresolvedIssues: [],
      requiredReads: [{
        requestId: "ready-final-read",
        operation: "read",
        artifactId: "resume-authority",
        locator: { type: "all" },
        reason: "Use the exact required authority in the final Scientific State Pack.",
      }],
      coverage: {
        consideredArtifactIds: ["resume-authority"],
        deferredArtifacts: [],
        requiredArtifactBlockers: [],
        conflicts: [],
      },
    },
  });
}

function selectorReadStateResponse(
  targetStage: string,
  pointers: string[],
  withBlocker = false,
): string {
  const response = JSON.parse(readyStateResponse(targetStage)) as {
    scientificStatePack: {
      requiredReads: unknown[];
      coverage: {
        requiredArtifactBlockers: Array<{
          artifactId: string;
          reason: string;
          stageImpact: string;
        }>;
      };
    };
  };
  response.scientificStatePack.requiredReads = pointers.map((pointer, index) => ({
    requestId: `selector-read-${index + 1}`,
    operation: "read",
    artifactId: "resume-authority",
    locator: { type: "json_pointer", value: pointer },
    reason: `Use exact selector ${pointer} in the final stage context.`,
  }));
  if (withBlocker) {
    response.scientificStatePack.coverage.requiredArtifactBlockers = [{
      artifactId: "resume-authority",
      reason: "The planner incorrectly tried to waive a hard selector contract.",
      stageImpact: "The final stage would lack the caller-declared exact selector.",
    }];
  }
  return JSON.stringify(response);
}

/**
 * A ready envelope whose coverage is complete but which neither reads the required
 * artifact nor records a blocker for it, so the required-access gap stays open. The
 * wording changes per round while the mechanical gap set stays identical.
 */
function requiredAccessGapReadyStateResponse(targetStage: string, wording: string): string {
  const response = JSON.parse(readyStateResponse(targetStage)) as {
    scientificStatePack: {
      researchTarget: { question: string };
      unresolvedIssues: string[];
      requiredReads: unknown[];
    };
  };
  response.scientificStatePack.researchTarget.question = wording;
  response.scientificStatePack.unresolvedIssues = [`Round-specific phrasing: ${wording}`];
  response.scientificStatePack.requiredReads = [];
  return JSON.stringify(response);
}

function incompleteCoverageReadyStateResponse(targetStage: string): string {
  const response = JSON.parse(readyStateResponse(targetStage)) as {
    scientificStatePack: { coverage: { consideredArtifactIds: string[] } };
  };
  response.scientificStatePack.coverage.consideredArtifactIds = [];
  return JSON.stringify(response);
}

/**
 * Re-phrase the API-authored prose of a ready envelope without touching its mechanical
 * shape (reads, coverage, blockers), so the same gap set is reported with new wording.
 */
function rewordReadyStateResponse(serializedResponse: string, wording: string): string {
  const response = JSON.parse(serializedResponse) as {
    scientificStatePack: {
      researchTarget: { question: string };
      unresolvedIssues: string[];
    };
  };
  response.scientificStatePack.researchTarget.question = wording;
  response.scientificStatePack.unresolvedIssues = [`Round-specific phrasing: ${wording}`];
  return JSON.stringify(response);
}

function boundedRequiredReadStateResponse(targetStage: string, withBlocker = false): string {
  const response = JSON.parse(readyStateResponse(targetStage)) as {
    scientificStatePack: {
      requiredReads: Array<{ locator: Record<string, unknown> }>;
      coverage: {
        requiredArtifactBlockers: Array<{
          artifactId: string;
          reason: string;
          stageImpact: string;
        }>;
      };
    };
  };
  response.scientificStatePack.requiredReads[0]!.locator = {
    type: "json_pointer",
    value: "/authority",
  };
  if (withBlocker) {
    response.scientificStatePack.coverage.requiredArtifactBlockers = [{
      artifactId: "resume-authority",
      reason: "A bounded read was incorrectly claimed to be enough.",
      stageImpact: "The exact whole object cannot be reproduced.",
    }];
  }
  return JSON.stringify(response);
}

function artifactAccessIdentityMessages(options: {
  createdAt: string;
  receivedAt?: string;
  scientificQuestion: string;
  artifactOrder: Array<"authority-a" | "authority-b">;
  authorityAContent?: string;
  authorityARequired?: boolean;
  authorityASourcePath?: string;
  authorityAMode?: "full" | "metadata";
}): NormalizedModelMessage[] {
  const contentById = {
    "authority-a": options.authorityAContent ?? JSON.stringify({ value: "stable-a" }),
    "authority-b": JSON.stringify({ value: "stable-b" }),
  };
  const pack = buildWorkflowArtifactPack(options.artifactOrder.map((id) => ({
    id,
    label: id === "authority-a" ? "Authority A" : "Authority B",
    content: contentById[id],
    sourcePath: id === "authority-a"
      ? options.authorityASourcePath ?? `${id}.json`
      : `${id}.json`,
    stage: "Artifact Access Stable Identity Test",
    required: id === "authority-a" ? options.authorityARequired ?? true : true,
    mode: id === "authority-a" ? options.authorityAMode ?? "full" : "full",
    preserveId: true,
  })));
  return [{
    role: "system",
    content: [
      "Stable stage contract bootstrap:",
      JSON.stringify({
        schemaVersion: "artifact-access-stable-identity-test-v1",
        createdAt: options.createdAt,
        receivedAt: options.receivedAt ?? options.createdAt,
        scientificQuestion: options.scientificQuestion,
      }, null, 2),
      "Registered authorities:",
      pack.text,
    ].join("\n"),
  }];
}

async function createArtifactAccessIdentityRunner(name: string): Promise<{
  workspacePath: string;
  runsRoot: string;
  run: (messages: NormalizedModelMessage[], steps: PlannerStep[]) => {
    callCount: () => number;
    progressEvents: () => string[];
    completion: Promise<unknown>;
  };
}> {
  const workspacePath = await fs.mkdtemp(path.join(os.tmpdir(), `autophysicist-artifact-identity-${name}-`));
  const sessionId = `artifact-identity-${name}`;
  const stageLabel = "Artifact Access Stable Identity Test";
  const model: ModelConfig = {
    id: "artifact-identity-model",
    label: "Artifact Identity Model",
    provider: "openai-compatible",
    model: "artifact-identity-model",
    baseUrl: "http://127.0.0.1:1",
    contextWindowTokens: 200_000,
    maxOutputTokens: 20_000,
  };
  let invocation = 0;
  return {
    workspacePath,
    runsRoot: path.join(workspacePath, "autophysicist-output", sessionId, "artifact-store", "runs"),
    run: (messages, steps) => {
      const pendingSteps = [...steps];
      const progressEvents: string[] = [];
      let calls = 0;
      const adapter: ChatModelAdapter = {
        complete: async () => {
          calls += 1;
          const step = pendingSteps.shift();
          assert.notEqual(step, undefined, "the identity test made an unexpected provider call");
          if (step instanceof Error) throw step;
          return typeof step === "function" ? await step() : step!;
        },
      };
      invocation += 1;
      return {
        callCount: () => calls,
        progressEvents: () => [...progressEvents],
        completion: prepareArtifactAccessContext({
          adapter,
          model,
          stageLabel,
          messages,
          auditDirectory: path.join(workspacePath, `audit-${invocation}`),
          auditOptions: {
            stageLabel,
            sessionId,
            workspacePath,
            onProviderProgress: (summary) => progressEvents.push(summary),
          },
          inputBudgetTokens: 100_000,
          activatePlanning: true,
        }),
      };
    },
  };
}

test("Artifact-Access repairs a bounded read when a stage declares byte-exact whole-object carry-forward", async () => {
  const fixture = await createArtifactAccessFixture("required-whole-read");
  try {
    const run = fixture.start([
      boundedRequiredReadStateResponse("Artifact Access Resume Test", true),
      readyStateResponse("Artifact Access Resume Test"),
    ], {
      requiredWholeArtifactReadIds: ["resume-authority"],
    });
    const result = await run.completion as { used?: boolean } | undefined;
    assert.equal(run.callCount(), 2, "the bounded selector must trigger one API repair round");
    assert.equal(result?.used, true);
    const checkpoint = await fixture.readCheckpoint();
    assert.equal(checkpoint.lastCompletedRound, 2);
  } finally {
    await fs.rm(fixture.workspacePath, { recursive: true, force: true });
  }
});

test("Artifact-Access repairs the wrong hard selector even when a blocker tries to waive it", async () => {
  const fixture = await createArtifactAccessFixture("required-selector-wrong-pointer");
  try {
    const requiredArtifactReadContracts: RequiredScientificStateArtifactReadContract[] = [{
      artifactId: "resume-authority",
      locator: { type: "json_pointer", value: "/details" },
    }];
    const run = fixture.start([
      selectorReadStateResponse("Artifact Access Resume Test", ["/authority"], true),
      selectorReadStateResponse("Artifact Access Resume Test", ["/details"]),
    ], { requiredArtifactReadContracts });
    const result = await run.completion as { used?: boolean } | undefined;
    assert.equal(run.callCount(), 2, "a different bounded selector must trigger one API repair round");
    assert.equal(result?.used, true);
    assert.equal((await fixture.readCheckpoint()).lastCompletedRound, 2);
  } finally {
    await fs.rm(fixture.workspacePath, { recursive: true, force: true });
  }
});

test("Artifact-Access repairs a ready state that omits one of several hard selectors", async () => {
  const fixture = await createArtifactAccessFixture("required-selector-missing-one");
  try {
    const requiredArtifactReadContracts: RequiredScientificStateArtifactReadContract[] = [
      { artifactId: "resume-authority", locator: { type: "json_pointer", value: "/authority" } },
      { artifactId: "resume-authority", locator: { type: "json_pointer", value: "/details" } },
    ];
    const run = fixture.start([
      selectorReadStateResponse("Artifact Access Resume Test", ["/authority"]),
      selectorReadStateResponse("Artifact Access Resume Test", ["/authority", "/details"]),
    ], { requiredArtifactReadContracts });
    const result = await run.completion as { used?: boolean } | undefined;
    assert.equal(run.callCount(), 2, "one missing selector must keep the ready state incomplete");
    assert.equal(result?.used, true);
  } finally {
    await fs.rm(fixture.workspacePath, { recursive: true, force: true });
  }
});

test("Artifact-Access accepts a whole read as a lossless superset of hard selectors", async () => {
  const fixture = await createArtifactAccessFixture("required-selector-whole-superset");
  try {
    const run = fixture.start([
      readyStateResponse("Artifact Access Resume Test"),
    ], {
      requiredArtifactReadContracts: [{
        artifactId: "resume-authority",
        locator: { type: "json_pointer", value: "/details" },
      }],
    });
    const result = await run.completion as { used?: boolean } | undefined;
    assert.equal(run.callCount(), 1);
    assert.equal(result?.used, true);
  } finally {
    await fs.rm(fixture.workspacePath, { recursive: true, force: true });
  }
});

test("changing the hard selector contract creates a new cache identity instead of reusing old ready state", async () => {
  const fixture = await createArtifactAccessFixture("required-selector-cache-identity");
  try {
    const first = fixture.start([
      selectorReadStateResponse("Artifact Access Resume Test", ["/authority"]),
    ]);
    await first.completion;
    assert.equal(first.callCount(), 1);
    assert.equal((await fixture.listRunDirectories()).length, 1);

    const second = fixture.start([
      selectorReadStateResponse("Artifact Access Resume Test", ["/details"]),
    ], {
      requiredArtifactReadContracts: [{
        artifactId: "resume-authority",
        locator: { type: "json_pointer", value: "/details" },
      }],
    });
    await second.completion;
    assert.equal(second.callCount(), 1, "the changed selector contract must invoke the planner from round one");
    assert.equal(
      (await fixture.listRunDirectories()).length,
      2,
      "the old ready run must remain as audit history under its previous cache key",
    );
  } finally {
    await fs.rm(fixture.workspacePath, { recursive: true, force: true });
  }
});

test("Artifact-Access resumes one checkpoint when only bootstrap time and artifact registration order change", async () => {
  const fixture = await createArtifactAccessIdentityRunner("transient-order");
  try {
    const first = fixture.run(artifactAccessIdentityMessages({
      createdAt: "2026-01-01T00:00:00.000Z",
      receivedAt: "2026-01-01T00:00:01.000Z",
      scientificQuestion: "Does the same durable scientific contract resume?",
      artifactOrder: ["authority-a", "authority-b"],
    }), [
      nonActionPlannerResponse,
      new Error("simulated restart after stable round one"),
    ]);
    await assert.rejects(first.completion, /simulated restart after stable round one/);
    assert.equal(first.callCount(), 2);
    assert.equal((await fs.readdir(fixture.runsRoot)).length, 1);

    const resumed = fixture.run(artifactAccessIdentityMessages({
      createdAt: "2036-12-31T23:59:59.999Z",
      receivedAt: "2037-01-01T00:00:00.999Z",
      scientificQuestion: "Does the same durable scientific contract resume?",
      artifactOrder: ["authority-b", "authority-a"],
    }), [nonActionPlannerResponse]);
    assert.equal(await resumed.completion, undefined);
    assert.equal(
      resumed.callCount(),
      1,
      "a transport-only timestamp and registration reorder must resume at nextRound=2",
    );
    assert.equal((await fs.readdir(fixture.runsRoot)).length, 1, "the same identity must reuse one run directory");
    assert.equal(
      resumed.progressEvents().some((event) => event.includes("checkpoint round 2")),
      true,
      "the provider must be told that the durable conversation resumed at round two",
    );
  } finally {
    await fs.rm(fixture.workspacePath, { recursive: true, force: true });
  }
});

test("Artifact-Access starts a new cache run when scientific contract text or artifact SHA changes", async () => {
  const fixture = await createArtifactAccessIdentityRunner("scientific-drift");
  try {
    const baseline = fixture.run(artifactAccessIdentityMessages({
      createdAt: "2026-01-01T00:00:00.000Z",
      scientificQuestion: "Original load-bearing question",
      artifactOrder: ["authority-a", "authority-b"],
    }), [
      nonActionPlannerResponse,
      new Error("simulated baseline restart"),
    ]);
    await assert.rejects(baseline.completion, /simulated baseline restart/);
    assert.equal((await fs.readdir(fixture.runsRoot)).length, 1);

    const scientificDrift = fixture.run(artifactAccessIdentityMessages({
      createdAt: "2026-01-01T00:00:00.000Z",
      scientificQuestion: "Changed load-bearing question",
      artifactOrder: ["authority-a", "authority-b"],
    }), [nonActionPlannerResponse, nonActionPlannerResponse]);
    assert.equal(await scientificDrift.completion, undefined);
    assert.equal(scientificDrift.callCount(), 2, "changed science must restart at round one");
    assert.equal((await fs.readdir(fixture.runsRoot)).length, 2);
    assert.equal(
      scientificDrift.progressEvents().some((event) => event.includes("resumed the artifact-access conversation")),
      false,
    );

    const artifactDrift = fixture.run(artifactAccessIdentityMessages({
      createdAt: "2026-01-01T00:00:00.000Z",
      scientificQuestion: "Original load-bearing question",
      artifactOrder: ["authority-b", "authority-a"],
      authorityAContent: JSON.stringify({ value: "changed-a" }),
    }), [nonActionPlannerResponse, nonActionPlannerResponse]);
    assert.equal(await artifactDrift.completion, undefined);
    assert.equal(artifactDrift.callCount(), 2, "a changed immutable SHA must restart at round one");
    assert.equal((await fs.readdir(fixture.runsRoot)).length, 3);
    assert.equal(
      artifactDrift.progressEvents().some((event) => event.includes("resumed the artifact-access conversation")),
      false,
    );
  } finally {
    await fs.rm(fixture.workspacePath, { recursive: true, force: true });
  }
});

test("Artifact-Access starts a new cache run when load-bearing artifact registration metadata changes", async () => {
  const fixture = await createArtifactAccessIdentityRunner("registration-metadata-drift");
  const messages = (overrides: Partial<Parameters<typeof artifactAccessIdentityMessages>[0]> = {}) =>
    artifactAccessIdentityMessages({
      createdAt: "2026-01-01T00:00:00.000Z",
      scientificQuestion: "Does authority metadata still describe the same stage contract?",
      artifactOrder: ["authority-a", "authority-b"],
      authorityARequired: false,
      authorityASourcePath: "authority-a.json",
      authorityAMode: "full",
      ...overrides,
    });
  try {
    const variants = [
      messages(),
      messages({ authorityARequired: true }),
      messages({ authorityARequired: true, authorityASourcePath: "moved/authority-a.json" }),
      messages({
        authorityARequired: true,
        authorityASourcePath: "moved/authority-a.json",
        authorityAMode: "metadata",
      }),
    ];
    for (const [index, variant] of variants.entries()) {
      const run = fixture.run(variant, [nonActionPlannerResponse, nonActionPlannerResponse]);
      assert.equal(await run.completion, undefined);
      assert.equal(run.callCount(), 2, `metadata variant ${index + 1} must start at round one`);
      assert.equal((await fs.readdir(fixture.runsRoot)).length, index + 1);
    }
  } finally {
    await fs.rm(fixture.workspacePath, { recursive: true, force: true });
  }
});

test("Artifact-Access restores the consecutive protocol-failure budget across a checkpoint resume", async () => {
  const fixture = await createArtifactAccessFixture("strict-limit");
  try {
    const firstProcess = fixture.start([
      nonActionPlannerResponse,
      new Error("simulated process restart after the first durable checkpoint"),
    ]);
    await assert.rejects(firstProcess.completion, /simulated process restart/);
    assert.equal(firstProcess.callCount(), 2);
    const firstCheckpoint = await fixture.readCheckpoint();
    assert.equal(firstCheckpoint.schemaVersion, "autophysicist-artifact-access-conversation-v4");
    assert.equal(firstCheckpoint.lastCompletedRound, 1);
    assert.equal(firstCheckpoint.nextRound, 2);
    assert.equal(firstCheckpoint.consecutiveProtocolFailures, 1);

    const resumedProcess = fixture.start([nonActionPlannerResponse]);
    assert.equal(await resumedProcess.completion, undefined);
    assert.equal(
      resumedProcess.callCount(),
      1,
      "the resumed process must spend only the one remaining consecutive-failure allowance",
    );
    const checkpoint = await fixture.readCheckpoint();
    assert.equal(checkpoint.lastCompletedRound, 2);
    assert.equal(checkpoint.nextRound, 3);
    assert.equal(checkpoint.consecutiveProtocolFailures, 2);
    const status = await fixture.readStatus();
    assert.equal(status.status, "protocol_fallback");
    assert.equal(status.consecutiveProtocolFailures, 2);
    assert.match(status.reason ?? "", /strict protocol-failure limit is 2/);
  } finally {
    await fs.rm(fixture.workspacePath, { recursive: true, force: true });
  }
});

test("one usable Artifact-Access envelope durably resets the resumed consecutive-failure count", async () => {
  const fixture = await createArtifactAccessFixture("usable-reset");
  try {
    const firstProcess = fixture.start([
      nonActionPlannerResponse,
      new Error("simulated first restart"),
    ]);
    await assert.rejects(firstProcess.completion, /simulated first restart/);
    assert.equal((await fixture.readCheckpoint()).consecutiveProtocolFailures, 1);

    const usableProcess = fixture.start([
      artifactRequestResponse("Artifact Access Resume Test"),
      new Error("simulated restart after the usable envelope checkpoint"),
    ]);
    await assert.rejects(usableProcess.completion, /simulated restart after the usable envelope checkpoint/);
    assert.equal(usableProcess.callCount(), 2);
    const resetCheckpoint = await fixture.readCheckpoint();
    assert.equal(resetCheckpoint.lastCompletedRound, 2);
    assert.equal(resetCheckpoint.nextRound, 3);
    assert.equal(
      resetCheckpoint.consecutiveProtocolFailures,
      0,
      "a usable request_artifacts envelope must reset and persist the consecutive-failure state",
    );

    const afterReset = fixture.start([nonActionPlannerResponse, nonActionPlannerResponse]);
    assert.equal(await afterReset.completion, undefined);
    assert.equal(
      afterReset.callCount(),
      2,
      "after the durable reset, two new consecutive failures are required",
    );
    const finalStatus = await fixture.readStatus();
    assert.equal(finalStatus.lastCompletedRound, 4);
    assert.equal(finalStatus.consecutiveProtocolFailures, 2);
  } finally {
    await fs.rm(fixture.workspacePath, { recursive: true, force: true });
  }
});

test("accepted request_artifacts survives a retrieval-before-checkpoint interruption and replays on restart", async () => {
  const fixture = await createArtifactAccessFixture("accepted-request-replay");
  try {
    const firstProcess = fixture.start([
      nonActionPlannerResponse,
      new Error("simulated restart with one prior protocol failure"),
    ]);
    await assert.rejects(firstProcess.completion, /one prior protocol failure/);
    assert.equal((await fixture.readCheckpoint()).consecutiveProtocolFailures, 1);

    const interruptedRetrieval = fixture.start([
      async () => {
        await fixture.corruptStoredArtifact();
        return artifactReadRequestResponse("Artifact Access Resume Test");
      },
    ]);
    await assert.rejects(interruptedRetrieval.completion, /SHA-256 integrity check/);
    assert.equal(interruptedRetrieval.callCount(), 1);
    const acceptedCheckpoint = await fixture.readCheckpoint();
    assert.equal(acceptedCheckpoint.lastCompletedRound, 2);
    assert.equal(acceptedCheckpoint.nextRound, 3);
    assert.equal(acceptedCheckpoint.consecutiveProtocolFailures, 0);
    assert.equal(acceptedCheckpoint.acceptedEnvelope?.action, "request_artifacts");
    const acceptedStatus = await fixture.readStatus();
    assert.equal(acceptedStatus.consecutiveProtocolFailures, 0);
    assert.equal(acceptedStatus.acceptedEnvelopeAction, "request_artifacts");
    assert.equal(acceptedStatus.acceptedEnvelopeRound, 2);

    await fixture.restoreStoredArtifact();
    const resumed = fixture.start([nonActionPlannerResponse, nonActionPlannerResponse]);
    assert.equal(await resumed.completion, undefined);
    assert.equal(
      resumed.callCount(),
      2,
      "the resumed accepted read must replay without a provider call, then receive two fresh failure allowances",
    );
    const replayedRetrieval = await fixture.readRunJson<{
      round?: number;
      results?: Array<{ requestId?: string; status?: string }>;
    }>("retrieval-002.json");
    assert.equal(replayedRetrieval.round, 2);
    assert.deepEqual(replayedRetrieval.results?.map((result) => [result.requestId, result.status]), [
      ["read-current-authority", "ok"],
    ]);
    const finalStatus = await fixture.readStatus();
    assert.equal(finalStatus.lastCompletedRound, 4);
    assert.equal(finalStatus.consecutiveProtocolFailures, 2);
  } finally {
    await fixture.restoreStoredArtifact();
    await fs.rm(fixture.workspacePath, { recursive: true, force: true });
  }
});

test("accepted ready envelope survives final-read interruption and completes without another provider turn", async () => {
  const fixture = await createArtifactAccessFixture("accepted-ready-replay");
  try {
    const firstProcess = fixture.start([
      nonActionPlannerResponse,
      new Error("simulated restart before the ready envelope"),
    ]);
    await assert.rejects(firstProcess.completion, /before the ready envelope/);
    assert.equal((await fixture.readCheckpoint()).consecutiveProtocolFailures, 1);

    const interruptedReady = fixture.start([
      async () => {
        await fixture.corruptStoredArtifact();
        return readyStateResponse("Artifact Access Resume Test");
      },
    ]);
    await assert.rejects(interruptedReady.completion, /SHA-256 integrity check/);
    assert.equal(interruptedReady.callCount(), 1);
    const acceptedCheckpoint = await fixture.readCheckpoint();
    assert.equal(acceptedCheckpoint.lastCompletedRound, 2);
    assert.equal(acceptedCheckpoint.nextRound, 3);
    assert.equal(acceptedCheckpoint.consecutiveProtocolFailures, 0);
    assert.equal(acceptedCheckpoint.acceptedEnvelope?.action, "ready");
    const acceptedStatus = await fixture.readStatus();
    assert.equal(acceptedStatus.acceptedEnvelopeAction, "ready");
    assert.equal(acceptedStatus.acceptedEnvelopeRound, 2);

    await fixture.restoreStoredArtifact();
    const resumed = fixture.start([]);
    const completed = await resumed.completion as { used?: boolean; requestRounds?: number } | undefined;
    assert.equal(resumed.callCount(), 0, "the durable ready envelope must replay without another provider turn");
    assert.equal(completed?.used, true);
    assert.equal(completed?.requestRounds, 2);
    const finalStatus = await fixture.readStatus();
    assert.equal(finalStatus.status, "ready");
    assert.equal(finalStatus.lastCompletedRound, 2);
    assert.equal(finalStatus.consecutiveProtocolFailures, 0);
    const consumedCheckpoint = await fixture.readCheckpoint();
    assert.equal(
      consumedCheckpoint.acceptedEnvelope,
      undefined,
      "a successfully materialized ready context must physically remove its accepted envelope",
    );
    assert.equal(consumedCheckpoint.acceptedEnvelopeDisposition, "consumed");
    assert.equal(consumedCheckpoint.consumedEnvelope?.action, "ready");
    assert.equal(consumedCheckpoint.consumedEnvelope?.round, 2);
    assert.ok(consumedCheckpoint.consumedEnvelope?.consumedAt);
  } finally {
    await fixture.restoreStoredArtifact();
    await fs.rm(fixture.workspacePath, { recursive: true, force: true });
  }
});

test("ready mechanical repair clears the pending envelope before restart instead of replaying stale ready state", async () => {
  const fixture = await createArtifactAccessFixture("ready-repair-clears-pending");
  try {
    const interruptedAfterRepair = fixture.start([
      incompleteCoverageReadyStateResponse("Artifact Access Resume Test"),
      new Error("simulated restart after the durable ready repair checkpoint"),
    ]);
    await assert.rejects(interruptedAfterRepair.completion, /durable ready repair checkpoint/);
    assert.equal(interruptedAfterRepair.callCount(), 2);
    const repairCheckpoint = await fixture.readCheckpoint();
    assert.equal(repairCheckpoint.lastCompletedRound, 1);
    assert.equal(repairCheckpoint.nextRound, 2);
    assert.equal(repairCheckpoint.consecutiveProtocolFailures, 0);
    assert.equal(
      repairCheckpoint.acceptedEnvelope,
      undefined,
      "writing the mechanical repair prompt must physically clear the no-longer-pending ready envelope",
    );
    assert.equal(
      repairCheckpoint.latestNotice?.schemaVersion,
      "autophysicist-state-coverage-repair-v1",
    );
    const repairStatus = await fixture.readStatus();
    assert.equal(repairStatus.acceptedEnvelopeAction, undefined);
    assert.equal(repairStatus.acceptedEnvelopeRound, undefined);

    const resumed = fixture.start([nonActionPlannerResponse, nonActionPlannerResponse]);
    assert.equal(await resumed.completion, undefined);
    assert.equal(resumed.callCount(), 2);
    assert.equal(
      resumed.progressEvents().some((event) => event.includes("replaying the durable accepted")),
      false,
      "restart must continue from the repair prompt, not replay the superseded ready envelope",
    );
    const finalStatus = await fixture.readStatus();
    assert.equal(finalStatus.lastCompletedRound, 3);
    assert.equal(finalStatus.consecutiveProtocolFailures, 2);
  } finally {
    await fs.rm(fixture.workspacePath, { recursive: true, force: true });
  }
});

test("Artifact-Access activation is direct-first: force requests activate planning only at or above the budget fraction", () => {
  assert.equal(ARTIFACT_ACCESS_FORCE_MIN_BUDGET_FRACTION, 1);
  const overBudget = resolveArtifactAccessActivation({
    overBudget: true,
    prepared: 120_000,
    budget: 100_000,
    mode: "force_requested",
  });
  assert.equal(overBudget.activate, true);
  assert.equal(overBudget.reason, "over_budget");

  const forcedBelowDefaultFraction = resolveArtifactAccessActivation({
    overBudget: false,
    prepared: 90_000,
    budget: 100_000,
    mode: "force_requested",
  });
  assert.equal(forcedBelowDefaultFraction.activate, false, "the default fraction 1.0 means overflow only");
  assert.equal(forcedBelowDefaultFraction.reason, "skipped_below_fraction");
  assert.equal(forcedBelowDefaultFraction.forceThresholdTokens, 100_000);

  const forcedAboveOperatorFraction = resolveArtifactAccessActivation({
    overBudget: false,
    prepared: 90_000,
    budget: 100_000,
    mode: "force_requested",
    forceMinBudgetFraction: 0.6,
  });
  assert.equal(forcedAboveOperatorFraction.activate, true);
  assert.equal(forcedAboveOperatorFraction.reason, "forced_above_fraction");
  assert.equal(forcedAboveOperatorFraction.forceThresholdTokens, 60_000);

  const notRequested = resolveArtifactAccessActivation({
    overBudget: false,
    prepared: 99_999,
    budget: 100_000,
    mode: "overflow_only",
    forceMinBudgetFraction: 0,
  });
  assert.equal(notRequested.activate, false);
  assert.equal(notRequested.reason, "not_requested");

  const legacyAlwaysForce = resolveArtifactAccessActivation({
    overBudget: false,
    prepared: 1,
    budget: 100_000,
    mode: "force_requested",
    forceMinBudgetFraction: 0,
  });
  assert.equal(legacyAlwaysForce.activate, true, "fraction 0 restores the legacy always-plan-when-forced behaviour");
  assert.equal(legacyAlwaysForce.reason, "forced_above_fraction");
});

test("the artifact-access force fraction override accepts only explicit values below 1", () => {
  assert.equal(resolveArtifactAccessForceMinBudgetFraction(undefined), 1);
  assert.equal(resolveArtifactAccessForceMinBudgetFraction(""), 1);
  assert.equal(resolveArtifactAccessForceMinBudgetFraction("1"), 1);
  assert.equal(resolveArtifactAccessForceMinBudgetFraction("1.5"), 1);
  assert.equal(resolveArtifactAccessForceMinBudgetFraction("-0.2"), 1);
  assert.equal(resolveArtifactAccessForceMinBudgetFraction("abc"), 1);
  assert.equal(resolveArtifactAccessForceMinBudgetFraction("0.6"), 0.6);
  assert.equal(resolveArtifactAccessForceMinBudgetFraction(" 0 "), 0);
});

test("a gap-notice signature depends only on the schema version and the sorted gap set", () => {
  const a = buildArtifactAccessGapNoticeSignature("schema-v1", ["b", "a"]);
  const b = buildArtifactAccessGapNoticeSignature("schema-v1", ["a", "b"]);
  assert.equal(a, b);
  assert.notEqual(a, buildArtifactAccessGapNoticeSignature("schema-v2", ["a", "b"]));
  assert.notEqual(a, buildArtifactAccessGapNoticeSignature("schema-v1", ["a"]));
  const contractA = buildArtifactAccessGapNoticeSignature("schema-v1", [
    { artifactId: "x", locator: { type: "json_pointer", value: "/a" } },
    { artifactId: "x", locator: { type: "json_pointer", value: "/b" } },
  ]);
  const contractB = buildArtifactAccessGapNoticeSignature("schema-v1", [
    { artifactId: "x", locator: { type: "json_pointer", value: "/b" } },
    { artifactId: "x", locator: { type: "json_pointer", value: "/a" } },
  ]);
  assert.equal(contractA, contractB);
});

test("Artifact-Access falls back after three consecutive ready rounds with the same open gap set despite changed wording", async () => {
  const fixture = await createArtifactAccessFixture("repeated-gap-breaker");
  try {
    const run = fixture.start([
      requiredAccessGapReadyStateResponse("Artifact Access Resume Test", "first phrasing"),
      requiredAccessGapReadyStateResponse("Artifact Access Resume Test", "second phrasing"),
      requiredAccessGapReadyStateResponse("Artifact Access Resume Test", "third phrasing"),
    ], { overBudget: false, activationReason: "forced_above_fraction" });
    assert.equal(await run.completion, undefined);
    assert.equal(run.callCount(), 3, "the third identical gap notice must trip the breaker");
    const status = await fixture.readStatus();
    assert.equal(status.status, "protocol_fallback");
    assert.equal(status.repeatedGapNoticeStreak, 3);
    assert.equal(status.activationReason, "forced_above_fraction");
    assert.equal(status.lastCompletedRound, 3);
    assert.match(status.reason ?? "", /same mechanical gap notice/);
    assert.match(status.reason ?? "", /autophysicist-required-artifact-access-repair-v1/);
    assert.match(status.reason ?? "", /resume-authority/);
    const checkpoint = await fixture.readCheckpoint();
    assert.equal(checkpoint.latestNotice?.schemaVersion, "autophysicist-required-artifact-access-repair-v1");
    assert.equal(checkpoint.nextRound, 4);
    assert.equal(checkpoint.repeatedGapNoticeStreak, 3, "the tripped streak must be durable in the checkpoint");
    assert.match(checkpoint.repeatedGapNoticeSignature ?? "", /autophysicist-required-artifact-access-repair-v1/);
  } finally {
    await fs.rm(fixture.workspacePath, { recursive: true, force: true });
  }
});

test("the repeated-gap streak survives a checkpoint resume instead of restarting from zero", async () => {
  const fixture = await createArtifactAccessFixture("repeated-gap-resume");
  try {
    const firstProcess = fixture.start([
      requiredAccessGapReadyStateResponse("Artifact Access Resume Test", "first phrasing"),
      requiredAccessGapReadyStateResponse("Artifact Access Resume Test", "second phrasing"),
      new Error("simulated process restart after the second identical gap round"),
    ], { overBudget: false });
    await assert.rejects(firstProcess.completion, /simulated process restart/);
    assert.equal(firstProcess.callCount(), 3);
    const firstCheckpoint = await fixture.readCheckpoint();
    assert.equal(firstCheckpoint.nextRound, 3);
    assert.equal(firstCheckpoint.repeatedGapNoticeStreak, 2);

    const resumedProcess = fixture.start([
      requiredAccessGapReadyStateResponse("Artifact Access Resume Test", "third phrasing"),
    ], { overBudget: false });
    assert.equal(await resumedProcess.completion, undefined);
    assert.equal(
      resumedProcess.callCount(),
      1,
      "the resumed process must spend only the one remaining identical-gap allowance",
    );
    const status = await fixture.readStatus();
    assert.equal(status.status, "protocol_fallback");
    assert.equal(status.repeatedGapNoticeStreak, 3);
    assert.equal(status.lastCompletedRound, 3);
    assert.match(status.reason ?? "", /same mechanical gap notice/);

    const afterTrip = fixture.start([], { overBudget: false });
    assert.equal(await afterTrip.completion, undefined);
    assert.equal(afterTrip.callCount(), 0, "a resumed already-tripped breaker must not re-enter the planner loop");
    const finalStatus = await fixture.readStatus();
    assert.equal(finalStatus.status, "protocol_fallback");
    assert.equal(finalStatus.repeatedGapNoticeStreak, 3);
    assert.match(finalStatus.reason ?? "", /already recorded 3 consecutive ready rounds/);
  } finally {
    await fs.rm(fixture.workspacePath, { recursive: true, force: true });
  }
});

test("Artifact-Access falls back after three identical hard-selector gap notices with changed wording", async () => {
  const fixture = await createArtifactAccessFixture("repeated-gap-selector-branch");
  try {
    const requiredArtifactReadContracts: RequiredScientificStateArtifactReadContract[] = [{
      artifactId: "resume-authority",
      locator: { type: "json_pointer", value: "/details" },
    }];
    const wrongSelector = selectorReadStateResponse("Artifact Access Resume Test", ["/authority"]);
    const run = fixture.start([
      rewordReadyStateResponse(wrongSelector, "first phrasing"),
      rewordReadyStateResponse(wrongSelector, "second phrasing"),
      rewordReadyStateResponse(wrongSelector, "third phrasing"),
    ], { overBudget: false, requiredArtifactReadContracts });
    assert.equal(await run.completion, undefined);
    assert.equal(run.callCount(), 3, "the third identical selector gap notice must trip the breaker");
    const status = await fixture.readStatus();
    assert.equal(status.status, "protocol_fallback");
    assert.equal(status.repeatedGapNoticeStreak, 3);
    assert.match(status.reason ?? "", /autophysicist-required-artifact-selector-read-repair-v1/);
    assert.match(status.reason ?? "", /\/details/);
    const checkpoint = await fixture.readCheckpoint();
    assert.equal(checkpoint.latestNotice?.schemaVersion, "autophysicist-required-artifact-selector-read-repair-v1");
  } finally {
    await fs.rm(fixture.workspacePath, { recursive: true, force: true });
  }
});

test("Artifact-Access falls back after three identical coverage gap notices with changed wording", async () => {
  const fixture = await createArtifactAccessFixture("repeated-gap-coverage-branch");
  try {
    const incompleteCoverage = incompleteCoverageReadyStateResponse("Artifact Access Resume Test");
    const run = fixture.start([
      rewordReadyStateResponse(incompleteCoverage, "first phrasing"),
      rewordReadyStateResponse(incompleteCoverage, "second phrasing"),
      rewordReadyStateResponse(incompleteCoverage, "third phrasing"),
    ], { overBudget: false });
    assert.equal(await run.completion, undefined);
    assert.equal(run.callCount(), 3, "the third identical coverage gap notice must trip the breaker");
    const status = await fixture.readStatus();
    assert.equal(status.status, "protocol_fallback");
    assert.equal(status.repeatedGapNoticeStreak, 3);
    assert.match(status.reason ?? "", /autophysicist-state-coverage-repair-v1/);
  } finally {
    await fs.rm(fixture.workspacePath, { recursive: true, force: true });
  }
});

test("Artifact-Access falls back after three identical whole-read gap notices with changed wording", async () => {
  const fixture = await createArtifactAccessFixture("repeated-gap-whole-read-branch");
  try {
    const boundedRead = boundedRequiredReadStateResponse("Artifact Access Resume Test");
    const run = fixture.start([
      rewordReadyStateResponse(boundedRead, "first phrasing"),
      rewordReadyStateResponse(boundedRead, "second phrasing"),
      rewordReadyStateResponse(boundedRead, "third phrasing"),
    ], { overBudget: false, requiredWholeArtifactReadIds: ["resume-authority"] });
    assert.equal(await run.completion, undefined);
    assert.equal(run.callCount(), 3, "the third identical whole-read gap notice must trip the breaker");
    const status = await fixture.readStatus();
    assert.equal(status.status, "protocol_fallback");
    assert.equal(status.repeatedGapNoticeStreak, 3);
    assert.match(status.reason ?? "", /autophysicist-required-whole-artifact-read-repair-v1/);
  } finally {
    await fs.rm(fixture.workspacePath, { recursive: true, force: true });
  }
});

test("the repeated-gap breaker is disabled for over-budget calls, which keep the full round allowance", async () => {
  const fixture = await createArtifactAccessFixture("repeated-gap-over-budget");
  try {
    const run = fixture.start([
      requiredAccessGapReadyStateResponse("Artifact Access Resume Test", "first phrasing"),
      requiredAccessGapReadyStateResponse("Artifact Access Resume Test", "second phrasing"),
      requiredAccessGapReadyStateResponse("Artifact Access Resume Test", "third phrasing"),
      requiredAccessGapReadyStateResponse("Artifact Access Resume Test", "fourth phrasing"),
      new Error("simulated stop after the fourth over-budget gap round"),
    ], { overBudget: true, activationReason: "over_budget" });
    await assert.rejects(run.completion, /simulated stop after the fourth over-budget gap round/);
    assert.equal(run.callCount(), 5, "an over-budget planner must not be cut off at the third identical gap");
    const status = await fixture.readStatus();
    assert.equal(status.status, "planning");
    assert.equal(status.activationReason, "over_budget");
  } finally {
    await fs.rm(fixture.workspacePath, { recursive: true, force: true });
  }
});

test("a request_artifacts round resets the repeated-gap streak", async () => {
  const fixture = await createArtifactAccessFixture("repeated-gap-reset");
  try {
    const run = fixture.start([
      requiredAccessGapReadyStateResponse("Artifact Access Resume Test", "first phrasing"),
      requiredAccessGapReadyStateResponse("Artifact Access Resume Test", "second phrasing"),
      artifactRequestResponse("Artifact Access Resume Test"),
      requiredAccessGapReadyStateResponse("Artifact Access Resume Test", "third phrasing"),
      requiredAccessGapReadyStateResponse("Artifact Access Resume Test", "fourth phrasing"),
      requiredAccessGapReadyStateResponse("Artifact Access Resume Test", "fifth phrasing"),
    ], { overBudget: false });
    assert.equal(await run.completion, undefined);
    assert.equal(run.callCount(), 6, "the streak restarts after the request_artifacts round");
    const status = await fixture.readStatus();
    assert.equal(status.status, "protocol_fallback");
    assert.equal(status.repeatedGapNoticeStreak, 3);
    assert.equal(status.lastCompletedRound, 6);
  } finally {
    await fs.rm(fixture.workspacePath, { recursive: true, force: true });
  }
});

test("a changed gap set does not count toward the repeated-gap streak", async () => {
  const fixture = await createArtifactAccessFixture("repeated-gap-changed-set");
  try {
    const run = fixture.start([
      requiredAccessGapReadyStateResponse("Artifact Access Resume Test", "first phrasing"),
      requiredAccessGapReadyStateResponse("Artifact Access Resume Test", "second phrasing"),
      incompleteCoverageReadyStateResponse("Artifact Access Resume Test"),
      requiredAccessGapReadyStateResponse("Artifact Access Resume Test", "third phrasing"),
      readyStateResponse("Artifact Access Resume Test"),
    ], { overBudget: false });
    const result = await run.completion as { used?: boolean } | undefined;
    assert.equal(run.callCount(), 5, "a different notice shape must restart the streak");
    assert.equal(result?.used, true);
  } finally {
    await fs.rm(fixture.workspacePath, { recursive: true, force: true });
  }
});

test("a skipped activation records its reason in the registered_inline status", async () => {
  const fixture = await createArtifactAccessFixture("registered-inline-reason");
  try {
    const run = fixture.start([], { activatePlanning: false, activationReason: "skipped_below_fraction" });
    const result = await run.completion as { used?: boolean; fallbackReason?: string } | undefined;
    assert.equal(run.callCount(), 0, "a skipped activation must not spend a provider turn");
    assert.equal(result?.used, false);
    const status = JSON.parse(
      await fs.readFile(path.join(run.auditDirectory, "artifact-access", "status.json"), "utf8"),
    ) as PersistedArtifactAccessState;
    assert.equal(status.status, "registered_inline");
    assert.equal(status.activationReason, "skipped_below_fraction");
  } finally {
    await fs.rm(fixture.workspacePath, { recursive: true, force: true });
  }
});

test("a required head-window attachment activates Artifact-Access planning even below the force fraction", () => {
  const bounded = resolveArtifactAccessActivation({
    overBudget: false,
    prepared: 10_000,
    budget: 100_000,
    mode: "overflow_only",
    boundedRequiredAttachment: true,
  });
  assert.equal(bounded.activate, true);
  assert.equal(bounded.reason, "bounded_required_attachment");
  const overBudgetFirst = resolveArtifactAccessActivation({
    overBudget: true,
    prepared: 120_000,
    budget: 100_000,
    mode: "overflow_only",
    boundedRequiredAttachment: true,
  });
  assert.equal(overBudgetFirst.reason, "over_budget");
  const notBounded = resolveArtifactAccessActivation({
    overBudget: false,
    prepared: 10_000,
    budget: 100_000,
    mode: "overflow_only",
    boundedRequiredAttachment: false,
  });
  assert.equal(notBounded.activate, false);
  assert.equal(notBounded.reason, "not_requested");
});

test("an optional head-window attachment also activates planning, under its own reason", () => {
  const optional = resolveArtifactAccessActivation({
    overBudget: false,
    prepared: 10_000,
    budget: 100_000,
    mode: "overflow_only",
    boundedAttachment: true,
  });
  assert.equal(optional.activate, true);
  assert.equal(optional.reason, "bounded_attachment");
  const required = resolveArtifactAccessActivation({
    overBudget: false,
    prepared: 10_000,
    budget: 100_000,
    mode: "overflow_only",
    boundedAttachment: true,
    boundedRequiredAttachment: true,
  });
  assert.equal(required.reason, "bounded_required_attachment");
});
