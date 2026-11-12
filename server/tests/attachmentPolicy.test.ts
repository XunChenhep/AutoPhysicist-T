import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import {
  applyStageAttachmentPolicy,
  applyWorkflowAttachmentHeadWindow,
  buildWorkflowAttachmentHeadWindowOmissionLine,
  isWorkflowAttachmentHeadWindowLabel,
  parseWorkflowAttachmentHeadWindowLine,
  resolveAttachmentHeadWindowChars,
  resolveAttachmentHeadWindowEligibility,
  resolveAttachmentHeadWindowSplit,
  resolveAttachmentInlineBudgetChars,
  selectAttachmentHeadWindowShas,
  sliceAttachmentHeadWindow,
  sliceAttachmentTailWindow,
  WORKFLOW_ATTACHMENT_HEAD_WINDOW_CHARS,
  WORKFLOW_ATTACHMENT_HEAD_WINDOW_INLINE_BUDGET_FRACTION,
  WORKFLOW_ATTACHMENT_HEAD_WINDOW_LABEL_SUFFIX,
  WORKFLOW_ATTACHMENT_HEAD_WINDOW_SCHEMA_VERSION,
  buildNoveltyContextProjection,
  buildReceiptStrippedContractProjection,
  buildReviewTextStrippedProjection,
  buildSourceManifestProjection,
  buildWorkflowAttachmentLocatorLine,
  diffProjectionPaths,
  parseWorkflowAttachmentLocatorLine,
  resolveArtifactStoreLocatorEntry,
  resolveAttachmentRecordPath,
  resolveStageAttachmentForm,
  sha256Text,
  WORKFLOW_ATTACHMENT_INDEX_SCHEMA_VERSION,
  WORKFLOW_ATTACHMENT_INDEX_TRANSPORT_AUTHORITY,
  WORKFLOW_ATTACHMENT_LOCATOR_SCHEMA_VERSION,
  WORKFLOW_ATTACHMENT_POLICY_STAGE_LABELS,
  WORKFLOW_ATTACHMENT_POLICY_V1,
  WORKFLOW_ATTACHMENT_PROJECTION_OMITTED_KEY_REGISTRY,
  WORKFLOW_ATTACHMENT_PROJECTION_SCHEMA_VERSION,
  type WorkflowAttachmentArtifactKind,
  type WorkflowAttachmentCatalogEntry,
  type WorkflowAttachmentOmittedKeyRegistry,
  type WorkflowAttachmentPolicyArtifactInput,
} from "../src/services/workflow/attachmentPolicy.js";
import {
  buildDataContractNoveltyAuthorityForPrompt,
  buildSourceFormulaLedgerIndexProjection,
} from "../src/services/orchestrator.js";
import {
  buildWorkflowArtifactPack,
  parseWorkflowArtifactMarkers,
  type ParsedWorkflowArtifactMarker,
  type WorkflowPromptArtifactInput,
} from "../src/services/workflowPromptInput.js";
import { normalizeWorkflow } from "../src/services/storage.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const relayArchive = path.join(repoRoot, "app-data", "live-api", "claude", "done");
const orchestratorPath = path.resolve("src/services/orchestrator.ts");
const orchestratorText = fs.readFileSync(orchestratorPath, "utf8");
const storageText = fs.readFileSync(path.resolve("src/services/storage.ts"), "utf8");
const serverTypesText = fs.readFileSync(path.resolve("src/types.ts"), "utf8");
const clientTypesText = fs.readFileSync(path.join(repoRoot, "src/types.ts"), "utf8");
const charterText = fs.readFileSync(path.join(repoRoot, "docs/archive/autophysicist-design-charter-v3-2.0.md"), "utf8");
const sourceFile = ts.createSourceFile(orchestratorPath, orchestratorText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);

function methodText(name: string): string {
  for (const statement of sourceFile.statements) {
    if (!ts.isClassDeclaration(statement)) continue;
    for (const member of statement.members) {
      if (ts.isMethodDeclaration(member) && member.name.getText(sourceFile) === name) {
        return member.getText(sourceFile);
      }
    }
  }
  assert.fail(`Method ${name} was not found.`);
}

const L = WORKFLOW_ATTACHMENT_POLICY_STAGE_LABELS;

// ---------------------------------------------------------------------------------------
// Fixtures (generic records shaped like the accepted artifacts; no domain vocabulary)
// ---------------------------------------------------------------------------------------

function targetFixture(): Record<string, unknown> {
  return {
    projectTitle: "project",
    selectedIdeaId: "idea-1",
    selectedIdeaTitle: "idea one",
    physicalSystem: "system statement",
    regime: "regime statement",
    researchQuestion: "question",
    primaryObservableOrEstimand: "estimand",
    journalTargetClass: "class-a",
    noveltyDeltaOverSource: "delta",
    unresolvedNoveltyObligations: [{ id: "N1", text: "obligation" }],
    evidenceDependencies: [{ id: "E1", kind: "data" }],
    minimumPublishableDependencyGraph: { nodes: ["E1"], edges: [] },
    loadBearingFeasibilityVerdict: "feasible",
    loadBearingFeasibilityRationale: "rationale",
    scientificTargetIdentityProjection: { system: "s", regime: "r" },
    journalLevelFallback: "fallback",
    retargetTrigger: "trigger",
    dataNeedPreview: { inputs: ["D1"] },
    derivationNeeds: ["step"],
    computationNeeds: ["calc"],
    successCriteria: ["criterion"],
    stopConditions: ["stop"],
    repairRoutes: ["route"],
    viability: "viable",
    scientificTargetIdentityHash: "sha256:abc",
    researchTargetSignature: "sig:abc",
    candidateNoveltyReuseReceipt: { schemaVersion: "candidateNoveltyReuseReceipt_v1", hash: "x".repeat(64) },
    companionSectionBindings: [{ sectionId: "S1", binding: "b" }],
  };
}

function claimFixture(): Record<string, unknown> {
  return {
    id: "claim-map-1",
    selectedIdeaId: "idea-1",
    selectedIdeaTitle: "idea one",
    claimBoundarySummary: "boundary",
    activeNoveltyObligations: [{ id: "N1" }],
    archivalNoveltyObligations: [],
    noveltyRiskAdvisories: [{ id: "R1" }],
    candidateNoveltyReuseReceipt: { schemaVersion: "candidateNoveltyReuseReceipt_v1" },
    companionSectionBindings: [{ sectionId: "S1" }],
    companionEvidenceBindings: [{ evidenceId: "E1" }],
    allowedClaims: [{ id: "C1", text: "claim" }],
    forbiddenClaims: [{ id: "F1", text: "forbidden" }],
    evidenceRequirements: [{ id: "E1", kind: "data" }],
    dataNeedPreview: [{ id: "D1" }],
    derivationNeedPreview: [{ id: "DN1" }],
    programNeedPreview: [{ id: "P1" }],
    journalEvidencePackage: ["package item"],
    manuscriptRules: ["rule"],
    stopConditions: ["stop"],
    repairRoutes: ["route"],
    nextStageHandoff: ["handoff"],
    createdAt: "2026-01-01T00:00:00.000Z",
  };
}

function noveltyFixture(): Record<string, unknown> {
  return {
    status: "accepted",
    noveltyEvidenceLevel: "abstract_screen",
    abstractReview: { boundary: "abstract" },
    obligationDisposition: [],
    obligationClosure: [],
    searchReliability: { providerCalls: 3 },
    coverage: { candidateCount: 12 },
    ideaAssessments: [
      { ideaId: "idea-1", verdict: "distinct", overlaps: ["paper-a"] },
      { ideaId: "idea-2", verdict: "overlap", overlaps: ["paper-b"] },
    ],
    recommendedIdeaId: "idea-1",
    recommendedIdeaTitle: "idea one",
    recommendationRationale: "rationale",
    repairRoute: "",
    unresolvedSearchGaps: ["gap"],
    riskAdvisories: [{ id: "R1" }],
  };
}

function manifestFixture(): Record<string, unknown> {
  return {
    sessionId: "session-1",
    generatedAt: "2026-01-01T00:00:00.000Z",
    pathPolicy: "relative",
    stage: "Source Resolution/Source Digest",
    documents: [{ id: "doc-1", name: "source.tar.gz", charCount: 100 }],
    sourceDigestJsonPath: "autophysicist-output/session-1/source-resolution/source_digest.json",
    sourceBundle: {
      coverageStatus: "complete",
      coverageIssues: [],
      chunkCount: 1,
      documents: [
        {
          documentId: "doc-1",
          documentName: "source.tar.gz",
          bundle: {
            sourceType: "tar_archive",
            mainFile: "main.tex",
            dependencyOrder: ["main.tex", "refs.bib"],
            unresolvedDependencies: [],
            files: [
              {
                path: "main.tex",
                extension: ".tex",
                byteLength: 100,
                lineCount: 10,
                sha256: "a".repeat(64),
                promptRole: "source_text",
                reachableFromMain: true,
                dependencies: [{ from: "main.tex", line: 1, command: "documentclass", requestedPath: "cls", status: "external", kind: "package" }],
              },
              {
                path: "refs.bib",
                extension: ".bib",
                byteLength: 20,
                lineCount: 2,
                sha256: "b".repeat(64),
                promptRole: "support_text",
                reachableFromMain: true,
                dependencies: [],
              },
            ],
          },
        },
      ],
      chunks: [
        {
          id: "document_001_source_chunk_0001",
          index: 1,
          total: 1,
          documentLabel: "source.tar.gz",
          parts: [
            { path: "main.tex", startLine: 1, endLine: 10, fileSha256: "a".repeat(64), partSha256: "a".repeat(64) },
            { path: "refs.bib", startLine: 1, endLine: 2, fileSha256: "b".repeat(64), partSha256: "b".repeat(64) },
          ],
        },
      ],
      savedTextFiles: [
        { documentId: "doc-1", documentName: "source.tar.gz", sourcePath: "main.tex", savedPath: "saved/main.tex", sha256: "a".repeat(64), lineCount: 10 },
      ],
      localRole: "mechanical",
    },
    localRole: "mechanical",
  };
}

function derivationReviewFixture(): Record<string, unknown> {
  const structured = {
    id: "review-1",
    status: "passed",
    summary: "summary",
    checks: [{ id: "c1", status: "pass" }],
    repairRoute: "none",
  };
  return {
    ...structured,
    reviewText: JSON.stringify(structured),
    authorshipBoundary: "API-authored",
  };
}

function readArchivedRequestPrompt(t: TestContext, id: string): string | undefined {
  const requestPath = path.join(relayArchive, `req-${id}.json`);
  if (!fs.existsSync(requestPath)) {
    t.skip("recorded live relay request is not present in this checkout");
    return undefined;
  }
  const request = JSON.parse(fs.readFileSync(requestPath, "utf8")) as {
    prompt?: string;
    request?: { messages?: Array<{ content: string }> };
  };
  return typeof request.prompt === "string" && request.prompt
    ? request.prompt
    : request.request?.messages?.map((message) => message.content).join("\n") ?? "";
}

function archivedRecord(markers: ParsedWorkflowArtifactMarker[], label: string): Record<string, unknown> | undefined {
  const marker = markers.find((entry) => entry.label === label);
  if (!marker) return undefined;
  const parsed = JSON.parse(marker.content) as unknown;
  return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : undefined;
}

// ---------------------------------------------------------------------------------------
// The policy table
// ---------------------------------------------------------------------------------------

test("unknown (stage, kind) pairs and legacy sessions resolve to the complete attachment", () => {
  assert.equal(resolveStageAttachmentForm("Final Report", "research_target_contract", { policyVersion: "v1" }), "full");
  assert.equal(resolveStageAttachmentForm(L.computationReview, "source_digest", { policyVersion: "v1" }), "full");
  assert.equal(resolveStageAttachmentForm(L.evidenceInventory, "source_formula_ledger", { policyVersion: "v1" }), "full");
  // No pinned version: every listed pair stays complete.
  for (const [stageLabel, rules] of Object.entries(WORKFLOW_ATTACHMENT_POLICY_V1)) {
    for (const kind of Object.keys(rules) as WorkflowAttachmentArtifactKind[]) {
      assert.equal(resolveStageAttachmentForm(stageLabel, kind, {}), "full", `${stageLabel}/${kind} legacy`);
      assert.equal(
        resolveStageAttachmentForm(stageLabel, kind, { policyVersion: undefined }),
        "full",
        `${stageLabel}/${kind} legacy (explicit undefined)`,
      );
    }
  }
});

test("the wave-1 table lists exactly the measure's rows", () => {
  const expected: Record<string, Partial<Record<WorkflowAttachmentArtifactKind, string>>> = {
    [L.dataNeedCheck]: { source_manifest: "projection" },
    [L.dataContract]: { source_manifest: "locator?source_manifest_not_required_by_data_needs" },
    [L.dataAutoAcquisition]: {
      source_manifest: "locator?source_manifest_not_required_by_data_needs",
      source_formula_ledger: "index?source_ledger_not_required_by_data_needs",
    },
    [L.derivationPlan]: {
      novelty_context_check: "projection",
      source_manifest: "locator?source_manifest_not_required_by_data_needs",
      source_digest: "locator",
    },
    [L.derivationExecution]: { source_manifest: "locator?source_manifest_not_required_by_data_needs" },
    [L.derivationReview]: { source_manifest: "locator?source_manifest_not_required_by_data_needs" },
    [L.calculationNeedCheck]: {
      novelty_context_check: "projection",
      derivation_addendum: "omit",
      data_auto_acquisition: "omit",
      data_upload_manifest: "omit",
    },
    [L.programPlanningHandoff]: {
      source_manifest: "locator?source_manifest_not_required_by_data_needs",
      source_digest: "locator",
    },
    [L.programDataPreparation]: { source_digest: "locator" },
    [L.computationReview]: { research_target_contract: "projection", claim_evidence_contract: "projection" },
    [L.evidenceInventory]: {
      research_target_contract: "projection",
      claim_evidence_contract: "projection",
      novelty_context_check: "projection",
      source_digest: "locator",
      program_data_preparation: "locator",
      program_planning_handoff: "locator",
      idea_report: "locator",
      programming_plan: "locator",
      derivation_addendum: "locator",
      derivation_plan: "locator",
      data_need_check: "locator",
      data_contract: "locator",
      data_auto_acquisition: "locator",
    },
    [L.claimDecisions]: {
      novelty_context_check: "projection?novelty_refresh_not_required",
      derivation_review: "projection",
    },
    [L.manuscriptDraft]: { novelty_context_check: "projection", source_digest: "locator" },
    [L.manuscriptReview]: { novelty_context_check: "projection", source_digest: "locator" },
  };
  const actual = Object.fromEntries(
    Object.entries(WORKFLOW_ATTACHMENT_POLICY_V1).map(([stageLabel, rules]) => [
      stageLabel,
      Object.fromEntries(
        Object.entries(rules).map(([kind, rule]) => [kind, rule.condition ? `${rule.form}?${rule.condition}` : rule.form]),
      ),
    ]),
  );
  assert.deepEqual(actual, expected);
  // Nothing from wave 2 (Code Generation, Journal-Fit Review, Final Report, Data Intake
  // Validation, Data Contract ledger index, manuscript-family contract projections) is listed.
  for (const absent of ["Code Generation", "Journal-Fit Review", "Final Report", "Data Intake Validation"]) {
    assert.equal(WORKFLOW_ATTACHMENT_POLICY_V1[absent], undefined);
  }
  assert.equal(WORKFLOW_ATTACHMENT_POLICY_V1[L.dataContract]?.source_formula_ledger, undefined);
  assert.equal(WORKFLOW_ATTACHMENT_POLICY_V1[L.manuscriptDraft]?.research_target_contract, undefined);
  assert.equal(WORKFLOW_ATTACHMENT_POLICY_V1[L.evidenceInventory]?.source_formula_ledger, undefined);
  assert.equal(WORKFLOW_ATTACHMENT_POLICY_V1[L.evidenceInventory]?.derivation_review, undefined);
});

test("conditional rows resolve to the complete attachment unless the engine-known predicate holds", () => {
  assert.equal(resolveStageAttachmentForm(L.dataContract, "source_manifest", { policyVersion: "v1" }), "full");
  assert.equal(
    resolveStageAttachmentForm(L.dataContract, "source_manifest", {
      policyVersion: "v1",
      conditions: { sourceManifestNotRequiredByDataNeeds: false },
    }),
    "full",
  );
  assert.equal(
    resolveStageAttachmentForm(L.dataContract, "source_manifest", {
      policyVersion: "v1",
      conditions: { sourceManifestNotRequiredByDataNeeds: true },
    }),
    "locator",
  );
  assert.equal(
    resolveStageAttachmentForm(L.dataAutoAcquisition, "source_formula_ledger", {
      policyVersion: "v1",
      conditions: { sourceLedgerNotRequiredByDataNeeds: true },
    }),
    "index",
  );
  assert.equal(
    resolveStageAttachmentForm(L.dataAutoAcquisition, "source_formula_ledger", {
      policyVersion: "v1",
      conditions: { sourceManifestNotRequiredByDataNeeds: true },
    }),
    "full",
    "the ledger rule depends on the ledger predicate, not the manifest predicate",
  );
  // Claim Decisions: the complete Novelty Context Check when a final-scope reconciliation is due.
  assert.equal(
    resolveStageAttachmentForm(L.claimDecisions, "novelty_context_check", {
      policyVersion: "v1",
      conditions: { noveltyRefreshNotRequired: true },
    }),
    "projection",
  );
  assert.equal(
    resolveStageAttachmentForm(L.claimDecisions, "novelty_context_check", {
      policyVersion: "v1",
      conditions: { noveltyRefreshNotRequired: false },
    }),
    "full",
  );
  assert.equal(resolveStageAttachmentForm(L.claimDecisions, "novelty_context_check", { policyVersion: "v1" }), "full");
  // v2 (reserved for wave 2) applies the same table today.
  assert.equal(resolveStageAttachmentForm(L.computationReview, "research_target_contract", { policyVersion: "v2" }), "projection");
});

// ---------------------------------------------------------------------------------------
// Projections: byte-equality with the existing Data Contract projection and the registry
// ---------------------------------------------------------------------------------------

test("the Novelty Context Check projection is byte-identical to the Data Contract / Data Intake novelty projection fields", () => {
  const record = noveltyFixture();
  const { authorityBoundary, ...dataContractFields } = buildDataContractNoveltyAuthorityForPrompt(record, "idea-1");
  assert.ok(typeof authorityBoundary === "string" && authorityBoundary.length > 0);
  const projection = buildNoveltyContextProjection(record, "idea-1");
  assert.equal(JSON.stringify(projection.body), JSON.stringify(dataContractFields));
  assert.deepEqual(projection.omittedKeys, ["ideaAssessments"]);
  assert.deepEqual(projection.body.selectedIdeaAssessment, [record.ideaAssessments?.[0 as never]]);
  // Input untouched.
  assert.deepEqual(record, noveltyFixture());
});

function assertOmissionsRegistered(
  kind: WorkflowAttachmentArtifactKind,
  original: Record<string, unknown>,
  projected: Record<string, unknown>,
  registry: WorkflowAttachmentOmittedKeyRegistry,
  label: string,
): void {
  const diff = diffProjectionPaths(original, projected);
  assert.deepEqual(diff.changedPaths, [], `${label}: a projection must never rewrite a kept value`);
  for (const omittedPath of diff.omittedPaths) {
    const topLevel = !omittedPath.includes(".") && !omittedPath.includes("[");
    const registered = topLevel
      ? Object.prototype.hasOwnProperty.call(registry.keys, omittedPath) ||
        registry.patterns.some((entry) => entry.pattern.test(omittedPath))
      : Object.prototype.hasOwnProperty.call(registry.nestedPaths, omittedPath);
    assert.ok(registered, `${label}: omitted ${kind} path ${omittedPath} is not registered with a reason`);
  }
  // Every registered exact key present in the record is actually omitted.
  for (const key of Object.keys(registry.keys)) {
    if (Object.prototype.hasOwnProperty.call(original, key)) {
      assert.ok(!Object.prototype.hasOwnProperty.call(projected, key), `${label}: registered key ${key} must be omitted`);
    }
  }
  for (const reason of [...Object.values(registry.keys), ...registry.patterns.map((entry) => entry.reason), ...Object.values(registry.nestedPaths)]) {
    assert.ok(reason.trim().length > 20, `${label}: every registered omission carries a reason`);
  }
}

test("every projected stage's omitted keys are registered with a reason (fixtures)", () => {
  const registry = WORKFLOW_ATTACHMENT_PROJECTION_OMITTED_KEY_REGISTRY;
  const target = buildReceiptStrippedContractProjection(targetFixture());
  assertOmissionsRegistered("research_target_contract", targetFixture(), target.body, registry.research_target_contract!, "target");
  assert.deepEqual(target.omittedKeys, [
    "dataNeedPreview",
    "scientificTargetIdentityHash",
    "researchTargetSignature",
    "candidateNoveltyReuseReceipt",
    "companionSectionBindings",
  ]);
  for (const kept of [
    "journalLevelFallback",
    "retargetTrigger",
    "noveltyDeltaOverSource",
    "physicalSystem",
    "regime",
    "primaryObservableOrEstimand",
    "evidenceDependencies",
    "minimumPublishableDependencyGraph",
    "loadBearingFeasibilityVerdict",
    "loadBearingFeasibilityRationale",
    "derivationNeeds",
    "computationNeeds",
    "scientificTargetIdentityProjection",
    "unresolvedNoveltyObligations",
  ]) {
    assert.ok(Object.prototype.hasOwnProperty.call(target.body, kept), `target keeps ${kept}`);
  }
  assert.deepEqual(Object.keys(target.body), Object.keys(targetFixture()).filter((key) => !target.omittedKeys.includes(key)));

  const claim = buildReceiptStrippedContractProjection(claimFixture());
  assertOmissionsRegistered("claim_evidence_contract", claimFixture(), claim.body, registry.claim_evidence_contract!, "claim");
  assert.deepEqual(claim.omittedKeys, [
    "candidateNoveltyReuseReceipt",
    "companionSectionBindings",
    "dataNeedPreview",
    "derivationNeedPreview",
    "programNeedPreview",
    "createdAt",
  ]);
  for (const kept of ["manuscriptRules", "journalEvidencePackage", "activeNoveltyObligations", "companionEvidenceBindings", "evidenceRequirements", "allowedClaims", "forbiddenClaims"]) {
    assert.ok(Object.prototype.hasOwnProperty.call(claim.body, kept), `claim keeps ${kept}`);
  }

  const novelty = buildNoveltyContextProjection(noveltyFixture(), "idea-1");
  assertOmissionsRegistered("novelty_context_check", noveltyFixture(), novelty.body, registry.novelty_context_check!, "novelty");

  const manifest = buildSourceManifestProjection(manifestFixture());
  assertOmissionsRegistered("source_manifest", manifestFixture(), manifest.body, registry.source_manifest!, "manifest");
  const projectedBundle = manifest.body.sourceBundle as Record<string, unknown>;
  const projectedFiles = ((projectedBundle.documents as Array<Record<string, unknown>>)[0]!.bundle as Record<string, unknown>).files;
  assert.deepEqual(projectedFiles, [
    { path: "main.tex", byteLength: 100, sha256: "a".repeat(64) },
    { path: "refs.bib", byteLength: 20, sha256: "b".repeat(64) },
  ]);
  assert.deepEqual((projectedBundle.chunks as Array<Record<string, unknown>>)[0]!.parts, [
    { path: "main.tex", startLine: 1, endLine: 10 },
    { path: "refs.bib", startLine: 1, endLine: 2 },
  ]);
  assert.deepEqual(projectedBundle.savedTextFiles, (manifestFixture().sourceBundle as Record<string, unknown>).savedTextFiles);
  assert.deepEqual(manifest.body.documents, manifestFixture().documents);

  const review = buildReviewTextStrippedProjection(derivationReviewFixture());
  assertOmissionsRegistered("derivation_review", derivationReviewFixture(), review.body, registry.derivation_review!, "review");
  assert.deepEqual(review.omittedKeys, ["reviewText"]);
  assert.equal(review.removedExactEmbeddedCopies[0]?.field, "reviewText");
  // A reviewText that differs from the record is still removed, and every entry that is not
  // byte-identical to the top-level field is carried verbatim (per-key rule); the record's
  // own status is unchanged.
  const divergent = { ...derivationReviewFixture(), reviewText: JSON.stringify({ id: "review-1", status: "needs_revision" }) };
  const split = buildReviewTextStrippedProjection(divergent);
  assert.deepEqual(split.omittedKeys, ["reviewText"]);
  assert.equal(split.body.reviewText, undefined);
  assert.equal(split.body.status, "passed");
  assert.deepEqual(split.body.apiAuthoredReviewFieldsNotInRecord, { status: "needs_revision" });
  assert.deepEqual(split.removedExactEmbeddedCopies[0]?.carriedKeys, ["status"]);
  assertOmissionsRegistered("derivation_review", divergent, split.body, registry.derivation_review!, "divergent review");
  // A reviewText that is not a JSON object stays as written.
  const prose = { ...derivationReviewFixture(), reviewText: "prose review text" };
  assert.equal(buildReviewTextStrippedProjection(prose).body.reviewText, "prose review text");
  assert.equal(buildReviewTextStrippedProjection(prose).body.apiAuthoredReviewFieldsNotInRecord, undefined);
});

test("every projected stage's omitted keys are registered with a reason (archived records)", (t) => {
  const inventoryPrompt = readArchivedRequestPrompt(t, "1787774248040");
  if (!inventoryPrompt) return;
  const markers = parseWorkflowArtifactMarkers(inventoryPrompt);
  const registry = WORKFLOW_ATTACHMENT_PROJECTION_OMITTED_KEY_REGISTRY;
  const target = archivedRecord(markers, "Research Contract Target Definition JSON");
  const claim = archivedRecord(markers, "Research Contract Claim-Evidence Map JSON");
  const novelty = archivedRecord(markers, "Novelty Context Check JSON");
  const review = archivedRecord(markers, "Derivation Review JSON");
  assert.ok(target && claim && novelty && review, "the archived inventory call carries the four records");
  const selectedIdeaId = String(target.selectedIdeaId ?? "");
  assert.ok(selectedIdeaId);
  const targetProjection = buildReceiptStrippedContractProjection(target);
  assertOmissionsRegistered("research_target_contract", target, targetProjection.body, registry.research_target_contract!, "archived target");
  const claimProjection = buildReceiptStrippedContractProjection(claim);
  assertOmissionsRegistered("claim_evidence_contract", claim, claimProjection.body, registry.claim_evidence_contract!, "archived claim");
  const noveltyProjection = buildNoveltyContextProjection(novelty, selectedIdeaId);
  assertOmissionsRegistered("novelty_context_check", novelty, noveltyProjection.body, registry.novelty_context_check!, "archived novelty");
  assert.equal((noveltyProjection.body.selectedIdeaAssessment as unknown[]).length, 1);
  const reviewProjection = buildReviewTextStrippedProjection(review);
  assertOmissionsRegistered("derivation_review", review, reviewProjection.body, registry.derivation_review!, "archived review");
  assert.deepEqual(reviewProjection.omittedKeys, ["reviewText"], "the archived reviewText is an exact embedded copy");

  const dataNeedPrompt = readArchivedRequestPrompt(t, "1787774247870");
  if (!dataNeedPrompt) return;
  const manifestMarker = parseWorkflowArtifactMarkers(dataNeedPrompt).find((entry) => /^Source Manifest JSON/.test(entry.label));
  assert.ok(manifestMarker);
  const manifest = JSON.parse(manifestMarker.content) as Record<string, unknown>;
  const manifestProjection = buildSourceManifestProjection(manifest);
  assertOmissionsRegistered("source_manifest", manifest, manifestProjection.body, registry.source_manifest!, "archived manifest");
  const fullChars = JSON.stringify(manifest, null, 2).length;
  const projectedChars = JSON.stringify(manifestProjection.body, null, 2).length;
  assert.ok(projectedChars < fullChars, `manifest projection ${projectedChars} < ${fullChars}`);
  t.diagnostic(`archived Source Manifest: ${fullChars} -> ${projectedChars} chars (${fullChars - projectedChars} saved)`);
});

test("the ledger index projection is at most 55% of the complete ledger and lists every entry id exactly once", (t) => {
  const prompt = readArchivedRequestPrompt(t, "1787774247872");
  if (!prompt) return;
  const marker = parseWorkflowArtifactMarkers(prompt).find((entry) => /^Source Formula Ledger JSON/.test(entry.label));
  assert.ok(marker, "the archived Data Auto Acquisition call carries the ledger");
  const ledger = JSON.parse(marker.content) as Record<string, unknown>;
  const { projection } = buildSourceFormulaLedgerIndexProjection(ledger, { sourceLedgerPath: marker.sourcePath });
  const indexText = JSON.stringify(projection, null, 2);
  const fullText = JSON.stringify(ledger, null, 2);
  // The indexed ledger (ids, locators, roles, statuses; the verbatim sections) is at most 55%
  // of the complete ledger; the attachment adds a fixed wrapper (authority statement, indexed
  // section table, complete-section list) on top of it.
  const indexedLedgerText = JSON.stringify(projection.ledger, null, 2);
  assert.ok(
    indexedLedgerText.length <= 0.55 * fullText.length,
    `indexed ledger ${indexedLedgerText.length} chars vs full ${fullText.length}`,
  );
  assert.ok(indexText.length <= 0.6 * fullText.length, `index attachment ${indexText.length} chars vs full ${fullText.length}`);
  const entryIds: string[] = [];
  for (const section of ["equations", "inlineMathEntries", "parametersAndQuantities", "statementsAndConstraints", "reportedTables"]) {
    const entries = ledger[section];
    if (!Array.isArray(entries)) continue;
    for (const entry of entries) {
      const id = (entry as Record<string, unknown> | null)?.id;
      if (typeof id === "string" && id.trim()) entryIds.push(id);
    }
  }
  assert.ok(entryIds.length >= 10);
  for (const id of entryIds) {
    const occurrences = indexText.split(`"id": ${JSON.stringify(id)}`).length - 1;
    assert.equal(occurrences, 1, `entry id ${id} appears exactly once in the index`);
  }
  t.diagnostic(`archived ledger index: ${fullText.length} -> ${indexText.length} chars`);
});

// ---------------------------------------------------------------------------------------
// Applying the policy to one attachment
// ---------------------------------------------------------------------------------------

function input(overrides: Partial<WorkflowAttachmentPolicyArtifactInput> & { content: string }): WorkflowAttachmentPolicyArtifactInput {
  return { id: "entry", label: "Label JSON", sourcePath: "autophysicist-output/s/a.json", required: true, ...overrides };
}

test("applyStageAttachmentPolicy keeps the input object for full, drops it for omit, and projects with the source path and hash inside", () => {
  const targetText = JSON.stringify(targetFixture(), null, 2);
  const untouched = input({ content: targetText });
  const legacy = applyStageAttachmentPolicy({
    stageLabel: L.computationReview,
    artifactKind: "research_target_contract",
    input: untouched,
  });
  assert.equal(legacy.form, "full");
  assert.equal(legacy.applied, false);
  assert.equal(legacy.input, untouched, "the very same input object is returned");

  const omitted = applyStageAttachmentPolicy({
    stageLabel: L.calculationNeedCheck,
    artifactKind: "derivation_addendum",
    policyVersion: "v1",
    input: input({ content: "{}" }),
  });
  assert.equal(omitted.form, "omit");
  assert.equal(omitted.applied, true);
  assert.equal(omitted.input, undefined);

  const projected = applyStageAttachmentPolicy({
    stageLabel: L.computationReview,
    artifactKind: "research_target_contract",
    policyVersion: "v1",
    input: input({ content: targetText, label: "Active Research Contract Target Definition JSON" }),
  });
  assert.equal(projected.form, "projection");
  assert.equal(projected.applied, true);
  assert.ok(projected.input);
  assert.equal(projected.input.sourcePath, undefined, "a projection never carries the record path as its sourcePath");
  assert.equal(projected.input.required, true);
  assert.equal(projected.input.mode, "full");
  assert.match(projected.input.label, /^Active Research Contract Target Definition JSON \(engine receipt-stripped projection/);
  const body = JSON.parse(projected.input.content) as Record<string, unknown>;
  assert.equal(body.schemaVersion, WORKFLOW_ATTACHMENT_PROJECTION_SCHEMA_VERSION);
  assert.equal(body.sourceArtifactPath, "autophysicist-output/s/a.json");
  assert.equal(body.sourceArtifactSha256, sha256Text(targetText));
  assert.deepEqual(body.omittedTopLevelKeys, projected.omittedKeys);
  assert.equal(body.candidateNoveltyReuseReceipt, undefined);
  assert.equal(body.companionSectionBindings, undefined);
  assert.equal(body.dataNeedPreview, undefined);
  assert.deepEqual(body.stopConditions, ["stop"]);
  assert.deepEqual(body.scientificTargetIdentityProjection, { system: "s", regime: "r" });

  // Non-JSON bodies and missing selected ideas fall back to the complete body.
  const notJson = applyStageAttachmentPolicy({
    stageLabel: L.computationReview,
    artifactKind: "research_target_contract",
    policyVersion: "v1",
    input: input({ content: "not json" }),
  });
  assert.equal(notJson.applied, false);
  assert.equal(notJson.fallbackReason, "not_a_json_record");
  const noIdea = applyStageAttachmentPolicy({
    stageLabel: L.manuscriptDraft,
    artifactKind: "novelty_context_check",
    policyVersion: "v1",
    input: input({ content: JSON.stringify(noveltyFixture()) }),
  });
  assert.equal(noIdea.applied, false);
  assert.equal(noIdea.fallbackReason, "no_selected_idea");
  const empty = applyStageAttachmentPolicy({
    stageLabel: L.manuscriptDraft,
    artifactKind: "novelty_context_check",
    policyVersion: "v1",
    input: input({ content: "" }),
    selectedIdeaId: "idea-1",
  });
  assert.equal(empty.applied, false);
  assert.equal(empty.fallbackReason, "empty_content");
});

test("a locator resolves the Artifact Store entry by SHA-256 only and falls back to the complete body otherwise", () => {
  const body = JSON.stringify({ id: "digest", conciseSummary: "x" }, null, 2);
  const sha256 = sha256Text(body);
  const catalog: WorkflowAttachmentCatalogEntry[] = [
    { id: "other-abc", sha256: "0".repeat(64), sourcePath: "autophysicist-output/s/digest.json" },
    { id: "history-copy", sha256, sourcePath: "autophysicist-output/s/workflow-history/digest.json", artifactClass: "history_debug" },
    { id: "source-digest-json-1234", sha256, sourcePath: "autophysicist-output/s/digest.json", artifactClass: "canonical" },
  ];
  assert.equal(resolveArtifactStoreLocatorEntry(catalog, sha256, "autophysicist-output\\s\\digest.json")?.id, "source-digest-json-1234");
  assert.equal(resolveArtifactStoreLocatorEntry(catalog, sha256)?.id, "source-digest-json-1234", "canonical preferred without a path");
  assert.equal(resolveArtifactStoreLocatorEntry(catalog, "f".repeat(64)), undefined);
  assert.equal(resolveArtifactStoreLocatorEntry(undefined, sha256), undefined);

  const located = applyStageAttachmentPolicy({
    stageLabel: L.manuscriptDraft,
    artifactKind: "source_digest",
    policyVersion: "v1",
    input: input({ content: body, label: "Source Digest JSON", sourcePath: "autophysicist-output/s/digest.json", mode: "handoff" }),
    catalog,
  });
  assert.equal(located.form, "locator");
  assert.equal(located.applied, true);
  assert.equal(located.artifactStoreId, "source-digest-json-1234");
  assert.ok(located.input);
  assert.equal(located.input.sourcePath, undefined);
  assert.equal(located.input.mode, "metadata");
  assert.equal(located.input.required, true);
  assert.match(located.input.label, /^Source Digest JSON \(engine locator only/);
  assert.ok(!located.input.content.includes("\n"), "the locator is one line");
  const parsed = parseWorkflowAttachmentLocatorLine(located.input.content);
  assert.ok(parsed);
  assert.equal(parsed.schemaVersion, WORKFLOW_ATTACHMENT_LOCATOR_SCHEMA_VERSION);
  assert.equal(parsed.artifactStoreId, "source-digest-json-1234");
  assert.equal(parsed.sourceArtifactSha256, sha256);
  assert.equal(parsed.sourceArtifactPath, "autophysicist-output/s/digest.json");
  assert.equal(parsed.charCount, body.length);
  assert.equal(
    located.input.content,
    buildWorkflowAttachmentLocatorLine({
      artifactStoreId: "source-digest-json-1234",
      sourceArtifactPath: "autophysicist-output/s/digest.json",
      sourceArtifactSha256: sha256,
      charCount: body.length,
    }),
  );

  const unresolved = applyStageAttachmentPolicy({
    stageLabel: L.manuscriptDraft,
    artifactKind: "source_digest",
    policyVersion: "v1",
    input: input({ content: body }),
    catalog: [{ id: "x", sha256: "1".repeat(64) }],
  });
  assert.equal(unresolved.form, "locator");
  assert.equal(unresolved.applied, false);
  assert.equal(unresolved.fallbackReason, "no_catalog_entry");
  assert.equal(unresolved.input?.content, body, "the complete body is attached when no entry carries the hash");
  assert.equal(parseWorkflowAttachmentLocatorLine(body), undefined);
  assert.equal(parseWorkflowAttachmentLocatorLine("not json"), undefined);
});

test("an index rule uses the caller's projector and keeps the complete body without one", () => {
  const ledger = { status: "complete", equations: [{ id: "eq-1", sourceExactTex: "a=b" }] };
  const content = JSON.stringify(ledger, null, 2);
  const indexed = applyStageAttachmentPolicy({
    stageLabel: L.dataAutoAcquisition,
    artifactKind: "source_formula_ledger",
    policyVersion: "v1",
    conditions: { sourceLedgerNotRequiredByDataNeeds: true },
    input: input({ content, label: "Source Formula Ledger JSON (source-exact)" }),
    // The orchestrator's projector call: the index is the only ledger attachment of the call.
    buildIndexProjection: (record) =>
      buildSourceFormulaLedgerIndexProjection(record, { completeLedgerTransport: "not_inlined" }).projection,
  });
  assert.equal(indexed.form, "index");
  assert.equal(indexed.applied, true);
  assert.match(indexed.input!.label, /^Source Formula Ledger JSON \(source-exact\) \(engine id\/locator index projection/);
  const body = JSON.parse(indexed.input!.content) as Record<string, unknown>;
  assert.equal(body.sourceArtifactSha256, sha256Text(content));
  assert.equal(body.sourceArtifactPath, "autophysicist-output/s/a.json");
  assert.ok(!indexed.input!.content.includes("a=b"), "the index carries no exact TeX");
  // The policy header wins over the projector's header: its schema version is the body's,
  // the projector's is kept beside it, and the authority statement says the complete record
  // is NOT inlined in this call (the projector sentence written for the same-request case
  // never reaches an index body).
  assert.equal(body.schemaVersion, WORKFLOW_ATTACHMENT_INDEX_SCHEMA_VERSION);
  assert.equal(
    body.indexProjectionSchemaVersion,
    buildSourceFormulaLedgerIndexProjection(ledger).projection.schemaVersion,
  );
  assert.equal(typeof body.projectionAuthority, "string");
  const authority = body.projectionAuthority as string;
  assert.doesNotMatch(authority, /same request/i, "an index body never claims the complete record travels beside it");
  assert.ok(authority.endsWith(WORKFLOW_ATTACHMENT_INDEX_TRANSPORT_AUTHORITY), "the transport statement closes the authority");
  assert.match(authority, /^Engine index projection of the accepted Source Formula Ledger JSON:/);
  assert.match(authority, /not inlined in this call/);
  assert.match(authority, /Artifact Store at sourceArtifactPath \(SHA-256 sourceArtifactSha256\)/);
  assert.equal("sourceLedgerPath" in body, false, "the source path is carried once, by the policy header");
  assert.ok(Array.isArray((body.ledger as Record<string, unknown>).equations), "the projector's index body is carried verbatim");
  assert.equal(Object.keys(body)[0], "schemaVersion");
  // The projector default (Data-Need / Research Contract use, where the complete ledger follows
  // as its own attachment) keeps its same-request sentence; the policy call drops only that.
  const sameRequest = buildSourceFormulaLedgerIndexProjection(ledger).projection.projectionAuthority as string;
  const notInlined = buildSourceFormulaLedgerIndexProjection(ledger, { completeLedgerTransport: "not_inlined" }).projection
    .projectionAuthority as string;
  assert.match(sameRequest, /The complete ledger attached to the same request remains the exact source authority\.$/);
  assert.equal(sameRequest, `${notInlined} The complete ledger attached to the same request remains the exact source authority.`);
  // The orchestrator's stage-policy helper passes exactly that option and no duplicate path.
  assert.match(
    methodText("buildStagePolicyAttachments"),
    /buildSourceFormulaLedgerIndexProjection\(record, \{ completeLedgerTransport: "not_inlined" \}\)\.projection/,
  );
  // A projector that emits no header of its own still gets the policy header and statement.
  const bare = applyStageAttachmentPolicy({
    stageLabel: L.dataAutoAcquisition,
    artifactKind: "source_formula_ledger",
    policyVersion: "v1",
    conditions: { sourceLedgerNotRequiredByDataNeeds: true },
    input: input({ content }),
    buildIndexProjection: () => ({ entryIds: ["eq-1"] }),
  });
  const bareBody = JSON.parse(bare.input!.content) as Record<string, unknown>;
  assert.equal(bareBody.schemaVersion, WORKFLOW_ATTACHMENT_INDEX_SCHEMA_VERSION);
  assert.equal(bareBody.projectionAuthority, WORKFLOW_ATTACHMENT_INDEX_TRANSPORT_AUTHORITY);
  assert.equal("indexProjectionSchemaVersion" in bareBody, false);
  assert.deepEqual(bareBody.entryIds, ["eq-1"]);
  const noProjector = applyStageAttachmentPolicy({
    stageLabel: L.dataAutoAcquisition,
    artifactKind: "source_formula_ledger",
    policyVersion: "v1",
    conditions: { sourceLedgerNotRequiredByDataNeeds: true },
    input: input({ content }),
  });
  assert.equal(noProjector.applied, false);
  assert.equal(noProjector.fallbackReason, "no_index_projection");
});

// ---------------------------------------------------------------------------------------
// Replays against the archived relay requests
// ---------------------------------------------------------------------------------------

const INVENTORY_KINDS: Record<string, WorkflowAttachmentArtifactKind> = {
  "Source Digest JSON": "source_digest",
  "Idea Report JSON": "idea_report",
  "Novelty Context Check JSON": "novelty_context_check",
  "Research Contract Target Definition JSON": "research_target_contract",
  "Research Contract Claim-Evidence Map JSON": "claim_evidence_contract",
  "Data-Need Check JSON": "data_need_check",
  "Data Contract JSON": "data_contract",
  "Data Auto Acquisition JSON": "data_auto_acquisition",
  "Derivation Plan JSON": "derivation_plan",
  "Theory Derivation Addendum JSON": "derivation_addendum",
  "Program Planning Handoff JSON": "program_planning_handoff",
  "Programming Plan JSON": "programming_plan",
  "Program Data Preparation JSON": "program_data_preparation",
};

const MANUSCRIPT_REVIEW_KINDS: Record<string, WorkflowAttachmentArtifactKind> = {
  "Source Digest JSON": "source_digest",
  "Novelty Context Check JSON": "novelty_context_check",
};

function replayArchivedPack(
  markers: ParsedWorkflowArtifactMarker[],
  stageLabel: string,
  kinds: Record<string, WorkflowAttachmentArtifactKind>,
  selectedIdeaId: string,
): {
  originalText: string;
  replayText: string;
  applications: Array<{ label: string; form: string; applied: boolean; fallbackReason?: string; artifactStoreId?: string }>;
  inputs: WorkflowPromptArtifactInput[];
} {
  // The session catalog holds every body the earlier calls registered: the archived markers
  // themselves stand in for it (same id, same SHA-256, same source path).
  const catalog: WorkflowAttachmentCatalogEntry[] = markers.map((marker) => ({
    id: marker.id,
    sha256: marker.sha256,
    sourcePath: marker.sourcePath,
    artifactClass: marker.artifactClass,
  }));
  const originalInputs: WorkflowPromptArtifactInput[] = markers.map((marker) => ({
    id: marker.id,
    preserveId: true,
    label: marker.label,
    content: marker.content,
    sourcePath: marker.sourcePath,
    required: marker.required,
    mode: (marker.mode ?? "full") as WorkflowPromptArtifactInput["mode"],
    stage: marker.stage,
  }));
  const originalText = buildWorkflowArtifactPack(originalInputs).text;
  const applications: Array<{ label: string; form: string; applied: boolean; fallbackReason?: string; artifactStoreId?: string }> = [];
  const inputs: WorkflowPromptArtifactInput[] = [];
  for (const [index, marker] of markers.entries()) {
    const kind = kinds[marker.label];
    if (!kind) {
      inputs.push(originalInputs[index]!);
      continue;
    }
    const application = applyStageAttachmentPolicy({
      stageLabel,
      artifactKind: kind,
      policyVersion: "v1",
      conditions: { noveltyRefreshNotRequired: true },
      input: {
        id: marker.id,
        label: marker.label,
        content: marker.content,
        sourcePath: marker.sourcePath,
        required: marker.required,
        mode: (marker.mode ?? "full") as WorkflowAttachmentPolicyArtifactInput["mode"],
      },
      catalog,
      selectedIdeaId,
    });
    applications.push({
      label: marker.label,
      form: application.form,
      applied: application.applied,
      fallbackReason: application.fallbackReason,
      artifactStoreId: application.artifactStoreId,
    });
    if (!application.input) continue;
    inputs.push({
      id: application.input.id,
      preserveId: true,
      label: application.input.label,
      content: application.input.content,
      sourcePath: application.input.sourcePath,
      required: application.input.required,
      mode: application.input.mode,
      stage: marker.stage,
    });
  }
  return { originalText, replayText: buildWorkflowArtifactPack(inputs).text, applications, inputs };
}

test("replay: the archived Evidence Inventory call loses at least 235K chars, keeps the survey, and gains no MISSING marker", (t) => {
  const prompt = readArchivedRequestPrompt(t, "1787774248040");
  if (!prompt) return;
  const markers = parseWorkflowArtifactMarkers(prompt);
  assert.ok(markers.length >= 15);
  const target = archivedRecord(markers, "Research Contract Target Definition JSON");
  const selectedIdeaId = String(target?.selectedIdeaId ?? "");
  assert.ok(selectedIdeaId);
  const replay = replayArchivedPack(markers, L.evidenceInventory, INVENTORY_KINDS, selectedIdeaId);
  const saved = replay.originalText.length - replay.replayText.length;
  t.diagnostic(`Evidence Inventory replay: ${replay.originalText.length} -> ${replay.replayText.length} chars (${saved} saved)`);
  assert.ok(saved >= 235_000, `expected at least 235K chars saved, saw ${saved}`);
  assert.equal(replay.applications.length, Object.keys(INVENTORY_KINDS).length, "every listed kind was present in the archived call");
  for (const application of replay.applications) {
    assert.equal(application.applied, true, `${application.label}: ${application.form} ${application.fallbackReason ?? ""}`);
  }
  const locators = replay.applications.filter((application) => application.form === "locator");
  assert.equal(locators.length, 10, "digest plus the nine superseded optional bodies");
  for (const locator of locators) {
    const marker = markers.find((entry) => entry.label === locator.label);
    assert.equal(locator.artifactStoreId, marker?.id, `${locator.label} resolves to its own catalog id`);
  }
  assert.equal(replay.applications.filter((application) => application.form === "projection").length, 3);
  // The survey stays complete; the complete authorities stay complete.
  const surveyInput = replay.inputs.find((entry) => entry.label === "Literature Survey JSON");
  const surveyMarker = markers.find((entry) => entry.label === "Literature Survey JSON");
  assert.ok(surveyInput && surveyMarker && surveyInput.content === surveyMarker.content);
  for (const label of ["Source Formula Ledger JSON", "Derivation Execution JSON", "Derivation Review JSON", "Computation Review JSON", "Data Intake Validation JSON", "Calculation-Need Check JSON"]) {
    const replayInput = replay.inputs.find((entry) => entry.label === label);
    const marker = markers.find((entry) => entry.label === label);
    assert.ok(replayInput && marker && replayInput.content === marker.content, `${label} stays complete`);
  }
  assert.equal((replay.originalText.match(/\[\[AP_ARTIFACT_MISSING/g) ?? []).length, 0);
  assert.equal((replay.replayText.match(/\[\[AP_ARTIFACT_MISSING/g) ?? []).length, 0, "no new MISSING marker");
  // Every locator line in the replayed pack parses and names an entry whose hash equals the original body.
  const replayMarkers = parseWorkflowArtifactMarkers(replay.replayText);
  const locatorMarkers = replayMarkers.filter((entry) => /\(engine locator only/.test(entry.label));
  assert.equal(locatorMarkers.length, 10);
  for (const locatorMarker of locatorMarkers) {
    const parsed = parseWorkflowAttachmentLocatorLine(locatorMarker.content);
    assert.ok(parsed, `${locatorMarker.label} carries a parseable locator line`);
    const original = markers.find((entry) => entry.id === parsed.artifactStoreId);
    assert.ok(original && original.sha256 === parsed.sourceArtifactSha256);
    assert.equal(locatorMarker.sourcePath, undefined);
  }
});

test("replay: the archived Manuscript Review call loses at least 20K chars and gains no MISSING marker", (t) => {
  const prompt = readArchivedRequestPrompt(t, "1787774248055");
  if (!prompt) return;
  const markers = parseWorkflowArtifactMarkers(prompt);
  const target = archivedRecord(markers, "Research Contract Target Definition JSON");
  const selectedIdeaId = String(target?.selectedIdeaId ?? "");
  assert.ok(selectedIdeaId);
  const replay = replayArchivedPack(markers, L.manuscriptReview, MANUSCRIPT_REVIEW_KINDS, selectedIdeaId);
  const saved = replay.originalText.length - replay.replayText.length;
  t.diagnostic(`Manuscript Review replay: ${replay.originalText.length} -> ${replay.replayText.length} chars (${saved} saved)`);
  assert.ok(saved >= 20_000, `expected at least 20K chars saved, saw ${saved}`);
  assert.deepEqual(
    replay.applications.map((application) => [application.label, application.form, application.applied]),
    [
      ["Source Digest JSON", "locator", true],
      ["Novelty Context Check JSON", "projection", true],
    ],
  );
  assert.equal((replay.replayText.match(/\[\[AP_ARTIFACT_MISSING/g) ?? []).length, (replay.originalText.match(/\[\[AP_ARTIFACT_MISSING/g) ?? []).length);
  for (const label of ["Complete Manuscript Draft TeX", "Selected Literature References JSON", "Research Contract Target Definition JSON", "Derivation Review JSON Handoff"]) {
    const replayInput = replay.inputs.find((entry) => entry.label === label);
    const marker = markers.find((entry) => entry.label === label);
    assert.ok(replayInput && marker && replayInput.content === marker.content, `${label} stays complete`);
  }
});

test("replay: the Claim Decisions rule keeps the complete Novelty Context Check when a final-scope reconciliation is due", (t) => {
  const prompt = readArchivedRequestPrompt(t, "1787774248053");
  if (!prompt) return;
  const markers = parseWorkflowArtifactMarkers(prompt);
  const noveltyMarker = markers.find((entry) => entry.label === "Novelty Context Check JSON");
  const reviewMarker = markers.find((entry) => entry.label === "Derivation Review JSON");
  const target = archivedRecord(markers, "Research Contract Target Definition JSON");
  assert.ok(noveltyMarker && reviewMarker && target);
  const selectedIdeaId = String(target.selectedIdeaId ?? "");
  const baseInput = {
    id: noveltyMarker.id,
    label: noveltyMarker.label,
    content: noveltyMarker.content,
    sourcePath: noveltyMarker.sourcePath,
    required: noveltyMarker.required,
  };
  const refreshDue = applyStageAttachmentPolicy({
    stageLabel: L.claimDecisions,
    artifactKind: "novelty_context_check",
    policyVersion: "v1",
    conditions: { noveltyRefreshNotRequired: false },
    input: baseInput,
    selectedIdeaId,
  });
  assert.equal(refreshDue.form, "full");
  assert.equal(refreshDue.input, baseInput);
  const noRefresh = applyStageAttachmentPolicy({
    stageLabel: L.claimDecisions,
    artifactKind: "novelty_context_check",
    policyVersion: "v1",
    conditions: { noveltyRefreshNotRequired: true },
    input: baseInput,
    selectedIdeaId,
  });
  assert.equal(noRefresh.form, "projection");
  assert.equal(noRefresh.applied, true);
  const review = applyStageAttachmentPolicy({
    stageLabel: L.claimDecisions,
    artifactKind: "derivation_review",
    policyVersion: "v1",
    input: { id: reviewMarker.id, label: reviewMarker.label, content: reviewMarker.content, sourcePath: reviewMarker.sourcePath, required: true },
  });
  assert.equal(review.applied, true);
  assert.deepEqual(review.omittedKeys, ["reviewText"]);
  const saved = reviewMarker.content.length - review.input!.content.length;
  t.diagnostic(`Claim Decisions Derivation Review handoff: ${reviewMarker.content.length} -> ${review.input!.content.length} chars (${saved} saved)`);
  assert.ok(saved >= 4_000, `expected the embedded reviewText copy to be removed, saw ${saved}`);
});

// ---------------------------------------------------------------------------------------
// Session pin, storage carry, and orchestrator wiring
// ---------------------------------------------------------------------------------------

test("persisted authority maps and exclusion lists read the record path a transformed entry stands in for", () => {
  // The transformed entry is registered without a path (never posing as the record) but keeps
  // the record path; the disk copies (Program Planning Handoff / Program Data Preparation
  // bootstrap `authoritativeArtifactPaths`, the local mechanical inventory, the prepared-data
  // exclusion list) equal the pre-policy paths.
  assert.equal(resolveAttachmentRecordPath({ path: "s/a.json" }), "s/a.json");
  assert.equal(resolveAttachmentRecordPath({ path: undefined, recordPath: "s/a.json" }), "s/a.json");
  assert.equal(resolveAttachmentRecordPath({ path: "s/twin.json", recordPath: "s/a.json" }), "s/twin.json");
  assert.equal(resolveAttachmentRecordPath({}), undefined);
  const prePolicy = [
    { id: "digest", label: "Source Digest JSON", path: "s/source-digest.json" },
    { id: "ledger", label: "Source Formula Ledger JSON", path: "s/ledger.json" },
    { id: "inline", label: "Inline JSON", content: "{}" },
  ];
  const routed = prePolicy.map((entry) =>
    entry.id === "digest" ? { ...entry, path: undefined, recordPath: entry.path, content: "{\"locator\":true}" } : entry,
  );
  const mapOf = (entries: Array<{ id: string; path?: string; recordPath?: string }>) =>
    Object.fromEntries(entries.map((entry) => [entry.id, resolveAttachmentRecordPath(entry) ?? null]));
  assert.deepEqual(mapOf(routed), mapOf(prePolicy));
  assert.deepEqual(mapOf(routed), { digest: "s/source-digest.json", ledger: "s/ledger.json", inline: null });
  assert.deepEqual(routed.map((entry) => resolveAttachmentRecordPath(entry)), prePolicy.map((entry) => entry.path));
  // Every disk/exclusion use in the two writers goes through the helper; none reads `artifact.path` directly.
  for (const method of ["writeProgramPlanningHandoffArtifact", "applyProgramDataPreparationWithoutRepairRollback"]) {
    const text = methodText(method);
    assert.match(
      text,
      /authoritativeArtifactPaths: Object\.fromEntries\(\s*authoritativeArtifacts\.map\(\(artifact\) => \[artifact\.id, reportPath\(resolveAttachmentRecordPath\(artifact\)\)\]\),\s*\)/,
      `${method} persists the record path`,
    );
    assert.match(text, /authoritativeArtifacts\.map\(\(artifact\) => resolveAttachmentRecordPath\(artifact\)\)/, `${method} excludes the record path from the prepared-data pack`);
    assert.doesNotMatch(text, /reportPath\(artifact\.path\)|\(artifact\) => artifact\.path\b|artifact\.path \?/, `${method} never reads the transformed entry's path`);
    assert.match(text, /recordPath\?: string;/, `${method} declares the record path on its authority list`);
  }
  const dataPreparation = methodText("applyProgramDataPreparationWithoutRepairRollback");
  assert.match(dataPreparation, /const recordPath = resolveAttachmentRecordPath\(artifact\);\s*return \[artifact\.id, recordPath \? formatWorkflowArtifactPathForReport\(recordPath\) : null\];/);
  assert.match(dataPreparation, /authoritativeArtifacts\s*\.map\(\(artifact\) => resolveAttachmentRecordPath\(artifact\)\)\s*\.filter\(/);
});

test("attachmentPolicyVersion is pinned on new sessions, carried by normalizeWorkflow, absent on legacy sessions, and mirrored in both type files", () => {
  assert.equal(normalizeWorkflow(undefined).attachmentPolicyVersion, "v1");
  const base = normalizeWorkflow(undefined);
  assert.equal(normalizeWorkflow({ ...base, attachmentPolicyVersion: "v2" }).attachmentPolicyVersion, "v2");
  assert.equal(normalizeWorkflow({ ...base, attachmentPolicyVersion: "v1" }).attachmentPolicyVersion, "v1");
  const legacy = { ...base };
  delete legacy.attachmentPolicyVersion;
  assert.equal(normalizeWorkflow(legacy).attachmentPolicyVersion, undefined, "legacy sessions stay unpinned (every attachment in full)");
  assert.equal(
    normalizeWorkflow({ ...base, attachmentPolicyVersion: "v9" as unknown as "v1" }).attachmentPolicyVersion,
    undefined,
    "unknown values are dropped, never promoted",
  );
  assert.match(serverTypesText, /attachmentPolicyVersion\?: "v1" \| "v2";/);
  assert.match(clientTypesText, /attachmentPolicyVersion\?: "v1" \| "v2";/);
  assert.match(storageText, /attachmentPolicyVersion: "v1",/);
  assert.match(
    storageText,
    /attachmentPolicyVersion: next\.attachmentPolicyVersion === "v2"\s*\? "v2"\s*: next\.attachmentPolicyVersion === "v1"\s*\? "v1"\s*: undefined,/,
  );
});

test("inherited v3 compatibility: every wave-1 call site routes the listed kinds through the stage policy helper with its own stage label", () => {
  const expectations: Array<[string, string, WorkflowAttachmentArtifactKind[]]> = [
    ["generateApiDataNeedCheckArtifact", L.dataNeedCheck, ["source_manifest"]],
    ["generateApiDataContractArtifact", L.dataContract, ["source_manifest"]],
    ["generateApiDataAutoAcquisitionArtifact", L.dataAutoAcquisition, ["source_manifest", "source_formula_ledger"]],
    ["buildDerivationPlanContextForPrompt", L.derivationPlan, ["source_manifest", "source_digest", "novelty_context_check"]],
    ["generateDerivationBoard", L.derivationExecution, ["source_manifest"]],
    ["generateApiDerivationReviewPayload", L.derivationReview, ["source_manifest"]],
    ["generateApiCalculationNeedCheckPayload", L.calculationNeedCheck, ["novelty_context_check", "data_auto_acquisition", "data_upload_manifest", "derivation_addendum"]],
    ["writeProgramPlanningHandoffArtifact", L.programPlanningHandoff, ["source_manifest", "source_digest"]],
    ["applyProgramDataPreparationWithoutRepairRollback", L.programDataPreparation, ["source_digest"]],
    ["generateApiComputationReviewPayload", L.computationReview, ["research_target_contract", "claim_evidence_contract"]],
    ["generateApiClaimReconciliationPayload", L.claimDecisions, ["novelty_context_check", "derivation_review"]],
    ["generateApiManuscriptDraftPayload", L.manuscriptDraft, ["source_digest", "novelty_context_check"]],
    ["generateApiManuscriptReviewPayload", L.manuscriptReview, ["source_digest", "novelty_context_check"]],
  ];
  for (const [method, stageLabel, kinds] of expectations) {
    const text = methodText(method);
    for (const kind of kinds) {
      const pattern = new RegExp(
        `buildStagePolicyAttachments\\(\\s*session,\\s*${JSON.stringify(stageLabel).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")},\\s*"${kind}"`,
      );
      assert.match(text, pattern, `${method} routes ${kind} through the ${stageLabel} policy`);
    }
  }
  // Evidence Inventory uses a local binder that fixes the stage label once.
  const inventory = methodText("generateApiEvidenceLedgerPayload");
  assert.match(inventory, /this\.buildStagePolicyAttachments\(session, "Evidence Synthesis: Evidence Inventory", artifactKind, entry/);
  for (const kind of Object.values(INVENTORY_KINDS)) {
    assert.match(inventory, new RegExp(`inventoryAttachments\\("${kind}",`), `inventory routes ${kind}`);
  }
  assert.doesNotMatch(inventory, /inventoryAttachments\("source_formula_ledger"|inventoryAttachments\("derivation_review"|inventoryAttachments\("literature_survey"/);
  // Conditional rows receive the engine-known predicates.
  for (const method of ["generateApiDataContractArtifact", "generateApiDataAutoAcquisitionArtifact", "buildDerivationPlanContextForPrompt", "generateDerivationBoard", "generateApiDerivationReviewPayload", "writeProgramPlanningHandoffArtifact", "generateApiClaimReconciliationPayload"]) {
    assert.match(methodText(method), /resolveStageAttachmentPolicyConditions\(session\)/, `${method} evaluates the predicates`);
  }
  const conditions = methodText("resolveStageAttachmentPolicyConditions");
  assert.match(conditions, /resolveDataIntakeSourceAuthorityRequirements\(dataNeedCheck, dataContractRecord\)/);
  assert.match(conditions, /scopeReconciliation\?\.noveltyRefreshRequired/);
  // The helper never reads a file for a full/omit resolution and never uses the record path as the projected entry's sourcePath.
  const helper = methodText("buildStagePolicyAttachments");
  assert.match(helper, /if \(form === "full"\) \{\s*return \[entry\];/);
  assert.match(helper, /if \(form === "omit"\) \{\s*return \[\];/);
  assert.match(helper, /path: undefined,\s*recordPath: entry\.path,/);
  assert.match(helper, /required: entry\.required \?\? Boolean\(entry\.path\)/);
  // A caller-supplied catalog is used before the per-entry read; the Evidence Inventory reads it once.
  assert.match(helper, /options\.catalog \?\? \(await this\.readStageAttachmentCatalog\(session\)\)/);
  assert.match(inventory, /const inventoryAttachmentCatalog = workflow\.attachmentPolicyVersion\s*\? await this\.readStageAttachmentCatalog\(session\)\s*: undefined;/);
  assert.match(inventory, /catalog: inventoryAttachmentCatalog,/);
  // A catalog read failure other than a missing file is logged, never silent.
  assert.match(methodText("readStageAttachmentCatalog"), /console\.warn\(\s*`\[attachment-policy\] session \$\{session\.id\}: catalog\.json unreadable/);
  // The Data-Need novelty authority is inserted by id, not by a fixed position.
  const dataNeed = methodText("generateApiDataNeedCheckArtifact");
  assert.doesNotMatch(dataNeed, /splice\(2, 0,/);
  assert.match(dataNeed, /findIndex\(\s*\(entry\) => entry\.id === "data-need-source-manifest-authority",?\s*\)/);
  assert.match(dataNeed, /dataNeedArtifactInputs\.splice\(noveltyAuthorityIndex, 0, \{\s*id: "data-need-current-novelty-authority"/);
  // The pinned Manuscript Draft literal survives inside the policy call.
  assert.match(methodText("generateApiManuscriptDraftPayload"), /\{ label: "Novelty Context Check JSON", path: workflow\.noveltyContextCheckJsonPath \}/);
  // Charter documents the policy.
  assert.match(charterText, /per-stage attachment policy/);
  assert.match(charterText, /attachmentPolicyVersion/);
});

test("head window: eligibility, projection header, and label suffix are mechanical", () => {
  const long = "line of a plain text body\n".repeat(2_000);
  assert.ok(long.length > 24_000);
  assert.equal(resolveAttachmentHeadWindowEligibility({ content: long }, 24_000).eligible, true);
  assert.deepEqual(resolveAttachmentHeadWindowEligibility({ content: long }, 0), { eligible: false, reason: "cap_disabled" });
  assert.deepEqual(resolveAttachmentHeadWindowEligibility({ content: "short" }, 24_000), { eligible: false, reason: "below_cap" });
  assert.deepEqual(resolveAttachmentHeadWindowEligibility({ content: "" }, 24_000), { eligible: false, reason: "empty_content" });
  assert.deepEqual(
    resolveAttachmentHeadWindowEligibility({ content: long, mode: "handoff" }, 24_000),
    { eligible: false, reason: "not_full_mode" },
  );
  const jsonRecord = JSON.stringify({ rows: Array.from({ length: 3_000 }, (_, index) => ({ index, value: `v${index}` })) });
  assert.ok(jsonRecord.length > 24_000);
  assert.deepEqual(resolveAttachmentHeadWindowEligibility({ content: jsonRecord }, 24_000), { eligible: false, reason: "json_record" });
  const jsonArray = JSON.stringify(Array.from({ length: 3_000 }, (_, index) => `row-${index}`));
  assert.deepEqual(resolveAttachmentHeadWindowEligibility({ content: jsonArray }, 24_000), { eligible: false, reason: "json_record" });
  // Structured, tabular, bibliographic, and code files are never windowed.
  for (const sourcePath of ["data/rows.csv", "data/table.tsv", "refs/merged.bib", "pkg/top-program.py", "records.json"]) {
    assert.deepEqual(
      resolveAttachmentHeadWindowEligibility({ content: long, sourcePath }, 24_000),
      { eligible: false, reason: "exempt_extension" },
      sourcePath,
    );
  }
  assert.equal(resolveAttachmentHeadWindowEligibility({ content: long, sourcePath: "raw/text_representations/a.txt" }, 24_000).eligible, true);
  assert.equal(resolveAttachmentHeadWindowEligibility({ content: long, sourcePath: "src/main.tex" }, 24_000).eligible, false);
  assert.equal(resolveAttachmentHeadWindowEligibility({ content: long, sourcePath: "logs/run.log" }, 24_000).eligible, true);
  // A text body that merely begins with a bracket is still text.
  assert.equal(resolveAttachmentHeadWindowEligibility({ content: `[section one]\n${long}` }, 24_000).eligible, true);

  const projected = applyWorkflowAttachmentHeadWindow({
    input: {
      id: "acquired-text-3",
      label: "Acquired payload text representation 3",
      content: long,
      sourcePath: "raw/text_representations/three.txt",
      required: true,
      mode: "full",
    },
    capChars: 24_000,
    artifactStoreId: "acquired-payload-text-representation-3-abcdef123456",
  });
  assert.ok(projected.label.endsWith(WORKFLOW_ATTACHMENT_HEAD_WINDOW_LABEL_SUFFIX));
  assert.equal(projected.id, "acquired-text-3");
  assert.equal(projected.sourcePath, undefined);
  assert.equal(projected.required, true);
  assert.equal(projected.mode, "metadata");
  const record = parseWorkflowAttachmentHeadWindowLine(projected.content);
  assert.ok(record);
  assert.equal(record.schemaVersion, WORKFLOW_ATTACHMENT_HEAD_WINDOW_SCHEMA_VERSION);
  assert.equal(record.artifactStoreId, "acquired-payload-text-representation-3-abcdef123456");
  assert.equal(record.sourceArtifactPath, "raw/text_representations/three.txt");
  assert.equal(record.sourceArtifactSha256, sha256Text(long));
  assert.equal(record.charCount, long.length);
  const { headChars, tailChars } = resolveAttachmentHeadWindowSplit(24_000);
  assert.equal(headChars + tailChars, 24_000);
  assert.equal(record.headCharCount, headChars);
  assert.equal(record.tailCharCount, tailChars);
  assert.equal(record.inlinedCharCount, 24_000);
  assert.equal(record.omittedCharCount, long.length - 24_000);
  assert.match(record.headWindowAuthority, /artifact access/);
  const body = projected.content.slice(projected.content.indexOf("\n") + 1);
  const omission = buildWorkflowAttachmentHeadWindowOmissionLine(long.length - 24_000);
  assert.equal(body, `${long.slice(0, headChars)}\n${omission}\n${long.slice(long.length - tailChars)}`);
  assert.equal(isWorkflowAttachmentHeadWindowLabel(projected.label), true);
  assert.equal(isWorkflowAttachmentHeadWindowLabel("Acquired payload text representation 3"), false);
  assert.equal(parseWorkflowAttachmentHeadWindowLine("plain first line\nmore"), undefined);
  assert.equal(parseWorkflowAttachmentHeadWindowLine(`${JSON.stringify({ schemaVersion: "other" })}\nbody`), undefined);
  // The window never splits a surrogate pair.
  const paired = `ab${"\u{1F600}".repeat(10)}`;
  assert.equal(sliceAttachmentHeadWindow(paired, 3), "ab");
  assert.equal(sliceAttachmentHeadWindow(paired, 4), "ab\u{1F600}");
  assert.equal(sliceAttachmentHeadWindow("abc", 10), "abc");
  assert.equal(sliceAttachmentTailWindow(paired, 2), "\u{1F600}");
  assert.equal(sliceAttachmentTailWindow(paired, 3), "\u{1F600}");
  assert.equal(sliceAttachmentTailWindow("abc", 10), "abc");
  assert.equal(sliceAttachmentTailWindow("abcdef", 2), "ef");
});

test("inherited v3 compatibility: head window cap resolves from the environment override and 0 disables it", () => {
  assert.equal(resolveAttachmentHeadWindowChars(undefined), WORKFLOW_ATTACHMENT_HEAD_WINDOW_CHARS);
  assert.equal(resolveAttachmentHeadWindowChars(""), WORKFLOW_ATTACHMENT_HEAD_WINDOW_CHARS);
  assert.equal(resolveAttachmentHeadWindowChars("0"), 0);
  assert.equal(resolveAttachmentHeadWindowChars("12000"), 12_000);
  assert.equal(resolveAttachmentHeadWindowChars("12000.9"), 12_000);
  assert.equal(resolveAttachmentHeadWindowChars("-5"), WORKFLOW_ATTACHMENT_HEAD_WINDOW_CHARS);
  assert.equal(resolveAttachmentHeadWindowChars("many"), WORKFLOW_ATTACHMENT_HEAD_WINDOW_CHARS);
  assert.match(charterText, /head window/);
  assert.match(charterText, /AP_ATTACHMENT_HEAD_WINDOW_CHARS/);
  assert.match(charterText, /bounded_required_attachment/);
});

test("head windows are selected direct-first: nothing below the inline budget, largest eligible bodies first, twins together", () => {
  const a = { sha256: "a".repeat(64), charCount: 100_000, eligible: true };
  const b = { sha256: "b".repeat(64), charCount: 60_000, eligible: true };
  const c = { sha256: "c".repeat(64), charCount: 50_000, eligible: false };
  const options = { inlineBudgetChars: 150_000, capChars: 24_000 };
  assert.deepEqual([...selectAttachmentHeadWindowShas([a, b, c], { ...options, inlineBudgetChars: 300_000 })], []);
  // 210K total > 150K: windowing a (-76K) brings it to 134K, so b stays complete.
  assert.deepEqual([...selectAttachmentHeadWindowShas([a, b, c], options)], [a.sha256]);
  // A tighter budget windows b as well; the ineligible c is never selected.
  assert.deepEqual([...selectAttachmentHeadWindowShas([a, b, c], { ...options, inlineBudgetChars: 100_000 })], [a.sha256, b.sha256]);
  // Byte-identical twins count once and are decided together; an ineligible twin keeps both complete.
  assert.deepEqual([...selectAttachmentHeadWindowShas([a, { ...a, eligible: false }, b], { ...options, inlineBudgetChars: 100_000 })], [b.sha256]);
  assert.deepEqual([...selectAttachmentHeadWindowShas([a, b], { inlineBudgetChars: 0, capChars: 24_000 })], []);
  assert.equal(resolveAttachmentInlineBudgetChars(148_000, undefined), Math.floor(148_000 * 3.5 * WORKFLOW_ATTACHMENT_HEAD_WINDOW_INLINE_BUDGET_FRACTION));
  assert.equal(resolveAttachmentInlineBudgetChars(148_000, "30000"), 30_000);
  assert.equal(resolveAttachmentInlineBudgetChars(148_000, "junk"), Math.floor(148_000 * 3.5 * WORKFLOW_ATTACHMENT_HEAD_WINDOW_INLINE_BUDGET_FRACTION));
  assert.equal(resolveAttachmentInlineBudgetChars(0, undefined), 0);
  // API-authored whole documents are never windowed.
  const long = "x".repeat(30_000);
  for (const sourcePath of ["manuscript-draft/manuscript.tex", "notes/report.md", "source/main.ltx", "source/main.latex"]) {
    assert.deepEqual(resolveAttachmentHeadWindowEligibility({ content: long, sourcePath }, 24_000), { eligible: false, reason: "exempt_extension" }, sourcePath);
  }
});

test("oversized text attachments and locator misses register the complete body before a bounded transport form is emitted", () => {
  const helper = methodText("ensureArtifactStoreObjectForTransport");
  assert.match(helper, /resolveArtifactStoreLocatorEntry\(catalog, sourceArtifactSha256, input\.sourcePath\)/);
  assert.match(helper, /slugifyArtifactId\(input\.id \|\| input\.label\)/);
  assert.match(helper, /registerWorkflowArtifactObjects\(\{/);
  assert.match(helper, /console\.info\(\s*`\[attachment-transport\]/);
  assert.match(helper, /console\.warn\(\s*`\[attachment-transport\]/);
  // The locator form registers on a catalog miss instead of silently re-inlining the body.
  const policy = methodText("buildStagePolicyAttachments");
  assert.match(policy, /await this\.ensureArtifactStoreObjectForTransport\(/);
  assert.match(policy, /catalog: locatorCatalog,/);
  // Both attachment builders route oversized plain text through the head-window projector.
  const bundle = methodText("buildCriticalWorkflowArtifactBundleForPrompt");
  assert.match(bundle, /const headWindow = await this\.createAttachmentHeadWindowContext\(session\);/);
  // Direct-first: bodies are windowed only when the bundle exceeds its inline budget, and a
  // pinned identity (preserveId) is never windowed.
  assert.match(bundle, /selectAttachmentHeadWindowShas\(/);
  assert.match(bundle, /!artifact\.preserveId &&\s*\(artifact\.artifactClass \?\? inferWorkflowArtifactClassFromPath\(displaySourcePath\)\) === "canonical" &&\s*resolveAttachmentHeadWindowEligibility\(/);
  assert.match(bundle, /await this\.projectOversizedTextAttachment\(/);
  const prepared = methodText("buildCompletePreparedDataArtifactPack");
  assert.match(prepared, /collectDataIntakeAcquisitionPayloadPaths\(session\.workflow\.dataAutoAcquisitionFetchManifest\)/);
  assert.match(prepared, /selectAttachmentHeadWindowShas\(/);
  const projector = methodText("projectOversizedTextAttachment");
  assert.match(projector, /session\.workflow\.attachmentPolicyVersion === undefined/);
  assert.match(projector, /resolveAttachmentHeadWindowEligibility\(input, context\.capChars\)/);
  // A required head window activates planning; a provider context-length rejection retries once through planning.
  assert.match(orchestratorText, /const requiredHeadWindowPresent = headWindowMarkers\.some\(\(marker\) => marker\.required\);/);
  assert.match(orchestratorText, /reason: "bounded_required_attachment"/);
  assert.match(orchestratorText, /isProviderContextLengthError\(error\)/);
  assert.match(orchestratorText, /reason: "provider_context_length_error",/);
  // The planner and Data Intake Validation prompts state the head-window contract.
  assert.match(orchestratorText, /engine head-window suffix inlines only its leading and trailing characters/);
  assert.match(orchestratorText, /an exact read of it \(or an explicit blocker\) discharges a required window entry's read obligation and classifying it in coverage covers the window entry, while re-reading the partial window entry itself never discharges it/);
  // A terminated planner conversation of any call carrying head windows is set aside; the
  // narrowing-round counter travels with the conversation checkpoint.
  assert.match(orchestratorText, /if \(Object\.keys\(headWindowCompleteBodyIdByEntryId\)\.length > 0\) \{\s*await fs\s*\.rename\(/);
  assert.match(orchestratorText, /repeatedGapNoticeSignature: previousGapNoticeSignature,\s*finalContextBudgetNoticeRounds,/);
  assert.match(orchestratorText, /finalContextBudgetNoticeRounds = partial\.finalContextBudgetNoticeRounds!;/);
  assert.match(orchestratorText, /registeredArtifactIds\.has\(marker\.id\) && isWorkflowAttachmentHeadWindowLabel\(marker\.label\)/);
  // A planned request the provider rejects as too long sets its ready context aside; head
  // windows loaded as authorities resolve to their complete bodies.
  assert.match(orchestratorText, /const invalidated = await invalidateArtifactAccessReadyContext\(auditDirectory, providerMessage\);/);
  assert.match(orchestratorText, /const previousProviderRejection = await consumeArtifactAccessProviderRejection\(accessDirectory\);/);
  assert.equal((orchestratorText.match(/await resolveHeadWindowCompleteBodyArtifact\(workspacePath, sessionId, /g) ?? []).length, 2);
  assert.match(orchestratorText, /headWindowRequiredReadAliases/);
  assert.match(orchestratorText, /the call is not sent on a partial prompt \(bounded_required_attachment\)/);
  // Optional windows activate planning too; a transport-only call never carries a required window.
  assert.match(orchestratorText, /const boundedAttachment = artifactAccessEligible && headWindowMarkers\.length > 0;/);
  assert.match(orchestratorText, /the partial prompt is not sent \(bounded_required_attachment\)/);
  assert.match(orchestratorText, /conversation-checkpoint\.terminated-/);
  assert.match(orchestratorText, /MAX_FINAL_CONTEXT_BUDGET_NOTICE_ROUNDS = 2/);
  assert.match(orchestratorText, /existing\.id\.endsWith\(`-\$\{sourceArtifactSha256\.slice\(0, 12\)\}`\)/);
  assert.match(orchestratorText, /autophysicist-final-context-budget-repair-v1/);
  assert.match(orchestratorText, /a head window alone is not an inspection of the payload/);
});
