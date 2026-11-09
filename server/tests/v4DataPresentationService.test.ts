/** Display receipt integrity only; compiler output and science are synthetic. */
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { DATA_PRESENTATION_STAGES, dataPresentationContentHash, dataPresentationContext } from "../src/v4/dataPresentationContext.js";
import { V4PresentationService, V4_DATA_PRESENTATION_RENDERER_VERSION, V4_GENERIC_RESEARCH_PRESENTATION_RENDERER_VERSION,
  V4_PRESENTATION_RENDERER_VERSION, type V4PresentationReceipt } from "../src/v4/presentation.js";
import { dataReaderFixture, sha } from "./helpers/v4DataReaderFixture.js";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { V4_STAGE_IDS, stageContract } from "../src/v4/contract.js";
import { buildForkedSession } from "../src/v4/forkedCheckpoint.js";
import { FORWARD_RUNTIME_POLICY_BINDING } from "../src/v4/forwardRuntimePolicy.js";
import { MANUAL_RESEARCH_LIMITS } from "../src/v4/manualResearchPolicy.js";
import { researchFixtureArtifact } from "./helpers/v4ResearchFixture.js";

const fakePdf = Buffer.from(`%PDF-1.7\nSYNTHETIC DISPLAY RECEIPT TEST ${" ".repeat(600)}\n%%EOF\n`);
async function fixture(t: TestContext, stage = "data_need_check", science?: Record<string, unknown>, extraAuthor: Record<string, unknown> = {}) {
  const f = dataReaderFixture(stage, science, extraAuthor), root = await fs.mkdtemp(path.join(os.tmpdir(), "v4-data-presentation-"));
  const sessions = new Map([[f.session.id, f.session]]);
  let compiles = 0;
  const services: V4PresentationService[] = [];
  const make = () => {
    const service = new V4PresentationService({ rootPath: root, readSession: async id => structuredClone(sessions.get(id) ?? null),
      compiler: async () => { compiles++; return { pdf: fakePdf, log: "Synthetic compiler output; no TeX process or scientific call." }; } });
    services.push(service); return service;
  };
  t.after(async () => { services.forEach(service => service.dispose());
    assert.equal(path.dirname(path.resolve(root)), path.resolve(os.tmpdir())); assert.match(path.basename(root), /^v4-data-presentation-/);
    await fs.rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }); });
  const directory = (receipt: V4PresentationReceipt) => path.join(root, receipt.sessionId, receipt.stageId, receipt.authoritySha256, receipt.rendererVersion, receipt.attemptId);
  return { ...f, root, sessions, service: make(), make, directory, compiles: () => compiles };
}

async function inheritedFixture(t: TestContext) {
  const f = await fixture(t), source = f.session, contract = dataReaderFixture("data_contract");
  contract.session.attempts[0].id = "synthetic-contract-attempt";
  source.artifacts.push(contract.artifact); source.attempts.push(contract.session.attempts[0]);
  Object.assign(source, { revision: 105, createdAt: 1, lastObservedAt: 1, totalRequests: 16, status: "paused", stageId: "data_auto_acquisition",
    forwardRuntimePolicy: { ...FORWARD_RUNTIME_POLICY_BINDING }, manualProvider: fixedManualProvider("synthetic-display-author"),
    limits: { ...MANUAL_RESEARCH_LIMITS }, commands: [], activeAttemptId: null, activeCommandKey: null });
  const checkpoint = V4_STAGE_IDS.indexOf("data_contract");
  for (const [index, id] of V4_STAGE_IDS.entries()) {
    if (index <= checkpoint) for (const kind of stageContract(id).requiredArtifactKinds)
      if (!source.artifacts.some(item => item.id === `${id}:${kind}`)) source.artifacts.push(researchFixtureArtifact(kind, { synthetic: true }, id));
    source.stages[id] = { status: index <= checkpoint ? "accepted" : "not_started", requests: 0, startedAt: null, reason: null,
      calls: { author: 0, scientific_repair: 0, format_repair: 0, transport_retry: 0, artifact_access: 0, continuation: 0 },
      acceptedArtifactIds: index <= checkpoint ? stageContract(id).requiredArtifactKinds.map(kind => `${id}:${kind}`) : [] };
  }
  const fork = buildForkedSession(source, { expectedRevision: 105, fromStageId: "data_contract", requestId: "synthetic-data-display-fork" }, 2);
  f.sessions.set(fork.id, fork);
  return { ...f, source, fork, contract };
}

test("official fork presents inherited Data Need and Contract from exact source responses and frozen directories without copying attempts", async t => {
  const f = await inheritedFixture(t), sourceBefore = JSON.stringify(f.source), forkBefore = JSON.stringify(f.fork);
  for (const stage of ["data_need_check", "data_contract"]) {
    assert.deepEqual(await f.service.readViews(f.fork.id, stage), []);
    const receipt = await f.service.render(f.fork.id, stage, { requestId: `inherited:${stage}` });
    const original = stage === "data_need_check" ? f.context : f.contract.context;
    assert.equal(receipt.status, "succeeded"); assert.equal(receipt.rendererVersion, V4_DATA_PRESENTATION_RENDERER_VERSION);
    assert.equal(receipt.dataSnapshot!.rawResponse, original.rawResponse);
    assert.equal(receipt.dataSnapshot!.directorySha256, original.directorySha256);
    assert.deepEqual(receipt.dataSnapshot!.artifactAliases, original.artifactAliases);
    assert.deepEqual(receipt.dataSnapshot!.identityAliases, original.identityAliases);
    assert.deepEqual(receipt.dataSnapshot!.inheritedFrom, { sessionId: f.source.id, revision: 105,
      snapshotSha256: sha(sourceBefore), forkOriginSha256: f.fork.artifacts.find(item => item.id === "forked-checkpoint:origin")!.sha256 });
    assert.match(receipt.dataSnapshot!.warning, /not a new response or reading in this fork/);
    assert.notEqual(receipt.dataSnapshot!.bindingSha256, original.bindingSha256);
    assert.deepEqual(await f.make().readViews(f.fork.id, stage), [{ ...receipt, isCurrentRecipe: true }]);
    const artifact = f.fork.artifacts.find(item => item.id === `${stage}:${stage}`)!;
    assert.equal((await f.service.readFile(f.fork.id, stage, receipt.attemptId, "json")).bytes.toString(), `${JSON.stringify(artifact.content, null, 2)}\n`);
  }
  assert.equal(JSON.stringify(f.source), sourceBefore); assert.equal(JSON.stringify(f.fork), forkBefore);
  assert.equal(f.fork.attempts.length, 0); assert.equal(f.fork.totalRequests, 0); assert.equal(f.source.totalRequests, 16);
  assert.equal(f.compiles(), 2);
});

test("inherited Data display fails closed for unavailable or changed source and tampered lineage, response, directory or prefix", async t => {
  const f = await inheritedFixture(t), sourceBefore = structuredClone(f.source), forkBefore = structuredClone(f.fork);
  const refreshOrigin = () => {
    const origin = f.fork.artifacts.find(item => item.id === "forked-checkpoint:origin")!;
    origin.content = structuredClone(f.fork.forkedFrom!) as unknown as Record<string, unknown>;
    origin.sha256 = dataPresentationContentHash(origin.content);
  };
  const rebindChangedSource = () => { f.fork.forkedFrom!.sourceSnapshotSha256 = sha(JSON.stringify(f.source)); refreshOrigin(); };
  const mutations: Array<[string, () => void]> = [
    ["source missing", () => { f.sessions.delete(f.source.id); }],
    ["source revision", () => { f.source.revision++; }],
    ["source snapshot", () => { f.source.totalRequests++; }],
    ["origin content", () => { f.fork.artifacts.find(item => item.id === "forked-checkpoint:origin")!.content.sourceRevision = 104; }],
    ["inherited artifact hash", () => { f.fork.forkedFrom!.inheritedArtifacts.find(item => item.id === f.artifact.id)!.sha256 = "0".repeat(64); refreshOrigin(); }],
    ["rebound altered raw response", () => { f.source.attempts[0].response += " "; rebindChangedSource(); }],
    ["rebound altered frozen directory", () => { f.source.attempts[0].preparedInput!.responseTemplate.directory = {}; rebindChangedSource(); }],
    ["rebound unaccepted source", () => { f.source.stages.data_need_check.status = "failed"; rebindChangedSource(); }],
    ["changed fork supplied evidence", () => { f.fork.artifacts.find(item => item.id === f.evidence.id)!.content.changed = true; }],
  ];
  for (const [name, mutate] of mutations) {
    mutate();
    await assert.rejects(f.service.readViews(f.fork.id, "data_need_check"), /Data presentation/, name);
    await assert.rejects(f.service.render(f.fork.id, "data_need_check", { requestId: `rejected:${name}` }), /Data presentation/, name);
    assert.equal(f.compiles(), 0);
    Object.assign(f.source, structuredClone(sourceBefore)); Object.assign(f.fork, structuredClone(forkBefore)); f.sessions.set(f.source.id, f.source);
  }
  assert.deepEqual(await f.service.readViews(f.fork.id, "data_need_check"), []);
  assert.deepEqual(await fs.readdir(f.root), []);
});

test("nested Data presentation resolves Need and Contract to their original author and Acquisition to its own frozen directory including the old origin", async t => {
  const f = await inheritedFixture(t), first = f.fork, acquisition = dataReaderFixture("data_auto_acquisition");
  const attempt = acquisition.session.attempts[0], origin = first.artifacts.find(item => item.id === "forked-checkpoint:origin")!;
  attempt.id = "synthetic-acquisition-attempt";
  acquisition.directory.artifacts.push({ ref: "A3", artifactId: origin.id, kind: origin.kind, sha256: origin.sha256 });
  attempt.preparedInput!.readArtifactIds.push(origin.id);
  const directorySha256 = sha(JSON.stringify(acquisition.directory));
  attempt.preparedInput!.responseTemplate.directorySha256 = directorySha256;
  (acquisition.artifact.content.dataDerivationAssessment as Record<string, unknown>).directorySha256 = directorySha256;
  acquisition.artifact.sha256 = dataPresentationContentHash(acquisition.artifact.content);
  first.artifacts.push(acquisition.artifact); first.attempts.push(attempt);
  first.stages.data_auto_acquisition.status = "accepted"; first.stages.data_auto_acquisition.acceptedArtifactIds = [acquisition.artifact.id];
  first.stageId = "data_intake_validation";
  const firstBefore = JSON.stringify(first), rootBefore = JSON.stringify(f.source);
  const second = buildForkedSession(first, { expectedRevision: first.revision, fromStageId: "data_auto_acquisition", requestId: "nested-display-fork" }, 3, [f.source]);
  f.sessions.set(second.id, second); const secondBefore = JSON.stringify(second);
  for (const stage of ["data_need_check", "data_contract", "data_auto_acquisition"]) {
    const receipt = await f.service.render(second.id, stage, { requestId: `nested-display:${stage}` });
    assert.equal(receipt.status, "succeeded"); assert.equal(receipt.dataSnapshot!.inheritedFrom!.sessionId, first.id);
    if (stage === "data_auto_acquisition") {
      assert.equal(receipt.dataSnapshot!.rawResponse, acquisition.raw); assert.equal(receipt.dataSnapshot!.directorySha256, directorySha256);
      assert.deepEqual(receipt.dataSnapshot!.artifactAliases.at(-1), acquisition.directory.artifacts.at(-1));
      assert.equal(receipt.dataSnapshot!.inheritanceChain, undefined);
    } else {
      assert.equal(receipt.dataSnapshot!.rawResponse, stage === "data_need_check" ? f.raw : f.contract.raw);
      assert.deepEqual(receipt.dataSnapshot!.inheritanceChain!.map(item => item.sessionId), [first.id, f.source.id]);
      assert.match(receipt.dataSnapshot!.warning, /Nested origin records are provenance only/);
    }
    assert.deepEqual(await f.make().readViews(second.id, stage), [{ ...receipt, isCurrentRecipe: true }]);
  }
  assert.equal(JSON.stringify(first), firstBefore); assert.equal(JSON.stringify(f.source), rootBefore); assert.equal(JSON.stringify(second), secondBefore);
  assert.deepEqual(second.attempts, []); assert.equal(second.totalRequests, 0); assert.equal(f.compiles(), 3);
  f.source.revision++;
  await assert.rejects(f.service.readViews(second.id, "data_need_check"), /Data presentation.*source snapshot/);
  f.source.revision--; first.totalRequests++;
  await assert.rejects(f.service.readViews(second.id, "data_auto_acquisition"), /Data presentation.*source snapshot/);
  assert.equal(f.compiles(), 3);
});

async function adverseFixture(t: TestContext, kind: "evidence_insufficient" | "invalid_premise" = "evidence_insufficient", stage = "data_intake_validation") {
  const reason = `EXACT-NATIVE-ADVERSE-REASON-${kind}`;
  const f = await fixture(t, stage, { status: "blocked", summary: "Recorded negative intake conclusion; no input pass.",
    limitations: ["UNRESOLVED-COMPARISON"], scopeChanges: [], validations: [] }, { action: `close_${kind}`, reason, boundaryComplete: true });
  f.session.stages[stage].status = "failed"; f.session.stages[stage].reason = reason;
  f.session.forwardRuntimePolicy = { ...FORWARD_RUNTIME_POLICY_BINDING };
  const issue = { stageId: stage, kind, reason, decisionAttemptId: f.session.attempts[0].id };
  f.session.forwardCompletion = { outcome: kind, issues: [issue] };
  const diagnostic = researchFixtureArtifact("workflow_downgrade", { schemaVersion: "v4-forward-downgrade-record-v1", ...issue,
    authoredResponse: f.raw, responseSha256: sha(f.raw), scientificAcceptance: false }, stage, `${stage}:workflow_downgrade:1`);
  diagnostic.author = "local_mechanical"; f.session.artifacts.push(diagnostic);
  return { ...f, stage, diagnostic };
}

test("all eight native Data and Derivation stages render accepted adverse records while the scientific stage remains failed", async t => {
  for (const stage of DATA_PRESENTATION_STAGES) for (const kind of ["evidence_insufficient", "invalid_premise"] as const) {
    const f = await adverseFixture(t, kind, stage), before = JSON.stringify(f.session);
    assert.deepEqual(await f.service.readViews(f.session.id, f.stage), []);
    const receipt = await f.service.render(f.session.id, f.stage, { requestId: `negative:${kind}` });
    assert.equal(receipt.status, "succeeded"); assert.equal(receipt.rendererVersion, V4_DATA_PRESENTATION_RENDERER_VERSION);
    assert.deepEqual(receipt.dataSnapshot!.adverseDecision, { stageStatus: "failed", kind,
      decisionAttemptId: f.session.attempts[0].id, diagnosticArtifactId: f.diagnostic.id, diagnosticSha256: f.diagnostic.sha256 });
    assert.equal(receipt.dataSnapshot!.rawResponse, f.raw); assert.equal(receipt.dataSnapshot!.directorySha256, f.context.directorySha256);
    assert.match(receipt.dataSnapshot!.warning, /this stage remains failed/);
    assert.equal((await f.service.readFile(f.session.id, f.stage, receipt.attemptId, "json")).bytes.toString(), `${JSON.stringify(f.artifact.content, null, 2)}\n`);
    assert.match((await f.service.readFile(f.session.id, f.stage, receipt.attemptId, "text")).bytes.toString(), /Recorded adverse stage JSON.*stage remains failed/);
    const tex = (await f.service.readFile(f.session.id, f.stage, receipt.attemptId, "tex")).bytes.toString();
    assert(tex.includes("Recorded adverse stage conclusion")); assert(tex.includes(`close\\_${kind.replaceAll("_", "\\_")}`));
    assert.deepEqual(await f.make().readViews(f.session.id, f.stage), [{ ...receipt, isCurrentRecipe: true }]);
    assert.equal(JSON.stringify(f.session), before); assert.equal(f.session.stages[f.stage].status, "failed");
    assert.equal(f.session.attempts[0].status, "accepted"); assert.equal(f.compiles(), 1);
  }
});

test("ordinary failed, unaccepted, technical or inconsistently bound Data and Derivation records cannot acquire an adverse presentation", async t => {
  for (const stage of DATA_PRESENTATION_STAGES) {
  const f = await adverseFixture(t, "evidence_insufficient", stage), before = structuredClone(f.session);
  const artifact = () => f.session.artifacts.find(item => item.id === f.artifact.id)!;
  const diagnostic = () => f.session.artifacts.find(item => item.id === f.diagnostic.id)!;
  const changes: Array<[string, () => void]> = [
    ["unaccepted artifact", () => { f.session.stages[f.stage].acceptedArtifactIds = []; }],
    ["rejected attempt", () => { f.session.attempts[0].status = "rejected"; }],
    ["changed response", () => { f.session.attempts[0].response += " "; }],
    ["changed frozen directory", () => { f.session.attempts[0].preparedInput!.responseTemplate.directory = {}; }],
    ["wrong native template", () => { f.session.attempts[0].preparedInput!.responseTemplate.templateKind = "other_protocol"; }],
    ["tampered science rehashed", () => { artifact().content.summary = "ALTERED"; artifact().sha256 = dataPresentationContentHash(artifact().content); }],
    ["ordinary failure", () => { delete f.session.forwardCompletion; }],
    ["different decision attempt", () => { f.session.forwardCompletion!.issues[0].decisionAttemptId = "other-attempt"; }],
    ["technical failure", () => { f.session.forwardCompletion!.issues[0].kind = "technical_stop"; }],
    ["different stage reason", () => { f.session.stages[f.stage].reason = "different"; }],
    ["missing diagnostic", () => { f.session.artifacts = f.session.artifacts.filter(item => item.id !== f.diagnostic.id); }],
    ["tampered diagnostic hash", () => { diagnostic().sha256 = "0".repeat(64); }],
    ["rehashed diagnostic response", () => { diagnostic().content.authoredResponse = "invented"; diagnostic().sha256 = dataPresentationContentHash(diagnostic().content); }],
    ["advance response cannot become negative", () => {
      const attempt = f.session.attempts[0], raw = JSON.parse(attempt.response!); raw.action = "advance";
      attempt.response = JSON.stringify(raw); attempt.responseSha256 = sha(attempt.response);
      (artifact().content.dataDerivationAssessment as Record<string, unknown>).rawResponseSha256 = attempt.responseSha256;
      artifact().sha256 = dataPresentationContentHash(artifact().content);
      Object.assign(diagnostic().content, { authoredResponse: attempt.response, responseSha256: attempt.responseSha256 });
      diagnostic().sha256 = dataPresentationContentHash(diagnostic().content);
    }],
  ];
  for (const [name, change] of changes) {
    change();
    await assert.rejects(f.service.readViews(f.session.id, f.stage), /Data presentation|accepted stage artifact/, name);
    await assert.rejects(f.service.render(f.session.id, f.stage, { requestId: `invalid-adverse:${name}` }), /Data presentation|accepted stage artifact/, name);
    assert.equal(f.compiles(), 0); Object.assign(f.session, structuredClone(before));
  }
  assert.deepEqual(await fs.readdir(f.root), []);
  }
});

test("eight Data and Derivation stages use an independent append-only recipe with exact JSON/TXT and author-response snapshots", async t => {
  assert.equal(V4_DATA_PRESENTATION_RENDERER_VERSION, `${V4_PRESENTATION_RENDERER_VERSION}-data-reader-v2`);
  for (const stage of DATA_PRESENTATION_STAGES) {
    const f = await fixture(t, stage), before = JSON.stringify(f.session), receipt = await f.service.render(f.session.id, stage, { requestId: `render:${stage}` });
    assert.equal(receipt.status, "succeeded"); assert.equal(receipt.rendererVersion, V4_DATA_PRESENTATION_RENDERER_VERSION);
    assert.deepEqual(receipt.dataSnapshot, f.context); assert.equal(receipt.dataSnapshotSha256, dataPresentationContentHash(f.context));
    assert.equal(receipt.dataSnapshot!.rawResponse, f.raw); assert.equal(receipt.presentationRecipeSha256, undefined);
    assert.equal(receipt.ideaSnapshot, undefined); assert.equal(receipt.literatureSnapshot, undefined);
    const json = `${JSON.stringify(f.artifact.content, null, 2)}\n`;
    assert.equal((await f.service.readFile(f.session.id, stage, receipt.attemptId, "json")).bytes.toString(), json);
    assert((await f.service.readFile(f.session.id, stage, receipt.attemptId, "text")).bytes.toString().endsWith(json));
    assert((await f.service.readFile(f.session.id, stage, receipt.attemptId, "tex")).bytes.toString().includes("Identity and authoring audit appendix"));
    assert.deepEqual(await f.make().readViews(f.session.id, stage), [{ ...receipt, isCurrentRecipe: true }]);
    assert.equal(JSON.stringify(f.session), before); assert.equal(f.compiles(), 1);
  }
});

test("unbound Data fixtures retain the old generic recipe and no Data snapshot", async t => {
  for (const stage of DATA_PRESENTATION_STAGES) {
  const f = await fixture(t, stage); delete f.session.dataDerivationAssessmentPolicy;
  const receipt = await f.service.render(f.session.id, stage, { requestId: "generic" });
  assert.equal(receipt.rendererVersion, V4_GENERIC_RESEARCH_PRESENTATION_RENDERER_VERSION);
  assert.equal(receipt.dataSnapshot, undefined); assert.equal(receipt.dataSnapshotSha256, undefined);
  }
});

test("Data snapshot tampering, deletion, renderer/stage substitution and rehashed final changes fail closed", async t => {
  const f = await fixture(t), stage = "data_need_check", receipt = await f.service.render(f.session.id, stage, { requestId: "snapshot" });
  const manifestPath = path.join(f.directory(receipt), "manifest.json"), manifest = await fs.readFile(manifestPath);
  const claimPath = path.join(f.root, f.session.id, "claims", "claim-1.json"), claimBytes = await fs.readFile(claimPath);
  const changes: Array<[string, (receipt: V4PresentationReceipt) => void, RegExp]> = [
    ["raw answer", copy => { copy.dataSnapshot!.rawResponse += " "; }, /Data.*snapshot binding mismatch/],
    ["missing snapshot", copy => { delete copy.dataSnapshot; delete copy.dataSnapshotSha256; }, /Data.*snapshot binding mismatch/],
    ["other renderer", copy => { copy.rendererVersion = V4_GENERIC_RESEARCH_PRESENTATION_RENDERER_VERSION; }, /Data.*snapshot binding mismatch/],
    ["other stage", copy => { copy.stageId = "derivation_plan"; }, /Data.*snapshot binding mismatch/],
    ["unhashed alias", copy => { copy.dataSnapshot!.artifactAliases[0].ref = "A9"; }, /Data.*snapshot binding mismatch/],
    ["rehash final", copy => { copy.dataSnapshot!.warning += " changed"; copy.dataSnapshotSha256 = dataPresentationContentHash(copy.dataSnapshot); }, /final manifest identity mismatch/],
  ];
  for (const [name, change, pattern] of changes) {
    const copy = structuredClone(receipt); change(copy); await fs.writeFile(manifestPath, JSON.stringify(copy));
    await assert.rejects(f.make().read(f.session.id, stage), pattern, name); await fs.writeFile(manifestPath, manifest);
  }
  const claim = JSON.parse(claimBytes.toString()); claim.receipt.dataSnapshot.warning += " changed";
  claim.receipt.dataSnapshotSha256 = dataPresentationContentHash(claim.receipt.dataSnapshot); claim.sha256 = sha(JSON.stringify(claim.receipt));
  await fs.writeFile(claimPath, JSON.stringify(claim)); await assert.rejects(f.make().read(f.session.id, stage), /final manifest identity mismatch/);
  await fs.writeFile(claimPath, claimBytes); assert.deepEqual(await f.make().read(f.session.id, stage), [receipt]);
  assert.equal(f.compiles(), 1);
});

test("historical generic Data presentation stays byte-identical when a new Data recipe is appended with explicit retry", async t => {
  const f = await fixture(t), stage = "data_need_check";
  delete f.session.dataDerivationAssessmentPolicy;
  const old = await f.service.render(f.session.id, stage, { requestId: "historical" });
  const names = ["accepted.json", "report.txt", "report.tex", "report.pdf", "manifest.json"];
  const bytes = new Map(await Promise.all(names.map(async name => [name, await fs.readFile(path.join(f.directory(old), name))] as const)));
  f.session.dataDerivationAssessmentPolicy = dataReaderFixture().session.dataDerivationAssessmentPolicy;
  assert.deepEqual(await f.service.readViews(f.session.id, stage), [{ ...old, isCurrentRecipe: false }]);
  await assert.rejects(f.service.render(f.session.id, stage, { requestId: "implicit-upgrade" }), /explicit retry:true/);
  const next = await f.service.render(f.session.id, stage, { requestId: "upgrade", retry: true });
  assert.equal(next.attemptNumber, 2); assert.equal(next.authoritySha256, old.authoritySha256);
  assert.equal(next.rendererVersion, V4_DATA_PRESENTATION_RENDERER_VERSION);
  assert.deepEqual((await f.make().readViews(f.session.id, stage)).map(row => row.isCurrentRecipe), [false, true]);
  for (const [name, expected] of bytes) assert.deepEqual(await fs.readFile(path.join(f.directory(old), name)), expected);
  assert.deepEqual(await f.make().render(f.session.id, stage, { requestId: "upgrade", retry: true }), next);
  await assert.rejects(f.service.render(f.session.id, stage, { requestId: "duplicate", retry: true }), /successful immutable presentation/);
  assert.equal(f.compiles(), 2);
});

test("Derivation reader binds plan-step aliases only to the accepted attempt's frozen directory", async () => {
  const f = dataReaderFixture("derivation_execution"), attempt = f.session.attempts[0];
  const directory = { ...f.directory, scientific: { ...f.directory.scientific,
    planSteps: [{ ref: "P1", planStepId: "EXACT-PLAN-STEP", claimIds: [], sourceEntryIds: [] }] } };
  attempt.preparedInput!.responseTemplate.directory = directory;
  const directorySha256 = sha(JSON.stringify(directory));
  attempt.preparedInput!.responseTemplate.directorySha256 = directorySha256;
  (f.artifact.content.dataDerivationAssessment as Record<string, unknown>).directorySha256 = directorySha256;
  f.artifact.sha256 = dataPresentationContentHash(f.artifact.content);
  const before = JSON.stringify(f.session), context = dataPresentationContext(f.session, f.artifact)!;
  assert(context.identityAliases.some(row => row.ref === "P1" && row.field === "planStepId" && row.value === "EXACT-PLAN-STEP"));
  assert.equal(JSON.stringify(f.session), before);
});

test("unbound native-looking failures and unrelated failed stages do not acquire scientific presentation authority", async t => {
  for (const stage of [...DATA_PRESENTATION_STAGES, "programming_plan"]) {
    const f = await adverseFixture(t, "evidence_insufficient", stage), before = structuredClone(f.session);
    if (stage !== "programming_plan") delete f.session.dataDerivationAssessmentPolicy;
    await assert.rejects(f.service.render(f.session.id, stage, { requestId: "unbound-negative" }), /failed stage has no exact accepted adverse/);
    assert.equal(f.compiles(), 0); assert.deepEqual(await fs.readdir(f.root), []);
    Object.assign(f.session, structuredClone(before));
  }
});

/** Synthetic historical receipt setup only: no production migration performs this.
 * Its own claim/manifest identities bind the saved bytes just as shipped v1 did. */
async function seedHistoricalDataV1(f: Awaited<ReturnType<typeof fixture>>, receipt: V4PresentationReceipt,
  historicalVersion = "v4-research-presentation-v5-local_deterministic_json_to_tex-v13-data-reader-v1") {
  const claimPath = path.join(f.root, f.session.id, "claims", "claim-1.json"), claim = JSON.parse(await fs.readFile(claimPath, "utf8"));
  const old = { ...receipt, rendererVersion: historicalVersion };
  claim.receipt.rendererVersion = historicalVersion; claim.sha256 = sha(JSON.stringify(claim.receipt));
  const currentDirectory = f.directory(receipt), historicalDirectory = f.directory(old);
  assert(currentDirectory.startsWith(`${path.resolve(f.root)}${path.sep}`));
  assert(historicalDirectory.startsWith(`${path.resolve(f.root)}${path.sep}`));
  await fs.mkdir(path.dirname(historicalDirectory), { recursive: true });
  await fs.rename(currentDirectory, historicalDirectory);
  await fs.writeFile(path.join(historicalDirectory, "manifest.json"), JSON.stringify(old));
  await fs.writeFile(claimPath, JSON.stringify(claim));
  return old;
}

test("shipped Data reader v1 receipts stay readable and byte-identical when v2 is explicitly appended", async t => {
  const f = await fixture(t), stage = "data_need_check";
  const old = await seedHistoricalDataV1(f, await f.service.render(f.session.id, stage, { requestId: "historical-v1" }));
  const names = ["accepted.json", "report.txt", "report.tex", "report.pdf", "compile.log", "manifest.json"];
  const bytes = new Map(await Promise.all(names.map(async name => [name, await fs.readFile(path.join(f.directory(old), name))] as const)));
  const before = JSON.stringify(f.session);
  assert.deepEqual(await f.make().readViews(f.session.id, stage), [{ ...old, isCurrentRecipe: false }]);
  assert.equal((await f.make().readFile(f.session.id, stage, old.attemptId, "pdf")).bytes.toString(), fakePdf.toString());
  await assert.rejects(f.service.render(f.session.id, stage, { requestId: "implicit-v2" }), /explicit retry:true/);
  const next = await f.service.render(f.session.id, stage, { requestId: "explicit-v2", retry: true });
  assert.equal(next.rendererVersion, V4_DATA_PRESENTATION_RENDERER_VERSION); assert.equal(next.attemptNumber, 2);
  assert.deepEqual((await f.make().readViews(f.session.id, stage)).map(row => row.isCurrentRecipe), [false, true]);
  for (const [name, expected] of bytes) assert.deepEqual(await fs.readFile(path.join(f.directory(old), name)), expected);
  assert.equal(JSON.stringify(f.session), before); assert.equal(f.compiles(), 2);
});

test("historical Data reader v1 cannot be reinterpreted as an added Derivation recipe", async t => {
  const f = await fixture(t, "derivation_plan");
  await seedHistoricalDataV1(f, await f.service.render(f.session.id, "derivation_plan", { requestId: "seed-unsupported-history" }));
  await assert.rejects(f.make().read(f.session.id, "derivation_plan"), /Data presentation metadata snapshot binding mismatch/);
  assert.equal(f.compiles(), 1);
});

test("shipped v13 Data reader v2 retains Derivation receipts and rejects missing or altered snapshots", async t => {
  const f = await fixture(t, "derivation_plan"), stage = "derivation_plan";
  const old = await seedHistoricalDataV1(f, await f.service.render(f.session.id, stage, { requestId: "historical-v13-v2" }),
    "v4-research-presentation-v5-local_deterministic_json_to_tex-v13-data-reader-v2");
  const before = JSON.stringify(f.session), names = ["accepted.json", "report.txt", "report.tex", "report.pdf", "compile.log", "manifest.json"];
  const files = new Map(await Promise.all(names.map(async name => [name, await fs.readFile(path.join(f.directory(old), name))] as const)));
  assert.deepEqual(await f.make().readViews(f.session.id, stage), [{ ...old, isCurrentRecipe: false }]);
  assert.deepEqual((await f.make().readFile(f.session.id, stage, old.attemptId, "pdf")).bytes, fakePdf);
  const claimPath = path.join(f.root, f.session.id, "claims", "claim-1.json"), savedClaim = await fs.readFile(claimPath);
  for (const missing of [true, false]) {
    const copy = structuredClone(old), claim = JSON.parse(savedClaim.toString());
    if (missing) { delete copy.dataSnapshot; delete copy.dataSnapshotSha256; }
    else { copy.dataSnapshot!.stageId = "data_need_check"; copy.dataSnapshotSha256 = dataPresentationContentHash(copy.dataSnapshot); }
    claim.receipt.dataSnapshot = copy.dataSnapshot; claim.receipt.dataSnapshotSha256 = copy.dataSnapshotSha256;
    claim.sha256 = sha(JSON.stringify(claim.receipt));
    await fs.writeFile(path.join(f.directory(old), "manifest.json"), JSON.stringify(copy));
    await fs.writeFile(claimPath, JSON.stringify(claim));
    await assert.rejects(f.make().readFile(f.session.id, stage, old.attemptId, "pdf"), /Data presentation metadata snapshot binding mismatch/);
  }
  await fs.writeFile(path.join(f.directory(old), "manifest.json"), files.get("manifest.json")!);
  await fs.writeFile(claimPath, savedClaim);
  await assert.rejects(f.service.render(f.session.id, stage, { requestId: "implicit-v14" }), /explicit retry:true/);
  const next = await f.service.render(f.session.id, stage, { requestId: "explicit-v14", retry: true });
  assert.equal(next.rendererVersion, V4_DATA_PRESENTATION_RENDERER_VERSION); assert.equal(next.attemptNumber, 2);
  assert.deepEqual((await f.make().readViews(f.session.id, stage)).map(row => row.isCurrentRecipe), [false, true]);
  for (const [name, bytes] of files) assert.deepEqual(await fs.readFile(path.join(f.directory(old), name)), bytes);
  assert.equal(JSON.stringify(f.session), before); assert.equal(f.compiles(), 2);
});
