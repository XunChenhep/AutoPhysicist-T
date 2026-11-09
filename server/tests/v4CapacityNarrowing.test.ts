/** Capacity narrowing mechanics only. Synthetic evidence records never enter a real session, provider or execution path. */
import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { V4OperatorActionRequired } from "../src/v4/manualResearchPolicy.js";
import { readResearchPromptSection, readScientificRepairPromptSections, SCIENTIFIC_REPAIR_CONTEXT_LABEL } from "../src/v4/losslessPromptSections.js";
import { CONTEXT_ECONOMY_BINDING, CONTEXT_ECONOMY_POLICY, HISTORICAL_CONTEXT_ECONOMY_BINDINGS } from "../src/v4/contextEconomyPolicy.js";
import { FORWARD_RUNTIME_POLICY_BINDING } from "../src/v4/forwardRuntimePolicy.js";
import { DATA_DERIVATION_ASSESSMENT_BINDING } from "../src/v4/dataDerivationAssessmentPolicy.js";
import { RESPONSE_RECOVERY_BINDING } from "../src/v4/responseRecoveryPolicy.js";
import { CAPACITY_NARROWING_REASON, CAPACITY_NARROWING_RULE, capacityNarrowingCandidates, capacityNarrowingEnabled, nextCapacityNarrowing,
  type CapacityNarrowingNote } from "../src/v4/capacityNarrowing.js";
import { selectResearchContext } from "../src/v4/researchContext.js";
import { evidenceTextRepresentation } from "../src/v4/evidenceTextRepresentation.js";
import { assertScientificRepairDiagnosticPrompt, bindScientificRepairPreparedInput } from "../src/v4/scientificRepairDiagnostics.js";
import { rejectedResponseDiagnostic } from "../src/v4/rejectedResponseDiagnostics.js";
import { correctionAuthoritiesSha256, correctionFeedbackSha256, correctionProviderSha256 } from "../src/v4/sameStageCorrection.js";
import { researchFixtureInitialArtifacts, researchFixtureArtifact, researchFixtureRequest, providedResearchTestResult } from "./helpers/v4ResearchFixture.js";
import type { V4Artifact, V4Attempt, V4ProviderRequest } from "../src/v4/types.js";

const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const canonical = (value: unknown): string => Array.isArray(value) ? `[${value.map(canonical).join(",")}]`
  : value && typeof value === "object" ? `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, child]) => `${JSON.stringify(key)}:${canonical(child)}`).join(",")}}` : JSON.stringify(value) ?? "null";
function artifact(id: string, kind: string, content: Record<string, unknown> = {}, stageId = kind, author: V4Artifact["author"] = "externally_supplied"): V4Artifact {
  return { id, kind, stageId, content, sha256: sha(canonical(content)), author };
}
const PROVIDER = { modelId: "synthetic-test", contextTokens: 1_000_000, maxOutputTokens: 384_000, safetyTokens: 32_000 };
/** contextTokens - maxOutputTokens - safetyTokens: the fixed complete-input allowance in UTF-8 bytes (byte upper bound). */
const ALLOWANCE = PROVIDER.contextTokens - PROVIDER.maxOutputTokens - PROVIDER.safetyTokens;
const SPLIT_INPUT_BYTES = 1_168_000;
// Narrowing candidates here are literature metadata records at computation_review; under the v2 binding those are identity
// rows (not narrowing candidates), so this suite binds the historical v1 context economy, whose narrowing rules are unchanged.
const V1_CONTEXT_ECONOMY = { version: HISTORICAL_CONTEXT_ECONOMY_BINDINGS[0].version, sha256: HISTORICAL_CONTEXT_ECONOMY_BINDINGS[0].sha256 };
const bindings = { forwardRuntimePolicy: { ...FORWARD_RUNTIME_POLICY_BINDING }, contextEconomyPolicy: { ...V1_CONTEXT_ECONOMY } };
function request(artifacts: V4Artifact[], overrides: Partial<V4ProviderRequest> = {}): V4ProviderRequest {
  return { sessionId: "synthetic-narrowing-only", stageProtocolId: "manual-research-v1", stageId: "computation_review", attemptId: "unreserved-test", kind: "author", modelId: PROVIDER.modelId,
    manualProvider: { ...PROVIDER }, subject: { kind: "research_target", artifactId: "research_target_contract:research_contract_bundle" }, inputFingerprint: "a".repeat(64),
    artifacts, requiredArtifactKinds: ["computation_review"], repairIssues: [], signal: new AbortController().signal, ...bindings, ...overrides };
}
/** Complete accepted inputs required at Computation Review (researchStageSchema requiredInputKinds) plus the retained plan kinds. */
function base(): V4Artifact[] {
  return [artifact("research_target_contract:research_contract_bundle", "research_contract_bundle"),
    artifact("programming_plan:programming_plan", "programming_plan"), artifact("program_data_preparation:program_data_preparation", "program_data_preparation"),
    artifact("program_execution:program_execution", "program_execution", { status: "completed" }),
    artifact("derivation_execution:derivation_execution", "derivation_execution"), artifact("data_intake_validation:data_intake_validation", "data_intake_validation")];
}
/** Distinct, incompressible, uninterpreted text of at least `bytes` UTF-8 bytes; never a scientific statement. */
function bulkText(seed: string, bytes: number): string {
  const words: string[] = []; let size = 0;
  for (let index = 0; size < bytes; index++) { const word = sha(`${seed}:${index}`); words.push(word); size += word.length + 1; }
  return words.join(" ");
}
function evidence(id: string, title: string, text: string, record: Record<string, unknown> = {}, stageId = "literature_survey"): V4Artifact {
  return artifact(id, "external_evidence", { schemaVersion: "v4-external-evidence-v1", admission: "engine_observed", sourceInputFingerprint: "a".repeat(64),
    record: { schemaVersion: "v4-program-evidence-record-v1", category: "literature_document", accessLevel: "metadata", title, text, ...record } }, stageId, "local_mechanical");
}
/** Five ~250 KB metadata-level literature records with strictly distinct sizes (bulk-4 largest) so the largest-first order is unambiguous. */
function bulkEvidence(count = 5, bytes = 250_000): V4Artifact[] {
  return Array.from({ length: count }, (_, index) => evidence(`external:bulk-${index}`, `Synthetic bulk evidence ${index}`, bulkText(`bulk-${index}`, bytes + index * 2_000)));
}
const representationBytes = (item: V4Artifact) => Buffer.byteLength(JSON.stringify(evidenceTextRepresentation(item)));
const largestFirst = (items: V4Artifact[]) => [...items].sort((x, y) => representationBytes(y) - representationBytes(x) || (x.id < y.id ? -1 : 1));
const narrowingOf = (prepared: { responseTemplate: Record<string, unknown> }) => prepared.responseTemplate.capacityNarrowing as CapacityNarrowingNote | undefined;
const originalOverflow = (error: unknown) => error instanceof V4OperatorActionRequired
  && /^Complete request needs \d+ UTF-8 input bytes, above the pinned 584000 input-token allowance/.test(error.message) && !/Capacity narrowing/.test(error.message);

test("preflight overflow omits the largest uncited non-required external evidence whole and records it on the template, identity rows and prompt", () => {
  const bulk = bulkEvidence(), artifacts = [...base(), ...bulk], before = structuredClone(artifacts);
  const req = request(artifacts);
  assert(capacityNarrowingEnabled(req));
  const prepared = manualResearchProtocol.prepare(req);
  const narrowing = narrowingOf(prepared);
  assert(narrowing, "the prepared template records the narrowing note");
  assert.equal(narrowing.schemaVersion, "v4-capacity-narrowing-v1"); assert.equal(narrowing.reasonCode, "preflight_byte_overflow");
  assert.equal(narrowing.round, 1, "the byte-reported deficit removes enough whole artifacts in a single round");
  assert.equal(narrowing.inputAllowanceBytes, ALLOWANCE); assert(narrowing.overflowInputBytes > SPLIT_INPUT_BYTES, String(narrowing.overflowInputBytes));
  assert.equal(narrowing.rule, CAPACITY_NARROWING_RULE);
  const omittedIds = narrowing.omittedArtifacts.map(item => item.id);
  assert(omittedIds.length >= 1 && omittedIds.length < bulk.length, `omitted ${omittedIds.length} of ${bulk.length}`);
  assert.deepEqual(omittedIds, largestFirst(bulk).slice(0, omittedIds.length).map(item => item.id), "largest representation first, omitted whole");
  for (const item of narrowing.omittedArtifacts) {
    const original = artifacts.find(row => row.id === item.id)!;
    assert.deepEqual(item, { id: original.id, kind: "external_evidence", stageId: "literature_survey", sha256: original.sha256, representationBytes: representationBytes(original), readingStatus: "available_not_read" });
  }
  for (const id of omittedIds) assert(!prepared.readArtifactIds.includes(id), `${id} is not claimed as read`);
  for (const row of base()) assert(prepared.readArtifactIds.includes(row.id), `${row.id} required input remains complete`);
  const kept = bulk.filter(item => !omittedIds.includes(item.id));
  assert(kept.length >= 1); for (const item of kept) assert(prepared.readArtifactIds.includes(item.id), `${item.id} remains supplied complete`);
  const manifest = readResearchPromptSection(prepared.prompt, "READ_MANIFEST") as Array<{ id: string }>;
  assert.deepEqual(manifest.map(row => row.id), prepared.readArtifactIds);
  const authorities = readResearchPromptSection(prepared.prompt, "AUTHORITY_JSON_WITH_DECLARED_EVIDENCE_REPRESENTATIONS") as V4Artifact[];
  assert(!authorities.some(row => omittedIds.includes(row.id)), "omitted artifacts are absent from the supplied authorities, never truncated");
  for (const item of kept) assert.deepEqual(authorities.find(row => row.id === item.id), evidenceTextRepresentation(item));
  const omittedRows = readResearchPromptSection(prepared.prompt, "OMITTED_IDENTITIES_NOT_READ") as Array<Record<string, unknown>>;
  for (const id of omittedIds) {
    const original = artifacts.find(row => row.id === id)!;
    assert.deepEqual(omittedRows.find(row => row.id === id), { id, kind: "external_evidence", sha256: original.sha256, reason: CAPACITY_NARROWING_REASON,
      representationBytes: representationBytes(original), immutableArtifactPath: `/api/v4/sessions/${encodeURIComponent(req.sessionId)}/artifacts/${encodeURIComponent(id)}` });
  }
  assert(!omittedRows.some(row => kept.some(item => item.id === row.id)));
  assert.equal(prepared.prompt.split("\nCAPACITY NARROWING ").length - 1, 1);
  assert(prepared.prompt.includes(`CAPACITY NARROWING ${JSON.stringify(narrowing)}`));
  assert.equal(prepared.contextAdmission, undefined);
  assert(prepared.inputBytes <= ALLOWANCE, String(prepared.inputBytes)); assert.equal(prepared.inputBytes, Buffer.byteLength(prepared.prompt));
  assert.deepEqual([prepared.contextTokens, prepared.maxOutputTokens, prepared.safetyTokens], [PROVIDER.contextTokens, PROVIDER.maxOutputTokens, PROVIDER.safetyTokens]);
  assert.deepEqual(artifacts, before, "original artifacts are unchanged");
});

test("a large artifact cited through a scientific reference field is never a narrowing candidate; the remaining uncited items are omitted largest first", () => {
  const bulk = bulkEvidence(), cited = largestFirst(bulk)[0];
  const review = artifact("derivation_review:derivation_review", "derivation_review", { checks: [{ id: "C1", status: "passed", evidenceIds: [cited.id] }] });
  const artifacts = [...base(), review, ...bulk], before = structuredClone(artifacts);
  const req = request(artifacts);
  const context = selectResearchContext(req);
  assert(context.artifacts.some(item => item.id === cited.id) && context.artifacts.some(item => item.id === review.id));
  const candidates = capacityNarrowingCandidates(req, context, new Set());
  assert(!candidates.some(item => item.artifact.id === cited.id), "a cited artifact is excluded from candidates");
  assert.deepEqual(candidates.map(item => item.artifact.id), largestFirst(bulk.filter(item => item.id !== cited.id)).map(item => item.id));
  const prepared = manualResearchProtocol.prepare(req);
  const narrowing = narrowingOf(prepared); assert(narrowing);
  const omittedIds = narrowing.omittedArtifacts.map(item => item.id);
  assert(omittedIds.length >= 1 && !omittedIds.includes(cited.id));
  assert(prepared.readArtifactIds.includes(cited.id) && prepared.readArtifactIds.includes(review.id));
  assert.deepEqual(omittedIds, largestFirst(bulk.filter(item => item.id !== cited.id)).slice(0, omittedIds.length).map(item => item.id));
  const omittedRows = readResearchPromptSection(prepared.prompt, "OMITTED_IDENTITIES_NOT_READ") as Array<Record<string, unknown>>;
  assert(!omittedRows.some(row => row.id === cited.id));
  assert(omittedRows.filter(row => row.reason === CAPACITY_NARROWING_REASON).every(row => omittedIds.includes(String(row.id))));
  assert(prepared.inputBytes <= ALLOWANCE, String(prepared.inputBytes));
  // The same protection holds for the Programming Plan's own scientific citation.
  const plan = artifact("programming_plan:programming_plan", "programming_plan", { evidenceIds: [cited.id] });
  const viaPlan = manualResearchProtocol.prepare(request([...base().filter(item => item.kind !== "programming_plan"), plan, ...bulk]));
  assert(narrowingOf(viaPlan) && !narrowingOf(viaPlan)!.omittedArtifacts.some(item => item.id === cited.id) && viaPlan.readArtifactIds.includes(cited.id));
  assert.deepEqual(artifacts, before);
});

test("execution receipts and policy records are never omitted; when only protected or cited evidence remains the original preflight error is rethrown", () => {
  const receipt = evidence("external:receipt", "Synthetic execution receipt", bulkText("receipt", 400_000),
    { schemaVersion: "v4-execution-receipt-v1", category: "execution_receipt", accessLevel: "full_text" }, "program_execution");
  const policy = evidence("external:tool-policy", "Synthetic tool policy", bulkText("policy", 300_000), { schemaVersion: "v4-workspace-tool-policy-v1" });
  const protectedOnly = [...base(), receipt, policy];
  const req = request(protectedOnly);
  const context = selectResearchContext(req);
  assert(context.artifacts.some(item => item.id === receipt.id) && context.artifacts.some(item => item.id === policy.id));
  assert.deepEqual(capacityNarrowingCandidates(req, context, new Set()), []);
  const overflow = new V4OperatorActionRequired(`Complete request needs ${SPLIT_INPUT_BYTES + 1} UTF-8 input bytes, above the pinned ${ALLOWANCE} input-token allowance using the recorded byte upper bound.`);
  assert.equal(nextCapacityNarrowing(req, context, undefined, overflow, SPLIT_INPUT_BYTES + 1), null);
  assert.throws(() => manualResearchProtocol.prepare(req), originalOverflow);
  // Cited large evidence is equally protected: nothing is omitted and the original error stands.
  const bulk = bulkEvidence();
  const citing = artifact("derivation_review:derivation_review", "derivation_review", { checks: bulk.map((item, index) => ({ id: `C${index}`, status: "passed", evidenceIds: [item.id] })) });
  assert.throws(() => manualResearchProtocol.prepare(request([...base(), citing, ...bulk])), originalOverflow);
  // With one small uncited candidate, round 1 omits it whole; the exhausted retry names the prior omission and keeps the original prefix.
  const small = evidence("external:small", "Synthetic small evidence", bulkText("small", 20_000));
  const withSmall = request([...protectedOnly, small]);
  assert.throws(() => manualResearchProtocol.prepare(withSmall), (error: unknown) => error instanceof V4OperatorActionRequired
    && /^Complete request needs \d+ UTF-8 input bytes|^Context capacity recovery/.test(error.message)
    && /Capacity narrowing already omitted 1 uncited non-required artifacts; no further complete-input omission is available\.$/.test(error.message));
  const first = nextCapacityNarrowing(withSmall, selectResearchContext(withSmall), undefined, overflow, SPLIT_INPUT_BYTES + 1);
  assert(first && first.round === 1); assert.deepEqual(first.omittedArtifacts.map(item => item.id), [small.id]);
  assert.equal(nextCapacityNarrowing(withSmall, selectResearchContext(withSmall), first, overflow, SPLIT_INPUT_BYTES + 1), null);
  // Rounds are bounded by the creation-bound policy even when candidates remain.
  const exhausted = { ...first, round: CONTEXT_ECONOMY_POLICY.capacityNarrowing.maxRounds, omittedArtifacts: [] };
  assert.equal(nextCapacityNarrowing(withSmall, selectResearchContext(withSmall), exhausted, overflow, SPLIT_INPUT_BYTES + 1), null);
  // Only genuine preflight overflow errors are narrowed.
  assert.equal(nextCapacityNarrowing(withSmall, selectResearchContext(withSmall), undefined, new V4OperatorActionRequired("Different operator action."), SPLIT_INPUT_BYTES + 1), null);
  assert.equal(nextCapacityNarrowing(withSmall, selectResearchContext(withSmall), undefined, new TypeError("Complete request needs 1 UTF-8 input bytes"), SPLIT_INPUT_BYTES + 1), null);
});

test("narrowing is a deterministic pure function of the request and never applies to the acquisition context preflight", () => {
  const artifacts = [...base(), ...bulkEvidence()];
  const first = manualResearchProtocol.prepare(request(artifacts));
  const second = manualResearchProtocol.prepare(request(artifacts));
  assert.deepEqual(first, second);
  assert.deepEqual(manualResearchProtocol.prepare(request(structuredClone(artifacts))), first);
  assert.deepEqual(manualResearchProtocol.prepare(request([...artifacts].reverse())).responseTemplate.capacityNarrowing, first.responseTemplate.capacityNarrowing,
    "the omission set does not depend on the supplied artifact order");
  assert(narrowingOf(first));
  const preflight = request(artifacts, { attemptId: "unreserved-test:context-preflight" });
  assert.equal(capacityNarrowingEnabled(preflight), false);
  assert.equal(nextCapacityNarrowing(preflight, selectResearchContext(preflight), undefined,
    new V4OperatorActionRequired(`Complete request needs ${SPLIT_INPUT_BYTES + 1} UTF-8 input bytes, above the pinned ${ALLOWANCE} input-token allowance.`), SPLIT_INPUT_BYTES + 1), null);
  assert.throws(() => manualResearchProtocol.prepare(preflight), originalOverflow);
});

test("historical absence of the context economy or forward runtime binding keeps the original preflight overflow error", () => {
  const artifacts = [...base(), ...bulkEvidence()], before = structuredClone(artifacts);
  const legacy = request(artifacts); delete legacy.contextEconomyPolicy;
  assert.equal(capacityNarrowingEnabled(legacy), false);
  assert.throws(() => manualResearchProtocol.prepare(legacy), originalOverflow);
  const withoutForward = request(artifacts); delete withoutForward.forwardRuntimePolicy;
  assert.equal(capacityNarrowingEnabled(withoutForward), false);
  assert.throws(() => manualResearchProtocol.prepare(withoutForward), originalOverflow);
  assert.throws(() => capacityNarrowingEnabled(request(artifacts, { contextEconomyPolicy: { ...CONTEXT_ECONOMY_BINDING, sha256: "0".repeat(64) } })), /Unknown context economy policy; no implicit migration/);
  // Without any overflow the bound request prepares exactly as before: no note, no identity rows, no prompt line.
  const small = manualResearchProtocol.prepare(request([...base(), evidence("external:small", "Synthetic small evidence", bulkText("small", 20_000))]));
  assert.equal(small.responseTemplate.capacityNarrowing, undefined);
  assert(!small.prompt.includes("CAPACITY NARROWING"));
  assert(small.readArtifactIds.includes("external:small"));
  assert.deepEqual(artifacts, before);
});

/** Native Data & Derivation scientific correction at derivation_execution with a synthetic, exactly bound diagnostic history. */
function derivationRepairFixture() {
  const artifacts = researchFixtureInitialArtifacts();
  for (const stage of ["idea_generation", "novelty_context_check", "idea_confirmation", "research_target_contract", "data_need_check",
    "data_contract", "data_auto_acquisition", "data_intake_validation", "derivation_plan"]) {
    const result = providedResearchTestResult(researchFixtureRequest(stage, artifacts));
    for (const item of result.artifacts) artifacts.push(researchFixtureArtifact(item.kind, item.content, stage));
  }
  artifacts.push(...bulkEvidence());
  const seed = researchFixtureRequest("derivation_execution", artifacts);
  const repairIssues = ["Synthetic scientific rejection: a downstream use is not an exact plan-step ID."];
  const attempt = (id: string, response: string): V4Attempt => ({ id, stageId: "derivation_execution", kind: "scientific_repair", modelId: PROVIDER.modelId,
    subject: structuredClone(seed.subject), inputFingerprint: seed.inputFingerprint, status: "rejected", response, responseSha256: sha(response) } as unknown as V4Attempt);
  const previous = rejectedResponseDiagnostic(attempt("previous-rejected-scientific", '{"analysis":{"derivation":"Incomplete synthetic JSON'), repairIssues)!;
  const latest = rejectedResponseDiagnostic(attempt("latest-rejected-scientific", JSON.stringify({ synthetic: true, reason: "Latest synthetic rejected scientific answer." })), repairIssues)!;
  const req: V4ProviderRequest = { ...seed, kind: "scientific_repair", attemptId: "narrowed-scientific-repair", modelId: PROVIDER.modelId, manualProvider: { ...PROVIDER }, repairIssues,
    ...bindings, dataDerivationAssessmentPolicy: { ...DATA_DERIVATION_ASSESSMENT_BINDING }, responseRecoveryPolicy: { ...RESPONSE_RECOVERY_BINDING } };
  const body = { schemaVersion: "v4-scientific-repair-diagnostic-history-v1" as const, sessionId: req.sessionId, attemptId: req.attemptId, stageId: req.stageId, modelId: req.modelId,
    inputFingerprint: req.inputFingerprint, subject: structuredClone(req.subject), authoritySha256: correctionAuthoritiesSha256(req.artifacts),
    providerSha256: correctionProviderSha256(req.manualProvider!), repairIssuesSha256: correctionFeedbackSha256(req.repairIssues),
    latestAttemptId: latest.attemptId, latestResponseSha256: latest.responseSha256, latestResponseLocation: "REJECTED_RESPONSE_DIAGNOSTIC.response" as const,
    previousResponses: [{ ...previous, kind: "author", modelId: req.modelId, subject: structuredClone(req.subject), inputBytes: 1_000 }],
    notice: "SYNTHETIC UNACCEPTED HISTORY ONLY; no scientific acceptance is inferred." };
  req.rejectedResponseDiagnostic = { ...latest, scientificRepairHistory: { ...body, sha256: sha(JSON.stringify(body)) } };
  return req;
}

test("a narrowed Data & Derivation scientific correction skips the joint history encoding and still passes the diagnostic prompt check", () => {
  const req = derivationRepairFixture(), before = structuredClone(req.artifacts);
  const prepared = bindScientificRepairPreparedInput(req, manualResearchProtocol.prepare(req));
  const narrowing = narrowingOf(prepared); assert(narrowing, "the oversized correction was narrowed");
  assert.equal(prepared.responseTemplate.templateKind, "data_derivation_assessment_slots_v1");
  assert.equal(prepared.responseTemplate.scientificRepairContextEncoding, undefined, "no joint encoding beside a narrowing note");
  assert(!readScientificRepairPromptSections(prepared.prompt));
  assert.equal(prepared.prompt.split(`${SCIENTIFIC_REPAIR_CONTEXT_LABEL} `).length - 1, 0);
  assert.equal(prepared.prompt.split("\nREJECTED_RESPONSE_DIAGNOSTIC ").length - 1, 1, "the complete diagnostic stays inline exactly once");
  assert(prepared.prompt.includes(JSON.stringify(req.rejectedResponseDiagnostic)));
  assert.doesNotThrow(() => assertScientificRepairDiagnosticPrompt(req, prepared.prompt, prepared.responseTemplate));
  assert.throws(() => assertScientificRepairDiagnosticPrompt(req, prepared.prompt, { ...prepared.responseTemplate, scientificRepairContextEncoding: { fabricated: true } }));
  for (const item of narrowing.omittedArtifacts) assert(!prepared.readArtifactIds.includes(item.id) && item.id.startsWith("external:bulk-"));
  assert(prepared.inputBytes <= ALLOWANCE, String(prepared.inputBytes));
  // Control: the identical correction without the creation-bound binding genuinely overflows; narrowing is what admitted it.
  const legacy = { ...req, rejectedResponseDiagnostic: structuredClone(req.rejectedResponseDiagnostic) }; delete legacy.contextEconomyPolicy;
  assert.throws(() => manualResearchProtocol.prepare(legacy), originalOverflow);
  assert.deepEqual(req.artifacts, before);
});
