// Call lifecycle: prepared -> sent -> received | unknown | no_response_confirmed | sent_after_stop.
// The request text, the input inventory and meta.json are on disk before a call is marked sent;
// the raw answer is on disk before anything reads it; a saved answer is never replaced.
import { randomUUID } from "node:crypto";
import { supersededCalls } from "./redoHistory.js";
import { composeRequest, type ComposedRequest, type RequestContext } from "./request.js";
import { CALL_ID_PATTERN, validateCallPlan } from "./state.js";
import { isStageId, type StageId } from "./stages.js";
import { StorageIoError, type FileRunStore } from "./store.js";
import { CALL_STATUSES, isAuthorNoAnswerEvidence, type BuildStamp, type CallChannel, type CallMeta, type CallStatus, type ProviderAnswer, type RunState } from "./types.js";

export { RESEARCH_NOTE_PATH } from "./researchRecords.js";
export type { InputEntry, InputInventory, ComposedRequest, RequestContext } from "./request.js";
/** Statuses that mean the request left this engine (they count toward a request budget). */
export const SENT_STATUSES: readonly CallStatus[] = ["sent", "received", "unknown", "sent_after_stop"];
/** A no-answer cooperative failure still consumed a real API attempt; it is not a no-processing refusal. */
export const callCountsAsSent = (meta: CallMeta): boolean => SENT_STATUSES.includes(meta.status)
  || meta.status === "no_response_confirmed" && !meta.notSent && (meta.confirmedFailure?.kind === "author_no_answer" || meta.transportRecovery !== undefined);

export function newCallId(): string { return `call-${randomUUID()}`; }

export function callPaths(callId: string) {
  const dir = `calls/${callId}`;
  return { dir, request: `${dir}/request.md`, inputs: `${dir}/inputs.json`, meta: `${dir}/meta.json`, answer: `${dir}/answer.txt`, partial: `${dir}/partial-answer.txt` };
}

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);

/** Rejects a meta.json this engine cannot have written (it is then reported as an unreadable task file). */
export function validateCallMeta(value: unknown, callId: string): asserts value is CallMeta {
  const fail = (message: string): never => { throw new Error(`calls/${callId}/meta.json is not a valid call record: ${message}`); };
  if (!isRecord(value) || value.schemaVersion !== 1) fail("schemaVersion must be 1");
  const meta = value as Record<string, unknown>;
  if (meta.callId !== callId || !CALL_ID_PATTERN.test(callId)) fail("callId does not match its directory");
  if (!isStageId(meta.stageId)) fail("unknown stageId");
  if (meta.channel !== "api" && meta.channel !== "manual") fail("channel must be api or manual");
  if (!(CALL_STATUSES as readonly unknown[]).includes(meta.status)) fail("unknown status");
  if (!Array.isArray(meta.history) || meta.history.length === 0
    || meta.history.some(entry => !isRecord(entry) || !(CALL_STATUSES as readonly unknown[]).includes(entry.status) || typeof entry.at !== "string")) fail("history must list statuses with times");
  if (!isRecord(meta.model) || typeof meta.model.id !== "string") fail("model.id must be text");
  for (const field of ["definitionVersion", "definitionContentSha256", "releaseFingerprint", "preparedAt"]) if (typeof meta[field] !== "string") fail(`${field} must be text`);
  if (meta.receipt !== undefined && (!isRecord(meta.receipt) || typeof meta.receipt.finishReason !== "string")) fail("receipt.finishReason must be text");
  if (meta.plan !== undefined) {
    try { validateCallPlan(meta.plan); } catch (error) { fail(error instanceof Error ? error.message : String(error)); }
  }
  if (meta.offeredTools !== undefined && (!Array.isArray(meta.offeredTools) || meta.offeredTools.some(tool => typeof tool !== "string"))) fail("offeredTools must list tool names");
  if (meta.technicalRescue !== undefined && (!isRecord(meta.technicalRescue) || !Number.isSafeInteger(meta.technicalRescue.attempt)
    || Number(meta.technicalRescue.attempt) < 1 || Number(meta.technicalRescue.attempt) > 3
    || typeof meta.technicalRescue.blockedCallId !== "string" || !CALL_ID_PATTERN.test(meta.technicalRescue.blockedCallId)
    || meta.technicalRescue.blockedCallId === callId || meta.channel !== "api")) fail("technicalRescue must bind an API diagnosis to a different call and attempt 1..3");
  const failure = meta.confirmedFailure;
  if (isRecord(failure) && (failure.kind === "author_no_answer" || failure.authorNoAnswer !== undefined)) {
    if (failure.kind !== "author_no_answer" || !isAuthorNoAnswerEvidence(failure.authorNoAnswer)
      || failure.authorNoAnswer.callId !== callId || failure.authorNoAnswer.stageId !== meta.stageId
      || failure.authorNoAnswer.modelId !== (meta.model as { id: string }).id || meta.channel !== "api" || meta.notSent !== undefined)
      fail("author_no_answer must retain its actual API attempt and bound terminal evidence");
  }
  if (meta.transportRecovery !== undefined && (!isRecord(meta.transportRecovery) || meta.technicalRescue !== undefined
    || !Number.isSafeInteger(meta.transportRecovery.attempt) || Number(meta.transportRecovery.attempt) < 1 || Number(meta.transportRecovery.attempt) > 3
    || typeof meta.transportRecovery.blockedCallId !== "string" || !CALL_ID_PATTERN.test(meta.transportRecovery.blockedCallId)
    || meta.transportRecovery.blockedCallId === callId || meta.channel !== "api"
    || (meta.plan as CallMeta["plan"])?.resendOf?.reason !== "technical_retry"
    || (meta.plan as CallMeta["plan"])?.resendOf?.callId !== meta.transportRecovery.blockedCallId
    || (meta.plan as CallMeta["plan"])?.resendOf?.attempt !== meta.transportRecovery.attempt)) fail("transportRecovery must bind a distinct ordinary scientific replacement to its stage rescue reservation");
}

export class CallRecords {
  constructor(private readonly store: FileRunStore, private readonly now: () => string) {}

  /** null when meta.json does not exist; an unreadable or invalid record is a StorageIoError. */
  async readMeta(callId: string): Promise<CallMeta | null> {
    const relative = callPaths(callId).meta;
    const meta = await this.store.readOptionalJson<unknown>(relative);
    if (meta === null) return null;
    try { validateCallMeta(meta, callId); }
    catch (error) { throw new StorageIoError("read", relative, error); }
    return meta;
  }

  async hasRequestFiles(callId: string): Promise<boolean> {
    const paths = callPaths(callId);
    return await this.store.exists(paths.request) && await this.store.exists(paths.inputs);
  }

  async hasAnswer(callId: string): Promise<boolean> { return this.store.exists(callPaths(callId).answer); }

  /** A real API call with neutral diagnostic input; it never composes scientific materials. */
  async prepareTechnicalRescue(input: { callId: string; stageId: CallMeta["stageId"]; model: { id: string }; modelRole: "author" | "reviewer"; stamp: BuildStamp;
    technicalRescue: NonNullable<CallMeta["technicalRescue"]>; requestText: string }): Promise<CallMeta> {
    const paths = callPaths(input.callId), at = this.now();
    const meta: CallMeta = { schemaVersion: 1, callId: input.callId, stageId: input.stageId, channel: "api", status: "prepared",
      history: [{ status: "prepared", at }], model: input.model, modelRole: input.modelRole, author: { kind: "api", declared: false },
      preparedAt: at, ...input.stamp, requestShape: "full", offeredTools: [], plan: { purpose: "stage" }, technicalRescue: input.technicalRescue };
    validateCallMeta(meta, input.callId);
    await this.store.writeCallArtifact(paths.request, input.requestText);
    await this.store.writeCallArtifactJson(paths.inputs, { schemaVersion: 1, callId: input.callId, stageId: input.stageId, requestShape: "full", entries: [] });
    await this.store.writeCallArtifactJson(paths.meta, meta);
    return meta;
  }

  /**
   * Writes request.md, inputs.json and meta.json (prepared), in that order. degraded: the request is
   * composed part by part and a part that fails with a local error is left out and listed (request.ts).
   * beforeWrite runs after the request is composed and before any of its files is written: what the
   * engine records about the composition (local notes) is on disk before the call record exists, so a
   * crash or a failed write never leaves a prepared call whose notes were lost (a call without meta.json
   * is composed again, and repeated notes merge). M12a part B: inputs.json also records the budget the
   * request states (context.budget, decision D20), and the meta of a budget_reserve wrap-up its reason
   * detail (wrapUpDetail, decision D15); both are written with the files that were already written here.
   */
  async prepare(input: { callId: string; state: RunState; channel: CallChannel; model: { id: string }; modelRole?: "author" | "reviewer"; stamp: BuildStamp; context: RequestContext;
    tolerateMissingInputs?: boolean; degraded?: boolean; beforeWrite?: (composed: ComposedRequest) => Promise<void> }):
    Promise<{ meta: CallMeta; missing: ComposedRequest["missing"]; limitWalk?: ComposedRequest["limitWalk"] }> {
    const stageId = input.state.position.stageId;
    if (!stageId) throw new Error("No stage is open for a call.");
    const paths = callPaths(input.callId);
    const composed = await composeRequest(this.store, input.state, input.callId, input.stamp.definitionVersion, input.context,
      { tolerateMissingInputs: input.tolerateMissingInputs, degraded: input.degraded });
    const { text, missing, toolsWithdrawn, limitWalk } = composed;
    const inventory = input.context.budget ? { ...composed.inventory, budget: input.context.budget } : composed.inventory;
    if (input.beforeWrite) await input.beforeWrite(composed);
    await this.store.writeCallArtifact(paths.request, text);
    await this.store.writeCallArtifactJson(paths.inputs, inventory);
    const at = this.now();
    const withheld = input.context.withheld;
    const meta: CallMeta = {
      schemaVersion: 1, callId: input.callId, stageId, channel: input.channel, status: "prepared", history: [{ status: "prepared", at }],
      model: input.model, ...(input.modelRole ? { modelRole: input.modelRole } : {}), author: input.channel === "api" ? { kind: "api", declared: false } : null, requestShape: input.state.requestShape,
      preparedAt: at, ...input.stamp, plan: input.context.plan, offeredTools: toolsWithdrawn ? [] : [...input.context.offeredTools],
      wrapUp: withheld && withheld.reason !== "no_tools_configured" ? withheld.reason : null,
      ...(withheld?.reason === "budget_reserve" && withheld.detail ? { wrapUpDetail: withheld.detail } : {}),
    };
    await this.store.writeCallArtifactJson(paths.meta, meta);
    return { meta, missing, ...(limitWalk ? { limitWalk } : {}) };
  }

  /**
   * A prepared call was never handed to anyone, so it can go through the channel of the engine
   * that sends it (an API key removed or added across a restart). The change is recorded.
   */
  async switchChannel(meta: CallMeta, channel: CallChannel, model: { id: string }): Promise<CallMeta> {
    if (meta.status !== "prepared") throw new Error(`Call ${meta.callId} has status ${meta.status}; only a prepared call can change its channel.`);
    const next: CallMeta = { ...meta, channel, model, author: channel === "api" ? { kind: "api", declared: false } : null,
      channelChange: { from: meta.channel, to: channel, at: this.now() } };
    await this.store.writeCallArtifactJson(callPaths(meta.callId).meta, next);
    return next;
  }

  async setStatus(meta: CallMeta, status: CallStatus, patch: Partial<CallMeta> = {}): Promise<CallMeta> {
    const next: CallMeta = { ...meta, ...patch, status, history: meta.status === status ? meta.history : [...meta.history, { status, at: this.now() }] };
    // Sending completes request preparation. All subsequent answer/recovery statuses keep their original producer.
    if (status === "sent") await this.store.writeCallArtifactJson(callPaths(meta.callId).meta, next);
    else await this.store.writeJson(callPaths(meta.callId).meta, next);
    return next;
  }

  /**
   * Receipt first, then the raw answer, then status received; an existing answer is never replaced. endedAt (M12a part B): when the
   * engine saw the answer arrive in this process, written with the receipt unless the call's end is recorded already (a stop). The
   * provider's usage of the call, recorded with an earlier receipt whose answer could not be saved, is kept when an answer without
   * usage is saved for the call (an imported answer): the call was answered and counted, and usage is never reset (charter 9.2).
   */
  async saveAnswer(meta: CallMeta, answer: ProviderAnswer, options: { author?: CallMeta["author"]; stoppedWhileInFlight?: boolean; endedAt?: string } = {}): Promise<CallMeta> {
    const paths = callPaths(meta.callId);
    if (await this.store.exists(paths.answer)) throw new Error(`Call ${meta.callId} already has a saved answer; it is never replaced.`);
    if (typeof answer?.text !== "string" || typeof answer.finishReason !== "string") throw new TypeError("A provider answer must carry text and a finish reason.");
    const usage = answer.usage ?? meta.receipt?.usage;
    const receipt: NonNullable<CallMeta["receipt"]> = { finishReason: answer.finishReason, receivedAt: this.now(),
      ...(typeof answer.providerFinishReason === "string" && answer.providerFinishReason !== answer.finishReason ? { providerFinishReason: answer.providerFinishReason } : {}),
      ...(usage ? { usage } : {}), ...(options.stoppedWhileInFlight ? { stoppedWhileInFlight: true } : {}),
      ...(typeof answer.transportNote === "string" && answer.transportNote ? { transportNote: answer.transportNote } : {}) };
    const withReceipt: CallMeta = { ...meta, receipt, ...(options.author !== undefined ? { author: options.author } : {}),
      ...(options.endedAt && !meta.endedAt ? { endedAt: options.endedAt } : {}) };
    await this.store.writeJson(paths.meta, withReceipt);
    await this.store.writeText(paths.answer, answer.text);
    return this.setStatus(withReceipt, "received");
  }

  /** A restart between saving the raw answer and recording status received finishes the receipt. */
  async completeSavedReceipt(meta: CallMeta): Promise<CallMeta> {
    if (meta.status === "received" || !meta.receipt || !await this.hasAnswer(meta.callId)) return meta;
    return this.setStatus(meta, "received");
  }

  /**
   * Every readable call record of the stage's current pass, in preparation order. Calls of a pass a redo replaced
   * (M10a, run/redo-history.jsonl) are left out unless includeSuperseded; they stay on disk and are still counted by
   * countSent.
   */
  async stageCalls(stageId: StageId, options: { includeSuperseded?: boolean } = {}): Promise<CallMeta[]> {
    const metas: CallMeta[] = [];
    const superseded = options.includeSuperseded ? new Map<string, string>() : await supersededCalls(this.store);
    for (const name of await this.store.list("calls")) {
      if (!CALL_ID_PATTERN.test(name) || superseded.has(name)) continue;
      const meta = await this.readMeta(name).catch(error => { if (error instanceof StorageIoError) return null; throw error; });
      if (meta?.stageId === stageId && !meta.technicalRescue) metas.push(meta);
    }
    return metas.sort((a, b) => a.preparedAt.localeCompare(b.preparedAt) || a.callId.localeCompare(b.callId));
  }

  /**
   * Calls counted toward a request budget. An unreadable record is counted as sent (the budget errs on the safe side). Only the
   * directories named by a call id are calls (M12a part B2: the same entries as budget.ts readUsage, whose count the hard budget uses).
   */
  async countSent(): Promise<number> {
    let count = 0;
    for (const name of await this.store.list("calls")) {
      if (!CALL_ID_PATTERN.test(name)) continue;
      const meta = await this.readMeta(name).catch(error => { if (error instanceof StorageIoError) return "unreadable" as const; throw error; });
      if (meta === "unreadable" || (meta && callCountsAsSent(meta))) count++;
    }
    return count;
  }
}
