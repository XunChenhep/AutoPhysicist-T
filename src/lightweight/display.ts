// Display helpers of the lightweight interface elements (implementation plan M6; interface adaptation UI-01,
// UI-02, UI-04, UI-23; feature list FP-W02, FP-W03, FP-A04; M12a part C: UI-10 usage, budget and §9.1 limits). Kept apart from the components so the component
// files export components only. Pure except copyLightweightPath, which reads a verified location (GET) and
// writes the clipboard.
import { lightweightChatCommand } from "../../shared/workspace-chat-command.mjs";
import { lightweightClient, type LightweightBudgetValue, type LightweightClient } from "./client";
import type { SessionDocument } from "../types";
import { lightweightClock, type LightweightDocument, type LightweightPauseExit, type LightweightProjection, type LightweightSession } from "./projection";
import { LIGHTWEIGHT_BUDGET_ITEMS, type LightweightBudgetItem, type LightweightChannelLimits, type LightweightConsumption, type LightweightCostValueCurrency, type LightweightEditFile } from "./types";
import { legacyReadOnlyRefusalHint } from "./legacyRefusal";

export { LEGACY_DRAFT_READ_ONLY_HINT, LEGACY_READ_ONLY_HINT } from "./legacyRefusal";

/**
 * Flag on: the error-banner text of the legacy read-only guard's 409 (M5, code legacy_task_read_only): this build's
 * English hint only (M6 review, second pass). Not the whole JSON answer (batch 4), and not the guard's `error` either:
 * that is the plan's Chinese text (M5 item 6(a)), which also offers a linked run this build does not have (M14b);
 * interface adaptation section 3 wants English interface text, and the hint says the linked run is not available
 * yet. The answer keeps its text for the records. A refusal of a draft route gets the draft hint. Null for any other
 * answer (or one that is not JSON), which is shown as before.
 */
export function legacyReadOnlyRefusalText(status: number, body: string, draftRoute: boolean): string | null {
  if (status !== 409) return null;
  let answer: unknown;
  try { answer = JSON.parse(body); } catch { return null; }
  return legacyReadOnlyRefusalHint(status, answer, draftRoute);
}

/** Run records of file-handoff.md section 1 (UI-23 links; read through GET files/content). */
export const LIGHTWEIGHT_RECORD_PATHS = {
  events: "run/events.jsonl", activity: "run/activity.jsonl", revisionIndex: "run/revision-record-index.jsonl", userTools: "service/user-tools.jsonl",
} as const;

/**
 * UI-01: the flow label at the end of a project card's time line (flag on only). The page shows it as one piece
 * (post-M8 fix A2.2: `white-space: nowrap`, the separating space outside it): a long time line moves the whole
 * label to the next line instead of breaking it at the hyphen of "read-only" or after its dot.
 */
export function lightweightFlowLabel(item: { id: string; lwSummary?: unknown }, flagOn: boolean): string | null {
  if (!flagOn) return null;
  return item.lwSummary ? "Lightweight" : "v4 · read-only";
}

export function lightweightDeleteAllConfirmTitle(flagOn: boolean): string | null {
  return flagOn ? "Click again to move lightweight projects, including archived ones, to the Windows Recycle Bin and archive eligible legacy projects." : null;
}

/**
 * The chip class of a lightweight stage (FP-W02): only a full delivery adds the completion fill. The existing
 * neutral "delivered" class stays on incomplete deliveries and inherited records; the current stage keeps
 * "current" in every state (a technical pause included); upcoming stays "upcoming". This is file delivery,
 * not a scientific pass, and does not reuse the legacy "done" class.
 */
export function lightweightChipClass(session: LightweightSession, stageId: string): string {
  const stage = session.lwProjection.stages.find(item => item.id === stageId);
  if (stage?.state === "delivered") return "delivered delivered-complete";
  return stage?.tone === "current" ? "current" : stage?.tone === "upcoming" ? "upcoming" : "delivered";
}

/** The phase card class of a lightweight task: current when it holds the current stage, otherwise neutral (never "done"). */
export function lightweightPhaseClass(session: LightweightSession, phaseId: string): string {
  return session.lwProjection.stages.some(stage => stage.phase === phaseId && stage.tone === "current") ? "current" : "delivered";
}

/** UI-04: the chip title of a delivered lightweight stage ("Delivered · flow definition x.y.z · build … · time"). */
export function lightweightChipTitle(session: LightweightSession, stageId: string): string | undefined {
  return session.lwProjection.stages.find(item => item.id === stageId)?.title ?? undefined;
}

/**
 * Copy Path (FP-A04): the backend verifies the file inside the task directory and returns its absolute path;
 * the page checks that the answer is the file it asked for and lies inside this task before writing it to the
 * clipboard. A path the page made up is never sent or copied.
 */
export async function copyLightweightPath(session: LightweightSession, relative: string): Promise<string> {
  const location = await lightweightClient.fileLocation(session.id, relative);
  const root = session.workspacePath;
  const inside = typeof location.absolutePath === "string" && /^(?:[A-Za-z]:[\\/]|\/|\\\\)/.test(location.absolutePath)
    && (!root || location.absolutePath.toLowerCase().startsWith(root.toLowerCase()));
  if (location.path !== relative || !inside || Array.from(location.absolutePath).some(character => character.charCodeAt(0) < 32))
    throw new Error("The backend returned a different or unverified file location; nothing was copied.");
  await navigator.clipboard.writeText(location.absolutePath);
  return location.absolutePath;
}

/** UI-20: the registration of a listed lightweight file (origin label, in use or no longer used), or null for other documents. */
export function lightweightDocument(document: SessionDocument): LightweightDocument["lwFile"] | null {
  return "lwFile" in document ? (document as LightweightDocument).lwFile : null;
}

/** The normal page starts research from a registered source, not from search results or an unsent draft. */
export function lightweightStartSourceRefusal(session: LightweightSession): string | null {
  const { stageId, machine, openCall } = session.lwProjection;
  if (stageId !== "reference_intake" || machine.kind !== "waiting_user" || machine.reason !== "not_started" || openCall) return null;
  const hasSource = session.documents.some(({ lwFile: file }) => {
    if (file.status !== "in_use" || file.bytes <= 0 || file.requestedBy !== "user") return false;
    return (file.origin === "user_provided" && file.path.startsWith("uploads/"))
      || (file.origin === "retrieved" && /^sources\/acquire-[^/]+\/(?:paper\.pdf|source\.(?:tar|tex)(?:\.gz)?)$/.test(file.path));
  });
  return hasSource ? null : "Send an arXiv identifier or upload a source paper before starting research.";
}

/**
 * UI-20: the statistics line of a listed lightweight file, from its registration: the original byte count, as
 * the approved mock shows it ("210 bytes"; the same form as the v4 source rows). The registration records no
 * page or character count, so none is shown (the original formatDocumentStats would print the projection's
 * placeholder zeros as "source | 0 chars" or "0 pages | 0 chars"; M6 review, batch 4). Null for other documents.
 */
export function lightweightDocumentStats(document: SessionDocument): string | null {
  const file = lightweightDocument(document);
  return file ? `${file.bytes} bytes` : null;
}

/**
 * The notice after the original Stop button on a lightweight task. The button keeps its original meaning, stop the
 * current request (feature list FP-R03, FP-R09; the original runtime's Stop cancelled the request in flight): it sends
 * cancel (M6 review, second pass), which aborts the call in flight and turns Auto off; the run then waits for the user
 * (user_stopped) and can be resumed. A call the provider may have received has an unknown outcome: resume checks it
 * and never sends it again by itself (charter 7.1, 9.3). `session` is the view the cancel answered with; its Auto state
 * (runConfig.autoInThisProcess, M5 decision) is what the notice reports. Whether a call was in flight is not read from
 * it: by the time the cancel answers, the aborted call may already have ended.
 */
export function lightweightStopNotice(session: LightweightSession): string {
  const auto = session.lwProjection.runConfig.autoInThisProcess ? "" : " and Auto is off";
  return `Request stopped: any call in flight was aborted${auto}. The run waits for you; type resume, then Send, to continue. `
    + "A call the provider may have received is checked first and is never sent again without your choice.";
}

/**
 * Send while a lightweight task's request runs (M6 review): the composer already sends the interrupt
 * commands pause and stop while the task is busy (submitSessionTurn), so Send is enabled for exactly those
 * drafts (a typed pause keeps the call in flight and saves its answer uncommitted; a typed stop aborts it, as
 * the Stop button does). Any other text keeps Send disabled while the request runs, as on the original page;
 * other tasks are unchanged.
 */
export function lightweightInterruptDraft(session: LightweightSession | null, draft: string): boolean {
  if (!session) return false;
  const command = lightweightChatCommand(draft);
  return command === "pause" || command === "stop";
}

/**
 * Auto off could not be saved (the backend's 500 AutoOffNotSaved, M6 review): Auto is held off in this process
 * (runConfig.autoInThisProcess false, which the Auto buttons show) while control.json still says it is on
 * (runConfig.auto). Off stays sendable for such a task, as that answer asks ("send Auto off again to save it").
 */
export function lightweightAutoOffUnsaved(session: object | null | undefined): boolean {
  const runConfig = session && "lwProjection" in session ? (session as LightweightSession).lwProjection?.runConfig : null;
  return Boolean(runConfig?.auto && !runConfig.autoInThisProcess);
}

/**
 * UI-22 (M6 review, batch 5): why composer text that is not a command is not sent to the task taskId, or null when it
 * may be sent. A manual answer is imported only for the call that waited when the text was written (charter section
 * 9.3: "only for the same call"): the binding of the last edit (lightweightDraftBinding; null when the text was not
 * edited in this page) must name this task and the call waiting now. Text last edited while another project was open
 * (the page's one composer keeps its text across a project switch) is never this task's manual answer (M6 review,
 * second pass). Free text with no call waiting, then or now, is sent (the backend answers it with the UI-19 hint).
 */
export function lightweightManualDraftRefusal(binding: { sessionId: string | null; waitingCallId: string | null } | null, taskId: string,
  waitingCallId: string | null): string | null {
  const elsewhere = binding !== null && binding.sessionId !== taskId;
  if (elsewhere && waitingCallId)
    return `This text was last edited while another project was open, not while call ${waitingCallId} of this task waited for its manual answer. It was not sent, so it is not imported as that call's answer. To answer call ${waitingCallId}, edit or paste the answer again, then Send.`;
  const boundCallId = elsewhere ? null : binding?.waitingCallId ?? null;
  if (boundCallId === waitingCallId) return null;
  if (!waitingCallId) return `This text was written as the manual answer of call ${boundCallId}, which no longer waits for one (it was answered or ended). It was not sent.`;
  if (!boundCallId) return `This text was written before call ${waitingCallId} began waiting for its manual answer. It was not sent. To import it as that call's answer, edit or paste it again, then Send.`;
  return `This text was written while call ${boundCallId} waited for its manual answer; call ${waitingCallId} waits now. It was not sent, so it is not imported as another call's answer. To answer call ${waitingCallId}, edit or paste the answer again, then Send.`;
}

/** UI-20: the confirmation of the × on a lightweight file: it is no longer used in later requests, and its original is kept. */
export function lightweightFileUnuseConfirmation(name: string): string {
  return `Stop using "${name}" in later requests? The original file is kept.`;
}

/**
 * UI-20 (post-M8 sweep, M6-18): the accessible name of the × on a listed lightweight file, flag on: what it does, as its
 * title and confirmation say (the file is no longer used; the original is kept), so a screen reader does not read out
 * "Delete". Null for other documents and with the flag off, which keep the original "Delete <name>". Not shown on screen.
 */
export function lightweightFileButtonLabel(document: SessionDocument, lightweightEnabled: boolean): string | null {
  return lightweightEnabled && lightweightDocument(document) ? `Stop using ${document.name} (original kept)` : null;
}

const EDIT_KIND_WORDS: Record<string, string> = { original: "as delivered", edit: "saved by you", external_edit: "changed outside the app", redo_restore: "restored by a redo", baseline: "first checksum" };

/**
 * UI-09 (M13a, the coordinator's ruling on part E's handoff, section 5 item 2; decision D6): when a change made outside the app is
 * registered. Before the Final Report is delivered, the engine registers it while it prepares the next request. Once it is delivered no
 * request is prepared: the service registers it at the start of the next local action (service.ts registerLocalChanges: the sync of the
 * local part of the Final Report after an edit saved in the app, at the end of a PDF job and at the backend's start, and a manuscript PDF
 * build), and does nothing while a redo is pending (that redo's next request registers it). From the view's deliveries and pending redo.
 */
export function lightweightOutsideChangesAfterFinalReport(projection: Pick<LightweightProjection, "deliveries" | "redo">): boolean {
  return projection.deliveries.some(delivery => delivery.stageId === FINAL_REPORT_STAGE_ID) && !projection.redo.pending;
}
const FINAL_REPORT_STAGE_ID = "final_report";

/**
 * UI-09: the version line of an authoritative file (its edit chain), or null when it was never changed. A change outside the app not
 * registered yet is named with when it will be (afterFinalReport: lightweightOutsideChangesAfterFinalReport).
 */
export function lightweightEditLine(file: LightweightEditFile | undefined, afterFinalReport: boolean): string | null {
  if (!file) return null;
  const changes = file.versions.filter(item => item.kind === "edit" || item.kind === "external_edit" || item.kind === "redo_restore");
  const last = changes.length ? changes[changes.length - 1] : undefined;
  const parts: string[] = [];
  if (last) parts.push(`Version ${last.version ?? "?"} · ${last.kind === "edit" && last.editor === "test-driver" ? "saved by a test driver" : EDIT_KIND_WORDS[last.kind] ?? last.kind} · ${lightweightClock(last.at)}`);
  if (file.unregisteredChange) parts.push(afterFinalReport ? "changed outside the app since; registered when the app next saves an edit or builds a PDF for this task, or starts again"
    : "changed outside the app since; registered when the next request is prepared");
  return parts.length ? parts.join(" · ") : null;
}

// ---------------------------------------------------------------- M12a part C: usage, budget and the limits of §9.1 (UI-10, UI-13)

const count = (value: number) => value.toLocaleString("en-US");
const plural = (value: number, word: string) => `${count(value)} ${word}${value === 1 ? "" : "s"}`;
/** "unknown (<reason>)": the reasons the backend gives, never 0 and never an estimate (charter 9.2). */
const unknownText = (reasons: readonly (string | null | undefined)[] | undefined) => {
  const given = (reasons ?? []).filter((reason): reason is string => Boolean(reason && reason.trim()));
  return `unknown (${given.length ? given.join("; ") : "the backend gave no reason"})`;
};

/** A duration in words (display only): milliseconds under a second, seconds, minutes and seconds, hours and minutes. */
export function lightweightDuration(ms: number): string {
  if (ms < 1000) return `${Math.max(0, Math.round(ms))} ms`;
  const seconds = Math.floor(ms / 1000);
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min${seconds % 60 ? ` ${seconds % 60} s` : ""}`;
  return `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ""}`;
}

/** An amount in the currency of the declared prices, as the engine writes it (at most four decimals; a tiny amount in two significant digits). */
export function lightweightAmount(value: number, currency: string | null | undefined): string {
  const shown = value !== 0 && Math.abs(value) < 0.0001 ? value.toPrecision(2) : String(Number(value.toFixed(4)));
  return currency ? `${shown} ${currency}` : shown;
}

/**
 * Calls and usage of a task in words (UI-13 preview, UI-15 linked-run card; moved here from LightweightLinkedRun.tsx in M12a part C):
 * usage the provider did not report is unknown, never zero. M12a: the API cost at the declared prices (the manual calls apart, with no
 * API charge recorded by this application) and the active time, or "unknown (<reason>)"; a record or backend without them names neither.
 */
export function lightweightConsumptionText(figures: LightweightConsumption): string {
  const tokens = figures.inputTokens === null || figures.outputTokens === null
    ? "input and output tokens unknown (historical storage supplied no reliable accounting)"
    : `${count(figures.inputTokens)} input and ${count(figures.outputTokens)} output tokens reported`;
  const requests = figures.requestsSent === null ? `requests sent ${unknownText(figures.unknown?.requests)}` : `${plural(figures.requestsSent, "request")} sent`;
  const base = `${requests}, ${tokens}`
    + (figures.callsWithoutUsage === null ? ", count of calls without usage unknown" : figures.callsWithoutUsage ? `, usage unknown for ${plural(figures.callsWithoutUsage, "call")}` : "");
  const manual = figures.manualCalls ? ` (${plural(figures.manualCalls, "manual call")} with no API charge recorded by this application)` : "";
  // No API call sent: no API cost (never "cost 0" for manual calls, decision D12).
  const noApiCall = figures.cost === 0 && figures.requestsSent !== null && figures.requestsSent - (figures.manualCalls ?? 0) <= 0;
  const cost = figures.cost === undefined ? ""
    : noApiCall ? `, no API call${manual}`
      : `, API cost ${figures.cost === null ? unknownText(figures.unknown?.cost) : `${lightweightAmount(figures.cost, figures.currency)} at the declared prices`}${manual}`;
  const time = figures.elapsedMs === undefined ? "" : `, active time ${figures.elapsedMs === null ? unknownText(figures.unknown?.time) : lightweightDuration(figures.elapsedMs)}`;
  return `${base}${cost}${time}`;
}

const budgetFigure = (item: LightweightBudgetItem, value: number, currency: string | null) =>
  item === "requests" ? plural(value, "request") : item === "cost" ? lightweightAmount(value, currency) : lightweightDuration(value);

/** The tokens of the usage line: the provider's counts, or unknown when a sent call reported none (the known part named as such). */
function tokensText(input: number | null, output: number | null, withUsage: number, withoutUsage: number): string {
  if (input === null || output === null) return "tokens unknown (historical storage supplied no reliable accounting)";
  if (!withoutUsage) return `${count(input + output)} tokens (provider-reported)`;
  return `tokens ${unknownText([`no provider-reported usage for ${plural(withoutUsage, "call")}${withUsage ? `; ${count(input + output)} reported for ${plural(withUsage, "other call")}` : ""}`])}`;
}

/**
 * UI-10 (mock s10a; charter 9.2): the usage line under the session title, in the order of the mock: calls, the provider's tokens, cost,
 * active time, the budget (what is left) and the writing reserve. Every figure is the view's (usage); an unknown one is "unknown
 * (<reason>)" with the backend's reason, never 0 and never an estimate; a budget item the engine does not apply says so with its
 * reason (the page does not judge it again). From an older backend without usage: the calls and tokens of this run's account only;
 * null when there is neither (the line is not shown).
 * M12a review fix batch 8 (finding 25; mock s10a: a linked run writes "this run"): a linked run's line begins "Usage of this run": its
 * usage is its own account, which its own budget counts (D18). The account before it is the UI-15 Linked run card's ("Before this run");
 * the page adds no two accounts up (that one is the inheritance record's, its cost at the prices declared when it was written).
 */
export function lightweightUsageText(projection: Pick<LightweightProjection, "usage" | "usageUnreadable" | "thisRun">
  & Partial<Pick<LightweightProjection, "linkedRun" | "linkedRunUnreadable">>): string | null {
  const usage = projection.usage;
  const head = projection.linkedRun || projection.linkedRunUnreadable ? "Usage of this run" : "Usage";
  if (!usage) {
    if (projection.usageUnreadable) return `${head} · ${unknownText([projection.usageUnreadable])}`;
    const run = projection.thisRun;
    if (!run) return null;
    const calls = run.requestsSent === null ? `calls ${unknownText(run.unknown?.requests)}` : plural(run.requestsSent, "call");
    const tokens = run.requestsSent === null || run.callsWithoutUsage === null
      ? "tokens unknown (historical storage supplied no reliable accounting)"
      : tokensText(run.inputTokens, run.outputTokens, Math.max(0, run.requestsSent - run.callsWithoutUsage), run.callsWithoutUsage);
    return `${head} · ${calls} · ${tokens}`;
  }
  const parts = [`${head} · ${plural(usage.calls.sent, "call")}`, tokensText(usage.tokens.input, usage.tokens.output, usage.tokens.callsWithUsage, usage.tokens.callsWithoutUsage)];
  const { cost, time } = usage;
  const manual = cost.manualCalls ? `${plural(cost.manualCalls, "manual call")} with no API charge recorded by this application` : "";
  if (cost.amount === null) parts.push(`cost ${unknownText(cost.reasons)}${manual ? `; ${manual}` : ""}`);
  else if (!cost.apiCalls) parts.push(`cost: no API call${manual ? `; ${manual}` : ""}`);
  else parts.push(`cost ${lightweightAmount(cost.amount, cost.currency)} at the prices declared now${manual ? `; ${manual}` : ""}`);
  parts.push(`active time ${time.activeMs === null ? unknownText(time.reasons) : lightweightDuration(time.activeMs)}`);
  const budget = usage.budget;
  if (!budget) parts.push(`budget ${unknownText([usage.budgetUnreadable])}`);
  else {
    // Each item set: its limit and what is left (mock s10a: "40 requests, 26 left"); an item the engine does not apply says so (its
    // usage is unknown, as the cost or active time above says with the backend's reason).
    // M12a review fix batch 2: a cost budget or writing reserve of cost read in another currency than the prices are declared in now is
    // shown in its own currency and is not applied for that reason (the view's), not because the cost is unknown.
    const currencyOf = usage.costCurrency ?? null;
    const items = LIGHTWEIGHT_BUDGET_ITEMS.filter(item => budget[item].limit !== null).map(item => {
      const state = budget[item];
      const own = item === "cost" ? currencyOf?.budget ?? null : null;
      const limit = item === "requests" ? plural(state.limit!, "request") : `${item} ${budgetFigure(item, state.limit!, own?.notApplied ? own.readIn : cost.currency)}`;
      if (own?.notApplied) return `${limit} cannot be applied (${own.notApplied})`;
      if (!state.applies) return `${limit} cannot be applied (${item === "cost" ? "the cost" : "the active time"} is unknown)`;
      const left = state.remaining === null ? unknownText([state.reason]) : item === "requests" ? count(state.remaining) : budgetFigure(item, state.remaining, cost.currency);
      return `${limit}, ${left} left`;
    });
    parts.push(items.length ? `budget ${items.join("; ")}` : "budget not set");
    const reserve = usage.reserve;
    const kept = reserve ? LIGHTWEIGHT_BUDGET_ITEMS.filter(item => reserve[item].total !== null).map(item => {
      const { total, held } = reserve[item];
      const own = item === "cost" ? currencyOf?.reserve ?? null : null;
      if (own?.notApplied) return `${item} ${budgetFigure(item, total!, own.readIn)} (not applied)`;
      const figure = held === total ? budgetFigure(item, total!, cost.currency) : `${budgetFigure(item, held, cost.currency)} of ${budgetFigure(item, total!, cost.currency)} kept`;
      const named = item === "requests" ? figure : `${item} ${figure}`;
      return budget[item].applies ? named : `${named} (not applied)`;
    }) : [];
    if (kept.length) parts.push(`writing reserve ${kept.join("; ")}`);
  }
  return parts.join(" · ");
}

/** The budget values of Run settings and of exit adjust_budget as the inputs show them: a number as text, empty when not set; time in minutes. */
export const lightweightBudgetInput = (value: number | null | undefined, unit: "count" | "minutes" = "count"): string =>
  value === null || value === undefined ? "" : unit === "minutes" ? String(Number((value / 60_000).toFixed(4))) : String(value);

/**
 * A budget input as the page sends it (decision D22, D24): empty is null (not set); a number is sent as a number (minutes as whole
 * milliseconds); anything else is sent as typed, so the engine's check names the problem (the page never judges a value itself).
 */
export function lightweightBudgetValue(text: string, unit: "count" | "minutes" = "count"): LightweightBudgetValue {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const value = Number(trimmed);
  if (!Number.isFinite(value)) return trimmed;
  return unit === "minutes" ? Math.round(value * 60_000) : value;
}

/**
 * A time input as the page sends it (review ruling G2): while its text is still the prefilled rendering of the saved milliseconds
 * (lightweightBudgetInput, minutes rounded to four places), exactly the saved milliseconds; only an edited field is converted from minutes.
 */
export function lightweightBudgetTimeValue(text: string, savedMs: number | null | undefined): LightweightBudgetValue {
  return text === lightweightBudgetInput(savedMs, "minutes") ? savedMs ?? null : lightweightBudgetValue(text, "minutes");
}

/**
 * A cost input's prefilled text (M12a review fix batch 10, recheck of findings 9 and 12): the saved value as lightweightBudgetInput gives
 * it; when that value is set but not applied for its currency (the view's usage.costCurrency.<budget|reserve>.notApplied: given in another
 * currency than the prices are declared in now, or the price file cannot be read), the value with the currency it is read in ("12 JPY"),
 * and kept: that text. A cost input whose text is still its kept text is not sent (lightweightCostValue), so the value stays with the
 * currency it was given in; any edit restates it in the currency declared now (the engine keeps a cost value sent with that currency).
 * M12a review fix batch 11 (recheck): the page leaves out any cost input whose text is still its prefilled text (kept or not); kept
 * marks the value not applied for its currency, under which the reason is written.
 */
export function lightweightCostInput(value: number | null | undefined, currency: LightweightCostValueCurrency | null | undefined): { text: string; kept: string | null } {
  if (value === null || value === undefined || !currency?.notApplied) return { text: lightweightBudgetInput(value), kept: null };
  const text = currency.readIn ? `${String(value)} ${currency.readIn}` : String(value);
  return { text, kept: text };
}

/**
 * A cost input as the page sends it: not at all (undefined) while its text is still the text it was prefilled with (lightweightCostInput's
 * text); else as typed. M12a review fix batch 11 (recheck): the page passes the prefilled text, not only the kept text, so a cost value is
 * sent only when edited. An input left as prefilled is then never re-saved in another currency, also when the declared currency changes
 * after the form took its prefills and before the page's next poll prefills it again (the engine keeps a cost value sent with the currency
 * declared when it is saved). prefill null or absent: nothing was prefilled, the text is sent as typed.
 */
export const lightweightCostValue = (text: string, prefill: string | null | undefined): LightweightBudgetValue | undefined =>
  prefill !== null && prefill !== undefined && text === prefill ? undefined : lightweightBudgetValue(text);

/**
 * The cost budget's currency state the open exit form of the pause panel is keyed on (UI-02; M12a review fix batch 11, recheck): why the
 * saved cost budget is not applied for its currency (usage.costCurrency.budget.notApplied; null: applied, or not set), as last read. A view
 * that does not give it (usage.costCurrency null, with budgetUnreadable, while control.json cannot be read; or a backend without it) keeps
 * the state read before, so such a poll opens no form again with that view's empty prefills, nor again when the budget can be read as before.
 */
export const lightweightCostBudgetState = (previous: string | null, read: LightweightCostValueCurrency | null | undefined): string | null =>
  read ? read.notApplied ?? null : previous;

/**
 * The key of the open exit form in the pause panel (UI-02; M12a review fix batch 11 and its recheck): the exit, and for a form with a cost
 * input (adjust_budget) the cost budget's currency state (lightweightCostBudgetState), so a change of the declared currency opens that form
 * again with new prefills (its other unsaved edits reset, as in Run settings' budget form). A form without a cost input (the manual
 * answer's call ID and text, a model choice) is not opened again: what the user typed stays across such a change.
 */
export const lightweightExitFormKey = (exit: Pick<LightweightPauseExit, "id" | "fields">, costBudgetState: string | null): string =>
  JSON.stringify([exit.id, exit.fields.costLimit ? costBudgetState : null]);

/** The six budget inputs of Run settings as typed (time in minutes). */
export type LightweightBudgetFields = Record<"requestLimit" | "costLimit" | "timeLimit" | "writingReserveRequests" | "writingReserveCost" | "writingReserveTime", string>;
/**
 * The saved time budget and time reserve (milliseconds) the time inputs were prefilled from (review ruling G2); absent: not set. M12a
 * review fix batch 10: the text of each cost input that is not sent while left so; batch 11 (recheck): costLimitPrefill and
 * writingReserveCostPrefill, the text each cost input was prefilled with (lightweightCostInput's text; before, only the kept text of a
 * value not applied for its currency).
 */
export type LightweightSavedBudgetTimes = { timeLimitMs?: number | null; writingReserveTimeMs?: number | null; costLimitPrefill?: string | null; writingReserveCostPrefill?: string | null };
/**
 * The six budget values of Run settings as one PUT run-config (decision D22: one request, all or nothing). A time field whose text is
 * still its prefilled rendering sends the saved milliseconds unchanged (review ruling G2). M12a review fix batch 10: a cost field whose
 * text is still its kept text is left out, so a value given in another currency is never re-saved in the one declared now (a budget
 * given in one currency is never read in another) when only another budget is changed. Batch 11 (recheck): any cost field whose text is
 * still its prefilled text is left out, so neither is one prefilled before a change of the declared currency that the page has not polled.
 */
export function lightweightBudgetSettings(fields: LightweightBudgetFields, saved: LightweightSavedBudgetTimes = {}) {
  const costLimit = lightweightCostValue(fields.costLimit, saved.costLimitPrefill);
  const writingReserveCost = lightweightCostValue(fields.writingReserveCost, saved.writingReserveCostPrefill);
  return {
    requestLimit: lightweightBudgetValue(fields.requestLimit), ...(costLimit === undefined ? {} : { costLimit }), timeLimitMs: lightweightBudgetTimeValue(fields.timeLimit, saved.timeLimitMs),
    writingReserveRequests: lightweightBudgetValue(fields.writingReserveRequests), ...(writingReserveCost === undefined ? {} : { writingReserveCost }),
    writingReserveTimeMs: lightweightBudgetTimeValue(fields.writingReserveTime, saved.writingReserveTimeMs),
  };
}

/** Save budget (decision D22): the six budget values of the form in one PUT run-config through the page client (all or nothing). */
export function lightweightSaveBudget(client: Pick<LightweightClient, "setRunConfig">, taskId: string, fields: LightweightBudgetFields, saved: LightweightSavedBudgetTimes = {}): Promise<LightweightSession> {
  return client.setRunConfig(taskId, lightweightBudgetSettings(fields, saved));
}

/**
 * Charter 9.1 (decision D23): the single-request output setting, the transport size guard and the task's cumulative budget are
 * different things, shown as three read-only texts in Run settings; the guard is in bytes (never tokens). From the view's limits.
 */
export function lightweightLimitTexts(limits: LightweightChannelLimits): { output: string; transport: string; budget: string } {
  const guard = limits.transportGuard;
  return {
    output: `Output per request: ${limits.outputTokens.sent && limits.outputTokens.value !== null ? `at most ${count(limits.outputTokens.value)} output tokens, sent with each request.` : limits.outputTokens.note}`,
    transport: `Transport guard: a request of at most ${count(guard.requestBytes)} bytes, an HTTP JSON body of at most ${count(guard.httpJsonBytes)} bytes, an answer of at most ${count(guard.responseBytes)} bytes; each call has a deadline of ${lightweightDuration(limits.callDeadlineMs)} (+30m or +1h while it runs).${limits.note ? ` ${limits.note}` : ""}`,
    budget: "Task budget: the requests, cost and active time below count the whole task; it is neither the output setting nor the transport guard.",
  };
}
