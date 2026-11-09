import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const orchestratorSource = fs.readFileSync(
  new URL("../src/services/orchestrator.ts", import.meta.url),
  "utf8",
);

test("Code Generation v4 fingerprints accepted upstream closure and builds it before authoring", () => {
  assert.match(
    orchestratorSource,
    /validationContextSha256:\s*hashCodeGenerationValidationContext\(validationContext\)/,
  );
  assert.match(
    orchestratorSource,
    /const validationContext = buildCodeGenerationValidationContext\(\{[\s\S]*?programDataPreparationArtifact,[\s\S]*?programPlanningHandoffArtifact,[\s\S]*?programmingPlanArtifact:/,
  );
  assert.match(
    orchestratorSource,
    /const CODE_GENERATION_CHECKPOINT_VERSION = "autophysicist-code-generation-v4"/,
  );
  assert.match(orchestratorSource, /autophysicist-code-package-manifest-v3/);
  assert.match(orchestratorSource, /autophysicist-code-integration-review-v3/);
  assert.match(orchestratorSource, /generateProgramPackage\([\s\S]*?compactFeedbackSummary,[\s\S]*?validationContext,/);
});

test("manifest and whole-source parsers all invoke shared closure validators", () => {
  const manifestParser = orchestratorSource.slice(
    orchestratorSource.indexOf("function parseCodeGenerationPackageManifest"),
    orchestratorSource.indexOf("function parseCodeGenerationIntegrationReview"),
  );
  assert.match(manifestParser, /validateCodeGenerationPackageManifest\(manifest/);
  assert.match(manifestParser, /contractCoverage:\s*parseCodeGenerationContractCoverage/);

  const wholePackageParser = orchestratorSource.slice(
    orchestratorSource.indexOf("function parseCodeGenerationWholePackageArtifact"),
    orchestratorSource.indexOf("function buildCodeGenerationWholePackagePrompt"),
  );
  assert.match(wholePackageParser, /validateCodeGenerationModuleArtifact/);
  assert.match(wholePackageParser, /implementedCoverageKeys/);

  const wholeModuleParser = orchestratorSource.slice(
    orchestratorSource.indexOf("function parseCodeGenerationWholeModuleArtifact"),
    orchestratorSource.indexOf("function buildCodeGenerationWholeModulePlan"),
  );
  assert.match(wholeModuleParser, /validateCodeGenerationModuleArtifact/);
  assert.match(wholeModuleParser, /implementedCoverageKeys/);
});

test("checkpoint reuse preserves module contracts and is revalidated before acceptance", () => {
  const packageGenerator = orchestratorSource.slice(
    orchestratorSource.indexOf("private async generateProgramPackage"),
    orchestratorSource.indexOf("private async generateProgramBoard"),
  );
  assert.match(
    packageGenerator,
    /overlaid module checkpoint[\s\S]*?validateCodeGenerationModuleArtifact/,
  );
  assert.match(
    packageGenerator,
    /reused module checkpoint[\s\S]*?validateCodeGenerationModuleArtifact/,
  );
  assert.match(
    packageGenerator,
    /const checkpointArtifact = parseCodeGenerationModuleChunkArtifact\([\s\S]*?JSON\.stringify\(checkpoint\.artifact\)/,
  );
  assert.match(
    packageGenerator,
    /const artifact = parseCodeGenerationModuleChunkArtifact\([\s\S]*?generated\.completion/,
  );
  assert.match(packageGenerator, /moduleInterface:\s*record\?\.moduleInterface \?\? \{\}/);
  assert.match(packageGenerator, /scientificContract:\s*record\?\.scientificContract \?\? \{\}/);
  assert.match(packageGenerator, /providedSymbols:\s*record\?\.providedSymbols \?\? \[\]/);
  assert.match(packageGenerator, /implementedCoverageKeys:\s*record\?\.implementedCoverageKeys \?\? \[\]/);
});

test("historical reuse is embedded-closure only and every mutable checkpoint has an exact schema gate", () => {
  const packageGenerator = orchestratorSource.slice(
    orchestratorSource.indexOf("private async generateProgramPackage"),
    orchestratorSource.indexOf("private async generateProgramBoard"),
  );
  assert.doesNotMatch(packageGenerator, /historicalCheckpointPackages/);
  assert.doesNotMatch(packageGenerator, /path\.join\(historical\.packageRoot,\s*["']modules["']/);
  assert.match(packageGenerator, /hash-verified accepted-package-v2[\s\S]*?embedded moduleArtifacts\/moduleRecords/);
  assert.match(packageGenerator, /historical\.repairPacketSha256 !== repairPacketSha256/);
  assert.match(packageGenerator, /historical\.moduleArtifacts\.find\(\(candidate\) => candidate\.path === module\.path\)/);
  assert.match(packageGenerator, /historical\.moduleRecords\.find\(\(candidate\) => candidate\.path === module\.path\)/);

  for (const schema of [
    "autophysicist-code-generation-manifest-checkpoint-v1",
    "autophysicist-code-whole-package-checkpoint-v1",
    "autophysicist-code-generation-module-checkpoint-v2",
    "autophysicist-code-whole-module-checkpoint-v1",
    "autophysicist-code-module-build-plan-checkpoint-v2",
    "autophysicist-code-module-chunk-checkpoint-v1",
    "autophysicist-code-module-assembly-review-checkpoint-v1",
  ]) {
    assert.match(
      packageGenerator,
      new RegExp(`checkpoint\\.schemaVersion\\s*={2,3}\\s*["']${schema}["']`),
      `${schema} must be checked before reuse`,
    );
  }
  assert.doesNotMatch(packageGenerator, /checkpoint\.modulePath\?\.toLowerCase\(\) !== module\.path\.toLowerCase\(\)/);
  assert.doesNotMatch(packageGenerator, /checkpoint\.artifact\?\.path\.toLowerCase\(\) === module\.path\.toLowerCase\(\)/);
});

test("accepted package is mechanically closed before persistence", () => {
  const assertionIndex = orchestratorSource.indexOf("assertCodeGenerationAcceptedPackageClosure({");
  const persistenceIndex = orchestratorSource.indexOf(
    'const acceptedPackagePath = path.join(packageRoot, "accepted-package.json")',
  );
  assert.ok(assertionIndex > 0, "final closure assertion must exist");
  assert.ok(persistenceIndex > assertionIndex, "final closure assertion must run before accepted-package persistence");
  assert.match(
    orchestratorSource,
    /parseCodeGenerationIntegrationReview\([\s\S]*?manifest,[\s\S]*?validationContext,[\s\S]*?\.\.\.moduleRecords\.values\(\)/,
  );
});

test("package authoring restores and persists the fingerprint-keyed checkpoint cache around the pending root", () => {
  const wrapper = orchestratorSource.slice(
    orchestratorSource.indexOf("private async generateProgramPackage"),
    orchestratorSource.indexOf("private async authorProgramPackageFromCheckpoints"),
  );
  assert.match(wrapper, /resolveCodeGenerationCheckpointCacheRoot\(canonicalOutputRoot, inputFingerprint\)/);
  const restoreIndex = wrapper.indexOf("restoreCodeGenerationCheckpointCache(");
  const authorIndex = wrapper.indexOf("this.authorProgramPackageFromCheckpoints(");
  const persistIndex = wrapper.indexOf("persistCodeGenerationCheckpointCache(");
  assert.ok(restoreIndex >= 0, "the cache must be restored into the pending root");
  assert.ok(authorIndex > restoreIndex, "authoring must start after the restore");
  assert.ok(persistIndex > authorIndex, "the cache must be persisted after authoring");
  assert.match(wrapper, /\} finally \{[\s\S]*?persistCodeGenerationCheckpointCache\(/);

  const authoring = orchestratorSource.slice(
    orchestratorSource.indexOf("private async authorProgramPackageFromCheckpoints"),
    orchestratorSource.indexOf("private async generateProgramBoard"),
  );
  // Both layers bind the same fingerprint through the one shared resolver.
  assert.match(wrapper, /resolveCodeGenerationInputFingerprint\(/);
  assert.match(authoring, /const \{ scientificRepairFeedback, inputFingerprint \} = resolveCodeGenerationInputFingerprint\(/);
  assert.doesNotMatch(authoring, /createCodeGenerationInputFingerprint\(/);
  // The manifest-revision request lives under the same checkpoint root the cache copies.
  assert.match(authoring, /const manifestRejectionPath = path\.join\(checkpointRoot, "package-manifest-revision-required\.json"\)/);
});

test("manifest and integration review calls get one mechanical repair; the whole-package call keeps its fallback ladder", () => {
  const authoring = orchestratorSource.slice(
    orchestratorSource.indexOf("private async authorProgramPackageFromCheckpoints"),
    orchestratorSource.indexOf("private async generateProgramBoard"),
  );
  assert.match(
    authoring,
    /completeWithOneMechanicalJsonRepair\(\{[\s\S]*?stageLabel: "Code Generation \[package manifest\]"[\s\S]*?parse: \(completion\) => parseCodeGenerationPackageManifest\(completion, validationContext\)/,
  );
  assert.match(authoring, /buildCodeGenerationManifestRepairGuidance\(\{[\s\S]*?availableArtifactIds: validationContext\.availableArtifactIds/);
  assert.match(
    authoring,
    /completeWithOneMechanicalJsonRepair\(\{[\s\S]*?stageLabel: `Code Generation \[integration review \$\{reviewRound\}\]`/,
  );
  assert.match(authoring, /integrationReviewRejectedSidecarFileName\(reviewRound\)/);
  assert.match(authoring, /buildCodeGenerationIntegrationReviewRepairGuidance\(unresolvedIssueCounts\)/);
  assert.match(authoring, /summarizeCodeGenerationUnresolvedIssueCounts\(reviewModuleRecords\)/);
  // The post-hoc manifest-preservation and entry-point checks are inside the repairable parse.
  assert.match(
    authoring,
    /parse: \(completion\) => \{[\s\S]*?parseCodeGenerationIntegrationReview\([\s\S]*?without preserving the complete manifest output-path set[\s\S]*?without preserving the manifest output-obligation mappings[\s\S]*?entry point conflicts with the API-authored package manifest[\s\S]*?return review;/,
  );
  assert.match(authoring, /mechanicalRepairApplied: reviewed\.repaired/);
  // The whole-package call is not wrapped: a structural failure there falls to complete modules.
  assert.match(
    authoring,
    /this\.completeWorkflowStageWithChairFailover\(\s*session,\s*models,\s*activeChair\.id,\s*"Code Generation \[complete package\]"/,
  );
  assert.doesNotMatch(authoring, /completeWithOneMechanicalJsonRepair\(\{[\s\S]{0,400}?"Code Generation \[complete package\]"/);

  const helper = orchestratorSource.slice(
    orchestratorSource.indexOf("private async completeWithOneMechanicalJsonRepair"),
    orchestratorSource.indexOf("Order the models an automatic idea-serialization repair may use"),
  );
  assert.equal((helper.match(/this\.completeWorkflowStageWithChairFailover\(/g) ?? []).length, 2, "exactly one repair call");
  assert.match(helper, /if \(!isCodeGenerationMechanicalRejection\(error\)\) throw error;/);
  assert.match(helper, /buildCodeGenerationMechanicalRepairMessage\(\{/);
  assert.match(helper, /\[\.\.\.options\.buildMessages\(model\), \{ role: "user", content: repairMessage \}\]/);
  const classifier = orchestratorSource.slice(
    orchestratorSource.indexOf("function isCodeGenerationMechanicalRejection"),
    orchestratorSource.indexOf("function normalizeApiAuthoredPythonModulePath"),
  );
  assert.match(classifier, /!\(error instanceof CodeGenerationUpstreamRouteError\)/);
  assert.match(classifier, /!\(error instanceof WorkflowArtifactContractError\)/);
  assert.match(classifier, /!isStopLikeWorkflowError\(error\)/);
});

test("author-side prompts reserve unresolvedIssues for unimplemented code and the reviewer prompt states the mechanical rules", () => {
  assert.match(
    orchestratorSource,
    /files\[\]\.unresolvedIssues and the package-level unresolvedIssues are reserved for code this response leaves unimplemented or incomplete\. Integration review can return status=passed only when every file-level and package-level unresolvedIssues array is empty; the engine merges package-level entries into the entry-point module record before review\./,
  );
  assert.match(
    orchestratorSource,
    /state the absent authority in scientificContract, and never fabricate a result\. unresolvedIssues is reserved for code this response leaves unimplemented or incomplete/,
  );
  assert.match(orchestratorSource, /unresolvedIssues is reserved for build-plan work left unimplemented or incomplete/);
  assert.match(orchestratorSource, /unresolvedIssues is reserved for chunk code left unimplemented or incomplete/);
  assert.doesNotMatch(orchestratorSource, /record it in unresolvedIssues rather than fabricating/);
  assert.doesNotMatch(orchestratorSource, /report it in unresolvedIssues; never fabricate/);
  assert.match(
    orchestratorSource,
    /status=passed is mechanically invalid while any module-generation record carries a non-empty unresolvedIssues array or any moduleFindings\[\]\.unresolvedIssues is non-empty; the engine rejects such a response before it is read\./,
  );
  assert.match(orchestratorSource, /moduleFindings must contain exactly one entry for every manifest module path and no other path\./);
  // The engine still merges package-level entries into the entry-point record, as the prompt says.
  assert.match(
    orchestratorSource,
    /\.\.\.\(normalizedPath === manifest\.entryPoint\.toLowerCase\(\) \? artifact\.unresolvedIssues : \[\]\)/,
  );
});

test("manifest prompt names the exact Artifact Store ID namespace, injects the available-ID set, and states the exact-set rules", () => {
  const manifestPrompt = orchestratorSource.slice(
    orchestratorSource.indexOf("function buildCodeGenerationPackageManifestPrompt"),
    orchestratorSource.indexOf("function parseCodeGenerationWholePackageArtifact"),
  );
  assert.match(manifestPrompt, /availableArtifactIds: string\[\] = \[\]/);
  assert.match(
    manifestPrompt,
    /modules\[\]\.requiredArtifactIds must contain only exact Artifact Store registration IDs listed by this routing handoff \(the `program-data-preparation-\*`, `program-planning-\*`, and `code-generation-input-\*` registrations and the immutable selected views they declare\); they share one namespace with dataBindingManifest\.required_inputs\[\]\.artifactId and codeGenerationHandoff\.must_read\[\]\.artifactId\./,
  );
  assert.match(manifestPrompt, /cover every dataBindingManifest\.required_inputs artifactId and every codeGenerationHandoff\.must_read artifactId byte-for-byte/);
  assert.match(manifestPrompt, /an ID absent from the available-ID set below is rejected mechanically/);
  assert.match(manifestPrompt, /Available Artifact Store IDs for modules\[\]\.requiredArtifactIds \(engine-enumerated from this routing handoff and the accepted Data Binding Manifest and Code Generation Handoff; exact set, byte-for-byte\):\\n\$\{availableArtifactIds\.join\("\\n"\)\}/);
  assert.match(manifestPrompt, /modules\[\]\.path must be exactly the codeGenerationHandoff\.required_code_modules set: every required module present, no undeclared module/);
  assert.match(manifestPrompt, /manifest\.outputs must equal the accepted output_contract path set exactly/);
  const authoring = orchestratorSource.slice(
    orchestratorSource.indexOf("private async authorProgramPackageFromCheckpoints"),
    orchestratorSource.indexOf("private async generateProgramBoard"),
  );
  assert.match(
    authoring,
    /buildCodeGenerationPackageManifestPrompt\(\s*routingHandoff,\s*paperStyle,\s*manifestRepairFeedback,\s*validationContext\.availableArtifactIds,\s*\)/,
  );
});

test("prompts require dedicated binding, smoke, gate, route, conflict, and structured integration coverage", () => {
  for (const literal of [
    "execution_binding",
    "materialization_smoke_test",
    "validation_gate",
    "repair_route",
    "conflict",
    "implementedCoverageKeys",
    "upstreamRepairRouteId",
  ]) {
    assert.ok(orchestratorSource.includes(literal), `prompt/source contract must retain ${literal}`);
  }
  assert.match(
    orchestratorSource,
    /contractCoverage must contain exactly one entry for every planCoverageManifest item, API-authored execution binding, accepted materialization smoke test, validation gate, repair route, and conflict/,
  );
  assert.match(orchestratorSource, /Use kind=program_plan for each planCoverageManifest itemId/);
  assert.match(orchestratorSource, /kind=execution_binding for every Program Planning Handoff bindingId/);
  assert.match(orchestratorSource, /integrationChecks must contain exactly one structured check for every manifest\.contractCoverage entry/);
});
