// Task-local technical rescue journal (charter 7.4). Callers mutate it under the existing task lock.
// The namespace is independent of supplementary rounds and is never reset by redo.
import path from "node:path";
import { TASK_ID_PATTERN } from "./identity.js";
import { CALL_ID_PATTERN } from "./state.js";
import { isStageId, type StageId } from "./stages.js";
import { StorageIoError, type FileRunStore } from "./store.js";
import { isAuthorNoAnswerEvidence, type AuthorNoAnswerEvidence, type CallMeta } from "./types.js";

export const RESCUE_POLICY_PATH = "service/technical-rescue-policy.json";
export const RESCUE_POLICY = { schemaVersion: 3, maxAttempts: 3 } as const;
export const RESCUE_ATTEMPTS_ROOT = "run/technical-rescue";
export interface RescuePolicy { schemaVersion: 1 | 2 | 3; maxAttempts: 3 }
/** Canonical derived files only. null records genuine absence, never invented original bytes. */
export interface DerivedRepairFile { kind: "round" | "outside"; sha256: string | null; repair: boolean }
export const RESCUE_OUTCOMES = ["started", "received", "repaired", "stopped", "declined", "invalid_action", "verification_failed", "not_sent", "failed_no_answer", "unknown", "interrupted"] as const;
export type RescueOutcome = typeof RESCUE_OUTCOMES[number];
export interface RescueHistoryEntry {
  outcome: RescueOutcome; at: string; detail: string;
  endedAt?: string; action?: string; preservedRoundPath?: string; preservedOutsidePath?: string;
}
interface RescueAttemptBase {
  taskId: string; stageId: StageId; attempt: number;
  callId: string; blockedCallId: string; sourceBinding: string;
  startedAt: string; endedAt?: string; outcome: RescueOutcome; detail: string;
  action?: string; preservedRoundPath?: string; preservedOutsidePath?: string; history: RescueHistoryEntry[];
}
export interface DerivedRescueAttempt extends RescueAttemptBase {
  schemaVersion: 1 | 2; answerSha256: string; badRoundSha256?: string; derivedFiles?: DerivedRepairFile[];
}
export interface AuthorRetryRescueAttempt extends RescueAttemptBase {
  schemaVersion: 3; kind: "author_no_answer"; requestSha256: string; failureEvidence: AuthorNoAnswerEvidence;
  answerSha256?: never; badRoundSha256?: never; derivedFiles?: never;
}
export type RescueAttempt = DerivedRescueAttempt | AuthorRetryRescueAttempt;
export const RETRY_AUTHOR_NO_ANSWER = "retry_author_no_answer";
export interface BeginRescueAttempt {
  stageId: StageId; blockedCallId: string; callId: string;
  answerSha256: string; badRoundSha256?: string; derivedFiles?: DerivedRepairFile[]; sourceBinding: string; detail: string; at: string;
}
export interface RescueAttemptUpdate {
  outcome: RescueOutcome; at: string; endedAt?: string; detail?: string;
  action?: string; preservedRoundPath?: string; preservedOutsidePath?: string;
}
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const time = (v: unknown): v is string => typeof v === "string" && Number.isFinite(Date.parse(v));
const sha = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
const outcome = (v: unknown): v is RescueOutcome => typeof v === "string" && (RESCUE_OUTCOMES as readonly string[]).includes(v);
const keys = (v: Record<string, unknown>, allowed: readonly string[]) => Object.keys(v).every(k => allowed.includes(k));
const fail = (file: string, reason: string): never => { throw new StorageIoError("read", file, new Error(reason)); };
const pending = (v: RescueAttempt) => v.outcome === "started" || v.outcome === "received" || v.outcome === "unknown" || v.outcome === "interrupted";
const transitions: Record<RescueOutcome, readonly RescueOutcome[]> = {
  started: ["started", "received", "stopped", "not_sent", "failed_no_answer", "unknown", "interrupted"],
  received: ["received", "repaired", "stopped", "declined", "invalid_action", "verification_failed", "unknown", "interrupted"],
  unknown: ["unknown", "interrupted", "received", "stopped"], interrupted: ["interrupted", "unknown", "received", "stopped"],
  repaired: ["repaired"], stopped: ["stopped"], declined: ["declined"], invalid_action: ["invalid_action"],
  verification_failed: ["verification_failed"], not_sent: ["not_sent"], failed_no_answer: ["failed_no_answer"],
};

export function rescueAttemptPaths(stageId: StageId, attempt: number): { record: string; badRound: string; badOutside: string } {
  if (!isStageId(stageId) || !Number.isInteger(attempt) || attempt < 1 || attempt > 3) throw new Error("Invalid rescue stage or attempt.");
  const prefix = `${RESCUE_ATTEMPTS_ROOT}/${stageId}/${String(attempt).padStart(2, "0")}`;
  return { record: `${prefix}.json`, badRound: `${prefix}.bad-tool-round.json`, badOutside: `${prefix}.bad-outside-text.md` };
}

export async function readRescuePolicy(store: FileRunStore): Promise<RescuePolicy | null> {
  const value = await store.readOptionalJson<unknown>(RESCUE_POLICY_PATH);
  if (value === null) return null;
  if (!object(value) || !keys(value, ["schemaVersion", "maxAttempts"]) || ![1, 2, 3].includes(value.schemaVersion as number) || value.maxAttempts !== 3)
    return fail(RESCUE_POLICY_PATH, "The task-local rescue policy is not a supported schemaVersion 1, 2 or 3, maxAttempts 3 policy.");
  return value as unknown as RescuePolicy;
}
export const readTechnicalRescuePolicy = readRescuePolicy;

/** A saved late receipt may permit local repair, but its later work has no new measured span in schema 1. */
export function rescueHasUnmeasuredRecovery(attempt: RescueAttempt): boolean {
  let interruptedEnd: number | undefined;
  for (const entry of attempt.history) {
    if (entry.outcome === "received" && interruptedEnd !== undefined && Date.parse(entry.at) > interruptedEnd) return true;
    if ((entry.outcome === "unknown" || entry.outcome === "interrupted") && entry.endedAt !== undefined)
      interruptedEnd = Date.parse(entry.endedAt);
  }
  return false;
}

async function taskIdOf(store: FileRunStore): Promise<string> {
  const identity = await store.readJson<unknown>("task.json");
  if (!object(identity) || typeof identity.taskId !== "string" || !TASK_ID_PATTERN.test(identity.taskId) || identity.taskId !== path.basename(store.root))
    return fail("task.json", "The rescue journal cannot be bound to this task directory's identity.");
  return identity.taskId;
}

function validateAttempt(value: unknown, taskId: string, stageId: StageId, n: number): asserts value is RescueAttempt {
  const file = rescueAttemptPaths(stageId, n).record;
  if (!object(value) || !keys(value, ["schemaVersion", "taskId", "stageId", "attempt", "callId", "blockedCallId", "answerSha256", "badRoundSha256", "derivedFiles", "kind", "requestSha256", "failureEvidence", "sourceBinding", "startedAt", "endedAt", "outcome", "detail", "action", "preservedRoundPath", "preservedOutsidePath", "history"]) || ![1, 2, 3].includes(value.schemaVersion as number)
    || value.taskId !== taskId || value.stageId !== stageId || value.attempt !== n
    || typeof value.callId !== "string" || !CALL_ID_PATTERN.test(value.callId)
    || typeof value.blockedCallId !== "string" || !CALL_ID_PATTERN.test(value.blockedCallId) || value.callId === value.blockedCallId
    || !sha(value.sourceBinding) || !time(value.startedAt) || !outcome(value.outcome)
    || typeof value.detail !== "string" || !Array.isArray(value.history) || !value.history.length)
    return fail(file, "The rescue attempt's schema, identity or input binding is not readable.");
  if (value.schemaVersion === 3) {
    if (value.kind !== "author_no_answer" || !sha(value.requestSha256) || !isAuthorNoAnswerEvidence(value.failureEvidence)
      || value.failureEvidence.taskId !== taskId || value.failureEvidence.callId !== value.blockedCallId
      || value.failureEvidence.stageId !== stageId || value.failureEvidence.requestSha256 !== value.requestSha256
      || value.answerSha256 !== undefined || value.badRoundSha256 !== undefined || value.derivedFiles !== undefined
      || value.preservedRoundPath !== undefined || value.preservedOutsidePath !== undefined
      || value.action !== RETRY_AUTHOR_NO_ANSWER)
      return fail(file, "The transport rescue reservation is not bound to a terminal no-answer failure.");
  } else if (!sha(value.answerSha256) || value.kind !== undefined || value.requestSha256 !== undefined || value.failureEvidence !== undefined
    || (value.schemaVersion === 1 ? !sha(value.badRoundSha256) || value.derivedFiles !== undefined || value.preservedOutsidePath !== undefined
    : value.badRoundSha256 !== undefined || !Array.isArray(value.derivedFiles) || value.derivedFiles.length !== 2
      || value.derivedFiles.some((item, i) => !object(item) || !keys(item, ["kind", "sha256", "repair"])
        || item.kind !== (i === 0 ? "round" : "outside") || (item.sha256 !== null && !sha(item.sha256))
        || typeof item.repair !== "boolean" || (item.sha256 === null && !item.repair)) || !value.derivedFiles.some(item => item.repair)))
    return fail(file, "The rescue attempt's derived-file snapshot is not readable.");
  const record = value as unknown as RescueAttempt;
  if (record.schemaVersion === 2 && ((record.preservedRoundPath !== undefined && !record.derivedFiles!.some(item => item.kind === "round" && item.repair && item.sha256 !== null))
    || (record.preservedOutsidePath !== undefined && !record.derivedFiles!.some(item => item.kind === "outside" && item.repair && item.sha256 !== null))))
    return fail(file, "An absent or healthy derived file cannot claim preserved damaged bytes.");
  let previous = Date.parse(record.startedAt);
  for (const [i, entry] of record.history.entries()) {
    if (!object(entry) || !keys(entry, ["outcome", "at", "detail", "endedAt", "action", "preservedRoundPath", "preservedOutsidePath"])
      || !outcome(entry.outcome) || !time(entry.at) || Date.parse(entry.at) < previous || typeof entry.detail !== "string"
      || (i === 0 && (entry.outcome !== "started" || entry.at !== record.startedAt))
      || (entry.endedAt !== undefined && (!time(entry.endedAt) || Date.parse(entry.endedAt) < Date.parse(record.startedAt) || Date.parse(entry.endedAt) > Date.parse(entry.at)))
      || (entry.action !== undefined && typeof entry.action !== "string")
      || (entry.preservedRoundPath !== undefined && entry.preservedRoundPath !== rescueAttemptPaths(stageId, n).badRound)
      || (entry.preservedOutsidePath !== undefined && (record.schemaVersion !== 2 || entry.preservedOutsidePath !== rescueAttemptPaths(stageId, n).badOutside)))
      return fail(file, "The rescue attempt's chronological history is not readable.");
    previous = Date.parse(entry.at);
    if (i > 0) {
      const prior = record.history[i - 1];
      if (!transitions[prior.outcome].includes(entry.outcome) || (prior.endedAt !== undefined && prior.endedAt !== entry.endedAt)
        || (prior.action !== undefined && prior.action !== entry.action)
        || (prior.preservedRoundPath !== undefined && prior.preservedRoundPath !== entry.preservedRoundPath)
        || (prior.preservedOutsidePath !== undefined && prior.preservedOutsidePath !== entry.preservedOutsidePath))
        return fail(file, "The rescue history rewrites a completed outcome, observed end or preserved action binding.");
    }
  }
  const last = record.history.at(-1)!;
  if (last.outcome !== record.outcome || last.detail !== record.detail || last.endedAt !== record.endedAt || last.action !== record.action || last.preservedRoundPath !== record.preservedRoundPath || last.preservedOutsidePath !== record.preservedOutsidePath)
    return fail(file, "The rescue attempt disagrees with the last entry of its history.");
  if (record.outcome === "started" && record.endedAt !== undefined) return fail(file, "A started rescue attempt cannot have an end.");
}

/** Missing history is not replaced or repaired. Every reservation remains counted across restarts and redo. */
export async function readRescueAttempts(store: FileRunStore, stageId?: StageId): Promise<RescueAttempt[]> {
  if (stageId !== undefined && !isStageId(stageId)) throw new Error("Invalid rescue stage.");
  const stages = await store.list(RESCUE_ATTEMPTS_ROOT);
  if (!stages.length) return [];
  const taskId = await taskIdOf(store), records: RescueAttempt[] = [], callIds = new Set<string>();
  for (const stage of stages) {
    if (!isStageId(stage)) return fail(RESCUE_ATTEMPTS_ROOT, "The rescue journal contains an unknown stage directory.");
    const directory = `${RESCUE_ATTEMPTS_ROOT}/${stage}`;
    const names = await store.list(directory);
    if (names.some(name => !/^(0[1-3])(?:\.json|\.bad-tool-round\.json|\.bad-outside-text\.md)$/.test(name))) return fail(directory, "The rescue journal contains an unrecognized record.");
    const recordNames = names.filter(name => /^0[1-3]\.json$/.test(name));
    for (const name of names.filter(name => name.endsWith(".bad-tool-round.json") || name.endsWith(".bad-outside-text.md")))
      if (!recordNames.includes(name.slice(0, 2) + ".json")) return fail(directory, "A preserved bad round has no rescue reservation.");
    for (const [i, name] of recordNames.entries()) {
      if (name !== `${String(i + 1).padStart(2, "0")}.json`) return fail(directory, "The rescue attempt sequence has a missing reservation.");
      const value = await store.readJson<unknown>(`${directory}/${name}`);
      validateAttempt(value, taskId, stage, i + 1);
      const prior = records.filter(item => item.stageId === stage).at(-1);
      if (prior && (!prior.endedAt || Date.parse(value.startedAt) < Date.parse(prior.endedAt)))
        return fail(directory, "A rescue attempt starts before the preceding reservation actually ended.");
      if (callIds.has(value.callId)) return fail(directory, "A rescue call is bound to more than one attempt.");
      callIds.add(value.callId);
      records.push(value);
    }
  }
  return stageId === undefined ? records : records.filter(record => record.stageId === stageId);
}

/** Reserve before preparing/sending the auxiliary call; the caller already owns the task lock. */
export async function beginRescueAttempt(store: FileRunStore, input: BeginRescueAttempt): Promise<DerivedRescueAttempt | null> {
  const policy = await readRescuePolicy(store);
  if (!policy) return null;
  if (input.derivedFiles && policy.schemaVersion < 2) return fail(RESCUE_POLICY_PATH, "The saved policy does not authorize expanded derived-file recovery.");
  const all = await readRescueAttempts(store), stage = all.filter(item => item.stageId === input.stageId);
  const repeated = all.find(item => item.callId === input.callId);
  if (repeated) {
    if (repeated.schemaVersion === 3 || repeated.stageId !== input.stageId || repeated.blockedCallId !== input.blockedCallId || repeated.answerSha256 !== input.answerSha256 || repeated.badRoundSha256 !== input.badRoundSha256 || JSON.stringify(repeated.derivedFiles) !== JSON.stringify(input.derivedFiles) || repeated.sourceBinding !== input.sourceBinding)
      return fail(rescueAttemptPaths(repeated.stageId, repeated.attempt).record, "A rescue call reservation was reused with different input bindings.");
    return repeated;
  }
  if (stage.some(item => pending(item) || !item.endedAt)) return fail(`${RESCUE_ATTEMPTS_ROOT}/${input.stageId}`, "An earlier rescue attempt still needs reconciliation; another call cannot be reserved.");
  if (stage.length >= 3) return null;
  const record: DerivedRescueAttempt = { schemaVersion: input.derivedFiles ? 2 : 1, taskId: await taskIdOf(store), stageId: input.stageId, attempt: stage.length + 1,
    callId: input.callId, blockedCallId: input.blockedCallId, answerSha256: input.answerSha256,
    ...(input.derivedFiles ? { derivedFiles: input.derivedFiles } : { badRoundSha256: input.badRoundSha256 }), sourceBinding: input.sourceBinding,
    startedAt: input.at, outcome: "started", detail: input.detail, history: [{ outcome: "started", at: input.at, detail: input.detail }] };
  validateAttempt(record, record.taskId, record.stageId, record.attempt);
  await store.writeJson(rescueAttemptPaths(record.stageId, record.attempt).record, record);
  return record;
}

/** No implicit end timestamp: an end is written only when the owning process actually observed it. */
export async function updateRescueAttempt<T extends RescueAttempt>(store: FileRunStore, attempt: T, patch: RescueAttemptUpdate): Promise<T> {
  const file = rescueAttemptPaths(attempt.stageId, attempt.attempt).record;
  const current = (await readRescueAttempts(store)).find(item => item.stageId === attempt.stageId && item.attempt === attempt.attempt);
  if (!current || JSON.stringify(current) !== JSON.stringify(attempt)) return fail(file, "The rescue attempt changed before its journal update.");
  if (!pending(current) && patch.outcome !== current.outcome) return fail(file, "A completed rescue outcome cannot be rewritten.");
  if (current.endedAt !== undefined && patch.endedAt !== undefined && current.endedAt !== patch.endedAt) return fail(file, "A rescue's observed end cannot be replaced.");
  const entry: RescueHistoryEntry = { outcome: patch.outcome, at: patch.at, detail: patch.detail ?? current.detail,
    ...(current.endedAt !== undefined || patch.endedAt !== undefined ? { endedAt: patch.endedAt ?? current.endedAt } : {}),
    ...(current.action !== undefined || patch.action !== undefined ? { action: patch.action ?? current.action } : {}),
    ...(current.preservedRoundPath !== undefined || patch.preservedRoundPath !== undefined ? { preservedRoundPath: patch.preservedRoundPath ?? current.preservedRoundPath } : {}),
    ...(current.preservedOutsidePath !== undefined || patch.preservedOutsidePath !== undefined ? { preservedOutsidePath: patch.preservedOutsidePath ?? current.preservedOutsidePath } : {}) };
  const next: RescueAttempt = { ...current, outcome: entry.outcome, detail: entry.detail,
    ...(entry.endedAt !== undefined ? { endedAt: entry.endedAt } : {}),
    ...(entry.action !== undefined ? { action: entry.action } : {}),
    ...(entry.preservedRoundPath !== undefined ? { preservedRoundPath: entry.preservedRoundPath } : {}),
    ...(entry.preservedOutsidePath !== undefined ? { preservedOutsidePath: entry.preservedOutsidePath } : {}), history: [...current.history, entry] };
  validateAttempt(next, current.taskId, current.stageId, current.attempt);
  await store.writeJson(file, next);
  return next as T;
}

/** Reserve a replacement scientific call under the same stage's three-attempt ledger. */
export async function beginAuthorRetryRescue(store: FileRunStore, input: { stageId: StageId; blockedCallId: string; callId: string;
  requestSha256: string; failureEvidence: AuthorNoAnswerEvidence; sourceBinding: string; at: string; detail: string }): Promise<AuthorRetryRescueAttempt | null> {
  const policy = await readRescuePolicy(store);
  if (policy?.schemaVersion !== 3) return null;
  const all = await readRescueAttempts(store), stage = all.filter(item => item.stageId === input.stageId);
  const repeated = all.find(item => item.callId === input.callId);
  if (repeated) {
    if (repeated.schemaVersion !== 3 || repeated.blockedCallId !== input.blockedCallId || repeated.stageId !== input.stageId
      || repeated.requestSha256 !== input.requestSha256 || JSON.stringify(repeated.failureEvidence) !== JSON.stringify(input.failureEvidence)
      || repeated.sourceBinding !== input.sourceBinding) return fail(rescueAttemptPaths(repeated.stageId, repeated.attempt).record, "A transport recovery reservation changed its bindings.");
    return repeated;
  }
  if (stage.some(item => pending(item) || !item.endedAt)) return fail(`${RESCUE_ATTEMPTS_ROOT}/${input.stageId}`, "An earlier rescue still needs reconciliation.");
  if (stage.length >= 3) return null;
  const record: AuthorRetryRescueAttempt = { schemaVersion: 3, kind: "author_no_answer", taskId: await taskIdOf(store), stageId: input.stageId,
    attempt: stage.length + 1, callId: input.callId, blockedCallId: input.blockedCallId, requestSha256: input.requestSha256,
    failureEvidence: input.failureEvidence, sourceBinding: input.sourceBinding, startedAt: input.at, outcome: "started", action: RETRY_AUTHOR_NO_ANSWER,
    detail: input.detail, history: [{ outcome: "started", action: RETRY_AUTHOR_NO_ANSWER, at: input.at, detail: input.detail }] };
  validateAttempt(record, record.taskId, record.stageId, record.attempt);
  await store.writeJson(rescueAttemptPaths(record.stageId, record.attempt).record, record);
  return record;
}

/** Scientific replacements keep their normal role; only derived repair uses the auxiliary flag. */
export function rescueCallMatches(attempt: RescueAttempt, meta: CallMeta): boolean {
  if (meta.callId !== attempt.callId || meta.stageId !== attempt.stageId || meta.channel !== "api") return false;
  return attempt.schemaVersion === 3
    ? !meta.technicalRescue && meta.plan?.resendOf?.reason === "technical_retry" && meta.plan.resendOf.callId === attempt.blockedCallId
      && meta.plan.resendOf.attempt === attempt.attempt
      && (meta.transportRecovery === undefined ? meta.status === "prepared" : meta.transportRecovery.attempt === attempt.attempt && meta.transportRecovery.blockedCallId === attempt.blockedCallId)
    : meta.technicalRescue?.attempt === attempt.attempt && meta.technicalRescue.blockedCallId === attempt.blockedCallId;
}
