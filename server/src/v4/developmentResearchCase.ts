/** One local import of a timely real Source receipt into an isolated developer
 * case. No credential resolver, HTTP transport, controller command or public
 * research route is exposed here. Acceptance uses original submitManual. */
import { createHash } from "node:crypto";
import { constants, promises as fs } from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { automaticDigest, automaticReportedUsage, decodeAutomaticResponse } from "./automaticTransport.js";
import { V4BlobStore, requireV4BlobDirectory } from "./blobStore.js";
import { CompactSessionStore } from "./compactSessionStore.js";
import { fingerprintForSession } from "./contract.js";
import { V4Controller } from "./controller.js";
import { inspectDevelopmentSourceProbe, prepareDevelopmentSourceProbe, projectDevelopmentSourceCorrectionContext,
  validateDevelopmentSourceResponse, type DevelopmentSourceLocation, type DevelopmentSourceProbe,
  type DevelopmentSourceRevisionRecord } from "./developmentSourceProbe.js";
import { DevelopmentResearchProjects, developmentResearchPaths } from "./developmentResearchProjects.js";
import { manualResearchProtocol } from "./manualResearchProtocol.js";
import { V4SessionStore, V4StoreConflictError } from "./sessionStore.js";
import type { V4Attempt, V4ProviderRequest, V4Session, V4Store } from "./types.js";
import { DEFAULT_OPERATION_TIMEOUT_MS } from "../../../shared/workflow-timeouts.mjs";
import { MODEL_CAPACITY_RESPONSE_BYTES } from "../../../shared/model-capacity.mjs";
import { hasSourceAssessmentPolicy } from "./sourceAssessmentPolicy.js";

const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const equal = (actual: unknown, expected: unknown, message: string): void => {
  if (!isDeepStrictEqual(actual, expected)) throw new Error(message);
};
const notice = "Development-only local replay of a complete response saved within its real claim deadline. Original research records, failed trials, raw answers and scientific identities remain unchanged. Imported Source is not a new provider call, a formal research acceptance, an independent review or publication readiness. No formal allowance was renewed.";
type Inspected = Awaited<ReturnType<typeof inspectDevelopmentSourceProbe>>;
type Complete = Inspected & { claim: NonNullable<Inspected["claim"]>; response: NonNullable<Inspected["response"]>;
  checkpoint: NonNullable<Inspected["checkpoint"]> };
type Sealed<T> = { value: T; sha256: string };

export interface DevelopmentResearchCaseInput {
  source: DevelopmentSourceLocation;
  /** The caller reads the original complete journal chain and hydrates its exact
   * historical revision read-only. The original probe repeats content/hash checks. */
  revisionRecord: DevelopmentSourceRevisionRecord;
  verifiedSnapshot: V4Session;
  /** Current local replay implementation, independently checked by the caller.
   * It may differ from the immutable implementation which dispatched Source. */
  implementationSha256: string;
}
export interface DevelopmentResearchCaseManifest {
  schemaVersion: "v4-development-research-case-v1";
  caseId: string; sessionId: string; attemptId: string; implementationSha256: string; sourceImplementationSha256: string;
  origin: DevelopmentSourceProbe["origin"];
  probeSha256: string; claimSha256: string; responseReceiptSha256: string; checkpointSha256: string;
  rawResponseSha256: string; requestProjectionSha256: string;
  sourceValidationResultSha256: string; replayValidationResultSha256: string;
  historicalReplayAt: number; originalClaimStartedAt: number; originalClaimDeadlineAt: number;
  developmentTaskStartedAt: number; developmentTaskDeadlineAt: number;
  accounting: { originalFormalRequestsUnchanged: number; inheritedUpstreamAttemptIds: string[];
    runtimeRequestProjection: number; sourceStageRequestProjection: number;
    developerClaims: Array<{ attemptId: string; claimSha256: string; checkpointSha256: string;
      status: string; httpStatus: number | null; usage: ReturnType<typeof automaticReportedUsage> }> };
  formalAccepted: false; publicationReady: false; providerCalled: false; notice: string;
}
export interface PreparedDevelopmentResearchCase {
  paths: ReturnType<typeof developmentResearchPaths>;
  manifest: DevelopmentResearchCaseManifest;
  /** Actual controller-produced journal states; no hand-authored accepted artifacts. */
  replayRevisions: V4Session[];
}
export interface DevelopmentResearchCaseReady {
  schemaVersion: "v4-development-research-source-ready-v1";
  caseId: string; sessionId: string; manifestSha256: string; sourceReadyRevision: number;
  sourceReadySnapshotSha256: string; stageId: "literature_survey";
  ledgerArtifactId: string; ledgerArtifactSha256: string;
  formalAccepted: false; publicationReady: false; providerCalled: false; notice: string;
}

function requireComplete(saved: Inspected): asserts saved is Complete {
  if (!saved.claim || !saved.response || !saved.checkpoint) throw new Error("Source replay requires a sealed claim, complete raw receipt and checkpoint; unknown dispatches cannot be imported.");
  const c = saved.claim.value, r = saved.response.value;
  if (!Number.isSafeInteger(c.startedAt) || c.startedAt < 0 || c.requestTimeoutMs !== DEFAULT_OPERATION_TIMEOUT_MS
    || c.deadlineAt - c.startedAt !== DEFAULT_OPERATION_TIMEOUT_MS || r.schemaVersion !== "v4-development-source-response-v1"
    || r.claimSha256 !== saved.claim.sha256 || !Number.isSafeInteger(r.completedAt) || r.completedAt < c.startedAt || r.completedAt >= c.deadlineAt
    || r.interrupted !== false || !r.wire.complete || r.wire.failure !== null || r.wire.httpStatus === null || r.wire.httpStatus < 200 || r.wire.httpStatus >= 300)
    throw new Error("Only complete successful Source responses recorded within their exact real claim deadline may be replayed; no late-answer grant.");
  const cp = saved.checkpoint.value, probe = c.probe;
  if (cp.schemaVersion !== "v4-development-source-checkpoint-v1" || cp.formalAccepted !== false || cp.publicationReady !== false
    || cp.hold || cp.caseId !== probe.caseId || cp.evaluationId !== probe.evaluationId || cp.attemptId !== probe.attemptId
    || cp.probeSha256 !== probe.probeSha256 || cp.claimSha256 !== saved.claim.sha256 || cp.responseReceiptSha256 !== saved.response.sha256
    || cp.completedAt !== r.completedAt)
    throw new Error("Source checkpoint no longer binds its exact developer request and observed response.");
}
async function caseHistory(input: DevelopmentSourceLocation): Promise<DevelopmentResearchCaseManifest["accounting"]["developerClaims"]> {
  const directory = path.join(input.outputRoot, "cases", input.caseId);
  if (!await requireV4BlobDirectory(directory, false)) throw new Error("Development case claims are missing.");
  const names = (await fs.readdir(directory)).sort();
  if (!names.length || names.length > 1000) throw new Error("Development case claim inventory is missing or exceeds its bounded limit.");
  const history: DevelopmentResearchCaseManifest["accounting"]["developerClaims"] = [];
  for (const attemptId of names) {
    const saved = await inspectDevelopmentSourceProbe({ ...input, attemptId });
    if (!saved.claim || !saved.checkpoint || saved.checkpoint.value.hold)
      throw new Error("Pending or held developer claims must be resolved before importing this case.");
    history.push({ attemptId, claimSha256: saved.claim.sha256, checkpointSha256: saved.checkpoint.sha256,
      status: saved.checkpoint.value.status, httpStatus: saved.response?.value.wire.httpStatus ?? null,
      usage: saved.response ? automaticReportedUsage(saved.response.value.wire, saved.claim.value.probe.model.provider)
        : { status: "unknown", inputTokens: null, outputTokens: null, cost: null } });
  }
  return history;
}
function boundAttempt(probe: DevelopmentSourceProbe, claim: Complete["claim"]["value"]): V4Attempt {
  return { id: probe.attemptId, commandKey: "development-receipt-replay-not-a-formal-command", stageId: probe.request.stageId,
    kind: probe.request.kind, modelId: probe.request.modelId, ownerId: "development-receipt-replay", ownerPid: 0,
    status: "waiting_manual", inputFingerprint: probe.request.inputFingerprint, subject: structuredClone(probe.request.subject),
    startedAt: claim.startedAt, deadlineAt: claim.deadlineAt, response: null, responseSha256: null, error: null,
    preparedInput: structuredClone(probe.request.preparedInput!),
    ...(probe.request.workspaceRetrievalBudget ? { workspaceRetrievalBudget: structuredClone(probe.request.workspaceRetrievalBudget) } : {}) };
}
function requestWithoutSignal(request: V4ProviderRequest): Omit<V4ProviderRequest, "signal"> {
  const { signal: _signal, ...data } = request; void _signal; return data;
}

/** Runs only local replay. The provider throws and no command/prepare is used.
 * A protocol wrapper checks the controller's independently reconstructed actual
 * request before calling the unchanged production materializer and validator. */
async function replay(snapshot: V4Session, saved: Complete, rawResponse: string): Promise<V4Session[]> {
  const expected = saved.claim.value.probe.request, revisions = [structuredClone(snapshot)];
  let projectionObserved = false;
  const check = (request: V4ProviderRequest) => {
    equal(requestWithoutSignal(request), expected, "Original controller request projection differs from the real developer probe; no acceptance was imported.");
    projectionObserved = true;
  };
  const store: V4Store = { rootPath: "development-offline-receipt-replay-only",
    read: async id => id === snapshot.id ? structuredClone(revisions.at(-1)!) : null,
    create: async () => { throw new Error("Replay cannot create a scientific task."); },
    commit: async (id, revision, next) => {
      if (id !== snapshot.id || revisions.at(-1)!.revision !== revision || next.id !== id || next.revision !== revision + 1)
        throw new Error("Unexpected development replay transaction.");
      revisions.push(structuredClone(next));
    } };
  const controller = new V4Controller({ store, now: () => saved.response.value.completedAt,
    provider: { mode: "simulation", complete: async () => { throw new Error("Historical receipt replay must never dispatch any provider."); } },
    stageProtocols: [{ ...manualResearchProtocol,
      prepare: () => { throw new Error("Historical receipt replay cannot prepare or reserve another request."); },
      materialize: (result, request) => { check(request); return manualResearchProtocol.materialize!(result, request); },
      validate: (result, request) => { check(request); return manualResearchProtocol.validate(result, request); } }] });
  try {
    const result = await controller.submitManual(snapshot.id, { requestId: `development-replay:${saved.claim.sha256}`,
      attemptId: expected.attemptId, inputFingerprint: expected.inputFingerprint, promptSha256: expected.preparedInput!.promptSha256,
      response: rawResponse, usage: { inputTokens: saved.checkpoint.value.usage.inputTokens, outputTokens: saved.checkpoint.value.usage.outputTokens } });
    if (!projectionObserved || result.stageId !== "literature_survey" || result.terminal || result.activeAttemptId !== null
      || result.stages.source_formula_ledger.status !== "accepted" || result.status !== "paused"
      || result.stageStopBoundary?.afterStageId !== "source_formula_ledger" || !result.stageStopBoundary.paused)
      throw new Error("The original controller did not accept this exact Source response and pause at Literature Survey; no accepted state was synthesized.");
    equal(result.artifacts.slice(0, snapshot.artifacts.length), snapshot.artifacts, "Local replay changed frozen upstream scientific artifacts.");
    const accepted = result.attempts.find(a => a.id === expected.attemptId);
    if (accepted?.status !== "accepted" || accepted.response !== rawResponse || accepted.responseSha256 !== sha(rawResponse)
      || accepted.startedAt !== saved.claim.value.startedAt || accepted.deadlineAt !== saved.claim.value.deadlineAt
      || accepted.manualSubmission?.recordedAt !== saved.response.value.completedAt)
      throw new Error("Local acceptance lost the unchanged actual answer or its observed timely receipt.");
    return revisions;
  } finally { controller.dispose(); }
}

/** Read-only preparation. The caller checks the current source/build release.
 * This is a new local validation record, not a replacement Source checkpoint:
 * a later compatible implementation may validate the retained answer against
 * its original complete request without dispatching or rewriting that request. */
export async function prepareDevelopmentResearchCase(input: DevelopmentResearchCaseInput): Promise<PreparedDevelopmentResearchCase> {
  const paths = developmentResearchPaths(input.source.outputRoot, input.source.caseId);
  const saved = await inspectDevelopmentSourceProbe(input.source); requireComplete(saved);
  const probe = saved.claim.value.probe, original = structuredClone(input.verifiedSnapshot);
  if (!/^[a-f0-9]{64}$/.test(input.implementationSha256)
    || probe.request.stageId !== "source_formula_ledger" || original.stageId !== "source_formula_ledger"
    || saved.checkpoint.value.status !== "validated_advance" || saved.checkpoint.value.issues.length || !saved.checkpoint.value.result)
    throw new Error("Only a validated-advance Ledger receipt and an explicit current replay implementation may initialize a developer continuation.");
  if (original.linkedContinuation || original.capacityPolicyAdoption || original.contextAdmissionAdoption || original.providerInputAdmissionAdoption || original.programAmendmentAdoption || original.contextRecoveryLimit
    || original.forwardCompletion || original.pendingWorkspaceTool || original.terminal
    || ["reference_intake", "source_resolution_digest"].some(id => original.stages[id].status !== "accepted")
    || original.stages.source_formula_ledger.acceptedArtifactIds.length)
    throw new Error("Developer import supports only the unchanged first Source prefix, without migrations, pending tools, terminal state or prior Ledger acceptance.");
  const base = prepareDevelopmentSourceProbe({ revisionRecord: input.revisionRecord, verifiedSnapshot: original,
    originAttemptId: probe.origin.attemptId, evaluationId: probe.evaluationId, attemptId: probe.attemptId,
    model: probe.model, implementationSha256: input.implementationSha256,
    ...(hasSourceAssessmentPolicy(probe.request) ? { sourceAssessment: "current" } : {}) });
  equal(base.origin, probe.origin, "Developer Source origin does not match the original immutable revision.");
  equal(base.request.literatureAssessmentPolicy, probe.request.literatureAssessmentPolicy,
    "Developer Source replay cannot add, remove or change the original Literature assessment binding.");
  equal(base.request.ideaAssessmentPolicy, probe.request.ideaAssessmentPolicy,
    "Developer Source replay cannot add, remove or change the original Idea assessment binding.");
  equal(base.request.dataDerivationAssessmentPolicy, probe.request.dataDerivationAssessmentPolicy,
    "Developer Source replay cannot add, remove or change the original Data and Derivation assessment binding.");
  for (const key of ["dataSourceDiscoveryPolicy", "retrievalIncrementPolicy"] as const) equal(base.request[key], probe.request[key], "Discovery or increment creation policy changed during exact Source replay.");
  equal(base.request.dataSupplyPolicy, probe.request.dataSupplyPolicy, "Data supply policy changed during the exact Source replay.");
  equal(base.request.programAmendmentPolicy, probe.request.programAmendmentPolicy,
    "Developer Source replay cannot add, remove or change the original program amendment binding.");
  equal(base.request.providerInputAdmissionPolicy, probe.request.providerInputAdmissionPolicy,
    "Developer Source replay cannot add, remove or change the original input admission binding.");
  if (base.caseId !== input.source.caseId) throw new Error("Development case identity changed.");
  equal(base.request.artifacts, probe.request.artifacts, "Developer Source upstream authorities changed.");
  const history = await caseHistory(input.source);
  let snapshot: V4Session;
  if (!probe.correction) {
    const { preparedInput: _oldPrepared, ...oldRequest } = probe.request;
    const { preparedInput: _currentPrepared, ...currentRequest } = base.request;
    void _oldPrepared; void _currentPrepared;
    equal(oldRequest, currentRequest, "Recorded first-author request differs from its original immutable input projection.");
    snapshot = structuredClone(original); snapshot.id = probe.evaluationId;
    if (hasSourceAssessmentPolicy(probe.request)) snapshot.sourceAssessmentPolicy = structuredClone(probe.request.sourceAssessmentPolicy!);
    snapshot.attempts = [...snapshot.attempts.filter(a => a.stageId !== snapshot.stageId), boundAttempt(probe, saved.claim.value)];
  } else {
    const c = probe.correction, previous = await inspectDevelopmentSourceProbe({ ...input.source, attemptId: c.previousAttemptId });
    requireComplete(previous);
    const prior = previous.claim.value.probe;
    if (prior.request.kind !== "author" || prior.correction || previous.checkpoint.value.status !== "validation_failed"
      || previous.checkpoint.value.result !== null || !previous.checkpoint.value.issues.length
      || c.previousProbeSha256 !== prior.probeSha256 || c.previousClaimSha256 !== previous.claim.sha256
      || c.previousResponseReceiptSha256 !== previous.response.sha256 || c.previousCheckpointSha256 !== previous.checkpoint.sha256)
      throw new Error("The imported correction does not bind its exact retained rejected author trial.");
    equal(prior.origin, probe.origin, "Source correction changed its original provenance.");
    if (prior.evaluationId !== probe.evaluationId) throw new Error("Source correction changed its scientific identity.");
    const priorRaw = decodeAutomaticResponse(previous.response.value.wire, prior.model.provider).response;
    if (c.previousResponseSha256 !== sha(priorRaw) || c.rejectionIssuesSha256 !== automaticDigest(previous.checkpoint.value.issues))
      throw new Error("Source correction changed its prior raw response or validation feedback.");
    equal(history.filter(row => row.attemptId !== probe.attemptId).map(row => ({ attemptId: row.attemptId,
      claimSha256: row.claimSha256, checkpointSha256: row.checkpointSha256 })),
    c.priorDeveloperClaims.map(({ attemptId, claimSha256, checkpointSha256 }) => ({ attemptId, claimSha256, checkpointSha256 })),
    "Source correction no longer covers the exact complete developer claim inventory.");
    const projected = projectDevelopmentSourceCorrectionContext({ verifiedSnapshot: original, previousProbe: prior,
      previousClaim: previous.claim.value, previousResponse: priorRaw, rejectionIssues: previous.checkpoint.value.issues,
      attemptId: probe.attemptId, priorDeveloperClaims: c.priorDeveloperClaims });
    snapshot = projected.snapshot;
    Object.assign(projected.currentAttempt, boundAttempt(probe, saved.claim.value));
    if (prior.request.workspaceRetrievalBudget) projected.rejectedAttempt.workspaceRetrievalBudget = structuredClone(prior.request.workspaceRetrievalBudget);
  }
  const raw = decodeAutomaticResponse(saved.response.value.wire, probe.model.provider).response;
  if (Buffer.byteLength(raw) > MODEL_CAPACITY_RESPONSE_BYTES) throw new Error("Recorded Source response exceeds its fixed response envelope.");
  const revalidated = validateDevelopmentSourceResponse(probe, raw);
  if (revalidated.disposition !== "advance") throw new Error("Current scientific validation does not permit this Source response to advance.");
  if (input.implementationSha256 === probe.implementationSha256)
    equal(revalidated, saved.checkpoint.value.result, "Recorded Source checkpoint differs from unchanged current scientific validation.");
  equal(automaticReportedUsage(saved.response.value.wire, probe.model.provider), saved.checkpoint.value.usage, "Source provider usage does not match its raw receipt.");
  const startedAt = probe.correction
    ? snapshot.attempts.find(a => a.id === probe.correction!.previousAttemptId)!.startedAt : saved.claim.value.startedAt;
  snapshot.revision = 0; snapshot.createdAt = startedAt; snapshot.lastObservedAt = saved.claim.value.startedAt;
  snapshot.deadlineAt = startedAt + original.limits.taskMs;
  if (!Number.isSafeInteger(snapshot.deadlineAt) || saved.response.value.completedAt >= snapshot.deadlineAt)
    throw new Error("The new development scope's fixed task deadline cannot contain its observed Source receipt.");
  snapshot.stages.source_formula_ledger.startedAt = startedAt;
  if (saved.response.value.completedAt >= startedAt + original.limits.stageMs)
    throw new Error("Source receipt exceeds the fixed development stage window; its clock is not renewed on import.");
  snapshot.activeAttemptId = probe.attemptId; snapshot.activeCommandKey = null; snapshot.commands = [];
  snapshot.status = "ready"; snapshot.forwardOperatorPaused = false; snapshot.nextCallKind = probe.request.kind;
  snapshot.nextEligibleAt = saved.response.value.completedAt;
  snapshot.stageStopBoundary = { afterStageId: "source_formula_ledger", paused: false };
  if (fingerprintForSession(snapshot) !== probe.request.inputFingerprint) throw new Error("Reconstructed developer session changed the real probe fingerprint.");
  const revisions = await replay(snapshot, saved, raw);
  const manifest: DevelopmentResearchCaseManifest = { schemaVersion: "v4-development-research-case-v1", caseId: probe.caseId,
    sessionId: probe.evaluationId, attemptId: probe.attemptId, implementationSha256: input.implementationSha256,
    sourceImplementationSha256: probe.implementationSha256, origin: structuredClone(probe.origin),
    probeSha256: probe.probeSha256, claimSha256: saved.claim.sha256, responseReceiptSha256: saved.response.sha256,
    checkpointSha256: saved.checkpoint.sha256, rawResponseSha256: sha(raw), requestProjectionSha256: automaticDigest(probe.request),
    sourceValidationResultSha256: automaticDigest(saved.checkpoint.value.result), replayValidationResultSha256: automaticDigest(revalidated),
    historicalReplayAt: saved.response.value.completedAt, originalClaimStartedAt: saved.claim.value.startedAt,
    originalClaimDeadlineAt: saved.claim.value.deadlineAt, developmentTaskStartedAt: startedAt, developmentTaskDeadlineAt: snapshot.deadlineAt,
    accounting: { originalFormalRequestsUnchanged: original.totalRequests,
      inheritedUpstreamAttemptIds: original.attempts.filter(a => a.stageId !== original.stageId).map(a => a.id),
      runtimeRequestProjection: snapshot.totalRequests, sourceStageRequestProjection: snapshot.stages.source_formula_ledger.requests,
      developerClaims: history }, formalAccepted: false, publicationReady: false, providerCalled: false, notice };
  return { paths, manifest, replayRevisions: revisions };
}

async function readSealed<T>(filename: string): Promise<Sealed<T> | null> {
  try {
    if (!await requireV4BlobDirectory(path.dirname(filename), false)) return null;
    const before = await fs.lstat(filename);
    if (!before.isFile() || before.isSymbolicLink() || before.size > 4 * 1024 * 1024) throw new Error("Unsafe developer case manifest.");
    const file = await fs.open(filename, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
      const opened = await file.stat();
      if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino || opened.size !== before.size) throw new Error("Developer case record changed during read.");
      const value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(await file.readFile())) as Sealed<T>;
      if (!value || Object.keys(value).sort().join() !== "sha256,value" || value.sha256 !== automaticDigest(value.value)) throw new Error("Developer case record hash mismatch.");
      return value;
    } finally { await file.close(); }
  } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return null; throw error; }
}
async function writeExact<T>(filename: string, value: T): Promise<Sealed<T>> {
  const record = { value, sha256: automaticDigest(value) };
  await requireV4BlobDirectory(path.dirname(filename), true);
  let file;
  try { file = await fs.open(filename, "wx", 0o600); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    const existing = await readSealed<T>(filename);
    equal(existing, record, "This developer case already has a different immutable import binding.");
    return existing!;
  }
  try { await file.writeFile(JSON.stringify(record)); await file.sync(); } finally { await file.close(); }
  return record;
}
export function developmentResearchStore(outputRoot: string, caseId: string): CompactSessionStore {
  const paths = developmentResearchPaths(outputRoot, caseId);
  return new CompactSessionStore({ store: new V4SessionStore(paths.sessions), blobs: new V4BlobStore({ rootPath: paths.blobs }) });
}

/** Idempotent local publication of controller-produced revisions. A crash may
 * leave an exact prefix; a later call checks that prefix instead of overwriting
 * it. No provider is resolved or contacted, including during local recovery. */
export async function importDevelopmentResearchCase(input: DevelopmentResearchCaseInput) {
  const prepared = await prepareDevelopmentResearchCase(input), { paths, manifest, replayRevisions } = prepared;
  const sealed = await writeExact(paths.manifest, manifest), store = developmentResearchStore(input.source.outputRoot, input.source.caseId);
  const completed = replayRevisions.at(-1)!, ledger = completed.artifacts.find(a => a.id === "source_formula_ledger:source_formula_ledger")!;
  const ready: DevelopmentResearchCaseReady = { schemaVersion: "v4-development-research-source-ready-v1", caseId: manifest.caseId,
    sessionId: manifest.sessionId, manifestSha256: sealed.sha256, sourceReadyRevision: completed.revision,
    sourceReadySnapshotSha256: automaticDigest(completed), stageId: "literature_survey", ledgerArtifactId: ledger.id, ledgerArtifactSha256: ledger.sha256,
    formalAccepted: false, publicationReady: false, providerCalled: false, notice };
  const savedReady = await readSealed<DevelopmentResearchCaseReady>(paths.ready);
  if (savedReady) {
    equal(savedReady.value, ready, "The existing developer Source checkpoint belongs to another replay.");
    const current = await store.read(manifest.sessionId);
    if (!current || current.revision < ready.sourceReadyRevision || !current.artifacts.some(a => a.id === ledger.id && a.sha256 === ledger.sha256))
      throw new Error("Developer case journal no longer retains its imported Source authority.");
    return { ready: savedReady.value, paths, session: current };
  }
  for (const revision of replayRevisions) {
    const current = await store.read(manifest.sessionId);
    if (current && current.revision >= revision.revision) {
      const expected = replayRevisions.find(item => item.revision === current.revision);
      equal(current, expected, "Incomplete developer import has an unexpected journal state; nothing was overwritten.");
      continue;
    }
    try {
      if (revision.revision === 0) await store.create(revision);
      else {
        equal(current, replayRevisions[revision.revision - 1], "Developer import lost its exact preceding controller revision.");
        await store.commit(manifest.sessionId, revision.revision - 1, revision);
      }
    } catch (error) {
      if (!(error instanceof V4StoreConflictError)) throw error;
      const raced = await store.read(manifest.sessionId);
      equal(raced, replayRevisions.find(item => item.revision === raced?.revision), "Concurrent developer import differs from this immutable replay.");
    }
  }
  equal(await store.read(manifest.sessionId), completed, "Developer Source import did not retain the exact controller-produced checkpoint.");
  const projects = new DevelopmentResearchProjects(input.source.outputRoot, { caseId: manifest.caseId, sessionId: manifest.sessionId });
  const project = await projects.create(paths.workspace, manifest.sessionId);
  if (project.selectedModelId === null) await projects.update(project.id, project.revision, next => { next.selectedModelId = input.verifiedSnapshot.manualProvider!.modelId; });
  await writeExact(paths.ready, ready);
  return { ready, paths, session: completed };
}
