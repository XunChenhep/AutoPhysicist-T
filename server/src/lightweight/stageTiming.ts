// Read-only display timing, not budget accounting. A stage's active wall time is the union of
// its API-call and model-tool spans, including superseded redo calls. Saved actual end times
// survive refresh/restart; a startup scan or a wait is never treated as an operation's end.
import { callPaths, validateCallMeta } from "./calls.js";
import { CALL_ID_PATTERN } from "./state.js";
import { FileRunStore } from "./store.js";
import { readToolOp, toolRoundPaths } from "./toolRounds.js";
import { readRescueAttempts, rescueCallMatches, rescueHasUnmeasuredRecovery } from "./technicalRescueRecords.js";
import type { StageId } from "./stages.js";
import type { CallMeta } from "./types.js";

export interface StageActiveTiming {
  schemaVersion: 1;
  stageId: StageId | null;
  at: string;
  knownMs: number;
  running: boolean;
  unmeasured: number;
  reasons: string[];
}

/** Overlapping operations count once: this display is elapsed active wall time, not a summed budget. */
export function activeSpanUnionMs(spans: readonly (readonly [number, number])[]): number {
  const ordered = [...spans].sort((a, b) => a[0] - b[0]);
  let total = 0, from = 0, to = 0, first = true;
  for (const [start, end] of ordered) {
    if (first) { from = start; to = end; first = false; }
    else if (start <= to) to = Math.max(to, end);
    else { total += to - from; from = start; to = end; }
  }
  return total + (first ? 0 : to - from);
}

export async function readStageActiveTiming(store: FileRunStore, stageId: StageId | null, at: string, live: {
  isCallRunning?: (callId: string) => boolean;
  /** Only while the existing engine owns an in-flight tool in this process, never merely a saved tools state. */
  toolCallId?: string | null;
  /** Exact current-process ownership of rescue diagnosis/dispatch/verification, never inferred from a saved journal. */
  rescueCallId?: string | null;
} = {}): Promise<StageActiveTiming> {
  const timing: StageActiveTiming = { schemaVersion: 1, stageId, at, knownMs: 0, running: false, unmeasured: 0, reasons: [] };
  if (!stageId) return timing;
  const spans: Array<[number, number]> = [], unknown = new Map<string, string>();
  const now = Date.parse(at);
  const add = (id: string, startText: string | undefined, endText: string | undefined, running: boolean) => {
    const start = typeof startText === "string" ? Date.parse(startText) : Number.NaN;
    const end = endText === undefined ? running ? now : Number.NaN : typeof endText === "string" ? Date.parse(endText) : Number.NaN;
    if (!Number.isFinite(now) || !Number.isFinite(start) || !Number.isFinite(end) || end < start || end > now) {
      unknown.set(id, `${id}: active duration is unknown (no actual end was recorded, or the recorded clock span is invalid)`);
      return;
    }
    spans.push([start, end]);
    if (running && !endText) timing.running = true;
  };
  let callIds: string[];
  const callRecords = new Map<string, CallMeta>();
  try { callIds = await store.list("calls"); }
  catch { return { ...timing, unmeasured: 1, reasons: ["The call records could not be listed; the stage's total active time is unknown."] }; }
  for (const callId of new Set(callIds.filter(id => CALL_ID_PATTERN.test(id)))) {
    let meta: CallMeta | null;
    try {
      const value = await store.readOptionalJson<unknown>(callPaths(callId).meta);
      if (value === null) {
        unknown.set(callId, `${callId}: the call record is missing and cannot be assigned to a stage`);
        continue;
      }
      validateCallMeta(value, callId);
      meta = value;
      callRecords.set(callId, meta);
    } catch {
      unknown.set(callId, `${callId}: the call record could not be read or assigned to a stage`);
      continue;
    }
    if (meta.stageId !== stageId) continue;
    const sentAt = meta.history.find(item => item.status === "sent")?.at;
    // A manual answer's human wait and a request withheld before transport are not active time.
    if (meta.channel === "api" && !meta.notSent && meta.status !== "prepared" && sentAt)
      add(callId, sentAt, meta.endedAt, meta.status === "sent" && (live.isCallRunning?.(callId) ?? false));
    else if (meta.channel === "api" && !meta.notSent && meta.status !== "prepared" && !sentAt)
      unknown.set(callId, `${callId}: the actual send time is missing`);
    const directory = `${toolRoundPaths(callId).dir}/ops`;
    let names: string[];
    try { names = await store.list(directory); }
    catch { unknown.set(directory, `${directory}: tool-operation records could not be listed`); continue; }
    for (const name of new Set(names)) {
      const match = /^(\d+)\.json$/.exec(name);
      const position = match ? Number(match[1]) : Number.NaN;
      if (!match || !Number.isSafeInteger(position) || position < 1 || String(position).padStart(2, "0") !== match[1]) {
        if (name.endsWith(".json")) unknown.set(`${directory}/${name}`, `${directory}/${name}: the tool-operation position is not readable`);
        continue;
      }
      const opId = `${callId}-op-${match[1]}`;
      try {
        const op = await readToolOp(store, callId, position);
        if (!op || op.status === "prepared") continue;
        if (op.callId !== callId || op.opId !== opId || op.position !== position || op.stageId !== stageId || !Array.isArray(op.history))
          throw new Error("The tool record's identity or history is not readable.");
        const start = op.history.find(item => item.status === "running")?.at;
        add(opId, start, op.endedAt, op.status === "running" && live.toolCallId === callId);
      } catch { unknown.set(opId, `${opId}: the tool-operation record could not be read`); }
    }
  }
  try {
    for (const attempt of await readRescueAttempts(store, stageId)) {
      const id = `${stageId}/rescue-${attempt.attempt}`;
      if (rescueHasUnmeasuredRecovery(attempt)) unknown.set(id, `${id}: later local recovery took place outside the recorded active span; its duration is unknown`);
      const owned = live.rescueCallId === attempt.callId && (attempt.outcome === "started" || attempt.outcome === "received");
      const meta = callRecords.get(attempt.callId);
      if ((!meta && !(attempt.outcome === "not_sent" || (!attempt.endedAt && owned)))
        || (meta && !rescueCallMatches(attempt, meta))) {
        unknown.set(id, `${id}: the rescue's API identity or binding could not be read`);
        continue;
      }
      add(id, attempt.startedAt, attempt.endedAt, owned);
    }
  } catch { unknown.set("run/technical-rescue", "The technical-rescue journal could not be read or assigned to this task and stage."); }
  timing.knownMs = activeSpanUnionMs(spans);
  timing.unmeasured = unknown.size;
  timing.reasons = [...unknown.values()];
  return timing;
}
