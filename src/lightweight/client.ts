// Browser client of the lightweight flow's routes (/api/v4/lightweight; file-handoff.md section 22;
// implementation plan M6 items 1 and 3). Every write carries the page's release identity
// (withReleaseIdentity), so the backend's write-release guard sees it. GETs are pure reads.
// Views are kept per task in order: a read counts from when it was sent, so the answer to an earlier read
// never replaces the view of a later one; a write's answer counts from when it arrived, because the backend
// applied the write before answering, and a read sent while the write was on its way may have been served
// before it (M6 review: its older view no longer replaces the write's). The run records (events.jsonl,
// activity.jsonl) are read from the line counts this page holds on, so a poll carries only what was
// appended since. A frontend/backend incompatibility (the guard's 409, or the release
// handshake) is shown on the task as a technical pause of cause identity_mismatch with the exits
// "Refresh page" and "Retry after restarting the matching backend", and is recorded in the task's
// run/events.jsonl (technical_condition) by the next write the backend accepts, even after a reload.
import { FRONTEND_RELEASE_CONTRACT } from "../../shared/release-contract.generated.mjs";
import { withReleaseIdentity } from "../releaseRequest";
import {
  isLightweightTaskId, projectLightweightSession, projectLightweightSummary, releaseMismatchDetail,
  type LightweightReleaseMismatchDisplay, type LightweightSession, type LightweightSummary,
} from "./projection";
import {
  LIGHTWEIGHT_API,
  type LightweightActivityRecord, type LightweightAuthorProfile, type LightweightAuthorSnapshot, type LightweightCallRecord, type LightweightEventRecord, type LightweightEvents,
  type LightweightEventsDelta, type LightweightEventsRange, type LightweightPauseExitId,
  type LightweightRegisteredFile, type LightweightRejection, type LightweightReleaseMismatchInput, type LightweightRequestPackage,
  type LightweightLinkPreview, type LightweightStagePresentation, type LightweightTaskSummary, type LightweightTaskView,
} from "./types";

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;
/** The part of Web Storage the client uses (localStorage in the page; injected in tests). */
export type LightweightStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** An answer of the lightweight backend that is not a success: the message is the backend's own text. */
export class LightweightRequestError extends Error {
  readonly status: number;
  readonly body: unknown;
  readonly rejection: LightweightRejection | null;
  /** The task as it is after the refusal, when the answer carried its view. */
  readonly session: LightweightSession | null;
  constructor(status: number, message: string, body: unknown, session: LightweightSession | null = null) {
    super(message);
    this.name = "LightweightRequestError";
    this.status = status;
    this.body = body;
    this.rejection = record(body) && record(body.rejection) ? body.rejection as unknown as LightweightRejection : null;
    this.session = session;
  }
}

/** The write-release guard refused a write: this page and the backend are different releases (identity_mismatch). */
export class LightweightReleaseMismatchError extends LightweightRequestError {
  readonly mismatch: LightweightReleaseMismatchDisplay;
  constructor(status: number, body: unknown, mismatch: LightweightReleaseMismatchDisplay, session: LightweightSession | null) {
    super(status, mismatch.message, body, session);
    this.name = "LightweightReleaseMismatchError";
    this.mismatch = mismatch;
  }
}

/**
 * Free text in the composer (UI-19): nothing was sent to a model and nothing was written. It is thrown, not
 * returned, so a caller that does not know it keeps the text in the composer and shows the hint.
 */
export class LightweightInlineHint extends Error {
  readonly hint: string;
  readonly waitingCallId: string | null;
  readonly session: LightweightSession;
  constructor(hint: string, waitingCallId: string | null, session: LightweightSession) {
    super(hint);
    this.name = "LightweightInlineHint";
    this.hint = hint;
    this.waitingCallId = waitingCallId;
    this.session = session;
  }
}

const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const isView = (value: unknown): value is LightweightTaskView => record(value) && value.schemaVersion === 1 && record(value.task) && record(value.engine);
const isEvents = (value: unknown): value is LightweightEvents => record(value) && Array.isArray(value.events) && Array.isArray(value.activity);
const isRange = (value: unknown): value is LightweightEventsRange => record(value) && [value.from, value.to, value.unreadableLines].every(item => Number.isSafeInteger(item) && (item as number) >= 0)
  && (value.from as number) <= (value.to as number) && typeof value.restarted === "boolean";
const isDelta = (value: LightweightEvents): value is LightweightEventsDelta => record((value as Partial<LightweightEventsDelta>).range)
  && isRange((value as LightweightEventsDelta).range.events) && isRange((value as LightweightEventsDelta).range.activity);
const HEX_RELEASE = /^[a-f0-9]{64}$/;
export const RELEASE_MISMATCH_STORAGE_KEY = "autophysicist.lightweight.releaseMismatch.v1";
const STORED_RECORD_LIMIT = 50;
const path = (taskId: string) => {
  if (!isLightweightTaskId(taskId)) throw new Error("A valid lightweight task ID (lw-<uuid>) is required; no request was sent.");
  return `${LIGHTWEIGHT_API}/tasks/${encodeURIComponent(taskId)}`;
};
const json = (method: string, body?: unknown): RequestInit => withReleaseIdentity({ method, ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) });

/** The media type of an upload (the same table as the original draft upload). */
export function uploadMediaType(file: { name: string; type?: string }): string {
  return /\.pdf$/i.test(file.name) ? "application/pdf"
    : /\.(tex|ltx|bib|bbl|bst|sty|cls|cfg|def|clo)$/i.test(file.name) ? "application/x-tex"
      : /\.csv$/i.test(file.name) ? "text/csv" : /\.tsv$/i.test(file.name) ? "text/tab-separated-values"
        : /\.json$/i.test(file.name) ? "application/json" : file.type || "text/plain";
}

async function base64Of(file: Blob): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  return btoa(binary);
}

export interface LightweightClientOptions {
  fetch?: Fetch;
  /** Where refused writes wait to be recorded (default: localStorage when the page has it). */
  storage?: LightweightStorage | null;
  now?: () => Date;
  randomId?: () => string;
  workspacePath?: () => string;
}

/**
 * A run record file as this page holds it: the records of its first `lines` complete lines (null when it was
 * read whole, without line counts), its unreadable lines and, for events.jsonl, the counts by class.
 */
interface Held<T> { records: T[]; lines: number | null; unreadable: number; counts: Record<string, number> }
interface Entry { viewOrder: number; view: LightweightTaskView; eventsOrder: number; events: Held<LightweightEventRecord> | null; activity: Held<LightweightActivityRecord> | null }

/**
 * The next held state of one record file from an answer with line counts, or null when the answer does not
 * continue what the page holds (it is dropped; the next read continues from the held count). An answer that
 * starts where the page's lines end appends; one that starts at the first line and reaches at least as far
 * (or starts over because the file is now shorter) replaces. The files are append-only, so a line's content
 * never changes and the order the answers arrive in does not matter.
 */
function continueHeld<T>(held: Held<T> | null, records: T[], range: LightweightEventsRange, counts: Record<string, number>): Held<T> | null {
  if (held && held.lines !== null && !range.restarted && range.from === held.lines) {
    if (range.to === held.lines) return held;
    const summed = { ...held.counts };
    for (const [key, value] of Object.entries(counts)) summed[key] = (summed[key] ?? 0) + value;
    return { records: [...held.records, ...structuredClone(records)], lines: range.to, unreadable: held.unreadable + range.unreadableLines, counts: summed };
  }
  if (range.from === 0 && (range.restarted || !held || held.lines === null || range.to >= held.lines))
    return { records: structuredClone(records), lines: range.to, unreadable: range.unreadableLines, counts: { ...counts } };
  return null;
}
interface Refused { method: string; url: string; init: RequestInit; lock: "primary" | "interrupt" | null }

/**
 * A chat message that is one arXiv reference and nothing else: a bare identifier (2512.01836, 2512.01836v2,
 * hep-th/9901001), the same after "arXiv:", or an arxiv.org abs, pdf or src address (FP-S02, M7). The original
 * chat fetched the source for such a message, as the note beside Upload Source says; for a lightweight task it is
 * sent as the user's acquire tool request (TeX first, the PDF after 404/410, "not obtained" otherwise). The backend
 * reads the reference (www.arxiv.org as arxiv.org, M7 review) and refuses one that names no paper, such as a malformed
 * identifier; any other text is not a reference. Every host recognised here is one the backend reads (tested in
 * server/tests/lightweight/frontend/pageControls.test.ts). Returns the reference.
 */
export function arxivChatReference(content: string): string | null {
  const text = content.trim().replace(/^[([<"'`]+/, "").replace(/[)\]>,.;"'`]+$/, "");
  const value = text.replace(/^arxiv\s*:\s*/i, "");
  if (!value || /\s/.test(value)) return null;
  if (/^(?:https?:\/\/)?(?:www\.|export\.)?arxiv\.org\/(?:abs|pdf|src)\/[^\s?#]+$/i.test(value)) return value;
  return /^\d{4}\.\d{4,5}(?:v\d+)?$/.test(value) || /^[a-z][a-z-]*(?:\.[A-Z]{2})?\/\d{7}(?:v\d+)?$/.test(value) ? value : null;
}

/**
 * The page's note of a user tool request (M6 review, batch 5): the recorded operation's own summary, as the backend
 * wrote it (it says whether the tool ran), and where the record is listed. Undefined when the answer has none.
 */
export function userToolNotice(tool: string, body: unknown): string | undefined {
  const operation = record(body) && record(body.operation) ? body.operation : null;
  const summary = operation && typeof operation.summary === "string" ? operation.summary.trim() : "";
  if (!summary) return undefined;
  const name = tool.trim() ? `${tool.trim().charAt(0).toUpperCase()}${tool.trim().slice(1)}` : "Tool";
  return `${name} request: ${summary} It is listed under Raw records & diagnostics › Tool operations.`;
}

function defaultStorage(): LightweightStorage | null {
  try { return (globalThis as { localStorage?: LightweightStorage }).localStorage ?? null; } catch { return null; }
}

export function createLightweightClient(options: LightweightClientOptions = {}) {
  const fetchImpl: Fetch = options.fetch ?? ((url, init) => globalThis.fetch(url, init));
  const storage = options.storage === undefined ? defaultStorage() : options.storage;
  const now = () => (options.now?.() ?? new Date());
  const randomId = () => options.randomId?.() ?? crypto.randomUUID();
  const entries = new Map<string, Entry>();
  const locks = new Set<string>();
  /** Release mismatches this page shows, by task (cleared by the next write the backend accepts). */
  const shown = new Map<string, LightweightReleaseMismatchDisplay>();
  const refused = new Map<string, Refused>();
  let sequence = 0;
  let flushing: Promise<{ recorded: number; kept: number; dropped: number }> | null = null;

  // ---------------------------------------------------------------- stored release mismatches

  function stored(): LightweightReleaseMismatchDisplay[] {
    try {
      const parsed = JSON.parse(storage?.getItem(RELEASE_MISMATCH_STORAGE_KEY) ?? "[]") as unknown;
      return Array.isArray(parsed) ? parsed.filter((item): item is LightweightReleaseMismatchDisplay => record(item) && typeof item.recordId === "string"
        && isLightweightTaskId(item.taskId) && typeof item.observedAt === "string" && HEX_RELEASE.test(String(item.pageRelease))) : [];
    } catch { return []; }
  }
  function store(records: LightweightReleaseMismatchDisplay[]): void {
    try {
      if (records.length) storage?.setItem(RELEASE_MISMATCH_STORAGE_KEY, JSON.stringify(records.slice(-STORED_RECORD_LIMIT)));
      else storage?.removeItem(RELEASE_MISMATCH_STORAGE_KEY);
    } catch { /* storage is a convenience: the mismatch is still shown in this page */ }
  }
  function notYetRecorded(taskId: string): number { return stored().filter(item => item.taskId === taskId).length; }

  function noteMismatch(input: Omit<LightweightReleaseMismatchDisplay, "recordId" | "observedAt" | "message" | "pageRelease">): LightweightReleaseMismatchDisplay {
    const mismatch: LightweightReleaseMismatchDisplay = { ...input, recordId: `rm-${randomId()}`, observedAt: now().toISOString(), pageRelease: FRONTEND_RELEASE_CONTRACT.fingerprint, message: "" };
    mismatch.message = releaseMismatchDetail(mismatch);
    if (mismatch.taskId) { shown.set(mismatch.taskId, mismatch); store([...stored(), mismatch]); }
    return mismatch;
  }

  // ---------------------------------------------------------------- projection and ordering

  function heldEvents(entry: Entry): LightweightEvents | null {
    if (!entry.events && !entry.activity) return null;
    return { events: entry.events?.records ?? [], activity: entry.activity?.records ?? [], unreadableLines: (entry.events?.unreadable ?? 0) + (entry.activity?.unreadable ?? 0),
      countsByClass: { ...(entry.events?.counts ?? {}) } };
  }
  function project(taskId: string, notice?: string): LightweightSession {
    const entry = entries.get(taskId)!;
    const projected = projectLightweightSession(entry.view, heldEvents(entry), { displayOrder: Math.max(entry.viewOrder, entry.eventsOrder),
      releaseMismatch: shown.get(taskId) ?? null, releaseMismatchesNotYetRecorded: notYetRecorded(taskId) });
    projected.workspacePath = entry.view.workspacePath || options.workspacePath?.() || "";
    if (notice) projected.lwProjection.notice = notice;
    return projected;
  }
  function retain(taskId: string, view: LightweightTaskView | null, order: number, events?: { value: LightweightEvents | null; order: number }): void {
    if (view && view.task.taskId !== taskId) throw new Error("The answer belongs to another lightweight task; nothing was adopted.");
    const previous = entries.get(taskId);
    if (!previous && !view) return;
    const next: Entry = previous ? { ...previous } : { viewOrder: order, view: view!, eventsOrder: -1, events: null, activity: null };
    if (view && (!previous || order >= previous.viewOrder)) { next.view = structuredClone(view); next.viewOrder = order; }
    const value = events?.value;
    if (events && isEvents(value)) {
      if (isDelta(value)) {
        // Lines this page does not hold yet: each file continues on its own (append-only, so arrival order does not matter).
        const nextEvents = continueHeld(next.events, value.events, value.range.events, value.countsByClass ?? {});
        const nextActivity = continueHeld(next.activity, value.activity, value.range.activity, {});
        if (nextEvents) next.events = nextEvents;
        if (nextActivity) next.activity = nextActivity;
        if (nextEvents || nextActivity) next.eventsOrder = Math.max(next.eventsOrder, events.order);
      } else if (events.order >= next.eventsOrder) {
        // A whole read (no line counts): kept in the order it was sent, as a view.
        next.events = { records: structuredClone(value.events), lines: null, unreadable: value.unreadableLines, counts: { ...value.countsByClass } };
        next.activity = { records: structuredClone(value.activity), lines: null, unreadable: 0, counts: {} };
        next.eventsOrder = events.order;
      }
    }
    entries.set(taskId, next);
  }
  /** The events route from the line counts this page holds (from the first lines when it holds none). */
  function eventsUrl(taskId: string): string {
    const entry = entries.get(taskId);
    return `${path(taskId)}/events?eventsFrom=${entry?.events?.lines ?? 0}&activityFrom=${entry?.activity?.lines ?? 0}`;
  }

  // ---------------------------------------------------------------- transport

  async function parse(response: Response): Promise<unknown> {
    const text = await response.text();
    if (!text) return null;
    try { return JSON.parse(text) as unknown; } catch { return text; }
  }
  function messageOf(status: number, body: unknown): string {
    if (record(body) && typeof body.error === "string" && body.error) return body.error;
    if (typeof body === "string" && body.trim()) return body;
    return `HTTP ${status}`;
  }

  async function read<T>(url: string, signal?: AbortSignal): Promise<T> {
    const response = await fetchImpl(url, { cache: "no-store", ...(signal ? { signal } : {}) });
    const body = await parse(response);
    if (!response.ok) throw new LightweightRequestError(response.status, messageOf(response.status, body), body);
    return body as T;
  }

  async function refreshEvents(taskId: string): Promise<void> {
    const order = ++sequence;
    try { retain(taskId, null, -1, { value: await read<LightweightEvents>(eventsUrl(taskId)), order }); } catch { /* the next poll reads them */ }
  }

  /** Sends a write; returns the answer body (2xx). The view an answer carries is kept (also for a refusal). */
  async function write(taskId: string | null, method: string, url: string, body: unknown, lock: "primary" | "interrupt" | null): Promise<{ status: number; body: unknown; order: number }> {
    const key = taskId && lock ? `${taskId}:${lock}` : null;
    if (key && locks.has(key)) throw new Error("This project already has an operation in flight. No duplicate request was sent.");
    if (key) locks.add(key);
    try {
      const init = json(method, body);
      const response = await fetchImpl(url, init);
      const parsed = await parse(response);
      // The answer's view is the task after the write, which the backend applied before answering: it counts
      // from when it arrived, so a read sent while the write was on its way (and perhaps served before it)
      // never replaces it; a read sent after this point was served after the write.
      const order = ++sequence;
      const view = record(parsed) && isView(parsed.view) ? parsed.view : isView(parsed) ? parsed : null;
      if (taskId && view) retain(taskId, view, order);
      if (response.ok) {
        compatible();
        if (taskId && entries.has(taskId)) await refreshEvents(taskId);
        return { status: response.status, body: parsed, order };
      }
      if (response.status === 409 && record(parsed) && parsed.code === "frontend_backend_release_mismatch") {
        const mismatch = noteMismatch({ taskId: taskId && isLightweightTaskId(taskId) ? taskId : null, source: "write_guard",
          backendRelease: typeof parsed.expectedRelease === "string" && HEX_RELEASE.test(parsed.expectedRelease) ? parsed.expectedRelease : null,
          operation: `${method} ${url.startsWith(LIGHTWEIGHT_API) ? url.slice(LIGHTWEIGHT_API.length) : url}` });
        if (taskId) refused.set(taskId, { method, url, init, lock });
        throw new LightweightReleaseMismatchError(response.status, parsed, mismatch, taskId && entries.has(taskId) ? project(taskId) : null);
      }
      throw new LightweightRequestError(response.status, messageOf(response.status, parsed), parsed, taskId && entries.has(taskId) ? project(taskId) : null);
    } finally { if (key) locks.delete(key); }
  }

  /** A write the backend accepted: this page and the backend match, so shown mismatches end and stored ones are recorded. */
  function compatible(): void {
    shown.clear();
    refused.clear();
    if (stored().length) void flushReleaseMismatches().catch(() => undefined);
  }

  /** The task after a write (the answer's view), or a fresh read when the answer had none. */
  async function after(taskId: string, answer: { body: unknown }, notice?: string): Promise<LightweightSession> {
    const body = answer.body;
    if (record(body) && body.handled === "hint") {
      throw new LightweightInlineHint(typeof body.hint === "string" ? body.hint : "This text was not sent to a model.", typeof body.waitingCallId === "string" ? body.waitingCallId : null,
        entries.has(taskId) ? project(taskId) : await get(taskId));
    }
    if (!entries.has(taskId)) return get(taskId);
    const note = notice ?? (record(body) && typeof body.notice === "string" ? body.notice : record(body) && typeof body.message === "string" ? body.message : undefined);
    return project(taskId, note);
  }

  // ---------------------------------------------------------------- reads

  async function get(taskId: string, signal?: AbortSignal): Promise<LightweightSession> {
    const order = ++sequence;
    const [view, events] = await Promise.all([read<LightweightTaskView>(path(taskId), signal),
      read<LightweightEvents>(eventsUrl(taskId), signal).catch(() => null)]);
    if (!isView(view)) throw new Error("The lightweight task answer is not a task view; nothing was displayed.");
    retain(taskId, view, order, { value: events, order });
    return project(taskId);
  }

  /** GET /tasks as Projects cards; rows that cannot be shown are returned as issues (the other rows are listed). */
  async function list(signal?: AbortSignal): Promise<{ items: LightweightSummary[]; issues: Array<{ taskId: string; message: string }> }> {
    const rows = await read<LightweightTaskSummary[]>(`${LIGHTWEIGHT_API}/tasks`, signal);
    if (!Array.isArray(rows)) throw new Error("The lightweight task list is not a list; nothing was listed.");
    const items: LightweightSummary[] = [], issues: Array<{ taskId: string; message: string }> = [];
    for (const row of rows) {
      try { items.push(projectLightweightSummary(row, options.workspacePath?.() ?? "")); }
      catch (error) { issues.push({ taskId: String(record(row) ? row.taskId : row), message: error instanceof Error ? error.message : String(error) }); }
    }
    return { items, issues };
  }

  // ---------------------------------------------------------------- release mismatches

  /**
   * Records the release mismatches this page saw in each task's run/events.jsonl (technical_condition).
   * Called after the release handshake passes and after every write the backend accepts. A record the
   * backend still refuses as a mismatch (or cannot take now) stays; one whose task no longer exists, or
   * that the backend refuses for another reason, is dropped. Idempotent by recordId.
   */
  function flushReleaseMismatches(): Promise<{ recorded: number; kept: number; dropped: number }> {
    if (flushing) return flushing;
    flushing = (async () => {
      let recorded = 0, kept = 0, dropped = 0;
      for (const item of stored()) {
        const input: LightweightReleaseMismatchInput = { recordId: item.recordId, observedAt: item.observedAt, source: item.source, pageRelease: item.pageRelease,
          backendRelease: item.backendRelease, operation: item.operation };
        let outcome: "recorded" | "kept" | "dropped";
        try {
          const response = await fetchImpl(`${path(item.taskId!)}/release-mismatch`, json("POST", input));
          const body = await parse(response);
          outcome = response.ok ? "recorded" : response.status === 409 && record(body) && body.code === "frontend_backend_release_mismatch" ? "kept"
            : response.status >= 500 ? "kept" : "dropped";
        } catch { outcome = "kept"; }
        if (outcome !== "kept") store(stored().filter(other => other.recordId !== item.recordId));
        if (outcome === "recorded") recorded++; else if (outcome === "kept") kept++; else dropped++;
      }
      return { recorded, kept, dropped };
    })().finally(() => { flushing = null; });
    return flushing;
  }

  /** The release handshake failed (FRONTEND_RELEASE_CONTRACT against /api/v4/workspace/config): kept for the task the page was opening. */
  function noteHandshakeMismatch(taskId: string | null, backendRelease: string | null): LightweightReleaseMismatchDisplay {
    return noteMismatch({ taskId: isLightweightTaskId(taskId) ? taskId : null, source: "handshake",
      backendRelease: typeof backendRelease === "string" && HEX_RELEASE.test(backendRelease) ? backendRelease : null, operation: null });
  }

  /** The handshake passed: this page and the backend match. */
  function handshakePassed(): Promise<{ recorded: number; kept: number; dropped: number }> {
    shown.clear();
    return flushReleaseMismatches();
  }

  /** The exit "Retry after restarting the matching backend": sends the refused write again, unchanged. */
  async function retryRefusedWrite(taskId: string): Promise<LightweightSession> {
    const saved = refused.get(taskId);
    if (!saved) throw new Error("No refused write of this task is kept in this page; nothing was sent. Repeat the action instead.");
    const bodyText = typeof saved.init.body === "string" ? saved.init.body : undefined;
    const answer = await write(taskId, saved.method, saved.url, bodyText === undefined ? undefined : JSON.parse(bodyText), saved.lock);
    return after(taskId, answer);
  }

  // ---------------------------------------------------------------- writes

  const control = (taskId: string, suffix: string, body: unknown = {}, lock: "primary" | "interrupt" = "primary") =>
    write(taskId, "POST", `${path(taskId)}${suffix}`, body, lock).then(answer => after(taskId, answer));
  const modelField = (modelId?: string | null) => (typeof modelId === "string" && modelId.trim() ? { modelId } : {});

  return {
    get, list, peek: (taskId: string) => entries.get(taskId)?.view ?? null,
    projected: (taskId: string) => (entries.has(taskId) ? project(taskId) : null),
    /** A new task (POST /tasks): optional title and user goal (UI-05, every field optional); waits for the user, Auto off. */
    async create(fields: { title?: string | null; userGoal?: Record<string, string> } = {}): Promise<LightweightSession> {
      const answer = await write(null, "POST", `${LIGHTWEIGHT_API}/tasks`, { ...(typeof fields.title === "string" && fields.title.trim() ? { title: fields.title } : {}),
        ...(fields.userGoal && Object.keys(fields.userGoal).length ? { userGoal: fields.userGoal } : {}) }, null);
      if (!isView(answer.body)) throw new Error("The created task answer is not a task view.");
      retain(answer.body.task.taskId, answer.body, answer.order);
      await refreshEvents(answer.body.task.taskId);
      return project(answer.body.task.taskId);
    },
    /**
     * M10a part B (UI-13): a linked run from a saved stage boundary of this task (POST linked-runs). The new task waits for the
     * user with Auto off and nothing sent; this task is not changed. Returns the new task's session. boundaryDeliveredAt (the
     * preview's) binds the creation to that preview: it is refused when the boundary stage was delivered again since.
     */
    async createLinkedRun(taskId: string, fields: { boundaryStageId: string; requestLimit?: number | null; stopAfterStageId?: string | null; userGoalAddition?: string; boundaryDeliveredAt?: string | null }): Promise<LightweightSession> {
      const answer = await write(null, "POST", `${path(taskId)}/linked-runs`, fields, null);
      if (!isView(answer.body)) throw new Error("The linked run answer is not a task view.");
      retain(answer.body.task.taskId, answer.body, answer.order);
      await refreshEvents(answer.body.task.taskId);
      return project(answer.body.task.taskId);
    },
    /** Title and archive state (PATCH /tasks/:id; display metadata only). */
    patch: (taskId: string, fields: { title?: unknown; archived?: unknown }) =>
      write(taskId, "PATCH", path(taskId), { ...(fields.title !== undefined ? { title: fields.title } : {}), ...(fields.archived !== undefined ? { archived: fields.archived } : {}) }, "primary")
        .then(answer => after(taskId, answer)),
    /** Explicit archive clients retain the metadata-only operations. */
    archive: async (taskId: string) => { await write(taskId, "DELETE", path(taskId), undefined, "primary"); return { ok: true as const }; },
    async archiveMany(taskIds: string[]): Promise<{ archived: { lightweight: string[]; legacy: string[] }; notArchived: string[]; notArchivedReasons: Array<{ id: string; reason: string }> }> {
      const answer = await write(null, "DELETE", `${LIGHTWEIGHT_API}/tasks`, { taskIds }, null);
      const body = answer.body as { archived?: { lightweight?: string[]; legacy?: string[] }; notArchived?: string[]; notArchivedReasons?: Array<{ id: string; reason: string }> };
      return { archived: { lightweight: body?.archived?.lightweight ?? [], legacy: body?.archived?.legacy ?? [] }, notArchived: body?.notArchived ?? [], notArchivedReasons: body?.notArchivedReasons ?? [] };
    },
    async recycle(taskId: string) {
      const answer = await write(taskId, "DELETE", `${path(taskId)}?disposition=recycle`, undefined, "primary");
      if (!record(answer.body) || answer.body.recycled !== true) throw new Error("The move to the Windows Recycle Bin was not confirmed.");
      return { ok: true as const };
    },
    async recycleMany(taskIds: string[]): Promise<{ recycled: string[]; archivedLegacy: string[]; kept: Array<{ id: string; reason: string }> }> {
      const answer = await write(null, "DELETE", `${LIGHTWEIGHT_API}/tasks?disposition=recycle`, { taskIds }, null);
      const body = answer.body;
      if (!record(body) || !Array.isArray(body.recycled) || !Array.isArray(body.archivedLegacy) || !Array.isArray(body.kept))
        throw new Error("The bulk move to the Windows Recycle Bin was not confirmed.");
      return { recycled: body.recycled, archivedLegacy: body.archivedLegacy, kept: body.kept };
    },
    /** The task's author snapshot (a new version; the backend also remembers it as the default authors). */
    saveAuthors: (taskId: string, authors: LightweightAuthorProfile[]) => write(taskId, "PUT", `${path(taskId)}/authors`, { authors }, "primary").then(answer => after(taskId, answer)),
    /** A chat turn; redo is bound to the delivery shown when it was submitted. */
    turn: (taskId: string, content: string, fields: { modelId?: string | null; callId?: string; declaredAuthorKind?: string; expectedDelivery?: { stageId: string; deliveredAt: string | null } } = {}) =>
      write(taskId, "POST", `${path(taskId)}/messages`, { content, ...modelField(fields.modelId), ...(fields.callId ? { callId: fields.callId } : {}),
        ...(fields.declaredAuthorKind ? { declaredAuthorKind: fields.declaredAuthorKind } : {}), ...(fields.expectedDelivery ? { expectedDelivery: fields.expectedDelivery } : {}) }, ["pause", "stop"].includes(content.trim().toLowerCase()) ? "interrupt" : "primary")
        .then(answer => after(taskId, answer)),
    advance: (taskId: string, modelId?: string | null) => control(taskId, "/advance", modelField(modelId)),
    /** Auto on or off (POST auto); the model sent with Auto on is applied with it. The page's Auto Off; its Auto On is autoResearchResume (M6 review, batch 5). */
    setAuto: (taskId: string, enabled: boolean, modelId?: string | null) => control(taskId, "/auto", { enabled, ...(enabled ? modelField(modelId) : {}) }),
    /** The original PATCH auto-research. */
    autoResearch: (taskId: string, enabled: boolean, modelId?: string | null) =>
      write(taskId, "PATCH", `${path(taskId)}/auto-research`, { autoResearchEnabled: enabled, ...modelField(modelId) }, "primary").then(answer => after(taskId, answer)),
    /** The original Auto On (POST auto-research/resume): Auto on, and a run paused or stopped by the user resumes. */
    autoResearchResume: (taskId: string, modelId?: string | null, clearBoundary = false) =>
      control(taskId, "/auto-research/resume", { ...modelField(modelId), ...(clearBoundary ? { clearBoundary: true } : {}) }),
    pause: (taskId: string) => control(taskId, "/pause", {}, "interrupt"),
    stop: (taskId: string) => control(taskId, "/stop", {}, "interrupt"),
    resume: (taskId: string) => control(taskId, "/resume"),
    cancel: (taskId: string) => control(taskId, "/cancel", {}, "interrupt"),
    /** +30m / +1h of the call in flight (no resend). */
    extend: (taskId: string, callId: string, additionalSeconds: number) => control(taskId, "/extend", { callId, additionalSeconds }, "interrupt"),
    /** M11a: +30m / +1h of the program run in flight (POST executions/:execId/extend); nothing is run again. */
    extendExecution: (taskId: string, execId: string, additionalSeconds: number) =>
      control(taskId, `/executions/${encodeURIComponent(execId)}/extend`, { additionalSeconds }, "interrupt"),
    /**
     * An exit of a technical pause (POST exit). M12a (decision D24): adjust_budget takes the three budgets (null: not set; at least one;
     * every problem is reported at once) and keeps the writing reserves unless they are given.
     */
    exit: (taskId: string, exitId: LightweightPauseExitId, fields: LightweightExitInput = {}) =>
      control(taskId, "/exit", { exitId, ...fields }),
    setBoundary: (taskId: string, stopAfterStageId: string | null) =>
      write(taskId, "PUT", `${path(taskId)}/boundary`, { stopAfterStageId }, "primary").then(answer => after(taskId, answer)),
    /** All-or-nothing: a refusal (409) lists every problem (error.body.problems); nothing is saved. */
    setRunConfig: (taskId: string, fields: Record<string, unknown>) => write(taskId, "PUT", `${path(taskId)}/run-config`, fields, "primary").then(answer => after(taskId, answer)),
    /** The ChairAI selection (PUT run-config {modelId}). */
    selectModel: (taskId: string, modelId: string | null) => write(taskId, "PUT", `${path(taskId)}/run-config`, { modelId }, "primary").then(answer => after(taskId, answer)),
    appendGoal: (taskId: string, text: string) => write(taskId, "PATCH", `${path(taskId)}/goal`, { text }, "primary").then(answer => after(taskId, answer)),
    /**
     * M10a (UI-09): redo the stage just delivered (POST redo). Nothing is sent to a model; the stage runs again at the next
     * Continue (or Auto). A refusal (409) names why; a failure (500) says whether the redo was rolled back or completes later.
     */
    redo: (taskId: string, stageId: string) => write(taskId, "POST", `${path(taskId)}/redo`, { stageId }, "primary")
      .then(answer => after(taskId, answer, record(answer.body) && record(answer.body.redo) && typeof answer.body.redo.detail === "string" ? answer.body.redo.detail : undefined)),
    /**
     * M10a (UI-09): save an edit of an authoritative file as a new version (POST edits); the version it replaces is kept.
     * baseSha256 is the sha256 of the version the edit started from: if the file changed meanwhile, the edit is refused.
     */
    edit: (taskId: string, fields: { path: string; content: string; baseSha256?: string | null }) =>
      write(taskId, "POST", `${path(taskId)}/edits`, { path: fields.path, content: fields.content, ...(fields.baseSha256 ? { baseSha256: fields.baseSha256 } : {}) }, null)
        .then(answer => after(taskId, answer, record(answer.body) && record(answer.body.edit) && typeof answer.body.edit.notice === "string" ? answer.body.edit.notice : undefined)),
    /** Fixed meaning in the lightweight flow: true changes nothing, false is refused (409). */
    externalData: (taskId: string, enabled: boolean) =>
      write(taskId, "PATCH", `${path(taskId)}/external-data-acquisition`, { externalDataAcquisitionEnabled: enabled }, "primary").then(answer => after(taskId, answer)),
    /** A user-provided file (offered at level three of the next request). */
    async upload(taskId: string, file: Blob & { name: string; type?: string }): Promise<LightweightSession> {
      const answer = await write(taskId, "POST", `${path(taskId)}/files`, { fileName: file.name, mediaType: uploadMediaType(file), contentBase64: await base64Of(file) }, "primary");
      return after(taskId, answer);
    },
    /** The original × on a file: marked no longer used; the original bytes are kept. */
    markFileUnused: (taskId: string, fileId: string) => write(taskId, "DELETE", `${path(taskId)}/files/${encodeURIComponent(fileId)}`, undefined, "primary").then(answer => after(taskId, answer)),
    manualResponse: (taskId: string, callId: string, text: string, declaredAuthorKind?: string) =>
      control(taskId, "/manual-response", { callId, text, ...(declaredAuthorKind ? { declaredAuthorKind } : {}) }),
    /**
     * A user tool request (recorded as a user operation; executed once tools exist, M7). The answer carries the
     * recorded operation ({operation, view}); its summary (before M7: "Recorded, not executed: …") becomes the
     * projection's notice, which the page shows (M6 review, batch 5), so the request is not taken as done.
     */
    userTool: (taskId: string, tool: string, params: Record<string, unknown>) =>
      write(taskId, "POST", `${path(taskId)}/tools`, { tool, params }, "primary").then(answer => after(taskId, answer, userToolNotice(tool, answer.body))),
    renderAgain: (taskId: string, stageId: string, reason: "retry" | "regenerate") =>
      write(taskId, "POST", `${path(taskId)}/pdf/${encodeURIComponent(stageId)}/${reason}`, {}, null).then(answer => after(taskId, answer)),
    saveExecutionConfig: (taskId: string, fields: { pythonExecutable?: string | null; workingDirectory?: string; timeoutMs?: number }) =>
      write(taskId, "PUT", `${path(taskId)}/execution-config`, fields, "primary").then(answer => answer.body),
    /** Default authors for new tasks (UI-16: also from an empty workspace; creates no task). */
    async saveAuthorDefaults(authors: LightweightAuthorProfile[]): Promise<LightweightAuthorProfile[]> {
      const answer = await write(null, "PUT", `${LIGHTWEIGHT_API}/author-defaults`, { authors }, null);
      return (answer.body as { authors: LightweightAuthorProfile[] }).authors;
    },

    // Pure reads.
    events: (taskId: string, signal?: AbortSignal) => read<LightweightEvents>(`${path(taskId)}/events`, signal),
    calls: (taskId: string, signal?: AbortSignal) => read<LightweightCallRecord[]>(`${path(taskId)}/calls`, signal),
    files: (taskId: string, signal?: AbortSignal) => read<{ userFiles: LightweightRegisteredFile[]; stages: unknown[]; workspacePath: string }>(`${path(taskId)}/files`, signal),
    /** Copy Path: the verified absolute path of a task file. */
    fileLocation: (taskId: string, relative: string, signal?: AbortSignal) =>
      read<{ path: string; absolutePath: string }>(`${path(taskId)}/files/location?path=${encodeURIComponent(relative)}`, signal),
    requestPackage: (taskId: string, callId: string, signal?: AbortSignal) => read<LightweightRequestPackage>(`${path(taskId)}/requests/${encodeURIComponent(callId)}`, signal),
    stagePresentation: (taskId: string, stageId: string, signal?: AbortSignal) => read<LightweightStagePresentation>(`${path(taskId)}/stages/${encodeURIComponent(stageId)}`, signal),
    /** M10a part B (UI-13): the preview of a linked run from a boundary (a pure read of this task). */
    linkPreview: (taskId: string, boundaryStageId: string, signal?: AbortSignal) =>
      read<{ preview: LightweightLinkPreview }>(`${path(taskId)}/linked-runs/preview?boundary=${encodeURIComponent(boundaryStageId)}`, signal).then(body => body.preview),
    /** M10a part B: the read-only ZIP export, whole or the checkpoint at a boundary (a download link; nothing is written or sent). */
    exportHref: (taskId: string, boundaryStageId?: string | null) => `${path(taskId)}/export.zip${boundaryStageId ? `?boundary=${encodeURIComponent(boundaryStageId)}` : ""}`,
    pdfStatus: (taskId: string, stageId?: string, signal?: AbortSignal) => read<unknown>(`${path(taskId)}/pdf${stageId ? `/${encodeURIComponent(stageId)}` : ""}`, signal),
    authors: (taskId: string, signal?: AbortSignal) => read<{ snapshot: LightweightAuthorSnapshot | null; versions: number[] }>(`${path(taskId)}/authors`, signal),
    executionConfig: (taskId: string, signal?: AbortSignal) => read<unknown>(`${path(taskId)}/execution-config`, signal),
    authorDefaults: (signal?: AbortSignal) => read<{ authors: LightweightAuthorProfile[] }>(`${LIGHTWEIGHT_API}/author-defaults`, signal).then(body => body.authors),
    status: (signal?: AbortSignal) => read<{ enabled: boolean; flowId: string; definitionVersion: string; definitionContentSha256: string; releaseFingerprint: string }>(`${LIGHTWEIGHT_API}/status`, signal),

    // Release identity.
    noteHandshakeMismatch, handshakePassed, flushReleaseMismatches, retryRefusedWrite,
    releaseMismatch: (taskId: string) => shown.get(taskId) ?? null,
    pendingReleaseMismatches: () => stored(),
  };
}

export type LightweightClient = ReturnType<typeof createLightweightClient>;

/**
 * A budget value as the page sends it: a number, null (not set), or text that is not a number, sent as typed so that the engine's
 * check names the problem (the page never judges a budget value itself; a NaN would be sent as null, that is, as not set).
 */
export type LightweightBudgetValue = number | string | null;
/** The fields of POST /tasks/:id/exit (server engine.ts ExitInput). */
export interface LightweightExitInput {
  modelId?: string; requestLimit?: LightweightBudgetValue; costLimit?: LightweightBudgetValue; timeLimitMs?: LightweightBudgetValue;
  writingReserveRequests?: LightweightBudgetValue; writingReserveCost?: LightweightBudgetValue; writingReserveTimeMs?: LightweightBudgetValue;
  callId?: string; text?: string; declaredAuthorKind?: string;
}

/** The page's client (globalThis.fetch, localStorage). */
export const lightweightClient: LightweightClient = createLightweightClient();
