/** Synthetic offline Source receipts and original-controller replay. No live API, credential or formal research file. */
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { V4Controller } from "../src/v4/controller.js";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { manualSourceContext } from "../src/v4/manualSourceStages.js";
import { buildSourcePackage } from "../src/v4/sourcePackage.js";
import { automaticDigest, automaticModelBinding } from "../src/v4/automaticTransport.js";
import { prepareDevelopmentSourceProbe, prepareDevelopmentSourceCorrection, dispatchDevelopmentSourceProbe, inspectDevelopmentSourceProbe,
  type DevelopmentSourceProbe, type DevelopmentSourceRevisionRecord } from "../src/v4/developmentSourceProbe.js";
import { prepareDevelopmentResearchCase, importDevelopmentResearchCase, developmentResearchStore,
  type DevelopmentResearchCaseInput } from "../src/v4/developmentResearchCase.js";
import { DevelopmentResearchProjects } from "../src/v4/developmentResearchProjects.js";
import type { ModelConfig } from "../src/types.js";
import type { V4ProviderRequest, V4Session, V4Store } from "../src/v4/types.js";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { MANUAL_RESEARCH_LIMITS } from "../src/v4/manualResearchPolicy.js";
import { DEFAULT_OPERATION_TIMEOUT_MS } from "../../shared/workflow-timeouts.mjs";
import { PROVIDED_SOURCE_TEST_TEXT, providedSourceTestResult } from "./helpers/v4ProvidedSourceFixture.js";
import { workspaceRetrievalBudget } from "../src/v4/workspaceRetrievalBudget.js";
import { SOURCE_ASSESSMENT_BINDING } from "../src/v4/sourceAssessmentPolicy.js";
import { LITERATURE_ASSESSMENT_BINDING } from "../src/v4/literatureAssessmentPolicy.js";
import { IDEA_ASSESSMENT_BINDING } from "../src/v4/ideaAssessmentPolicy.js";
import { DATA_DERIVATION_ASSESSMENT_BINDING } from "../src/v4/dataDerivationAssessmentPolicy.js";
import { PROGRAM_AMENDMENT_BINDING } from "../src/v4/programAmendmentPolicy.js";

const implementation = "e".repeat(64);
const nativeAnswer = JSON.stringify({ summary: "Synthetic native source assessment only.", read: "all", annotations: [], notes: [], limitations: [] });
const model: ModelConfig = { id: "offline-developer-fixture", provider: "openai-compatible", label: "Synthetic", model: "synthetic-only", baseUrl: "https://provider.invalid/v1" };
const asRequest = (probe: DevelopmentSourceProbe): V4ProviderRequest => ({ ...structuredClone(probe.request), signal: new AbortController().signal });
function answer(probe: DevelopmentSourceProbe) {
  const request = asRequest(probe);
  return JSON.stringify({ ...providedSourceTestResult(request, manualSourceContext(request)),
    subject: request.subject, inputFingerprint: request.inputFingerprint });
}
function wire(raw: string) {
  return new Response(JSON.stringify({ choices: [{ message: { content: raw }, finish_reason: "stop" }],
    usage: { prompt_tokens: 123, completion_tokens: 47 } }), { status: 200 });
}
async function fixture(t: TestContext, literature = false, idea = false, dataDerivation = false, historicalProgramPolicy = false) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "v4-development-case-"));
  const outputRoot = path.join(root, "development-source-probes");
  let saved: V4Session | null = null;
  const states: V4Session[] = [];
  const store: V4Store = { rootPath: path.join(root, "original-offline-memory"), read: async () => structuredClone(saved),
    create: async value => {
      saved = structuredClone(value);
      // Synthetic historical journal starts without the new creation binding;
      // no persisted production request or existing record is migrated here.
      if (historicalProgramPolicy) delete saved.programAmendmentPolicy;
      states.push(structuredClone(saved));
    },
    commit: async (_id, _revision, value) => { saved = structuredClone(value); states.push(structuredClone(value)); } };
  // Deliberately expired ORIGINAL Source clock. The later developer claim does not revive it.
  const at = Date.now() - 3 * 60 * 60_000;
  const controller = new V4Controller({ store, now: () => at, stageProtocols: [manualResearchProtocol],
    provider: { mode: "simulation", complete: async () => { throw new Error("Original fixture cannot call a provider."); } } });
  const seed = await buildSourcePackage({ files: [{ fileName: "synthetic.tex", mediaType: "application/x-tex", contentBase64: Buffer.from(PROVIDED_SOURCE_TEST_TEXT).toString("base64") }] });
  let snapshot = await controller.create({ seed, stageProtocolId: manualResearchProtocol.id,
    ...(idea ? { ideaAssessmentPolicy: { ...IDEA_ASSESSMENT_BINDING } } : {}),
    ...(dataDerivation ? { dataDerivationAssessmentPolicy: { ...DATA_DERIVATION_ASSESSMENT_BINDING } } : {}),
    ...(literature ? { literatureAssessmentPolicy: { ...LITERATURE_ASSESSMENT_BINDING } } : {}),
    manualProvider: fixedManualProvider(model.id), limits: { ...MANUAL_RESEARCH_LIMITS, requestMs: DEFAULT_OPERATION_TIMEOUT_MS, retryBackoffMs: 0 } });
  snapshot = await controller.command(snapshot.id, { requestId: "source-intake", action: "continue" });
  snapshot = await controller.command(snapshot.id, { requestId: "source-digest", action: "continue" }, { workspaceRetrievalBudget: workspaceRetrievalBudget(0) });
  const digest = snapshot.attempts.find(a => a.id === snapshot.activeAttemptId)!;
  assert.equal(digest.stageId, "source_resolution_digest");
  const request: V4ProviderRequest = { sessionId: snapshot.id, attemptId: digest.id, stageId: digest.stageId,
    ...(snapshot.literatureAssessmentPolicy ? { literatureAssessmentPolicy: { ...snapshot.literatureAssessmentPolicy } } : {}),
    ...(snapshot.ideaAssessmentPolicy ? { ideaAssessmentPolicy: { ...snapshot.ideaAssessmentPolicy } } : {}),
    ...(snapshot.dataDerivationAssessmentPolicy ? { dataDerivationAssessmentPolicy: { ...snapshot.dataDerivationAssessmentPolicy } } : {}),
    ...(snapshot.dataSourceDiscoveryPolicy ? { dataSourceDiscoveryPolicy: { ...snapshot.dataSourceDiscoveryPolicy } } : {}),
    ...(snapshot.retrievalIncrementPolicy ? { retrievalIncrementPolicy: { ...snapshot.retrievalIncrementPolicy } } : {}),
    kind: digest.kind, modelId: model.id, stageProtocolId: snapshot.stageProtocolId, inputFingerprint: digest.inputFingerprint,
    subject: digest.subject, artifacts: snapshot.artifacts, requiredArtifactKinds: [digest.stageId], repairIssues: [],
    preparedInput: digest.preparedInput, manualProvider: snapshot.manualProvider, signal: new AbortController().signal };
  snapshot = await controller.submitManual(snapshot.id, { requestId: "source-digest-answer", attemptId: digest.id,
    inputFingerprint: digest.inputFingerprint, promptSha256: digest.preparedInput!.promptSha256,
    response: JSON.stringify(providedSourceTestResult(request, manualSourceContext(request))) });
  assert.equal(snapshot.stages.source_resolution_digest.status, "accepted");
  snapshot = await controller.command(snapshot.id, { requestId: "source-ledger", action: "continue" }, { workspaceRetrievalBudget: workspaceRetrievalBudget(0) });
  controller.dispose();
  const originAttempt = snapshot.attempts.find(a => a.id === snapshot.activeAttemptId)!;
  assert.equal(originAttempt.stageId, "source_formula_ledger");
  const revisionRecord: DevelopmentSourceRevisionRecord = { schemaVersion: "autophysicist-v4-session-revision-v1", sessionId: snapshot.id,
    revision: snapshot.revision, previousSha256: automaticDigest(states.at(-2)!), payloadSha256: automaticDigest(snapshot), session: structuredClone(snapshot) };
  const prepareInput = { revisionRecord, verifiedSnapshot: snapshot, originAttemptId: originAttempt.id,
    evaluationId: "v4-devprobe-case-fixture", attemptId: "dev-attempt-author", model: automaticModelBinding(model), implementationSha256: implementation };
  const probe = prepareDevelopmentSourceProbe(prepareInput);
  let calls = 0;
  const dispatch = async (p: DevelopmentSourceProbe, raw = answer(p)) => dispatchDevelopmentSourceProbe(p, {
    outputRoot, resolveModel: async () => model, fetch: (async () => { calls++; return wire(raw); }) as typeof fetch });
  const inputFor = (p = probe): DevelopmentResearchCaseInput => ({ source: { outputRoot, caseId: p.caseId, attemptId: p.attemptId },
    revisionRecord, verifiedSnapshot: snapshot, implementationSha256: implementation });
  t.after(async () => {
    controller.dispose();
    assert.equal(path.dirname(path.resolve(root)), path.resolve(os.tmpdir())); assert.match(path.basename(root), /^v4-development-case-/);
    await fs.rm(root, { recursive: true, force: true });
  });
  return { root, outputRoot, snapshot, revisionRecord, probe, prepareInput, dispatch, inputFor, calls: () => calls };
}

test("timely Ledger receipt replays through the original controller without rebinding or another API call", async t => {
  const f = await fixture(t), before = JSON.stringify([f.snapshot, f.revisionRecord]);
  assert.equal((await f.dispatch(f.probe)).status, "validated_advance");
  const prepared = await prepareDevelopmentResearchCase(f.inputFor());
  assert.equal(f.calls(), 1); assert.equal(JSON.stringify([f.snapshot, f.revisionRecord]), before);
  assert.equal(prepared.replayRevisions.length, 3);
  assert.equal(prepared.manifest.formalAccepted, false); assert.equal(prepared.manifest.providerCalled, false);
  await assert.rejects(fs.stat(prepared.paths.root), { code: "ENOENT" });
  const first = await importDevelopmentResearchCase(f.inputFor());
  assert.equal(first.session.id, f.probe.evaluationId); assert.equal(first.session.stageId, "literature_survey");
  assert.equal(first.session.activeAttemptId, null); assert.equal(first.session.forwardOperatorPaused, true);
  assert.deepEqual(first.session.artifacts.slice(0, f.snapshot.artifacts.length), f.snapshot.artifacts);
  const replayed = first.session.attempts.find(a => a.id === f.probe.attemptId)!;
  assert.equal(replayed.status, "accepted"); assert.equal(replayed.response, answer(f.probe));
  assert.equal(replayed.inputFingerprint, f.probe.request.inputFingerprint);
  assert.equal(replayed.preparedInput!.promptSha256, f.probe.request.preparedInput!.promptSha256);
  assert(first.session.createdAt > f.snapshot.attempts.at(-1)!.deadlineAt);
  assert.deepEqual(await importDevelopmentResearchCase(f.inputFor()), first);
  assert.equal(f.calls(), 1); assert.equal(JSON.stringify([f.snapshot, f.revisionRecord]), before);
  const projects = new DevelopmentResearchProjects(f.outputRoot, { caseId: f.probe.caseId, sessionId: f.probe.evaluationId });
  assert.equal((await projects.read(first.session.id))!.selectedModelId, model.id);
  const liveController = new V4Controller({ store: developmentResearchStore(f.outputRoot, f.probe.caseId), stageProtocols: [manualResearchProtocol],
    provider: { mode: "simulation", complete: async () => { throw new Error("No next-stage call authorized."); } } });
  try { assert.deepEqual(await liveController.read(first.session.id), first.session); } finally { liveController.dispose(); }
});

test("isolated Source import preserves an existing Literature policy in the exact original-controller request projection", async t => {
  const f = await fixture(t, true), before = JSON.stringify([f.snapshot, f.revisionRecord]);
  assert.deepEqual(f.probe.request.literatureAssessmentPolicy, LITERATURE_ASSESSMENT_BINDING);
  assert.equal((await f.dispatch(f.probe)).status, "validated_advance");
  const imported = await importDevelopmentResearchCase(f.inputFor());
  assert.deepEqual(imported.session.literatureAssessmentPolicy, LITERATURE_ASSESSMENT_BINDING);
  assert.equal(imported.session.stageId, "literature_survey"); assert.equal(imported.session.activeAttemptId, null);
  assert.equal(f.calls(), 1); assert.equal(JSON.stringify([f.snapshot, f.revisionRecord]), before);
});

test("Source probe and exact controller replay retain a bound program amendment policy without adding it to historical journals", async t => {
  const current = await fixture(t), before = JSON.stringify([current.snapshot, current.revisionRecord]);
  assert.deepEqual(current.probe.request.programAmendmentPolicy, PROGRAM_AMENDMENT_BINDING);
  await current.dispatch(current.probe);
  assert.deepEqual((await importDevelopmentResearchCase(current.inputFor())).session.programAmendmentPolicy, PROGRAM_AMENDMENT_BINDING);
  assert.equal(JSON.stringify([current.snapshot, current.revisionRecord]), before);
  const legacy = await fixture(t, false, false, false, true), legacyBefore = JSON.stringify([legacy.snapshot, legacy.revisionRecord]);
  assert.equal(legacy.snapshot.programAmendmentPolicy, undefined); assert.equal(legacy.probe.request.programAmendmentPolicy, undefined);
  await legacy.dispatch(legacy.probe);
  const imported = await importDevelopmentResearchCase(legacy.inputFor());
  assert.equal(imported.session.programAmendmentPolicy, undefined); assert.equal(imported.session.programAmendmentAdoption, undefined);
  assert.equal(JSON.stringify([legacy.snapshot, legacy.revisionRecord]), legacyBefore);
  assert.equal(current.calls(), 1); assert.equal(legacy.calls(), 1);
});

test("isolated Source import retains an existing Idea policy without adding it to a legacy replay", async t => {
  const f = await fixture(t, true, true), before = JSON.stringify([f.snapshot, f.revisionRecord]);
  assert.deepEqual(f.probe.request.ideaAssessmentPolicy, IDEA_ASSESSMENT_BINDING);
  assert.equal((await f.dispatch(f.probe)).status, "validated_advance");
  const imported = await importDevelopmentResearchCase(f.inputFor());
  assert.deepEqual(imported.session.ideaAssessmentPolicy, IDEA_ASSESSMENT_BINDING);
  assert.deepEqual(imported.session.literatureAssessmentPolicy, LITERATURE_ASSESSMENT_BINDING);
  assert.equal(imported.session.stageId, "literature_survey"); assert.equal(imported.session.activeAttemptId, null);
  assert.equal(f.calls(), 1); assert.equal(JSON.stringify([f.snapshot, f.revisionRecord]), before);
  const legacy = await fixture(t);
  assert.equal(legacy.probe.request.ideaAssessmentPolicy, undefined);
  await legacy.dispatch(legacy.probe);
  assert.equal((await importDevelopmentResearchCase(legacy.inputFor())).session.ideaAssessmentPolicy, undefined);
});

test("isolated Source import retains Data and Derivation only when the original request already bound it", async t => {
  const f = await fixture(t, true, true, true), before = JSON.stringify([f.snapshot, f.revisionRecord]);
  assert.deepEqual(f.probe.request.dataDerivationAssessmentPolicy, DATA_DERIVATION_ASSESSMENT_BINDING);
  assert.equal((await f.dispatch(f.probe)).status, "validated_advance");
  const imported = await importDevelopmentResearchCase(f.inputFor());
  assert.deepEqual(imported.session.dataDerivationAssessmentPolicy, DATA_DERIVATION_ASSESSMENT_BINDING);
  assert.deepEqual(imported.session.ideaAssessmentPolicy, IDEA_ASSESSMENT_BINDING);
  assert.equal(imported.session.stageId, "literature_survey"); assert.equal(imported.session.activeAttemptId, null);
  assert.equal(f.calls(), 1); assert.equal(JSON.stringify([f.snapshot, f.revisionRecord]), before);
  const legacy = await fixture(t);
  assert.equal(legacy.probe.request.dataDerivationAssessmentPolicy, undefined);
  await legacy.dispatch(legacy.probe);
  assert.equal((await importDevelopmentResearchCase(legacy.inputFor())).session.dataDerivationAssessmentPolicy, undefined);
});

test("a genuine bounded correction retains its prior failed raw record and exact counted request projection", async t => {
  const f = await fixture(t);
  assert.equal((await f.dispatch(f.probe, "SYNTHETIC INVALID JSON")).status, "validation_failed");
  const correction = await prepareDevelopmentSourceCorrection({ ...f.prepareInput, outputRoot: f.outputRoot,
    attemptId: "dev-attempt-correction", previousAttemptId: f.probe.attemptId });
  assert.deepEqual(correction.request.programAmendmentPolicy, f.probe.request.programAmendmentPolicy);
  assert.equal((await f.dispatch(correction)).status, "validated_advance");
  const prepared = await prepareDevelopmentResearchCase(f.inputFor(correction));
  const imported = await importDevelopmentResearchCase(f.inputFor(correction));
  const prior = imported.session.attempts.find(a => a.id === f.probe.attemptId)!;
  assert.equal(prior.status, "rejected"); assert.equal(prior.response, "SYNTHETIC INVALID JSON");
  assert.equal(imported.session.attempts.at(-1)!.kind, "format_repair");
  assert.equal(imported.session.totalRequests, f.snapshot.totalRequests + 2);
  assert.equal(imported.session.stages.source_formula_ledger.requests, f.snapshot.stages.source_formula_ledger.requests + 2);
  assert.equal(prepared.manifest.accounting.developerClaims.length, 2);
  assert.equal(prepared.manifest.accounting.originalFormalRequestsUnchanged, f.snapshot.totalRequests);
  assert.equal(f.calls(), 2); assert.equal(imported.ready.formalAccepted, false);
});

test("a native-profile Ledger imports its exact compact answer through the original controller in the same frozen case", async t => {
  const f = await fixture(t), before = JSON.stringify([f.snapshot, f.revisionRecord]);
  assert.equal((await f.dispatch(f.probe, "invalid retained legacy answer")).status, "validation_failed");
  const retained = await inspectDevelopmentSourceProbe(f.inputFor().source);
  const native = prepareDevelopmentSourceProbe({ ...f.prepareInput, attemptId: "dev-attempt-native", sourceAssessment: "current" });
  assert.equal(native.caseId, f.probe.caseId); assert.equal(native.evaluationId, f.probe.evaluationId);
  assert.equal((await f.dispatch(native, nativeAnswer)).status, "validated_advance");
  const prepared = await prepareDevelopmentResearchCase(f.inputFor(native));
  assert.equal(prepared.manifest.accounting.developerClaims.length, 2);
  const imported = await importDevelopmentResearchCase(f.inputFor(native));
  assert.equal(imported.ready.stageId, "literature_survey");
  assert.deepEqual(imported.session.sourceAssessmentPolicy, SOURCE_ASSESSMENT_BINDING);
  assert.equal(imported.session.attempts.at(-1)!.inputFingerprint, native.request.inputFingerprint);
  assert.equal(imported.session.attempts.at(-1)!.response, nativeAnswer);
  assert.deepEqual(imported.session.artifacts.slice(0, f.snapshot.artifacts.length), f.snapshot.artifacts);
  assert.deepEqual(await inspectDevelopmentSourceProbe(f.inputFor().source), retained);
  assert.equal(JSON.stringify([f.snapshot, f.revisionRecord]), before); assert.equal(f.calls(), 2);
});

test("native correction imports the same compact profile and retained failed raw through original submitManual", async t => {
  const f = await fixture(t);
  const native = prepareDevelopmentSourceProbe({ ...f.prepareInput, attemptId: "dev-attempt-native", sourceAssessment: "current" });
  const bad = JSON.stringify({ summary: "Synthetic bad read declaration.", read: "maybe", annotations: [], notes: [], limitations: [] });
  assert.equal((await f.dispatch(native, bad)).status, "validation_failed");
  const correction = await prepareDevelopmentSourceCorrection({ ...f.prepareInput, outputRoot: f.outputRoot,
    attemptId: "dev-attempt-native-repair", previousAttemptId: native.attemptId });
  const patch = JSON.stringify({ patch: { read: "all" } });
  assert.equal((await f.dispatch(correction, patch)).status, "validated_advance");
  const imported = await importDevelopmentResearchCase(f.inputFor(correction));
  assert.deepEqual(imported.session.sourceAssessmentPolicy, SOURCE_ASSESSMENT_BINDING);
  assert.equal(imported.session.attempts.find(attempt => attempt.id === native.attemptId)!.response, bad);
  assert.equal(imported.session.attempts.at(-1)!.response, patch);
  assert.equal(imported.session.attempts.at(-1)!.kind, "format_repair");
  assert.equal(imported.session.totalRequests, f.snapshot.totalRequests + 2);
  assert.equal(imported.ready.stageId, "literature_survey"); assert.equal(f.calls(), 2);
});

test("an interrupted local import resumes only its exact controller-produced journal prefix", async t => {
  const f = await fixture(t); await f.dispatch(f.probe);
  const prepared = await prepareDevelopmentResearchCase(f.inputFor());
  const store = developmentResearchStore(f.outputRoot, f.probe.caseId);
  await store.create(prepared.replayRevisions[0]);
  await store.commit(f.probe.evaluationId, 0, prepared.replayRevisions[1]);
  assert.equal((await store.read(f.probe.evaluationId))!.attempts.at(-1)!.status, "response_recorded");
  const imported = await importDevelopmentResearchCase(f.inputFor());
  assert.deepEqual(imported.session, prepared.replayRevisions.at(-1));
  assert.equal(f.calls(), 1);
  const later = structuredClone(imported.session); later.revision++;
  later.nextEligibleAt++;
  await store.commit(later.id, imported.session.revision, later);
  assert.deepEqual((await importDevelopmentResearchCase(f.inputFor())).session, later);
  assert.equal(f.calls(), 1);
});

test("a later compatible implementation revalidates the paid answer locally without changing its source receipt", async t => {
  const f = await fixture(t); await f.dispatch(f.probe);
  const saved = await inspectDevelopmentSourceProbe(f.inputFor().source);
  const files = [saved.paths.claim, saved.paths.response, saved.paths.checkpoint];
  const before = await Promise.all(files.map(filename => fs.readFile(filename, "utf8")));
  const currentImplementation = "f".repeat(64);
  const input = { ...f.inputFor(), implementationSha256: currentImplementation };
  const prepared = await prepareDevelopmentResearchCase(input);
  assert.equal(prepared.manifest.sourceImplementationSha256, implementation);
  assert.equal(prepared.manifest.implementationSha256, currentImplementation);
  assert.equal(prepared.manifest.sourceValidationResultSha256, prepared.manifest.replayValidationResultSha256);
  const imported = await importDevelopmentResearchCase(input);
  assert.equal(imported.ready.stageId, "literature_survey");
  assert.equal(imported.session.attempts.at(-1)!.preparedInput!.promptSha256, f.probe.request.preparedInput!.promptSha256);
  assert.deepEqual(await Promise.all(files.map(filename => fs.readFile(filename, "utf8"))), before);
  assert.deepEqual(await importDevelopmentResearchCase(input), imported);
  assert.equal(f.calls(), 1);
});

test("tampered raw bytes, wrong origin or a malformed implementation never create a developer case", async t => {
  const f = await fixture(t); await f.dispatch(f.probe);
  await assert.rejects(prepareDevelopmentResearchCase({ ...f.inputFor(), implementationSha256: "not-a-release" }), /explicit current replay implementation/);
  const changed = structuredClone(f.inputFor()); changed.verifiedSnapshot.artifacts[0].content.changed = true;
  await assert.rejects(prepareDevelopmentResearchCase(changed), /revision|snapshot|hydrate/i);
  const saved = await inspectDevelopmentSourceProbe(f.inputFor().source);
  const bytes = JSON.parse(await fs.readFile(saved.paths.response, "utf8"));
  bytes.value.wire.responseText += " altered";
  await fs.writeFile(saved.paths.response, JSON.stringify(bytes));
  await assert.rejects(importDevelopmentResearchCase(f.inputFor()), /hash mismatch/);
  await assert.rejects(fs.stat(path.join(f.outputRoot, "research-cases")), { code: "ENOENT" });
});

test("unknown or actually late responses cannot be imported even with internally rehashed synthetic receipts", async t => {
  const f = await fixture(t); await f.dispatch(f.probe);
  const saved = await inspectDevelopmentSourceProbe(f.inputFor().source);
  const response = JSON.parse(await fs.readFile(saved.paths.response, "utf8"));
  response.value.completedAt = saved.claim!.value.deadlineAt;
  response.sha256 = automaticDigest(response.value);
  const checkpoint = JSON.parse(await fs.readFile(saved.paths.checkpoint, "utf8"));
  checkpoint.value.responseReceiptSha256 = response.sha256; checkpoint.value.completedAt = response.value.completedAt;
  checkpoint.sha256 = automaticDigest(checkpoint.value);
  await fs.writeFile(saved.paths.response, JSON.stringify(response)); await fs.writeFile(saved.paths.checkpoint, JSON.stringify(checkpoint));
  await assert.rejects(importDevelopmentResearchCase(f.inputFor()), /within their exact real claim deadline/);
  await fs.unlink(saved.paths.response); await fs.unlink(saved.paths.checkpoint);
  await assert.rejects(importDevelopmentResearchCase(f.inputFor()), /unknown dispatches/);
  await assert.rejects(fs.stat(path.join(f.outputRoot, "research-cases")), { code: "ENOENT" });
});

test("historical local replay admits an on-time stored answer after wall time passes, never extends the claim", async t => {
  const f = await fixture(t); await f.dispatch(f.probe);
  const saved = await inspectDevelopmentSourceProbe(f.inputFor().source);
  const startedAt = Date.now() - DEFAULT_OPERATION_TIMEOUT_MS - 60_000;
  const claim = JSON.parse(await fs.readFile(saved.paths.claim, "utf8"));
  claim.value.startedAt = startedAt; claim.value.deadlineAt = startedAt + DEFAULT_OPERATION_TIMEOUT_MS; claim.sha256 = automaticDigest(claim.value);
  const response = JSON.parse(await fs.readFile(saved.paths.response, "utf8"));
  response.value.claimSha256 = claim.sha256; response.value.completedAt = startedAt + 1000; response.sha256 = automaticDigest(response.value);
  const checkpoint = JSON.parse(await fs.readFile(saved.paths.checkpoint, "utf8"));
  checkpoint.value.claimSha256 = claim.sha256; checkpoint.value.responseReceiptSha256 = response.sha256; checkpoint.value.completedAt = response.value.completedAt;
  checkpoint.sha256 = automaticDigest(checkpoint.value);
  await fs.writeFile(saved.paths.claim, JSON.stringify(claim)); await fs.writeFile(saved.paths.response, JSON.stringify(response));
  await fs.writeFile(saved.paths.checkpoint, JSON.stringify(checkpoint));
  const imported = await importDevelopmentResearchCase(f.inputFor());
  const current = imported.session.attempts.at(-1)!;
  assert(current.deadlineAt < Date.now()); assert.equal(current.deadlineAt, claim.value.deadlineAt);
  assert.equal(current.manualSubmission!.recordedAt, response.value.completedAt);
  assert.equal(current.response, answer(f.probe)); assert.equal(f.calls(), 1);
});
