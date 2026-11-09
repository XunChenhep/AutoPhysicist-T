// Model calls and hand-over of the service layer (implementation plan M5 items 1-2): the M3 transport
// wired to the model registry (credentials through the loadModelsForRuntime interface, the local-relay
// key rule kept by the transport), a visible and extendable deadline for each API call, the request
// package export and the manual answer import, with the manual channel used whenever the task selected
// no model, and the mapping of chat input onto operations.
//
// The deadline: every API call gets the runtime call time limit (callTimeoutMs, 30 min by default); the
// user can extend a running call by 30 minutes or an hour, any number of times, and each extension is
// recorded. When the deadline passes, the call is aborted and its outcome is unknown (never sent
// again), exactly like the transport's own time limit, which is therefore set out of the way.
// service/timers/<callId>.json keeps the start, deadline and extensions so that the interface can show
// the timer after a reload.
import { MODEL_CAPACITY_HTTP_JSON_BYTES, MODEL_CAPACITY_REQUEST_BYTES, MODEL_CAPACITY_RESPONSE_BYTES } from "../../../../shared/model-capacity.mjs";
import { lightweightChatCommand, workspaceRedoNote } from "../../../../shared/workspace-chat-command.mjs";
import type { ModelConfig } from "../../types.js";
import { exportRequestPackage, type RequestPackage } from "../requestExport.js";
import { RUNTIME_DEFAULTS } from "../runtimeDefaults.js";
import { CALL_ID_PATTERN } from "../state.js";
import { FileRunStore, type StoreOptions } from "../store.js";
import { LightweightTransport, type RuntimeModelSource } from "../transport.js";
import { OutcomeUnknownError, type LightweightProvider, type ProviderAnswer, type ProviderRequest } from "../types.js";
import { TIMERS_DIRECTORY } from "./tasks.js";

/** Extensions offered for a running call, in seconds (the existing +30m and +1h controls). */
export const CALL_EXTENSIONS_SECONDS = [1800, 3600] as const;
/** The largest delay a Node timer accepts; the transport's own time limit is set to it (the service keeps the deadline). */
const TIMER_MAX_MS = 2_147_483_647;

export interface CallTimer {
  schemaVersion: 1;
  callId: string;
  startedAt: string;
  deadlineAt: string;
  timeoutMs: number;
  extensions: { at: string; additionalSeconds: number }[];
  endedAt: string | null;
  /** How the call ended from the timer's point of view; process_stopped: the process stopped while it was in flight (closed by the next startup scan). */
  ended: "answered" | "failed" | "deadline" | "process_stopped" | null;
}

interface RunningCall { record: CallTimer; store: FileRunStore; timer: NodeJS.Timeout; controller: AbortController }

/** The limits in effect for the API calls of a channel (ModelChannel.limits; the task view's limits, M12a part B2). */
export interface ChannelLimits {
  outputTokens: { sent: boolean; value: number | null; note: string };
  transportGuard: { requestBytes: number; httpJsonBytes: number; responseBytes: number };
  callDeadlineMs: number;
  /** Present when the service has no model registry (every call uses the manual channel, so no API call is subject to these limits). */
  note?: string;
}

export interface ModelChannelOptions {
  /** The runtime model registry (storage.loadModelsForRuntime); without one every task uses the manual channel. */
  models?: RuntimeModelSource | readonly ModelConfig[];
  fetch?: typeof fetch;
  env?: NodeJS.ProcessEnv;
  callTimeoutMs?: number;
  clock?: () => Date;
  store?: StoreOptions;
  /** Transport byte guards (tests). */
  limits?: { requestBytes?: number; httpJsonBytes?: number; responseBytes?: number };
}

export class ModelChannel {
  private readonly transport: LightweightTransport | null;
  private readonly running = new Map<string, RunningCall>();
  /** The last timer-record write asked for of each call in flight (writeTimer); settled, it is removed. */
  private readonly timerWrites = new Map<string, Promise<void>>();
  private readonly timeoutMs: number;

  constructor(private readonly options: ModelChannelOptions = {}) {
    this.transport = options.models ? new LightweightTransport({ models: options.models, fetch: options.fetch, env: options.env, callTimeoutMs: TIMER_MAX_MS, limits: options.limits }) : null;
    this.timeoutMs = options.callTimeoutMs ?? RUNTIME_DEFAULTS.callTimeoutMs;
  }

  private now(): Date { return this.options.clock?.() ?? new Date(); }
  private key(taskRoot: string, callId: string) { return `${taskRoot}\u0000${callId}`; }
  private timerPath(callId: string) { return `${TIMERS_DIRECTORY}/${callId}.json`; }

  /**
   * Writes a call's timer record once the writes of that record asked for before it have ended, whatever their outcome
   * (post-M8 sweep review, M7-13). A task file write is reported failed when, between its rename and the check after it,
   * another write of other bytes replaced the file at the path (store.ts writeText); the call's start and end and its
   * extensions write the one record, so they never overlap: an extension that the end of its call overtakes is then
   * refused as designed (below), instead of failing as a storage error. The record is copied when the write is asked for.
   */
  private writeTimer(key: string, store: FileRunStore, record: CallTimer): Promise<void> {
    const snapshot = structuredClone(record);
    const write = (this.timerWrites.get(key) ?? Promise.resolve()).then(() => store.writeJson(this.timerPath(snapshot.callId), snapshot));
    const settled = write.catch(() => undefined);
    this.timerWrites.set(key, settled);
    void settled.then(() => { if (this.timerWrites.get(key) === settled) this.timerWrites.delete(key); });
    return write;
  }

  /** The provider of a task for its selected model; undefined when the service has no model registry (manual channel). */
  providerFor(taskRoot: string, modelId: string | null): LightweightProvider | undefined {
    if (!this.transport || modelId === null) return undefined;
    return { send: request => this.send(taskRoot, request) };
  }

  private async send(taskRoot: string, request: ProviderRequest): Promise<ProviderAnswer> {
    const transport = this.transport!;
    const store = new FileRunStore(taskRoot, this.options.store);
    const started = this.now();
    const record: CallTimer = { schemaVersion: 1, callId: request.callId, startedAt: started.toISOString(), deadlineAt: new Date(started.getTime() + this.timeoutMs).toISOString(),
      timeoutMs: this.timeoutMs, extensions: [], endedAt: null, ended: null };
    const controller = new AbortController();
    const key = this.key(taskRoot, request.callId);
    const running: RunningCall = { record, store, controller, timer: this.schedule(key, record, controller) };
    this.running.set(key, running);
    // The timer record is operational information for the interface; failing to write it never stops the call.
    await this.writeTimer(key, store, record).catch(() => undefined);
    let ended: CallTimer["ended"] = "failed";
    try {
      const answer = await transport.send({ ...request, signal: AbortSignal.any([request.signal, controller.signal]) });
      ended = "answered";
      return answer;
    } catch (error) {
      if (controller.signal.aborted && !request.signal.aborted) {
        ended = "deadline";
        const message = `The call reached its deadline (${record.deadlineAt}, time limit ${Math.round(this.timeoutMs / 1000)} s${record.extensions.length ? ` with ${record.extensions.length} extension(s)` : ""}); its outcome is unknown and it is not sent again.`;
        // Text already received travels with the error, so the engine keeps it beside the call.
        if (error instanceof OutcomeUnknownError) throw new OutcomeUnknownError(message, error.receivedText, { cause: error });
        throw new Error(message, { cause: error });
      }
      throw error;
    } finally {
      clearTimeout(running.timer);
      this.running.delete(key);
      record.endedAt = this.now().toISOString();
      record.ended = ended;
      await this.writeTimer(key, store, record).catch(() => undefined);
    }
  }

  private schedule(key: string, record: CallTimer, controller: AbortController): NodeJS.Timeout {
    const delay = Math.min(TIMER_MAX_MS, Math.max(0, Date.parse(record.deadlineAt) - this.now().getTime()));
    return setTimeout(() => { if (this.running.get(key)?.record === record) controller.abort(new Error("The call reached its deadline.")); }, delay);
  }

  /** Whether a call of the task is in flight in this process. */
  isRunning(taskRoot: string, callId: string): boolean { return this.running.has(this.key(taskRoot, callId)); }

  /**
   * M12a part B2 (charter 9.1, decision D23; read-only): the limits in effect for every API call this channel sends, shown apart from
   * the task's budget. outputTokens: the output setting sent with a request (the transport sends none unless one is configured, and the
   * provider's default then applies). transportGuard: the transport's byte guards in bytes, never tokens (the request body it sends is at
   * most the smaller of requestBytes and httpJsonBytes; an answer at most responseBytes). callDeadlineMs: the deadline of each call
   * before any +30m or +1h extension.
   */
  limits(): ChannelLimits {
    const outputTokens = RUNTIME_DEFAULTS.maxOutputTokens;
    const guard = this.options.limits ?? {};
    return {
      outputTokens: { sent: outputTokens !== null, value: outputTokens,
        note: outputTokens === null ? "No output token setting is sent with a request: the provider's default output limit applies." : `Each request asks for at most ${outputTokens} output tokens.` },
      transportGuard: { requestBytes: guard.requestBytes ?? MODEL_CAPACITY_REQUEST_BYTES, httpJsonBytes: guard.httpJsonBytes ?? MODEL_CAPACITY_HTTP_JSON_BYTES,
        responseBytes: guard.responseBytes ?? MODEL_CAPACITY_RESPONSE_BYTES },
      callDeadlineMs: this.timeoutMs,
      ...(this.transport ? {} : { note: "This service has no model registry: every call uses the manual channel, so no API call is subject to these limits." }),
    };
  }

  /**
   * Extends the deadline of a call in flight by 30 minutes or an hour; nothing is sent again. Returns
   * the updated timer, or a problem (no such call in flight, or an unsupported extension).
   */
  async extend(taskRoot: string, callId: unknown, additionalSeconds: unknown): Promise<CallTimer | { location: string; value: string; acceptable: string }> {
    if (!(CALL_EXTENSIONS_SECONDS as readonly unknown[]).includes(additionalSeconds))
      return { location: "extend: additionalSeconds", value: JSON.stringify(additionalSeconds) ?? "(missing)", acceptable: "1800 or 3600" };
    const running = typeof callId === "string" && CALL_ID_PATTERN.test(callId) ? this.running.get(this.key(taskRoot, callId)) : undefined;
    if (!running) return { location: "extend: callId", value: JSON.stringify(callId) ?? "(missing)", acceptable: "the callId of a model call that is running now" };
    const { record } = running;
    const now = this.now();
    // The extension is recorded first and takes effect only once it is saved: when the timer record
    // cannot be written, the deadline stays as it was and the answer says the operation failed.
    const deadlineAt = new Date(Math.max(Date.parse(record.deadlineAt), now.getTime()) + (additionalSeconds as number) * 1000).toISOString();
    const extensions = [...record.extensions, { at: now.toISOString(), additionalSeconds: additionalSeconds as number }];
    const key = this.key(taskRoot, record.callId);
    await this.writeTimer(key, running.store, { ...record, deadlineAt, extensions });
    if (this.running.get(key) !== running) {
      // The call ended while the extension was being saved: its final record is written again and the extension is refused.
      await this.writeTimer(key, running.store, record).catch(() => undefined);
      return { location: "extend: callId", value: JSON.stringify(callId) ?? "(missing)", acceptable: "the callId of a model call that is running now (this call ended while the extension was being saved)" };
    }
    record.deadlineAt = deadlineAt;
    record.extensions = extensions;
    clearTimeout(running.timer);
    running.timer = this.schedule(key, record, running.controller);
    return structuredClone(record);
  }

  /** Clears the deadline timers (the calls themselves end with the process). */
  dispose(): void { for (const running of this.running.values()) clearTimeout(running.timer); }
}

/** The request package of a call as JSON: the three files, their exact bytes as text and their sha256 (pure read). */
export async function requestPackageJson(taskRoot: string, callId: string): Promise<{ taskId: string; callId: string; files: { name: string; path: string; bytes: number; sha256: string; text: string }[] }> {
  const pkg: RequestPackage = await exportRequestPackage(taskRoot, callId);
  return { taskId: pkg.taskId, callId: pkg.callId, files: pkg.files.map(file => ({ name: file.name, path: file.path, bytes: file.bytes.length, sha256: file.sha256, text: file.bytes.toString("utf8") })) };
}

/**
 * The meaning of a chat turn (plan M5 table; interface adaptation UI-19): an exact operational command
 * (continue, resume or recover, pause, stop) drives the run; a manual answer, given with the callId of
 * the waiting call (in the body, or as a JSON object {callId, text} in the content), is imported for that
 * call only; any other text is not sent to a model and not added to the user goal: the answer is an
 * inline hint (the owner's default decision of plan 7 item 4 (2)).
 */
export type ChatTurn =
  | { kind: "command"; command: "continue" | "resume" | "pause" | "stop" }
  | { kind: "redo"; note: string | null }
  | { kind: "manual_answer"; callId: string; text: string; declaredAuthorKind?: string }
  | { kind: "hint" };

export function chatTurn(input: { content?: unknown; callId?: unknown; declaredAuthorKind?: unknown }): ChatTurn {
  const content = typeof input.content === "string" ? input.content : "";
  const command = lightweightChatCommand(content);
  if (command === "redo" && !(typeof input.callId === "string" && input.callId.trim())) return { kind: "redo", note: workspaceRedoNote(content) };
  if (command === "continue" || command === "pause" || command === "stop") return { kind: "command", command };
  if (command === "resume" || command === "recover") return { kind: "command", command: "resume" };
  const declared = typeof input.declaredAuthorKind === "string" && input.declaredAuthorKind.trim() ? { declaredAuthorKind: input.declaredAuthorKind.trim() } : {};
  if (typeof input.callId === "string" && input.callId.trim() && content.length) return { kind: "manual_answer", callId: input.callId.trim(), text: content, ...declared };
  const trimmed = content.trim();
  if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      const text = [parsed.text, parsed.answer, parsed.content].find(value => typeof value === "string") as string | undefined;
      if (parsed && typeof parsed === "object" && typeof parsed.callId === "string" && text !== undefined)
        return { kind: "manual_answer", callId: parsed.callId, text, ...(typeof parsed.declaredAuthorKind === "string" ? { declaredAuthorKind: parsed.declaredAuthorKind } : declared) };
    } catch { /* not a manual answer object: the text is free text */ }
  }
  return { kind: "hint" };
}

export const FREE_TEXT_HINT = "This text was not sent to a model and was not added to the user goal record. Type 1 (or continue) to run one stage, or 2 followed by optional revision instructions to archive and rerun the last delivered stage. "
  + "Pause, stop and resume control the run. To import a manual answer, send it with the callId of the waiting request.";
