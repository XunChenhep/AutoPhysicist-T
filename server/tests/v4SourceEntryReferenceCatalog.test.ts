/** Prompt-only synthetic fixtures: no controller, provider, research store or scientific execution. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { collectSourceFormulaLedgerEntryIds } from "../src/services/derivationExecutionContract.js";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { readResearchPromptSection } from "../src/v4/losslessPromptSections.js";
import { RESEARCH_STAGE_SCHEMAS, researchStageSchema } from "../src/v4/scientificSchemas.js";
import type { V4Artifact, V4ProviderRequest } from "../src/v4/types.js";
import { researchFixtureArtifact } from "./helpers/v4ResearchFixture.js";

type Json = Record<string, unknown>;
const protocolHash = "92457a4d5f8a6eb54591920de03f72e214cc79cb124cd19845c3dac5d0256755";
function ledgerFixture(): V4Artifact {
  return researchFixtureArtifact("source_formula_ledger", {
    equations: [{ id: "chunk_001__equation_1", sourceExactTex: "q=2r" }],
    inlineMathEntries: [{ id: "chunk_001__inline_1", sourceExactTex: "q" }],
    parametersAndQuantities: [{ id: "chunk_001__parameter_1", symbol: "r", valueOrExpression: "unknown" }],
    statementsAndConstraints: [{ id: "chunk_001__constraint_1", statement: "Synthetic source only; no demonstrated scientific support." }],
    reportedTables: [{ id: "chunk_001__table_container", columns: [{ id: "column-coordinate" }], rows: [
      { id: "chunk_001__table_row_1", cells: [{ columnId: "column-coordinate", valueOrExpression: "unknown" }] },
      { id: "chunk_001__table_row_2", cells: [{ columnId: "column-coordinate", valueOrExpression: "unknown" }] },
    ] }],
    calibrationAndInferenceProvenance: [{ id: "chunk_001__calibration_group", methodType: "optimization" }],
    sourceConsistencyFindings: [{ id: "chunk_001__consistency_metadata", finding: "Not a canonical closure entry." }],
    unrelatedMetadata: { id: "nested-metadata-not-an-entry" },
  }, "source_formula_ledger", "accepted-ledger:synthetic");
}
function requestFor(stageId: string, ledger = ledgerFixture()): V4ProviderRequest {
  const schema = researchStageSchema(stageId);
  const artifacts = schema.requiredInputKinds.map(kind => kind === "source_formula_ledger" ? ledger
    : researchFixtureArtifact(kind, { syntheticPromptFixtureOnly: true }));
  return { stageProtocolId: manualResearchProtocol.id, sessionId: "v4-source-reference-catalog-test", attemptId: `attempt:${stageId}`,
    stageId, kind: "author", modelId: "test-only-author", inputFingerprint: "a".repeat(64),
    subject: { kind: "source_scope", artifactId: artifacts[0].id }, artifacts,
    requiredArtifactKinds: [schema.artifactKind], repairIssues: [], signal: new AbortController().signal,
    manualProvider: fixedManualProvider("test-only-author") };
}

test("source-reference stages receive all and only canonical entry IDs bound to the exact supplied Ledger", () => {
  const expectedFields = {
    idea_generation: ["content.candidates[].sourceEntryIds"],
    derivation_plan: ["content.steps[].sourceEntryIds"],
    derivation_execution: ["content.analysis.sourceDependencyClosure[].sourceEntryId"],
  };
  for (const [stageId, referenceFields] of Object.entries(expectedFields)) {
    const ledger = ledgerFixture(), request = requestFor(stageId, ledger), before = JSON.stringify(request);
    const prepared = manualResearchProtocol.prepare(request), catalog = prepared.responseTemplate.mechanicalReferenceCatalog as Json;
    assert.ok(catalog, stageId);
    assert.equal(catalog.sourceLedgerArtifactId, ledger.id); assert.equal(catalog.sourceLedgerArtifactSha256, ledger.sha256);
    assert.deepEqual(catalog.referenceFields, referenceFields);
    assert.deepEqual(catalog.canonicalEntryIds, collectSourceFormulaLedgerEntryIds(JSON.stringify(ledger.content)));
    assert.deepEqual(catalog.canonicalEntryIds, ["chunk_001__equation_1", "chunk_001__inline_1", "chunk_001__parameter_1",
      "chunk_001__constraint_1", "chunk_001__table_row_1", "chunk_001__table_row_2"]);
    assert.ok(prepared.readArtifactIds.includes(ledger.id));
    const authority = readResearchPromptSection(prepared.prompt, "AUTHORITY_JSON_WITH_DECLARED_EVIDENCE_REPRESENTATIONS") as V4Artifact[];
    assert.deepEqual(authority.find(item => item.id === ledger.id), ledger);
    assert.equal(JSON.stringify(request), before, "Catalog preparation must not alter accepted records or author a scientific result.");
  }
});

test("mechanical reference catalog stays outside the envelope and unchanged scientific schema/protocol binding", () => {
  const schemasBefore = JSON.stringify(RESEARCH_STAGE_SCHEMAS), request = requestFor("idea_generation");
  const prepared = manualResearchProtocol.prepare(request), template = prepared.responseTemplate;
  assert.equal(Object.hasOwn(template.envelope as Json, "mechanicalReferenceCatalog"), false);
  assert.deepEqual((template.envelope as Json).artifacts, [{ kind: "idea_board", content: {} }]);
  assert.deepEqual(template.contentSchema, researchStageSchema("idea_generation").content);
  assert.deepEqual(readResearchPromptSection(prepared.prompt, "RESPONSE_STRUCTURE"), template);
  assert.equal(manualResearchProtocol.definitionSha256, protocolHash); assert.equal(prepared.protocolSha256, protocolHash);
  assert.equal(prepared.inputBytes, Buffer.byteLength(prepared.prompt));
  assert.equal(prepared.promptSha256, createHash("sha256").update(prepared.prompt).digest("hex"));
  assert.equal(JSON.stringify(RESEARCH_STAGE_SCHEMAS), schemasBefore);
  assert.match(prepared.prompt, /mechanical index outside the response envelope, not an additional response field/);
  const rules = (template.mechanicalReferenceCatalog as Json).usageRules as string[];
  assert.match(rules.join(" "), /not scientific evidence, proof of reading, relevance or support/);
  assert.match(rules.join(" "), /Table container IDs, column\/cell IDs and calibration provenance group IDs are not canonical scientific entry IDs/);
  assert.match(rules.join(" "), /Do not automatically map an invalid container\/provenance ID to a row or parameter/);
  assert.match(rules.join(" "), /unresolved support remains unresolved/);
});

test("reference catalog is omitted where no source-entry field is authored, even when a Ledger is supplied", () => {
  for (const stageId of ["novelty_context_check", "research_target_contract", "data_need_check", "derivation_review", "evidence_synthesis"]) {
    const request = requestFor(stageId), prepared = manualResearchProtocol.prepare(request);
    assert.ok(prepared.readArtifactIds.includes("accepted-ledger:synthetic"));
    assert.equal(Object.hasOwn(prepared.responseTemplate, "mechanicalReferenceCatalog"), false, stageId);
    assert.doesNotMatch(prepared.prompt, /RESPONSE_STRUCTURE\.mechanicalReferenceCatalog/, stageId);
  }
  const noLedger = manualResearchProtocol.prepare(requestFor("idea_confirmation"));
  assert.equal(Object.hasOwn(noLedger.responseTemplate, "mechanicalReferenceCatalog"), false);
});

test("missing actual Ledger authority is still rejected without manufacturing IDs from a lookalike artifact", () => {
  const request = requestFor("idea_generation"), ledger = request.artifacts.find(item => item.kind === "source_formula_ledger")!;
  request.artifacts = request.artifacts.map(item => item === ledger ? { ...ledger, kind: "external_evidence" } : item);
  const before = JSON.stringify(request);
  assert.throws(() => manualResearchProtocol.prepare(request), /Complete accepted source_formula_ledger is required/);
  assert.equal(JSON.stringify(request), before);
});

test("large catalogs retain the last exact ID and are regenerated from the supplied content and hash without guessing mappings", () => {
  const first = ledgerFixture();
  const equations = Array.from({ length: 257 }, (_, index) => ({
    id: `source_chunk_very_long_exact_identity_${String(index).padStart(4, "0")}__complete_equation_identity`,
    sourceExactTex: `q_${index}=r_${index}`,
  }));
  const changed = researchFixtureArtifact(first.kind, { ...first.content, equations }, first.stageId, "accepted-ledger:changed");
  const originalCatalog = manualResearchProtocol.prepare(requestFor("idea_generation", first)).responseTemplate.mechanicalReferenceCatalog as Json;
  const prepared = manualResearchProtocol.prepare(requestFor("idea_generation", changed));
  const decoded = readResearchPromptSection(prepared.prompt, "RESPONSE_STRUCTURE") as Json;
  const catalog = decoded.mechanicalReferenceCatalog as Json;
  assert.deepEqual(catalog.canonicalEntryIds, collectSourceFormulaLedgerEntryIds(JSON.stringify(changed.content)));
  assert.equal((catalog.canonicalEntryIds as string[])[256], equations.at(-1)!.id);
  assert.equal((catalog.canonicalEntryIds as string[]).length, 262);
  assert.equal(catalog.sourceLedgerArtifactId, changed.id); assert.equal(catalog.sourceLedgerArtifactSha256, changed.sha256);
  assert.notEqual(catalog.sourceLedgerArtifactSha256, originalCatalog.sourceLedgerArtifactSha256);
  assert.ok(!(catalog.canonicalEntryIds as string[]).includes("chunk_001__table_container"));
  assert.ok(!(catalog.canonicalEntryIds as string[]).includes("chunk_001__calibration_group"));
});
