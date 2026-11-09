import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { ModelConfig } from "../types.js";
import type { V4Attempt, V4ProviderRequest, V4Session, V4StageResult } from "./types.js";
import { effectiveManualProvider, fingerprintForSession, stageContract, subjectForSession, validateV4Result } from "./contract.js";
import { decodeManualResearchResponse, manualResearchProtocol } from "./manualResearchProtocol.js";
import { researchContextReadingHistory } from "./researchContext.js";
import { hasForwardRuntimePolicy, remainingTaskRequests, stageCallLimit } from "./forwardRuntimePolicy.js";
import { requireV4BlobDirectory, validateV4BlobRef } from "./blobStore.js";
import { automaticDigest, automaticModelBinding, automaticReportedUsage, decodeAutomaticResponse, dispatchAutomaticOnce, verifyAutomaticInput,
  type V4AutomaticModel, type V4AutomaticUsage, type V4AutomaticWireResponse } from "./automaticTransport.js";
import { DEFAULT_OPERATION_TIMEOUT_MS } from "../../../shared/workflow-timeouts.mjs";
import { MODEL_CAPACITY_RESPONSE_BYTES } from "../../../shared/model-capacity.mjs";
import { responseCorrectionSource } from "./responseCorrectionSource.js";
import { rejectedResponseDiagnostic } from "./rejectedResponseDiagnostics.js";
import { hasSourceAssessmentPolicy, SOURCE_ASSESSMENT_BINDING } from "./sourceAssessmentPolicy.js";
import { hasLiteratureAssessmentPolicy } from "./literatureAssessmentPolicy.js";
import { hasIdeaAssessmentPolicy } from "./ideaAssessmentPolicy.js";
import { hasDataDerivationAssessmentPolicy } from "./dataDerivationAssessmentPolicy.js";
import { hasProgramAmendmentPolicy } from "./programAmendmentPolicy.js";
import { hasDataSupplyPolicy } from "./dataSupplyPolicy.js";
import { hasProviderInputAdmission } from "./providerInputAdmission.js";

const hash = (value: string) => createHash("sha256").update(value, "utf8").digest("hex");
const sourceStages = ["source_resolution_digest", "source_formula_ledger"];
const notice = "Development-only Source validation, not a formal reserved attempt, accepted artifact, scientific pass, new research task, or renewed formal allowance. Original research records remain unchanged.";
type RequestData = Omit<V4ProviderRequest, "signal">;
export interface DevelopmentSourceRevisionRecord {
  schemaVersion: "autophysicist-v4-session-revision-v1";
  sessionId: string; revision: number; previousSha256: string | null; payloadSha256: string;
  session: V4Session;
}
export interface DevelopmentSourceProbe {
  schemaVersion: "v4-development-source-probe-v1";
  caseId: string; evaluationId: string; attemptId: string; implementationSha256: string;
  model: V4AutomaticModel; request: RequestData; probeSha256: string;
  correction?: {
    schemaVersion: "v4-development-source-correction-v1";
    previousAttemptId: string; previousProbeSha256: string; previousClaimSha256: string;
    previousResponseReceiptSha256: string; previousCheckpointSha256: string;
    previousResponseSha256: string; rejectionIssuesSha256: string;
    priorDeveloperClaims: Array<{ attemptId: string; claimSha256: string; checkpointSha256: string; kind: "author" | "format_repair" }>;
    developerReservationsIncludingThis: number; originalFormalRequestsUnchanged: number;
    notice: string;
  };
  origin: { sessionId: string; revision: number; payloadSha256: string; hydratedSnapshotSha256: string;
    attemptId: string; inputFingerprint: string; promptSha256: string; preparedInputSha256: string;
    upstreamSha256: string; artifactIdentities: Array<{ id: string; sha256: string }>;
    totalRequests: number };
  notice: string;
}
export interface DevelopmentSourceCheckpoint {
  schemaVersion: "v4-development-source-checkpoint-v1";
  caseId: string; evaluationId: string; attemptId: string; probeSha256: string; claimSha256: string;
  responseReceiptSha256: string | null;
  status: "validated_advance" | "validated_non_advance" | "validation_failed" | "provider_failed" | "not_dispatched" | "outcome_unknown";
  formalAccepted: false; publicationReady: false; hold: boolean;
  issues: string[]; result: V4StageResult | null; usage: V4AutomaticUsage;
  completedAt: number; notice: string;
}
interface Claim {
  schemaVersion: "v4-development-source-claim-v1"; probe: DevelopmentSourceProbe;
  startedAt: number; deadlineAt: number; requestTimeoutMs: number;
}
interface ResponseReceipt {
  schemaVersion: "v4-development-source-response-v1"; claimSha256: string; completedAt: number;
  wire: V4AutomaticWireResponse; interrupted: boolean;
}
type Sealed<T> = { value: T; sha256: string };
export interface DevelopmentSourceLocation { outputRoot: string; caseId: string; attemptId: string }
const unknownUsage = (): V4AutomaticUsage => ({ status: "unknown", inputTokens: null, outputTokens: null, cost: null });
function requireJson(value: unknown, depth = 0, ancestors = new Set<object>()): void {
  if (value === null || typeof value === "string" || typeof value === "boolean" || typeof value === "number" && Number.isFinite(value)) return;
  if (!value || typeof value !== "object" || depth > 64 || ancestors.has(value)
    || !Array.isArray(value) && ![Object.prototype, null].includes(Object.getPrototypeOf(value))) throw new Error("Development inputs must be finite, bounded plain JSON.");
  ancestors.add(value);
  for (const child of Object.values(value)) requireJson(child, depth + 1, ancestors);
  ancestors.delete(value);
}
/** Same additive-only invariant as the controller. Deliberately not a scientific normalizer. */
export function requireDevelopmentAuthoredValuesPreserved(original: unknown, materialized: unknown): void {
  if (Array.isArray(original)) {
    if (!Array.isArray(materialized) || materialized.length !== original.length) throw new Error("Materialization changed an authored array.");
    original.forEach((item, index) => requireDevelopmentAuthoredValuesPreserved(item, materialized[index]));
  } else if (original !== null && typeof original === "object") {
    if (!materialized || typeof materialized !== "object" || Array.isArray(materialized)) throw new Error("Materialization replaced an authored record.");
    for (const [key, value] of Object.entries(original)) {
      if (!Object.hasOwn(materialized, key)) throw new Error("Materialization removed an authored field.");
      requireDevelopmentAuthoredValuesPreserved(value, (materialized as Record<string, unknown>)[key]);
    }
  } else if (!Object.is(original, materialized)) throw new Error("Materialization changed an authored value.");
}
function verifyHydratedSnapshot(record: DevelopmentSourceRevisionRecord, snapshot: V4Session): void {
  requireJson(record); requireJson(snapshot);
  if (record.schemaVersion !== "autophysicist-v4-session-revision-v1" || record.sessionId !== snapshot.id
    || record.revision !== snapshot.revision || !Number.isSafeInteger(record.revision) || record.revision < 0
    || record.payloadSha256 !== automaticDigest(record.session)) throw new Error("Original revision payload hash or identity mismatch.");
  const encoded = structuredClone(snapshot) as V4Session & { __v4CompactStorage?: unknown };
  const descriptor = (record.session as V4Session & { __v4CompactStorage?: unknown }).__v4CompactStorage;
  if (descriptor !== undefined) {
    const compact = descriptor as { schemaVersion: string; slots: Array<{ kind: string; index: number; blob: unknown }> };
    if (!compact || Object.keys(compact).sort().join() !== "schemaVersion,slots" || compact.schemaVersion !== "v4-compact-session-wire-v1"
      || !Array.isArray(compact.slots)) throw new Error("Original compact revision descriptor is invalid.");
    const expected = snapshot.artifacts.length + snapshot.attempts.reduce((sum, a) => sum + (a.response !== null ? 1 : 0) + (a.preparedInput ? 1 : 0), 0);
    if (compact.slots.length !== expected) throw new Error("Original compact payload inventory is incomplete.");
    const seen = new Set<string>();
    compact.slots.forEach((slot, number) => {
      if (!slot || Object.keys(slot).sort().join() !== "blob,index,kind" || !Number.isSafeInteger(slot.index) || slot.index < 0 || !validateV4BlobRef(slot.blob))
        throw new Error("Original compact payload reference is invalid.");
      const key = `${slot.kind}:${slot.index}`;
      if (seen.has(key)) throw new Error("Duplicate original compact payload slot."); seen.add(key);
      const artifact = encoded.artifacts[slot.index], attempt = encoded.attempts[slot.index];
      const value = slot.kind === "artifact_content" ? artifact?.content : slot.kind === "attempt_response" ? attempt?.response
        : slot.kind === "attempt_prepared_input" ? attempt?.preparedInput : undefined;
      if (value === undefined) throw new Error("Unknown or missing original compact payload.");
      const bytes = JSON.stringify(value);
      if (hash(bytes) !== slot.blob.sha256 || Buffer.byteLength(bytes) !== slot.blob.byteLength) throw new Error("Hydrated original payload differs from its immutable blob hash.");
      if (slot.kind === "artifact_content") artifact.content = { __v4BlobSlot: number };
      else if (slot.kind === "attempt_response") attempt.response = `v4-blob-slot:${number}`;
      else attempt.preparedInput = { __v4BlobSlot: number } as unknown as NonNullable<typeof attempt.preparedInput>;
    });
    encoded.__v4CompactStorage = structuredClone(descriptor);
  }
  if (!isDeepStrictEqual(encoded, record.session)) throw new Error("Verified snapshot does not exactly hydrate the original revision.");
}
function publicModel(model: V4AutomaticModel): V4AutomaticModel {
  const clean = automaticModelBinding({ id: model.id, label: "Development binding", provider: model.provider, model: model.model, baseUrl: model.baseUrl,
    ...(model.temperature === null ? {} : { temperatureOverride: model.temperature }) });
  if (!isDeepStrictEqual(clean, model)) throw new Error("Only the exact credential-free fixed-capacity model binding is allowed.");
  return clean;
}
export function prepareDevelopmentSourceProbe(input: {
  revisionRecord: DevelopmentSourceRevisionRecord; verifiedSnapshot: V4Session; originAttemptId: string;
  evaluationId: string; attemptId: string; model: V4AutomaticModel; implementationSha256: string;
  /** Explicit new development request profile only; never rewrites its origin or an old answer. */
  sourceAssessment?: "current";
}): DevelopmentSourceProbe {
  verifyHydratedSnapshot(input.revisionRecord, input.verifiedSnapshot);
  if (input.sourceAssessment !== undefined && input.sourceAssessment !== "current") throw new Error("Source assessment requires the explicit current development profile.");
  if (input.verifiedSnapshot.dataDerivationAssessmentAdoption || input.verifiedSnapshot.providerInputAdmissionAdoption || input.verifiedSnapshot.programAmendmentAdoption)
    throw new Error("Checkpoint protocol adoption is session-bound. This development probe cannot clone or reinterpret an adopted session.");
  hasSourceAssessmentPolicy(input.verifiedSnapshot);
  hasLiteratureAssessmentPolicy(input.verifiedSnapshot);
  hasIdeaAssessmentPolicy(input.verifiedSnapshot);
  hasDataDerivationAssessmentPolicy(input.verifiedSnapshot);
  hasProgramAmendmentPolicy(input.verifiedSnapshot);
  hasDataSupplyPolicy(input.verifiedSnapshot);
  hasProviderInputAdmission(input.verifiedSnapshot);
  const snapshot = structuredClone(input.verifiedSnapshot), attempt = snapshot.attempts.find(a => a.id === input.originAttemptId);
  const model = publicModel(input.model), provider = effectiveManualProvider(snapshot);
  if (!/^v4-devprobe-[A-Za-z0-9][A-Za-z0-9_-]{0,100}$/.test(input.evaluationId) || !/^dev-attempt-[A-Za-z0-9][A-Za-z0-9_-]{0,100}$/.test(input.attemptId)
    || !/^[a-f0-9]{64}$/.test(input.implementationSha256) || snapshot.id === input.evaluationId || snapshot.attempts.some(a => a.id === input.attemptId))
    throw new Error("A new explicit development namespace, attempt and implementation hash are required.");
  if (!sourceStages.includes(snapshot.stageId) || snapshot.stageProtocolId !== manualResearchProtocol.id || snapshot.terminal
    || !attempt || attempt.stageId !== snapshot.stageId || attempt.kind !== "author" || attempt.status !== "waiting_manual"
    || snapshot.activeAttemptId !== attempt.id || snapshot.repairIssues.length || attempt.response !== null || attempt.responseSha256 !== null
    || snapshot.attempts.filter(a => a.stageId === snapshot.stageId).length !== 1 || !attempt.preparedInput)
    throw new Error("Use the original first-author waiting-manual Source revision, not a terminal, repair, reading or downstream snapshot.");
  if (attempt.inputFingerprint !== fingerprintForSession(snapshot) || !isDeepStrictEqual(attempt.subject, subjectForSession(snapshot))
    || !provider || provider.modelId !== model.id || attempt.modelId !== model.id
    || ["contextTokens", "maxOutputTokens", "safetyTokens"].some(k => provider[k as keyof typeof provider] !== model[k as keyof typeof model]))
    throw new Error("Original frozen inputs, subject or selected model capacity do not match.");
  verifyAutomaticInput(attempt.preparedInput);
  const context: V4Session = { ...snapshot, id: input.evaluationId,
    ...(input.sourceAssessment === "current" ? { sourceAssessmentPolicy: { ...SOURCE_ASSESSMENT_BINDING } } : {}) };
  const policyKeys = ["responseRecoveryPolicy", "stageContinuityPolicy", "evidenceIntegrityPolicy", "forwardRuntimePolicy", "contextRecoveryPolicy",
    "flowHardeningPolicy", "programAmendmentPolicy", "dataSupplyPolicy", "dataSourceDiscoveryPolicy", "retrievalIncrementPolicy", "contributionEvidencePolicy", "contextAdmissionPolicy", "providerInputAdmissionPolicy", "contextEconomyPolicy", "contextRecoveryLimit", "forwardCompletion", "sourceAssessmentPolicy", "literatureAssessmentPolicy", "ideaAssessmentPolicy", "dataDerivationAssessmentPolicy"] as const;
  const policies = Object.fromEntries(policyKeys.filter(k => context[k] !== undefined).map(k => [k, structuredClone(context[k])]));
  const request: V4ProviderRequest = {
    ...policies, sessionId: input.evaluationId, attemptId: input.attemptId, stageProtocolId: snapshot.stageProtocolId,
    stageId: snapshot.stageId, kind: "author", modelId: attempt.modelId, inputFingerprint: fingerprintForSession(context),
    subject: structuredClone(attempt.subject), artifacts: structuredClone(snapshot.artifacts), requiredArtifactKinds: [...stageContract(snapshot.stageId).requiredArtifactKinds],
    repairIssues: [], signal: new AbortController().signal, manualProvider: structuredClone(provider),
    contextReadingHistory: researchContextReadingHistory(snapshot),
    ...(snapshot.contextAdmissionPolicy ? { contextRiskProbeUsed: false } : {}),
    ...(attempt.workspaceRetrievalBudget ? { workspaceRetrievalBudget: structuredClone(attempt.workspaceRetrievalBudget) } : {}),
    remainingReadingBudget: {
      requests: Math.min(hasForwardRuntimePolicy(snapshot) ? remainingTaskRequests(snapshot, snapshot.stageId, "author") : snapshot.limits.taskRequests - snapshot.totalRequests,
        snapshot.limits.stageRequests - snapshot.stages[snapshot.stageId].requests),
      artifactAccess: stageCallLimit(snapshot, "artifact_access") - snapshot.stages[snapshot.stageId].calls.artifact_access,
      scientificRepairs: stageCallLimit(snapshot, "scientific_repair") - snapshot.stages[snapshot.stageId].calls.scientific_repair,
    },
  };
  // This is newly prepared development input, not a replacement of the saved formal prompt.
  request.preparedInput = manualResearchProtocol.prepare(request);
  verifyAutomaticInput(request.preparedInput);
  const { signal: _signal, ...data } = request; void _signal;
  const origin = { sessionId: snapshot.id, revision: snapshot.revision, payloadSha256: input.revisionRecord.payloadSha256,
    hydratedSnapshotSha256: automaticDigest(snapshot), attemptId: attempt.id, inputFingerprint: attempt.inputFingerprint,
    promptSha256: attempt.preparedInput.promptSha256, preparedInputSha256: automaticDigest(attempt.preparedInput),
    upstreamSha256: automaticDigest(snapshot.artifacts), artifactIdentities: snapshot.artifacts.map(({ id, sha256 }) => ({ id, sha256 })), totalRequests: snapshot.totalRequests };
  const unsigned = { schemaVersion: "v4-development-source-probe-v1" as const,
    caseId: automaticDigest({ sessionId: origin.sessionId, revision: origin.revision, attemptId: origin.attemptId, payloadSha256: origin.payloadSha256 }),
    evaluationId: input.evaluationId, attemptId: input.attemptId, implementationSha256: input.implementationSha256, model, request: data, origin, notice };
  return { ...unsigned, probeSha256: automaticDigest(unsigned) };
}

async function knownCaseClaims(input: DevelopmentSourceLocation, excludeAttemptId?: string) {
  const directory = path.dirname(location(input).directory);
  if (!await requireV4BlobDirectory(directory, false)) return [];
  const names = (await fs.readdir(directory)).filter(name => name !== excludeAttemptId).sort();
  if (names.length > 1000) throw new Error("Development case history exceeds the bounded inspection inventory.");
  const claims: NonNullable<DevelopmentSourceProbe["correction"]>["priorDeveloperClaims"] = [];
  for (const attemptId of names) {
    const saved = await inspectDevelopmentSourceProbe({ ...input, attemptId });
    if (!saved.claim || !saved.checkpoint || saved.checkpoint.value.hold
      || !["author", "format_repair"].includes(saved.claim.value.probe.request.kind))
      throw new Error("An incomplete or held development case claim prevents a new correction.");
    claims.push({ attemptId, claimSha256: saved.claim.sha256, checkpointSha256: saved.checkpoint.sha256,
      kind: saved.claim.value.probe.request.kind as "author" | "format_repair" });
  }
  return claims;
}
async function knownRejectedAuthor(input: DevelopmentSourceLocation) {
  const saved = await inspectDevelopmentSourceProbe(input), c = saved.claim, r = saved.response, s = saved.checkpoint;
  if (!c || !r || !s || c.value.probe.request.kind !== "author" || c.value.probe.correction
    || s.value.schemaVersion !== "v4-development-source-checkpoint-v1" || r.value.schemaVersion !== "v4-development-source-response-v1"
    || s.value.status !== "validation_failed" || s.value.hold || s.value.result !== null || s.value.formalAccepted !== false
    || !Array.isArray(s.value.issues) || !s.value.issues.length || s.value.issues.some(issue => typeof issue !== "string" || !issue.trim())
    || s.value.probeSha256 !== c.value.probe.probeSha256 || s.value.caseId !== input.caseId || s.value.attemptId !== input.attemptId
    || r.value.wire.httpStatus !== 200 || !r.value.wire.complete || r.value.wire.failure || r.value.interrupted !== false
    || r.value.completedAt < c.value.startedAt || r.value.completedAt >= c.value.deadlineAt)
    throw new Error("Correction requires one complete on-time HTTP 200 first-author validation failure, never unknown, provider failure, scientific non-pass or a prior format repair.");
  const decoded = decodeAutomaticResponse(r.value.wire, c.value.probe.model.provider);
  if (Buffer.byteLength(decoded.response) > MODEL_CAPACITY_RESPONSE_BYTES) throw new Error("The prior complete answer exceeds the fixed response envelope.");
  return { saved, claim: c, response: r, checkpoint: s, decoded };
}
/** Pure diagnostic projection. Callers must authenticate the prior sealed records separately; this grants no research authority. */
export function projectDevelopmentSourceCorrectionContext(input: {
  verifiedSnapshot: V4Session; previousProbe: DevelopmentSourceProbe; previousClaim: { startedAt: number; deadlineAt: number };
  previousResponse: string; rejectionIssues: string[]; attemptId: string;
  priorDeveloperClaims: NonNullable<DevelopmentSourceProbe["correction"]>["priorDeveloperClaims"];
}): { snapshot: V4Session; currentAttempt: V4Attempt; rejectedAttempt: V4Attempt } {
  const prior = input.previousProbe, history = input.priorDeveloperClaims;
  verifyProbe(prior);
  if (prior.request.kind !== "author" || automaticDigest(input.verifiedSnapshot) !== prior.origin.hydratedSnapshotSha256
    || input.attemptId === prior.attemptId || !/^dev-attempt-[A-Za-z0-9][A-Za-z0-9_-]{0,100}$/.test(input.attemptId)
    || !history.length || history.some(row => row.kind !== "author") || !history.some(row => row.attemptId === prior.attemptId)
    || new Set(history.map(row => row.attemptId)).size !== history.length
    || !input.rejectionIssues.length || input.rejectionIssues.some(issue => typeof issue !== "string" || !issue.trim()))
    throw new Error("Correction projection requires the unchanged original snapshot and first-author developer failure history.");
  const snapshot = structuredClone(input.verifiedSnapshot), reservations = history.length + 1;
  hasLiteratureAssessmentPolicy(snapshot); hasLiteratureAssessmentPolicy(prior.request);
  hasIdeaAssessmentPolicy(snapshot); hasIdeaAssessmentPolicy(prior.request);
  hasDataDerivationAssessmentPolicy(snapshot); hasDataDerivationAssessmentPolicy(prior.request);
  hasProgramAmendmentPolicy(snapshot); hasProgramAmendmentPolicy(prior.request);
  hasDataSupplyPolicy(snapshot); hasDataSupplyPolicy(prior.request);
  for (const key of ["dataSourceDiscoveryPolicy", "retrievalIncrementPolicy"] as const) if (!isDeepStrictEqual(snapshot[key], prior.request[key]))
    throw new Error("Discovery or increment creation policy changed during exact Source replay.");
  if (!isDeepStrictEqual(snapshot.dataSupplyPolicy, prior.request.dataSupplyPolicy))
    throw new Error("A Source correction cannot change its original data supply policy binding.");
  if (!isDeepStrictEqual(snapshot.programAmendmentPolicy, prior.request.programAmendmentPolicy))
    throw new Error("A Source correction cannot add, remove or change its original program amendment binding.");
  hasProviderInputAdmission(snapshot); hasProviderInputAdmission(prior.request);
  if (!isDeepStrictEqual(snapshot.providerInputAdmissionPolicy, prior.request.providerInputAdmissionPolicy))
    throw new Error("A Source correction cannot change or remove its original input admission binding.");
  if (!isDeepStrictEqual(snapshot.dataDerivationAssessmentPolicy, prior.request.dataDerivationAssessmentPolicy))
    throw new Error("A Source correction cannot change or remove its original Data and Derivation assessment binding.");
  if (!isDeepStrictEqual(snapshot.ideaAssessmentPolicy, prior.request.ideaAssessmentPolicy))
    throw new Error("A Source correction cannot change or remove its original Idea assessment binding.");
  if (!isDeepStrictEqual(snapshot.literatureAssessmentPolicy, prior.request.literatureAssessmentPolicy))
    throw new Error("A Source correction cannot change or remove its original Literature assessment binding.");
  const rejectedAttempt: V4Attempt = { id: prior.attemptId, commandKey: "development-only-not-a-formal-command", stageId: prior.request.stageId,
    kind: "author", modelId: prior.request.modelId, ownerId: "development-receipt-projection", ownerPid: 0, status: "rejected",
    inputFingerprint: prior.request.inputFingerprint, subject: structuredClone(prior.request.subject), startedAt: input.previousClaim.startedAt,
    deadlineAt: input.previousClaim.deadlineAt, response: input.previousResponse, responseSha256: hash(input.previousResponse),
    error: "Recorded development Source validation failure.", rejectionIssues: [...input.rejectionIssues], preparedInput: structuredClone(prior.request.preparedInput!) };
  // No current dispatch exists yet. These diagnostic times are replaced from its real claim when replaying locally.
  const currentAttempt: V4Attempt = { ...structuredClone(rejectedAttempt), id: input.attemptId, kind: "format_repair", status: "waiting_manual",
    response: null, responseSha256: null, error: null };
  delete currentAttempt.preparedInput; delete currentAttempt.rejectionIssues;
  snapshot.id = prior.evaluationId; snapshot.repairIssues = [...input.rejectionIssues];
  if (hasSourceAssessmentPolicy(prior.request)) snapshot.sourceAssessmentPolicy = structuredClone(prior.request.sourceAssessmentPolicy!);
  else if (hasSourceAssessmentPolicy(snapshot)) throw new Error("A Source correction cannot remove the original native assessment profile.");
  snapshot.attempts = [...snapshot.attempts.filter(a => a.stageId !== snapshot.stageId), rejectedAttempt, currentAttempt];
  snapshot.activeAttemptId = currentAttempt.id;
  snapshot.totalRequests += reservations; snapshot.stages[snapshot.stageId].requests += reservations;
  snapshot.stages[snapshot.stageId].calls.author += history.length;
  snapshot.stages[snapshot.stageId].calls.format_repair += 1;
  return { snapshot, currentAttempt, rejectedAttempt };
}

/** One ordinary Source format repair, bound to real developer receipts. No formal reservation or response rewrite. */
export async function prepareDevelopmentSourceCorrection(input: Parameters<typeof prepareDevelopmentSourceProbe>[0] & {
  outputRoot: string; previousAttemptId: string;
}): Promise<DevelopmentSourceProbe> {
  let base = prepareDevelopmentSourceProbe(input);
  const where = { outputRoot: input.outputRoot, caseId: base.caseId, attemptId: input.previousAttemptId };
  const paths = location(where);
  if (await readSealed(paths.lock)) throw new Error("A live or unresolved development campaign lock prevents correction preparation.");
  if (input.previousAttemptId === input.attemptId) throw new Error("Correction requires a distinct new development attempt.");
  const previous = await knownRejectedAuthor(where), prior = previous.claim.value.probe;
  // A correction inherits a profile already bound before the rejected request.
  // This is not permission to convert an older full-schema rejected answer.
  if (input.sourceAssessment === undefined && hasSourceAssessmentPolicy(prior.request))
    base = prepareDevelopmentSourceProbe({ ...input, sourceAssessment: "current" });
  if (!isDeepStrictEqual(base.origin, prior.origin) || base.evaluationId !== prior.evaluationId || !isDeepStrictEqual(base.model, prior.model)
    || !isDeepStrictEqual(base.request.sourceAssessmentPolicy, prior.request.sourceAssessmentPolicy)
    || !isDeepStrictEqual(base.request.literatureAssessmentPolicy, prior.request.literatureAssessmentPolicy)
    || !isDeepStrictEqual(base.request.ideaAssessmentPolicy, prior.request.ideaAssessmentPolicy)
    || !isDeepStrictEqual(base.request.dataDerivationAssessmentPolicy, prior.request.dataDerivationAssessmentPolicy)
    || !isDeepStrictEqual(base.request.programAmendmentPolicy, prior.request.programAmendmentPolicy)
    || !isDeepStrictEqual(base.request.dataSourceDiscoveryPolicy, prior.request.dataSourceDiscoveryPolicy)
    || !isDeepStrictEqual(base.request.retrievalIncrementPolicy, prior.request.retrievalIncrementPolicy)
    || !isDeepStrictEqual(base.request.dataSupplyPolicy, prior.request.dataSupplyPolicy)
    || !isDeepStrictEqual(base.request.providerInputAdmissionPolicy, prior.request.providerInputAdmissionPolicy)
    || base.request.inputFingerprint !== prior.request.inputFingerprint || !isDeepStrictEqual(base.request.subject, prior.request.subject)
    || !isDeepStrictEqual(base.request.artifacts, prior.request.artifacts)) throw new Error("Correction cannot change the original case, evaluation, selected model, subject or frozen upstream evidence.");
  const history = await knownCaseClaims(where);
  if (history.some(row => row.kind === "format_repair")) throw new Error("This Source case already reserved its one development format repair; no repeated proven-fit exception is invented.");
  const reservations = history.length + 1;
  const { snapshot, currentAttempt: current, rejectedAttempt: rejected } = projectDevelopmentSourceCorrectionContext({
    verifiedSnapshot: input.verifiedSnapshot, previousProbe: prior, previousClaim: previous.claim.value,
    previousResponse: previous.decoded.response, rejectionIssues: previous.checkpoint.value.issues, attemptId: input.attemptId,
    priorDeveloperClaims: history,
  });
  const source = responseCorrectionSource(snapshot, current), diagnostic = rejectedResponseDiagnostic(rejected, snapshot.repairIssues);
  if (!source || !diagnostic) throw new Error("The existing production correction policy does not permit this exact recorded Source repair.");
  const request: V4ProviderRequest = { ...structuredClone(base.request), signal: new AbortController().signal, kind: "format_repair",
    repairIssues: [...snapshot.repairIssues], responseCorrection: source, rejectedResponseDiagnostic: diagnostic,
    ...(snapshot.contextAdmissionPolicy ? { contextRiskProbeUsed: prior.request.preparedInput?.contextAdmission?.mode === "bounded_risk_probe" } : {}),
    remainingReadingBudget: {
      requests: Math.max(0, Math.min(hasForwardRuntimePolicy(snapshot) ? remainingTaskRequests(snapshot, snapshot.stageId, "format_repair") : snapshot.limits.taskRequests - snapshot.totalRequests,
        snapshot.limits.stageRequests - snapshot.stages[snapshot.stageId].requests)),
      artifactAccess: stageCallLimit(snapshot, "artifact_access") - snapshot.stages[snapshot.stageId].calls.artifact_access,
      scientificRepairs: stageCallLimit(snapshot, "scientific_repair") - snapshot.stages[snapshot.stageId].calls.scientific_repair,
    } };
  delete request.preparedInput;
  request.preparedInput = manualResearchProtocol.prepare(request); verifyAutomaticInput(request.preparedInput);
  const { signal: _signal, ...data } = request; void _signal;
  const correction: NonNullable<DevelopmentSourceProbe["correction"]> = {
    schemaVersion: "v4-development-source-correction-v1", previousAttemptId: prior.attemptId, previousProbeSha256: prior.probeSha256,
    previousClaimSha256: previous.claim.sha256, previousResponseReceiptSha256: previous.response.sha256, previousCheckpointSha256: previous.checkpoint.sha256,
    previousResponseSha256: hash(previous.decoded.response), rejectionIssuesSha256: automaticDigest(snapshot.repairIssues),
    priorDeveloperClaims: history, developerReservationsIncludingThis: reservations, originalFormalRequestsUnchanged: base.origin.totalRequests,
    notice: "Counts include all prior durable developer claims for this case plus this proposed format repair. They are separate from unchanged formal counters; no first-author restart, refunded allowance or second proven-fit format repair is claimed.",
  };
  const { probeSha256: _oldHash, ...unsigned } = { ...base, request: data, correction }; void _oldHash;
  return { ...unsigned, probeSha256: automaticDigest(unsigned) };
}

function verifyProbe(probe: DevelopmentSourceProbe): void {
  requireJson(probe);
  hasSourceAssessmentPolicy(probe.request);
  const { probeSha256, ...unsigned } = probe;
  if (probe.schemaVersion !== "v4-development-source-probe-v1" || automaticDigest(unsigned) !== probeSha256
    || probe.request.sessionId !== probe.evaluationId || probe.request.attemptId !== probe.attemptId || !sourceStages.includes(probe.request.stageId)
    || !["author", "format_repair"].includes(probe.request.kind) || probe.origin.upstreamSha256 !== automaticDigest(probe.request.artifacts)
    || !probe.request.preparedInput || probe.request.preparedInput.protocolId !== manualResearchProtocol.id
    || probe.request.preparedInput.protocolSha256 !== manualResearchProtocol.definitionSha256) throw new Error("Development probe binding changed or is unsupported.");
  const c = probe.correction;
  if (probe.request.kind === "author" ? c !== undefined : !c || c.schemaVersion !== "v4-development-source-correction-v1"
    || !/^dev-attempt-[A-Za-z0-9][A-Za-z0-9_-]{0,100}$/.test(c.previousAttemptId) || c.previousAttemptId === probe.attemptId
    || !Array.isArray(c.priorDeveloperClaims) || !c.priorDeveloperClaims.length
    || c.developerReservationsIncludingThis !== c.priorDeveloperClaims.length + 1 || c.originalFormalRequestsUnchanged !== probe.origin.totalRequests
    || c.priorDeveloperClaims.some(row => row.kind !== "author") || !c.priorDeveloperClaims.some(row => row.attemptId === c.previousAttemptId)
    || c.previousResponseSha256 !== probe.request.responseCorrection?.sourceResponseSha256
    || c.previousAttemptId !== probe.request.responseCorrection?.sourceAttemptId || c.rejectionIssuesSha256 !== automaticDigest(probe.request.repairIssues)
    || c.previousResponseSha256 !== probe.request.rejectedResponseDiagnostic?.responseSha256
    || !isDeepStrictEqual(probe.request.rejectedResponseDiagnostic?.rejectionIssues, probe.request.repairIssues))
    throw new Error("Development correction lacks its exact prior rejected-response and cumulative-claim binding.");
  hasLiteratureAssessmentPolicy(probe.request);
  hasIdeaAssessmentPolicy(probe.request);
  hasDataDerivationAssessmentPolicy(probe.request);
  hasProgramAmendmentPolicy(probe.request);
  hasDataSupplyPolicy(probe.request);
  hasProviderInputAdmission(probe.request);
  publicModel(probe.model); verifyAutomaticInput(probe.request.preparedInput);
}

async function verifyCorrectionRecords(probe: DevelopmentSourceProbe, outputRoot: string, requireCurrentInventory: boolean): Promise<void> {
  if (!probe.correction) return;
  const c = probe.correction, where = { outputRoot, caseId: probe.caseId, attemptId: c.previousAttemptId };
  const previous = await knownRejectedAuthor(where), prior = previous.claim.value.probe;
  if (c.previousProbeSha256 !== prior.probeSha256 || c.previousClaimSha256 !== previous.claim.sha256
    || c.previousResponseReceiptSha256 !== previous.response.sha256 || c.previousCheckpointSha256 !== previous.checkpoint.sha256
    || c.previousResponseSha256 !== hash(previous.decoded.response) || !isDeepStrictEqual(probe.request.repairIssues, previous.checkpoint.value.issues)
    || probe.request.responseCorrection?.sourceResponse !== previous.decoded.response || probe.request.rejectedResponseDiagnostic?.response !== previous.decoded.response
    || !isDeepStrictEqual(probe.origin, prior.origin) || probe.evaluationId !== prior.evaluationId || !isDeepStrictEqual(probe.model, prior.model)
    || !isDeepStrictEqual(probe.request.sourceAssessmentPolicy, prior.request.sourceAssessmentPolicy)
    || !isDeepStrictEqual(probe.request.literatureAssessmentPolicy, prior.request.literatureAssessmentPolicy)
    || !isDeepStrictEqual(probe.request.ideaAssessmentPolicy, prior.request.ideaAssessmentPolicy)
    || !isDeepStrictEqual(probe.request.dataDerivationAssessmentPolicy, prior.request.dataDerivationAssessmentPolicy)
    || !isDeepStrictEqual(probe.request.programAmendmentPolicy, prior.request.programAmendmentPolicy)
    || !isDeepStrictEqual(probe.request.dataSourceDiscoveryPolicy, prior.request.dataSourceDiscoveryPolicy)
    || !isDeepStrictEqual(probe.request.retrievalIncrementPolicy, prior.request.retrievalIncrementPolicy)
    || !isDeepStrictEqual(probe.request.dataSupplyPolicy, prior.request.dataSupplyPolicy)
    || !isDeepStrictEqual(probe.request.providerInputAdmissionPolicy, prior.request.providerInputAdmissionPolicy)
    || probe.request.inputFingerprint !== prior.request.inputFingerprint || !isDeepStrictEqual(probe.request.subject, prior.request.subject))
    throw new Error("Development correction no longer matches its complete immutable prior receipts.");
  for (const row of c.priorDeveloperClaims) {
    const saved = await inspectDevelopmentSourceProbe({ ...where, attemptId: row.attemptId });
    if (saved.claim?.sha256 !== row.claimSha256 || saved.checkpoint?.sha256 !== row.checkpointSha256 || saved.checkpoint.value.hold
      || saved.claim.value.probe.request.kind !== row.kind) throw new Error("Development correction claim history changed or is unresolved.");
  }
  if (requireCurrentInventory && !isDeepStrictEqual(await knownCaseClaims(where, probe.attemptId), c.priorDeveloperClaims))
    throw new Error("Another developer claim changed this case after correction preparation; no reservation was reset or request sent.");
}
/** Mechanical result only. Never submits to a controller or creates accepted artifacts. */
export function validateDevelopmentSourceResponse(probe: DevelopmentSourceProbe, raw: string): V4StageResult {
  verifyProbe(probe);
  const request: V4ProviderRequest = { ...structuredClone(probe.request), signal: new AbortController().signal };
  const authored = decodeManualResearchResponse(raw, request);
  const result = manualResearchProtocol.materialize!(structuredClone(authored), request);
  requireJson(result); requireDevelopmentAuthoredValuesPreserved(authored, result);
  const validated = validateV4Result(JSON.stringify(result), request);
  const issues = manualResearchProtocol.validate(validated, request);
  if (issues.length) throw Object.assign(new Error("Source development validation failed."), { issues: [...issues] });
  return validated;
}
function location(input: DevelopmentSourceLocation) {
  if (!path.isAbsolute(input.outputRoot) || path.basename(input.outputRoot) !== "development-source-probes"
    || input.outputRoot.split(/[\\/]/).some(part => part.toLowerCase() === "app-data") || !/^[a-f0-9]{64}$/.test(input.caseId)
    || !/^dev-attempt-[A-Za-z0-9][A-Za-z0-9_-]{0,100}$/.test(input.attemptId)) throw new Error("Use a dedicated absolute development-source-probes output directory and exact development identity.");
  const root = path.resolve(input.outputRoot), directory = path.join(root, "cases", input.caseId, input.attemptId);
  return { root, directory, lock: path.join(root, "campaign.lock"), claim: path.join(directory, "claim.json"), response: path.join(directory, "response.json"), checkpoint: path.join(directory, "checkpoint.json") };
}
async function writeExclusive<T>(filename: string, value: T): Promise<Sealed<T>> {
  requireJson(value);
  const sealed = { value, sha256: automaticDigest(value) };
  const handle = await fs.open(filename, "wx", 0o600);
  try { await handle.writeFile(JSON.stringify(sealed)); await handle.sync(); } finally { await handle.close(); }
  return sealed;
}
async function readSealed<T>(filename: string): Promise<Sealed<T> | null> {
  try {
    if (!await requireV4BlobDirectory(path.dirname(filename), false)) return null;
    const stat = await fs.lstat(filename);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 256 * 1024 * 1024) throw new Error("Unsafe development receipt file.");
    const parsed = JSON.parse(await fs.readFile(filename, "utf8")) as Sealed<T>;
    requireJson(parsed);
    if (!parsed || Object.keys(parsed).sort().join() !== "sha256,value" || parsed.sha256 !== automaticDigest(parsed.value)) throw new Error("Development receipt hash mismatch.");
    return parsed;
  } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return null; throw error; }
}
function checkpoint(claim: Sealed<Claim>, response: Sealed<ResponseReceipt> | null,
  status: DevelopmentSourceCheckpoint["status"], issues: string[], result: V4StageResult | null = null): DevelopmentSourceCheckpoint {
  const p = claim.value.probe;
  return { schemaVersion: "v4-development-source-checkpoint-v1", caseId: p.caseId, evaluationId: p.evaluationId, attemptId: p.attemptId,
    probeSha256: p.probeSha256, claimSha256: claim.sha256, responseReceiptSha256: response?.sha256 ?? null, status,
    formalAccepted: false, publicationReady: false, hold: ["outcome_unknown", "provider_failed"].includes(status), issues, result,
    usage: response ? automaticReportedUsage(response.value.wire, p.model.provider) : unknownUsage(),
    completedAt: response?.value.completedAt ?? Date.now(), notice };
}
function evaluateRecorded(claim: Sealed<Claim>, response: Sealed<ResponseReceipt>): DevelopmentSourceCheckpoint {
  const wire = response.value.wire;
  if (response.value.schemaVersion !== "v4-development-source-response-v1" || response.value.claimSha256 !== claim.sha256
    || !Number.isSafeInteger(response.value.completedAt) || response.value.completedAt < claim.value.startedAt) throw new Error("Development response does not bind its exact claim.");
  if (!wire.complete || wire.failure || response.value.interrupted || response.value.completedAt >= claim.value.deadlineAt)
    return checkpoint(claim, response, "outcome_unknown", ["Incomplete, interrupted or late transport: preserve this claim and do not automatically redispatch."]);
  if (wire.httpStatus === null || wire.httpStatus < 200 || wire.httpStatus >= 300)
    return checkpoint(claim, response, "provider_failed", [`Provider returned HTTP ${wire.httpStatus ?? "unknown"}; explicit operator review is required before another paid request.`]);
  try {
    const decoded = decodeAutomaticResponse(wire, claim.value.probe.model.provider);
    if (Buffer.byteLength(decoded.response) > MODEL_CAPACITY_RESPONSE_BYTES) throw new Error("The complete answer exceeds the fixed response transport envelope.");
    const result = validateDevelopmentSourceResponse(claim.value.probe, decoded.response);
    return checkpoint(claim, response, result.disposition === "advance" ? "validated_advance" : "validated_non_advance", [], result);
  } catch (error) {
    const issues = (error as { issues?: unknown }).issues;
    return checkpoint(claim, response, "validation_failed", Array.isArray(issues) && issues.every(x => typeof x === "string") ? issues
      : [error instanceof Error ? error.message : "The recorded response failed mechanical validation."]);
  }
}
async function releaseKnownLock(paths: ReturnType<typeof location>, claim: Sealed<Claim>, result: DevelopmentSourceCheckpoint) {
  if (result.hold) return;
  const lock = await readSealed<{ caseId: string; attemptId: string; probeSha256: string }>(paths.lock);
  if (lock?.value.caseId === result.caseId && lock.value.attemptId === result.attemptId && lock.value.probeSha256 === claim.value.probe.probeSha256)
    await fs.unlink(paths.lock); // Only this exact development lock; all immutable claim/response/checkpoint files remain.
}
export async function inspectDevelopmentSourceProbe(input: DevelopmentSourceLocation) {
  const paths = location(input);
  const claim = await readSealed<Claim>(paths.claim);
  if (!claim) return { state: "not_found" as const, paths, claim: null, response: null, checkpoint: null };
  verifyProbe(claim.value.probe);
  if (claim.value.schemaVersion !== "v4-development-source-claim-v1" || claim.value.probe.caseId !== input.caseId || claim.value.probe.attemptId !== input.attemptId
    || claim.value.requestTimeoutMs !== DEFAULT_OPERATION_TIMEOUT_MS || claim.value.deadlineAt - claim.value.startedAt !== DEFAULT_OPERATION_TIMEOUT_MS)
    throw new Error("Development claim identity or deadline changed.");
  const response = await readSealed<ResponseReceipt>(paths.response), saved = await readSealed<DevelopmentSourceCheckpoint>(paths.checkpoint);
  if (response && response.value.claimSha256 !== claim.sha256 || saved && (saved.value.claimSha256 !== claim.sha256 || saved.value.responseReceiptSha256 !== (response?.sha256 ?? null)))
    throw new Error("Development record does not bind the original immutable claim.");
  return { state: saved ? "checkpoint" as const : response ? "response_recorded" as const : "pending_unknown" as const, paths, claim, response, checkpoint: saved };
}
/** Local-only recovery. No key resolution or network path exists here. */
export async function recoverDevelopmentSourceProbe(input: DevelopmentSourceLocation): Promise<DevelopmentSourceCheckpoint | null> {
  const saved = await inspectDevelopmentSourceProbe(input);
  if (!saved.claim) return null;
  await verifyCorrectionRecords(saved.claim.value.probe, input.outputRoot, false);
  if (saved.checkpoint) { await releaseKnownLock(saved.paths, saved.claim, saved.checkpoint.value); return saved.checkpoint.value; }
  if (!saved.response) return checkpoint(saved.claim, null, "outcome_unknown", ["Durable pending claim has no raw receipt. Do not clear its lock or resend; actual dispatch outcome is unknown."]);
  const result = evaluateRecorded(saved.claim, saved.response);
  await writeExclusive(saved.paths.checkpoint, result);
  await releaseKnownLock(saved.paths, saved.claim, result);
  return result;
}
/** Exactly one explicit development dispatch. Credentials enter memory only after durable claim publication. */
export async function dispatchDevelopmentSourceProbe(probe: DevelopmentSourceProbe, options: {
  outputRoot: string; resolveModel: (id: string) => Promise<ModelConfig>; fetch?: typeof fetch; signal?: AbortSignal;
}): Promise<DevelopmentSourceCheckpoint> {
  verifyProbe(probe);
  const copy = structuredClone(probe), paths = location({ outputRoot: options.outputRoot, caseId: copy.caseId, attemptId: copy.attemptId });
  if (await readSealed<Claim>(paths.claim)) throw new Error("This development attempt already has a durable claim; inspect or recover without redispatch.");
  await verifyCorrectionRecords(copy, options.outputRoot, true);
  await requireV4BlobDirectory(paths.root, true);
  await writeExclusive(paths.lock, { caseId: copy.caseId, attemptId: copy.attemptId, probeSha256: copy.probeSha256 });
  // If any publication fails, keep the lock. Never guess that an interrupted owner sent nothing.
  await verifyCorrectionRecords(copy, options.outputRoot, true);
  await requireV4BlobDirectory(paths.directory, true);
  const startedAt = Date.now(), deadlineAt = startedAt + DEFAULT_OPERATION_TIMEOUT_MS;
  const claim = await writeExclusive<Claim>(paths.claim, { schemaVersion: "v4-development-source-claim-v1", probe: copy,
    startedAt, deadlineAt, requestTimeoutMs: DEFAULT_OPERATION_TIMEOUT_MS });
  const abort = new AbortController(), cancel = () => abort.abort();
  const timer = setTimeout(cancel, Math.max(1, deadlineAt - Date.now()));
  options.signal?.addEventListener("abort", cancel, { once: true }); if (options.signal?.aborted) cancel();
  try {
    let model: ModelConfig;
    try {
      if (abort.signal.aborted) throw new Error("cancelled_before_dispatch");
      let cancelResolution!: () => void;
      const stopped = new Promise<never>((_resolve, reject) => {
        cancelResolution = () => reject(new Error("credential_resolution_interrupted"));
        abort.signal.addEventListener("abort", cancelResolution, { once: true });
      });
      try { model = await Promise.race([options.resolveModel(copy.model.id), stopped]); }
      finally { abort.signal.removeEventListener("abort", cancelResolution); }
      if (automaticDigest(automaticModelBinding(model)) !== automaticDigest(copy.model) || abort.signal.aborted || Date.now() >= deadlineAt)
        throw new Error("model_changed_or_cancelled");
    } catch {
      const result = checkpoint(claim, null, "not_dispatched", ["Credential resolution, exact registered-model binding or pre-dispatch cancellation prevented HTTP dispatch. No credential or raw resolver error is logged."]);
      await writeExclusive(paths.checkpoint, result); await releaseKnownLock(paths, claim, result); return result;
    }
    const wire = await dispatchAutomaticOnce({ model, binding: copy.model, preparedInput: copy.request.preparedInput!, signal: abort.signal, fetch: options.fetch });
    const response = await writeExclusive<ResponseReceipt>(paths.response, { schemaVersion: "v4-development-source-response-v1", claimSha256: claim.sha256,
      completedAt: Date.now(), interrupted: abort.signal.aborted, wire });
    const result = evaluateRecorded(claim, response);
    await writeExclusive(paths.checkpoint, result);
    await releaseKnownLock(paths, claim, result);
    return result;
  } finally { clearTimeout(timer); options.signal?.removeEventListener("abort", cancel); }
}
