/** Creation-bound context economy closure: identity-only full-text literature and downstream receipt rows.
 * Pure synthetic receipts and in-memory artifacts only. No live paper, provider, filesystem or session store. */
import assert from "node:assert/strict";
import test from "node:test";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { manualResearchProtocol, researchContextArtifacts } from "../src/v4/manualResearchProtocol.js";
import { selectResearchContext, LITERATURE_IDENTITY_REASON, RECEIPT_IDENTITY_REASON } from "../src/v4/researchContext.js";
import { CONTEXT_ECONOMY_BINDING, IDENTITY_ONLY_LITERATURE_STAGES } from "../src/v4/contextEconomyPolicy.js";
import { evidenceTextRepresentation } from "../src/v4/evidenceTextRepresentation.js";
import { readResearchPromptSection } from "../src/v4/losslessPromptSections.js";
import { workspaceToolReceiptBinding } from "../src/v4/workspaceToolRequests.js";
import { CONTEXT_ADMISSION_BINDING } from "../src/v4/contextAdmissionPolicy.js";
import { CONTEXT_RECOVERY_BINDING } from "../src/v4/contextRecoveryPolicy.js";
import { FORWARD_RUNTIME_POLICY_BINDING } from "../src/v4/forwardRuntimePolicy.js";
import { FLOW_HARDENING_BINDING } from "../src/v4/flowHardeningPolicy.js";
import { CONTRIBUTION_EVIDENCE_POLICY_BINDING } from "../src/v4/contributionEvidencePolicy.js";
import type { V4Artifact, V4ProviderRequest } from "../src/v4/types.js";
import { fixture, engine, rehash, type Fixture } from "./helpers/v4FullTextResourceFixture.js";
import { researchFixtureArtifact, researchFixtureInitialArtifacts, researchFixtureRequest, providedResearchTestResult } from "./helpers/v4ResearchFixture.js";

const rec = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const bindings = { forwardRuntimePolicy: { ...FORWARD_RUNTIME_POLICY_BINDING }, flowHardeningPolicy: { ...FLOW_HARDENING_BINDING },
  contributionEvidencePolicy: { ...CONTRIBUTION_EVIDENCE_POLICY_BINDING }, contextAdmissionPolicy: { ...CONTEXT_ADMISSION_BINDING },
  contextRecoveryPolicy: { ...CONTEXT_RECOVERY_BINDING } };
/** Accepted-output order after Novelty Context Check; `before[stage]` is the complete closure a request at that stage receives. */
const STAGES = ["novelty_context_check", "idea_confirmation", "research_target_contract", "data_need_check", "data_contract", "data_auto_acquisition",
  "data_intake_validation", "derivation_plan", "derivation_execution", "derivation_review", "calculation_need_check", "evidence_synthesis", "manuscript_draft"] as const;
type Stage = typeof STAGES[number];
const RTC_ID = "research_target_contract:research_contract_bundle";

/** Same shape as v4FullTextReadingRecovery.test.ts directArtifacts: real engine_observed full-text literature_document records plus their root receipt. */
function directArtifacts(f: Fixture) {
  const result = f.storedOutcome.retrievalResult, pending = f.storedOutcome.pending;
  const binding = workspaceToolReceiptBinding(pending, "completed");
  const root = engine("external:direct-root", { schemaVersion: "v4-workspace-tool-receipt-v1", category: "supporting_document", accessLevel: "supporting_material",
    workspaceToolBinding: binding, retrievalResult: result }, pending.stageId);
  const docs = result.evidenceRecords.map((record, index) => engine(`external:direct-document-${index}`, { ...record, workspaceToolBinding: binding }, pending.stageId));
  f.session.artifacts = f.session.artifacts.filter(artifact => artifact.id !== f.root.id).concat(root, ...docs);
  return { root, docs };
}
async function closureFixture() {
  const f = await fixture({ contributionStage: "novelty_context_check", count: 2, textChars: 2_000 });
  const scientific = researchFixtureInitialArtifacts().slice(1);
  f.contract.content = providedResearchTestResult(researchFixtureRequest("idea_generation", [f.source, ...scientific])).artifacts[0].content; rehash(f.contract);
  const { root, docs } = directArtifacts(f);
  f.session.artifacts.push(...scientific);
  const complete: V4Artifact[] = [...f.session.artifacts], before = {} as Record<Stage, V4Artifact[]>;
  for (const step of STAGES) {
    before[step] = [...complete];
    const output = providedResearchTestResult(researchFixtureRequest(step, complete), { calculationRequired: false }).artifacts[0];
    complete.push(researchFixtureArtifact(output.kind, output.content, step));
  }
  return { f, root, docs, before, complete, sessionId: f.session.id };
}
type Closure = Awaited<ReturnType<typeof closureFixture>>;
function requestAt(c: Closure, stageId: Stage, bound = true, artifacts = c.before[stageId]): V4ProviderRequest {
  return { ...researchFixtureRequest(stageId, artifacts), ...bindings, ...(bound ? { contextEconomyPolicy: { ...CONTEXT_ECONOMY_BINDING } } : {}),
    sessionId: c.sessionId, manualProvider: fixedManualProvider("test-only-author") };
}
function omittedRows(prompt: string): Array<Record<string, unknown>> {
  const rows = readResearchPromptSection(prompt, "OMITTED_IDENTITIES_NOT_READ");
  assert(Array.isArray(rows)); return rows.map(rec);
}
const artifactPath = (sessionId: string, id: string) => `/api/v4/sessions/${encodeURIComponent(sessionId)}/artifacts/${encodeURIComponent(id)}`;

test("fixture sanity: the direct documents are real full-text literature_document records cited by the accepted Research Contract", async () => {
  const c = await closureFixture();
  assert.equal(c.docs.length, 2);
  for (const doc of c.docs) {
    const record = rec(doc.content.record);
    assert.equal(doc.author, "local_mechanical"); assert.equal(doc.content.admission, "engine_observed"); assert.equal(doc.stageId, "novelty_context_check");
    assert.equal(record.category, "literature_document"); assert.equal(record.accessLevel, "full_text"); assert.equal(typeof record.sourceIdentity, "string");
  }
  assert.equal(String(rec(rec(c.root.content.record).retrievalResult).receipt && rec(rec(rec(c.root.content.record).retrievalResult).receipt).schemaVersion).startsWith("v4-live-full-text-receipt-"), true);
  const contract = c.complete.find(item => item.id === RTC_ID)!;
  assert.equal(String(rec(rec(contract.content.targetNovelty).workComparisons && (rec(contract.content.targetNovelty).workComparisons as unknown[])[0]).evidenceArtifactId), c.docs[0].id);
  assert(IDENTITY_ONLY_LITERATURE_STAGES.includes("data_need_check")); assert(!IDENTITY_ONLY_LITERATURE_STAGES.includes("evidence_synthesis"));
});

test("data_need_check: bound request identity-lists the Novelty full-text documents and root receipt instead of reading them", async () => {
  const c = await closureFixture(), request = requestAt(c, "data_need_check");
  const before = structuredClone(request.artifacts), prepared = manualResearchProtocol.prepare(request);
  for (const item of [c.root, ...c.docs]) assert(!prepared.readArtifactIds.includes(item.id), `${item.id} must not be read at data_need_check`);
  assert(prepared.readArtifactIds.includes(RTC_ID));
  const selection = selectResearchContext(request);
  assert.deepEqual(selection.artifacts.map(item => item.id), prepared.readArtifactIds);
  for (const doc of c.docs) assert.equal(selection.identityOnly.get(doc.id)?.reason, LITERATURE_IDENTITY_REASON);
  assert.equal(selection.identityOnly.get(c.root.id)?.reason, RECEIPT_IDENTITY_REASON);
  assert(selection.identityOnly.get(c.docs[0].id)!.citedBy.includes(RTC_ID), "workComparisons citation is recorded on the identity row, not restored");
  assert(!selection.artifacts.some(item => item.id === c.docs[0].id));
  const rows = omittedRows(prepared.prompt);
  for (const doc of c.docs) {
    const row = rows.find(item => item.id === doc.id)!, record = rec(doc.content.record);
    assert(row, `OMITTED row for ${doc.id}`);
    assert.match(String(row.reason), /identity_only_by_context_economy_policy/);
    assert.equal(row.sourceIdentity, record.sourceIdentity); assert.equal(row.sourceUrl, record.sourceUrl); assert.equal(row.accessLevel, "full_text");
    assert.equal(row.textSha256, record.textSha256); assert.equal(row.textBytes, record.textBytes);
    assert.equal(row.immutableArtifactPath, artifactPath(c.sessionId, doc.id)); assert.equal(row.sha256, doc.sha256);
    assert.equal(row.priorRead, undefined, "identity rows never claim a prior read");
  }
  assert.deepEqual(rows.find(item => item.id === c.docs[0].id)!.citedBy, selection.identityOnly.get(c.docs[0].id)!.citedBy);
  const rootRow = rows.find(item => item.id === c.root.id)!;
  assert.match(String(rootRow.reason), /retrieval_receipt_outside_requesting_stage/); assert.equal(rootRow.immutableArtifactPath, artifactPath(c.sessionId, c.root.id));
  const economy = rec(prepared.responseTemplate.contextEconomy), templateRows = (economy.identityOnly as Array<Record<string, unknown>>) ?? [];
  assert.deepEqual(templateRows.map(row => row.id).sort(), [c.root.id, ...c.docs.map(doc => doc.id)].sort());
  assert.deepEqual(request.artifacts, before);
});

test("data_need_check regression: the same request without the binding reads the documents and root receipt in full", async () => {
  const c = await closureFixture(), unbound = requestAt(c, "data_need_check", false), bound = requestAt(c, "data_need_check");
  const prepared = manualResearchProtocol.prepare(unbound);
  for (const item of [c.root, ...c.docs]) assert(prepared.readArtifactIds.includes(item.id), `${item.id} is read without the binding`);
  const selection = selectResearchContext(unbound);
  assert.equal(selection.identityOnly.size, 0);
  const rows = omittedRows(prepared.prompt);
  for (const item of [c.root, ...c.docs]) assert.equal(rows.find(row => row.id === item.id), undefined);
  assert(manualResearchProtocol.prepare(bound).inputBytes < prepared.inputBytes, "identity rows shrink the complete input");
  assert.throws(() => selectResearchContext({ ...bound, contextEconomyPolicy: { ...CONTEXT_ECONOMY_BINDING, sha256: "0".repeat(64) } }), /no implicit migration/);
});

test("inline stages keep the documents read; the root receipt is read only at Novelty Context Check itself", async () => {
  const c = await closureFixture();
  const ncc = requestAt(c, "novelty_context_check"), nccSelection = selectResearchContext(ncc);
  assert(nccSelection.artifacts.some(item => item.id === c.root.id), "root receipt is read at its requesting stage");
  for (const doc of c.docs) assert(nccSelection.artifacts.some(item => item.id === doc.id));
  assert.equal(nccSelection.identityOnly.size, 0);
  for (const stageId of ["idea_confirmation", "research_target_contract", "evidence_synthesis", "manuscript_draft"] as const) {
    const request = requestAt(c, stageId), prepared = manualResearchProtocol.prepare(request), selection = selectResearchContext(request);
    for (const doc of c.docs) {
      assert(prepared.readArtifactIds.includes(doc.id), `${doc.id} is read at ${stageId}`);
      assert.equal(selection.identityOnly.has(doc.id), false);
    }
    assert(!prepared.readArtifactIds.includes(c.root.id), `root receipt is identity-only at ${stageId}`);
    assert.equal(selection.identityOnly.get(c.root.id)?.reason, RECEIPT_IDENTITY_REASON);
    const rootRow = omittedRows(prepared.prompt).find(row => row.id === c.root.id)!;
    assert(rootRow, `OMITTED row for the root at ${stageId}`);
    assert.match(String(rootRow.reason), /retrieval_receipt_outside_requesting_stage/);
    assert.equal(rootRow.immutableArtifactPath, artifactPath(c.sessionId, c.root.id));
    if (["evidence_synthesis", "manuscript_draft"].includes(stageId)) assert(prepared.readArtifactIds.includes(RTC_ID));
  }
});

test("all twelve identity-only stages reachable here identity-list every pre-Data-Need full-text document", async () => {
  const c = await closureFixture();
  for (const stageId of STAGES.filter(stage => IDENTITY_ONLY_LITERATURE_STAGES.includes(stage))) {
    const selection = selectResearchContext(requestAt(c, stageId));
    for (const doc of c.docs) assert.equal(selection.identityOnly.get(doc.id)?.reason, LITERATURE_IDENTITY_REASON, `${doc.id} at ${stageId}`);
    assert.equal(selection.identityOnly.get(c.root.id)?.reason, RECEIPT_IDENTITY_REASON, `root at ${stageId}`);
  }
});

test("contract exception: an accepted Data Contract naming a document's sourceIdentity keeps only that document inline at acquisition", async () => {
  const c = await closureFixture();
  const identity = String(rec(c.docs[0].content.record).sourceIdentity);
  const artifacts = c.before.data_auto_acquisition.map(item => item.id === "data_contract:data_contract"
    ? researchFixtureArtifact("data_contract", { ...item.content, requirements: [{ dataNeedId: "D1", sourceIdentity: identity, requiredAccess: "full_text" }] }, "data_contract") : item);
  const request = requestAt(c, "data_auto_acquisition", true, artifacts), selection = selectResearchContext(request);
  assert(selection.artifacts.some(item => item.id === c.docs[0].id), "contracted source is supplied complete");
  assert.equal(selection.identityOnly.has(c.docs[0].id), false);
  assert.equal(selection.identityOnly.get(c.docs[1].id)?.reason, LITERATURE_IDENTITY_REASON);
  assert(!selection.artifacts.some(item => item.id === c.docs[1].id));
  const prepared = manualResearchProtocol.prepare(request);
  assert(prepared.readArtifactIds.includes(c.docs[0].id)); assert(!prepared.readArtifactIds.includes(c.docs[1].id));
  assert.equal(omittedRows(prepared.prompt).find(row => row.id === c.docs[0].id), undefined);
  assert.match(String(omittedRows(prepared.prompt).find(row => row.id === c.docs[1].id)!.reason), /identity_only_by_context_economy_policy/);
  // The unmodified empty contract keeps both documents identity-only at the same stage.
  const plain = selectResearchContext(requestAt(c, "data_auto_acquisition"));
  for (const doc of c.docs) assert.equal(plain.identityOnly.get(doc.id)?.reason, LITERATURE_IDENTITY_REASON);
});

test("derivation_review: the prompt's decoded authority section equals the text representation of the selected closure", async () => {
  const c = await closureFixture(), request = requestAt(c, "derivation_review"), prepared = manualResearchProtocol.prepare(request);
  const closure = researchContextArtifacts(request);
  assert(!closure.some(item => item.author === "user_seed"), "no source-seed text enters this closure");
  for (const doc of c.docs) assert(!closure.some(item => item.id === doc.id));
  assert.deepEqual(closure.map(item => item.id), prepared.readArtifactIds);
  const decoded = readResearchPromptSection(prepared.prompt, "AUTHORITY_JSON_WITH_DECLARED_EVIDENCE_REPRESENTATIONS");
  assert.deepEqual(decoded, closure.map(item => evidenceTextRepresentation(item, false, request)));
  assert.deepEqual(selectResearchContext(request).artifacts, closure);
  const manifest = readResearchPromptSection(prepared.prompt, "READ_MANIFEST") as Array<Record<string, unknown>>;
  assert.deepEqual(manifest.map(row => row.id), prepared.readArtifactIds);
  for (const doc of c.docs) assert.equal(manifest.find(row => row.id === doc.id), undefined);
});

test("data_contract: citing an identity-only document in evidenceIds is rejected as not supplied in this exact request", async () => {
  const c = await closureFixture(), request = requestAt(c, "data_contract"), prepared = manualResearchProtocol.prepare(request);
  const bound: V4ProviderRequest = { ...request, preparedInput: prepared };
  assert(!prepared.readArtifactIds.includes(c.docs[1].id));
  const clean = providedResearchTestResult(bound);
  assert(clean.decision.readArtifactIds.every(id => prepared.readArtifactIds.includes(id)));
  const cleanIssues = manualResearchProtocol.validate(clean, bound);
  assert(!cleanIssues.some(issue => /was not supplied in this exact request/.test(issue)), JSON.stringify(cleanIssues));
  const citing = structuredClone(clean);
  citing.decision.evidenceIds = [...citing.decision.evidenceIds, c.docs[1].id];
  assert(manualResearchProtocol.validate(citing, bound).includes(`Artifact ${c.docs[1].id} was not supplied in this exact request.`));
  const reading = structuredClone(clean);
  reading.decision.readArtifactIds = [...reading.decision.readArtifactIds, c.docs[0].id];
  assert(manualResearchProtocol.validate(reading, bound).includes(`Artifact ${c.docs[0].id} was not supplied in this exact request.`));
});

test("the CONTEXT ECONOMY instruction appears only in bound requests", async () => {
  const c = await closureFixture();
  const sentence = /(^|\n)CONTEXT ECONOMY: three kinds of earlier evidence are identity-listed at this stage instead of being read: \(1\) literature documents \(full text, abstract or metadata\) admitted before Data Need Check[^\n]*Identity rows appear in OMITTED_IDENTITIES_NOT_READ and, with reason[^\n]*RESPONSE_STRUCTURE\.contextEconomy\.identityOnly/;
  assert.match(manualResearchProtocol.prepare(requestAt(c, "data_need_check")).prompt, sentence);
  assert.match(manualResearchProtocol.prepare(requestAt(c, "evidence_synthesis")).prompt, sentence);
  assert.doesNotMatch(manualResearchProtocol.prepare(requestAt(c, "data_need_check", false)).prompt, /CONTEXT ECONOMY:/);
  assert.doesNotMatch(manualResearchProtocol.prepare(requestAt(c, "evidence_synthesis", false)).prompt, /CONTEXT ECONOMY:/);
});

test("the manual research protocol definition pin is unchanged by the context economy", () => {
  assert.equal(manualResearchProtocol.definitionSha256, "92457a4d5f8a6eb54591920de03f72e214cc79cb124cd19845c3dac5d0256755");
});
