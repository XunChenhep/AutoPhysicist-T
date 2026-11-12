#!/usr/bin/env node
// A mechanical Auto adapter, not another workflow engine. Importing does nothing.
// Execute only: node auto-codex.mjs --execute --config <absolute JSON file>
// One public Auto-on; original Auto owns stages/tools. Never Continue/Resume/retry.
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { createReleaseContract } from "../../release-contract.mjs";
import { readJson, readRegular, sha256, samePath, within, writeJsonExclusive, ensure, preparedTaskRoot } from "./common.mjs";
import { loadRun, inspectBoundary, readBoundaryPreparationWitness, beginEpoch, intake, claim, recordCodexLaunch, publish, notifyCodexFailure, audit, auditRequest, auditFinal, replayCodexProviderBusyRetry } from "./run.mjs";
import { resamplePreparationBoundary } from "./boundaryPreparation.mjs";
import { control } from "./control.mjs";
import { loadRunCodexProfile, codexDeploymentChecks, readCodexAuthorEvidence } from "./codexAuthor.mjs";
import { readProgress } from "./progress.mjs";
import { CODEX_CHANNEL, codexPromptForManifest } from "./codexChannel.mjs";
import { DIRECT_INPUT_PROTOCOL } from "./codexReadTransport.mjs";
import { DIRECT_INSTRUCTION_VERSION } from "./codexDirectInput.mjs";
import { launchCodex } from "./codexLaunch.mjs";
import { preparedBlindPorts, verifyFirstCall } from "./prepare-run.mjs";
import { CODEX_PROVIDER_BUSY_RETRY_SCHEMA, CODEX_PROVIDER_BUSY_RETRY_DIRECTORY } from "./codexProviderBusyRetry.mjs";
import { CHECKPOINT_SUPERVISION_SCHEMA, validateCheckpointSupervisionPermit, validateCheckpointPredecessor,
  replayCodexCheckpointTransition, readCurrentCheckpointAppCall } from "./codexCheckpointTransition.mjs";
import { SAVED_BOUNDARY_SUPERVISION_SCHEMA, validateSavedBoundaryPermit, validateSavedBoundaryPredecessor,
  replayCodexSavedBoundaryTransition, readCurrentSavedBoundaryApp } from "./codexSavedStageBoundary.mjs";
import { loadCodexTypedBusyContinuation, assertCodexTypedBusyContinuationMarkers, readCodexTypedBusyPermitReference } from "./codexTypedBusyContinuation.mjs";
import { CODEX_STDOUT_RECOVERED_HTTP_POLICY } from "./codexStdoutReconnect.mjs";
import { codexWindowPolicyForProfile } from "./codexWindowCompatibility.mjs";
import { createEngineeringTiming, measureEngineeringTiming } from "./engineeringTiming.mjs";
import { RECONNECT_AUTO_SUPERVISION_SCHEMA, validateCodexReconnectAutoPermit, loadCodexReconnectAutoContinuation,
  readCodexReconnectAutoPermitReference, reconnectAutoHistoricalClosedEligible, reconnectAutoHistoricalMetaEligible, reconnectAutoHistoricalTimerEligible,
  assertCodexReconnectAutoBoundary, assertCodexReconnectAutoMarkers } from "./codexReconnectAutoContinuation.mjs";

export const AUTO_CODEX_SCHEMA = "lightweight-auto-codex-v1";
export const AUTO_CODEX_SUPERVISION_SCHEMA = "lightweight-auto-codex-supervision-v1";
export const AUTO_CODEX_AGGREGATE_SUPERVISION_SCHEMA = "lightweight-auto-codex-supervision-v2";
const CALL_CAP_MS = 90 * 60_000, SAFETY_MS = 120_000, ROTATION = 5;
const HERE = fileURLToPath(import.meta.url), ADAPTER_ROOT = path.resolve(path.dirname(HERE), "../../..");
const digest = value => /^[0-9a-f]{64}$/.test(value ?? "");
const taskId = value => /^lw-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value ?? "");
const callId = value => /^call-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value ?? "");
const reqId = value => /^req-\d{4,}$/.test(value ?? "");
const need = (condition, code) => ensure(condition, `AUTO_CODEX_${code}`, "The mechanical Auto boundary was refused. Inspect retained metadata; do not retry or repair automatically.");
// Only a refusal observed here may supply this detached, typed diagnostic.
const uptakeTimerDiagnostics = new WeakMap();
const absent = async file => fs.lstat(file).then(() => false, error => { if (error.code === "ENOENT") return true; throw error; });
const stopCode = error => /^[A-Za-z0-9_]+$/.test(error?.code ?? "") ? error.code : "AUTO_CODEX_FAILED";
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const prefix = (short, long) => Array.isArray(short) && Array.isArray(long) && short.every((id, index) => long[index] === id);
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const canonicalTime = value => typeof value === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value)
  && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
const originId = value => taskId(value) || typeof value === "string" && /^v4-[A-Za-z0-9][A-Za-z0-9-]*$/.test(value);
const initialReason = (kind, reason) => reason === (kind === "linked" ? "linked_run_created" : "not_started");
const sortedFields = value => Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
const budgetOf = value => sortedFields(Object.fromEntries(Object.entries(value).filter(([key]) => !["auto", "request", "updatedAt"].includes(key))));
const cleanAudit = value => value?.verdict?.clean === true && value.verdict.contaminated === false && value.verdict.exactlyOneAuthor === true
  && value.verdict.delivered === true && value.findingCodes?.length === 0 && value.coverage?.wholeInitialInputObserved === true
  && value.coverage.evidenceOfWholeReading === null && value.delivered?.engineStatus === "received" && value.delivered.engineByteIdentical === true;
const exactKeys = (value, keys) => object(value) && isDeepStrictEqual(Object.keys(value).sort(), [...keys].sort());
const pinnedReference = value => exactKeys(value, ["file", "sha256"]) && path.isAbsolute(value.file ?? "") && digest(value.sha256);
const sameReference = (a, b) => pinnedReference(a) && pinnedReference(b) && samePath(a.file, b.file) && a.sha256 === b.sha256;
const adapterPins = value => exactKeys(value, ["fingerprint", "driverSha256", "nodeSha256"]) && Object.values(value).every(digest);

/** Immutable engineering permission, never author prose or a changed strict verdict. */
export function validateAutoSupervisionPermit(value) {
  if (value?.schemaVersion === RECONNECT_AUTO_SUPERVISION_SCHEMA) return validateCodexReconnectAutoPermit(value);
  if (value?.schemaVersion === SAVED_BOUNDARY_SUPERVISION_SCHEMA) return validateSavedBoundaryPermit(value);
  if (value?.schemaVersion === CHECKPOINT_SUPERVISION_SCHEMA) return validateCheckpointSupervisionPermit(value);
  const aggregate = value?.schemaVersion === AUTO_CODEX_AGGREGATE_SUPERVISION_SCHEMA;
  need(exactKeys(value, ["schemaVersion", "kind", "run", "task", "epoch", "predecessor", "previousAdapter", "currentAdapter", "head", "source", "budget", "retry", "autoOn",
    ...(aggregate ? ["priorSupervision", "additionalRetries"] : [])])
    && [AUTO_CODEX_SUPERVISION_SCHEMA, AUTO_CODEX_AGGREGATE_SUPERVISION_SCHEMA].includes(value.schemaVersion) && value.kind === "provider-busy-retry-continuation"
    && path.isAbsolute(value.run ?? "") && taskId(value.task) && Number.isSafeInteger(value.epoch) && value.epoch > 1
    && pinnedReference(value.predecessor) && adapterPins(value.previousAdapter) && adapterPins(value.currentAdapter)
    && exactKeys(value.head, ["records", "sha256", "runSha256"]) && Number.isSafeInteger(value.head.records) && value.head.records > 0
    && digest(value.head.sha256) && digest(value.head.runSha256)
    && object(value.source) && ["fresh", "linked"].includes(value.source.kind) && Array.isArray(value.source.inheritedPrefix)
    && value.source.inheritedPrefix.every(id => typeof id === "string" && /^[a-z0-9_]+$/.test(id)) && digest(value.source.identitySha256)
    && (value.source.kind === "fresh" ? exactKeys(value.source, ["kind", "inheritedPrefix", "identitySha256"]) && value.source.inheritedPrefix.length === 0
      : exactKeys(value.source, ["kind", "inheritedPrefix", "identitySha256", "linkIntentSha256", "inheritanceSha256"])
        && value.source.inheritedPrefix.length > 0 && digest(value.source.linkIntentSha256) && digest(value.source.inheritanceSha256))
    && object(value.budget) && !["auto", "request", "updatedAt"].some(key => Object.hasOwn(value.budget, key))
    && exactKeys(value.retry, ["req", "proof"]) && reqId(value.retry.req) && pinnedReference(value.retry.proof)
    && samePath(value.retry.proof.file, path.join(value.run, "state", value.retry.req, "codex.provider-busy.retry.json"))
    && exactKeys(value.autoOn, ["seq"]) && Number.isSafeInteger(value.autoOn.seq) && value.autoOn.seq > 0, "SUPERVISION_PERMIT_INVALID");
  if (aggregate) need(pinnedReference(value.priorSupervision) && Array.isArray(value.additionalRetries)
    && value.additionalRetries.length > 0 && value.additionalRetries.length < 64
    && value.additionalRetries.every(item => exactKeys(item, ["req", "proof"]) && reqId(item.req) && pinnedReference(item.proof)
      && samePath(item.proof.file, path.join(value.run, "state", item.req, "codex.provider-busy.retry.json")))
    && new Set(autoSupervisionRetries(value).map(item => item.req)).size === value.additionalRetries.length + 1
    && new Set(autoSupervisionRetries(value).map(item => item.proof.sha256)).size === value.additionalRetries.length + 1,
  "SUPERVISION_PERMIT_INVALID");
  return value;
}

/** Earlier permits remain immutable. An aggregate lists exactly its pinned
 * predecessor's complete retry set, plus one new separately bound request. */
export const autoSupervisionRetries = permit => permit?.schemaVersion === RECONNECT_AUTO_SUPERVISION_SCHEMA ? [] : [CHECKPOINT_SUPERVISION_SCHEMA, SAVED_BOUNDARY_SUPERVISION_SCHEMA].includes(permit?.schemaVersion)
  ? permit.retries : [...(permit?.additionalRetries ?? []), permit.retry];
export function validateAutoSupervisionLineage(permit, priorPermit = null, checkpoint = null) {
  validateAutoSupervisionPermit(permit);
  if (permit.schemaVersion === RECONNECT_AUTO_SUPERVISION_SCHEMA) { need(priorPermit === null && checkpoint === null, "SUPERVISION_LINEAGE_INVALID"); return permit; }
  if ([CHECKPOINT_SUPERVISION_SCHEMA, SAVED_BOUNDARY_SUPERVISION_SCHEMA].includes(permit.schemaVersion)) {
    need(checkpoint?.qualified === true && checkpoint.reference.sha256 === permit.checkpointProof.sha256
      && samePath(checkpoint.reference.file, permit.checkpointProof.file) && checkpoint.proof.taskId === permit.task
      && samePath(checkpoint.proof.run, permit.run) && isDeepStrictEqual(checkpoint.proof.source, permit.source)
      && isDeepStrictEqual(checkpoint.proof.afterBudget, permit.budget), "SUPERVISION_LINEAGE_INVALID");
    if (priorPermit) {
      validateAutoSupervisionPermit(priorPermit);
      need(priorPermit.epoch < permit.epoch && samePath(priorPermit.run, permit.run) && priorPermit.task === permit.task
        && isDeepStrictEqual(priorPermit.currentAdapter, permit.previousAdapter) && isDeepStrictEqual(priorPermit.source, permit.source)
        && isDeepStrictEqual(priorPermit.budget, checkpoint.proof.beforeBudget) && isDeepStrictEqual(priorPermit.autoOn, permit.autoOn)
        && isDeepStrictEqual(autoSupervisionRetries(priorPermit), permit.retries), "SUPERVISION_LINEAGE_INVALID");
      if (permit.schemaVersion === SAVED_BOUNDARY_SUPERVISION_SCHEMA) need(priorPermit.schemaVersion === CHECKPOINT_SUPERVISION_SCHEMA
        ? isDeepStrictEqual(priorPermit.newAutoOn, permit.priorCheckpointAutoOn) : permit.priorCheckpointAutoOn === null, "SUPERVISION_LINEAGE_INVALID");
    } else need(permit.priorSupervision === null && permit.retries.length === 0
      && (permit.schemaVersion !== SAVED_BOUNDARY_SUPERVISION_SCHEMA || permit.priorCheckpointAutoOn === null), "SUPERVISION_LINEAGE_INVALID");
  } else if (permit.schemaVersion === AUTO_CODEX_SUPERVISION_SCHEMA) need(priorPermit === null, "SUPERVISION_LINEAGE_INVALID");
  else {
    validateAutoSupervisionPermit(priorPermit);
    need(samePath(priorPermit.run, permit.run) && priorPermit.task === permit.task && priorPermit.epoch < permit.epoch
      && isDeepStrictEqual(priorPermit.currentAdapter, permit.previousAdapter) && isDeepStrictEqual(priorPermit.source, permit.source)
      && isDeepStrictEqual(priorPermit.budget, permit.budget) && isDeepStrictEqual(priorPermit.autoOn, permit.autoOn)
      && isDeepStrictEqual(autoSupervisionRetries(priorPermit), permit.additionalRetries), "SUPERVISION_LINEAGE_INVALID");
  }
  return permit;
}

/** Only a successful, already-audited typed retry can exempt its retained failure
 * from an operational stop. All original evidence remains strictly failed. */
export function supervisedBusyHistoryEligible(item, retry, permit, strictAudit) {
  const proof = retry?.proof, permission = permit && autoSupervisionRetries(permit).find(row => row.req === item?.label);
  return Boolean(permission) && item?.state === "audited" && !item.abandonedAttempts
    && (!Array.isArray(item.abandoned) || item.abandoned.length === 0)
    && retry?.qualified === true && retry.eligibleContinuationOnly === true && retry.passedUnattended === false
    && sameReference(retry.reference, permission.proof) && proof?.schemaVersion === CODEX_PROVIDER_BUSY_RETRY_SCHEMA && callId(proof.callId)
    && proof.classification === "reserved_launched_provider_capacity_zero_response" && proof.taskId === permit.task && proof.label === item.label
    && proof.originalLaunchPassed === false && proof.originalFailureRetained === true && proof.maxRetries === 1 && proof.retryAttempt === 1
    && proof.authorMutationAuthorized === false && proof.passedUnattended === false && proof.deadlineExtended === false
    && proof.zeroResponse?.assistantItems === 0 && proof.zeroResponse.reasoningItems === 0 && proof.zeroResponse.toolItems === 0
    && samePath(retry.recordDir ?? "", path.join(permit.run, "state", item.label, CODEX_PROVIDER_BUSY_RETRY_DIRECTORY))
    && cleanAudit(strictAudit);
}

/** All listed interventions must remain clean and must be different app calls;
 * a second recovery of one request/call can never extend a one-use permission. */
export function validateSupervisedRetrySet({ permit, requests, replays }) {
  validateAutoSupervisionPermit(permit);
  const permissions = autoSupervisionRetries(permit), calls = [];
  need(Array.isArray(requests) && Array.isArray(replays) && replays.length === permissions.length
    && new Set(replays.map(row => row?.req)).size === replays.length, "SUPERVISED_RETRY_SET_INVALID");
  for (const permission of permissions) {
    const row = replays.find(item => item.req === permission.req);
    need(row && supervisedBusyHistoryEligible(requests.find(item => item.label === permission.req), row.busyRetry, permit, row.strictAudit),
      "SUPERVISED_RETRY_SET_INVALID");
    calls.push(row.busyRetry.proof.callId);
  }
  need(new Set(calls).size === calls.length, "SUPERVISED_RETRY_SET_INVALID");
  return permissions.map(item => item.req);
}

/** Pure DTO boundary for neutral tests; live callers must first pin the permit,
 * predecessor and chain, and replay the typed retry from its original bytes. */
export function validateSupervisedPredecessor(config, { permit, previous, current, marker, chain, busyRetry, strictAudit, priorPermit = null, retryReplays = null,
  typedContinuation = null }) {
  validateAutoSupervisionLineage(permit, priorPermit);
  need(config.mode === "supervised" && samePath(permit.run, config.run) && permit.task === config.task && permit.epoch === config.epoch
    && sameReference(permit.predecessor, config.predecessor)
    && isDeepStrictEqual(permit.currentAdapter, { fingerprint: config.adapterFingerprint, driverSha256: config.driverSha256, nodeSha256: config.nodeSha256 })
    && previous?.schemaVersion === AUTO_CODEX_SCHEMA && previous.kind === "stopped" && previous.passedUnattended === false
    && previous.errorCode === "AUTO_CODEX_AUTHOR_FAILED_OR_INTERRUPTED" && callId(busyRetry?.proof?.callId)
    && previous.finalBoundary?.openCallId === busyRetry.proof.callId
    && previous.task === config.task && previous.epoch === config.epoch - 1
    && (priorPermit ? sameReference(previous.supervision, permit.priorSupervision) && previous.operationalContinuation === true
      : !previous.supervision && previous.operationalContinuation !== true)
    && isDeepStrictEqual(permit.previousAdapter, { fingerprint: previous.pins?.adapterFingerprint, driverSha256: previous.pins?.driverSha256, nodeSha256: previous.pins?.nodeSha256 })
    && isDeepStrictEqual(previous.pins, { adapterFingerprint: permit.previousAdapter.fingerprint, driverSha256: permit.previousAdapter.driverSha256,
      nodeSha256: config.nodeSha256, runSha256: config.runSha256, prepare: config.prepare, profile: config.profile, releaseFingerprint: config.releaseFingerprint, commit: config.commit })
    && marker?.accepted === true && marker.action === "auto-on" && marker.seq === permit.autoOn.seq && isDeepStrictEqual(marker, previous.autoControl)
    && Array.isArray(chain) && chain.some(row => row.seq === marker.seq && row.kind === "operator_input" && row.inputKind === "auto_on"
      && row.control?.action === "auto-on" && row.control.task === config.task && row.control.accepted === true
      && row.control.method === "POST" && row.control.path === `/api/v4/lightweight/tasks/${config.task}/auto`
      && row.control.body?.enabled === true && row.control.releaseHeader === config.releaseFingerprint)
    && isDeepStrictEqual(current.head, permit.head) && permit.head.runSha256 === config.runSha256
    && isDeepStrictEqual(current.source, permit.source) && isDeepStrictEqual(current.source, previous.finalBoundary?.source)
    && isDeepStrictEqual(current.budget, permit.budget) && isDeepStrictEqual(current.budget, previous.finalBoundary?.budget)
    && prefix(previous.finalBoundary?.deliveredPrefix, current.deliveredPrefix)
    && current.epoch === config.epoch - 1 && current.auto === true && current.controlRequest === "none"
    && !current.stop && !current.lock && !current.intents && !current.stopped && !current.historyFailure
    && current.requests.every(item => ["audited", "queued"].includes(item.state))
    && previous.finalBoundary?.requests?.some(item => item.label === permit.retry.req && item.state === "dispatched")
    && supervisedBusyHistoryEligible(current.requests.find(item => item.label === permit.retry.req), busyRetry, permit, strictAudit), "SUPERVISED_PREDECESSOR_INVALID");
  if (priorPermit) need(permit.additionalRetries.every(permission => previous.finalBoundary.requests.some(item => item.label === permission.req && item.state === "audited")),
    "SUPERVISED_PREDECESSOR_INVALID");
  validateSupervisedRetrySet({ permit, requests: current.requests,
    replays: retryReplays ?? [{ req: permit.retry.req, busyRetry, strictAudit }] });
  if (typedContinuation !== null) assertCodexTypedBusyContinuationMarkers({ continuation: typedContinuation,
    phase: "startup", previous, config, currentHead: current.head });
  else need(previous.checkpointAutoControl === undefined && previous.savedBoundaryAutoControl === undefined, "SUPERVISED_CHECKPOINT_MARKER_CHANGED");
  return previous;
}

/** A supervised rotation can never shed its original immutable permission or
 * become an unattended rotation; ordinary rotations cannot inherit that taint. */
export function validateAutoRotationSupervision(previous, config, permit = null, typedContinuation = null, currentHead = null) {
  need(config.supervision ? sameReference(previous.supervision, config.supervision) && previous.operationalContinuation === true && previous.passedUnattended === false
    : previous.supervision === undefined && previous.operationalContinuation !== true, "ROTATION_SUPERVISION_CHANGED");
  if (permit?.schemaVersion === RECONNECT_AUTO_SUPERVISION_SCHEMA) {
    assertCodexReconnectAutoMarkers({ continuation: typedContinuation, phase: "rotation", previous, config, currentHead });
  } else if (typedContinuation !== null) {
    need(permit?.schemaVersion === AUTO_CODEX_AGGREGATE_SUPERVISION_SCHEMA, "ROTATION_SUPERVISION_CHANGED");
    assertCodexTypedBusyContinuationMarkers({ continuation: typedContinuation, phase: "rotation", previous, config, currentHead });
  } else if (permit?.schemaVersion === SAVED_BOUNDARY_SUPERVISION_SCHEMA) need(isDeepStrictEqual(previous.checkpointAutoControl,
    permit.priorCheckpointAutoOn === null ? undefined : { action: "auto-on", seq: permit.priorCheckpointAutoOn.seq, accepted: true })
    && isDeepStrictEqual(previous.savedBoundaryAutoControl, { action: "auto-on", seq: permit.newAutoOn.seq, accepted: true }), "ROTATION_CHECKPOINT_MARKER_CHANGED");
  else if (permit?.schemaVersion === CHECKPOINT_SUPERVISION_SCHEMA) need(isDeepStrictEqual(previous.checkpointAutoControl,
    { action: "auto-on", seq: permit.newAutoOn.seq, accepted: true }) && previous.savedBoundaryAutoControl === undefined, "ROTATION_CHECKPOINT_MARKER_CHANGED");
  else need(previous.checkpointAutoControl === undefined && previous.savedBoundaryAutoControl === undefined, "ROTATION_CHECKPOINT_MARKER_CHANGED");
  return previous;
}

/** Creation facts, never scientific approval. Linked sources must be the exact
 * completed producer receipt; remember raw hashes so a consistent replacement
 * cannot silently change the source between polls or coordinator epochs. */
async function readTaskSource({ taskRoot, identityRaw, state, stages }) {
  const identity = JSON.parse(identityRaw.toString("utf8")), inherited = state.position?.inherited ?? [];
  need(Array.isArray(inherited) && prefix(inherited, stages) && inherited.length < stages.length, "TASK_IDENTITY_OR_PREFIX_CHANGED");
  if (!identity.linkedFrom) {
    need(inherited.length === 0, "TASK_IDENTITY_OR_PREFIX_CHANGED");
    return { kind: "fresh", inheritedPrefix: [], identitySha256: sha256(identityRaw) };
  }
  need(object(identity.linkedFrom) && same(Object.keys(identity.linkedFrom).sort(), ["boundaryStageId", "taskId"])
    && identity.flowId === "autophysicist-lightweight" && originId(identity.linkedFrom.taskId) && identity.linkedFrom.taskId !== identity.taskId
    && inherited.length > 0 && identity.linkedFrom.boundaryStageId === inherited.at(-1) && canonicalTime(identity.createdAt), "LINK_CREATION_INVALID");
  const read = async relative => {
    const target = path.join(taskRoot, relative);
    const directory = path.dirname(target), stat = await fs.lstat(directory);
    need(stat.isDirectory() && !stat.isSymbolicLink() && samePath(await fs.realpath(directory), directory), "LINK_CREATION_INVALID");
    try { return await readRegular(target); }
    catch (error) { error.readOnlyPath = target; throw error; }
  };
  const intentRaw = await read("run/link-intent.json"), inheritanceRaw = await read("inherited/inheritance.json");
  const intent = JSON.parse(intentRaw.toString("utf8")), inheritance = JSON.parse(inheritanceRaw.toString("utf8"));
  need(object(intent) && same(Object.keys(intent).sort(), ["schemaVersion", "linkId", "status", "taskId", "originTaskId", "boundaryStageId", "requestedAt", "completedAt"].sort())
    && intent.schemaVersion === 1 && intent.status === "completed" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(intent.linkId ?? "")
    && intent.taskId === identity.taskId && intent.originTaskId === identity.linkedFrom.taskId && intent.boundaryStageId === inherited.at(-1)
    && canonicalTime(intent.requestedAt) && intent.requestedAt === intent.completedAt && intent.requestedAt === identity.createdAt
    && Date.parse(intent.completedAt) <= Date.now()
    && inheritance.schemaVersion === 1 && inheritance.kind === "autophysicist-lightweight-inheritance" && inheritance.taskId === identity.taskId
    && inheritance.createdAt === identity.createdAt && inheritance.origin?.taskId === intent.originTaskId
    && inheritance.boundary?.stageId === intent.boundaryStageId && inheritance.boundary.stageNumber === inherited.length
    && Array.isArray(inheritance.inheritedStages) && same(inheritance.inheritedStages.map(stage => stage?.stageId), inherited)
    && inheritance.inheritedStages.every((stage, index) => stage?.stageNumber === index + 1), "LINK_CREATION_INVALID");
  return { kind: "linked", inheritedPrefix: [...inherited], identitySha256: sha256(identityRaw),
    linkIntentSha256: sha256(intentRaw), inheritanceSha256: sha256(inheritanceRaw) };
}

/** Production metadata sampler. Only the exact composing open call may be
 * temporarily absent. A wait is a read-only transaction observation, NEVER a
 * resend, acceptance proof or deadline extension. State/control fence each read.
 * Production observers can return a stable preparation-pending sample instead
 * of timing the engine's composition as a short publication race. It grants no
 * author admission; the Auto loop retains its original cumulative idle limit.
 */
export async function readAutoTaskSample({ taskRoot, task, releaseFingerprint, modelId, stages, expectedCallIds = [], expectedTimerCallIds = expectedCallIds,
  expectedSource = null, initialAdmission = false, scope = "all", signal = null, pendingWaitMs = 10_000, pollMs = 25, reconnectContinuation = null,
  observePreparation = false } = {}) {
  need(path.isAbsolute(taskRoot ?? "") && taskId(task) && digest(releaseFingerprint) && typeof modelId === "string"
    && Array.isArray(stages) && stages.length > 0 && new Set(stages).size === stages.length && stages.every(stage => typeof stage === "string" && /^[a-z0-9_]+$/.test(stage))
    && typeof initialAdmission === "boolean" && typeof observePreparation === "boolean" && (!initialAdmission || scope === "all")
    && ["all", "current"].includes(scope) && expectedCallIds.every(callId) && expectedTimerCallIds.every(callId)
    && Number.isSafeInteger(pendingWaitMs) && pendingWaitMs >= 0 && pendingWaitMs <= 30_000
    && Number.isSafeInteger(pollMs) && pollMs >= 1 && pollMs <= 1000, "SAMPLE_OPTIONS");
  const started = Date.now(), until = started + pendingWaitMs;
  const file = async target => {
    try { return await readRegular(target); }
    catch (error) { error.readOnlyPath = target; throw error; }
  };
  const parse = raw => JSON.parse(raw.toString("utf8"));
  const stateFile = path.join(taskRoot, "run/state.json"), controlFile = path.join(taskRoot, "control.json"), callsRoot = path.join(taskRoot, "calls");
  const optional = async target => { try { return await file(target); } catch (error) { if (error.code === "ENOENT") return null; throw error; } };
  const fail = (code, target) => { try { need(false, code); } catch (error) { error.readOnlyPath = target; throw error; } };
  let attempts = 0, pendingPath, sampledSource = expectedSource;
  for (;;) {
    need(!signal?.aborted, "INTERRUPTED"); attempts += 1;
    const identityRaw = await file(path.join(taskRoot, "task.json")), stateRaw = await file(stateFile), ctlRaw = await file(controlFile);
    const identity = parse(identityRaw), state = parse(stateRaw), ctl = parse(ctlRaw), open = state.openCall?.callId ?? null;
    const source = await readTaskSource({ taskRoot, identityRaw, state, stages });
    if (sampledSource) need(same(source, sampledSource), "SOURCE_CHANGED");
    else sampledSource = source;
    const totalPrefix = [...source.inheritedPrefix, ...(state.position?.delivered ?? [])];
    need(identity.taskId === task && identity.createdReleaseFingerprint === releaseFingerprint
      && state.schemaVersion === 1 && state.identityUnverifiedAccepted === false && ctl.schemaVersion === 1 && ctl.modelId === modelId
      && state.requestShape === "full" && Array.isArray(state.position?.delivered) && prefix(totalPrefix, stages) && totalPrefix.length <= stages.length
      && state.position.stageId === (stages[totalPrefix.length] ?? null), "TASK_IDENTITY_OR_PREFIX_CHANGED");
    if (initialAdmission) {
      need(state.position.delivered.length === 0 && open === null && ctl.auto === false && ctl.request === "none"
        && state.machine.kind === "waiting_user" && initialReason(source.kind, state.machine.reason), "INITIAL_NOT_FRESH");
      need(await absent(path.join(taskRoot, ".engine-lock")) && await absent(path.join(taskRoot, "run/redo-intent.json")), "INITIAL_HAS_HISTORY");
      const executions = await fs.readdir(path.join(taskRoot, "run/executions")).catch(error => { if (error.code === "ENOENT") return []; throw error; });
      need(executions.length === 0 && expectedCallIds.length === 0, "INITIAL_HAS_HISTORY");
    }
    need(open === null || callId(open) && state.openCall.stageId === state.position.stageId, "OPEN_CALL_UNKNOWN");
    const composing = open !== null && state.machine.kind === "executing" && state.machine.activity === "model_call" && ctl.auto === true && ctl.request === "none";
    const pristine = open === null && expectedCallIds.length === 0 && state.position.delivered.length === 0
      && state.machine.kind === "waiting_user" && initialReason(source.kind, state.machine.reason) && ctl.request === "none";
    let namespaceMissing = false, names;
    if (scope === "all") {
      try { names = await fs.readdir(callsRoot); }
      catch (error) { if (error.code !== "ENOENT") { error.readOnlyPath = callsRoot; throw error; } namespaceMissing = true; names = []; }
    } else names = open ? [open] : [];
    need(names.every(callId), "CALL_NAMESPACE_UNKNOWN");
    if (initialAdmission) need(names.length === 0, "INITIAL_HAS_HISTORY");
    const calls = [], missing = [], historicalReconnectCalls = new Set(), historicalBytes = new Map();
    for (const name of names) {
      const target = path.join(callsRoot, name, "meta.json"), raw = await optional(target);
      if (raw === null) { missing.push({ name, target }); continue; }
      const meta = parse(raw);
      const historicalReconnect = reconnectAutoHistoricalMetaEligible(reconnectContinuation, { taskRoot, task, releaseFingerprint, modelId, meta });
      need(meta.schemaVersion === 1 && meta.callId === name && meta.model?.id === modelId && meta.channel === "api" && meta.releaseFingerprint === releaseFingerprint
        && stages.indexOf(meta.stageId) >= source.inheritedPrefix.length && stages.indexOf(meta.stageId) < stages.length
        && (historicalReconnect || ["prepared", "sent", "received"].includes(meta.status) && !meta.plan?.resendOf && !meta.resolution && !meta.notSent), "CALL_FAILURE_OR_RETRY");
      if (historicalReconnect) {
        need(name !== open, "REJECTED_OLD_CALL_IS_CURRENT");
        const oldTimerPath = path.join(taskRoot, "service/timers", `${name}.json`), timerRaw = await file(oldTimerPath);
        need(reconnectAutoHistoricalTimerEligible(reconnectContinuation, { taskRoot, callId: name, timer: parse(timerRaw) })
          && await absent(path.join(callsRoot, name, "answer.txt")), "REJECTED_OLD_TIMER_OR_ANSWER_CHANGED");
        historicalReconnectCalls.add(name); historicalBytes.set(oldTimerPath, timerRaw); historicalBytes.set(target, raw);
      }
      calls.push(meta);
    }
    const current = calls.find(item => item.callId === open) ?? null;
    let preparationKind;
    let currentTimer = null;
    const timerPath = open ? path.join(taskRoot, "service/timers", `${open}.json`) : null;
    if (current?.status === "sent") { const raw = await optional(timerPath); if (raw !== null) currentTimer = parse(raw); }
    if (scope === "all" && expectedCallIds.some(id => !names.includes(id))) fail("HISTORICAL_CALL_MISSING", callsRoot);
    if (current?.status === "sent" && currentTimer === null && expectedTimerCallIds.includes(open)) fail("CURRENT_TIMER_MISSING", timerPath);
    // An observed terminal/extended/invalid timer never becomes a pending wait,
    // including when a concurrent state write makes the sample unstable.
    if (currentTimer) authorDeadline(current, currentTimer, { release: releaseFingerprint });
    // No observation assembled across a state/control handoff is returned.
    const stateAfter = await file(stateFile), ctlAfter = await file(controlFile), identityAfter = await file(path.join(taskRoot, "task.json"));
    for (const [target, raw] of historicalBytes) need((await file(target)).equals(raw), "REJECTED_OLD_TIMER_OR_ANSWER_CHANGED");
    for (const name of historicalReconnectCalls) need(await absent(path.join(callsRoot, name, "answer.txt")), "REJECTED_OLD_TIMER_OR_ANSWER_CHANGED");
    const sourceAfter = await readTaskSource({ taskRoot, identityRaw: identityAfter, state: parse(stateAfter), stages });
    need(same(sourceAfter, sampledSource), "SOURCE_CHANGED");
    const changed = !stateRaw.equals(stateAfter) || !ctlRaw.equals(ctlAfter);
    if (changed) {
      const laterState = parse(stateAfter), laterControl = parse(ctlAfter);
      if (laterControl.request !== "none" || !laterControl.auto || laterState.machine.kind === "technical_pause") fail("SAMPLE_INTERRUPTED", controlFile);
      need(calls.filter(item => item.status !== "received" && !historicalReconnectCalls.has(item.callId)).every(item => item.callId === open || item.callId === laterState.openCall?.callId), "UNBOUND_ACTIVE_CALL");
      for (const item of missing) if (expectedCallIds.includes(item.name) || item.name !== open && item.name !== laterState.openCall?.callId)
        fail("HISTORICAL_META_MISSING", item.target);
      pendingPath = stateFile;
    } else {
      // A next-stage meta may appear after the first state read. Judge its
      // upper bound only on a stable state/control sample, never during handoff.
      need(calls.every(item => stages.indexOf(item.stageId) <= totalPrefix.length), "CALL_FAILURE_OR_RETRY");
      need(current === null || current.stageId === state.position.stageId, "CALL_STAGE_CHANGED");
      need(calls.filter(item => item.status !== "received" && !historicalReconnectCalls.has(item.callId)).every(item => item.callId === open), "UNBOUND_ACTIVE_CALL");
      if (open && (!current || current.status === "sent" && currentTimer === null) && (ctl.request !== "none" || !ctl.auto || state.machine.kind === "technical_pause"))
        fail("SAMPLE_INTERRUPTED", controlFile);
      if (scope === "all") {
        if (expectedCallIds.some(id => !names.includes(id))) fail("HISTORICAL_CALL_MISSING", callsRoot);
        if (namespaceMissing && !pristine && !(composing && expectedCallIds.length === 0 && state.position.delivered.length === 0)) fail("CALL_NAMESPACE_MISSING", callsRoot);
      }
      for (const item of missing) if (item.name !== open || expectedCallIds.includes(item.name)) fail("HISTORICAL_META_MISSING", item.target);
      if (open && !current) {
        if (!composing || expectedCallIds.includes(open)) fail("CURRENT_META_MISSING", path.join(callsRoot, open, "meta.json"));
        pendingPath = path.join(callsRoot, open, "meta.json");
        preparationKind = "metadata";
      } else if (current?.status === "sent" && currentTimer === null) {
        if (!composing || expectedTimerCallIds.includes(open)) fail("CURRENT_TIMER_MISSING", timerPath);
        pendingPath = timerPath;
        preparationKind = "timer";
      } else if (observePreparation && current?.status === "prepared") {
        if (!composing) fail("SAMPLE_INTERRUPTED", controlFile);
        need(!expectedTimerCallIds.includes(open) && !current.sentWith && !current.receipt && !current.endedAt, "CALL_NOT_PREPARED");
        pendingPath = path.join(callsRoot, open, "meta.json");
        preparationKind = "dispatch";
      } else {
        need(!signal?.aborted, "INTERRUPTED");
        return { state, ctl, calls, current, currentTimer, source, attempts, pendingWaitedMs: Date.now() - started, observationOnly: true };
      }
      if (observePreparation && preparationKind) {
        // A missing first timer is not a timer/deadline qualification. Still
        // refuse malformed, ended or stale sent metadata before observing it.
        if (preparationKind === "timer") {
          const now = Date.now(), sent = Date.parse(current.sentWith?.at ?? "");
          need(current.channel === "api" && current.releaseFingerprint === releaseFingerprint
            && current.sentWith?.releaseFingerprint === releaseFingerprint && !current.notSent && !current.receipt && !current.endedAt, "CALL_NOT_SENT");
          need(Number.isSafeInteger(sent) && sent <= now, "TIMER_UNKNOWN_ENDED_OR_EXTENDED");
          need(sent + CALL_CAP_MS - now > SAFETY_MS, "DEADLINE_EXHAUSTED");
        }
        need(!signal?.aborted, "INTERRUPTED");
        return { state, ctl, calls, current, currentTimer, source, attempts, pendingWaitedMs: Date.now() - started,
          preparationPending: { callId: open, stageId: state.position.stageId, kind: preparationKind, path: pendingPath },
          ready: false, observationOnly: true };
      }
    }
    if (Date.now() >= until) fail("CURRENT_METADATA_WAIT_EXHAUSTED", pendingPath);
    await new Promise((resolve, reject) => {
      const aborted = () => { clearTimeout(timer); signal.removeEventListener("abort", aborted); reject(Object.assign(new Error(), { code: "AUTO_CODEX_INTERRUPTED" })); };
      const timer = setTimeout(() => { signal?.removeEventListener("abort", aborted); resolve(); }, Math.min(pollMs, Math.max(1, until - Date.now())));
      if (signal?.aborted) { clearTimeout(timer); reject(Object.assign(new Error(), { code: "AUTO_CODEX_INTERRUPTED" })); }
      else signal?.addEventListener("abort", aborted, { once: true });
    });
  }
}

/** Receipt-only observation for this one already published/bound call. This
 * permits answered-timer -> answer write -> received-meta finalization, not a
 * new author admission. Returns fingerprints only; never decodes the answer.
 */
const uptakeStopBoundary = (state, stageId, expectedBudget, stageIds) => {
  const index = Array.isArray(stageIds) ? stageIds.indexOf(stageId) : -1;
  return state?.schemaVersion === 1 && state.requestShape === "full" && state.identityUnverifiedAccepted === false
    && state.machine?.kind === "waiting_user" && state.machine.reason === "stop_boundary" && state.openCall === null
    && expectedBudget?.stopAfterStageId === stageId && index >= 0 && index + 1 < stageIds.length
    && new Set(stageIds).size === stageIds.length && stageIds.every(id => typeof id === "string" && /^[a-z0-9_]+$/.test(id))
    && state.position?.stageId === stageIds[index + 1] && Array.isArray(state.position.delivered)
    && state.position.delivered.at(-1) === stageId && (state.position.inherited === undefined || Array.isArray(state.position.inherited))
    && isDeepStrictEqual([...(state.position.inherited ?? []), ...state.position.delivered], stageIds.slice(0, index + 1));
};
/** Pure additional gate for a saved public boundary. The caller still applies
 * the ordinary model/release/deadline/control and stable-sample checks. */
export function validateAutoUptakeBoundaryReceipt({ state, stageId, expectedBudget, stageIds, meta, timer,
  answerSha256, answerBytes, observedSha256, observedBytes } = {}) {
  need(uptakeStopBoundary(state, stageId, expectedBudget, stageIds) && meta?.stageId === stageId && meta.status === "received"
    && meta.receipt?.finishReason === "stop" && meta.receipt.stoppedWhileInFlight !== true
    && timer?.ended === "answered" && canonicalTime(timer.endedAt) && Array.isArray(timer.extensions) && timer.extensions.length === 0
    && digest(answerSha256) && Number.isSafeInteger(answerBytes) && answerBytes > 0
    && observedSha256 === answerSha256 && observedBytes === answerBytes, "UPTAKE_STOPPED");
  return { receiptOnly: true, newAuthorAdmissionAuthorized: false };
}
export async function readAutoUptakeSample({ taskRoot, boundCallId, stageId, releaseFingerprint, modelId, answerSha256, answerBytes,
  deadlineAtMs, expectedBudget, stageIds = null, signal = null } = {}) {
  need(path.isAbsolute(taskRoot ?? "") && callId(boundCallId) && typeof stageId === "string" && digest(releaseFingerprint) && typeof modelId === "string"
    && digest(answerSha256) && Number.isSafeInteger(answerBytes) && answerBytes > 0 && Number.isSafeInteger(deadlineAtMs) && object(expectedBudget), "UPTAKE_SAMPLE_OPTIONS");
  need(!signal?.aborted && Date.now() < deadlineAtMs, "UPTAKE_WAIT_EXHAUSTED");
  // Canonicalize caller key order only. Do not filter the expected side: extra
  // runtime/unknown fields must remain observable mismatches, not be swallowed.
  const expected = sortedFields(expectedBudget);
  const read = async target => { try { return await readRegular(target); } catch (error) { error.readOnlyPath = target; throw error; } };
  const parse = raw => JSON.parse(raw.toString("utf8")), ctlFile = path.join(taskRoot, "control.json"), stateFile = path.join(taskRoot, "run/state.json");
  const machine = state => {
    need(state?.schemaVersion === 1 && state.requestShape === "full" && state.identityUnverifiedAccepted === false, "UPTAKE_STATE_UNKNOWN");
    if (uptakeStopBoundary(state, stageId, expected, stageIds)) return;
    need(state.machine?.kind !== "technical_pause" && !["user_paused", "user_stopped", "stop_boundary"].includes(state.machine?.reason), "UPTAKE_STOPPED");
    need(state.machine?.kind === "executing" && ["model_call", "tools", "rendering", "committing"].includes(state.machine.activity)
      || state.machine?.kind === "waiting_user" && ["not_started", "between_stages"].includes(state.machine.reason)
      || state.machine?.kind === "flow_complete", "UPTAKE_STATE_UNKNOWN");
  };
  const ctlRaw = await read(ctlFile), stateRaw = await read(stateFile), ctl = parse(ctlRaw);
  machine(parse(stateRaw));
  need(ctl.auto === true && ctl.request === "none" && isDeepStrictEqual(budgetOf(ctl), expected), "UPTAKE_STOPPED");
  const callRoot = path.join(taskRoot, "calls", boundCallId), metaRaw = await read(path.join(callRoot, "meta.json")), meta = parse(metaRaw);
  const timerRaw = await read(path.join(taskRoot, "service/timers", `${boundCallId}.json`)), timer = parse(timerRaw);
  need(meta.schemaVersion === 1 && meta.callId === boundCallId && meta.stageId === stageId && meta.releaseFingerprint === releaseFingerprint && meta.sentWith?.releaseFingerprint === releaseFingerprint
    && ["sent", "received"].includes(meta.status) && !meta.notSent && !meta.plan?.resendOf && !meta.resolution
    && meta.channel === "api" && meta.model?.id === modelId && meta.receipt?.stoppedWhileInFlight !== true
    && (!meta.receipt || meta.receipt.finishReason === "stop"), "UPTAKE_FAILED_OR_UNKNOWN");
  const sentAt = Date.parse(meta.sentWith.at), start = Date.parse(timer.startedAt), end = Date.parse(timer.deadlineAt), endedAt = Date.parse(timer.endedAt);
  const timerStructureValid = timer.schemaVersion === 1 && timer.callId === boundCallId && timer.timeoutMs === CALL_CAP_MS && Array.isArray(timer.extensions) && timer.extensions.length === 0
    && Number.isSafeInteger(sentAt) && Number.isSafeInteger(start) && Number.isSafeInteger(end) && sentAt <= start
    && end === start + timer.timeoutMs && deadlineAtMs <= Math.min(end, sentAt + CALL_CAP_MS)
    && (timer.ended === null && timer.endedAt === null || timer.ended === "answered" && Number.isSafeInteger(endedAt) && start <= endedAt && endedAt <= end);
  const validateTimer = now => {
    try {
      need(timerStructureValid && start <= now && (timer.ended !== "answered" || endedAt <= now), "UPTAKE_TIMER_FAILED_OR_UNKNOWN");
    } catch (error) {
    if (error?.code === "AUTO_CODEX_UPTAKE_TIMER_FAILED_OR_UNKNOWN") {
      try {
        const numeric = value => typeof value === "number" && Number.isFinite(value) ? value : null;
        const predicates = {
          schemaVersionOne: timer.schemaVersion === 1,
          callIdMatches: timer.callId === boundCallId,
          timeoutMatchesCap: timer.timeoutMs === CALL_CAP_MS,
          extensionsArray: Array.isArray(timer.extensions),
          extensionsEmpty: Array.isArray(timer.extensions) && timer.extensions.length === 0,
          sentAtSafeInteger: Number.isSafeInteger(sentAt), startSafeInteger: Number.isSafeInteger(start), endSafeInteger: Number.isSafeInteger(end),
          sentNotAfterStart: sentAt <= start, startNotAfterNow: start <= now,
          exactTimerDeadline: end === start + timer.timeoutMs,
          admittedDeadlineWithinBound: deadlineAtMs <= Math.min(end, sentAt + CALL_CAP_MS),
          unendedKind: timer.ended === null, unendedAtNull: timer.endedAt === null,
          answeredKind: timer.ended === "answered", endedAtSafeInteger: Number.isSafeInteger(endedAt),
          startNotAfterEndedAt: start <= endedAt, endedAtWithinNowAndDeadline: endedAt <= Math.min(now, end),
        };
        uptakeTimerDiagnostics.set(error, {
          schemaVersion: "lightweight-auto-codex-uptake-timer-diagnostic-v1",
          times: { nowMs: numeric(now), admittedDeadlineAtMs: numeric(deadlineAtMs), sentAtMs: numeric(sentAt), startMs: numeric(start),
            endMs: numeric(end), endedAtMs: numeric(endedAt), timeoutMs: numeric(timer.timeoutMs) },
          validity: { nowSafeInteger: Number.isSafeInteger(now), admittedDeadlineSafeInteger: Number.isSafeInteger(deadlineAtMs) },
          extensionCount: Array.isArray(timer.extensions) ? timer.extensions.length : null,
          raw: { meta: { bytes: metaRaw.length, sha256: sha256(metaRaw) }, timer: { bytes: timerRaw.length, sha256: sha256(timerRaw) } },
          predicates,
          branches: { unended: predicates.unendedKind && predicates.unendedAtNull,
            answered: predicates.answeredKind && predicates.endedAtSafeInteger && predicates.startNotAfterEndedAt && predicates.endedAtWithinNowAndDeadline },
        });
      } catch { /* Diagnostics cannot replace the original refusal. */ }
    }
      throw error;
    }
  };
  // Static identity/deadline failures remain immediate. A valid timer's wall
  // clock bounds belong to the completed asynchronous sample below, not an
  // earlier point while its answer/state/control observations are unfinished.
  if (!timerStructureValid) validateTimer(Date.now());
  let bytes = null;
  try { bytes = await read(path.join(callRoot, "answer.txt")); }
  catch (error) { if (error.code !== "ENOENT" || meta.status === "received") throw error; }
  const stateAfterRaw = await read(stateFile), ctlAfterRaw = await read(ctlFile);
  if (bytes) need(sha256(bytes) === answerSha256 && bytes.length === answerBytes, "UPTAKE_BYTES_DIFFER");
  const stateAfter = parse(stateAfterRaw), ctlAfter = parse(ctlAfterRaw);
  machine(stateAfter);
  need(ctlAfter.auto === true && ctlAfter.request === "none" && isDeepStrictEqual(budgetOf(ctlAfter), expected) && stateAfter.machine.kind !== "technical_pause", "UPTAKE_STOPPED");
  const sampleEndNow = Date.now();
  need(!signal?.aborted && sampleEndNow < deadlineAtMs, "UPTAKE_WAIT_EXHAUSTED");
  // A backend timestamp can briefly lead this process's wall clock even after
  // its bytes were read. Reobserve the same receipt within the existing short
  // wait; never accept a future timestamp or create another author admission.
  if (start > sampleEndNow || timer.ended === "answered" && endedAt > sampleEndNow)
    return { ready: false, observationOnly: true, clockPending: true };
  validateTimer(sampleEndNow);
  if (!stateRaw.equals(stateAfterRaw) || !ctlRaw.equals(ctlAfterRaw)) return { ready: false, observationOnly: true, changed: true };
  if (stateAfter.machine.kind === "waiting_user" && stateAfter.machine.reason === "stop_boundary")
    validateAutoUptakeBoundaryReceipt({ state: stateAfter, stageId, expectedBudget: expected, stageIds, meta, timer,
      answerSha256, answerBytes, observedSha256: bytes === null ? null : sha256(bytes), observedBytes: bytes?.length ?? null });
  if (meta.status === "received") {
    need(bytes !== null && meta.receipt?.finishReason === "stop", "UPTAKE_BYTES_DIFFER");
    return { ready: true, status: "received", sha256: answerSha256, callId: boundCallId, stageId, planPurpose: meta.plan?.purpose ?? "stage",
      afterToolRound: Boolean(meta.plan?.afterToolRound), observationOnly: true };
  }
  need(stateAfter.openCall?.callId === boundCallId && stateAfter.position?.stageId === stageId && stateAfter.machine.kind === "executing", "UPTAKE_NOT_CURRENT");
  return { ready: false, status: meta.status, callId: boundCallId, observationOnly: true };
}

/** One short cumulative receipt-finalization wait, never a new author permit. */
export async function waitForAutoUptake({ pendingWaitMs = 10_000, ...options } = {}) {
  need(Number.isSafeInteger(pendingWaitMs) && pendingWaitMs >= 0 && pendingWaitMs <= 10_000, "UPTAKE_SAMPLE_OPTIONS");
  const monotonicStart = performance.now(), wallStart = Date.now();
  const until = Math.min(options.deadlineAtMs, wallStart + pendingWaitMs);
  // Preserve the initial remaining deadline under a backward/frozen wall clock.
  // Neither bound is rebased after a pending observation.
  const monotonicUntil = monotonicStart + Math.max(0, until - wallStart);
  for (;;) {
    need(!options.signal?.aborted && Date.now() < until && performance.now() < monotonicUntil, "UPTAKE_WAIT_EXHAUSTED");
    const observed = await readAutoUptakeSample(options);
    need(!options.signal?.aborted && Date.now() < until && performance.now() < monotonicUntil, "UPTAKE_WAIT_EXHAUSTED");
    if (observed.ready) return observed;
    await new Promise(resolve => setTimeout(resolve, Math.min(25, Math.max(1, Math.min(until - Date.now(), monotonicUntil - performance.now())))));
  }
}

/** Pure policy; a decision is NOT an operation permit. Effects recheck admission. */
export function decideAuto(snapshot, { starting = false, completed = 0 } = {}) {
  const stop = code => ({ action: "stop", code });
  if (snapshot.stop || snapshot.controlRequest !== "none") return stop("STOP_OR_PAUSE");
  if (snapshot.lock || snapshot.intents || snapshot.stopped || snapshot.historyFailure) return stop("UNRESOLVED_BOUNDARY");
  if (snapshot.machineKind === "technical_pause") return stop("TECHNICAL_PAUSE");
  if (snapshot.machineKind === "waiting_user" && !["not_started", "between_stages"].includes(snapshot.machineReason)
    && !(starting && snapshot.sourceKind === "linked" && snapshot.machineReason === "linked_run_created" && snapshot.fresh === true)) return stop("WAITING_USER_BOUNDARY");
  if (!starting && snapshot.auto !== true) return stop("AUTO_OFF");
  if (starting) return snapshot.auto === false && snapshot.fresh === true ? { action: "auto-on" } : stop("NOT_FRESH");
  if (!["executing", "waiting_user", "flow_complete"].includes(snapshot.machineKind) || snapshot.activity === "awaiting_manual") return stop("MACHINE_UNKNOWN");
  const historicalClosed = item => reconnectAutoHistoricalClosedEligible(snapshot.reconnectContinuation, item, snapshot.head);
  if (snapshot.requests.some(item => !["audited", "queued"].includes(item.state) && !historicalClosed(item))) return stop("UNFINISHED_REQUEST");
  if (snapshot.actions.some(item => !["claim", "intake", "rotate"].includes(item.action))) return stop("UNSUPPORTED_NEXT");
  if (completed > ROTATION || snapshot.requests.filter(item => item.state === "queued").length > 1) return stop("ROTATION_OR_SERIALITY");
  if (snapshot.preparationPending !== undefined && snapshot.preparationPending !== null) {
    const pending = snapshot.preparationPending;
    const statusByKind = { metadata: null, dispatch: "prepared", timer: "sent" };
    if (!exactKeys(pending, ["callId", "stageId", "kind", "path"]) || !callId(pending.callId)
      || !Object.hasOwn(statusByKind, pending.kind) || pending.callId !== snapshot.openCallId || pending.stageId !== snapshot.stageId
      || typeof pending.stageId !== "string" || !/^[a-z0-9_]+$/.test(pending.stageId)
      || snapshot.currentStatus !== statusByKind[pending.kind] || snapshot.machineKind !== "executing" || snapshot.activity !== "model_call"
      || snapshot.auto !== true || typeof pending.path !== "string" || !path.isAbsolute(pending.path)) return stop("PREPARATION_SAMPLE_INVALID");
    const suffix = pending.kind === "timer" ? path.join("service", "timers", `${pending.callId}.json`) : path.join("calls", pending.callId, "meta.json");
    if (!path.normalize(pending.path).endsWith(`${path.sep}${suffix}`)) return stop("PREPARATION_SAMPLE_INVALID");
    if (snapshot.requests.some(item => item.state === "queued") || snapshot.actions.some(item => item.action !== "intake")) return stop("PREPARATION_WITH_QUEUED_REQUEST");
    return completed === ROTATION ? { action: "rotate" } : { action: "wait", reason: "current_request_preparation" };
  }
  if (snapshot.machineKind === "flow_complete") return snapshot.requests.every(item => item.state === "audited" || historicalClosed(item)) && !snapshot.openCallId
    ? { action: "final-audit" } : stop("INCOMPLETE_TERMINAL");
  if (completed === ROTATION) return { action: "rotate" };
  const queued = snapshot.actions.find(item => item.action === "claim");
  if (queued) return { action: "request", req: queued.req };
  if (snapshot.actions.some(item => item.action === "rotate")) return stop("UNEXPECTED_ROTATION");
  return { action: "intake" };
}

/** Recheck the original intake decision at its actual admission boundary. A
 * legitimate new preparation phase defers it without an intake mutation. */
export function decideAutoIntake(snapshot, epoch) {
  const decision = decideAuto(snapshot);
  need(Number.isSafeInteger(epoch) && epoch > 0 && snapshot.epoch === epoch
    && (decision.action === "intake" || decision.action === "wait" && snapshot.preparationPending), "INTAKE_NOT_ADMITTED");
  return decision;
}

/** Actual unextended/unended timer, conservatively capped at sent time + call cap. */
export function authorDeadline(meta, timer, { now = Date.now(), capMs = CALL_CAP_MS, safetyMs = SAFETY_MS, release } = {}) {
  const sent = Date.parse(meta?.sentWith?.at ?? ""), start = Date.parse(timer?.startedAt ?? ""), end = Date.parse(timer?.deadlineAt ?? "");
  need(Number.isSafeInteger(now) && Number.isSafeInteger(capMs) && capMs > 0 && capMs <= CALL_CAP_MS
    && Number.isSafeInteger(safetyMs) && safetyMs >= 60_000 && safetyMs <= 600_000, "DEADLINE_CONFIG");
  need(callId(meta?.callId) && meta.status === "sent" && meta.channel === "api" && meta.releaseFingerprint === release
    && meta.sentWith?.releaseFingerprint === release && !meta.notSent && !meta.receipt && !meta.endedAt, "CALL_NOT_SENT");
  need(timer?.schemaVersion === 1 && timer.callId === meta.callId && timer.timeoutMs === capMs && timer.endedAt === null && timer.ended === null
    && Array.isArray(timer.extensions) && timer.extensions.length === 0 && Number.isSafeInteger(sent) && Number.isSafeInteger(start)
    && Number.isSafeInteger(end) && sent <= start && start <= now && end === start + timer.timeoutMs, "TIMER_UNKNOWN_ENDED_OR_EXTENDED");
  const deadlineAtMs = Math.min(end, sent + capMs), remainingMs = deadlineAtMs - now;
  need(remainingMs > safetyMs, "DEADLINE_EXHAUSTED");
  return { deadlineAt: new Date(deadlineAtMs).toISOString(), deadlineAtMs, timerDeadlineAt: timer.deadlineAt,
    launchTimeoutMs: Math.min(capMs, remainingMs - safetyMs), safetyMs, remainingMs, deadlineExtended: false };
}

export function validateAutoConfig(config) {
  const keys = ["schemaVersion", "mode", "run", "instance", "task", "epoch", "operationId", "adapterRoot", "adapterFingerprint", "driverSha256", "nodeSha256",
    "runSha256", "prepare", "profile", "releaseFingerprint", "commit", "predecessor", "idleTimeoutMs", "supervision"];
  need(config && typeof config === "object" && !Array.isArray(config) && Object.keys(config).every(key => keys.includes(key)), "CONFIG_UNKNOWN_FIELD");
  need(config.schemaVersion === AUTO_CODEX_SCHEMA && ["initial", "rotation", "supervised", "checkpoint"].includes(config.mode) && taskId(config.task)
    && Number.isSafeInteger(config.epoch) && config.epoch > 0 && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(config.operationId ?? ""), "CONFIG_IDENTITY");
  for (const key of ["run", "instance", "adapterRoot"]) need(typeof config[key] === "string" && path.isAbsolute(config[key]), "CONFIG_PATH");
  for (const key of ["adapterFingerprint", "driverSha256", "nodeSha256", "runSha256", "releaseFingerprint"]) need(digest(config[key]), "CONFIG_PIN");
  need(/^[0-9a-f]{40}$/.test(config.commit ?? ""), "CONFIG_COMMIT");
  for (const ref of [config.prepare, config.profile, ...(config.mode !== "initial" ? [config.predecessor] : []), ...(config.supervision ? [config.supervision] : [])])
    need(ref && Object.keys(ref).length === 2 && path.isAbsolute(ref.file ?? "") && digest(ref.sha256), "CONFIG_REFERENCE");
  need(config.mode !== "initial" || config.predecessor === undefined, "CONFIG_PREDECESSOR");
  need(["supervised", "checkpoint"].includes(config.mode) ? pinnedReference(config.supervision) : config.supervision === undefined || config.mode === "rotation" && pinnedReference(config.supervision), "CONFIG_SUPERVISION");
  need(config.idleTimeoutMs === undefined || Number.isSafeInteger(config.idleTimeoutMs) && config.idleTimeoutMs >= 1000 && config.idleTimeoutMs <= CALL_CAP_MS, "CONFIG_WAIT");
  need(!within(config.instance, config.run) && !within(config.run, config.instance), "CONFIG_OVERLAP");
  return config;
}

/** Injected interfaces are a programmatic neutral-test seam, never CLI options. */
export async function runAutoCodex(config, { api = null, signal = null, timingClock = undefined } = {}) {
  validateAutoConfig(config);
  // Programmatic neutral-test clock only; config/CLI and operational clocks stay unchanged.
  const timing = createEngineeringTiming({ nowNs: timingClock });
  const timed = (phase, callback, req = null) => measureEngineeringTiming(timing, phase, callback, { req });
  api ??= createAutoCodexApi(config, signal, { timing });
  const active = () => need(!signal?.aborted, "INTERRUPTED");
  const report = { schemaVersion: AUTO_CODEX_SCHEMA, operationId: config.operationId, task: config.task, epoch: config.epoch,
    mode: config.mode, startedAt: new Date().toISOString(), kind: "stopped", passedUnattended: false, scientificQualityEstablished: false,
    ...(config.supervision ? { supervision: config.supervision, operationalContinuation: true } : {}),
    autoControl: null, requests: [], resetsBudgetsOrDeadlines: false, automaticRestart: false };
  let acquired = false, idleSince = Date.now();
  const idleDeadlineAtMs = () => idleSince + (config.idleTimeoutMs ?? CALL_CAP_MS);
  try {
    active(); await timed("prepare", () => api.prepare()); active();
    await timed("acquire", () => api.acquire()); acquired = true;
    let current = await timed("snapshot", () => api.snapshot());
    if (config.mode === "initial") {
      need(decideAuto(current, { starting: true }).action === "auto-on", "INITIAL_NOT_FRESH");
      active(); await timed("begin", () => api.begin());
      // An immutable intent is saved BEFORE the sole public control call.
      active(); await api.markAutoIntent(); active();
      const input = await api.autoOn();
      need(input.accepted === true && Number.isSafeInteger(input.seq), "AUTO_ON_NOT_CONFIRMED");
      report.autoControl = input;
      await api.markAutoResult(input);
      for (;;) {
        if (signal?.aborted) throw Object.assign(new Error(), { code: "AUTO_CODEX_INTERRUPTED" });
        need(Date.now() < idleDeadlineAtMs(), "FIRST_CALL_WAIT_EXHAUSTED");
        current = await timed("snapshot", () => api.snapshot());
        need(current.auto === true && current.controlRequest === "none" && !current.stop && !current.stopped && !current.lock && !current.intents
          && !current.historyFailure && current.machineKind !== "technical_pause", "FIRST_CALL_STOPPED");
        need(Date.now() < idleDeadlineAtMs(), "FIRST_CALL_WAIT_EXHAUSTED");
        if (current.openCallId && current.currentStatus === "sent" && !current.preparationPending) break;
        await timed("wait", () => api.wait(signal, { deadlineAtMs: idleDeadlineAtMs() }));
      }
      active(); await timed("firstCall", () => api.firstCall());
    } else {
      const previous = await timed("predecessor", () => api.predecessor(current));
      report.autoControl = previous.autoControl;
      if (await api.supervisionSchema?.() === RECONNECT_AUTO_SUPERVISION_SCHEMA) report.reconnectAutoControl = await api.reconnectControl();
      if (config.mode === "checkpoint" && await api.supervisionSchema?.() === SAVED_BOUNDARY_SUPERVISION_SCHEMA) {
        if (previous.checkpointAutoControl) report.checkpointAutoControl = previous.checkpointAutoControl;
        report.savedBoundaryAutoControl = await api.checkpointControl();
      } else if (config.mode === "checkpoint") report.checkpointAutoControl = await api.checkpointControl();
      else if (previous.checkpointAutoControl) report.checkpointAutoControl = previous.checkpointAutoControl;
      if (config.mode !== "checkpoint" && previous.savedBoundaryAutoControl) report.savedBoundaryAutoControl = previous.savedBoundaryAutoControl;
      active(); await timed("begin", () => api.begin());
    }
    await timed("deployment", () => api.deployment());
    for (;;) {
      if (signal?.aborted) throw Object.assign(new Error(), { code: "AUTO_CODEX_INTERRUPTED" });
      current = await timed("snapshot", () => api.snapshot());
      const decision = decideAuto(current, { completed: report.requests.length });
      if (decision.action === "stop") throw Object.assign(new Error(), { code: `AUTO_CODEX_${decision.code}` });
      if (decision.action === "final-audit") {
        const final = await timed("finalAudit", () => api.finalAudit());
        const checkpointContinuation = config.supervision && [CHECKPOINT_SUPERVISION_SCHEMA, SAVED_BOUNDARY_SUPERVISION_SCHEMA].includes(await api.supervisionSchema?.());
        need((config.supervision ? checkpointContinuation ? final.passed === true || final.operationalContinuationComplete === true
          : final.operationalContinuationComplete === true && final.passed === false : final.passed === true)
          && current.deliveredCount === current.stageCount && !current.openCallId
          && (!config.supervision || current.stageCount === 25 && current.requests.every(item => item.state === "audited"
            || reconnectAutoHistoricalClosedEligible(current.reconnectContinuation, item, current.head)))
          && (await api.supervisionSchema?.() !== RECONNECT_AUTO_SUPERVISION_SCHEMA || final.rejectedReconnectContinuationComplete === true
            && final.passed === false && final.passedUnattended === false), "FINAL_AUDIT_FAILED");
        report.kind = "complete"; report.passedUnattended = !config.supervision; report.finalAudit = final; break;
      }
      if (decision.action === "rotate") { report.kind = "rotation"; break; }
      if (decision.action === "wait") {
        need(Date.now() < idleDeadlineAtMs(), "IDLE_WAIT_EXHAUSTED");
        active(); await timed("wait", () => api.wait(signal, { deadlineAtMs: idleDeadlineAtMs() }));
        need(Date.now() < idleDeadlineAtMs(), "IDLE_WAIT_EXHAUSTED");
        continue;
      }
      if (decision.action === "intake") {
        need(Date.now() - idleSince < (config.idleTimeoutMs ?? CALL_CAP_MS), "IDLE_WAIT_EXHAUSTED");
        active(); const result = await timed("intake", () => api.intake());
        need(result.skipped === 0 && result.queued <= 1 && result.recovered !== true, "INTAKE_NOT_FRESH");
        if (!result.queued) await timed("wait", () => api.wait(signal, { deadlineAtMs: idleDeadlineAtMs() }));
        continue;
      }
      need(reqId(decision.req), "REQUEST_LABEL");
      const req = decision.req;
      // Fresh original admissions before EACH claim / reservation / actual launch.
      await timed("admit.claim", () => api.admit(req, "claim"), req);
      active();
      const claimed = await timed("claim", () => api.claim(req), req);
      need(claimed.claimed === true && !claimed.completedInterruptedClaim && !claimed.raced && claimed.dispatchedInEpoch === report.requests.length + 1, "CLAIM_NOT_FRESH");
      await timed("admit.reserve", () => api.admit(req, "reserve", claimed), req);
      active();
      const reserved = await timed("reserve", () => api.reserve(req, claimed), req);
      need(reserved.startAllowed === true && reserved.alreadyReserved === false, "RESERVATION_NOT_FRESH");
      const beforeLaunch = await timed("admit.launch", () => api.admit(req, "launch", claimed), req);
      // Start the absolute cap BEFORE launchCodex's asynchronous file/packet preflight.
      const deadlineSignal = AbortSignal.timeout(beforeLaunch.launchTimeoutMs);
      const watch = await timed("watch.start", () => api.watch(req, claimed), req);
      const authorSignal = AbortSignal.any([deadlineSignal, watch.signal, ...(signal ? [signal] : [])]);
      let launchError = null, launched = null;
      try { need(!authorSignal.aborted, "AUTHOR_ALREADY_INTERRUPTED"); launched = await timed("launch.total", () => api.launch(req, claimed, reserved, beforeLaunch, authorSignal), req); }
      catch (error) { launchError = error; }
      finally { await timed("watch.close", () => watch.close(), req); }
      // Only an explicitly failed completion can use publication to retain a
      // rejection. Unknown exceptions/Stop/deadline must NEVER relay an answer.
      if (launched?.passed === false) {
        let retained = false;
        try { await timed("retainFailure", () => api.retainFailure(req), req); retained = true; }
        catch (error) { report.failureRetention = { code: stopCode(error) }; }
      // This is not an answer and never authorizes replay. An exactly bound,
      // retained rejection may end the transport as UNKNOWN despite unverified
      // lifecycle evidence; it certifies no cleanup. Existing publication,
      // Stop or deadline still forbids taking over that transport.
        if (retained && !authorSignal.aborted) {
          try { report.failureNotification = await timed("notifyFailure", () => api.notifyFailure(req), req); }
          catch (error) { report.failureNotification = { notified: false, code: stopCode(error) }; }
        }
      }
      if (launchError) throw launchError;
      need(launched?.passed === true && !authorSignal.aborted, "AUTHOR_FAILED_OR_INTERRUPTED");
      await timed("admit.publish", () => api.admit(req, "publish", claimed), req);
      need(!authorSignal.aborted, "PUBLICATION_INTERRUPTED");
      const published = await timed("publish", () => api.publish(req), req);
      need(published.published === true && digest(published.answerSha256), "LAUNCH_OR_PUBLICATION_FAILED");
      const uptake = await timed("uptake", () => api.uptake(req, published, beforeLaunch, signal), req);
      need(uptake.status === "received" && uptake.sha256 === published.answerSha256, "UPTAKE_DIFFERS");
      const audited = await timed("audit", () => api.audit(req), req);
      need(cleanAudit(audited) && audited.delivered.answerSha256 === published.answerSha256, "STRICT_AUDIT_FAILED");
      report.requests.push({ req, epoch: config.epoch, callId: uptake.callId, stageId: uptake.stageId,
        planPurpose: uptake.planPurpose, afterToolRound: uptake.afterToolRound, firstClaimAt: uptake.firstClaimAt,
        deadlineAt: beforeLaunch.deadlineAt, timeoutMs: beforeLaunch.launchTimeoutMs, clean: true, published: true, engineUptake: true,
        answerSha256: published.answerSha256, answerBytes: published.answerBytes, wholeInitialInputObserved: true, semanticReadingEstablished: null });
      idleSince = Date.now();
    }
    report.finalBoundary = await timed("checkpoint", () => api.checkpoint(current));
  } catch (error) {
    report.kind = "stopped"; report.passedUnattended = false;
    report.errorCode = stopCode(error);
    const uptakeTimerDiagnostic = uptakeTimerDiagnostics.get(error);
    if (uptakeTimerDiagnostic) report.uptakeTimerDiagnostic = uptakeTimerDiagnostic;
    const boundaryChanges = readBoundaryPreparationWitness(error)?.changes;
    if (Array.isArray(boundaryChanges)) report.boundaryChanges = boundaryChanges.slice(0, 32).filter(change => change && typeof change.kind === "string"
      && /^(?:static(?:-file|-directory|-unknown)?|dynamic-file|dynamic-directory)$/.test(change.kind)
      && typeof change.locator === "string" && change.locator.length <= 240 && /^(?:run|task|boundary)(?:\/[A-Za-z0-9_./-]+)?$/.test(change.locator)
      && [change.beforeSha256, change.afterSha256].every(hash => hash === null || /^[a-f0-9]{64}$/.test(hash)))
      .map(({ kind, locator, beforeSha256, afterSha256 }) => ({ kind, locator, beforeSha256, afterSha256 }));
    // Engineering paths only. Never copy an exception's message/body/prompt.
    if (typeof (error.readOnlyPath ?? error.path) === "string") report.errorPath = path.resolve(error.readOnlyPath ?? error.path);
    // No diagnostic includes author text, errors containing prompts or API bodies.
    if (acquired) report.finalBoundary = await timed("checkpoint", () => api.stoppedCheckpoint()).catch(() => ({ unreadable: true }));
  } finally {
    report.endedAt = new Date().toISOString();
    // Detached diagnostics only: never chained, put in packets or used by gates.
    // finish/release run afterward, so they are not falsely included in this snapshot.
    report.engineeringTiming = timing.snapshot();
    if (acquired) {
      // Failure is terminal too; a later process may NOT resume a stopped receipt.
      await api.finish(report);
      await api.release();
    }
  }
  return report;
}

/** The original production gates, exposed for explicit programmatic composition; no CLI recovery mode. */
export function createAutoCodexApi(config, externalSignal, { timing = null } = {}) {
  const output = path.join(config.run, "auto-codex");
  let taskRoot;
  const lockFile = path.join(config.run, "auto-codex.lock"), token = randomUUID();
  let prepared, stages, baseBudget, baselinePrefix, baselineSource, autoControl, checkpointAutoControl, reconnectAutoControl, lockBytes, waitKey;
  const knownCalls = new Set(), knownTimerCalls = new Set();
  const verificationWork = { fullSnapshots: 0, cheapWaitReads: 0 };
  const timed = (phase, callback, req = null) => measureEngineeringTiming(timing, phase, callback, { req });
  const active = () => need(!externalSignal?.aborted, "INTERRUPTED");
  const pinned = async ref => { const raw = await readRegular(ref.file); need(sha256(raw) === ref.sha256, "PIN_CHANGED"); return JSON.parse(raw.toString("utf8")); };
  const supervision = async () => {
    if (!config.supervision) return { permit: null, priorPermit: null };
    const named = await readCodexReconnectAutoPermitReference(config.supervision).catch(async error => {
      if (error.code !== "CODEX_RECONNECT_AUTO_PERMIT_SHAPE") throw error;
      return readCodexTypedBusyPermitReference(config.supervision);
    });
    if (named.schemaVersion === RECONNECT_AUTO_SUPERVISION_SCHEMA) {
      const loaded = await loadCodexReconnectAutoContinuation({ run: config.run, reference: config.supervision });
      return { permit: loaded.permit, priorPermit: null, checkpoint: null, reconnectContinuation: loaded.continuation };
    }
    const permit = named;
    if (permit.schemaVersion === AUTO_CODEX_AGGREGATE_SUPERVISION_SCHEMA) {
      const loaded = await loadCodexTypedBusyContinuation({ run: config.run, reference: config.supervision });
      return { permit: loaded.permit, priorPermit: loaded.priorPermit, checkpoint: null, typedContinuation: loaded.continuation };
    }
    const priorPermit = permit.priorSupervision ? await pinned(permit.priorSupervision) : null;
    const checkpoint = permit.schemaVersion === CHECKPOINT_SUPERVISION_SCHEMA
      ? await replayCodexCheckpointTransition({ run: await loadRun(config.run), reference: permit.checkpointProof, requireRegistration: true })
      : permit.schemaVersion === SAVED_BOUNDARY_SUPERVISION_SCHEMA
        ? await replayCodexSavedBoundaryTransition({ run: await loadRun(config.run), reference: permit.checkpointProof, requireRegistration: true }) : null;
    validateAutoSupervisionLineage(permit, priorPermit, checkpoint);
    return { permit, priorPermit, checkpoint };
  };
  const replaySupervision = async (permit, run) => {
    const replays = [];
    for (const permission of autoSupervisionRetries(permit)) replays.push({ req: permission.req,
      busyRetry: await replayCodexProviderBusyRetry(run, permission.req), strictAudit: await auditRequest(config.run, permission.req) });
    return replays;
  };
  const plain = async file => need(samePath(await fs.realpath(file), file), "PHYSICAL_PATH_CHANGED");
  const guards = async (req = null) => {
    need(samePath(config.adapterRoot, ADAPTER_ROOT) && samePath(HERE, path.join(config.adapterRoot, "tools/lightweight/blind/auto-codex.mjs")), "ADAPTER_LOCATION");
    need(sha256(await readRegular(HERE)) === config.driverSha256 && sha256(await readRegular(process.execPath)) === config.nodeSha256, "RUNTIME_CHANGED");
    need((await timed("guards.release.adapter", () => createReleaseContract(config.adapterRoot), req)).fingerprint === config.adapterFingerprint
      && (await timed("guards.release.instance", () => createReleaseContract(config.instance), req)).fingerprint === config.releaseFingerprint, "FROZEN_SOURCE_CHANGED");
    need(sha256(await readRegular(path.join(config.run, "run.json"))) === config.runSha256, "RUN_CHANGED");
    if (config.supervision) {
      const { permit } = await timed("guards.supervision", () => supervision(), req);
      need(samePath(permit.run, config.run) && permit.task === config.task
        && (["supervised", "checkpoint"].includes(config.mode) ? permit.epoch === config.epoch : permit.epoch < config.epoch)
        && (config.mode === "checkpoint" ? [CHECKPOINT_SUPERVISION_SCHEMA, SAVED_BOUNDARY_SUPERVISION_SCHEMA].includes(permit.schemaVersion)
          : config.mode !== "supervised" || ![CHECKPOINT_SUPERVISION_SCHEMA, SAVED_BOUNDARY_SUPERVISION_SCHEMA].includes(permit.schemaVersion))
        && isDeepStrictEqual(permit.currentAdapter, { fingerprint: config.adapterFingerprint, driverSha256: config.driverSha256, nodeSha256: config.nodeSha256 }), "SUPERVISION_CONFIG_CHANGED");
    }
    prepared = await pinned(config.prepare);
    need(samePath(config.prepare.file, path.join(config.instance, ".lightweight-instance/blind-prepare-record.json")) && samePath(prepared.target, config.instance)
      && samePath(prepared.blindRun, config.run) && prepared.commit === config.commit && prepared.fingerprint?.current === config.releaseFingerprint
      && prepared.fingerprint.built === config.releaseFingerprint && prepared.fingerprint.rederived === config.releaseFingerprint
      && prepared.engineDeadline?.wiredInBuild === true && prepared.engineDeadline.callTimeoutMs === CALL_CAP_MS
      && prepared.timeouts?.workflowStepMs === CALL_CAP_MS && !prepared.carriedCalls && !prepared.carry, "PREPARATION_DIFFERS");
    const currentTaskRoot = preparedTaskRoot(prepared, config.task);
    need(taskRoot === undefined || samePath(taskRoot, currentTaskRoot), "PREPARATION_DIFFERS");
    taskRoot = currentTaskRoot;
    const ports = preparedBlindPorts(prepared);
    const run = await timed("guards.loadRun", () => loadRun(config.run), req);
    need(run.config.authorChannel === CODEX_CHANNEL && run.config.instruction?.version === DIRECT_INSTRUCTION_VERSION
      && run.config.rotation === ROTATION && run.config.deploymentChecksRequired === true && run.config.chainHeads === true
      && run.config.stopGates?.contamination === true && run.config.stopGates.acceptanceLost === true && !run.config.carriedCalls
      && samePath(run.config.tasksRoot, path.dirname(taskRoot)) && run.config.relayOrigin === `http://127.0.0.1:${ports.relay}`
      && samePath(run.config.codexProfile?.file ?? "", config.profile.file) && run.config.codexProfile?.sha256 === config.profile.sha256
      && same(prepared.run?.config, run.config), "RUN_NOT_FRESH_DIRECT");
    // Request identities are original chain-bound metadata. Remember only names,
    // never a prior qualification verdict, so a deleted historical call cannot
    // masquerade as a new first-call composition window after rotation.
    for (const request of run.requests.values()) {
      const identity = await readJson(path.join(config.run, "state", request.label, "identity.json"));
      need(identity.engine?.taskId === config.task && callId(identity.engine?.callId), "REQUEST_NOT_THIS_TASK");
      knownCalls.add(identity.engine.callId);
      if (request.claims > 0) knownTimerCalls.add(identity.engine.callId);
    }
    const profile = await timed("guards.profile", () => loadRunCodexProfile(run), req);
    need(profile.readerTransport === DIRECT_INPUT_PROTOCOL && profile.profileTransition === null && profile.reference.sha256 === config.profile.sha256
      && samePath(profile.reference.file, config.profile.file), "PROFILE_NOT_INITIAL_DIRECT");
    await plain(config.instance); await plain(config.run); await plain(config.adapterRoot); await plain(taskRoot);
    return { run, profile, ports };
  };
  const taskFacts = async (scope = "all", initialAdmission = false) => {
    const { reconnectContinuation = null } = scope === "all" && config.supervision ? await supervision() : {};
    const facts = await readAutoTaskSample({ taskRoot, task: config.task, releaseFingerprint: config.releaseFingerprint,
      modelId: prepared.run.config.relayModel, stages, expectedCallIds: [...knownCalls], expectedTimerCallIds: [...knownTimerCalls],
      expectedSource: baselineSource, initialAdmission, scope, signal: externalSignal, reconnectContinuation, observePreparation: true });
    const { state, ctl } = facts;
    if (baseBudget) need(same(budgetOf(ctl), baseBudget) && prefix(baselinePrefix, [...facts.source.inheritedPrefix, ...state.position.delivered]), "BUDGET_OR_PREFIX_CHANGED");
    // Even a cheap current-only observation has seen these canonical bytes.
    // Their later loss must not be recast as first-time request preparation.
    for (const meta of facts.calls) knownCalls.add(meta.callId);
    if (facts.currentTimer) knownTimerCalls.add(facts.currentTimer.callId);
    return facts;
  };
  const cheapWaitKey = async () => {
    verificationWork.cheapWaitReads += 1;
    const progress = await readProgress(config.run);
    const { state, ctl, current, currentTimer } = await taskFacts("current");
    const names = (await fs.readdir(path.join(prepared.run.config.relayRuntime, "inbox"))).sort();
    return sha256(JSON.stringify([progress.lastRecordSha256, progress.counts, state, ctl, current, currentTimer, names]));
  };
  const snap = async (initialAdmission = false) => (await resamplePreparationBoundary(async () => {
    verificationWork.fullSnapshots += 1;
    // Sample before the full decision facts so a transition during sampling
    // wakes the next wait instead of becoming a baseline for stale facts.
    waitKey = await cheapWaitKey();
    const facts = await taskFacts("all", initialAdmission), boundary = await inspectBoundary(config.run, {
      preparation: { root: taskRoot, task: config.task, releaseFingerprint: config.releaseFingerprint, modelId: prepared.run.config.relayModel },
    }), { state, ctl, calls, current, source } = facts;
    const requests = boundary.status.requests;
    const { permit, reconnectContinuation = null } = await supervision();
    const retryReplays = permit ? await replaySupervision(permit, await loadRun(config.run)) : [];
    if (permit) validateSupervisedRetrySet({ permit, requests, replays: retryReplays });
    let historyFailure = false;
    const intervenedHistory = [];
    for (const item of requests) {
      const folder = path.join(config.run, "state", item.label);
      const failed = !await absent(path.join(folder, "codex.failure.json"));
      if (failed || item.state === "closed" || item.abandonedAttempts) {
        const replay = retryReplays.find(row => row.req === item.label);
        if (failed && reconnectAutoHistoricalClosedEligible(reconnectContinuation, item, boundary.head)) intervenedHistory.push(item.label);
        else if (failed && supervisedBusyHistoryEligible(item, replay?.busyRetry, permit, replay?.strictAudit)) intervenedHistory.push(item.label);
        else historyFailure = true;
      }
      if (item.state === "queued" && (!await absent(path.join(folder, "dispatch.claim.json")) || !await absent(path.join(folder, "codex.launch.claim.json")))) historyFailure = true;
    }
    const snapshot = { head: boundary.head, epoch: boundary.status.epoch, dispatchedInEpoch: boundary.status.dispatchedInEpoch, requests, actions: boundary.next.actions,
      lock: Boolean(boundary.status.lock), intents: Boolean(boundary.status.controlIntentsLeft?.length), stopped: boundary.status.stopGates?.stopped === true,
      historyFailure, ...(permit ? { intervenedHistory } : {}), ...(reconnectContinuation ? { reconnectContinuation } : {}),
      stop: ["pause", "stop"].includes(ctl.request), auto: ctl.auto, controlRequest: ctl.request, budget: budgetOf(ctl),
      machineKind: state.machine.kind, machineReason: state.machine.reason ?? null, activity: state.machine.activity ?? null,
      openCallId: state.openCall?.callId ?? null, currentStatus: current?.status ?? null,
      ...(facts.preparationPending ? { preparationPending: facts.preparationPending } : {}),
      sourceKind: source.kind, source, inheritedPrefix: source.inheritedPrefix, ownDeliveredPrefix: state.position.delivered,
      deliveredPrefix: [...source.inheritedPrefix, ...state.position.delivered],
      deliveredCount: source.inheritedPrefix.length + state.position.delivered.length, stageCount: stages.length, stageId: state.position.stageId,
      fresh: requests.length === 0 && calls.length === 0 && state.machine.kind === "waiting_user" && initialReason(source.kind, state.machine.reason) && state.position.delivered.length === 0
        && boundary.status.epoch === 0 && !state.openCall };
    return { snapshot, boundary };
  }, { witnessOf: readBoundaryPreparationWitness, signal: externalSignal })).snapshot;
  const requestFacts = async req => {
    const folder = path.join(config.run, "state", req), identity = await readJson(path.join(folder, "identity.json"));
    need(identity.engine?.taskId === config.task && callId(identity.engine?.callId) && identity.modelIdentity?.truthful === true, "REQUEST_NOT_THIS_TASK");
    return { folder, identity, call: path.join(taskRoot, "calls", identity.engine.callId) };
  };
  const timerAdmission = async (req, watchOnly = false) => {
    const { identity, call } = await requestFacts(req);
    const facts = await taskFacts(watchOnly ? "current" : "all");
    need(same(budgetOf(facts.ctl), baseBudget) && prefix(baselinePrefix, [...facts.source.inheritedPrefix, ...facts.state.position.delivered]), "BUDGET_OR_PREFIX_CHANGED");
    need(facts.ctl.auto === true && facts.ctl.request === "none" && facts.state.machine.kind === "executing" && facts.state.machine.activity === "model_call"
      && facts.state.openCall?.callId === identity.engine.callId && facts.state.position.stageId === identity.engine.stageId, "AUTHOR_STOPPED_OR_NOT_CURRENT");
    const meta = await readJson(path.join(call, "meta.json")), timer = await readJson(path.join(taskRoot, "service/timers", `${identity.engine.callId}.json`));
    need(meta.stageId === identity.engine.stageId, "CALL_STAGE_CHANGED");
    return authorDeadline(meta, timer, { release: config.releaseFingerprint });
  };
  const checkpoint = value => ({ head: value.head, task: config.task, epoch: value.epoch, deliveredPrefix: value.deliveredPrefix,
    sourceKind: value.sourceKind, source: value.source, inheritedPrefix: value.inheritedPrefix, ownDeliveredPrefix: value.ownDeliveredPrefix,
    deliveredCount: value.deliveredCount, stageCount: value.stageCount, stageId: value.stageId, machineKind: value.machineKind,
    machineReason: value.machineReason, auto: value.auto, controlRequest: value.controlRequest, budget: value.budget,
    openCallId: value.openCallId, ...(value.preparationPending ? { preparationPending: value.preparationPending } : {}),
    requests: value.requests.map(({ label, state, claims }) => ({ label, state, claims })) });
  return {
    async prepare() {
      await guards();
      const definition = await readJson(path.join(config.instance, "shared/lightweight-flow/definition.json"));
      need(Array.isArray(definition.stages) && definition.stages.length > 0 && new Set(definition.stages).size === definition.stages.length
        && definition.stages.every(id => /^[a-z0-9_]+$/.test(id)), "STAGE_ORDER_UNKNOWN");
      stages = definition.stages;
      const tasks = (await fs.readdir(path.dirname(taskRoot))).filter(taskId);
      need(tasks.length === 1 && tasks[0] === config.task, "INSTANCE_NOT_SINGLE_FRESH_TASK");
      const facts = await taskFacts("all", config.mode === "initial"); baseBudget = budgetOf(facts.ctl);
      baselineSource = facts.source; baselinePrefix = [...facts.source.inheritedPrefix, ...facts.state.position.delivered];
      const checks = await codexDeploymentChecks(await loadRun(config.run));
      need(checks.instance?.passed === true && checks["codex-qualification"]?.passed === true, "STATIC_QUALIFICATION_FAILED");
      // Full stage replay (including offline capture/source proof) is required
      // after the real first-call binding. Before Auto-on it is predispatch proof.
      const files = (await fs.readdir(path.join(config.run, "deployment"))).filter(name => name.startsWith("verify-codex-stage-selftest-") && name.endsWith(".json")).sort();
      need(files.length > 0, "STAGE_QUALIFICATION_MISSING");
      for (const file of files) need((await readJson(path.join(config.run, "deployment", file))).passed === true, "STAGE_QUALIFICATION_FAILED");
    },
    async acquire() {
      await plain(config.run);
      if (await absent(output)) await fs.mkdir(output);
      await plain(output);
      need(await absent(path.join(output, `${config.operationId}.started.json`)) && await absent(path.join(output, `${config.operationId}.json`)), "OPERATION_ALREADY_USED");
      lockBytes = Buffer.from(JSON.stringify({ schemaVersion: AUTO_CODEX_SCHEMA, pid: process.pid, token, operationId: config.operationId }));
      const handle = await fs.open(lockFile, "wx", 0o600);
      try { await handle.writeFile(lockBytes); await handle.sync(); } finally { await handle.close(); }
      await writeJsonExclusive(path.join(output, `${config.operationId}.started.json`), { schemaVersion: AUTO_CODEX_SCHEMA, operationId: config.operationId,
        task: config.task, epoch: config.epoch, mode: config.mode, startedAt: new Date().toISOString() });
    },
    snapshot: snap,
    async begin() {
      const current = await snap();
      need(current.epoch === config.epoch - 1 && current.requests.every(item => ["audited", "queued"].includes(item.state)
        || reconnectAutoHistoricalClosedEligible(current.reconnectContinuation, item, current.head)), "EPOCH_NOT_CLEAN");
      need(await absent(path.join(config.run, "coordinators", `epoch-${String(config.epoch).padStart(4, "0")}.json`)), "EPOCH_FILE_EXISTS");
      active(); const begun = await beginEpoch(config.run, { label: `auto-codex-${config.operationId}` });
      need(begun.epoch === config.epoch && !begun.takeover && !begun.completedInterruptedBegin && !begun.movedInterruptedRecord, "BEGIN_NOT_FRESH");
    },
    async markAutoIntent() {
      need(await absent(path.join(output, "auto-on.intent.json")) && await absent(path.join(output, "auto-on.result.json")), "AUTO_ON_ALREADY_ATTEMPTED");
      await writeJsonExclusive(path.join(output, "auto-on.intent.json"), { schemaVersion: AUTO_CODEX_SCHEMA, task: config.task, operationId: config.operationId, action: "auto-on" });
    },
    async autoOn() {
      await guards(); const current = await snap(true);
      need(current.auto === false && current.controlRequest === "none" && !current.openCallId && current.requests.length === 0
        && current.ownDeliveredPrefix.length === 0 && current.machineKind === "waiting_user" && initialReason(current.sourceKind, current.machineReason), "AUTO_ON_NO_LONGER_FRESH");
      active();
      const result = await control({ run: config.run, action: "auto-on", task: config.task, note: "One initial public Auto-on for the frozen unattended mechanical acceptance; no workflow intervention or retry." },
        { afterIntent: async () => active() });
      autoControl = { action: "auto-on", seq: result.seq, accepted: result.control?.accepted === true };
      return autoControl;
    },
    async markAutoResult(value) { await writeJsonExclusive(path.join(output, "auto-on.result.json"), value); },
    async predecessor(current) {
      const previous = await pinned(config.predecessor), marker = await readJson(path.join(output, "auto-on.result.json"));
      if (config.mode === "checkpoint") {
        const { permit, priorPermit, checkpoint } = await supervision(), run = await loadRun(config.run);
        need(samePath(config.predecessor.file, path.join(output, `${previous.operationId}.json`)), "CHECKPOINT_PREDECESSOR_PATH");
        const row = run.chain.find(item => item.seq === permit.newAutoOn.seq), newMarker = { action: "auto-on", seq: row?.seq, accepted: row?.control?.accepted === true };
        const saved = permit.schemaVersion === SAVED_BOUNDARY_SUPERVISION_SCHEMA;
        current.currentAppCall = saved ? await readCurrentSavedBoundaryApp({ run, checkpoint }) : await readCurrentCheckpointAppCall({ run, checkpoint });
        (saved ? validateSavedBoundaryPredecessor : validateCheckpointPredecessor)(config, { permit, permitBytes: await readRegular(config.supervision.file), proof: checkpoint.proof,
          proofBytes: checkpoint.recordRaw, transitionOptions: checkpoint.options, previous, current, originalMarker: marker, newMarker,
          chain: run.chain, priorPermit, priorPermitBytes: permit.priorSupervision ? await readRegular(permit.priorSupervision.file) : null,
          retryReplays: await replaySupervision(permit, run) });
        autoControl = marker; checkpointAutoControl = newMarker; return previous;
      }
      if (config.mode === "supervised") {
        const { permit, priorPermit, typedContinuation, reconnectContinuation } = await supervision(), run = await loadRun(config.run);
        if (permit.schemaVersion === RECONNECT_AUTO_SUPERVISION_SCHEMA) {
          const bound = assertCodexReconnectAutoBoundary({ continuation: reconnectContinuation, phase: "startup", previous, config, current });
          need(samePath(config.predecessor.file, path.join(output, `${previous.operationId}.json`)) && isDeepStrictEqual(marker, bound.originalMarker), "SUPERVISED_PREDECESSOR_PATH");
          autoControl = marker; reconnectAutoControl = bound.newMarker; return previous;
        }
        const retryReplays = await replaySupervision(permit, run), currentRetry = retryReplays.find(row => row.req === permit.retry.req);
        need(samePath(config.predecessor.file, path.join(output, `${previous.operationId}.json`)), "SUPERVISED_PREDECESSOR_PATH");
        validateSupervisedPredecessor(config, { permit, priorPermit, previous, current, marker, chain: run.chain, retryReplays,
          busyRetry: currentRetry.busyRetry, strictAudit: currentRetry.strictAudit, typedContinuation: typedContinuation ?? null });
        autoControl = marker; return previous;
      }
      need(samePath(config.predecessor.file, path.join(output, `${previous.operationId}.json`)) && previous.schemaVersion === AUTO_CODEX_SCHEMA
        && previous.kind === "rotation" && previous.task === config.task && previous.epoch === config.epoch - 1 && previous.requests?.length === ROTATION
        && previous.requests.every(item => item.clean && item.engineUptake && item.published) && marker.accepted === true && same(marker, previous.autoControl)
        && same(current.head, previous.finalBoundary?.head) && prefix(previous.finalBoundary.deliveredPrefix, current.deliveredPrefix)
        && (current.sourceKind !== "linked" || same(current.source, previous.finalBoundary.source))
        && same(current.budget, previous.finalBoundary.budget) && current.auto === true && current.controlRequest === "none"
        && current.requests.every(item => ["audited", "queued"].includes(item.state)
          || reconnectAutoHistoricalClosedEligible(current.reconnectContinuation, item, current.head)) && !current.historyFailure, "PREDECESSOR_NOT_CLEAN_ROTATION");
      const { permit, typedContinuation, reconnectContinuation } = await supervision();
      if (permit?.schemaVersion === RECONNECT_AUTO_SUPERVISION_SCHEMA) reconnectAutoControl = assertCodexReconnectAutoBoundary({ continuation: reconnectContinuation,
        phase: "rotation", previous, config, current }).newMarker;
      validateAutoRotationSupervision(previous, config, permit, reconnectContinuation ?? typedContinuation ?? null, current.head);
      need(same(previous.pins, { adapterFingerprint: config.adapterFingerprint, driverSha256: config.driverSha256, nodeSha256: config.nodeSha256,
        runSha256: config.runSha256, prepare: config.prepare, profile: config.profile, releaseFingerprint: config.releaseFingerprint, commit: config.commit }), "ROTATION_PINS_CHANGED");
      autoControl = marker; return previous;
    },
    async firstCall() { need((await verifyFirstCall({ target: config.instance, task: config.task })).passed === true, "FIRST_CALL_BINDING_FAILED"); },
    async deployment() { await guards(); need(Object.values(await timed("deployment.stock", async () => codexDeploymentChecks(await loadRun(config.run), { requireBound: true }))).every(value => value.passed === true), "DEPLOYMENT_NOT_BOUND"); },
    async intake() {
      const before = await timed("intake.snapshot", () => snap()), admission = decideAutoIntake(before, config.epoch);
      if (admission.action === "wait") return { queued: 0, skipped: 0, recovered: false, observationOnly: true,
        deferredForPreparation: true, preparationPending: before.preparationPending };
      const nextReq = `req-${String(before.requests.length + 1).padStart(4, "0")}`;
      need(await absent(path.join(config.run, "state", nextReq)) && await absent(path.join(prepared.run.config.packetsRoot, nextReq)), "INTAKE_ORPHAN_EXISTS");
      active(); const result = await timed("intake.stock", () => intake(config.run, { epoch: config.epoch }));
      return { queued: result.queued.length, skipped: result.skipped.length + result.skippedEarlier.length,
        recovered: Boolean(result.movedInterruptedIntake || result.queued.some(item => item.completedInterruptedIntake)) };
    },
    async admit(req, phase, claimed = null) {
      const { run, profile } = await guards(req), boundary = await timed("admit.boundary", () => inspectBoundary(config.run), req), item = boundary.status.requests.find(value => value.label === req);
      need(run.latestEpoch === config.epoch && !boundary.status.lock && !boundary.status.controlIntentsLeft?.length && !boundary.status.stopGates?.stopped,
        "AUTHOR_BOUNDARY_CHANGED");
      need(item && item.state === (phase === "claim" ? "queued" : "dispatched") && item.claims === (phase === "claim" ? 0 : 1)
        && boundary.status.requests.filter(value => ["dispatched", "published"].includes(value.state) && value.label !== req).length === 0
        && !boundary.status.stopGates?.auditPending?.length, "AUTHOR_NOT_SERIAL_FRESH");
      need(Object.values(await timed("admit.deployment", () => codexDeploymentChecks(run, { requireBound: true }), req)).every(value => value.passed === true), "DEPLOYMENT_NOT_BOUND");
      const { folder } = await requestFacts(req);
      need(await absent(path.join(folder, "codex.failure.json")), "AUTHOR_FAILED");
      if (phase === "claim") need(await absent(path.join(folder, "dispatch.claim.json")) && await absent(path.join(folder, "codex.launch.claim.json"))
        && await absent(path.join(folder, "codex-launch")), "CLAIM_OR_LAUNCH_EXISTS");
      if (claimed) {
        const stored = await readJson(path.join(folder, "dispatch.claim.json")), manifest = await readJson(path.join(folder, "packet-manifest.json"));
        need(stored.token === claimed.spawn.claimToken && stored.prompt === claimed.spawn.prompt && stored.promptSha256 === sha256(claimed.spawn.prompt)
          && stored.prompt === await codexPromptForManifest(manifest, DIRECT_INPUT_PROTOCOL), "CLAIM_PROMPT_CHANGED");
        if (phase === "reserve") need(await absent(path.join(folder, "codex.launch.claim.json")) && await absent(path.join(folder, "codex-launch")), "RESERVATION_EXISTS");
        else {
          const reserved = await readJson(path.join(folder, "codex.launch.claim.json"));
          need(reserved.claimToken === stored.token && reserved.profileSha256 === profile.reference.sha256 && reserved.promptSha256 === stored.promptSha256
            && (phase === "publish" || await absent(path.join(folder, "codex-launch"))), "RESERVATION_CHANGED");
        }
      }
      return timerAdmission(req);
    },
    claim: req => { active(); return claim(config.run, { epoch: config.epoch, req }); },
    reserve: (req, claimed) => { active(); return recordCodexLaunch(config.run, { epoch: config.epoch, req, claimToken: claimed.spawn.claimToken, recordDir: path.join(config.run, "state", req, "codex-launch") }); },
    async watch(req) {
      const controller = new AbortController(); let busy = false, closed = false;
      const poll = async () => {
        if (busy || closed) return; busy = true;
        try { await timerAdmission(req, true); } catch (error) { controller.abort(new Error(stopCode(error))); }
        finally { busy = false; }
      };
      await poll(); const interval = setInterval(poll, 500); interval.unref();
      return { signal: controller.signal, close: async () => { closed = true; clearInterval(interval); while (busy) await new Promise(resolve => setTimeout(resolve, 10)); } };
    },
    async launch(req, claimed, reserved, deadline, signal) {
      const profile = await timed("launch.profile", async () => loadRunCodexProfile(await loadRun(config.run), { label: req }), req);
      // signal's absolute cap already runs during this fresh profile/file preflight.
      need(profile.readerTransport === DIRECT_INPUT_PROTOCOL && !profile.profileTransition && profile.reference.sha256 === config.profile.sha256, "PROFILE_CHANGED");
      return timed("launch.stock", () => launchCodex({ executable: profile.executable, sessionsRoot: profile.sessionsRoot, authorModel: profile.authorModel, pin: profile.contextPin,
        includeCollaborationModeInstructions: profile.includeCollaborationModeInstructions,
        baseInstructions: profile.baseInstructions ?? null,
        manifestFile: path.join(config.run, "state", req, "packet-manifest.json"), recordDir: reserved.recordDir, claimToken: claimed.spawn.claimToken,
        expectedPrompt: claimed.spawn.prompt, readerTransport: DIRECT_INPUT_PROTOCOL, timeoutMs: deadline.launchTimeoutMs, requireAllParts: true,
        stdoutReconnectPolicy: CODEX_STDOUT_RECOVERED_HTTP_POLICY, signal }), req);
    },
    publish: req => { active(); return timed("publish.stock", () => publish(config.run, { epoch: config.epoch, req, codexRecordDir: path.join(config.run, "state", req, "codex-launch") }), req); },
    async retainFailure(req) {
      const recordDir = path.join(config.run, "state", req, "codex-launch"), completion = await readJson(path.join(recordDir, "completion.json"));
      if (completion.passed !== false) {
        const folder = path.join(config.run, "state", req), profile = await loadRunCodexProfile(await loadRun(config.run), { label: req });
        const evidence = await readCodexAuthorEvidence({ recordDir, manifestFile: path.join(folder, "packet-manifest.json"), profile,
          windowPolicy: codexWindowPolicyForProfile(profile),
          claim: await readJson(path.join(folder, "dispatch.claim.json")), reservation: await readJson(path.join(folder, "codex.launch.claim.json")) });
        need(evidence.audit.passed === false, "STRICT_FAILURE_UNPROVEN");
      }
      try { await publish(config.run, { epoch: config.epoch, req, codexRecordDir: recordDir }); }
      catch (error) { need(!await absent(path.join(config.run, "state", req, "codex.failure.json")), "REJECTION_NOT_RETAINED"); return { code: stopCode(error) }; }
      need(false, "FAILED_LAUNCH_WAS_PUBLISHED");
    },
    // A rejected process audit need not establish a normally closed failure.
    // End only its precisely bound transport as UNKNOWN; never accept an answer,
    // certify cleanup, retry, or change the task's controls.
    notifyFailure: req => notifyCodexFailure(config.run, { epoch: config.epoch, req, outcomeUnknown: true }),
    async uptake(req, published, deadline, signal) {
      const { identity, folder } = await requestFacts(req);
      const run = await loadRun(config.run), receipt = await readJson(path.join(folder, "publish.receipt.json"));
      need(run.requests.get(req)?.state === "published" && run.requests.get(req)?.claims === 1
        && [...run.requests.values()].filter(item => ["dispatched", "published"].includes(item.state)).length === 1
        && receipt.label === req && receipt.identityKey === identity.identityKey && receipt.relayRequestName === identity.relay.requestName
        && receipt.answerSha256 === published.answerSha256 && receipt.bytes === published.answerBytes && receipt.finishReason === "stop", "UPTAKE_PUBLICATION_UNBOUND");
      // Do not enter cheapWaitKey's author-admission sampler after publish.
      const observed = await waitForAutoUptake({ taskRoot, boundCallId: identity.engine.callId, stageId: identity.engine.stageId,
        releaseFingerprint: config.releaseFingerprint, modelId: prepared.run.config.relayModel, answerSha256: published.answerSha256,
        answerBytes: published.answerBytes, deadlineAtMs: deadline.deadlineAtMs, expectedBudget: baseBudget, stageIds: stages, signal });
      const stored = await readJson(path.join(folder, "dispatch.claim.json"));
      return { ...observed, firstClaimAt: stored.claimedAt };
    },
    async audit(req) {
      const saved = await timed("audit.stock", () => audit(config.run, { epoch: config.epoch, req }), req);
      need(saved.audited === true && !saved.completedInterruptedAudit, "AUDIT_NOT_FRESH");
      return timed("audit.replay", () => auditRequest(config.run, req, { stored: saved }), req);
    },
    async finalAudit() {
      const result = await auditFinal(config.run);
      if (config.supervision) {
        const { permit, reconnectContinuation } = await supervision(), run = await loadRun(config.run);
        if (permit.schemaVersion === RECONNECT_AUTO_SUPERVISION_SCHEMA) {
          const current = await snap();
          need(reconnectAutoHistoricalClosedEligible(reconnectContinuation, current.requests.find(x => x.label === permit.recovery.req), current.head)
            && result.rejectedReconnectContinuationComplete === true && result.operationalContinuationComplete === true
            && result.passed === false && result.passedUnattended === false, "RECONNECT_FINAL_AUDIT_INVALID");
        }
        validateSupervisedRetrySet({ permit, requests: [...run.requests.values()], replays: await replaySupervision(permit, run) });
      }
      return { passed: result.passed, file: result.file, requests: result.requests, conditions: result.conditions,
        ...(config.supervision ? { operationalContinuationComplete: result.operationalContinuationComplete === true,
          rejectedReconnectContinuationComplete: result.rejectedReconnectContinuationComplete === true, passedUnattended: result.passedUnattended === true } : {}) };
    },
    supervisionSchema: async () => (await supervision()).permit?.schemaVersion ?? null,
    checkpointControl: async () => checkpointAutoControl,
    reconnectControl: async () => reconnectAutoControl,
    checkpoint: async value => { const fresh = await snap(); need(same(fresh.head, value.head) && prefix(value.deliveredPrefix, fresh.deliveredPrefix), "CHECKPOINT_CHANGED"); return checkpoint(fresh); },
    stoppedCheckpoint: async () => checkpoint(await snap()),
    async finish(report) { report.verificationWork = verificationWork; await writeJsonExclusive(path.join(output, `${config.operationId}.json`), { ...report, pins: {
      adapterFingerprint: config.adapterFingerprint, driverSha256: config.driverSha256, nodeSha256: config.nodeSha256, runSha256: config.runSha256,
      prepare: config.prepare, profile: config.profile, releaseFingerprint: config.releaseFingerprint, commit: config.commit } }); },
    async release() { need((await readRegular(lockFile)).equals(lockBytes), "LOCK_CHANGED"); await fs.unlink(lockFile); },
    async wait(signal, { deadlineAtMs = null } = {}) {
      need(deadlineAtMs === null || Number.isSafeInteger(deadlineAtMs), "WAIT_OPTIONS");
      const until = Math.min(Date.now() + 30_000, deadlineAtMs ?? Infinity);
      const pause = milliseconds => new Promise((resolve, reject) => {
        if (signal?.aborted) { reject(Object.assign(new Error(), { code: "AUTO_CODEX_INTERRUPTED" })); return; }
        const done = () => { signal?.removeEventListener("abort", aborted); resolve(); };
        const timer = setTimeout(done, milliseconds);
        const aborted = () => { clearTimeout(timer); signal.removeEventListener("abort", aborted); reject(Object.assign(new Error(), { code: "AUTO_CODEX_INTERRUPTED" })); };
        signal?.addEventListener("abort", aborted, { once: true });
      });
      // This observer never grants a claim/publication permit. While a program
      // runs quietly, avoid replaying all historical native evidence every tick.
      for (;;) {
        if (Date.now() >= until) return;
        const current = await cheapWaitKey();
        if (current !== waitKey || Date.now() >= until) { waitKey = current; return; }
        await pause(Math.min(3000, Math.max(0, until - Date.now())));
      }
    },
  };
}

export async function main(argv) {
  need(argv.length === 3 && argv[0] === "--execute" && argv[1] === "--config" && path.isAbsolute(argv[2]), "EXPLICIT_EXECUTION_REQUIRED");
  const controller = new AbortController(), interrupted = () => controller.abort(new Error("External coordinator interruption; remote Auto state is not changed."));
  process.once("SIGINT", interrupted); process.once("SIGTERM", interrupted);
  try {
    const report = await runAutoCodex(await readJson(argv[2]), { signal: controller.signal });
    process.stdout.write(`${JSON.stringify(report)}\n`);
    if (report.kind === "stopped") process.exitCode = 1;
    return report;
  } finally { process.removeListener("SIGINT", interrupted); process.removeListener("SIGTERM", interrupted); }
}
if (process.argv[1] && samePath(process.argv[1], HERE)) {
  main(process.argv.slice(2)).catch(error => { process.stderr.write(`${JSON.stringify({ stopped: true, code: stopCode(error) })}\n`); process.exitCode = 1; });
}
