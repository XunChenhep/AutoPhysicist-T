import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import {
  OrchestratorService,
  WORKFLOW_DUAL_ARTIFACT_RULE,
  collectArtifactJsonMaterializationDiff,
} from "../src/services/orchestrator.js";
import {
  PROGRAM_PLANNING_HANDOFF_MESSAGES,
  buildProgramPlanningHandoffValidationContext,
  materializeProgramPlanningHandoffArtifactJson,
  validateProgramPlanningHandoffArtifactJson,
} from "../src/services/programPlanningHandoff.js";
import {
  PROGRAM_DATA_PREPARATION_MESSAGES,
  materializeProgramDataPreparationArtifactJson,
  validateProgramDataPreparationArtifactJson,
  type ProgramDataPreparationValidationContext,
} from "../src/services/programDataPreparation.js";
import {
  buildWorkflowArtifactPack,
  collectWorkflowArtifactPackIds,
  parseWorkflowArtifactMarkers,
} from "../src/services/workflowPromptInput.js";
import type { ModelConfig, ResearchSession } from "../src/types.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const relayArchiveRoot = path.join(repoRoot, "app-data", "live-api");

// ---------------------------------------------------------------------------------------
// Archived relay replay (skipped when the recorded live pairs are not in this checkout).
// The hooks are replayed exactly as the transport runs them: materialize, then validate the
// accepted artifact with the same context; the diff is what materialization-diff.json records.
// ---------------------------------------------------------------------------------------

function readArchivedRelayPair(
  t: TestContext,
  provider: "claude" | "codex",
  id: string,
): { prompt: string; artifactJson: Record<string, unknown> } | undefined {
  const requestPath = path.join(relayArchiveRoot, provider, "done", `req-${id}.json`);
  const responsePath = path.join(relayArchiveRoot, provider, "done", `resp-${id}.txt`);
  if (!fs.existsSync(requestPath) || !fs.existsSync(responsePath)) {
    t.skip("recorded live relay pair is not present in this checkout");
    return undefined;
  }
  const request = JSON.parse(fs.readFileSync(requestPath, "utf8")) as {
    prompt?: string;
    request?: { messages?: Array<{ content: string }> };
  };
  const prompt =
    typeof request.prompt === "string" && request.prompt
      ? request.prompt
      : request.request?.messages?.map((message) => message.content).join("\n") ?? "";
  const response = JSON.parse(fs.readFileSync(responsePath, "utf8")) as { artifactJson?: unknown };
  const artifactJson = response.artifactJson;
  assert.ok(
    artifactJson && typeof artifactJson === "object" && !Array.isArray(artifactJson),
    "the recorded response carries an artifactJson object",
  );
  return { prompt, artifactJson: artifactJson as Record<string, unknown> };
}

function replayProgramPlanningHandoff(pair: { prompt: string; artifactJson: Record<string, unknown> }) {
  // The archived prompts predate the disposition sentence; 4bfdf3e4 was an ordinary run.
  const context = buildProgramPlanningHandoffValidationContext(pair.prompt, {
    expectedCurrentRunDisposition: "accepted_current_run",
  });
  assert.deepEqual(context.contextIssues, [], "the recorded pack is a complete authority set");
  const currentCallArtifactIds = collectWorkflowArtifactPackIds(pair.prompt);
  const before = validateProgramPlanningHandoffArtifactJson(pair.artifactJson, currentCallArtifactIds, context);
  const materialized = materializeProgramPlanningHandoffArtifactJson(pair.artifactJson, context);
  assert.deepEqual(materialized.issues, []);
  const after = validateProgramPlanningHandoffArtifactJson(
    materialized.artifactJson,
    currentCallArtifactIds,
    context,
  );
  const diff = collectArtifactJsonMaterializationDiff(pair.artifactJson, materialized.artifactJson);
  const beforeSet = new Set(before);
  for (const issue of after) {
    assert.ok(beforeSet.has(issue), `the hook never introduces a defect: ${issue}`);
  }
  return { context, before, after, diff, accepted: materialized.artifactJson };
}

const PPH_COVERAGE_MISSING = /^coverageManifest does not classify current-call artifact /;
const PPH_FOREIGN_ID =
  /^inputFileRoles (?:references non-readable current-call artifact|is missing required current-call artifact) /;
// Every defect class the Program Planning Handoff hook makes unreachable for a registered id.
const PPH_ECHO_CLASS =
  /^(?:inputFileRoles (?:hash|required flag|sourcePath) for |derivationHandoff immutable Execution binding |selectedTarget\.currentRunDisposition)|cites a SHA-256 for /;

test("replay: the first relay Program Planning Handoff keeps only its coverage omissions and foreign ids after the hook", (t) => {
  const pair = readArchivedRelayPair(t, "claude", "1787774247941");
  if (!pair) return;
  const { before, after, diff } = replayProgramPlanningHandoff(pair);
  assert.equal(after.filter((issue) => PPH_COVERAGE_MISSING.test(issue)).length, 15);
  assert.equal(after.filter((issue) => PPH_FOREIGN_ID.test(issue)).length, 26);
  assert.ok(before.some((issue) => PPH_ECHO_CLASS.test(issue)), "the raw response carried echo defects");
  assert.deepEqual(after.filter((issue) => PPH_ECHO_CLASS.test(issue)), []);
  assert.ok(diff.some((entry) => entry.path === "artifactJson.derivationHandoff.immutableExecutionBindings"));
  // The path leak: a registered path-less artifact carried an API-written sourcePath, now deleted.
  const deletedPath = diff.find((entry) => /^artifactJson\.inputFileRoles\[\d+\]\.sourcePath$/.test(entry.path));
  assert.ok(deletedPath && typeof deletedPath.apiAuthored === "string" && deletedPath.accepted === undefined);
});

test("replay: the relay Program Planning Handoff repair keeps exactly one coverage omission after the hook", (t) => {
  const pair = readArchivedRelayPair(t, "claude", "1787774247943");
  if (!pair) return;
  const { before, after } = replayProgramPlanningHandoff(pair);
  assert.equal(after.filter((issue) => PPH_COVERAGE_MISSING.test(issue)).length, 1);
  assert.deepEqual(after.filter((issue) => PPH_FOREIGN_ID.test(issue)), []);
  assert.ok(before.filter((issue) => /^inputFileRoles hash for /.test(issue)).length >= 13);
  assert.deepEqual(after.filter((issue) => PPH_ECHO_CLASS.test(issue)), []);
});

test("replay: the degraded relay Program Planning Handoff carries no coverage, id, or echo defect after the hook", (t) => {
  const pair = readArchivedRelayPair(t, "claude", "1787774247957");
  if (!pair) return;
  const { before, after, accepted, context } = replayProgramPlanningHandoff(pair);
  assert.deepEqual(after.filter((issue) => PPH_COVERAGE_MISSING.test(issue)), []);
  assert.deepEqual(after.filter((issue) => PPH_FOREIGN_ID.test(issue)), []);
  assert.ok(before.some((issue) => PPH_ECHO_CLASS.test(issue)));
  assert.deepEqual(after.filter((issue) => PPH_ECHO_CLASS.test(issue)), []);
  assert.deepEqual(
    (accepted.derivationHandoff as Record<string, unknown>).immutableExecutionBindings,
    {
      artifactId: context.derivationExecutionAuthority?.artifactId,
      sha256: context.derivationExecutionAuthority?.sha256,
      bindings: ["/symbolTable", "/sourceDependencyClosure", "/sourceRegressionManifest", "/coverageManifest"].map(
        (locator) => ({
          locator,
          count: (context.derivationExecutionAuthority?.artifactJson[locator.slice(1)] as unknown[]).length,
        }),
      ),
    },
  );
});

function readProgramDataPreparationBootstrap(prompt: string): {
  planCoverageIndex: { items: ProgramDataPreparationValidationContext["planCoverageItems"] };
  repairCoverageIndex?: { items: Array<{ issueId: string }> };
  workflowPointers: { programPlan: { id: string }; upstreamDataBaseline: { id: string } };
  artifactAliasToCanonicalId?: Record<string, string>;
} {
  const marker = "Small workflow bootstrap (navigation and policy only):\n";
  const start = prompt.indexOf(marker);
  assert.ok(start >= 0, "the recorded prompt carries the bootstrap");
  const end = prompt.indexOf("\nCurrent authoritative machine artifacts registered", start);
  return JSON.parse(prompt.slice(start + marker.length, end).trim());
}

const PDP_ECHO_CLASS = [
  PROGRAM_DATA_PREPARATION_MESSAGES.programPlanIdMismatch,
  PROGRAM_DATA_PREPARATION_MESSAGES.sourceDataArtifactIdMismatch,
  PROGRAM_DATA_PREPARATION_MESSAGES.upstreamRepairRouteRequired,
];
const PDP_ECHO_CLASS_PATTERN =
  /does not exactly match the Programming Plan coverage index$|is an AP_ARTIFACT_REFERENCE transport alias|SHA-256 does not match artifact|path does not match artifact|Artifact Store locator does not match artifact/;

function isProgramDataPreparationEchoDefect(issue: string): boolean {
  return PDP_ECHO_CLASS.includes(issue) || PDP_ECHO_CLASS_PATTERN.test(issue);
}

test("replay: the relay Program Data Preparation response carries no echo defect after the hook; only its API-authored pointer errors remain", (t) => {
  const pair = readArchivedRelayPair(t, "claude", "1787774247985");
  if (!pair) return;
  const bootstrap = readProgramDataPreparationBootstrap(pair.prompt);
  const context: ProgramDataPreparationValidationContext = {
    currentCallArtifactIds: collectWorkflowArtifactPackIds(pair.prompt),
    artifactsById: Object.fromEntries(
      parseWorkflowArtifactMarkers(pair.prompt).map((entry) => [entry.id, { sha256: entry.sha256, sourcePath: entry.sourcePath }]),
    ),
    planCoverageItems: bootstrap.planCoverageIndex.items,
    repairIssueIds: (bootstrap.repairCoverageIndex?.items ?? []).map((item) => item.issueId),
    programPlanId: bootstrap.workflowPointers.programPlan.id,
    sourceDataArtifactId: bootstrap.workflowPointers.upstreamDataBaseline.id,
    requiredMaterializationDataNeedIds: [],
    artifactAliasToCanonicalId: bootstrap.artifactAliasToCanonicalId,
  };
  const before = validateProgramDataPreparationArtifactJson(pair.artifactJson, context);
  const materialized = materializeProgramDataPreparationArtifactJson(pair.artifactJson, context);
  assert.deepEqual(materialized.issues, []);
  const after = validateProgramDataPreparationArtifactJson(materialized.artifactJson, context);
  assert.ok(before.some(isProgramDataPreparationEchoDefect), "the raw response carried echo defects");
  assert.deepEqual(after.filter(isProgramDataPreparationEchoDefect), []);
  assert.ok(after.length < before.length);
  // What remains is the relay's own dotted handoffRefs (RFC 6901 pointers are the API's job).
  for (const issue of after) {
    assert.match(issue, /handoffRef .* must be an RFC 6901 JSON pointer outside planCoverageManifest$/);
  }
  const leafKinds = new Map<string, number>();
  for (const entry of collectArtifactJsonMaterializationDiff(pair.artifactJson, materialized.artifactJson)) {
    const kind = entry.path.replace(/\[\d+\]/g, "[]");
    leafKinds.set(kind, (leafKinds.get(kind) ?? 0) + 1);
  }
  assert.deepEqual(Object.fromEntries([...leafKinds.entries()].sort()), {
    "artifactJson.dataBindingManifest.program_plan_id": 1,
    "artifactJson.dataBindingManifest.source_data_artifact_id": 1,
    "artifactJson.planCoverageManifest[].category": bootstrap.planCoverageIndex.items.length,
    "artifactJson.planCoverageManifest[].sourcePointer": bootstrap.planCoverageIndex.items.length,
  });
});

test("replay: the real-API Program Data Preparation response is accepted unchanged; the hook may only touch plan-coverage metadata leaves", (t) => {
  const pair = readArchivedRelayPair(t, "codex", "1788223342028");
  if (!pair) return;
  const bootstrap = readProgramDataPreparationBootstrap(pair.prompt);
  const catalogMarker = "Complete Artifact Catalog metadata:\n";
  const catalogStart = pair.prompt.indexOf(catalogMarker);
  assert.ok(catalogStart >= 0, "the recorded prompt carries the current-call catalog");
  const catalogEnd = pair.prompt.indexOf("\nAPI-authored Scientific State Pack:", catalogStart);
  const catalog = JSON.parse(pair.prompt.slice(catalogStart + catalogMarker.length, catalogEnd).trim()) as {
    currentCallArtifactIds: string[];
    artifacts: Array<{ id: string; sha256: string; sourcePath?: string }>;
  };
  const binding = pair.artifactJson.dataBindingManifest as Record<string, unknown>;
  // The archived request does not carry the Data Intake record; the materialization
  // obligations of that run are read back from the response's own bindings.
  const requiredMaterializationDataNeedIds = (binding.materialization_bindings as Array<Record<string, unknown>>)
    .map((entry) => String(entry.data_need_id ?? ""))
    .filter(Boolean);
  const context: ProgramDataPreparationValidationContext = {
    currentCallArtifactIds: catalog.currentCallArtifactIds,
    artifactsById: Object.fromEntries(
      catalog.artifacts.map((entry) => [entry.id, { sha256: entry.sha256, sourcePath: entry.sourcePath }]),
    ),
    planCoverageItems: bootstrap.planCoverageIndex.items,
    repairIssueIds: (bootstrap.repairCoverageIndex?.items ?? []).map((item) => item.issueId),
    programPlanId: bootstrap.workflowPointers.programPlan.id,
    sourceDataArtifactId: bootstrap.workflowPointers.upstreamDataBaseline.id,
    requiredMaterializationDataNeedIds,
    artifactAliasToCanonicalId: bootstrap.artifactAliasToCanonicalId,
  };
  assert.deepEqual(validateProgramDataPreparationArtifactJson(pair.artifactJson, context), []);
  const materialized = materializeProgramDataPreparationArtifactJson(pair.artifactJson, context);
  assert.deepEqual(validateProgramDataPreparationArtifactJson(materialized.artifactJson, context), []);
  for (const entry of collectArtifactJsonMaterializationDiff(pair.artifactJson, materialized.artifactJson)) {
    assert.match(entry.path, /^artifactJson\.planCoverageManifest\[\d+\]\.(?:category|sourcePointer)$/);
  }
});

// ---------------------------------------------------------------------------------------
// Split transport against a mocked provider: a stale hash and a stale immutable binding in
// the Phase 1 artifact are echoed by the hook, the API is never asked to repair them, and
// the materialization diff sidecar lists exactly the overwritten leaves.
// ---------------------------------------------------------------------------------------

function transportModel(id: string): ModelConfig {
  return {
    id,
    label: `Test ${id}`,
    provider: "openai-compatible",
    model: "test-model",
    baseUrl: "https://provider.invalid/v1",
    apiKey: "test-only",
    contextWindowTokens: 64_000,
    maxOutputTokens: 8_000,
  };
}

interface ProviderTrace {
  phase1: string[];
  repairs: string[];
  latex: string[];
}

function installProvider(script: {
  phase1(): Record<string, unknown>;
  repair(): Record<string, unknown>;
}): { trace: ProviderTrace; restore: () => void } {
  const trace: ProviderTrace = { phase1: [], repairs: [], latex: [] };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    assert.ok(url.includes("/chat/completions"), `unexpected provider URL ${url}`);
    const body = JSON.parse(String(init?.body ?? "{}")) as { messages?: Array<{ content?: string }> };
    const prompt = (body.messages ?? []).map((message) => String(message.content ?? "")).join("\n");
    let content: string;
    if (prompt.includes("OUTPUT PHASE 2 OF 2")) {
      trace.latex.push(prompt);
      content = "\\documentclass{article}\\begin{document}\\section*{Program Planning Handoff}Report.\\end{document}";
    } else if (prompt.includes("OUTPUT PHASE 1 API ARTIFACT COMPLETENESS REPAIR.")) {
      trace.repairs.push(prompt);
      content = JSON.stringify({ artifactJson: script.repair() });
    } else if (prompt.includes("OUTPUT PHASE 1 OF 2")) {
      trace.phase1.push(prompt);
      content = JSON.stringify({ artifactJson: script.phase1() });
    } else {
      assert.fail(`unexpected provider prompt: ${prompt.slice(0, 200)}`);
    }
    return new Response(
      JSON.stringify({ choices: [{ message: { content }, finish_reason: "stop" }] }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };
  return {
    trace,
    restore: () => {
      globalThis.fetch = originalFetch;
    },
  };
}

interface TransportInternals {
  generateApiBackHalfArtifactPayload(
    model: ModelConfig,
    stageLabel: string,
    prompt: string,
    signal?: AbortSignal,
    minOutputTokens?: number,
    session?: ResearchSession,
    completionOptions?: Record<string, unknown>,
  ): Promise<{ artifactJson: Record<string, unknown>; pdfLatex: string }>;
}

function transportInternals(root: string): TransportInternals {
  const storage = {
    loadSettings: async () => ({ workspacePath: root }),
    runSessionMutation: async <T,>(_sessionId: string, operation: () => Promise<T>) => operation(),
  };
  return new OrchestratorService(storage as never, {} as never, {} as never, {} as never) as unknown as TransportInternals;
}

const TRANSPORT_SESSION_ID = "program-planning-handoff-echo-transport-session";

function buildTransportHandoffFixture(): {
  artifactJson: Record<string, unknown>;
  currentCallArtifactIds: string[];
  validationContext: ReturnType<typeof buildProgramPlanningHandoffValidationContext>;
  calculationMarkerSha256: string;
} {
  const calculationNeed = {
    status: "no_calculation_required",
    summary: "The accepted derivation closes the contracted claim without an executable calculation.",
    requiredCalculations: [],
    prohibitedCalculations: [],
    requiredInputs: [],
    repairRoute: "none",
  };
  const pack = buildWorkflowArtifactPack([
    {
      id: "program-planning-calculation-need-transport",
      label: "Calculation-Need Check JSON",
      content: JSON.stringify(calculationNeed),
      sourcePath: "calculation-need-check/calculation-need-check.json",
      required: true,
      preserveId: true,
    },
    {
      id: "program-planning-derivation-execution-transport",
      label: "Derivation Execution JSON",
      content: JSON.stringify({
        equations: ["EQ-0", "EQ-1", "EQ-2"],
        symbolTable: ["SYM-0", "SYM-1"],
        sourceDependencyClosure: ["SRC-0"],
        sourceRegressionManifest: [],
        coverageManifest: ["COV-0"],
      }),
      sourcePath: "derivation/top-derivation.json",
      required: true,
      preserveId: true,
    },
  ]);
  const validationContext = buildProgramPlanningHandoffValidationContext(pack.text, {
    expectedCurrentRunDisposition: "accepted_current_run",
  });
  assert.deepEqual(validationContext.contextIssues, []);
  const [calculationMarker, executionMarker] = pack.artifacts;
  assert.ok(calculationMarker?.sha256 && executionMarker?.sha256);
  const artifactJson: Record<string, unknown> = {
    selectedTarget: { currentRunDisposition: "accepted_current_run" },
    claimEvidenceBoundary: { allowedClaimIds: ["C1"] },
    executableEquations: [{
      conditional_executable_allowlist: [0],
      registry_only_non_executable: [1],
      suppressed_guard_only: [2],
    }],
    // Stale immutable binding: the API copied an older Execution identity.
    derivationHandoff: {
      immutableExecutionBindings: { artifactId: "stale-execution-id", sha256: "0".repeat(64), bindings: [] },
    },
    calculationNeed: { ...calculationNeed },
    executionBindings: [],
    dataReadiness: { status: "no_data_required" },
    inputFileRoles: [
      {
        artifactId: calculationMarker.id,
        // Stale hash: the API transcribed a 64-character value that is not the registered one.
        sha256: "f".repeat(64),
        sourcePath: calculationMarker.sourcePath,
        role: "calculation obligation authority",
        required: true,
      },
      {
        artifactId: executionMarker.id,
        sha256: executionMarker.sha256,
        sourcePath: executionMarker.sourcePath,
        role: "complete Derivation Execution structural authority",
        required: true,
      },
    ],
    correctionLedger: { entries: [] },
    conflicts: [],
    blockers: [],
    programPlanningRequirements: [],
    expectedOutputs: [],
    validationGates: [{
      id: "VG-CONTINUE",
      gate: "Accepted route remains valid",
      passCondition: "The exact upstream authority still requires no calculation.",
      repairRouteId: "RR-CONTINUE",
    }],
    repairRoutes: [{
      routeId: "RR-CONTINUE",
      condition: "The accepted no-calculation route remains valid.",
      route: "Evidence Synthesis",
      rationale: "No executable calculation is required by the upstream authority.",
      preserve: "The exact upstream authority and coverage receipt.",
    }],
    coverageManifest: pack.artifacts.map((entry) => ({ artifactId: entry.id, status: "read", reason: "" })),
  };
  return {
    artifactJson,
    currentCallArtifactIds: pack.artifacts.map((entry) => entry.id),
    validationContext,
    calculationMarkerSha256: calculationMarker.sha256,
  };
}

test("transport: a Program Planning Handoff with a stale hash and a stale immutable binding is echoed by the hook, accepted with zero repairs, and audited in the diff sidecar", async (t) => {
  const savedLocalReportLatexSwitch = process.env.AP_LOCAL_REPORT_LATEX;
  process.env.AP_LOCAL_REPORT_LATEX = "0";
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), "autophysicist-pph-echo-transport-"));
  const fixture = buildTransportHandoffFixture();
  const rawIssues = validateProgramPlanningHandoffArtifactJson(
    fixture.artifactJson,
    fixture.currentCallArtifactIds,
    fixture.validationContext,
  );
  assert.ok(
    rawIssues.includes(PROGRAM_PLANNING_HANDOFF_MESSAGES.inputFileRolesHashMismatch("program-planning-calculation-need-transport")),
  );
  assert.ok(rawIssues.includes(PROGRAM_PLANNING_HANDOFF_MESSAGES.immutableExecutionBindingInvalid("/symbolTable")));
  const provider = installProvider({
    phase1: () => structuredClone(fixture.artifactJson),
    repair: () => {
      assert.fail("the engine-echoed fields must never reach a repair round");
    },
  });
  try {
    const payload = await transportInternals(root).generateApiBackHalfArtifactPayload(
      transportModel("chair-a"),
      "Program Planning Handoff",
      ["Author the Program Planning Handoff for the transport regression.", WORKFLOW_DUAL_ARTIFACT_RULE].join("\n"),
      undefined,
      16_000,
      undefined,
      {
        skipArtifactAccess: true,
        sessionId: TRANSPORT_SESSION_ID,
        workspacePath: root,
        artifactJsonValidationId: "program-planning-handoff-v5-transport-regression",
        materializeArtifactJson: (artifactJson: Record<string, unknown>) =>
          materializeProgramPlanningHandoffArtifactJson(artifactJson, fixture.validationContext),
        validateArtifactJson: (artifactJson: Record<string, unknown>) =>
          validateProgramPlanningHandoffArtifactJson(
            artifactJson,
            fixture.currentCallArtifactIds,
            fixture.validationContext,
          ),
      },
    );
    assert.equal(provider.trace.phase1.length, 1);
    assert.equal(provider.trace.repairs.length, 0, "no completeness repair for engine-echoed values");
    assert.equal(provider.trace.latex.length, 1);
    const acceptedRoles = payload.artifactJson.inputFileRoles as Array<Record<string, unknown>>;
    assert.equal(acceptedRoles[0]!.sha256, fixture.calculationMarkerSha256);
    assert.equal(acceptedRoles[0]!.role, "calculation obligation authority");
    assert.deepEqual(
      (payload.artifactJson.derivationHandoff as Record<string, unknown>).immutableExecutionBindings,
      {
        artifactId: fixture.validationContext.derivationExecutionAuthority?.artifactId,
        sha256: fixture.validationContext.derivationExecutionAuthority?.sha256,
        bindings: [
          { locator: "/symbolTable", count: 2 },
          { locator: "/sourceDependencyClosure", count: 1 },
          { locator: "/sourceRegressionManifest", count: 0 },
          { locator: "/coverageManifest", count: 1 },
        ],
      },
    );
    assert.deepEqual(
      validateProgramPlanningHandoffArtifactJson(
        payload.artifactJson,
        fixture.currentCallArtifactIds,
        fixture.validationContext,
      ),
      [],
    );
    // The LaTeX phase is bound to the accepted (materialized) artifact.
    assert.match(provider.trace.latex[0]!, new RegExp(`"sha256": "${fixture.calculationMarkerSha256}"`));

    const callInputsRoot = path.join(root, "autophysicist-output", TRANSPORT_SESSION_ID, "call-inputs");
    const bindingDirectories = (await fs.promises.readdir(callInputsRoot)).filter((entry) =>
      entry.includes("dual-artifact-binding"),
    );
    assert.equal(bindingDirectories.length, 1, bindingDirectories.join(", "));
    const diffRecord = JSON.parse(
      await fs.promises.readFile(path.join(callInputsRoot, bindingDirectories[0]!, "materialization-diff.json"), "utf8"),
    ) as { schemaVersion: string; entries: Array<{ path: string; apiAuthored: unknown; accepted: unknown }> };
    assert.equal(diffRecord.schemaVersion, "autophysicist-artifact-materialization-diff-v1");
    assert.deepEqual(
      diffRecord.entries.map((entry) => entry.path).sort(),
      [
        "artifactJson.derivationHandoff.immutableExecutionBindings.artifactId",
        "artifactJson.derivationHandoff.immutableExecutionBindings.bindings[0]",
        "artifactJson.derivationHandoff.immutableExecutionBindings.bindings[1]",
        "artifactJson.derivationHandoff.immutableExecutionBindings.bindings[2]",
        "artifactJson.derivationHandoff.immutableExecutionBindings.bindings[3]",
        "artifactJson.derivationHandoff.immutableExecutionBindings.sha256",
        "artifactJson.inputFileRoles[0].sha256",
      ].sort(),
      "the sidecar lists exactly the overwritten leaves",
    );
    const hashEntry = diffRecord.entries.find((entry) => entry.path === "artifactJson.inputFileRoles[0].sha256");
    assert.deepEqual(
      hashEntry && { apiAuthored: hashEntry.apiAuthored, accepted: hashEntry.accepted },
      { apiAuthored: "f".repeat(64), accepted: fixture.calculationMarkerSha256 },
    );
  } finally {
    provider.restore();
    if (savedLocalReportLatexSwitch === undefined) {
      delete process.env.AP_LOCAL_REPORT_LATEX;
    } else {
      process.env.AP_LOCAL_REPORT_LATEX = savedLocalReportLatexSwitch;
    }
    await fs.promises.rm(root, { recursive: true, force: true });
    t.diagnostic("transport root removed");
  }
});
