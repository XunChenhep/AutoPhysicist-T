// The engine's own records of operator inputs, and their reconciliation with the chain (M11a review fix, batch 9; finding idx 21;
// blind-procedure.md sections 4, 6 and 7). The engine writes an event of class user_action for each input a user makes through its
// API or page (server/src/lightweight/events.ts): user_control (stop, pause, resume), exit, redo, external_edit (a file it keeps changed
// outside it), and the rejection of a user's operation (checkRegistry.ts rejectOperation: class user_action for every origin but the
// model). Of these, an operator input is one without an origin (user_control, exit, external_edit) or with origin user: the Auto runner's
// and the service driver's rejections (origin auto, driver) are not inputs. Each is known by its task and its line in the task's
// run/events.jsonl (append-only: a line keeps its number), with the sha256 of the line's text.
// control.mjs records the operator event its call caused (its own event, or the engine's rejection of it) in the chain record of the
// input; operator-input --engine-event records the ones made otherwise (the page, a hand-written call); audit-final reconciles: every
// operator event of the tasks root after the run was made accounted for by exactly one chain record, and every account naming an event
// that is there. No module of this directory runs anything on import.
// M12b preparation part A (coordinator ruling E2 (a); comments only, no code changed): control's exit adjust_budget (its budget values,
// control.mjs BUDGET_OPTIONS) causes the engine's exit event with exitId adjust_budget (engine.ts recordExit, written before the exit applies),
// which OWN_EVENT.exit claims by its exit id as for every exit. budget_adjusted (a prepared call set aside by that exit) and model_prices are
// records of run/activity.jsonl, not engine events, so nothing here reads or counts them. A hard_budget pause is a technical pause the engine
// enters (class technical_condition), not an operator input. A future run-config kind of budget control (none exists; an accepted PUT
// run-config writes control.json and no engine event, a refused one only the engine's rejection) must not be added to OWN_EVENT: it causes no
// event of its own, so a claim there could only take another input's event.
import { promises as fs } from "node:fs";
import path from "node:path";
import { sha256 } from "./common.mjs";

const TASK_DIRECTORY = /^lw-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** A reference to an operator event: <lw-id>#<line of its run/events.jsonl, from 1>. */
export const EVENT_REF = /^(lw-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})#([1-9]\d{0,8})$/;
export const eventRef = (task, line) => `${task}#${line}`;

/** Whether an engine event records an operator input (see the header). */
export const isOperatorEvent = value => value?.class === "user_action" && (value.origin === undefined || value.origin === "user");

/**
 * The complete lines of a task's run/events.jsonl, numbered from 1: [{ line, lineSha256, value }] (value null when the line is not
 * JSON). A last line without its newline is being appended (or was torn and waits for the next append to end it) and is left out.
 * A task without the file has none; an error other than ENOENT is thrown.
 */
export async function taskEventLines(tasksRoot, task) {
  let text;
  try { text = await fs.readFile(path.join(tasksRoot, task, "run", "events.jsonl"), "utf8"); }
  catch (error) { if (error.code === "ENOENT") return []; throw error; }
  const parts = text.split("\n");
  parts.pop();
  const parse = part => { try { return part.trim() ? JSON.parse(part) : null; } catch { return null; } };
  return parts.map((part, index) => ({ line: index + 1, lineSha256: sha256(Buffer.from(part, "utf8")), value: parse(part) }));
}

/** What a record keeps of an operator event: where it is and what it is, never its text (detail). */
export function operatorEventSummary(task, entry) {
  const value = entry.value ?? {};
  const pick = name => (typeof value[name] === "string" ? { [name]: value[name] } : {});
  return { ref: eventRef(task, entry.line), task, line: entry.line, at: typeof value.at === "string" ? value.at : null, kind: typeof value.kind === "string" ? value.kind : null,
    ...pick("control"), ...pick("exitId"), ...pick("checkId"), ...pick("origin"), stageId: typeof value.stageId === "string" ? value.stageId : null, lineSha256: entry.lineSha256 };
}

/** The event of each control action that the engine writes for it (stop, pause and resume: user_control; exit: exit with the exit id sent). */
const OWN_EVENT = Object.freeze({
  stop: value => value.kind === "user_control" && value.control === "stop",
  pause: value => value.kind === "user_control" && value.control === "pause",
  resume: value => value.kind === "user_control" && value.control === "resume",
  exit: (value, body) => value.kind === "exit" && typeof body?.exitId === "string" && value.exitId === body.exitId,
});
/** Actions answered before the engine has done them (202) that it may still refuse after the answer (exit: an exit no longer offered). */
const REFUSED_AFTER_ANSWER = new Set(["exit"]);

/**
 * Whether an operator event is the one a control call caused. accepted: true (2xx), false (refused) or null (no answer: sent or not,
 * accepted or not, is not known). A refused call causes at most the engine's rejection of it; an accepted one its own event (and an exit
 * also a rejection written after the answer); one of unknown outcome either.
 */
export function causedBy({ action, body = null, accepted }, value) {
  if (!isOperatorEvent(value)) return false;
  const rejection = value.kind === "rejection" && value.origin === "user";
  const own = OWN_EVENT[action]?.(value, body) === true;
  if (accepted === false) return rejection;
  if (accepted === true) return own || (REFUSED_AFTER_ANSWER.has(action) && rejection);
  return own || rejection;
}

/** Whether an accepted (or unknown) call of the action is to cause an event the engine may write after its answer (so it is waited for). */
export const expectsEvent = (action, accepted) => accepted !== false && Object.hasOwn(OWN_EVENT, action);

/**
 * The first operator event of a task after its line fromLine that the call caused (causedBy) and that no chain record accounts for yet
 * (accounted: a Map or Set of refs); its summary, or null.
 */
export async function causedEvent({ tasksRoot, task, fromLine, action, body, accepted, accounted = new Set() }) {
  for (const entry of await taskEventLines(tasksRoot, task)) {
    if (entry.line <= fromLine || !entry.value || accounted.has(eventRef(task, entry.line))) continue;
    if (causedBy({ action, body, accepted }, entry.value)) return operatorEventSummary(task, entry);
  }
  return null;
}

/**
 * The accounts of operator events in a run's chain: every operator_input record's control.operatorEvents (a control call, or an
 * interrupted one completed later) and operatorEvents (operator-input --engine-event). Map ref -> [{ seq, lineSha256 }].
 */
export function chainAccounts(chain) {
  const accounts = new Map();
  for (const record of chain) {
    if (record.kind !== "operator_input") continue;
    for (const item of [...(Array.isArray(record.control?.operatorEvents) ? record.control.operatorEvents : []), ...(Array.isArray(record.operatorEvents) ? record.operatorEvents : [])]) {
      const ref = typeof item?.ref === "string" ? item.ref : null;
      if (!ref) continue;
      if (!accounts.has(ref)) accounts.set(ref, []);
      accounts.get(ref).push({ seq: record.seq, lineSha256: typeof item.lineSha256 === "string" ? item.lineSha256 : null });
    }
  }
  return accounts;
}

/**
 * audit-final's reconciliation (audit rules v12, M11a review fix batch 9): every operator event in the tasks root at or after since
 * (the run's creation: what came before is an earlier instance's, carried with its task) is accounted for by exactly one chain record,
 * and every account names an operator event that is there with the same line text. { applicable, since, tasks, events, accounted,
 * unrecorded: [summary], recordedTwice: [{ ref, records }], unknownAccounts: [{ ref, records, problem }], unreadableLines: [{ task, lines }],
 * errors: [{ task, error }], matched }. A run without a tasks root has nothing to reconcile (applicable false, matched true).
 */
export async function operatorEventReconciliation({ tasksRoot, since, chain }) {
  if (!tasksRoot) return { applicable: false, reason: "the run names no engine tasks root", matched: true };
  const sinceMs = Date.parse(since ?? "");
  const tasks = (await fs.readdir(tasksRoot, { withFileTypes: true }).catch(error => { if (error.code === "ENOENT") return []; throw error; }))
    .filter(entry => entry.isDirectory() && TASK_DIRECTORY.test(entry.name)).map(entry => entry.name).sort();
  const accounts = chainAccounts(chain);
  const events = new Map(), unreadableLines = [], errors = [];
  for (const task of tasks) {
    let lines;
    try { lines = await taskEventLines(tasksRoot, task); } catch (error) { errors.push({ task, error: error.code ?? error.message }); continue; }
    const unreadable = lines.filter(entry => entry.value === null && entry.lineSha256 !== sha256(Buffer.alloc(0))).map(entry => entry.line);
    if (unreadable.length) unreadableLines.push({ task, lines: unreadable });
    for (const entry of lines) {
      if (!isOperatorEvent(entry.value)) continue;
      // An event whose time cannot be read counts (it cannot be shown to be an earlier instance's).
      const at = Date.parse(typeof entry.value.at === "string" ? entry.value.at : "");
      if (Number.isFinite(sinceMs) && Number.isFinite(at) && at < sinceMs) continue;
      events.set(eventRef(task, entry.line), operatorEventSummary(task, entry));
    }
  }
  const unrecorded = [], recordedTwice = [], unknownAccounts = [];
  for (const [ref, summary] of events) {
    const by = accounts.get(ref) ?? [];
    if (by.length === 0) unrecorded.push(summary);
    else if (by.length > 1) recordedTwice.push({ ref, records: by.map(item => item.seq) });
  }
  const known = async ref => {
    const match = EVENT_REF.exec(ref);
    if (!match) return { problem: "not a reference <lw-id>#<line>" };
    const entry = (await taskEventLines(tasksRoot, match[1]).catch(() => [])).find(item => item.line === Number(match[2]));
    return { entry, task: match[1] };
  };
  for (const [ref, by] of accounts) {
    const summary = events.get(ref);
    let problem = null;
    if (summary) { if (by.some(item => item.lineSha256 !== summary.lineSha256)) problem = "the line's text is not the one recorded (the engine's record was changed)"; }
    else {
      const { entry, problem: malformed } = await known(ref);
      problem = malformed ?? (!entry ? "no such line in the task's run/events.jsonl (the record was shortened, or the task is gone)"
        : !isOperatorEvent(entry.value) ? "the line is not an operator event" : by.some(item => item.lineSha256 !== entry.lineSha256) ? "the line's text is not the one recorded (the engine's record was changed)"
          : "the event is from before the run was made");
    }
    if (problem) unknownAccounts.push({ ref, records: by.map(item => item.seq), problem });
  }
  return { applicable: true, since: since ?? null, tasks: tasks.length, events: events.size, accounted: events.size - unrecorded.length, unrecorded, recordedTwice, unknownAccounts,
    unreadableLines, errors, matched: unrecorded.length === 0 && recordedTwice.length === 0 && unknownAccounts.length === 0 && errors.length === 0 };
}
