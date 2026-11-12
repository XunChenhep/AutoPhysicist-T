/** Synthetic exact-identity regressions only; no real research, provider or service changes. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { manualResearchProtocol, decodeManualResearchResponse } from "../src/v4/manualResearchProtocol.js";
import { prepareDataDerivationAssessment } from "../src/v4/dataDerivationAssessmentProtocol.js";
import { DATA_DERIVATION_ASSESSMENT_BINDING } from "../src/v4/dataDerivationAssessmentPolicy.js";
import { RESPONSE_RECOVERY_BINDING } from "../src/v4/responseRecoveryPolicy.js";
import { RESEARCH_STAGE_SCHEMAS } from "../src/v4/scientificSchemas.js";
import { researchRecord as rec, researchRows as rows } from "../src/v4/scientificScope.js";
import { providedResearchTestResult, researchFixtureArtifact, researchFixtureInitialArtifacts, researchFixtureRequest } from "./helpers/v4ResearchFixture.js";
import type { V4Artifact, V4ProviderRequest } from "../src/v4/types.js";

const sha = (value: string) => createHash("sha256").update(value).digest("hex");
function fixture(extra?: V4Artifact) {
  const artifacts = researchFixtureInitialArtifacts();
  for (const stage of Object.keys(RESEARCH_STAGE_SCHEMAS)) {
    if (stage === "derivation_execution") break;
    const result = providedResearchTestResult(researchFixtureRequest(stage, artifacts));
    artifacts.push(researchFixtureArtifact(result.artifacts[0].kind, result.artifacts[0].content, stage));
  }
  if (extra) artifacts.push(extra);
  const request: V4ProviderRequest = { ...researchFixtureRequest("derivation_execution", artifacts),
    manualProvider: fixedManualProvider("test-only-author"), responseRecoveryPolicy: RESPONSE_RECOVERY_BINDING,
    dataDerivationAssessmentPolicy: DATA_DERIVATION_ASSESSMENT_BINDING };
  request.preparedInput = manualResearchProtocol.prepare(request);
  const result = providedResearchTestResult(request);
  const body: Record<string, unknown> = { action: "advance", read: "all", reason: result.decision.summary, ...structuredClone(result.artifacts[0].content) };
  const directory = rows(rec(request.preparedInput.responseTemplate.directory).artifacts);
  const ledger = directory.find(row => row.artifactId === "source_formula_ledger:source_formula_ledger")!;
  const plan = directory.find(row => row.artifactId === "derivation_plan:derivation_plan")!;
  return { request, body, ledger, plan, directory };
}
function coverage(body: Record<string, unknown>) { return rows(rec(body.analysis).coverageManifest)[0]; }
function step(body: Record<string, unknown>) { return rows(body.stepResults)[0]; }
const joined = (row: Record<string, unknown>) => `${row.ref}:${row.artifactId}`;
function accepted(body: unknown, request: V4ProviderRequest) {
  const result = decodeManualResearchResponse(JSON.stringify(body), request);
  assert.deepEqual(manualResearchProtocol.validate(result, request), []);
  return result;
}
function correction(request: V4ProviderRequest, body: Record<string, unknown>): V4ProviderRequest {
  const raw = JSON.stringify(body), next: V4ProviderRequest = { ...request, kind: "format_repair", repairIssues: ["Synthetic exact evidence-identity spelling correction."],
    responseCorrection: { sourceAttemptId: "synthetic-rejected-native", sourcePromptSha256: request.preparedInput!.promptSha256,
      sourceInputBytes: request.preparedInput!.inputBytes, sourceResponse: raw, sourceResponseSha256: sha(raw), inputFingerprint: request.inputFingerprint,
      stageId: request.stageId, modelId: request.modelId, repairIssuesSha256: "a".repeat(64), authoritySha256: "b".repeat(64), providerSha256: "c".repeat(64) } };
  next.preparedInput = manualResearchProtocol.prepare(next);
  return next;
}
function coveragePatch(values: unknown[]) { return { patch: { analysis: { coverageManifest: { "0": { evidence: values } } } } }; }

test("redundant A:exactId evidence binds only the exact supplied artifact without changing science", () => {
  const f = fixture(), proof = structuredClone(f.body.analysis), limitations = structuredClone(f.body.limitations);
  step(f.body).evidenceIds = [joined(f.ledger)]; f.body.evidence = [joined(f.plan)];
  const raw = JSON.stringify(f.body), result = accepted(f.body, f.request);
  assert.deepEqual(rows(result.artifacts[0].content.stepResults)[0].evidenceIds, [f.ledger.artifactId]);
  assert.deepEqual(result.decision.evidenceIds, [f.plan.artifactId]);
  assert.deepEqual(result.artifacts[0].content.analysis, proof);
  assert.deepEqual(result.artifacts[0].content.limitations, limitations);
  assert.equal(rec(result.artifacts[0].content.dataDerivationAssessment).rawResponseSha256, sha(raw));
  assert.deepEqual(step(f.body).evidenceIds, [joined(f.ledger)], "The raw response is not rewritten");
});

test("plain A aliases and full original IDs retain their existing behavior", () => {
  const f = fixture(); step(f.body).evidenceIds = [f.ledger.ref, f.plan.artifactId];
  assert.deepEqual(rows(accepted(f.body, f.request).artifacts[0].content.stepResults)[0].evidenceIds, [f.ledger.artifactId, f.plan.artifactId]);
});

test("an exact supplied ID that looks like a redundant alias wins before splitting", () => {
  const prefix = fixture().ledger.ref;
  const fullId = `${prefix}:source_formula_ledger:source_formula_ledger`;
  const extra = researchFixtureArtifact("external_evidence", { note: "Distinct synthetic literal identity, not the ledger." }, "literature_survey", fullId);
  const f = fixture(extra); step(f.body).evidenceIds = [fullId];
  assert.deepEqual(rows(accepted(f.body, f.request).artifacts[0].content.stepResults)[0].evidenceIds, [fullId]);
});

test("a redundant alias cannot choose a different supplied suffix", () => {
  const f = fixture(); step(f.body).evidenceIds = [`${f.ledger.ref}:${f.plan.artifactId}`];
  assert.throws(() => accepted(f.body, f.request), /Unknown evidence/);
});

test("redundant aliases never guess case, whitespace, zero-padding, separators or invented suffixes", () => {
  const f = fixture();
  for (const value of [joined(f.ledger).toUpperCase(), ` ${joined(f.ledger)}`, `${joined(f.ledger)} `,
    `A0${String(f.ledger.ref).slice(1)}:${f.ledger.artifactId}`, `${f.ledger.ref}::${f.ledger.artifactId}`,
    `A999999:${f.ledger.artifactId}`, `${f.ledger.ref}:not-supplied`, `${f.ledger.ref}:source_formula_ledger%3Asource_formula_ledger`]) {
    step(f.body).evidenceIds = [value];
    assert.throws(() => accepted(f.body, f.request), /Unknown evidence/, value);
  }
});

test("supplied but omitted evidence cannot become read through a redundant alias", () => {
  const extra = researchFixtureArtifact("external_evidence", { note: "Synthetic available but unread evidence." }, "literature_survey", "external:unread");
  const f = fixture(extra), oldRef = f.directory.find(row => row.artifactId === extra.id)!;
  const selected = f.request.artifacts.filter(a => a.id !== extra.id);
  const native = prepareDataDerivationAssessment(f.request, selected, {});
  f.request.preparedInput = { ...f.request.preparedInput!, ...native, promptSha256: sha(native.prompt), inputBytes: Buffer.byteLength(native.prompt), readArtifactIds: selected.map(a => a.id) };
  for (const value of [extra.id, joined(oldRef), `${f.ledger.ref}:${extra.id}`]) {
    step(f.body).evidenceIds = [value];
    assert.throws(() => accepted(f.body, f.request), /Unknown evidence/);
  }
});

test("a bound coverage correction permits only exact same-artifact spellings and retains the original response", () => {
  const f = fixture(); coverage(f.body).evidence = [joined(f.ledger)]; step(f.body).evidenceIds = [joined(f.ledger)];
  const request = correction(f.request, f.body), original = request.responseCorrection!.sourceResponse;
  const patch = { patch: { analysis: { coverageManifest: { "0": { evidence: [f.ledger.artifactId] } } }, stepResults: { "0": { evidenceIds: [f.ledger.artifactId] } } } };
  const result = accepted(patch, request), content = result.artifacts[0].content;
  assert.deepEqual(coverage(content).evidence, [f.ledger.artifactId]);
  assert.equal(rec(content.analysis).derivation, rec(f.body.analysis).derivation);
  assert.deepEqual(content.limitations, f.body.limitations);
  assert.equal(step(content).status, step(f.body).status);
  assert.equal(request.responseCorrection!.sourceResponse, original);
  assert.equal(sha(original), request.responseCorrection!.sourceResponseSha256);
});

test("coverage identity equivalence works in both directions without converting ordinary prose", () => {
  const f = fixture(), prose = "The conditional algebra does not establish empirical agreement."; coverage(f.body).evidence = [f.ledger.artifactId, prose];
  const request = correction(f.request, f.body);
  for (const next of [f.ledger.ref, joined(f.ledger)]) {
    const result = accepted(coveragePatch([next, prose]), request);
    assert.deepEqual(coverage(result.artifacts[0].content).evidence, [next, prose]);
  }
});

test("coverage correction may explicitly append supplied evidence under existing array rules", () => {
  const f = fixture(); coverage(f.body).evidence = [joined(f.ledger)];
  const request = correction(f.request, f.body), result = accepted(coveragePatch([f.ledger.artifactId, f.plan.artifactId]), request);
  assert.deepEqual(coverage(result.artifacts[0].content).evidence, [f.ledger.artifactId, f.plan.artifactId]);
});

test("coverage format repair cannot replace one valid artifact with another or remove evidence", () => {
  const f = fixture(); coverage(f.body).evidence = [joined(f.ledger)];
  const request = correction(f.request, f.body);
  assert.throws(() => accepted(coveragePatch([f.plan.artifactId]), request), /must preserve authored analysis.coverageManifest/);
  assert.throws(() => accepted(coveragePatch([]), request), /cannot erase analysis.coverageManifest/);
});

test("coverage preservation honors a literal compound-looking artifact ID over its apparent alias suffix", () => {
  const prefix = fixture().ledger.ref, fullId = `${prefix}:source_formula_ledger:source_formula_ledger`;
  const f = fixture(researchFixtureArtifact("external_evidence", { note: "A distinct literal identity." }, "literature_survey", fullId));
  coverage(f.body).evidence = [fullId];
  const request = correction(f.request, f.body);
  assert.throws(() => accepted(coveragePatch([f.ledger.artifactId]), request), /must preserve authored analysis.coverageManifest/);
  const ownAlias = f.directory.find(row => row.artifactId === fullId)!.ref;
  assert.deepEqual(coverage(accepted(coveragePatch([ownAlias]), request).artifacts[0].content).evidence, [ownAlias]);
});

test("ordinary adverse evidence prose remains protected even when a valid artifact is proposed", () => {
  const f = fixture(); coverage(f.body).evidence = ["Numerical verification failed; the result remains conditional."];
  const request = correction(f.request, f.body);
  for (const next of ["Numerical verification passed.", f.ledger.artifactId, joined(f.ledger)])
    assert.throws(() => accepted(coveragePatch([next]), request), /must preserve authored analysis.coverageManifest/);
});

test("compound-looking science outside the exact coverage identity path is never rewritten as formatting", () => {
  const f = fixture(); f.body.summary = joined(f.ledger);
  const request = correction(f.request, f.body);
  assert.throws(() => accepted({ patch: { summary: f.ledger.artifactId } }, request), /must preserve authored summary/);
});

test("a mismatched or unknown original coverage string gains no identity-preservation exemption", () => {
  const f = fixture();
  for (const before of [`${f.ledger.ref}:${f.plan.artifactId}`, `A999999:${f.ledger.artifactId}`, ` ${joined(f.ledger)}`]) {
    coverage(f.body).evidence = [before];
    const request = correction(f.request, f.body);
    assert.throws(() => accepted(coveragePatch([f.ledger.artifactId]), request), /must preserve authored analysis.coverageManifest/);
  }
});

test("unread or invented replacement coverage identities cannot evade the scientific preservation check", () => {
  const f = fixture(); coverage(f.body).evidence = [joined(f.ledger)];
  const request = correction(f.request, f.body);
  for (const next of ["external:not-read", `${f.ledger.ref}:external:not-read`, "A999999"])
    assert.throws(() => accepted(coveragePatch([next]), request), /must preserve authored analysis.coverageManifest/);
});

test("downstreamUses still requires plan steps and never guesses an obligation alias into a plan identity", () => {
  const f = fixture(), directory = rec(rec(f.request.preparedInput!.responseTemplate.directory).scientific);
  rows(rec(f.body.analysis).sourceDependencyClosure)[0].downstreamUses = [rows(directory.obligations)[0].ref];
  assert.throws(() => accepted(f.body, f.request), /unknown or ambiguous planStep/);
});

test("the compact derivation schema explains the plan-step-only downstreamUses field without changing its canonical schema", () => {
  const f = fixture(), template = f.request.preparedInput!.responseTemplate;
  const field = (schema: unknown) => rec(rec(rec(rec(rec(rec(schema).properties).analysis).properties).sourceDependencyClosure).items).properties;
  const compact = rec(rec(field(template.contentSchema)).downstreamUses), canonical = rec(rec(field(template.canonicalContentSchema)).downstreamUses);
  assert.match(String(compact.description), /exact supplied plan-step P aliases or plan-step IDs/);
  assert.match(String(compact.description), /obligation O aliases or annotated IDs/);
  assert.match(String(compact.description), /row's reason/);
  assert.equal(canonical.description, undefined);
  accepted(f.body, f.request);
});

test("source closure permits a same-source F alias and exact source-entry ID in either direction", () => {
  const f = fixture(), directory = rec(rec(f.request.preparedInput!.responseTemplate.directory).scientific), source = rows(directory.sourceEntries)[0];
  for (const [before, after] of [[source.ref, source.sourceEntryId], [source.sourceEntryId, source.ref]]) {
    const body = structuredClone(f.body); rows(rec(body.analysis).sourceDependencyClosure)[0].sourceEntryId = before;
    const request = correction(f.request, body);
    const result = accepted({ patch: { analysis: { sourceDependencyClosure: { "0": { sourceEntryId: after } } } } }, request);
    assert.equal(rows(rec(result.artifacts[0].content.analysis).sourceDependencyClosure)[0].sourceEntryId, source.sourceEntryId);
    assert.equal(rec(result.artifacts[0].content.analysis).derivation, rec(body.analysis).derivation);
    assert.deepEqual(result.artifacts[0].content.limitations, body.limitations);
    assert.equal(request.responseCorrection!.sourceResponse, JSON.stringify(body));
  }
});

test("source closure permits a same-plan-step P alias and exact plan-step ID in either direction", () => {
  const f = fixture(), directory = rec(rec(f.request.preparedInput!.responseTemplate.directory).scientific), plan = rows(directory.planSteps)[0];
  for (const [before, after] of [[plan.ref, plan.planStepId], [plan.planStepId, plan.ref]]) {
    const body = structuredClone(f.body); rows(rec(body.analysis).sourceDependencyClosure)[0].downstreamUses = [before];
    const request = correction(f.request, body);
    const result = accepted({ patch: { analysis: { sourceDependencyClosure: { "0": { downstreamUses: [after] } } } } }, request);
    assert.deepEqual(rows(rec(result.artifacts[0].content.analysis).sourceDependencyClosure)[0].downstreamUses, [plan.planStepId]);
    assert.equal(rows(rec(result.artifacts[0].content.analysis).sourceDependencyClosure)[0].reason, rows(rec(body.analysis).sourceDependencyClosure)[0].reason);
    assert.equal(request.responseCorrection!.sourceResponse, JSON.stringify(body));
  }
});

test("source-closure equivalence does not relabel an obligation, an annotation or an unknown string as a plan step", () => {
  const f = fixture(), directory = rec(rec(f.request.preparedInput!.responseTemplate.directory).scientific), plan = rows(directory.planSteps)[0];
  for (const invalid of [rows(directory.obligations)[0].ref, `${plan.ref} (normalization step)`, "P999999", "A1"]) {
    const body = structuredClone(f.body); rows(rec(body.analysis).sourceDependencyClosure)[0].downstreamUses = [invalid];
    const request = correction(f.request, body);
    assert.throws(() => accepted({ patch: { analysis: { sourceDependencyClosure: { "0": { downstreamUses: [plan.planStepId] } } } } }, request), /must preserve authored.*downstreamUses/);
  }
});

test("source-closure equivalence cannot change a source into another type or alter explanatory scientific text", () => {
  const f = fixture(), directory = rec(rec(f.request.preparedInput!.responseTemplate.directory).scientific), source = rows(directory.sourceEntries)[0];
  rows(rec(f.body.analysis).sourceDependencyClosure)[0].sourceEntryId = source.ref;
  const request = correction(f.request, f.body);
  for (const next of [rows(directory.planSteps)[0].ref, rows(directory.obligations)[0].ref, "F999999", `${source.sourceEntryId} (assumed)`])
    assert.throws(() => accepted({ patch: { analysis: { sourceDependencyClosure: { "0": { sourceEntryId: next } } } } }, request), /must preserve authored.*sourceEntryId/);
  assert.throws(() => accepted({ patch: { analysis: { sourceDependencyClosure: { "0": { sourceEntryId: source.sourceEntryId, reason: "The premise was independently proven." } } } } }, request), /must preserve authored.*reason/);
});
