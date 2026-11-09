/** Creation-bound context economy behaviour introduced at v3 and still declared by the current binding.
 * The "v3" label below selects CONTEXT_ECONOMY_BINDING, which is v4 since the evidence projection became creation-bound.
 * Behaviour on top of v2:
 * (a) Programming Plan / Program Data Preparation templates carry the readable output budget derived from the pinned manual provider;
 * (b) at Final Report an engine-observed execution receipt is identity-only (normal and limited report paths), while the v2 binding
 * (HISTORICAL_CONTEXT_ECONOMY_BINDINGS[1]) and the unbound closure keep reading it, and v3 still reads it at every earlier stage.
 * The binding registry itself is covered by v4ContextEconomyV3.test.ts. Pure synthetic receipts and in-memory artifacts only:
 * no live paper, provider, filesystem or session store. */
import assert from "node:assert/strict";
import test from "node:test";
import { fixedManualProvider, MODEL_CAPACITY_POLICY } from "../../shared/model-capacity.mjs";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { selectResearchContext, EXECUTION_RECEIPT_IDENTITY_REASON, RECEIPT_IDENTITY_REASON } from "../src/v4/researchContext.js";
import { CONTEXT_ECONOMY_BINDING, CONTEXT_ECONOMY_POLICY, HISTORICAL_CONTEXT_ECONOMY_BINDINGS, IDENTITY_ONLY_LITERATURE_STAGES, contextEconomyVersion } from "../src/v4/contextEconomyPolicy.js";
import { prepareLimitedFinalReport } from "../src/v4/forwardCompletion.js";
import { readResearchPromptSection } from "../src/v4/losslessPromptSections.js";
import { researchStageSchema } from "../src/v4/scientificSchemas.js";
import { workspaceToolReceiptBinding } from "../src/v4/workspaceToolRequests.js";
import { CONTEXT_ADMISSION_BINDING } from "../src/v4/contextAdmissionPolicy.js";
import { CONTEXT_RECOVERY_BINDING } from "../src/v4/contextRecoveryPolicy.js";
import { FORWARD_RUNTIME_POLICY_BINDING } from "../src/v4/forwardRuntimePolicy.js";
import { FLOW_HARDENING_BINDING } from "../src/v4/flowHardeningPolicy.js";
import { CONTRIBUTION_EVIDENCE_POLICY_BINDING } from "../src/v4/contributionEvidencePolicy.js";
import type { V4PreparedInput } from "../src/v4/stageProtocol.js";
import type { V4Artifact, V4ForwardCompletion, V4ProviderRequest } from "../src/v4/types.js";
import { fixture, engine, rehash, type Fixture } from "./helpers/v4FullTextResourceFixture.js";
import { researchFixtureArtifact, researchFixtureInitialArtifacts, researchFixtureRequest, researchFixtureReceipt, providedResearchTestResult } from "./helpers/v4ResearchFixture.js";

const rec = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const bindings = { forwardRuntimePolicy: { ...FORWARD_RUNTIME_POLICY_BINDING }, flowHardeningPolicy: { ...FLOW_HARDENING_BINDING },
  contributionEvidencePolicy: { ...CONTRIBUTION_EVIDENCE_POLICY_BINDING }, contextAdmissionPolicy: { ...CONTEXT_ADMISSION_BINDING },
  contextRecoveryPolicy: { ...CONTEXT_RECOVERY_BINDING } };
/** The exact v2 creation binding: the two-field shape a session persisted, without the registry's behaviourVersion. */
const V2_BINDING = { version: HISTORICAL_CONTEXT_ECONOMY_BINDINGS[1].version, sha256: HISTORICAL_CONTEXT_ECONOMY_BINDINGS[1].sha256 };
type Binding = "v3" | "v2" | "none";
const economyBinding = (binding: Binding) => binding === "v3" ? { contextEconomyPolicy: { ...CONTEXT_ECONOMY_BINDING } }
  : binding === "v2" ? { contextEconomyPolicy: { ...V2_BINDING } } : {};
/** Accepted-output order after Novelty Context Check through Journal Fit Review; `before[stage]` is the complete closure a request at that stage receives. */
const STAGES = ["novelty_context_check", "idea_confirmation", "research_target_contract", "data_need_check", "data_contract", "data_auto_acquisition",
  "data_intake_validation", "derivation_plan", "derivation_execution", "derivation_review", "calculation_need_check", "programming_plan",
  "program_data_preparation", "program_execution", "computation_review", "evidence_synthesis", "manuscript_draft", "manuscript_review",
  "journal_fit_review", "final_report"] as const;
type Stage = typeof STAGES[number];
const RECEIPT_STAGE = "program_execution", EXECUTION_ID = "program_execution:program_execution", REVIEW_ID = "computation_review:computation_review";
const PROGRAMMING_STAGES = ["programming_plan", "program_data_preparation"] as const;
const MODEL_ID = "test-only-author";
/** Fixed project capacity (shared/model-capacity.mjs): 1,000,000 - 384,000 - 32,000 input bytes; 40 % of that per output file. */
const INPUT_BYTE_LIMIT = 584_000, PER_OUTPUT_BYTES = 233_600;
const BUDGET_RULE = "Every declared output file must stay below perOutputBytes so that it can be read completely in one bounded batch next to the receipt metadata; larger outputs are unreadable and fail Program Execution. All outputs together should stay well below inputByteLimit.";
const BUDGET_SENTENCE = "READABLE OUTPUT BUDGET: RESPONSE_STRUCTURE.readableOutputBudget.perOutputBytes bounds every declared output file. Every output is later read completely by the API in bounded batches together with receipt metadata, so one larger output cannot be read at all and fails Program Execution and every dependent stage without repair. Design outputs the reviewer can read whole: compact claim-bearing summaries and coarse tables, never full fine grids or logs.";
const V2_SENTENCE_START = "CONTEXT ECONOMY: three kinds of earlier evidence are identity-listed at this stage instead of being read: (1) literature documents (full text, abstract or metadata) admitted before Data Need Check";
const V2_SENTENCE_END = "Use the accepted Research Contract workComparisons for prior-work facts.";
const V3_SUFFIX = " (4) At Final Report, execution receipts (raw program outputs) are identity-listed as well: their assessment lives in the accepted Program Execution, Computation Review and Evidence Synthesis records.";
const V2_CORE = /\(2\) full-text retrieval root receipts outside their requesting stage; \(3\) literature-search root receipts and raw per-query responses outside their requesting stage and Novelty Context Check[^\n]*RESPONSE_STRUCTURE\.contextEconomy\.identityOnly/;

/** Same shape as v4ContextEconomyV2.test.ts directArtifacts: real engine_observed full-text literature_document records plus their root receipt. */
function directArtifacts(f: Fixture) {
  const result = f.storedOutcome.retrievalResult, pending = f.storedOutcome.pending;
  const binding = workspaceToolReceiptBinding(pending, "completed");
  const root = engine("external:direct-root", { schemaVersion: "v4-workspace-tool-receipt-v1", category: "supporting_document", accessLevel: "supporting_material",
    workspaceToolBinding: binding, retrievalResult: result }, pending.stageId);
  const docs = result.evidenceRecords.map((record, index) => engine(`external:direct-document-${index}`, { ...record, workspaceToolBinding: binding }, pending.stageId));
  f.session.artifacts = f.session.artifacts.filter(artifact => artifact.id !== f.root.id).concat(root, ...docs);
  return { root, docs };
}
/** Full computational chain to Final Report; the engine-observed execution receipt (researchFixtureReceipt) is admitted before the Program Execution request. */
async function v3Fixture() {
  const f = await fixture({ contributionStage: "novelty_context_check", count: 2, textChars: 2_000 });
  const scientific = researchFixtureInitialArtifacts().slice(1);
  f.contract.content = providedResearchTestResult(researchFixtureRequest("idea_generation", [f.source, ...scientific])).artifacts[0].content; rehash(f.contract);
  const fullText = directArtifacts(f);
  f.session.artifacts.push(...scientific);
  const complete: V4Artifact[] = [...f.session.artifacts], before = {} as Record<Stage, V4Artifact[]>;
  let receipt: V4Artifact | null = null;
  for (const step of STAGES) {
    if (step === RECEIPT_STAGE) { receipt = { ...researchFixtureReceipt(complete), author: "local_mechanical" }; complete.push(receipt); }
    before[step] = [...complete];
    if (step === "final_report") break;
    const output = providedResearchTestResult(researchFixtureRequest(step, complete)).artifacts[0];
    complete.push(researchFixtureArtifact(output.kind, output.content, step));
  }
  assert(receipt, "the chain admits one execution receipt");
  return { f, fullText, receipt, before, complete, sessionId: f.session.id };
}
type Closure = Awaited<ReturnType<typeof v3Fixture>>;
function requestAt(c: Closure, stageId: Stage, binding: Binding = "v3", artifacts = c.before[stageId]): V4ProviderRequest {
  return { ...researchFixtureRequest(stageId, artifacts), ...bindings, ...economyBinding(binding), sessionId: c.sessionId, manualProvider: fixedManualProvider(MODEL_ID) };
}
const LIMITED_COMPLETION: V4ForwardCompletion = { outcome: "technical_stop", issues: [{ stageId: "journal_fit_review", kind: "technical_stop",
  reason: "Synthetic recorded technical stop; not a scientific result.", decisionAttemptId: null }] };
/** A pinned degraded Final Report request (forwardRuntimePolicy + forwardCompletion): the limited report path of forwardCompletion.ts. */
const limitedRequestAt = (c: Closure, binding: Binding = "v3"): V4ProviderRequest => ({ ...requestAt(c, "final_report", binding), forwardCompletion: structuredClone(LIMITED_COMPLETION) });
function section(prompt: string, label: string): Array<Record<string, unknown>> {
  const rows = readResearchPromptSection(prompt, label);
  assert(Array.isArray(rows), `${label} is an array section`); return rows.map(rec);
}
const omittedRows = (prompt: string) => section(prompt, "OMITTED_IDENTITIES_NOT_READ");
const manifestRows = (prompt: string) => section(prompt, "READ_MANIFEST");
const authorityIds = (prompt: string) => section(prompt, "AUTHORITY_JSON_WITH_DECLARED_EVIDENCE_REPRESENTATIONS").map(row => String(row.id));
const responseStructure = (prompt: string) => { const value = readResearchPromptSection(prompt, "RESPONSE_STRUCTURE"); assert(value && typeof value === "object"); return rec(value); };
const templateRows = (prepared: Pick<V4PreparedInput, "responseTemplate">): Array<Record<string, unknown>> =>
  ((rec(prepared.responseTemplate.contextEconomy).identityOnly as unknown[] | undefined) ?? []).map(rec);
const ids = (items: readonly V4Artifact[]) => items.map(item => item.id);
const artifactPath = (c: Closure, id: string) => `/api/v4/sessions/${encodeURIComponent(c.sessionId)}/artifacts/${encodeURIComponent(id)}`;
/** The single CONTEXT ECONOMY paragraph of a prompt (paragraphs are newline-joined), or undefined when absent. */
function economySentence(prompt: string): string | undefined {
  const lines = prompt.split("\n").filter(line => line.startsWith("CONTEXT ECONOMY:"));
  assert(lines.length <= 1, "at most one CONTEXT ECONOMY sentence"); return lines[0];
}
const includesId = (items: readonly V4Artifact[], id: string) => items.some(item => item.id === id);

test("fixture sanity: the chain reaches Final Report with one engine-observed execution receipt cited by the accepted Program Execution and Computation Review records", async () => {
  const c = await v3Fixture(), receipt = c.receipt, record = rec(receipt.content.record);
  assert.equal(CONTEXT_ECONOMY_BINDING.version, "4.2.16-context-economy-v4");
  assert.deepEqual(V2_BINDING, { version: "4.2.12-context-economy-v2", sha256: "fc7aaf9502db0d4f959f01eead89b070011faf318e9298c25aa727a16389093b" });
  assert.equal(HISTORICAL_CONTEXT_ECONOMY_BINDINGS[1].behaviourVersion, 2);
  assert.equal(contextEconomyVersion(requestAt(c, "final_report", "v3")), 4);
  assert.equal(contextEconomyVersion(requestAt(c, "final_report", "v2")), 2);
  assert.equal(contextEconomyVersion(requestAt(c, "final_report", "none")), 0);
  assert.equal(CONTEXT_ECONOMY_POLICY.executionReceiptIdentityOnlyAtFinalReport, true);
  assert.deepEqual(CONTEXT_ECONOMY_POLICY.programOutputReadableBudget, { perOutputFraction: 0.4 });
  assert.deepEqual(fixedManualProvider(MODEL_ID), { modelId: MODEL_ID, contextTokens: 1_000_000, maxOutputTokens: 384_000, safetyTokens: 32_000 });
  assert.equal(MODEL_CAPACITY_POLICY.contextTokens - MODEL_CAPACITY_POLICY.maxOutputTokens - MODEL_CAPACITY_POLICY.safetyTokens, INPUT_BYTE_LIMIT);
  assert.equal(Math.floor(INPUT_BYTE_LIMIT * CONTEXT_ECONOMY_POLICY.programOutputReadableBudget.perOutputFraction), PER_OUTPUT_BYTES);
  assert.equal(receipt.kind, "external_evidence"); assert.equal(receipt.author, "local_mechanical"); assert.equal(receipt.stageId, RECEIPT_STAGE);
  assert.equal(receipt.content.admission, "engine_observed"); assert.equal(record.schemaVersion, "v4-execution-receipt-v1");
  assert.equal(record.provenance, "engine_observed_host_execution"); assert.equal(record.status, "completed");
  assert.equal((record.outputs as unknown[]).length, 1, "the receipt carries one raw program output");
  assert.equal(c.complete.filter(item => item.kind === "external_evidence" && String(rec(item.content.record).schemaVersion).startsWith("v4-execution-receipt-")).length, 1);
  const execution = c.complete.find(item => item.id === EXECUTION_ID)!, review = c.complete.find(item => item.id === REVIEW_ID)!;
  assert.equal(execution.content.receiptArtifactId, receipt.id, "the accepted Program Execution record cites the receipt by receiptArtifactId");
  assert((rec((review.content.outputAssessments as unknown[])[0]).evidenceIds as string[]).includes(receipt.id), "Computation Review cites the receipt as evidence");
  for (const kind of researchStageSchema("final_report").requiredInputKinds) assert(c.before.final_report.some(item => item.kind === kind), `Final Report input ${kind}`);
  assert.equal(IDENTITY_ONLY_LITERATURE_STAGES.includes("final_report"), false);
  assert(includesId(c.before.program_execution, receipt.id)); assert(includesId(c.before.final_report, receipt.id));
  for (const stageId of PROGRAMMING_STAGES) assert.equal(includesId(c.before[stageId], receipt.id), false, `${stageId} precedes the receipt`);
});

test("(a) v3: programming_plan and program_data_preparation carry readableOutputBudget with the exact fixed-capacity numbers and the budget sentence", async () => {
  const c = await v3Fixture();
  const expected = { policy: "4.2.16-context-economy-v4", inputByteLimit: INPUT_BYTE_LIMIT, perOutputBytes: PER_OUTPUT_BYTES, rule: BUDGET_RULE };
  assert.equal(expected.policy, CONTEXT_ECONOMY_BINDING.version);
  for (const stageId of PROGRAMMING_STAGES) {
    const request = requestAt(c, stageId), before = structuredClone(request.artifacts), prepared = manualResearchProtocol.prepare(request);
    assert.deepEqual(prepared.responseTemplate.readableOutputBudget, expected, `template budget at ${stageId}`);
    assert.deepEqual(responseStructure(prepared.prompt).readableOutputBudget, expected, `RESPONSE_STRUCTURE budget at ${stageId}`);
    assert.equal(prepared.prompt.split(BUDGET_SENTENCE).length, 2, `exactly one budget sentence at ${stageId}`);
    assert(prepared.prompt.split("\n").includes(BUDGET_SENTENCE), `the budget sentence is its own paragraph at ${stageId}`);
    assert.equal(prepared.contextTokens, 1_000_000); assert.equal(prepared.maxOutputTokens, 384_000); assert.equal(prepared.safetyTokens, 32_000);
    assert(prepared.inputBytes <= INPUT_BYTE_LIMIT);
    assert.deepEqual(request.artifacts, before, `the request is not mutated at ${stageId}`);
  }
});

test("(a) the budget follows the pinned manual provider: inputByteLimit = context - output - safety, perOutputBytes = floor(0.4 * limit)", async () => {
  const c = await v3Fixture();
  const provider = { modelId: MODEL_ID, contextTokens: 900_004, maxOutputTokens: 300_000, safetyTokens: 1 };
  for (const stageId of PROGRAMMING_STAGES) {
    const prepared = manualResearchProtocol.prepare({ ...requestAt(c, stageId), manualProvider: provider });
    const budget = rec(prepared.responseTemplate.readableOutputBudget);
    assert.deepEqual(Object.keys(budget).sort(), ["inputByteLimit", "perOutputBytes", "policy", "rule"], stageId);
    assert.equal(budget.inputByteLimit, 600_003, stageId);
    assert.equal(budget.perOutputBytes, 240_001, `Math.floor(600003 * 0.4) at ${stageId}, never rounded up`);
    assert.equal(budget.policy, CONTEXT_ECONOMY_BINDING.version); assert.equal(budget.rule, BUDGET_RULE);
    assert.deepEqual(responseStructure(prepared.prompt).readableOutputBudget, budget);
    assert.equal(prepared.contextTokens, 900_004); assert.equal(prepared.maxOutputTokens, 300_000); assert.equal(prepared.safetyTokens, 1);
  }
});

test("(a) under the v2 binding or no binding the programming templates carry neither the budget key nor the sentence; v3 adds only the budget", async () => {
  const c = await v3Fixture();
  for (const stageId of PROGRAMMING_STAGES) {
    for (const binding of ["v2", "none"] as const) {
      const prepared = manualResearchProtocol.prepare(requestAt(c, stageId, binding));
      assert.equal(Object.hasOwn(prepared.responseTemplate, "readableOutputBudget"), false, `${binding} template at ${stageId}`);
      assert.equal(Object.hasOwn(responseStructure(prepared.prompt), "readableOutputBudget"), false, `${binding} RESPONSE_STRUCTURE at ${stageId}`);
      assert.doesNotMatch(prepared.prompt, /READABLE OUTPUT BUDGET/, `${binding} sentence at ${stageId}`);
      assert.doesNotMatch(prepared.prompt, /readableOutputBudget/, `${binding} key name at ${stageId}`);
    }
    const v3 = manualResearchProtocol.prepare(requestAt(c, stageId, "v3")), v2 = manualResearchProtocol.prepare(requestAt(c, stageId, "v2"));
    assert.deepEqual(v3.readArtifactIds, v2.readArtifactIds, `same read set at ${stageId}`);
    assert.deepEqual(templateRows(v3), templateRows(v2), `same identity rows at ${stageId}`);
    const v3WithoutBudget = Object.fromEntries(Object.entries(v3.responseTemplate).filter(([key]) => key !== "readableOutputBudget"));
    assert.deepEqual(v3WithoutBudget, v2.responseTemplate, `the v3 template minus the budget is the v2 template at ${stageId}`);
    const v3Sentence = economySentence(v3.prompt), v2Sentence = economySentence(v2.prompt);
    assert(v3Sentence && v2Sentence);
    assert.equal(v3Sentence, v2Sentence + V3_SUFFIX, `the v3 CONTEXT ECONOMY sentence is the v2 sentence plus (4) at ${stageId}`);
    assert(v2Sentence.startsWith(V2_SENTENCE_START) && v2Sentence.endsWith(V2_SENTENCE_END)); assert.match(v2Sentence, V2_CORE);
    assert.equal(economySentence(manualResearchProtocol.prepare(requestAt(c, stageId, "none")).prompt), undefined, `no sentence unbound at ${stageId}`);
  }
});

test("(a) no other stage carries readableOutputBudget under v3", async () => {
  const c = await v3Fixture();
  for (const stageId of ["derivation_plan", "calculation_need_check", "program_execution", "computation_review", "evidence_synthesis", "manuscript_draft", "final_report"] as const) {
    const prepared = manualResearchProtocol.prepare(requestAt(c, stageId));
    assert.equal(Object.hasOwn(prepared.responseTemplate, "readableOutputBudget"), false, stageId);
    assert.equal(Object.hasOwn(responseStructure(prepared.prompt), "readableOutputBudget"), false, stageId);
    assert.doesNotMatch(prepared.prompt, /READABLE OUTPUT BUDGET|readableOutputBudget/, stageId);
  }
  const limited = prepareLimitedFinalReport(limitedRequestAt(c), manualResearchProtocol);
  assert.equal(Object.hasOwn(limited.responseTemplate, "readableOutputBudget"), false); assert.doesNotMatch(limited.prompt, /READABLE OUTPUT BUDGET|readableOutputBudget/);
});

test("(b) v3 at final_report: the execution receipt is identity-only with the exact reason, its Program Execution citation recorded on the row, never read or restored", async () => {
  const c = await v3Fixture(), receipt = c.receipt;
  const request = requestAt(c, "final_report"), before = structuredClone(request.artifacts), selection = selectResearchContext(request);
  const entry = selection.identityOnly.get(receipt.id);
  assert(entry, "the receipt has an identity entry at final_report under v3");
  assert.equal(entry.reason, EXECUTION_RECEIPT_IDENTITY_REASON);
  assert.equal(EXECUTION_RECEIPT_IDENTITY_REASON, "execution_receipt_raw_program_outputs_identity_only_at_final_report_assessed_in_accepted_execution_review_and_synthesis_records");
  assert(entry.citedBy.includes(EXECUTION_ID), "the receiptArtifactId citation is recorded on the identity row");
  assert.deepEqual([...entry.citedBy].sort(), [REVIEW_ID, EXECUTION_ID].sort(), "cited by exactly the accepted Program Execution and Computation Review records");
  assert.equal(includesId(selection.artifacts, receipt.id), false, "a citation does not restore the receipt into the read closure");
  assert(includesId(selection.artifacts, EXECUTION_ID) && includesId(selection.artifacts, REVIEW_ID), "the citing records themselves are read");
  // The v2 rules keep applying at Final Report: the full-text root is an identity row; the full-text documents are read (not an identity-only stage).
  assert.equal(selection.identityOnly.get(c.fullText.root.id)?.reason, RECEIPT_IDENTITY_REASON);
  for (const doc of c.fullText.docs) { assert(includesId(selection.artifacts, doc.id), `${doc.id} is read at final_report`); assert.equal(selection.identityOnly.has(doc.id), false); }
  assert.deepEqual([...selection.identityOnly.keys()].sort(), [c.fullText.root.id, receipt.id].sort(), "exactly two identity rows at final_report");
  const prepared = manualResearchProtocol.prepare(request);
  assert.deepEqual(prepared.readArtifactIds, ids(selection.artifacts));
  assert.equal(prepared.readArtifactIds.includes(receipt.id), false, "readArtifactIds omit the receipt");
  assert.equal(manifestRows(prepared.prompt).find(row => row.id === receipt.id), undefined, "no READ_MANIFEST row for the receipt");
  assert.equal(authorityIds(prepared.prompt).includes(receipt.id), false, "no authority representation of the receipt");
  const row = omittedRows(prepared.prompt).find(item => item.id === receipt.id);
  assert(row, "OMITTED_IDENTITIES_NOT_READ row for the receipt");
  assert.deepEqual(row, { id: receipt.id, kind: "external_evidence", sha256: receipt.sha256, reason: EXECUTION_RECEIPT_IDENTITY_REASON, citedBy: entry.citedBy, immutableArtifactPath: artifactPath(c, receipt.id) });
  assert.deepEqual(templateRows(prepared).find(item => item.id === receipt.id), row, "the template identity row equals the OMITTED row");
  assert.deepEqual(templateRows(prepared).map(item => item.id).sort(), [c.fullText.root.id, receipt.id].sort());
  const sentence = economySentence(prepared.prompt);
  assert(sentence, "the v3 CONTEXT ECONOMY sentence is present at final_report");
  assert(sentence.startsWith(V2_SENTENCE_START)); assert.match(sentence, V2_CORE); assert(sentence.endsWith(V3_SUFFIX));
  assert.deepEqual(request.artifacts, before, "the request is not mutated");
});

test("(b) under the v2 binding and unbound the same receipt is read completely at final_report; v3 differs from v2 by exactly that receipt", async () => {
  const c = await v3Fixture(), receipt = c.receipt;
  const v3 = manualResearchProtocol.prepare(requestAt(c, "final_report", "v3"));
  for (const binding of ["v2", "none"] as const) {
    const request = requestAt(c, "final_report", binding), selection = selectResearchContext(request), prepared = manualResearchProtocol.prepare(request);
    assert.equal(selection.identityOnly.has(receipt.id), false, `${binding}: no identity entry for the receipt`);
    assert(includesId(selection.artifacts, receipt.id), `${binding}: the receipt is in the read closure`);
    assert(prepared.readArtifactIds.includes(receipt.id), `${binding}: readArtifactIds include the receipt`);
    assert.deepEqual(prepared.readArtifactIds, ids(selection.artifacts));
    const manifest = manifestRows(prepared.prompt).find(row => row.id === receipt.id);
    assert(manifest, `${binding}: READ_MANIFEST row`); assert.equal(manifest.sha256, receipt.sha256); assert.equal(manifest.kind, "external_evidence");
    assert.equal(manifest.representation, "complete_text_and_metadata_raw_bytes_identity_described_not_visually_read");
    assert(authorityIds(prepared.prompt).includes(receipt.id), `${binding}: complete authority representation`);
    assert.equal(omittedRows(prepared.prompt).find(row => row.id === receipt.id), undefined, `${binding}: no OMITTED row`);
    assert.equal(templateRows(prepared).find(row => row.id === receipt.id), undefined, `${binding}: no template identity row`);
    const sentence = economySentence(prepared.prompt);
    if (binding === "v2") {
      assert(sentence); assert(sentence.startsWith(V2_SENTENCE_START) && sentence.endsWith(V2_SENTENCE_END)); assert.match(sentence, V2_CORE);
      assert.equal(sentence.includes("(4) At Final Report"), false, "no v3 wording under v2");
      assert.deepEqual([...selection.identityOnly.keys()], [c.fullText.root.id], "v2 keeps only the full-text root identity row");
      assert.deepEqual(prepared.readArtifactIds.filter(id => id !== receipt.id), v3.readArtifactIds, "v2 reads = v3 reads + the receipt");
      assert.deepEqual(templateRows(prepared).map(row => row.id), [c.fullText.root.id]);
    } else {
      assert.equal(sentence, undefined, "no CONTEXT ECONOMY sentence unbound");
      assert.equal(selection.identityOnly.size, 0, "nothing is identity-only unbound");
      assert.deepEqual(prepared.readArtifactIds.filter(id => id !== receipt.id && id !== c.fullText.root.id), v3.readArtifactIds, "unbound reads = v3 reads + receipt + full-text root");
    }
  }
});

test("(b) v3 still reads the receipt completely at program_execution, computation_review, evidence_synthesis and manuscript_draft", async () => {
  const c = await v3Fixture(), receipt = c.receipt;
  for (const stageId of ["program_execution", "computation_review", "evidence_synthesis", "manuscript_draft"] as const) {
    const request = requestAt(c, stageId), selection = selectResearchContext(request), prepared = manualResearchProtocol.prepare(request);
    assert.equal(selection.identityOnly.has(receipt.id), false, `${stageId}: no identity entry`);
    assert(includesId(selection.artifacts, receipt.id), `${stageId}: the receipt is read`);
    assert(prepared.readArtifactIds.includes(receipt.id), `${stageId}: readArtifactIds include the receipt`);
    assert(manifestRows(prepared.prompt).some(row => row.id === receipt.id && row.sha256 === receipt.sha256), `${stageId}: READ_MANIFEST row`);
    assert(authorityIds(prepared.prompt).includes(receipt.id), `${stageId}: authority representation`);
    assert.equal(omittedRows(prepared.prompt).find(row => row.id === receipt.id), undefined, `${stageId}: no OMITTED row`);
    assert.equal(templateRows(prepared).find(row => row.id === receipt.id), undefined, `${stageId}: no template identity row`);
    assert.equal(economySentence(prepared.prompt)?.endsWith(V3_SUFFIX), true, `${stageId}: the v3 sentence is stage-independent`);
  }
});

test("(b) the limited Final Report path (prepareLimitedFinalReport) identity-lists the receipt under v3 and reads it under v2", async () => {
  const c = await v3Fixture(), receipt = c.receipt;
  const request = limitedRequestAt(c, "v3"), before = JSON.stringify(request);
  const selection = selectResearchContext(request), entry = selection.identityOnly.get(receipt.id);
  assert(entry, "limited final request: identity entry"); assert.equal(entry.reason, EXECUTION_RECEIPT_IDENTITY_REASON);
  assert(entry.citedBy.includes(EXECUTION_ID)); assert.equal(includesId(selection.artifacts, receipt.id), false);
  const v3 = prepareLimitedFinalReport(request, manualResearchProtocol);
  assert.equal(v3.protocolId, manualResearchProtocol.id); assert.equal(v3.protocolSha256, manualResearchProtocol.definitionSha256);
  assert.deepEqual(v3.readArtifactIds, ids(selection.artifacts));
  assert.equal(v3.readArtifactIds.includes(receipt.id), false, "limited reads omit the receipt");
  assert.equal(manifestRows(v3.prompt).find(row => row.id === receipt.id), undefined, "no READ_MANIFEST row");
  assert.equal(authorityIds(v3.prompt).includes(receipt.id), false, "no authority representation");
  const row = omittedRows(v3.prompt).find(item => item.id === receipt.id);
  assert.deepEqual(row, { id: receipt.id, kind: "external_evidence", sha256: receipt.sha256, author: "local_mechanical", reason: EXECUTION_RECEIPT_IDENTITY_REASON, immutableArtifactPath: artifactPath(c, receipt.id) });
  assert.equal(omittedRows(v3.prompt).find(item => item.id === c.fullText.root.id)?.reason, RECEIPT_IDENTITY_REASON, "the v2 full-text root rule holds on the limited path too");
  const template = rec(v3.responseTemplate), decision = rec(template.decision), report = rec(rec((template.artifacts as unknown[])[0]).content);
  assert.deepEqual(decision.readArtifactIds, v3.readArtifactIds); assert.deepEqual(decision.evidenceIds, v3.readArtifactIds); assert.deepEqual(report.evidenceIds, v3.readArtifactIds);
  assert.equal(rec(responseStructure(v3.prompt).decision).readArtifactIds && (rec(responseStructure(v3.prompt).decision).readArtifactIds as string[]).includes(receipt.id), false);
  assert.equal(JSON.stringify(request), before, "the request is not mutated");
  const v2 = prepareLimitedFinalReport(limitedRequestAt(c, "v2"), manualResearchProtocol);
  assert(v2.readArtifactIds.includes(receipt.id), "v2 limited reads include the receipt");
  assert(manifestRows(v2.prompt).some(row => row.id === receipt.id && row.sha256 === receipt.sha256 && row.author === "local_mechanical"));
  assert(authorityIds(v2.prompt).includes(receipt.id));
  assert.equal(omittedRows(v2.prompt).find(row => row.id === receipt.id), undefined);
  assert.deepEqual(v2.readArtifactIds.filter(id => id !== receipt.id), v3.readArtifactIds, "v2 limited reads = v3 limited reads + the receipt");
  assert.equal(omittedRows(v2.prompt).find(item => item.id === c.fullText.root.id)?.reason, RECEIPT_IDENTITY_REASON);
});

test("(b) only an engine-observed local_mechanical v4-execution-receipt-* record is identity-listed at final_report; look-alikes stay read", async () => {
  const c = await v3Fixture(), receipt = c.receipt;
  const replaced = (altered: V4Artifact) => c.before.final_report.map(item => item.id === receipt.id ? altered : item);
  const variants: Array<[string, (item: V4Artifact) => void]> = [
    ["operator_supplied admission", item => { item.content.admission = "operator_supplied"; }],
    ["externally_supplied author", item => { item.author = "externally_supplied"; }],
    ["program evidence record schema", item => { rec(item.content.record).schemaVersion = "v4-program-evidence-record-v1"; }],
  ];
  for (const [label, edit] of variants) {
    const altered = structuredClone(receipt); edit(altered); rehash(altered);
    const selection = selectResearchContext(requestAt(c, "final_report", "v3", replaced(altered)));
    assert.equal(selection.identityOnly.has(receipt.id), false, `${label}: not identity-only`);
    assert(includesId(selection.artifacts, receipt.id), `${label}: read`);
  }
  // Any execution receipt schema generation matches the prefix rule.
  const later = structuredClone(receipt); rec(later.content.record).schemaVersion = "v4-execution-receipt-v2"; rehash(later);
  const selection = selectResearchContext(requestAt(c, "final_report", "v3", replaced(later)));
  assert.equal(selection.identityOnly.get(receipt.id)?.reason, EXECUTION_RECEIPT_IDENTITY_REASON, "v4-execution-receipt-v2 is identity-only");
  assert.equal(includesId(selection.artifacts, receipt.id), false);
  // The unchanged receipt at any earlier stage is never identity-only, whatever the binding.
  for (const stageId of ["program_execution", "computation_review", "evidence_synthesis", "journal_fit_review"] as const)
    for (const binding of ["v3", "v2", "none"] as const) assert.equal(selectResearchContext(requestAt(c, stageId, binding)).identityOnly.has(receipt.id), false, `${binding} at ${stageId}`);
});
