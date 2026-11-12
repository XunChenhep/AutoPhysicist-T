/** Pure synthetic direct acquisitions only: no external HTTP, model or live session. */
import assert from "node:assert/strict";
import test from "node:test";
import { DATA_SUPPLY_BINDING, LEGACY_DATA_SUPPLY_BINDING } from "../src/v4/dataSupplyPolicy.js";
import { PROVIDER_INPUT_ADMISSION_BINDING } from "../src/v4/providerInputAdmission.js";
import { createDataSupplyResourceRecords, validatedDataSupplyResources } from "../src/v4/dataSupplyResources.js";
import { validatedFullTextResources, readResourceFiles } from "../src/v4/fullTextResources.js";
import { FULL_TEXT_READING_KIND, FullTextReadingPlanError, materializeFullTextReading, prepareFullTextReading, validatedReadingNotes } from "../src/v4/fullTextReading.js";
import { selectResearchContext } from "../src/v4/researchContext.js";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { acquisitionHash } from "../src/v4/acquisitionHttp.js";
import { workspaceToolReceiptBinding } from "../src/v4/workspaceToolRequests.js";
import { validateResearchStageContent } from "../src/v4/scientificValidation.js";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { buildForkedSession } from "../src/v4/forkedCheckpoint.js";
import { V4_STAGE_IDS, stageContract } from "../src/v4/contract.js";
import { FORWARD_RUNTIME_POLICY_BINDING } from "../src/v4/forwardRuntimePolicy.js";
import { MANUAL_RESEARCH_LIMITS } from "../src/v4/manualResearchPolicy.js";
import type { V4Artifact, V4ProviderRequest } from "../src/v4/types.js";
import { fixture, append, engine, hash, rehash, rec, tex } from "./helpers/v4FullTextResourceFixture.js";

async function directFixture(novelty = false) {
  const f = await fixture(novelty ? { contributionStage: "novelty_context_check" } : {});
  const pending = f.storedOutcome.pending, binding = workspaceToolReceiptBinding(pending, "completed");
  const root = engine(f.root.id, { schemaVersion: "v4-workspace-tool-receipt-v1", category: "supporting_document", accessLevel: "supporting_material",
    workspaceToolBinding: binding, retrievalResult: structuredClone(f.storedOutcome.retrievalResult) }, pending.stageId);
  f.session.artifacts.splice(f.session.artifacts.indexOf(f.root), 1, root); f.root = root;
  const originals = f.storedOutcome.retrievalResult.evidenceRecords.map((record, index) => engine(`external:original-${index}`, { ...record, workspaceToolBinding: binding }, pending.stageId));
  f.session.artifacts.push(...originals);
  const ids = [root.id, ...originals.map(item => item.id)];
  f.session.attempts[0].workspaceToolCompletion = { outcome: "completed", receiptArtifactIds: ids, completedAt: 1,
    payloadSha256: hash({ attemptId: pending.attemptId, responseSha256: pending.responseSha256, receiptArtifactIds: ids, outcome: "completed" }) };
  if (novelty) {
    const contract: V4Artifact = { ...f.contract, id: "data_contract:data_contract", stageId: "data_contract", kind: "data_contract",
      content: { requirements: originals.map((source, index) => ({ dataNeedId: `D${index + 1}`, sourceIdentity: rec(source.content.record).sourceUrl, requiredAccess: "full_text" })) } };
    rehash(contract); f.contract = contract; f.session.artifacts.push(contract);
    f.session.stages.data_contract = { status: "accepted", acceptedArtifactIds: [contract.id] } as typeof f.session.stages.data_contract;
  }
  f.session.stageId = "data_auto_acquisition";
  f.session.stageProtocolId = "manual-research-v1"; f.session.manualProvider = fixedManualProvider("synthetic-data-supply");
  f.session.dataSupplyPolicy = { ...DATA_SUPPLY_BINDING };
  return { ...f, originals };
}
function admit(f: Awaited<ReturnType<typeof directFixture>>) {
  const groups = createDataSupplyResourceRecords(f.session);
  const artifacts = groups.flatMap(group => [group.index, ...group.resources]).map(item => append(f, item));
  return { groups, artifacts, resources: validatedFullTextResources(f.session.artifacts) };
}
function request(f: Awaited<ReturnType<typeof directFixture>>, stageId = "data_auto_acquisition"): V4ProviderRequest {
  for (const kind of ["research_contract_bundle", "data_need_check", ...(stageId === "data_intake_validation" ? ["data_auto_acquisition"] : [])]) {
    if (f.session.artifacts.some(item => item.kind === kind)) continue;
    const authority: V4Artifact = { id: `${kind}:${kind}`, kind, stageId: kind, author: "externally_supplied", content: { summary: "Synthetic authority only." }, sha256: "" };
    rehash(authority); f.session.artifacts.push(authority);
  }
  return { stageProtocolId: "manual-research-v1", sessionId: f.session.id, attemptId: "data-reading-test", stageId, kind: "author",
    manualProvider: f.session.manualProvider, modelId: "synthetic-data-supply", inputFingerprint: "d".repeat(64),
    dataSupplyPolicy: { ...DATA_SUPPLY_BINDING }, providerInputAdmissionPolicy: { ...PROVIDER_INPUT_ADMISSION_BINDING },
    subject: { kind: "research_target", artifactId: "research_contract_bundle:research_contract_bundle" }, artifacts: f.session.artifacts,
    requiredArtifactKinds: [stageId], repairIssues: [], signal: new AbortController().signal,
    remainingReadingBudget: { requests: 4, artifactAccess: 2 } };
}

for (const novelty of [false, true]) test(`Data supply binds ${novelty ? "prior Novelty" : "new Data"} direct full text without changing originals, reading or budgets`, async () => {
  const f = await directFixture(novelty), before = structuredClone(f.session), calls = f.calls();
  const expected = createDataSupplyResourceRecords(f.session);
  assert.deepEqual(createDataSupplyResourceRecords(f.session), expected); assert.deepEqual(f.session, before);
  const { groups, resources } = admit(f); assert.equal(groups.length, 1); assert.equal(resources.length, 2);
  assert.equal(f.calls(), calls); assert.deepEqual(f.session.artifacts.slice(0, before.artifacts.length), before.artifacts);
  assert.deepEqual(f.session.attempts, before.attempts); assert.deepEqual(f.session.stages, before.stages);
  assert.equal(validatedReadingNotes(f.session.artifacts).length, 0);
  for (const [index, resource] of resources.entries()) {
    assert.equal(resource.record.readingStatus, "available_not_read"); assert.equal(resource.record.text, undefined);
    assert.equal(resource.record.resourceBinding.sourceArtifactId, f.originals[index].id);
    assert.equal(resource.record.resourceBinding.sourceArtifactSha256, f.originals[index].sha256);
    assert.equal(resource.record.resourceBinding.contractArtifactSha256, f.contract.sha256);
    assert.deepEqual(resource.record.resourceBinding.dataNeedIds, [`D${index + 1}`]);
    assert.deepEqual(readResourceFiles(resource), JSON.parse(String(rec(f.originals[index].content.record).text)).files);
    assert(!JSON.stringify(resource.record).includes(tex));
  }
  assert.equal(rec(f.root.content.record).unadmittedRetrieval, undefined);
});

test("provider-enforced Acquisition supplies complete descriptors and keeps directly cited originals identity-only", async () => {
  const f = await directFixture(true), { resources } = admit(f), req = request(f);
  const authority = req.artifacts.find(item => item.kind === "research_contract_bundle")!;
  authority.content.evidenceIds = [f.originals[0].id]; rehash(authority);
  const selected = selectResearchContext(req);
  for (const original of [f.root, ...f.originals]) {
    assert(!selected.artifacts.some(item => item.id === original.id)); assert(selected.identityOnly.has(original.id));
  }
  for (const resource of resources) assert(selected.artifacts.some(item => item.id === resource.artifact.id));
  assert(selected.identityOnly.get(f.originals[0].id)!.citedBy.includes(authority.id));
  assert.equal(prepareFullTextReading(req, 1000), null, "Acquisition does not claim or schedule scientific paper reading.");
  delete req.dataSupplyPolicy;
  assert(selectResearchContext(req).artifacts.some(item => item.id === f.originals[0].id), "Absence preserves the historical full original representation.");
});

test("legacy Intake reads every complete original file and only exact recorded notes complete reading", async () => {
  const f = await directFixture(); f.session.dataSupplyPolicy = { ...LEGACY_DATA_SUPPLY_BINDING };
  const { resources } = admit(f), req = request(f, "data_intake_validation"); req.dataSupplyPolicy = { ...LEGACY_DATA_SUPPLY_BINDING };
  const originalState = structuredClone(f.session.artifacts), prepared = prepareFullTextReading(req, 1000); assert(prepared);
  for (const resource of resources) for (const file of resource.files) assert(prepared.prompt.includes(JSON.stringify(file.text)));
  assert(!prepared.readArtifactIds.includes(f.root.id));
  req.preparedInput = { ...prepared, protocolId: "manual-research-v1", protocolSha256: "a".repeat(64), promptSha256: acquisitionHash(prepared.prompt),
    inputBytes: Buffer.byteLength(prepared.prompt), inputTokenUpperBound: Buffer.byteLength(prepared.prompt), ...req.manualProvider!, estimateKind: "utf8_byte_upper_bound" };
  const answer = { schemaVersion: "v4-full-text-reading-result-v1", batchId: prepared.responseTemplate.batchId, inputFingerprint: req.inputFingerprint,
    notes: prepared.responseTemplate.resources.map(identity => {
      const resource = resources.find(item => item.artifact.id === identity.resourceArtifactId)!;
      return { resourceArtifactId: resource.artifact.id, coverage: identity.files, status: "read_with_limitations", comparison: "Synthetic comparison; no scientific conclusion.",
        unitsAndConventions: "Synthetic conventions.", limitations: ["Synthetic original files."], evidenceQuotes: [{ fileName: resource.files[0].fileName, text: resource.files[0].text }] };
    }) };
  const partial = structuredClone(answer); partial.notes[0].coverage.pop();
  assert.throws(() => materializeFullTextReading(JSON.stringify(partial), req), /coverage/);
  assert.equal(validatedReadingNotes(req.artifacts).length, 0);
  const result = materializeFullTextReading(JSON.stringify(answer), req); assert(result);
  req.artifacts.push({ ...result, kind: FULL_TEXT_READING_KIND, stageId: req.stageId, author: "externally_supplied", sha256: hash(result.content) });
  assert.equal(validatedReadingNotes(req.artifacts).length, 2); assert.equal(prepareFullTextReading(req, 1000), null);
  assert.deepEqual(req.artifacts.slice(0, originalState.length), originalState);
});

test("old or already-frozen sessions never receive supply records implicitly", async () => {
  const f = await directFixture(); delete f.session.dataSupplyPolicy;
  assert.deepEqual(createDataSupplyResourceRecords(f.session), []);
  f.session.dataSupplyPolicy = { ...DATA_SUPPLY_BINDING }; f.session.activeAttemptId = "already-frozen";
  assert.deepEqual(createDataSupplyResourceRecords(f.session), []);
});

test("Data Intake with insufficient original call budget stops preparation without a limited scientific judgment", async () => {
  const f = await directFixture(); admit(f); const req = request(f, "data_intake_validation");
  req.remainingReadingBudget = { requests: 1, artifactAccess: 0 };
  const before = structuredClone(req.artifacts);
  assert.throws(() => manualResearchProtocol.prepare(req), error => error instanceof FullTextReadingPlanError && error.code === "call_budget");
  assert.deepEqual(req.artifacts, before); assert.equal(req.preparedInput, undefined);
  assert.deepEqual(req.remainingReadingBudget, { requests: 1, artifactAccess: 0 });
});

test("Acquisition accepts honestly read descriptors, rejects empty or unread direct evidence, and Intake rejects availability alone", async () => {
  const f = await directFixture(), { resources } = admit(f), req = request(f, "data_intake_validation");
  const need = req.artifacts.find(item => item.kind === "data_need_check")!;
  need.content.inputs = resources.map((_item, index) => ({ id: `D${index + 1}` })); rehash(need);
  const readArtifactIds = selectResearchContext(req).artifacts.map(item => item.id), context = { artifacts: req.artifacts, readArtifactIds };
  const common = { summary: "Synthetic validation only.", limitations: ["No scientific conclusion."], scopeChanges: [] };
  const acquisition = { ...common, acquisitions: resources.map((resource, index) => ({ dataNeedId: `D${index + 1}`, status: "supplied",
    evidenceArtifactIds: [resource.artifact.id], sourceIdentity: rec((f.contract.content.requirements as unknown[])[index]).sourceIdentity,
    accessLevel: "full_text", reason: "The complete acquisition descriptor was actually read; paper reading remains pending." })) };
  assert.deepEqual(validateResearchStageContent("data_auto_acquisition", acquisition, context), []);
  const empty = structuredClone(acquisition); empty.acquisitions[0].evidenceArtifactIds = [];
  assert.match(validateResearchStageContent("data_auto_acquisition", empty, context).join(" "), /needs actual artifacts/);
  const unread = structuredClone(acquisition); unread.acquisitions[0].evidenceArtifactIds = [f.originals[0].id];
  assert.match(validateResearchStageContent("data_auto_acquisition", unread, context).join(" "), /not supplied as a complete current input/);
  const intake = { ...common, status: "usable", validations: resources.map((resource, index) => ({ dataNeedId: `D${index + 1}`, status: "usable",
    evidenceArtifactIds: [resource.artifact.id], checks: [{ id: `check-${index}`, subjectId: `D${index + 1}`, status: "passed",
      method: "Synthetic binding check.", finding: "Availability only.", evidenceIds: [resource.artifact.id] }],
    unitsAndNormalization: "Synthetic conventions.", uncertaintyAssessment: "No numeric data.", independenceAssessment: "No fit/holdout data.",
    independenceStatus: "not_applicable", usableSelectors: ["/sourceIdentity"], reason: "Synthetic availability claim." })) };
  assert.match(validateResearchStageContent("data_intake_validation", intake, context).join(" "), /availability alone is not reading/);
});

for (const mutation of ["original", "receipt", "contract", "policy", "descriptor", "partial", "operator", "version"] as const)
  test(`Data supply fails closed for changed ${mutation}`, async () => {
    const f = await directFixture(), { resources } = admit(f);
    if (mutation === "original") { rec(f.originals[0].content.record).text = "changed"; rehash(f.originals[0]); }
    if (mutation === "receipt") { rec(f.root.content.record).extra = "changed"; rehash(f.root); }
    if (mutation === "contract") { f.contract.content.extra = "changed"; rehash(f.contract); }
    if (mutation === "policy") { rec(f.policy.content.record).enabled = false; rehash(f.policy); }
    if (mutation === "descriptor") { rec(resources[0].artifact.content.record).text = "forged original"; rehash(resources[0].artifact); }
    if (mutation === "partial") f.session.artifacts = f.session.artifacts.filter(item => item.id !== resources[0].artifact.id);
    if (mutation === "operator") { resources[0].artifact.content.admission = "operator_supplied"; rehash(resources[0].artifact); }
    if (mutation === "version") { rec(rec(resources[0].artifact.content.record).resourceBinding).resolvedId = "2501.00001v99"; rehash(resources[0].artifact); }
    assert.deepEqual(validatedDataSupplyResources(f.session.artifacts), []);
  });

test("descriptor creation rejects missing or altered historical completion and never rereads or reacquires", async () => {
  const f = await directFixture(true), before = f.calls();
  delete f.session.attempts[0].workspaceToolCompletion;
  assert.throws(() => createDataSupplyResourceRecords(f.session), /exact immutable/); assert.equal(f.calls(), before);
});

async function forkFixture() {
  const f = await directFixture(true), source = f.session, last = V4_STAGE_IDS.indexOf("data_contract");
  Object.assign(source, { revision: 7, createdAt: 1, lastObservedAt: 9, deadlineAt: 10000, totalRequests: 1,
    commands: [], activeAttemptId: null, activeCommandKey: null, terminal: null, limits: { ...MANUAL_RESEARCH_LIMITS },
    forwardRuntimePolicy: { ...FORWARD_RUNTIME_POLICY_BINDING }, providerInputAdmissionPolicy: { ...PROVIDER_INPUT_ADMISSION_BINDING } });
  for (const [index, stageId] of V4_STAGE_IDS.entries()) {
    if (index <= last) for (const kind of stageContract(stageId).requiredArtifactKinds) {
      if (source.artifacts.some(item => item.id === `${stageId}:${kind}`)) continue;
      const artifact: V4Artifact = { id: `${stageId}:${kind}`, stageId, kind, author: "externally_supplied", sha256: "", content: { synthetic: "Official fork prefix-shape fixture only." } };
      rehash(artifact); source.artifacts.push(artifact);
    }
    source.stages[stageId] = { status: index <= last ? "accepted" : "not_started", requests: 0, startedAt: null, reason: null,
      calls: { author: 0, scientific_repair: 0, format_repair: 0, transport_retry: 0, artifact_access: 0, continuation: 0 },
      acceptedArtifactIds: source.artifacts.filter(item => item.stageId === stageId).map(item => item.id) };
  }
  const before = structuredClone(source);
  const fork = buildForkedSession(source, { expectedRevision: source.revision, fromStageId: "data_contract", requestId: "explicit-synthetic-fork" }, 10);
  assert.deepEqual(source, before); assert.deepEqual(fork.attempts, []);
  return { ...f, source, session: fork };
}

test("official checkpoint fork reuses exact inherited completed originals despite its empty new attempt history", async () => {
  const f = await forkFixture(), before = structuredClone(f.session), { resources } = admit(f);
  assert.equal(resources.length, 2); assert.deepEqual(f.session.attempts, []);
  assert.deepEqual(f.session.artifacts.slice(0, before.artifacts.length), before.artifacts);
  for (const resource of resources) {
    const inherited = rec(resource.record.resourceBinding.inheritedFrom);
    assert.equal(inherited.sourceSessionId, f.source.id); assert.equal(inherited.sourceRevision, f.source.revision);
    assert.equal(inherited.originArtifactId, "forked-checkpoint:origin");
    assert.equal(inherited.sourceSnapshotSha256, f.session.forkedFrom!.sourceSnapshotSha256);
    assert.deepEqual(resource.files, JSON.parse(String(rec(f.originals[resource.record.resourceBinding.libraryPosition].content.record).text)).files);
  }
});

for (const mutation of ["unlisted-root", "unlisted-source", "foreign-lineage", "operator-origin", "changed-origin-hash", "current-attempt-conflict"] as const)
  test(`forked source supply rejects ${mutation}`, async () => {
    const f = await forkFixture(), origin = f.session.artifacts.find(item => item.id === "forked-checkpoint:origin")!;
    if (mutation === "unlisted-root" || mutation === "unlisted-source") {
      const removed = mutation === "unlisted-root" ? f.root.id : f.originals[0].id;
      f.session.forkedFrom!.inheritedArtifacts = f.session.forkedFrom!.inheritedArtifacts.filter(item => item.id !== removed);
      origin.content = structuredClone(f.session.forkedFrom!) as unknown as Record<string, unknown>; rehash(origin);
    }
    if (mutation === "foreign-lineage") f.session.forkedFrom!.sourceSessionId = "unrelated-session";
    if (mutation === "operator-origin") origin.author = "externally_supplied";
    if (mutation === "changed-origin-hash") origin.sha256 = "f".repeat(64);
    if (mutation === "current-attempt-conflict") { f.session.attempts.push(structuredClone(f.source.attempts[0])); delete f.session.attempts[0].workspaceToolCompletion; }
    assert.throws(() => createDataSupplyResourceRecords(f.session), /exact immutable/);
  });

test("fork provenance remains mandatory after descriptor admission", async () => {
  const f = await forkFixture(); admit(f);
  f.session.artifacts = f.session.artifacts.filter(item => item.id !== "forked-checkpoint:origin");
  assert.deepEqual(validatedFullTextResources(f.session.artifacts), []);
});

test("nested official forks retain historical supply descriptors byte-for-byte through exact nested origin provenance", async () => {
  const f = await forkFixture(), rootBefore = structuredClone(f.source), { resources } = admit(f);
  const first = f.session, acquisition: V4Artifact = { id: "data_auto_acquisition:data_auto_acquisition", stageId: "data_auto_acquisition",
    kind: "data_auto_acquisition", author: "externally_supplied", content: { synthetic: "Accepted synthetic acquisition only." }, sha256: "" };
  rehash(acquisition); first.artifacts.push(acquisition);
  first.stages.data_auto_acquisition.status = "accepted"; first.stages.data_auto_acquisition.acceptedArtifactIds = [acquisition.id];
  first.stageId = "data_intake_validation";
  const firstBefore = structuredClone(first), input = { expectedRevision: first.revision, fromStageId: "data_auto_acquisition", requestId: "supply-nested-fork" };
  const second = buildForkedSession(first, input, 11, [f.source]);
  const third = buildForkedSession(second, { ...input, requestId: "supply-third-fork" }, 12, [first, f.source]);
  for (const fork of [second, third]) {
    assert.equal(fork.artifacts.filter(item => item.kind === "forked_checkpoint_record").length, 1);
    assert.deepEqual(validatedFullTextResources(fork.artifacts), resources);
    for (const resource of resources) assert.deepEqual(fork.artifacts.find(item => item.id === resource.artifact.id), resource.artifact);
    assert.deepEqual(fork.attempts, []); assert.equal(fork.totalRequests, 0);
  }
  assert.deepEqual(first, firstBefore); assert.deepEqual(f.source, rootBefore);
  for (const mutation of ["missing-origin", "hash", "owner", "inventory", "cycle", "intermediate-request", "intermediate-stage"] as const) {
    const copy = structuredClone(second), origin = copy.artifacts.find(item => item.id === "forked-checkpoint:origin")!;
    const nested = rec(origin.content.sourceOrigin);
    if (mutation === "missing-origin") delete origin.content.sourceOrigin;
    if (mutation === "hash") nested.sha256 = "0".repeat(64);
    if (mutation === "owner") origin.content.sourceSessionId = "unrelated-session";
    if (mutation === "inventory") origin.content.inheritedArtifacts = [];
    if (mutation === "cycle") { rec(nested.content).sourceSessionId = first.id; nested.sha256 = hash(nested.content); }
    if (mutation === "intermediate-request") delete origin.content.requestIdSha256;
    if (mutation === "intermediate-stage") origin.content.startStageId = "literature_survey";
    rehash(origin);
    assert.deepEqual(validatedFullTextResources(copy.artifacts), [], mutation);
  }
});
