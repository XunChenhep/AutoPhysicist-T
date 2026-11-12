import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { OrchestratorService } from "../src/services/orchestrator.js";
import { buildCodeGenerationValidationContext } from "../src/services/codeGenerationArtifact.js";
import {
  CODE_GENERATION_CHECKPOINT_CACHE_DIRECTORY_NAME,
  CODE_GENERATION_CHECKPOINT_CACHE_INDEX_FILE_NAME,
  CODE_GENERATION_CHECKPOINT_CACHE_SCHEMA_VERSION,
  CODE_GENERATION_CHECKPOINT_REUSE_ENV,
  CODE_GENERATION_INTEGRATION_REVIEW_REJECTED_SCHEMA_VERSION,
  CODE_GENERATION_MANIFEST_REJECTED_FILE_NAME,
  CODE_GENERATION_MANIFEST_REJECTED_SCHEMA_VERSION,
} from "../src/services/workflow/codeGenerationCheckpointCache.js";
import type { ModelConfig, ResearchSession } from "../src/types.js";
import {
  fixtureAssemblyReviewResponse,
  fixtureContextInput,
  fixtureManifest,
  fixtureManifestResponse,
  fixtureNeedsRevisionReviewResponse,
  fixturePassedReviewResponse,
  fixtureScienceSource,
  fixtureWholeModuleResponse,
  fixtureWholePackageResponse,
} from "./codeGenerationPackageFixture.js";

// Every call in package authoring is driven through the stubbed chair-failover transport,
// keyed by the exact stage label the engine emits. A label without a scripted response is
// a test failure: the engine must never reach a model call the scenario did not expect.
const MANIFEST = "Code Generation [package manifest]";
const PACKAGE = "Code Generation [complete package]";
const MODULE_SCIENCE = "Code Generation [complete module: science.py]";
const ASSEMBLY_SCIENCE = "Code Generation [module assembly review 1: science.py]";
const REVIEW_1 = "Code Generation [integration review 1]";
const REVIEW_2 = "Code Generation [integration review 2]";

// Byte-identical across every run of one scenario so the input fingerprint is stable.
const ROUTING_HANDOFF =
  "Routing handoff fixture: accepted Program Data Preparation and Program Planning Handoff registrations.";

const model = {
  id: "test-model",
  label: "Test Model",
  provider: "openai-compatible",
  model: "test-model",
  baseUrl: "http://127.0.0.1:1",
} as ModelConfig;

interface StageCall {
  label: string;
  messages: Array<{ role: string; content: string }>;
}

interface PackageResult {
  chair: ModelConfig;
  program: { files: Array<{ path: string; content: string }> };
}

interface PackageInternals {
  completeWorkflowStageWithChairFailover(
    session: ResearchSession,
    models: ModelConfig[],
    chairId: string,
    stageLabel: string,
    buildMessages: (model: ModelConfig) => Array<{ role: string; content: string }>,
  ): Promise<{ chair: ModelConfig; completion: string }>;
  generateProgramPackage(
    session: ResearchSession,
    models: ModelConfig[],
    preferredChairId: string,
    routingHandoff: string,
    paperStyle: string,
    repairFeedback: string,
    validationContext: unknown,
    repairPacketSha256: string,
    onProgress: undefined,
    signal: undefined,
    candidateOutputRoot: string,
  ): Promise<PackageResult>;
}

function createHarness(workspacePath: string, script: Record<string, string[]>) {
  const service = new OrchestratorService(
    {
      loadSettings: async () => ({ workspacePath }),
      saveSession: async (session: ResearchSession) => session,
      appendMessage: () => undefined,
      logMessageActivity: () => undefined,
    } as never,
    {} as never,
    {} as never,
    {} as never,
  );
  const calls: StageCall[] = [];
  const queues = new Map(Object.entries(script).map(([label, responses]) => [label, [...responses]] as const));
  const internal = service as unknown as PackageInternals;
  internal.completeWorkflowStageWithChairFailover = async (_session, _models, _chairId, stageLabel, buildMessages) => {
    const messages = buildMessages(model);
    calls.push({ label: stageLabel, messages });
    const completion = queues.get(stageLabel)?.shift();
    if (completion === undefined) throw new Error(`No scripted response for ${stageLabel}.`);
    return { chair: model, completion };
  };
  return {
    internal,
    calls,
    labels: () => calls.map((call) => call.label),
  };
}

function researchSession(workspacePath: string, id: string): ResearchSession {
  return {
    id,
    workspacePath,
    title: "Code Generation checkpoint reuse",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    messages: [],
    activity: [],
    workflow: { stage: "program_generation", paperStyle: "article", programs: [] },
  } as unknown as ResearchSession;
}

function canonicalRoot(workspacePath: string, sessionId: string): string {
  return path.join(workspacePath, "autophysicist-output", sessionId);
}

async function runPackage(
  harness: ReturnType<typeof createHarness>,
  workspacePath: string,
  sessionId: string,
  pendingName: string,
): Promise<{ result: PackageResult; pendingRoot: string }> {
  const pendingRoot = path.join(canonicalRoot(workspacePath, sessionId), pendingName);
  await fs.promises.mkdir(pendingRoot, { recursive: true });
  const validationContext = buildCodeGenerationValidationContext(fixtureContextInput());
  assert.deepEqual(validationContext.contextIssues, []);
  const result = await harness.internal.generateProgramPackage(
    researchSession(workspacePath, sessionId),
    [model],
    model.id,
    ROUTING_HANDOFF,
    "article",
    "",
    validationContext,
    "",
    undefined,
    undefined,
    pendingRoot,
  );
  return { result, pendingRoot };
}

async function readJson(filePath: string): Promise<Record<string, unknown>> {
  return JSON.parse(await fs.promises.readFile(filePath, "utf8")) as Record<string, unknown>;
}

async function onlyPackageDirectory(pendingRoot: string): Promise<string> {
  const packagesRoot = path.join(pendingRoot, "program", "code-generation", "packages");
  const entries = await fs.promises.readdir(packagesRoot);
  assert.equal(entries.length, 1, `expected exactly one package directory under ${packagesRoot}`);
  return path.join(packagesRoot, entries[0]);
}

async function makeWorkspace(t: { after(fn: () => Promise<void>): void }, prefix: string): Promise<string> {
  const workspacePath = await fs.promises.mkdtemp(path.join(os.tmpdir(), prefix));
  t.after(async () => {
    await fs.promises.rm(workspacePath, { recursive: true, force: true });
  });
  return workspacePath;
}

test("a closure failure followed by an operator retry of byte-identical inputs reuses the persisted checkpoints: zero manifest or package calls, one integration review", async (t) => {
  const workspacePath = await makeWorkspace(t, "autophysicist-cg-checkpoint-reuse-");
  const sessionId = "cg-checkpoint-reuse";
  const canonical = canonicalRoot(workspacePath, sessionId);

  // Run A: manifest, whole package, review 1 -> needs_revision (science.py), module revision,
  // assembly review, review 2 -> needs_revision again -> the stage fails after its one
  // module-revision round.
  const first = createHarness(workspacePath, {
    [MANIFEST]: [fixtureManifestResponse()],
    [PACKAGE]: [fixtureWholePackageResponse()],
    [REVIEW_1]: [fixtureNeedsRevisionReviewResponse("Persist the validation payload before the main payload.")],
    [MODULE_SCIENCE]: [fixtureWholeModuleResponse("revised")],
    [ASSEMBLY_SCIENCE]: [fixtureAssemblyReviewResponse()],
    [REVIEW_2]: [fixtureNeedsRevisionReviewResponse("The second round is still incomplete.")],
  });
  await assert.rejects(
    runPackage(first, workspacePath, sessionId, ".program-generation.pending-a"),
    /did not pass after one API-authored module-revision round/,
  );
  assert.deepEqual(first.labels(), [MANIFEST, PACKAGE, REVIEW_1, MODULE_SCIENCE, ASSEMBLY_SCIENCE, REVIEW_2]);

  // The run's cleanup removes the pending root; before the cache this was the end of every
  // checkpoint written above (byte-identical inputs then reused nothing).
  await fs.promises.rm(path.join(canonical, ".program-generation.pending-a"), { recursive: true, force: true });
  const cacheDirectory = path.join(canonical, "program", CODE_GENERATION_CHECKPOINT_CACHE_DIRECTORY_NAME);
  const cacheEntries = await fs.promises.readdir(cacheDirectory);
  assert.equal(cacheEntries.length, 1);
  const cacheRoot = path.join(cacheDirectory, cacheEntries[0]);
  const index = await readJson(path.join(cacheRoot, CODE_GENERATION_CHECKPOINT_CACHE_INDEX_FILE_NAME));
  assert.equal(index.schemaVersion, CODE_GENERATION_CHECKPOINT_CACHE_SCHEMA_VERSION);
  assert.equal(index.sessionId, sessionId);
  assert.match(String(index.inputFingerprint), /^[a-f0-9]{64}$/);
  assert.equal(cacheEntries[0], String(index.inputFingerprint).slice(0, 24));
  assert.ok(fs.existsSync(path.join(cacheRoot, "package-manifest.json")));
  const cachedPackages = await fs.promises.readdir(path.join(cacheRoot, "packages"));
  assert.equal(cachedPackages.length, 1);
  assert.ok(fs.existsSync(path.join(cacheRoot, "packages", cachedPackages[0], "whole-package.json")));

  // Run B: the operator retries the same inputs in a fresh pending root. Only the
  // integration review is authored again; the manifest and the revised package come back
  // through the existing schemaVersion + fingerprint + re-parse gates.
  const second = createHarness(workspacePath, { [REVIEW_1]: [fixturePassedReviewResponse()] });
  const { result, pendingRoot } = await runPackage(second, workspacePath, sessionId, ".program-generation.pending-b");
  assert.deepEqual(second.labels(), [REVIEW_1]);
  assert.deepEqual(result.program.files.map((file) => file.path).sort(), ["science.py", "top-program.py"]);
  // The revised module travels through the chunk assembler, which terminates the source
  // with one newline; the bytes above that terminator are the API-authored revision.
  assert.equal(
    result.program.files.find((file) => file.path === "science.py")?.content.trimEnd(),
    fixtureScienceSource("revised"),
    "the retry must carry the API-revised module, not the original whole-package source",
  );
  const packageDirectory = await onlyPackageDirectory(pendingRoot);
  const reviewRecord = await readJson(path.join(packageDirectory, "integration-review-001.json"));
  assert.equal(reviewRecord.mechanicalRepairApplied, false);
  assert.ok(fs.existsSync(path.join(packageDirectory, "accepted-package.json")));

  // Off switch: with AP_CODEGEN_CHECKPOINT_REUSE=0 a fresh pending root reuses nothing.
  const previous = process.env[CODE_GENERATION_CHECKPOINT_REUSE_ENV];
  process.env[CODE_GENERATION_CHECKPOINT_REUSE_ENV] = "0";
  t.after(() => {
    if (previous === undefined) delete process.env[CODE_GENERATION_CHECKPOINT_REUSE_ENV];
    else process.env[CODE_GENERATION_CHECKPOINT_REUSE_ENV] = previous;
  });
  const third = createHarness(workspacePath, {
    [MANIFEST]: [fixtureManifestResponse()],
    [PACKAGE]: [fixtureWholePackageResponse()],
    [REVIEW_1]: [fixturePassedReviewResponse()],
  });
  await runPackage(third, workspacePath, sessionId, ".program-generation.pending-c");
  assert.deepEqual(third.labels(), [MANIFEST, PACKAGE, REVIEW_1]);
});

test("a package manifest missing contractCoverage gets exactly one mechanical repair round and the corrected manifest is accepted", async (t) => {
  const workspacePath = await makeWorkspace(t, "autophysicist-cg-manifest-repair-");
  const sessionId = "cg-manifest-repair";
  const incomplete = fixtureManifest();
  delete incomplete.contractCoverage;
  const harness = createHarness(workspacePath, {
    [MANIFEST]: [JSON.stringify({ artifactJson: incomplete }), fixtureManifestResponse()],
    [PACKAGE]: [fixtureWholePackageResponse()],
    [REVIEW_1]: [fixturePassedReviewResponse()],
  });
  const { result, pendingRoot } = await runPackage(harness, workspacePath, sessionId, ".program-generation.pending-a");
  assert.deepEqual(harness.labels(), [MANIFEST, MANIFEST, PACKAGE, REVIEW_1]);
  assert.equal(result.program.files.length, 2);

  const [firstCall, repairCall] = harness.calls;
  assert.equal(firstCall.messages.length, 1);
  assert.equal(firstCall.messages[0].role, "system");
  assert.match(firstCall.messages[0].content, /Available Artifact Store IDs for modules\[\]\.requiredArtifactIds \(engine-enumerated/);
  assert.ok(firstCall.messages[0].content.includes("artifact-authority\nartifact-must-read"));
  assert.match(firstCall.messages[0].content, /modules\[\]\.requiredArtifactIds must contain only exact Artifact Store registration IDs listed by this routing handoff/);

  assert.equal(repairCall.messages.length, 2);
  assert.equal(repairCall.messages[0].content, firstCall.messages[0].content, "the repair round re-sends the original prompt verbatim");
  const repair = repairCall.messages[1];
  assert.equal(repair.role, "user");
  assert.match(repair.content, /Mechanical validation rejected the previous Code Generation \[package manifest\] response/);
  assert.match(repair.content, /not a new scientific review/);
  assert.match(repair.content, /manifest\.contractCoverage is missing/);
  assert.match(repair.content, /engine-enumerated exact set\): artifact-authority, artifact-must-read/);
  assert.ok(repair.content.includes(JSON.stringify({ artifactJson: incomplete })), "the rejected response travels verbatim");

  const sidecar = await readJson(path.join(pendingRoot, "program", "code-generation", CODE_GENERATION_MANIFEST_REJECTED_FILE_NAME));
  assert.equal(sidecar.schemaVersion, CODE_GENERATION_MANIFEST_REJECTED_SCHEMA_VERSION);
  const attempts = sidecar.attempts as Array<Record<string, unknown>>;
  assert.equal(attempts.length, 1);
  assert.equal(attempts[0].attempt, 1);
  assert.equal(attempts[0].modelId, model.id);
  assert.ok((attempts[0].issues as string[]).some((issue) => issue.includes("manifest.contractCoverage is missing")));
  assert.equal(attempts[0].rawResponse, JSON.stringify({ artifactJson: incomplete }));
});

test("a passed integration review over a module record with unresolved issues gets one neutral repair round; the API's needs_revision verdict is then accepted and the revised package passes", async (t) => {
  const workspacePath = await makeWorkspace(t, "autophysicist-cg-review-repair-");
  const sessionId = "cg-review-repair";
  const harness = createHarness(workspacePath, {
    [MANIFEST]: [fixtureManifestResponse()],
    [PACKAGE]: [fixtureWholePackageResponse({ scienceUnresolvedIssues: ["Validation payload persistence is incomplete."] })],
    [REVIEW_1]: [
      fixturePassedReviewResponse(),
      fixtureNeedsRevisionReviewResponse("Complete the validation payload persistence."),
    ],
    [MODULE_SCIENCE]: [fixtureWholeModuleResponse("repaired")],
    [ASSEMBLY_SCIENCE]: [fixtureAssemblyReviewResponse()],
    [REVIEW_2]: [fixturePassedReviewResponse()],
  });
  const { result, pendingRoot } = await runPackage(harness, workspacePath, sessionId, ".program-generation.pending-a");
  assert.deepEqual(harness.labels(), [MANIFEST, PACKAGE, REVIEW_1, REVIEW_1, MODULE_SCIENCE, ASSEMBLY_SCIENCE, REVIEW_2]);
  assert.equal(
    result.program.files.find((file) => file.path === "science.py")?.content.trimEnd(),
    fixtureScienceSource("repaired"),
  );

  const repairCall = harness.calls[3];
  assert.equal(repairCall.messages.length, 2);
  assert.equal(repairCall.messages[0].content, harness.calls[2].messages[0].content);
  const repair = repairCall.messages[1];
  assert.equal(repair.role, "user");
  assert.match(repair.content, /Mechanical validation rejected the previous Code Generation \[integration review 1\] response/);
  assert.match(repair.content, /passed integration review retains unresolved module record science\.py/);
  assert.ok(repair.content.includes(
    'Engine-recorded module-generation records (engine counts, not judgements): [{"path":"top-program.py","unresolvedIssueCount":0},{"path":"science.py","unresolvedIssueCount":1}]',
  ));
  assert.match(repair.content, /status=passed is mechanically invalid while any listed unresolvedIssueCount is non-zero/);
  assert.match(repair.content, /The API decides between status=needs_revision/);
  assert.match(repair.content, /and status=blocked_upstream \(one exact accepted upstreamRepairRouteId/);
  assert.ok(repair.content.includes(fixturePassedReviewResponse()));

  const packageDirectory = await onlyPackageDirectory(pendingRoot);
  const sidecar = await readJson(path.join(packageDirectory, "integration-review-001.rejected.json"));
  assert.equal(sidecar.schemaVersion, CODE_GENERATION_INTEGRATION_REVIEW_REJECTED_SCHEMA_VERSION);
  assert.equal(sidecar.reviewRound, 1);
  assert.deepEqual(sidecar.moduleUnresolvedIssueCounts, [
    { path: "top-program.py", unresolvedIssueCount: 0 },
    { path: "science.py", unresolvedIssueCount: 1 },
  ]);
  const attempts = sidecar.attempts as Array<Record<string, unknown>>;
  assert.equal(attempts.length, 1);
  assert.ok((attempts[0].issues as string[]).some((issue) => issue.includes("retains unresolved module record science.py")));
  assert.equal(attempts[0].rawResponse, fixturePassedReviewResponse());

  const firstReview = await readJson(path.join(packageDirectory, "integration-review-001.json"));
  assert.equal(firstReview.mechanicalRepairApplied, true);
  assert.equal((firstReview.review as Record<string, unknown>).status, "needs_revision");
  const secondReview = await readJson(path.join(packageDirectory, "integration-review-002.json"));
  assert.equal(secondReview.mechanicalRepairApplied, false);
  assert.equal((secondReview.review as Record<string, unknown>).status, "passed");
  assert.ok(!fs.existsSync(path.join(packageDirectory, "integration-review-002.rejected.json")));
});

test("a second mechanical rejection of the integration review is the unchanged stage failure", async (t) => {
  const workspacePath = await makeWorkspace(t, "autophysicist-cg-review-second-failure-");
  const sessionId = "cg-review-second-failure";
  const harness = createHarness(workspacePath, {
    [MANIFEST]: [fixtureManifestResponse()],
    [PACKAGE]: [fixtureWholePackageResponse({ scienceUnresolvedIssues: ["Validation payload persistence is incomplete."] })],
    [REVIEW_1]: [fixturePassedReviewResponse(), fixturePassedReviewResponse()],
  });
  await assert.rejects(
    runPackage(harness, workspacePath, sessionId, ".program-generation.pending-a"),
    (error: unknown) =>
      error instanceof Error &&
      /does not close the accepted package contract/.test(error.message) &&
      /retains unresolved module record science\.py/.test(error.message),
  );
  assert.deepEqual(harness.labels(), [MANIFEST, PACKAGE, REVIEW_1, REVIEW_1]);
  const pendingRoot = path.join(canonicalRoot(workspacePath, sessionId), ".program-generation.pending-a");
  const packageDirectory = await onlyPackageDirectory(pendingRoot);
  const sidecar = await readJson(path.join(packageDirectory, "integration-review-001.rejected.json"));
  const attempts = sidecar.attempts as Array<Record<string, unknown>>;
  assert.deepEqual(attempts.map((attempt) => attempt.attempt), [1, 2]);
  assert.ok(!fs.existsSync(path.join(packageDirectory, "integration-review-001.json")));
});
