import { createHash, randomUUID } from "node:crypto";
import type { ModelConfig } from "../types.js";
import type { V4Controller } from "./controller.js";
import type { V4Attempt, V4Session } from "./types.js";
import { V4StoreConflictError } from "./sessionStore.js";
import { automaticDigest, automaticModelBinding, automaticReportedUsage, decodeAutomaticResponse, prepareAutomaticDispatch, verifyAutomaticInput, isBundledHumanRelay,
  type V4AutomaticUsage } from "./automaticTransport.js";
import { V4AutomaticStore, type V4AutomaticEvent, type V4AutomaticReceipt, type V4AutomaticRecord } from "./automaticStore.js";
import { MODEL_CAPACITY_RESPONSE_BYTES } from "../../../shared/model-capacity.mjs";
import { DEFAULT_OPERATION_TIMEOUT_MS, NODE_TIMER_MAX_MS, OPERATION_TIMEOUT_POLICY_ID } from "../../../shared/workflow-timeouts.mjs";
import { automaticEffectiveDeadline, automaticHardDeadline, V4ActiveRequestDeadline, type V4AutomaticExtendInput, type V4AutomaticRequestExtension } from "./automaticRequestDeadline.js";
import { CONTEXT_CAPACITY_FAILURE, isContextCapacityFailure } from "./contextCapacityFailure.js";

const hashText = (text: string): string => createHash("sha256").update(text).digest("hex");
export type V4AutomaticPublicReceipt = Omit<V4AutomaticReceipt, "wire"> & {
  effectiveDeadlineAt: number;
  wire: null | { httpStatus: number | null; complete: boolean; failure: string | null; providerRequestId: string | null;
    utf8Bytes: number; sha256: string };
};
export interface V4AutomaticSnapshot extends Omit<V4AutomaticRecord, "receipts"> {
  receipts: V4AutomaticPublicReceipt[];
  automaticProvider: true;
  dispatchCount: number;
  usage: V4AutomaticUsage & { measuredAttempts: number; unknownAttempts: number };
  notice: string;
}
export interface V4AutomaticFailure {
  attemptId: string;
  inputFingerprint: string;
  error: string;
  retryable: boolean;
  receiptSha256: string;
}
export interface V4AutomaticResult {
  kind: "admitted" | "recorded" | "failed" | "outcome_unknown" | "idle";
  snapshot: V4AutomaticSnapshot;
  session: V4Session;
  failure?: V4AutomaticFailure;
}
interface Options {
  rootPath: string;
  controller: Pick<V4Controller, "read" | "submitManual">;
  /** Display registry reader; configuring a model must not decrypt credentials or access a provider. */
  readModels: () => Promise<ModelConfig[]>;
  /** Credential resolution is called only after an explicit dispatch action. */
  resolveModel: (id: string) => Promise<ModelConfig>;
  fetch?: typeof fetch;
  now?: () => number;
  /** A shorter diagnostic timeout is allowed; outer socket/configured waits cannot exceed the fixed operation default. */
  requestTimeoutMs?: number;
}
function publicSnapshot(record: V4AutomaticRecord): V4AutomaticSnapshot {
  const measured = record.receipts.filter(item => item.usage.status === "provider_reported");
  const input = measured.filter(item => item.usage.inputTokens !== null), output = measured.filter(item => item.usage.outputTokens !== null);
  return { ...record, receipts: record.receipts.map(({ wire, ...receipt }) => ({ ...receipt, effectiveDeadlineAt: automaticEffectiveDeadline(receipt),
    wire: wire ? { httpStatus: wire.httpStatus, complete: wire.complete, failure: wire.failure, providerRequestId: wire.providerRequestId,
      utf8Bytes: Buffer.byteLength(wire.responseText), sha256: hashText(wire.responseText) } : null })), automaticProvider: true,
    dispatchCount: record.receipts.length,
    usage: { status: measured.length ? "provider_reported" : "unknown", inputTokens: input.length ? input.reduce((sum, item) => sum + item.usage.inputTokens!, 0) : null,
      outputTokens: output.length ? output.reduce((sum, item) => sum + item.usage.outputTokens!, 0) : null, cost: null,
      measuredAttempts: measured.length, unknownAttempts: record.receipts.length - measured.length },
    notice: "Actual network transport and registry-model identities are recorded here. Dispatch count is the number of durable single-dispatch claims; an orphan claim may have executed zero or one HTTP calls, never more. Explicit request extensions only change application HTTP waiting within fixed manual/stage/task deadlines; provider-side timeouts are not controlled. Bundled human-relay ceiling support is recorded only on new compatible dispatches. Admitted means delivered to the existing scientific gate, not scientific acceptance. Frozen scientific/manual-provider history is unchanged. Provider-reported token counts are not independently measured or billed-cost estimates. Reads never dispatch or recover." };
}
/** Single-attempt automatic transport over the existing reserve -> raw receipt -> validation boundary.
 * This driver cannot reserve calls, advance stages, add evidence, reset limits or execute generated code.
 * A caller must explicitly continue through the existing controller and may then dispatch that saved attempt.
 */
export class V4AutomaticDriver {
  readonly store: V4AutomaticStore;
  private readonly options: Options;
  private readonly now: () => number;
  private readonly requestTimeoutMs: number;
  private readonly ownerId = randomUUID();
  private readonly live = new Map<string, { abort: AbortController; promise: Promise<V4AutomaticResult>; timing?: V4ActiveRequestDeadline }>();
  private readonly extensionJobs = new Map<string, { requestId: string; payloadSha256: string; promise: Promise<{ snapshot: V4AutomaticSnapshot; extension: V4AutomaticRequestExtension }> }>();
  private readonly cancelled = new Set<string>();
  constructor(options: Options) {
    const requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_OPERATION_TIMEOUT_MS;
    if (!Number.isSafeInteger(requestTimeoutMs) || requestTimeoutMs <= 0 || requestTimeoutMs > NODE_TIMER_MAX_MS)
      throw new Error(`Automatic requestTimeoutMs must be a positive safe integer no larger than ${NODE_TIMER_MAX_MS} milliseconds.`);
    this.options = options; this.store = new V4AutomaticStore(options.rootPath); this.now = options.now ?? Date.now;
    // Keep legacy 35-minute socket/environment settings from silently granting
    // five extra minutes of actual work. Only a durable user extension may do so.
    this.requestTimeoutMs = Math.min(requestTimeoutMs, DEFAULT_OPERATION_TIMEOUT_MS);
  }
  private async session(id: string): Promise<V4Session> {
    const session = await this.options.controller.read(id);
    if (!session || session.stageProtocolId !== "manual-research-v1" || !session.manualProvider)
      throw new Error("Automatic research requires an existing v4 research protocol session.");
    return session;
  }
  async read(id: string): Promise<V4AutomaticSnapshot> { await this.session(id); return publicSnapshot(await this.store.read(id)); }
  /** A raw receipt download is passive; it cannot parse, validate, recover or dispatch an answer. */
  async readReceipt(id: string, attemptId: string): Promise<V4AutomaticReceipt | null> {
    await this.session(id); return (await this.store.read(id)).receipts.find(item => item.attemptId === attemptId) ?? null;
  }
  /** Explicit operator-only time grant for the SAME live HTTP dispatch; no scientific command or new call. */
  extendRequest(id: string, input: V4AutomaticExtendInput): Promise<{ snapshot: V4AutomaticSnapshot; extension: V4AutomaticRequestExtension }> {
    if (!input || Object.keys(input).sort().join() !== ["requestId", "attemptId", "expectedRevision", "expectedTransportRevision", "expectedDeadlineAt", "additionalSeconds"].sort().join()
      || typeof input.requestId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/.test(input.requestId)
      || typeof input.attemptId !== "string" || !input.attemptId || input.attemptId.length > 200
      || ![input.expectedRevision, input.expectedTransportRevision, input.expectedDeadlineAt].every(value => Number.isSafeInteger(value) && value >= 0)
      || ![1800, 3600].includes(input.additionalSeconds)) return Promise.reject(new TypeError("Extend one exact request by 1800 or 3600 seconds with explicit session/transport revisions and a unique requestId."));
    const copy = structuredClone(input), payloadSha256 = automaticDigest({ sessionId: id, requestId: copy.requestId, attemptId: copy.attemptId,
      expectedRevision: copy.expectedRevision, expectedTransportRevision: copy.expectedTransportRevision, expectedDeadlineAt: copy.expectedDeadlineAt, additionalSeconds: copy.additionalSeconds });
    const pending = this.extensionJobs.get(id);
    if (pending) return pending.requestId === copy.requestId && pending.payloadSha256 === payloadSha256 ? pending.promise
      : Promise.reject(new V4StoreConflictError("Another explicit extension is pending; refresh instead of silently adding time twice."));
    const promise = this.extendOne(id, copy, payloadSha256).finally(() => { if (this.extensionJobs.get(id)?.promise === promise) this.extensionJobs.delete(id); });
    this.extensionJobs.set(id, { requestId: copy.requestId, payloadSha256, promise }); return promise;
  }
  private async extendOne(id: string, input: V4AutomaticExtendInput, payloadSha256: string): Promise<{ snapshot: V4AutomaticSnapshot; extension: V4AutomaticRequestExtension }> {
    const session = await this.session(id), record = await this.store.read(id);
    const prior = record.receipts.flatMap(receipt => receipt.requestExtensionAttempts ?? []).find(item => item.requestId === input.requestId);
    if (prior) {
      if (prior.payloadSha256 !== payloadSha256) throw new V4StoreConflictError("This requestId already identifies a different extension; nothing was extended.");
      if (prior.status !== "applied") throw new V4StoreConflictError("This extension was already recorded but was not applied. Refresh; no duplicate grant or request revival is allowed.");
      const { status: _status, error: _error, ...extension } = prior; void _status; void _error;
      return { snapshot: publicSnapshot(record), extension };
    }
    const owner = this.live.get(id), timing = owner?.timing, attempt = session.attempts.find(item => item.id === input.attemptId);
    const receipt = record.receipts.find(item => item.attemptId === input.attemptId), at = this.now();
    if (session.revision !== input.expectedRevision || record.revision !== input.expectedTransportRevision)
      throw new V4StoreConflictError("The session or transport revision changed. Refresh before a new explicit extension.");
    if (!owner || !timing || !timing.acceptingExtensions || timing.timedOut || owner.abort.signal.aborted || this.cancelled.has(id)
      || !record.binding?.enabled || session.terminal || session.activeAttemptId !== input.attemptId
      || !attempt || attempt.status !== "waiting_manual" || !receipt || receipt.status !== "dispatching" || receipt.ownerId !== this.ownerId
      || receipt.inputFingerprint !== attempt.inputFingerprint || receipt.promptSha256 !== attempt.preparedInput?.promptSha256)
      throw new V4StoreConflictError("Only the current live, unexpired HTTP request can be extended; interrupted or completed work is never revived.");
    const previousDeadlineAt = automaticEffectiveDeadline(receipt), hardDeadlineAt = automaticHardDeadline(session, attempt, receipt.startedAt);
    if (input.expectedDeadlineAt !== previousDeadlineAt || timing.deadlineAt !== previousDeadlineAt || !Number.isSafeInteger(at)
      || at < session.lastObservedAt || at < (receipt.requestExtensions?.at(-1)?.recordedAt ?? receipt.startedAt) || at >= previousDeadlineAt)
      throw new V4StoreConflictError("The exact current request deadline expired, changed or has an invalid clock; nothing was extended.");
    if (isBundledHumanRelay(receipt.model) && receipt.relayWaitCeilingAt === undefined)
      throw new V4StoreConflictError("This older human-relay request did not negotiate an extendable wait ceiling. Its fixed relay timeout cannot be changed in flight.");
    const requestedAdditionalMs = input.additionalSeconds * 1000;
    const effectiveDeadlineAt = Math.min(previousDeadlineAt + requestedAdditionalMs, hardDeadlineAt, receipt.relayWaitCeilingAt ?? hardDeadlineAt);
    if (effectiveDeadlineAt <= previousDeadlineAt) throw new V4StoreConflictError("The request already reaches its fixed manual/stage/task ceiling; no total budget was increased.");
    const extension = { requestId: input.requestId, payloadSha256, recordedAt: at, previousDeadlineAt, effectiveDeadlineAt,
      requestedAdditionalMs, addedMs: effectiveDeadlineAt - previousDeadlineAt, hardDeadlineAt };
    const latest = await this.session(id);
    if (latest.revision !== session.revision || latest.activeAttemptId !== attempt.id || latest.terminal || owner.abort.signal.aborted || this.cancelled.has(id)
      || this.live.get(id) !== owner || !timing.acceptingExtensions || this.now() >= previousDeadlineAt)
      throw new V4StoreConflictError("Pause, completion or expiry won before this extension; no request was revived.");
    await this.store.append(id, record.revision, { kind: "request_extension_requested", attemptId: attempt.id, extension });
    const appliedAt = this.now();
    if (this.live.get(id) !== owner || this.cancelled.has(id) || !timing.extend(effectiveDeadlineAt)) {
      await this.publish(id, { kind: "request_extension_interrupted", attemptId: attempt.id, requestId: input.requestId,
        error: "Interruption or expiry won before the live timer moved; this request did not become an effective grant." });
      throw new V4StoreConflictError("The extension receipt was recorded but interruption/expiry won before the live timer could move. Refresh; the request was not revived.");
    }
    let next: V4AutomaticRecord;
    try { next = await this.publish(id, { kind: "request_extension_applied", attemptId: attempt.id, requestId: input.requestId, appliedAt }); }
    catch (error) {
      // A moved in-memory timer without a confirmed grant must not authorize later scientific admission.
      owner.abort.abort();
      await this.publish(id, { kind: "request_extension_interrupted", attemptId: attempt.id, requestId: input.requestId,
        error: "The live timer moved but its durable application could not be confirmed; transport was interrupted without scientific admission." }).catch(() => undefined);
      throw error;
    }
    return { snapshot: publicSnapshot(next), extension };
  }
  async configure(id: string, input: { expectedRevision: number; modelId: string; enabled: boolean }): Promise<V4AutomaticSnapshot> {
    if (!input || Object.keys(input).some(key => !["expectedRevision", "modelId", "enabled"].includes(key))
      || !Number.isSafeInteger(input.expectedRevision) || typeof input.modelId !== "string" || typeof input.enabled !== "boolean")
      throw new Error("Automatic binding requires an exact scientific-session revision, registered model identity and explicit enabled setting.");
    const session = await this.session(id), record = await this.store.read(id);
    if (session.revision !== input.expectedRevision) throw new V4StoreConflictError("The research session changed before automatic model binding.");
    const models = await this.options.readModels(), model = models.find(item => item.id === input.modelId);
    if (!model) throw new Error("The selected API model is absent from the local registry.");
    const binding = automaticModelBinding(model);
    const sameModel = record.binding && automaticDigest(record.binding.model) === automaticDigest(binding);
    if (session.terminal)
      throw new Error("This research task is already closed. Use New Project and supply the source again to start a new test. Sending text or Continue cannot reopen this task or rerun its failed stages. No model binding was changed and no provider request was started.");
    if (!sameModel && (session.activeAttemptId || session.activeCommandKey || session.status === "running"))
      throw new Error("Changing an automatic API model requires an idle, nonterminal checkpoint without a prepared request.");
    if (record.receipts.some(item => item.status === "dispatching") && (!sameModel || input.enabled))
      throw new Error("An automatic dispatch is active or its outcome is unknown. Pause or explicitly recover it before rebinding.");
    if ((await this.session(id)).revision !== input.expectedRevision) throw new V4StoreConflictError("Research changed while preparing the automatic binding.");
    const next = sameModel
      ? record.binding!.enabled === input.enabled ? record : await this.store.append(id, record.revision, { kind: "enabled", enabled: input.enabled })
      : await this.store.append(id, record.revision, { kind: "bind", binding: { model: binding, enabled: input.enabled,
        boundSessionRevision: session.revision, boundAt: this.now() } });
    if (!input.enabled) { this.cancelled.add(id); this.live.get(id)?.abort.abort(); }
    else this.cancelled.delete(id);
    return publicSnapshot(next);
  }
  /** Local persistence CAS retries never repeat a provider request. */
  private async publish(id: string, event: V4AutomaticEvent): Promise<V4AutomaticRecord> {
    for (let index = 0; index < 8; index += 1) {
      const record = await this.store.read(id);
      try { return await this.store.append(id, record.revision, event); }
      catch (error) { if (!(error instanceof V4StoreConflictError) || index === 7) throw error; }
    }
    throw new Error("Automatic transport publication conflict.");
  }
  private async result(id: string, attemptId?: string): Promise<V4AutomaticResult> {
    const record = await this.store.read(id), session = await this.session(id);
    const receipt = record.receipts.find(item => item.attemptId === attemptId);
    const kind = !receipt ? "idle" : receipt.status === "response_recorded" ? "recorded" : receipt.status === "dispatching" ? "outcome_unknown" : receipt.status;
    return { kind, snapshot: publicSnapshot(record), session,
      ...(receipt && ["failed", "outcome_unknown"].includes(receipt.status) ? { failure: { attemptId: receipt.attemptId,
        inputFingerprint: receipt.inputFingerprint, error: receipt.error ?? "Automatic provider outcome is unknown; no duplicate dispatch is permitted.",
        retryable: receipt.retryable, receiptSha256: receipt.receiptSha256 } } : {}) };
  }
  dispatch(id: string): Promise<V4AutomaticResult> {
    const existing = this.live.get(id);
    if (existing) return existing.promise;
    const abort = new AbortController();
    const promise = Promise.resolve().then(() => this.dispatchOne(id, abort)).finally(() => {
      if (this.live.get(id)?.promise === promise) this.live.delete(id);
    });
    this.live.set(id, { abort, promise });
    return promise;
  }
  private async dispatchOne(id: string, abort: AbortController): Promise<V4AutomaticResult> {
    const session = await this.session(id), record = await this.store.read(id);
    const attempt = session.attempts.find(item => item.id === session.activeAttemptId);
    if (!record.binding?.enabled || this.cancelled.has(id) || session.terminal || !attempt || attempt.status !== "waiting_manual") return this.result(id);
    const previous = record.receipts.find(item => item.attemptId === attempt.id);
    if (previous) return this.result(id, attempt.id); // The same saved attempt is never sent twice, even after restart.
    if (!attempt.preparedInput) throw new Error("The complete saved API request is missing; no request was sent.");
    verifyAutomaticInput(attempt.preparedInput);
    const at = this.now();
    if (!Number.isSafeInteger(at) || at < attempt.startedAt || at >= attempt.deadlineAt) throw new Error("The reserved request's fixed deadline expired; it cannot be renewed by transport.");
    const hardDeadlineAt = automaticHardDeadline(session, attempt, at);
    if (at >= hardDeadlineAt) throw new Error("The fixed manual/stage/task deadline expired before HTTP dispatch; no request was sent or renewed.");
    const deadlineAt = Math.min(hardDeadlineAt, at + this.requestTimeoutMs);
    const relayWaitCeilingAt = Math.min(hardDeadlineAt, at + 24 * 60 * 60_000);
    if (!Number.isSafeInteger(deadlineAt)) throw new Error("The automatic transport deadline must be a safe integer; no request was sent.");
    const model = await this.options.resolveModel(record.binding.model.id);
    if (automaticDigest(automaticModelBinding(model)) !== automaticDigest(record.binding.model))
      throw new Error("The actual API registry entry changed after explicit binding; no request was sent.");
    // Serialization/capacity failures are known local refusals. They must not leave a dispatch claim
    // that a restart could mistake for a provider outcome that is unknown.
    const dispatch = prepareAutomaticDispatch({ model, binding: record.binding.model, preparedInput: attempt.preparedInput,
      signal: abort.signal, fetch: this.options.fetch, ...(isBundledHumanRelay(record.binding.model) ? { relayWaitCeilingAt } : {}) });
    if (abort.signal.aborted || this.cancelled.has(id)) return this.result(id);
    const current = await this.session(id), latest = await this.store.read(id);
    if (current.revision !== session.revision || current.activeAttemptId !== attempt.id || current.terminal
      || latest.revision !== record.revision || !latest.binding?.enabled)
      throw new V4StoreConflictError("Research or transport changed before dispatch; no request was sent.");
    const preparedAt = this.now();
    if (!Number.isSafeInteger(preparedAt) || preparedAt < at || preparedAt >= deadlineAt)
      throw new Error("The fixed automatic deadline expired or became invalid during local preflight; no request was sent or renewed.");
    await this.store.append(id, record.revision, { kind: "claim", receipt: { attemptId: attempt.id, inputFingerprint: attempt.inputFingerprint,
      promptSha256: attempt.preparedInput.promptSha256, preparedInputSha256: automaticDigest(attempt.preparedInput), model: record.binding.model,
      ownerId: this.ownerId, startedAt: at, deadlineAt, requestTimeoutMs: this.requestTimeoutMs,
      operationTimeoutPolicyId: OPERATION_TIMEOUT_POLICY_ID, status: "dispatching", wire: null, responseSha256: null,
      ...(isBundledHumanRelay(record.binding.model) ? { relayWaitCeilingAt } : {}),
      usage: { status: "unknown", inputTokens: null, outputTokens: null, cost: null }, finishReason: null, completedAt: null,
      error: null, retryable: false } });
    // Publication uncertainty intentionally prevents dispatch. If this process dies after the claim,
    // a fresh runtime cannot distinguish "not sent" from "executed" and will never resend it.
    const timing = new V4ActiveRequestDeadline(deadlineAt, abort, this.now);
    const owner = this.live.get(id); if (owner?.abort === abort) owner.timing = timing;
    const retryableHttpTimeout = () => !this.cancelled.has(id) && timing.deadlineAt < hardDeadlineAt
      && this.now() < hardDeadlineAt && (timing.timedOut || this.now() >= timing.deadlineAt);
    try {
      if (this.now() >= timing.deadlineAt) timing.expire();
      const wire = await dispatch();
      timing.acceptingExtensions = false;
      // Complete any already-authorized operational grant before evaluating this answer's effective deadline.
      await this.extensionJobs.get(id)?.promise.catch(() => undefined);
      await this.publish(id, { kind: "response", attemptId: attempt.id, wire, completedAt: Math.max(at, this.now()) });
      const usage = automaticReportedUsage(wire, record.binding.model.provider);
      if (usage.status === "provider_reported") await this.publish(id, { kind: "usage", attemptId: attempt.id, usage });
      if (wire.failure || !wire.complete || wire.httpStatus === null || wire.httpStatus < 200 || wire.httpStatus >= 300) {
        if (isContextCapacityFailure(wire)) {
          await this.fail(id, attempt, "failed", `${CONTEXT_CAPACITY_FAILURE} provider rejected the complete request (HTTP ${wire.httpStatus}); exact response preserved. This is not a transient network retry.`, false);
          return this.result(id, attempt.id);
        }
        const retryable = wire.failure === "network_error" || wire.failure === "aborted" && retryableHttpTimeout()
          || wire.httpStatus === 429 || wire.httpStatus !== null && wire.httpStatus >= 500;
        const unknown = wire.failure === "network_error" || wire.failure === "aborted";
        await this.fail(id, attempt, unknown ? "outcome_unknown" : "failed", wire.failure
          ? `Provider transport ${wire.failure}; available raw bytes are preserved. No request was automatically repeated.`
          : `Provider returned HTTP ${wire.httpStatus}; its complete response is preserved. No model or capacity fallback was used.`, retryable);
        return this.result(id, attempt.id);
      }
      if (abort.signal.aborted || this.cancelled.has(id) || this.now() >= timing.deadlineAt) {
        await this.fail(id, attempt, "outcome_unknown", "The provider completed after interruption or the fixed deadline; its raw answer is retained but was not scientifically admitted.", retryableHttpTimeout());
        return this.result(id, attempt.id);
      }
      return this.admit(id, attempt.id);
    } finally { timing.dispose(); }
  }
  private async fail(id: string, attempt: Pick<V4Attempt, "id" | "startedAt">, kind: "failed" | "outcome_unknown", error: string, retryable: boolean): Promise<void> {
    const receipt = (await this.store.read(id)).receipts.find(item => item.attemptId === attempt.id);
    if (!receipt || receipt.status === "admitted" || receipt.status === "failed") return;
    await this.publish(id, { kind, attemptId: attempt.id, error, retryable, completedAt: Math.max(attempt.startedAt, this.now()) });
  }
  private async admit(id: string, attemptId: string): Promise<V4AutomaticResult> {
    let record = await this.store.read(id);
    const receipt = record.receipts.find(item => item.attemptId === attemptId);
    if (!record.binding?.enabled || this.cancelled.has(id) || receipt?.status !== "response_recorded" || !receipt.wire) return this.result(id, attemptId);
    const session = await this.session(id), attempt = session.attempts.find(item => item.id === attemptId);
    if (!attempt) return this.result(id, attemptId);
    const hardDeadlineAt = automaticHardDeadline(session, attempt, receipt.startedAt);
    const deadlineAt = Math.min(automaticEffectiveDeadline(receipt), hardDeadlineAt);
    const retryableHttpTimeout = () => !this.cancelled.has(id) && deadlineAt < hardDeadlineAt && this.now() < hardDeadlineAt && this.now() >= deadlineAt;
    if (!attempt.responseSha256 && (this.now() >= deadlineAt || receipt.completedAt !== null && receipt.completedAt >= deadlineAt)) {
      await this.fail(id, { id: attemptId, startedAt: receipt.startedAt }, "outcome_unknown",
        "The persisted automatic transport deadline expired before scientific admission. Raw bytes are retained; recovery cannot renew the deadline or repeat the request.", retryableHttpTimeout());
      return this.result(id, attemptId);
    }
    let decoded;
    try {
      decoded = decodeAutomaticResponse(receipt.wire, receipt.model.provider);
      if (Buffer.byteLength(decoded.response) > MODEL_CAPACITY_RESPONSE_BYTES) throw new Error("The complete answer exceeds the fixed response transport envelope.");
    }
    catch {
      await this.fail(id, { id: attemptId, startedAt: receipt.startedAt }, "failed",
        "The complete provider envelope is not one untruncated text answer. Raw bytes were saved; no answer repair or second API call was inferred.", false);
      return this.result(id, attemptId);
    }
    if (attempt.responseSha256 === hashText(decoded.response) && attempt.status !== "response_recorded") {
      // A crash after scientific publication must not require a nonterminal session or resubmit its bytes.
      if (!receipt.responseSha256) await this.publish(id, { kind: "decoded", attemptId, responseSha256: hashText(decoded.response),
        usage: decoded.usage, finishReason: decoded.finishReason });
      await this.publish(id, { kind: "admitted", attemptId });
      return this.result(id, attemptId);
    }
    if (session.terminal || session.activeAttemptId !== attemptId) return this.result(id, attemptId);
    if (attempt.inputFingerprint !== receipt.inputFingerprint || attempt.preparedInput?.promptSha256 !== receipt.promptSha256
      || automaticDigest(attempt.preparedInput) !== receipt.preparedInputSha256) throw new Error("Recorded provider response no longer matches the exact saved request.");
    record = await this.store.read(id);
    if (!record.binding?.enabled || this.cancelled.has(id)) return this.result(id, attemptId);
    const at = this.now();
    if (!Number.isSafeInteger(at) || at < receipt.startedAt || at >= deadlineAt
      || receipt.completedAt === null || receipt.completedAt >= deadlineAt) {
      await this.fail(id, { id: attemptId, startedAt: receipt.startedAt }, "outcome_unknown",
        "The persisted automatic transport deadline expired before scientific admission. Raw bytes are retained; recovery cannot renew the deadline or repeat the request.", retryableHttpTimeout());
      return this.result(id, attemptId);
    }
    if (!receipt.responseSha256) await this.publish(id, { kind: "decoded", attemptId, responseSha256: hashText(decoded.response),
      usage: decoded.usage, finishReason: decoded.finishReason });
    // Journal I/O may consume the remaining deadline. Recheck the same saved deadline immediately before scientific ingress.
    if (this.now() >= deadlineAt) {
      await this.fail(id, { id: attemptId, startedAt: receipt.startedAt }, "outcome_unknown",
        "The persisted automatic transport deadline expired before scientific admission. The raw answer is retained without a renewed timeout or provider call.", retryableHttpTimeout());
      return this.result(id, attemptId);
    }
    // submitManual persists the exact answer before using the existing scientific/schema gate.
    // Measured transport provenance remains in this audit; the legacy manual receipt truthfully
    // remains a forwarding receipt, not a claim that the model identity was rewritten.
    await this.options.controller.submitManual(id, { requestId: `automatic:${attemptId}`, attemptId,
      inputFingerprint: receipt.inputFingerprint, promptSha256: receipt.promptSha256, response: decoded.response });
    const accepted = await this.session(id), saved = accepted.attempts.find(item => item.id === attemptId);
    if (saved?.responseSha256 !== hashText(decoded.response)) throw new Error("The controller did not durably bind the exact automatic response.");
    await this.publish(id, { kind: "admitted", attemptId });
    return this.result(id, attemptId);
  }
  /** Explicit recovery only: replay a persisted answer or mark an orphan unknown; never call a provider. */
  async recover(id: string): Promise<V4AutomaticResult> {
    if (this.live.has(id)) throw new Error("An automatic request still has a live owner. Pause it before recovery.");
    const session = await this.session(id), record = await this.store.read(id);
    const receipt = record.receipts.find(item => item.attemptId === session.activeAttemptId)
      ?? [...record.receipts].reverse().find(item => item.status === "dispatching" || item.status === "response_recorded");
    if (!receipt) return this.result(id);
    if (receipt.status === "dispatching") {
      await this.fail(id, { id: receipt.attemptId, startedAt: receipt.startedAt }, "outcome_unknown",
        "Explicit restart recovery: the old provider request may have executed. Its reservation is retained and the same attempt will never be resent.", true);
      return this.result(id, receipt.attemptId);
    }
    return receipt.status === "response_recorded" ? this.admit(id, receipt.attemptId) : this.result(id, receipt.attemptId);
  }
  /** Cancel transport before calling the scientific controller's pause/stop action. */
  async cancel(id: string): Promise<V4AutomaticSnapshot> {
    this.cancelled.add(id);
    this.live.get(id)?.abort.abort();
    const record = await this.store.read(id);
    if (record.binding?.enabled) await this.publish(id, { kind: "enabled", enabled: false });
    return this.read(id);
  }
}
