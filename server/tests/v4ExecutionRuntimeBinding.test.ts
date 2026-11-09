/** Pure identity/byte fixtures only; no program execution or scientific measurement is performed. */
import assert from "node:assert/strict";
import test from "node:test";
import { executionRuntimeBindingIssues } from "../src/v4/executionRuntimeBinding.js";
import { admittedExecutionArtifacts } from "../src/v4/manualResearchProtocol.js";
import { executionCanonical, executionHash } from "../src/v4/programPackage.js";
import { researchFixtureArtifact } from "./helpers/v4ResearchFixture.js";
import type { V4Artifact } from "../src/v4/types.js";

function fixture(amended = false) {
  const programPackage = { files: [{ path: "main.py", content: "# synthetic fixture, not executed\nLIMIT=600\n" }, { path: "support.py", content: "# complete unchanged support\n" }],
    entryPoint: "main.py", arguments: [], requirements: [], inputBindings: [], outputContracts: [{ id: "O1", relativePath: "result.json", kind: "json", claimIds: ["C1"] }], smokeChecks: [] };
  const base = researchFixtureArtifact("program_data_preparation", { programPackage });
  const artifacts = [base]; const effective = structuredClone(programPackage);
  let amendment: V4Artifact | undefined;
  if (amended) {
    const before = effective.files[0].content, content = before.replace("LIMIT=600", "LIMIT=1800");
    amendment = { ...researchFixtureArtifact("external_evidence", { schemaVersion: "v4-external-evidence-v1", admission: "engine_observed", record: {
      schemaVersion: "v4-execution-runtime-amendment-v1", provenance: "explicit_user_runtime_budget_change", policy: "v4-single-operation-30m-v1",
      basePackageArtifactId: base.id, basePackageArtifactSha256: base.sha256, reason: "Synthetic user-authorized runtime-only fixture",
      files: [{ path: "main.py", beforeSha256: executionHash(before), content, sha256: executionHash(content) }],
      scientificChangeAuthorized: false, semanticEquivalence: "operator_reviewed_not_machine_proven",
    } }, "program_execution", "external:runtime-amendment"), author: "local_mechanical" };
    effective.files[0].content = content; artifacts.push(amendment);
  }
  const body: Record<string, unknown> = { schemaVersion: "v4-execution-receipt-v1", packageArtifactId: base.id, packageArtifactSha256: base.sha256,
    packageSha256: executionHash(executionCanonical(effective)), codeFiles: effective.files.map(file => ({ relativePath: file.path, bytes: Buffer.byteLength(file.content), sha256: executionHash(file.content) })),
    ...(amendment ? { runtimeAmendment: { artifactId: amendment.id, artifactSha256: amendment.sha256 } } : {}) };
  const receiptArtifact = { ...researchFixtureArtifact("external_evidence", { admission: "engine_observed", record: body }, "program_execution", "external:receipt"), author: "local_mechanical" as const };
  artifacts.push(receiptArtifact);
  return { artifacts, base, amendment, receiptArtifact, body };
}
function rehash(artifact: V4Artifact) {
  artifact.sha256 = researchFixtureArtifact(artifact.kind, artifact.content, artifact.stageId, artifact.id).sha256;
}

test("exact original and explicitly amended effective-code receipts bind without mutating accepted packages", () => {
  for (const amended of [false, true]) {
    const f = fixture(amended), before = structuredClone(f.artifacts);
    assert.deepEqual(executionRuntimeBindingIssues(f.artifacts, f.body, f.artifacts.map(a => a.id)), []);
    assert.deepEqual(admittedExecutionArtifacts(f.artifacts).map(a => a.id), [f.receiptArtifact.id]);
    assert.deepEqual(f.artifacts, before);
  }
});

test("an applicable runtime amendment cannot be omitted, substituted, marked unread or mistaken for the original code", () => {
  for (const mutate of [
    (f: ReturnType<typeof fixture>) => { delete f.body.runtimeAmendment; },
    (f: ReturnType<typeof fixture>) => { f.body.runtimeAmendment = { artifactId: f.amendment!.id, artifactSha256: "a".repeat(64) }; },
    (f: ReturnType<typeof fixture>) => { f.body.packageSha256 = executionHash(executionCanonical(f.base.content.programPackage)); },
    (f: ReturnType<typeof fixture>) => { (f.body.codeFiles as Array<{ sha256: string }>)[0].sha256 = executionHash("original version"); },
    (f: ReturnType<typeof fixture>) => { (f.body.codeFiles as unknown[]).pop(); },
  ]) {
    const f = fixture(true); mutate(f);
    assert(executionRuntimeBindingIssues(f.artifacts, f.body).length);
    assert.deepEqual(admittedExecutionArtifacts(f.artifacts), []);
  }
  const f = fixture(true);
  assert.match(executionRuntimeBindingIssues(f.artifacts, f.body, [f.base.id]).join(" "), /complete runtime amendment/);
});

test("forged, duplicated, wrong-base or scientifically authorized amendments fail closed even after hashes are recomputed", () => {
  for (const mutate of [
    (f: ReturnType<typeof fixture>) => { f.amendment!.content.admission = "operator_supplied"; },
    (f: ReturnType<typeof fixture>) => { f.amendment!.author = "externally_supplied"; },
    (f: ReturnType<typeof fixture>) => { (f.amendment!.content.record as Record<string, unknown>).basePackageArtifactSha256 = "b".repeat(64); },
    (f: ReturnType<typeof fixture>) => { (f.amendment!.content.record as Record<string, unknown>).scientificChangeAuthorized = true; },
    (f: ReturnType<typeof fixture>) => { (f.amendment!.content.record as Record<string, unknown>).semanticEquivalence = "machine_proven"; },
    (f: ReturnType<typeof fixture>) => { const files = (f.amendment!.content.record as { files: unknown[] }).files; files.push(structuredClone(files[0])); },
    (f: ReturnType<typeof fixture>) => { (f.amendment!.content.record as { files: Array<{ beforeSha256: string }> }).files[0].beforeSha256 = "c".repeat(64); },
    (f: ReturnType<typeof fixture>) => { (f.amendment!.content.record as { files: Array<{ path: string }> }).files[0].path = "../escape.py"; },
    (f: ReturnType<typeof fixture>) => { (f.amendment!.content.record as { files: Array<{ content: string }> }).files[0].content += "changed"; },
    (f: ReturnType<typeof fixture>) => { f.artifacts.push({ ...structuredClone(f.amendment!), id: "external:second-amendment" }); },
  ]) {
    const f = fixture(true); mutate(f); rehash(f.amendment!);
    f.body.runtimeAmendment = { artifactId: f.amendment!.id, artifactSha256: f.amendment!.sha256 };
    assert(executionRuntimeBindingIssues(f.artifacts, f.body).length);
    assert.deepEqual(admittedExecutionArtifacts(f.artifacts), []);
  }
});

test("unamended receipts still require complete effective code file identities and reject absent amendment references", () => {
  const f = fixture(); delete f.body.codeFiles;
  assert.match(executionRuntimeBindingIssues(f.artifacts, f.body).join(" "), /code-file hashes/);
  const g = fixture(); g.body.runtimeAmendment = { artifactId: "external:absent", artifactSha256: "a".repeat(64) };
  assert.match(executionRuntimeBindingIssues(g.artifacts, g.body).join(" "), /absent runtime amendment/);
  const h = fixture(); h.base.content.changed = true;
  assert.match(executionRuntimeBindingIssues(h.artifacts, h.body).join(" "), /immutable original package/);
});
