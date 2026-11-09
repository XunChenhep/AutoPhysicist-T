/** Offline development-adapter tests only: no registry credentials, network, formal files or real scientific results. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { V4Controller } from "../src/v4/controller.js";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { contextEconomyVersion } from "../src/v4/contextEconomyPolicy.js";
import { manualSourceContext } from "../src/v4/manualSourceStages.js";
import { buildSourcePackage } from "../src/v4/sourcePackage.js";
import { fingerprintForSession, subjectForSession, validateV4Result } from "../src/v4/contract.js";
import { automaticDigest, automaticModelBinding } from "../src/v4/automaticTransport.js";
import { prepareDevelopmentSourceProbe, prepareDevelopmentSourceCorrection, projectDevelopmentSourceCorrectionContext, dispatchDevelopmentSourceProbe, inspectDevelopmentSourceProbe, recoverDevelopmentSourceProbe,
  validateDevelopmentSourceResponse, requireDevelopmentAuthoredValuesPreserved,
  type DevelopmentSourceProbe, type DevelopmentSourceRevisionRecord } from "../src/v4/developmentSourceProbe.js";
import type { V4ProviderRequest, V4Session, V4StageResult, V4Store } from "../src/v4/types.js";
import type { ModelConfig } from "../src/types.js";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { DEFAULT_OPERATION_TIMEOUT_MS } from "../../shared/workflow-timeouts.mjs";
import { PROVIDED_SOURCE_TEST_TEXT, providedSourceTestResult } from "./helpers/v4ProvidedSourceFixture.js";
import { responseCorrectionSource } from "../src/v4/responseCorrectionSource.js";
import { LITERATURE_ASSESSMENT_BINDING } from "../src/v4/literatureAssessmentPolicy.js";
import { IDEA_ASSESSMENT_BINDING } from "../src/v4/ideaAssessmentPolicy.js";
import { DATA_DERIVATION_ASSESSMENT_BINDING } from "../src/v4/dataDerivationAssessmentPolicy.js";
import { rejectedResponseDiagnostic } from "../src/v4/rejectedResponseDiagnostics.js";
import { SOURCE_ASSESSMENT_BINDING } from "../src/v4/sourceAssessmentPolicy.js";

const model: ModelConfig = { id: "offline-model", label: "Synthetic offline model", provider: "openai-compatible", model: "synthetic-only", baseUrl: "https://provider.invalid/v1" };
const bound = automaticModelBinding(model);
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const canonical = (value: unknown): string => Array.isArray(value) ? `[${value.map(canonical).join(",")}]` : value && typeof value === "object"
  ? `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, child]) => `${JSON.stringify(key)}:${canonical(child)}`).join(",")}}` : JSON.stringify(value);
const asRequest = (probe: DevelopmentSourceProbe): V4ProviderRequest => ({ ...structuredClone(probe.request), signal: new AbortController().signal });
const resultFor = (probe: DevelopmentSourceProbe) => providedSourceTestResult(asRequest(probe), manualSourceContext(asRequest(probe)));
const wire = (content: string, status = 200) => new Response(JSON.stringify({ choices: [{ message: { content }, finish_reason: "stop" }],
  usage: { prompt_tokens: 123, completion_tokens: 45 } }), { status });
const nativeAnswer = JSON.stringify({ summary: "Synthetic sparse source assessment only.", read: "all", annotations: [], notes: [], limitations: [] });

async function origin(stageId = "source_formula_ledger", literature = false, idea = false, dataDerivation = false) {
  let saved: V4Session | null = null;
  const store: V4Store = { rootPath: "offline-memory-only", read: async () => structuredClone(saved),
    create: async value => { saved = structuredClone(value); }, commit: async (_id, _revision, value) => { saved = structuredClone(value); } };
  const controller = new V4Controller({ store, stageProtocols: [manualResearchProtocol], provider: { mode: "simulation", complete: async () => { throw new Error("No provider in origin fixture."); } } });
  const seed = await buildSourcePackage({ files: [{ fileName: "synthetic.tex", mediaType: "application/x-tex", contentBase64: Buffer.from(PROVIDED_SOURCE_TEST_TEXT).toString("base64") }] });
  const snapshot = await controller.create({ seed, stageProtocolId: manualResearchProtocol.id, manualProvider: fixedManualProvider(model.id),
    ...(idea ? { ideaAssessmentPolicy: { ...IDEA_ASSESSMENT_BINDING } } : {}),
    ...(dataDerivation ? { dataDerivationAssessmentPolicy: { ...DATA_DERIVATION_ASSESSMENT_BINDING } } : {}),
    ...(literature ? { literatureAssessmentPolicy: { ...LITERATURE_ASSESSMENT_BINDING } } : {}) });
  for (const stage of ["reference_intake", ...(stageId === "source_formula_ledger" ? ["source_resolution_digest"] : [])]) {
    const request: V4ProviderRequest = { sessionId: snapshot.id, attemptId: `fixture-${stage}`, stageId: stage, kind: "author", modelId: model.id,
      ...(snapshot.literatureAssessmentPolicy ? { literatureAssessmentPolicy: { ...snapshot.literatureAssessmentPolicy } } : {}),
      ...(snapshot.ideaAssessmentPolicy ? { ideaAssessmentPolicy: { ...snapshot.ideaAssessmentPolicy } } : {}),
      ...(snapshot.dataDerivationAssessmentPolicy ? { dataDerivationAssessmentPolicy: { ...snapshot.dataDerivationAssessmentPolicy } } : {}),
    ...(snapshot.dataSourceDiscoveryPolicy ? { dataSourceDiscoveryPolicy: { ...snapshot.dataSourceDiscoveryPolicy } } : {}),
    ...(snapshot.retrievalIncrementPolicy ? { retrievalIncrementPolicy: { ...snapshot.retrievalIncrementPolicy } } : {}),
      stageProtocolId: manualResearchProtocol.id, artifacts: structuredClone(snapshot.artifacts), subject: subjectForSession(snapshot),
      inputFingerprint: "a".repeat(64), requiredArtifactKinds: [stage], repairIssues: [], manualProvider: fixedManualProvider(model.id), signal: new AbortController().signal };
    const result = stage === "reference_intake" ? manualResearchProtocol.localIntake!(request)
      : manualResearchProtocol.materialize!(providedSourceTestResult(request, manualSourceContext(request)), request);
    const output = result.artifacts[0];
    snapshot.artifacts.push({ id: `${stage}:${output.kind}`, stageId: stage, kind: output.kind, content: output.content,
      sha256: sha(canonical(output.content)), author: stage === "reference_intake" ? "local_mechanical" : "externally_supplied" });
    snapshot.stages[stage].status = "accepted";
    snapshot.stages[stage].acceptedArtifactIds = [`${stage}:${output.kind}`];
  }
  snapshot.stageId = stageId; snapshot.revision = 15; snapshot.status = "paused"; snapshot.totalRequests = 3;
  snapshot.stages[stageId].status = "active"; snapshot.stages[stageId].requests = 1; snapshot.stages[stageId].calls.author = 1;
  const attemptId = "original-source-author", request: V4ProviderRequest = { sessionId: snapshot.id, attemptId, stageId, kind: "author", modelId: model.id,
    ...(snapshot.literatureAssessmentPolicy ? { literatureAssessmentPolicy: { ...snapshot.literatureAssessmentPolicy } } : {}),
    ...(snapshot.ideaAssessmentPolicy ? { ideaAssessmentPolicy: { ...snapshot.ideaAssessmentPolicy } } : {}),
    ...(snapshot.dataDerivationAssessmentPolicy ? { dataDerivationAssessmentPolicy: { ...snapshot.dataDerivationAssessmentPolicy } } : {}),
    ...(snapshot.dataSourceDiscoveryPolicy ? { dataSourceDiscoveryPolicy: { ...snapshot.dataSourceDiscoveryPolicy } } : {}),
    ...(snapshot.retrievalIncrementPolicy ? { retrievalIncrementPolicy: { ...snapshot.retrievalIncrementPolicy } } : {}),
    stageProtocolId: manualResearchProtocol.id, artifacts: structuredClone(snapshot.artifacts), subject: subjectForSession(snapshot),
    inputFingerprint: fingerprintForSession(snapshot), requiredArtifactKinds: [stageId], repairIssues: [], manualProvider: fixedManualProvider(model.id), signal: new AbortController().signal };
  const preparedInput = manualResearchProtocol.prepare(request);
  preparedInput.prompt += "\nORIGINAL_FROZEN_PROMPT_SENTINEL"; preparedInput.promptSha256 = sha(preparedInput.prompt);
  preparedInput.inputBytes = preparedInput.inputTokenUpperBound = Buffer.byteLength(preparedInput.prompt);
  snapshot.attempts = [{ id: attemptId, commandKey: "original-command", stageId, kind: "author", modelId: model.id, ownerId: "offline-origin", ownerPid: 0,
    status: "waiting_manual", inputFingerprint: request.inputFingerprint, subject: request.subject, startedAt: 1, deadlineAt: 2,
    response: null, responseSha256: null, error: null, preparedInput }];
  snapshot.activeAttemptId = attemptId;
  const record: DevelopmentSourceRevisionRecord = { schemaVersion: "autophysicist-v4-session-revision-v1", sessionId: snapshot.id,
    revision: snapshot.revision, previousSha256: "b".repeat(64), payloadSha256: automaticDigest(snapshot), session: structuredClone(snapshot) };
  controller.dispose();
  return { record, snapshot };
}
function prepare(fixture: Awaited<ReturnType<typeof origin>>, suffix = "one") {
  return prepareDevelopmentSourceProbe({ revisionRecord: fixture.record, verifiedSnapshot: fixture.snapshot, originAttemptId: "original-source-author",
    evaluationId: `v4-devprobe-${suffix}`, attemptId: `dev-attempt-${suffix}`, model: bound, implementationSha256: "c".repeat(64) });
}
async function directory(t: TestContext) {
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-source-probe-"));
  t.after(async () => {
    const parent = path.resolve(os.tmpdir()), resolved = path.resolve(temporary);
    assert(path.relative(parent, resolved) && !path.relative(parent, resolved).startsWith(".."));
    await fs.rm(resolved, { recursive: true, force: true });
  });
  return path.join(temporary, "development-source-probes");
}
const locator = (outputRoot: string, probe: DevelopmentSourceProbe) => ({ outputRoot, caseId: probe.caseId, attemptId: probe.attemptId });
const correctionInput = (f: Awaited<ReturnType<typeof origin>>, prior: DevelopmentSourceProbe, outputRoot: string, suffix = "correction") => ({
  revisionRecord: f.record, verifiedSnapshot: f.snapshot, originAttemptId: f.snapshot.attempts[0].id,
  evaluationId: prior.evaluationId, attemptId: `dev-attempt-${suffix}`, model: bound, implementationSha256: "d".repeat(64), outputRoot, previousAttemptId: prior.attemptId,
});
async function sealed(filename: string, value: unknown) {
  await fs.writeFile(filename, JSON.stringify({ value, sha256: automaticDigest(value) }), { flag: "wx" });
}

test("development preparation retains frozen Source and distinct namespace without reusing or editing the old prompt", async () => {
  for (const stage of ["source_resolution_digest", "source_formula_ledger"]) {
    const fixture = await origin(stage), before = JSON.stringify(fixture), probe = prepare(fixture);
    assert.equal(JSON.stringify(fixture), before);
    assert.deepEqual(probe.request.artifacts, fixture.snapshot.artifacts);
    assert.equal(probe.origin.promptSha256, fixture.snapshot.attempts[0].preparedInput!.promptSha256);
    assert.notEqual(probe.request.inputFingerprint, probe.origin.inputFingerprint);
    assert.equal(probe.request.inputFingerprint, fingerprintForSession({ ...fixture.snapshot, id: probe.evaluationId }));
    assert.equal(probe.origin.totalRequests, 3);
    assert(!probe.request.preparedInput!.prompt.includes("ORIGINAL_FROZEN_PROMPT_SENTINEL"));
    assert.deepEqual(probe.request.preparedInput, manualResearchProtocol.prepare({ ...asRequest(probe), preparedInput: undefined }));
    assert.match(probe.notice, /not a formal reserved attempt/);
    assert.equal(validateDevelopmentSourceResponse(probe, JSON.stringify(resultFor(probe))).disposition, "advance");
  }
});

test("native Source opt-in binds a new fingerprint in the same frozen case without converting legacy probes", async () => {
  for (const stage of ["source_resolution_digest", "source_formula_ledger"]) {
    const fixture = await origin(stage), before = JSON.stringify(fixture), legacy = prepare(fixture, "same-case");
    const input = { revisionRecord: fixture.record, verifiedSnapshot: fixture.snapshot, originAttemptId: "original-source-author",
      evaluationId: legacy.evaluationId, attemptId: "dev-attempt-native", model: bound, implementationSha256: "d".repeat(64), sourceAssessment: "current" as const };
    const native = prepareDevelopmentSourceProbe(input);
    assert.equal(native.caseId, legacy.caseId); assert.equal(native.evaluationId, legacy.evaluationId);
    assert.deepEqual(native.origin, legacy.origin); assert.deepEqual(native.request.artifacts, legacy.request.artifacts);
    assert.deepEqual(native.request.sourceAssessmentPolicy, SOURCE_ASSESSMENT_BINDING);
    assert.equal(legacy.request.sourceAssessmentPolicy, undefined);
    assert.notEqual(native.request.inputFingerprint, legacy.request.inputFingerprint);
    assert.equal(native.request.inputFingerprint, fingerprintForSession({ ...fixture.snapshot, id: native.evaluationId, sourceAssessmentPolicy: { ...SOURCE_ASSESSMENT_BINDING } }));
    assert.deepEqual(prepareDevelopmentSourceProbe(input), native);
    assert.equal(validateDevelopmentSourceResponse(native, nativeAnswer).disposition, "advance");
    assert.throws(() => validateDevelopmentSourceResponse(legacy, nativeAnswer));
    assert.throws(() => validateDevelopmentSourceResponse(native, JSON.stringify(resultFor(legacy))));
    assert.equal(JSON.stringify(fixture), before);
  }
});

test("Source development preserves only an existing Literature binding and rejects a stripped correction before credentials", async t => {
  assert.equal(prepare(await origin(), "legacy-without-literature").request.literatureAssessmentPolicy, undefined);
  const fixture = await origin("source_formula_ledger", true), before = JSON.stringify(fixture), outputRoot = await directory(t);
  const prior = prepare(fixture, "existing-literature");
  assert.deepEqual(prior.request.literatureAssessmentPolicy, LITERATURE_ASSESSMENT_BINDING);
  await dispatchDevelopmentSourceProbe(prior, { outputRoot, resolveModel: async () => model,
    fetch: (async () => wire("invalid synthetic first answer")) as typeof fetch });
  const correction = await prepareDevelopmentSourceCorrection(correctionInput(fixture, prior, outputRoot));
  assert.deepEqual(correction.request.literatureAssessmentPolicy, LITERATURE_ASSESSMENT_BINDING);
  const stripped = structuredClone(correction); delete stripped.request.literatureAssessmentPolicy;
  const { probeSha256: _oldHash, ...unsigned } = stripped; void _oldHash;
  stripped.probeSha256 = automaticDigest(unsigned);
  let resolved = 0, fetched = 0;
  await assert.rejects(dispatchDevelopmentSourceProbe(stripped, { outputRoot,
    resolveModel: async () => { resolved++; return model; }, fetch: (async () => { fetched++; return wire("unused"); }) as typeof fetch }),
  /no longer matches its complete immutable prior receipts/);
  assert.equal(resolved, 0); assert.equal(fetched, 0); assert.equal(JSON.stringify(fixture), before);
});

test("Source development preserves only an existing Idea binding and rejects a stripped correction before credentials", async t => {
  assert.equal(prepare(await origin(), "legacy-without-idea").request.ideaAssessmentPolicy, undefined);
  const fixture = await origin("source_formula_ledger", true, true), before = JSON.stringify(fixture), outputRoot = await directory(t);
  const prior = prepare(fixture, "existing-idea");
  assert.deepEqual(prior.request.ideaAssessmentPolicy, IDEA_ASSESSMENT_BINDING);
  await dispatchDevelopmentSourceProbe(prior, { outputRoot, resolveModel: async () => model,
    fetch: (async () => wire("invalid synthetic first answer")) as typeof fetch });
  const correction = await prepareDevelopmentSourceCorrection(correctionInput(fixture, prior, outputRoot));
  assert.deepEqual(correction.request.ideaAssessmentPolicy, IDEA_ASSESSMENT_BINDING);
  assert.deepEqual(correction.request.literatureAssessmentPolicy, LITERATURE_ASSESSMENT_BINDING);
  const stripped = structuredClone(correction); delete stripped.request.ideaAssessmentPolicy;
  const { probeSha256: _oldHash, ...unsigned } = stripped; void _oldHash;
  stripped.probeSha256 = automaticDigest(unsigned);
  let resolved = 0, fetched = 0;
  await assert.rejects(dispatchDevelopmentSourceProbe(stripped, { outputRoot,
    resolveModel: async () => { resolved++; return model; }, fetch: (async () => { fetched++; return wire("unused"); }) as typeof fetch }),
  /no longer matches its complete immutable prior receipts/);
  assert.equal(resolved, 0); assert.equal(fetched, 0); assert.equal(JSON.stringify(fixture), before);
});

test("Source development preserves the Data and Derivation binding and rejects stripped corrections before credentials", async t => {
  assert.equal(prepare(await origin(), "legacy-without-data-derivation").request.dataDerivationAssessmentPolicy, undefined);
  const fixture = await origin("source_formula_ledger", true, true, true), before = JSON.stringify(fixture), outputRoot = await directory(t);
  const prior = prepare(fixture, "existing-data-derivation");
  assert.deepEqual(prior.request.dataDerivationAssessmentPolicy, DATA_DERIVATION_ASSESSMENT_BINDING);
  await dispatchDevelopmentSourceProbe(prior, { outputRoot, resolveModel: async () => model,
    fetch: (async () => wire("invalid synthetic first answer")) as typeof fetch });
  const correction = await prepareDevelopmentSourceCorrection(correctionInput(fixture, prior, outputRoot));
  assert.deepEqual(correction.request.dataDerivationAssessmentPolicy, DATA_DERIVATION_ASSESSMENT_BINDING);
  assert.deepEqual(correction.request.ideaAssessmentPolicy, IDEA_ASSESSMENT_BINDING);
  const stripped = structuredClone(correction); delete stripped.request.dataDerivationAssessmentPolicy;
  const { probeSha256: _oldHash, ...unsigned } = stripped; void _oldHash;
  stripped.probeSha256 = automaticDigest(unsigned);
  let resolved = 0, fetched = 0;
  await assert.rejects(dispatchDevelopmentSourceProbe(stripped, { outputRoot,
    resolveModel: async () => { resolved++; return model; }, fetch: (async () => { fetched++; return wire("unused"); }) as typeof fetch }),
  /no longer matches its complete immutable prior receipts/);
  assert.equal(resolved, 0); assert.equal(fetched, 0); assert.equal(JSON.stringify(fixture), before);
});

test("Source development refuses a forged Data and Derivation policy even when its snapshot hash is recomputed", async () => {
  const fixture = await origin("source_formula_ledger", false, false, true);
  fixture.snapshot.dataDerivationAssessmentPolicy!.sha256 = "0".repeat(64);
  fixture.record.session = structuredClone(fixture.snapshot); fixture.record.payloadSha256 = automaticDigest(fixture.snapshot);
  assert.throws(() => prepare(fixture, "forged-data-derivation"), /Unknown Data and Derivation assessment policy/);
});

test("native sparse raw receipt recovery is local and leaves the exact legacy failure and usage intact", async t => {
  const fixture = await origin(), before = JSON.stringify(fixture), legacy = prepare(fixture, "retained-case"), outputRoot = await directory(t);
  const old = await dispatchDevelopmentSourceProbe(legacy, { outputRoot, resolveModel: async () => model,
    fetch: (async () => wire("invalid legacy synthetic answer")) as typeof fetch });
  assert.equal(old.status, "validation_failed");
  const retained = await inspectDevelopmentSourceProbe(locator(outputRoot, legacy));
  const native = prepareDevelopmentSourceProbe({ revisionRecord: fixture.record, verifiedSnapshot: fixture.snapshot, originAttemptId: "original-source-author",
    evaluationId: legacy.evaluationId, attemptId: "dev-attempt-native-retained", model: bound, implementationSha256: "d".repeat(64), sourceAssessment: "current" });
  let calls = 0;
  const checkpoint = await dispatchDevelopmentSourceProbe(native, { outputRoot, resolveModel: async () => model,
    fetch: (async () => { calls++; return wire(nativeAnswer); }) as typeof fetch });
  assert.equal(checkpoint.status, "validated_advance"); assert.equal(checkpoint.usage.inputTokens, 123);
  assert.deepEqual(await recoverDevelopmentSourceProbe(locator(outputRoot, native)), checkpoint);
  assert.equal(calls, 1);
  assert.deepEqual(await inspectDevelopmentSourceProbe(locator(outputRoot, legacy)), retained);
  assert.equal(JSON.stringify(fixture), before);
});

test("native correction inherits its sealed profile and cannot convert a legacy rejected answer", async t => {
  const fixture = await origin(), outputRoot = await directory(t), legacy = prepare(fixture, "cannot-convert");
  await dispatchDevelopmentSourceProbe(legacy, { outputRoot, resolveModel: async () => model,
    fetch: (async () => wire("invalid legacy synthetic answer")) as typeof fetch });
  await assert.rejects(prepareDevelopmentSourceCorrection({ ...correctionInput(fixture, legacy, outputRoot), sourceAssessment: "current" }), /cannot change/);
  const native = prepareDevelopmentSourceProbe({ revisionRecord: fixture.record, verifiedSnapshot: fixture.snapshot, originAttemptId: "original-source-author",
    evaluationId: legacy.evaluationId, attemptId: "dev-attempt-native-correction", model: bound, implementationSha256: "d".repeat(64), sourceAssessment: "current" });
  const bad = JSON.stringify({ summary: "Synthetic bad read declaration.", read: "maybe", annotations: [], notes: [], limitations: [] });
  assert.equal((await dispatchDevelopmentSourceProbe(native, { outputRoot, resolveModel: async () => model,
    fetch: (async () => wire(bad)) as typeof fetch })).status, "validation_failed");
  const correction = await prepareDevelopmentSourceCorrection(correctionInput(fixture, native, outputRoot, "native-fix"));
  assert.deepEqual(correction.request.sourceAssessmentPolicy, SOURCE_ASSESSMENT_BINDING);
  assert.equal(correction.request.inputFingerprint, native.request.inputFingerprint);
  assert.equal(correction.request.responseCorrection!.sourceResponse, bad);
  assert.equal(correction.correction!.priorDeveloperClaims.length, 2);
  assert.throws(() => validateDevelopmentSourceResponse(correction, nativeAnswer), /cannot change the already valid summary/);
  const patch = '{"patch":{"read":"all"}}';
  const content = validateDevelopmentSourceResponse(correction, patch).artifacts[0].content as Record<string, unknown>;
  const corrected = content.sourceAuthoring as Record<string, unknown>;
  // Context-economy v2 stores raw + authored + correction only; the merged view is derivable and no longer duplicated.
  assert.equal(Object.hasOwn(corrected, "merged"), contextEconomyVersion(correction.request) < 2);
  if (Object.hasOwn(corrected, "merged")) assert.deepEqual(corrected.merged, { ...JSON.parse(bad), read: "all" });
  assert.equal(content.conciseSummary, "Synthetic bad read declaration.");
  assert.deepEqual((corrected.correction as { replacedSlots: string[] }).replacedSlots, ["read"]);
  assert.equal((await dispatchDevelopmentSourceProbe(correction, { outputRoot, resolveModel: async () => model,
    fetch: (async () => wire(patch)) as typeof fetch })).status, "validated_advance");
});

test("compact origin hydration must match every immutable blob and the complete original revision", async () => {
  const fixture = await origin(), compact = structuredClone(fixture.snapshot) as V4Session & { __v4CompactStorage?: unknown };
  const slots: Array<{ kind: string; index: number; blob: unknown }> = [];
  const add = (kind: string, index: number, value: unknown) => {
    const bytes = JSON.stringify(value), n = slots.length;
    slots.push({ kind, index, blob: { schemaVersion: "v4-blob-ref-v1", sha256: sha(bytes), byteLength: Buffer.byteLength(bytes) } }); return n;
  };
  compact.artifacts.forEach((a, i) => { a.content = { __v4BlobSlot: add("artifact_content", i, a.content) }; });
  compact.attempts.forEach((a, i) => { a.preparedInput = { __v4BlobSlot: add("attempt_prepared_input", i, a.preparedInput) } as never; });
  compact.__v4CompactStorage = { schemaVersion: "v4-compact-session-wire-v1", slots };
  fixture.record.session = compact; fixture.record.payloadSha256 = automaticDigest(compact);
  assert(prepare(fixture));
  fixture.snapshot.artifacts[0].content.changed = true;
  assert.throws(() => prepare(fixture), /immutable blob hash/);
});

test("origin payload, source boundary, author kind, fingerprint and credential-free binding fail closed", async () => {
  for (const mutate of [
    (f: Awaited<ReturnType<typeof origin>>) => { f.record.payloadSha256 = "0".repeat(64); },
    (f: Awaited<ReturnType<typeof origin>>) => { f.snapshot.artifacts[0].sha256 = "0".repeat(64); },
    (f: Awaited<ReturnType<typeof origin>>) => { f.snapshot.attempts[0].kind = "format_repair"; f.record.session = structuredClone(f.snapshot); f.record.payloadSha256 = automaticDigest(f.snapshot); },
    (f: Awaited<ReturnType<typeof origin>>) => { f.snapshot.stageId = "literature_survey"; f.record.session = structuredClone(f.snapshot); f.record.payloadSha256 = automaticDigest(f.snapshot); },
    (f: Awaited<ReturnType<typeof origin>>) => { f.snapshot.attempts[0].inputFingerprint = "f".repeat(64); f.record.session = structuredClone(f.snapshot); f.record.payloadSha256 = automaticDigest(f.snapshot); },
  ]) { const f = await origin(); mutate(f); assert.throws(() => prepare(f)); }
  const f = await origin();
  assert.throws(() => prepareDevelopmentSourceProbe({ revisionRecord: f.record, verifiedSnapshot: f.snapshot, originAttemptId: "original-source-author",
    evaluationId: "v4-devprobe-one", attemptId: "dev-attempt-one", model: { ...bound, apiKey: "must-not-serialize" } as never, implementationSha256: "c".repeat(64) }), /credential-free/);
});

test("development validation preserves the strict original envelope, chunk identity and additive-only materializer gates", async () => {
  const probe = prepare(await origin()), authored = resultFor(probe);
  assert.throws(() => validateDevelopmentSourceResponse(probe, JSON.stringify(authored) + "}"), /complete JSON object/);
  const chunk = structuredClone(authored); chunk.decision.readArtifactIds.push(manualSourceContext(asRequest(probe)).chunks[0].id);
  assert.throws(() => validateDevelopmentSourceResponse(probe, JSON.stringify(chunk)), /decision reference/);
  const extra = structuredClone(authored); (extra.artifacts[0] as unknown as Record<string, unknown>).id = "fake";
  assert.throws(() => validateDevelopmentSourceResponse(probe, JSON.stringify(extra)), /not a declared field/);
  for (const changed of [{ a: [1, 3] }, { a: [1] }, { a: [1, 2], label: "changed" }, { a: [1, 2] }])
    assert.throws(() => requireDevelopmentAuthoredValuesPreserved({ a: [1, 2], label: "authored" }, changed), /Materialization/);
  requireDevelopmentAuthoredValuesPreserved({ a: [1, 2], nested: { x: "same" } }, { a: [1, 2], nested: { x: "same", engineId: "added" } });
  const altered = structuredClone(probe); altered.request.preparedInput!.prompt += "mutation";
  assert.throws(() => validateDevelopmentSourceResponse(altered, JSON.stringify(authored)), /binding changed/);
});

test("one paid-adapter invocation durably claims before resolving credentials and stores raw bytes before validation", async t => {
  const f = await origin(), before = JSON.stringify(f), probe = prepare(f), outputRoot = await directory(t);
  let resolved = 0, sent = 0;
  const response = JSON.stringify(resultFor(probe));
  const result = await dispatchDevelopmentSourceProbe(probe, { outputRoot, resolveModel: async () => {
    resolved++; const saved = await inspectDevelopmentSourceProbe(locator(outputRoot, probe));
    assert.equal(saved.state, "pending_unknown"); assert.equal(saved.claim!.value.requestTimeoutMs, DEFAULT_OPERATION_TIMEOUT_MS);
    assert.equal(saved.claim!.value.deadlineAt - saved.claim!.value.startedAt, 1800000);
    return { ...model, apiKey: "synthetic-key-never-log" };
  }, fetch: async (_url, options) => { sent++; assert.equal((options!.headers as Record<string, string>).Authorization, "Bearer synthetic-key-never-log"); return wire(response); } });
  assert.equal(result.status, "validated_advance"); assert.equal(result.formalAccepted, false); assert.equal(result.publicationReady, false);
  assert.equal(result.usage.inputTokens, 123); assert.equal(result.usage.outputTokens, 45); assert.equal(result.usage.cost, null);
  const saved = await inspectDevelopmentSourceProbe(locator(outputRoot, probe));
  assert.equal(saved.state, "checkpoint"); assert.equal(saved.response!.value.wire.responseText, await wire(response).text());
  for (const filename of [saved.paths.claim, saved.paths.response, saved.paths.checkpoint]) assert(!(await fs.readFile(filename, "utf8")).includes("synthetic-key-never-log"));
  await assert.rejects(fs.stat(saved.paths.lock), { code: "ENOENT" });
  await assert.rejects(dispatchDevelopmentSourceProbe(probe, { outputRoot, resolveModel: async () => { resolved++; return model; }, fetch: async () => { sent++; return wire(response); } }), /already has a durable claim/);
  assert.equal(resolved, 1); assert.equal(sent, 1); assert.equal(JSON.stringify(f), before);
});

test("global exclusive campaign lock prevents simultaneous same-case and different-case paid dispatch", async t => {
  const f = await origin(), first = prepare(f), second = prepare(f, "two"), outputRoot = await directory(t);
  let release!: () => void, entered!: () => void, resolveCount = 0, fetchCount = 0;
  const ready = new Promise<void>(r => { entered = r; }), waiting = new Promise<void>(r => { release = r; });
  const pending = dispatchDevelopmentSourceProbe(first, { outputRoot, resolveModel: async () => { resolveCount++; entered(); await waiting; return model; }, fetch: async () => { fetchCount++; return wire(JSON.stringify(resultFor(first))); } });
  await ready;
  await assert.rejects(dispatchDevelopmentSourceProbe(second, { outputRoot, resolveModel: async () => { resolveCount++; return model; }, fetch: async () => { fetchCount++; return wire("unused"); } }), { code: "EEXIST" });
  release(); assert.equal((await pending).status, "validated_advance"); assert.equal(resolveCount, 1); assert.equal(fetchCount, 1);
});

test("malformed HTTP 200 answer stays a durable validation failure and permits only a new explicit development attempt", async t => {
  const f = await origin(), first = prepare(f), outputRoot = await directory(t);
  const result = await dispatchDevelopmentSourceProbe(first, { outputRoot, resolveModel: async () => model, fetch: async () => wire("{bad") });
  assert.equal(result.status, "validation_failed"); assert.equal(result.hold, false);
  const saved = await inspectDevelopmentSourceProbe(locator(outputRoot, first)); assert(saved.response); assert(saved.checkpoint);
  const next = prepare(f, "two");
  assert.equal((await dispatchDevelopmentSourceProbe(next, { outputRoot, resolveModel: async () => model, fetch: async () => wire(JSON.stringify(resultFor(next))) })).status, "validated_advance");
  assert.equal((await inspectDevelopmentSourceProbe(locator(outputRoot, first))).checkpoint!.sha256, saved.checkpoint!.sha256);
});

test("a scientifically non-advance Source answer is valid but never becomes an advance checkpoint", async t => {
  const probe = prepare(await origin()), outputRoot = await directory(t);
  const authored = { ...resultFor(probe), disposition: "close_evidence_insufficient", artifacts: [], decision: { ...resultFor(probe).decision,
    summary: "Synthetic missing-evidence boundary.", reviewStatus: "complete", remainingClaims: "insufficient", remainingContribution: "insufficient", unresolvedIssues: ["Not enough evidence in this synthetic fixture."] } } as V4StageResult;
  validateV4Result(JSON.stringify(authored), asRequest(probe));
  const result = await dispatchDevelopmentSourceProbe(probe, { outputRoot, resolveModel: async () => model, fetch: async () => wire(JSON.stringify(authored)) });
  assert.equal(result.status, "validated_non_advance"); assert.equal(result.result!.disposition, "close_evidence_insufficient"); assert.equal(result.formalAccepted, false);
});

test("unknown transport and explicit 402 preserve global hold; inspect/recover never make another request", async t => {
  for (const failure of ["unknown", "402"]) {
    const f = await origin(), probe = prepare(f), outputRoot = await directory(t); let calls = 0;
    const result = await dispatchDevelopmentSourceProbe(probe, { outputRoot, resolveModel: async () => model, fetch: async () => {
      calls++; if (failure === "unknown") throw new Error("synthetic-network-loss"); return wire("payment required", 402);
    } });
    assert.equal(result.status, failure === "unknown" ? "outcome_unknown" : "provider_failed"); assert.equal(result.hold, true);
    const saved = await inspectDevelopmentSourceProbe(locator(outputRoot, probe)); assert(await fs.stat(saved.paths.lock));
    assert.deepEqual(await recoverDevelopmentSourceProbe(locator(outputRoot, probe)), result);
    await assert.rejects(dispatchDevelopmentSourceProbe(prepare(f, "other"), { outputRoot, resolveModel: async () => { calls++; return model; }, fetch: async () => { calls++; return wire("never"); } }), { code: "EEXIST" });
    assert.equal(calls, 1);
  }
});

test("missing-response crash remains pending; a fully persisted response recovers locally without another call", async t => {
  const f = await origin(), probe = prepare(f), outputRoot = await directory(t);
  await dispatchDevelopmentSourceProbe(probe, { outputRoot, resolveModel: async () => model, fetch: async () => wire(JSON.stringify(resultFor(probe))) });
  const complete = await inspectDevelopmentSourceProbe(locator(outputRoot, probe));
  for (const includeResponse of [false, true]) {
    const isolated = await directory(t), folder = path.join(isolated, "cases", probe.caseId, probe.attemptId);
    await fs.mkdir(folder, { recursive: true });
    await fs.copyFile(complete.paths.claim, path.join(folder, "claim.json"));
    if (includeResponse) await fs.copyFile(complete.paths.response, path.join(folder, "response.json"));
    await sealed(path.join(isolated, "campaign.lock"), { caseId: probe.caseId, attemptId: probe.attemptId, probeSha256: probe.probeSha256 });
    const recovered = await recoverDevelopmentSourceProbe(locator(isolated, probe));
    assert.equal(recovered!.status, includeResponse ? "validated_advance" : "outcome_unknown");
    assert.equal(recovered!.formalAccepted, false);
    const saved = await inspectDevelopmentSourceProbe(locator(isolated, probe));
    assert.equal(saved.state, includeResponse ? "checkpoint" : "pending_unknown");
    if (!includeResponse) assert(await fs.stat(saved.paths.lock));
  }
});

test("changed model and credential-resolution errors cannot leak a secret or start HTTP", async t => {
  for (const failure of ["changed", "secret-error"]) {
    const probe = prepare(await origin()), outputRoot = await directory(t); let sent = 0;
    const result = await dispatchDevelopmentSourceProbe(probe, { outputRoot, resolveModel: async () => {
      if (failure === "secret-error") throw new Error("PRIVATE_TEST_CREDENTIAL"); return { ...model, baseUrl: "https://different.invalid/v1" };
    }, fetch: async () => { sent++; return wire("unused"); } });
    assert.equal(result.status, "not_dispatched"); assert.equal(sent, 0); assert(!JSON.stringify(result).includes("PRIVATE_TEST_CREDENTIAL"));
    const saved = await inspectDevelopmentSourceProbe(locator(outputRoot, probe)); assert.equal(saved.response, null);
    await assert.rejects(fs.stat(saved.paths.lock), { code: "ENOENT" });
  }
});

test("cancellation before or during credential resolution remains no-dispatch without a hung resolver", async t => {
  for (const before of [true, false]) {
    const probe = prepare(await origin()), outputRoot = await directory(t), abort = new AbortController();
    let resolved = 0, sent = 0;
    if (before) abort.abort();
    const result = await dispatchDevelopmentSourceProbe(probe, { outputRoot, signal: abort.signal, resolveModel: async () => {
      resolved++; abort.abort(); return new Promise<ModelConfig>(() => {});
    }, fetch: async () => { sent++; return wire("unused"); } });
    assert.equal(result.status, "not_dispatched"); assert.equal(sent, 0); assert.equal(resolved, before ? 0 : 1);
  }
});

test("unsafe output roots are rejected before credentials or filesystem writes", async () => {
  const probe = prepare(await origin()); let reads = 0;
  for (const outputRoot of ["relative/development-source-probes", path.resolve("app-data/development-source-probes"), path.resolve("output/not-a-probe-root")])
    await assert.rejects(dispatchDevelopmentSourceProbe(probe, { outputRoot, resolveModel: async () => { reads++; return model; } }), /dedicated absolute/);
  assert.equal(reads, 0);
});

test("same-case correction retains complete rejected bytes and recorded feedback, then uses ordinary format-repair preparation", async t => {
  const f = await origin(), before = JSON.stringify(f), prior = prepare(f), outputRoot = await directory(t);
  const authored = resultFor(prior); (authored.artifacts[0] as unknown as Record<string, unknown>).id = "forbidden-engine-id";
  const raw = JSON.stringify(authored);
  const failed = await dispatchDevelopmentSourceProbe(prior, { outputRoot, resolveModel: async () => model, fetch: async () => wire(raw) });
  assert.equal(failed.status, "validation_failed");
  const previous = await inspectDevelopmentSourceProbe(locator(outputRoot, prior));
  const next = await prepareDevelopmentSourceCorrection(correctionInput(f, prior, outputRoot));
  assert.equal(next.caseId, prior.caseId); assert.equal(next.evaluationId, prior.evaluationId);
  assert.equal(next.request.kind, "format_repair"); assert.equal(next.request.inputFingerprint, prior.request.inputFingerprint);
  assert.deepEqual(next.request.artifacts, prior.request.artifacts); assert.deepEqual(next.request.repairIssues, failed.issues);
  assert.equal(next.request.responseCorrection!.sourceResponse, raw);
  assert.equal(next.request.rejectedResponseDiagnostic!.response, raw);
  assert.equal(next.correction!.previousClaimSha256, previous.claim!.sha256);
  assert.equal(next.correction!.previousResponseReceiptSha256, previous.response!.sha256);
  assert.equal(next.correction!.previousCheckpointSha256, previous.checkpoint!.sha256);
  assert.equal(next.correction!.developerReservationsIncludingThis, 2);
  assert.equal(next.correction!.originalFormalRequestsUnchanged, f.snapshot.totalRequests);
  assert.equal(next.request.remainingReadingBudget!.requests, Math.max(0, prior.request.remainingReadingBudget!.requests - 2));
  assert.match(next.request.preparedInput!.prompt, /CORRECTION ROUND/);
  assert(next.request.preparedInput!.prompt.includes(JSON.stringify(raw)));
  assert(next.request.preparedInput!.prompt.includes(JSON.stringify(failed.issues)));
  assert.deepEqual(next.request.preparedInput, manualResearchProtocol.prepare({ ...asRequest(next), preparedInput: undefined }));
  const projectionInput = { verifiedSnapshot: f.snapshot, previousProbe: prior, previousClaim: previous.claim!.value,
    previousResponse: raw, rejectionIssues: failed.issues, attemptId: next.attemptId, priorDeveloperClaims: next.correction!.priorDeveloperClaims };
  const { snapshot, currentAttempt, rejectedAttempt } = projectDevelopmentSourceCorrectionContext(projectionInput);
  assert.equal(fingerprintForSession(snapshot), next.request.inputFingerprint);
  assert.equal(snapshot.totalRequests, f.snapshot.totalRequests + 2);
  assert.equal(snapshot.stages[snapshot.stageId].requests, f.snapshot.stages[snapshot.stageId].requests + 2);
  assert.equal(snapshot.activeAttemptId, next.attemptId); assert.equal(currentAttempt.preparedInput, undefined);
  assert.equal(rejectedAttempt.response, raw); assert.deepEqual(snapshot.artifacts, f.snapshot.artifacts);
  assert.deepEqual(responseCorrectionSource(snapshot, currentAttempt), next.request.responseCorrection);
  assert.deepEqual(rejectedResponseDiagnostic(rejectedAttempt, snapshot.repairIssues), next.request.rejectedResponseDiagnostic);
  const changed = structuredClone(f.snapshot); changed.totalRequests += 1;
  assert.throws(() => projectDevelopmentSourceCorrectionContext({ ...projectionInput, verifiedSnapshot: changed }), /unchanged original/);
  assert.throws(() => projectDevelopmentSourceCorrectionContext({ ...projectionInput, priorDeveloperClaims: [] }), /failure history/);
  const passed = await dispatchDevelopmentSourceProbe(next, { outputRoot, resolveModel: async () => model, fetch: async () => wire(JSON.stringify(resultFor(next))) });
  assert.equal(passed.status, "validated_advance"); assert.equal(passed.formalAccepted, false);
  assert.deepEqual(await recoverDevelopmentSourceProbe(locator(outputRoot, next)), passed);
  assert.equal((await inspectDevelopmentSourceProbe(locator(outputRoot, prior))).checkpoint!.sha256, previous.checkpoint!.sha256);
  assert.equal(JSON.stringify(f), before);
});

test("correction rejects unknown, provider failure, scientific non-pass, missing or mismatched origin and evaluation", async t => {
  for (const scenario of ["unknown", "provider", "nonpass", "missing", "different-evaluation", "different-origin"]) {
    const f = await origin(), prior = prepare(f), outputRoot = await directory(t);
    if (scenario !== "missing") await dispatchDevelopmentSourceProbe(prior, { outputRoot, resolveModel: async () => model, fetch: async () => {
      if (scenario === "unknown") throw new Error("offline unknown");
      if (scenario === "provider") return wire("payment", 402);
      if (scenario === "nonpass") return wire(JSON.stringify({ ...resultFor(prior), disposition: "close_evidence_insufficient", artifacts: [],
        decision: { ...resultFor(prior).decision, reviewStatus: "complete", remainingClaims: "insufficient", remainingContribution: "insufficient",
          unresolvedIssues: ["Synthetic unresolved evidence."] } }));
      return wire("{bad");
    } });
    const input = correctionInput(f, prior, outputRoot);
    if (scenario === "different-evaluation") input.evaluationId = "v4-devprobe-different";
    if (scenario === "different-origin") {
      const other = await origin(); input.verifiedSnapshot = other.snapshot; input.revisionRecord = other.record;
    }
    await assert.rejects(prepareDevelopmentSourceCorrection(input), scenario);
  }
});

test("second format repair is refused and prior recorded rejection issues are not recomputed under the new implementation", async t => {
  const f = await origin(), prior = prepare(f), outputRoot = await directory(t);
  await dispatchDevelopmentSourceProbe(prior, { outputRoot, resolveModel: async () => model, fetch: async () => wire("{invalid") });
  const next = await prepareDevelopmentSourceCorrection(correctionInput(f, prior, outputRoot));
  assert.notEqual(next.implementationSha256, prior.implementationSha256);
  const failed = await dispatchDevelopmentSourceProbe(next, { outputRoot, resolveModel: async () => model, fetch: async () => wire("{also invalid") });
  assert.equal(failed.status, "validation_failed");
  await assert.rejects(prepareDevelopmentSourceCorrection(correctionInput(f, next, outputRoot, "second")), /first-author|prior format repair/);
  await assert.rejects(prepareDevelopmentSourceCorrection(correctionInput(f, prior, outputRoot, "different-second")), /already reserved its one/);
});

test("correction dispatch rechecks sealed prior provenance and changed case inventory before credentials", async t => {
  for (const scenario of ["forged-binding", "additional-claim"]) {
    const f = await origin(), prior = prepare(f), outputRoot = await directory(t);
    await dispatchDevelopmentSourceProbe(prior, { outputRoot, resolveModel: async () => model, fetch: async () => wire("{invalid") });
    const next = await prepareDevelopmentSourceCorrection(correctionInput(f, prior, outputRoot));
    if (scenario === "forged-binding") {
      next.correction!.previousCheckpointSha256 = "0".repeat(64);
      const { probeSha256: _old, ...unsigned } = next; void _old; next.probeSha256 = automaticDigest(unsigned);
    } else {
      const extra = prepare(f, "extra");
      await dispatchDevelopmentSourceProbe(extra, { outputRoot, resolveModel: async () => model, fetch: async () => wire("{invalid") });
      const counted = await prepareDevelopmentSourceCorrection(correctionInput(f, prior, outputRoot, "counted"));
      assert.equal(counted.correction!.developerReservationsIncludingThis, 3);
      assert.equal(counted.correction!.priorDeveloperClaims.length, 2);
    }
    let resolved = 0, fetched = 0;
    await assert.rejects(dispatchDevelopmentSourceProbe(next, { outputRoot, resolveModel: async () => { resolved++; return model; }, fetch: async () => { fetched++; return wire("unused"); } }), /immutable prior receipts|changed this case/);
    assert.equal(resolved, 0); assert.equal(fetched, 0);
  }
});
