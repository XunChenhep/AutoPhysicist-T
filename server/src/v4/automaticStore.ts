import { constants, promises as fs } from "node:fs";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { requireSafeSessionId } from "../services/sessionIdentity.js";
import { V4StoreConflictError, V4StoreIntegrityError } from "./sessionStore.js";
import { automaticDigest, type V4AutomaticModel, type V4AutomaticUsage, type V4AutomaticWireResponse } from "./automaticTransport.js";
import { MODEL_CAPACITY_HTTP_JSON_BYTES } from "../../../shared/model-capacity.mjs";
import { DEFAULT_OPERATION_TIMEOUT_MS, NODE_TIMER_MAX_MS, OPERATION_TIMEOUT_POLICY_ID } from "../../../shared/workflow-timeouts.mjs";
import { automaticEffectiveDeadline, type V4AutomaticRequestExtension } from "./automaticRequestDeadline.js";

export interface V4AutomaticBinding {
  model: V4AutomaticModel;
  enabled: boolean;
  boundSessionRevision: number;
  boundAt: number;
}
export interface V4AutomaticReceipt {
  attemptId: string;
  inputFingerprint: string;
  promptSha256: string;
  preparedInputSha256: string;
  model: V4AutomaticModel;
  ownerId: string;
  startedAt: number;
  /** Immutable initial transport deadline. Explicit grants are separately recorded, never overwritten here. */
  deadlineAt: number;
  /** Absent on legacy receipts; new claims record the configured HTTP timeout without changing manual attempt history. */
  requestTimeoutMs?: number;
  /** New dispatch policy only. Absent legacy claims retain their exact persisted deadlines. */
  operationTimeoutPolicyId?: typeof OPERATION_TIMEOUT_POLICY_ID;
  requestExtensions?: V4AutomaticRequestExtension[];
  /** Unapplied/interrupted operations are retained but never contribute to the effective deadline. */
  requestExtensionAttempts?: Array<V4AutomaticRequestExtension & { status: "requested" | "applied" | "interrupted"; error?: string }>;
  /** Present only when the bundled human relay received the bounded ceiling on this original dispatch. */
  relayWaitCeilingAt?: number;
  status: "dispatching" | "response_recorded" | "admitted" | "failed" | "outcome_unknown";
  wire: V4AutomaticWireResponse | null;
  responseSha256: string | null;
  usage: V4AutomaticUsage;
  finishReason: string | null;
  completedAt: number | null;
  error: string | null;
  retryable: boolean;
  receiptSha256: string;
}
export interface V4AutomaticRecord {
  schemaVersion: "v4-automatic-transport-v1";
  sessionId: string;
  revision: number;
  sha256: string | null;
  binding: V4AutomaticBinding | null;
  receipts: V4AutomaticReceipt[];
  /** Exact history is separate from the frozen scientific protocol and manual-provider declaration. */
  bindingHistory: V4AutomaticBinding[];
}
export type V4AutomaticEvent =
  | { kind: "bind"; binding: V4AutomaticBinding }
  | { kind: "enabled"; enabled: boolean }
  | { kind: "claim"; receipt: Omit<V4AutomaticReceipt, "receiptSha256"> }
  | { kind: "request_extension_requested"; attemptId: string; extension: V4AutomaticRequestExtension }
  | { kind: "request_extension_applied"; attemptId: string; requestId: string; appliedAt: number }
  | { kind: "request_extension_interrupted"; attemptId: string; requestId: string; error: string }
  | { kind: "response"; attemptId: string; wire: V4AutomaticWireResponse; completedAt: number }
  | { kind: "usage"; attemptId: string; usage: V4AutomaticUsage }
  | { kind: "decoded"; attemptId: string; responseSha256: string; usage: V4AutomaticUsage; finishReason: string | null }
  | { kind: "admitted"; attemptId: string }
  | { kind: "failed" | "outcome_unknown"; attemptId: string; error: string; retryable: boolean; completedAt: number };
interface JournalRecord {
  schemaVersion: "v4-automatic-transport-event-v1";
  revision: number;
  previousSha256: string | null;
  event: V4AutomaticEvent;
  sha256: string;
}
const MAX_EVENTS = 2000;
const MAX_EVENT_BYTES = MODEL_CAPACITY_HTTP_JSON_BYTES * 6 + 64 * 1024;
function missing(error: unknown): boolean { return (error as NodeJS.ErrnoException)?.code === "ENOENT"; }
function samePath(a: string, b: string): boolean {
  return process.platform === "win32" ? path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase() : path.resolve(a) === path.resolve(b);
}
function sessionId(value: string): string {
  const id = requireSafeSessionId(value);
  if (!/^v4-[A-Za-z0-9]/.test(id)) throw new Error("Automatic transport requires a safe v4 session identity.");
  return id;
}
async function checkedDirectory(directory: string, create: boolean): Promise<boolean> {
  const resolved = path.resolve(directory), root = path.parse(resolved).root;
  let current = root;
  for (const segment of resolved.slice(root.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, segment);
    let info;
    try { info = await fs.lstat(current); }
    catch (error) {
      if (!missing(error)) throw error;
      if (!create) return false;
      try { await fs.mkdir(current); } catch (mkdirError) { if ((mkdirError as NodeJS.ErrnoException)?.code !== "EEXIST") throw mkdirError; }
      info = await fs.lstat(current);
    }
    if (!info.isDirectory() || info.isSymbolicLink() || !samePath(await fs.realpath(current), current))
      throw new V4StoreIntegrityError("Automatic transport journal has an unsafe directory component.");
  }
  return true;
}
async function boundedRecord(filename: string): Promise<JournalRecord> {
  const before = await fs.lstat(filename);
  if (!before.isFile() || before.isSymbolicLink() || before.size > MAX_EVENT_BYTES || !samePath(await fs.realpath(filename), filename))
    throw new V4StoreIntegrityError("Automatic transport event is unsafe or exceeds its bounded size.");
  const handle = await fs.open(filename, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const opened = await handle.stat();
    if (!opened.isFile() || before.dev !== opened.dev || before.ino !== opened.ino || before.size !== opened.size)
      throw new V4StoreIntegrityError("Automatic transport event changed while opening.");
    const bytes = Buffer.alloc(opened.size);
    let offset = 0;
    while (offset < bytes.length) {
      const chunk = await handle.read(bytes, offset, bytes.length - offset, offset);
      if (!chunk.bytesRead) throw new V4StoreIntegrityError("Automatic transport event was truncated while reading.");
      offset += chunk.bytesRead;
    }
    if ((await handle.stat()).size !== before.size) throw new V4StoreIntegrityError("Automatic transport event changed while reading.");
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as JournalRecord;
  } finally { await handle.close(); }
}
function apply(state: V4AutomaticRecord, event: V4AutomaticEvent, sha256: string): void {
  if (!event || typeof event !== "object") throw new V4StoreIntegrityError("Invalid automatic transport event.");
  if (event.kind === "bind") {
    if (!event.binding || typeof event.binding.enabled !== "boolean" || !Number.isSafeInteger(event.binding.boundSessionRevision)
      || event.binding.boundSessionRevision < 0 || !Number.isSafeInteger(event.binding.boundAt) || event.binding.boundAt < 0
      || !event.binding.model || typeof event.binding.model.id !== "string") throw new V4StoreIntegrityError("Invalid automatic model binding.");
    state.binding = structuredClone(event.binding);
    state.bindingHistory.push(structuredClone(event.binding));
    return;
  }
  if (event.kind === "enabled") {
    if (!state.binding || typeof event.enabled !== "boolean") throw new V4StoreIntegrityError("Cannot change an absent automatic binding.");
    state.binding.enabled = event.enabled;
    return;
  }
  if (event.kind === "claim") {
    const receipt = event.receipt;
    if (!state.binding?.enabled || !receipt || typeof receipt.attemptId !== "string" || !receipt.attemptId
      || state.receipts.some(item => item.attemptId === receipt.attemptId) || receipt.status !== "dispatching"
      || receipt.wire !== null || receipt.responseSha256 !== null || receipt.completedAt !== null
      || !/^[a-f0-9]{64}$/.test(receipt.inputFingerprint) || !/^[a-f0-9]{64}$/.test(receipt.promptSha256)
      || !/^[a-f0-9]{64}$/.test(receipt.preparedInputSha256)
      || !Number.isSafeInteger(receipt.startedAt) || !Number.isSafeInteger(receipt.deadlineAt) || receipt.deadlineAt <= receipt.startedAt
      || receipt.requestTimeoutMs !== undefined && (!Number.isSafeInteger(receipt.requestTimeoutMs) || receipt.requestTimeoutMs <= 0
        || receipt.requestTimeoutMs > NODE_TIMER_MAX_MS || receipt.deadlineAt - receipt.startedAt > receipt.requestTimeoutMs)
      || receipt.operationTimeoutPolicyId !== undefined && (receipt.operationTimeoutPolicyId !== OPERATION_TIMEOUT_POLICY_ID
        || receipt.requestTimeoutMs === undefined || receipt.requestTimeoutMs > DEFAULT_OPERATION_TIMEOUT_MS)
      || receipt.requestExtensions !== undefined || receipt.requestExtensionAttempts !== undefined
      || receipt.relayWaitCeilingAt !== undefined && (!Number.isSafeInteger(receipt.relayWaitCeilingAt) || receipt.relayWaitCeilingAt < receipt.deadlineAt
        || receipt.relayWaitCeilingAt - receipt.startedAt > NODE_TIMER_MAX_MS)
      || automaticDigest(receipt.model) !== automaticDigest(state.binding.model)) throw new V4StoreIntegrityError("Invalid or duplicate automatic dispatch claim.");
    state.receipts.push({ ...structuredClone(receipt), receiptSha256: sha256 });
    return;
  }
  const receipt = "attemptId" in event ? state.receipts.find(item => item.attemptId === event.attemptId) : undefined;
  if (!receipt) throw new V4StoreIntegrityError("Automatic response has no exact persisted dispatch claim.");
  if (event.kind === "request_extension_requested") {
    const extension = event.extension, previous = receipt.requestExtensions?.at(-1);
    if (receipt.status !== "dispatching" || receipt.wire !== null || receipt.completedAt !== null || !extension
      || Object.keys(extension).sort().join() !== ["requestId", "payloadSha256", "recordedAt", "previousDeadlineAt", "effectiveDeadlineAt", "requestedAdditionalMs", "addedMs", "hardDeadlineAt"].sort().join()
      || typeof extension.requestId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/.test(extension.requestId)
      || !/^[a-f0-9]{64}$/.test(extension.payloadSha256)
      || state.receipts.some(item => item.requestExtensionAttempts?.some(value => value.requestId === extension.requestId))
      || receipt.requestExtensionAttempts?.some(item => item.status === "requested")
      || [extension.recordedAt, extension.previousDeadlineAt, extension.effectiveDeadlineAt, extension.requestedAdditionalMs, extension.addedMs, extension.hardDeadlineAt].some(value => !Number.isSafeInteger(value))
      || extension.recordedAt < (previous?.recordedAt ?? receipt.startedAt) || extension.recordedAt >= extension.previousDeadlineAt
      || extension.previousDeadlineAt !== automaticEffectiveDeadline(receipt) || ![1_800_000, 3_600_000].includes(extension.requestedAdditionalMs)
      || extension.addedMs <= 0 || extension.addedMs !== extension.effectiveDeadlineAt - extension.previousDeadlineAt
      || extension.addedMs > extension.requestedAdditionalMs || extension.effectiveDeadlineAt > extension.hardDeadlineAt
      || extension.hardDeadlineAt > receipt.startedAt + NODE_TIMER_MAX_MS
      || previous && extension.hardDeadlineAt > previous.hardDeadlineAt
      || receipt.relayWaitCeilingAt !== undefined && extension.effectiveDeadlineAt > receipt.relayWaitCeilingAt)
      throw new V4StoreIntegrityError("Invalid, duplicate, late or unbounded explicit request extension.");
    (receipt.requestExtensionAttempts ??= []).push({ ...structuredClone(extension), status: "requested" });
  } else if (event.kind === "request_extension_applied" || event.kind === "request_extension_interrupted") {
    const pending = receipt.requestExtensionAttempts?.find(item => item.requestId === event.requestId);
    if (!pending || pending.status !== "requested") throw new V4StoreIntegrityError("An extension completion requires its exact unapplied request receipt.");
    if (event.kind === "request_extension_applied") {
      if (!state.binding?.enabled || !["dispatching", "response_recorded"].includes(receipt.status)
        || !Number.isSafeInteger(event.appliedAt) || event.appliedAt < pending.recordedAt || event.appliedAt >= pending.previousDeadlineAt
        || automaticEffectiveDeadline(receipt) !== pending.previousDeadlineAt)
        throw new V4StoreIntegrityError("A cancelled, late or superseded extension cannot become an effective time grant.");
      const { status: _status, error: _error, ...extension } = pending; void _status; void _error;
      (receipt.requestExtensions ??= []).push(extension); pending.status = "applied";
    } else {
      if (typeof event.error !== "string" || !event.error || event.error.length > 1000) throw new V4StoreIntegrityError("Interrupted extension requires a bounded reason.");
      pending.status = "interrupted"; pending.error = event.error;
    }
  } else if (event.kind === "response") {
    if (receipt.wire !== null || !["dispatching", "outcome_unknown"].includes(receipt.status)
      || !event.wire || typeof event.wire.responseText !== "string" || Buffer.byteLength(event.wire.responseText) > MODEL_CAPACITY_HTTP_JSON_BYTES * 3
      || !Number.isSafeInteger(event.completedAt) || event.completedAt < receipt.startedAt)
      throw new V4StoreIntegrityError("Invalid or duplicate automatic raw response receipt.");
    receipt.wire = structuredClone(event.wire);
    receipt.completedAt = event.completedAt;
    if (receipt.status === "dispatching") receipt.status = "response_recorded";
  } else if (event.kind === "usage") {
    if (!receipt.wire || !event.usage || !["unknown", "provider_reported"].includes(event.usage.status)
      || event.usage.cost !== null || [event.usage.inputTokens, event.usage.outputTokens].some(value => value !== null && (!Number.isSafeInteger(value) || value < 0)))
      throw new V4StoreIntegrityError("Usage requires a persisted raw response and nullable provider-reported token counts.");
    receipt.usage = structuredClone(event.usage);
  } else if (event.kind === "decoded") {
    if (!receipt.wire || receipt.status !== "response_recorded" || receipt.responseSha256 !== null
      || !/^[a-f0-9]{64}$/.test(event.responseSha256)) throw new V4StoreIntegrityError("Decoded automatic response is not bound to one raw receipt.");
    receipt.responseSha256 = event.responseSha256; receipt.usage = structuredClone(event.usage); receipt.finishReason = event.finishReason;
  } else if (event.kind === "admitted") {
    if (receipt.status !== "response_recorded" || !receipt.responseSha256) throw new V4StoreIntegrityError("Only a recorded response may be admitted.");
    receipt.status = "admitted";
  } else if (event.kind === "failed" || event.kind === "outcome_unknown") {
    if (receipt.status === "admitted" || receipt.status === "failed" || typeof event.error !== "string" || event.error.length > 2000
      || !Number.isSafeInteger(event.completedAt) || event.completedAt < receipt.startedAt || typeof event.retryable !== "boolean")
      throw new V4StoreIntegrityError("Invalid automatic transport failure transition.");
    receipt.status = event.kind; receipt.error = event.error; receipt.retryable = event.retryable; receipt.completedAt = event.completedAt;
  } else throw new V4StoreIntegrityError("Unknown automatic transport event; no migration is inferred.");
  receipt.receiptSha256 = sha256;
}

/** Independent immutable audit, not a replacement scientific session or a permission to dispatch. */
export class V4AutomaticStore {
  readonly rootPath: string;
  constructor(rootPath: string) {
    if (typeof rootPath !== "string" || !rootPath.trim()) throw new Error("An explicit automatic transport receipt root is required.");
    this.rootPath = path.resolve(rootPath);
  }
  async read(id: string): Promise<V4AutomaticRecord> {
    const directory = path.join(this.rootPath, sessionId(id));
    const state: V4AutomaticRecord = { schemaVersion: "v4-automatic-transport-v1", sessionId: id, revision: 0, sha256: null,
      binding: null, receipts: [], bindingHistory: [] };
    if (!await checkedDirectory(directory, false)) return state;
    const names = (await fs.readdir(directory)).filter(name => !name.startsWith(".pending-"));
    if (names.length > MAX_EVENTS || names.some(name => !/^event-[1-9][0-9]*\.json$/.test(name)))
      throw new V4StoreIntegrityError("Automatic transport journal has unexpected entries or too many events.");
    names.sort((a, b) => Number(a.slice(6, -5)) - Number(b.slice(6, -5)));
    for (const [index, name] of names.entries()) {
      if (name !== `event-${index + 1}.json`) throw new V4StoreIntegrityError("Automatic transport journal has a revision gap.");
      await checkedDirectory(directory, false);
      let record;
      try { record = await boundedRecord(path.join(directory, name)); }
      catch (error) { if (error instanceof V4StoreIntegrityError) throw error; throw new V4StoreIntegrityError("Automatic transport journal could not be decoded."); }
      const unsigned = { schemaVersion: record.schemaVersion, revision: record.revision, previousSha256: record.previousSha256, event: record.event };
      if (record.schemaVersion !== "v4-automatic-transport-event-v1" || record.revision !== index + 1
        || record.previousSha256 !== state.sha256 || record.sha256 !== automaticDigest(unsigned))
        throw new V4StoreIntegrityError("Automatic transport event failed its hash-chain or version binding.");
      apply(state, record.event, record.sha256); state.sha256 = record.sha256; state.revision = record.revision;
    }
    return state;
  }
  async append(id: string, expectedRevision: number, event: V4AutomaticEvent): Promise<V4AutomaticRecord> {
    const current = await this.read(id);
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision !== current.revision) throw new V4StoreConflictError("Automatic transport changed; refresh before the next action.");
    if (current.revision >= MAX_EVENTS) throw new V4StoreConflictError("Automatic transport receipt allowance is exhausted; no request was sent.");
    const unsigned = { schemaVersion: "v4-automatic-transport-event-v1" as const, revision: current.revision + 1, previousSha256: current.sha256, event };
    const record: JournalRecord = { ...unsigned, sha256: automaticDigest(unsigned) };
    apply(structuredClone(current), event, record.sha256);
    const bytes = Buffer.from(JSON.stringify(record));
    if (bytes.byteLength > MAX_EVENT_BYTES) throw new V4StoreIntegrityError("Automatic transport receipt exceeds its complete event envelope.");
    const directory = path.join(this.rootPath, sessionId(id));
    await checkedDirectory(directory, true);
    const pending = path.join(directory, `.pending-${randomUUID()}.json`);
    const final = path.join(directory, `event-${record.revision}.json`);
    const handle = await fs.open(pending, "wx", 0o600);
    try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); }
    try {
      await checkedDirectory(directory, false);
      // Atomic no-overwrite publication arbitrates concurrent runtime owners before any network call.
      try { await fs.link(pending, final); }
      catch (error) { if ((error as NodeJS.ErrnoException)?.code === "EEXIST") throw new V4StoreConflictError("Another action owns this automatic transport revision."); throw error; }
    } finally { await fs.unlink(pending).catch(() => undefined); }
    return this.read(id);
  }
}
