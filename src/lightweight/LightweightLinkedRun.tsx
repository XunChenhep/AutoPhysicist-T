// Linked runs in the Artifact Actions panel of a lightweight task (implementation plan M10a item 5; interface adaptation
// UI-13 "Create linked run from here…" with its preview, UI-15 the Inherited stages; charter 11). The entry is on each
// card of a saved stage boundary; the preview is a pure read (GET linked-runs/preview) and lists what is inherited, the
// historical judgements and the limits found, the consumption so far and the new run's configuration; creating the run
// is the one write (POST linked-runs), after which the page opens the new task, which waits for the user with Auto off
// and nothing sent. Inherited stages are shown as "Inherited" with their source task, never as delivered in this run.
// M11a part C (owner's decision of 2026-09-29, "一般来说不要动UI"): the elements added beyond the agreed forms are removed
// (the dialog's Save checkpoint (ZIP) link; Open inheritance list, Open body, Open PDF and Issues and revisions on the
// inherited cards); what they gave stays in the API (GET export.zip?boundary=, the file routes). M11a review (chunk 4): the
// preview's New run configuration also names the reviewer model and the program execution the new run starts with (text only).
// M12a part C (UI-13 registration, charter 11, decisions C4 and D18; text only): the consumption text (display.ts) adds the API cost
// and the active time; the new run's configuration adds its cost and time budgets, their writing reserves and how the defaults were
// derived (budgetNotes); the origin's cost and time budgets and what the linked runs hold of them. An older backend names none of them.
import { useEffect, useRef, useState } from "react";
import { lightweightClient } from "./client";
import { lightweightAmount, lightweightConsumptionText, lightweightDuration } from "./display";
import { lightweightClock, type LightweightSession } from "./projection";
import type { LightweightLinkPreview } from "./types";

const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);
const count = (value: number) => value.toLocaleString("en-US");
const plural = (value: number, word: string) => `${count(value)} ${word}${value === 1 ? "" : "s"}`;
/** A cost or time budget in words ("not set" when null); undefined (an older backend or record): nothing. */
const costBudget = (value: number | null | undefined, currency: string | null | undefined) => value === undefined ? null : value === null ? "not set" : lightweightAmount(value, currency);
const timeBudget = (value: number | null | undefined) => value === undefined ? null : value === null ? "not set" : lightweightDuration(value);

/**
 * UI-13: the historical conclusions and the verification limits of a preview, one item per limit (kind and detail).
 * Its own component (M10a review, batch 3) so that the page tests render it with a preview that has limits.
 */
export function LinkedRunPreviewLimits({ preview }: { preview: LightweightLinkPreview }) {
  return <details open data-lw-preview-historical=""><summary>Historical conclusions and limits ({plural(preview.limits.length, "limit")})</summary>
    <p className="muted">{preview.historical}</p>
    {preview.limits.length ? <ul>{preview.limits.map((limit, index) => <li key={index} className="muted" data-lw-limit={limit.kind}>{`${limit.kind}: ${limit.detail}`}</li>)}</ul>
      : <p className="muted">No verification limit was found.</p>}
  </details>;
}

/**
 * UI-13: the new run's configuration in the preview (charter 11). Its own component (M11a review, chunk 4) so that the page
 * tests render it; the text now also names the reviewer model of the review stages and the program execution the new run
 * starts with (charter 8.1: the review stages are not switched to the author model unseen). Text only, no control.
 */
export function LinkedRunNewConfig({ preview }: { preview: LightweightLinkPreview }) {
  const run = preview.newRun;
  const execution = run.execution;
  const currency = preview.consumption.origin.currency ?? preview.consumption.cumulative.currency;
  // M12a (D18): the cost and time budgets and their writing reserves, when the backend gives them.
  const budgets = [
    ...(costBudget(run.costLimit, currency) !== null ? [`cost budget ${costBudget(run.costLimit, currency)}`] : []),
    ...(timeBudget(run.timeLimitMs) !== null ? [`time budget ${timeBudget(run.timeLimitMs)}`] : []),
  ];
  const reserves = [
    ...(costBudget(run.writingReserveCost, currency) !== null ? [`writing reserve cost ${costBudget(run.writingReserveCost, currency)}`] : []),
    ...(timeBudget(run.writingReserveTimeMs) !== null ? [`writing reserve time ${timeBudget(run.writingReserveTimeMs)}`] : []),
  ];
  return <details open data-lw-preview-config=""><summary>New run configuration</summary>
    <p className="muted">{[`model ${run.modelId ?? "configured model"}`, `request budget ${run.requestLimit ?? "not set"}${preview.consumption.origin.requestLimit !== null && run.requestLimit !== null ? (preview.consumption.linkedRuns?.length ? " (what this task's budget leaves after its requests and its linked runs)" : " (what this task's budget leaves)") : ""}`,
      ...budgets, `round cap ${run.roundCap}`, `writing reserve ${run.writingReserveRequests ?? "not set"}`, ...reserves, `pause after ${run.stopAfterStageId ?? "no boundary"}`, "Auto off",
      ...(run.reviewerModelId !== undefined ? [`reviewer model ${run.reviewerModelId ?? "none (the author model)"}`] : []),
      ...(run.execution !== undefined ? [`program execution ${execution ? `${execution.pythonExecutable ?? "detected interpreter"}, time limit ${count(execution.timeoutMs)} ms, output limit ${count(execution.outputBytes)} bytes` : "not configured (detected interpreter, default limits)"}`] : [])].join(" · ")}</p>
    {run.budgetNotes?.length ? <p className="muted" data-lw-preview-budget-notes="">{run.budgetNotes.join(" ")}</p> : null}
    <p className="muted">{preview.afterCreation}</p>
  </details>;
}

/** M12a (D18): the origin's cost and time budgets after its request budget (nothing from an older backend or record). */
function originBudgetsOf(origin: LightweightLinkPreview["consumption"]["origin"]): string {
  const cost = costBudget(origin.costLimit, origin.currency), time = timeBudget(origin.timeLimitMs);
  return `${cost !== null ? `; cost budget: ${cost}` : ""}${time !== null ? `; time budget: ${time}` : ""}`;
}
const originBudgets = (preview: LightweightLinkPreview) => originBudgetsOf(preview.consumption.origin);

/** M12a (D18): what a linked run holds of the origin's cost and time budgets (unknown when its usage is not known; nothing before M12a). */
function linkedRunHolds(item: NonNullable<LightweightLinkPreview["consumption"]["linkedRuns"]>[number], currency: string | null | undefined): string {
  const cost = item.costLimit === undefined && item.costCharged === undefined ? ""
    : `, cost ${item.costCharged === null || item.costCharged === undefined ? "held unknown (its cost is not known)" : `${lightweightAmount(item.costCharged, currency)} held`}`;
  const time = item.timeLimitMs === undefined && item.timeChargedMs === undefined ? ""
    : `, time ${item.timeChargedMs === null || item.timeChargedMs === undefined ? "held unknown (its active time is not known)" : `${lightweightDuration(item.timeChargedMs)} held`}`;
  return `${cost}${time}`;
}

/** UI-13: the preview of a linked run from one boundary, with Create linked run and Cancel. */
function LinkedRunDialog({ session, stageId, label, onOpenTask, onClose }: {
  session: LightweightSession; stageId: string; label: string; onOpenTask?: (next: LightweightSession) => void; onClose: () => void;
}) {
  const [preview, setPreview] = useState<LightweightLinkPreview | null>(null);
  const [status, setStatus] = useState("Reading what a linked run from here would inherit...");
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  useEffect(() => {
    const controller = new AbortController();
    void lightweightClient.linkPreview(session.id, stageId, controller.signal).then(value => { if (!controller.signal.aborted) { setPreview(value); setStatus(""); } })
      .catch(failure => { if (!controller.signal.aborted) setStatus(`The preview could not be read: ${errorText(failure)} Nothing was created.`); });
    return () => controller.abort();
  }, [session.id, stageId]);
  async function create() {
    if (inFlight.current || !preview) return;
    inFlight.current = true; setBusy(true); setStatus("");
    // M10a review, batch 2: bound to this preview (refused, 409, when the boundary stage was delivered again since).
    const bound = preview.boundaryDeliveredAt !== undefined ? { boundaryDeliveredAt: preview.boundaryDeliveredAt } : {};
    // The page sends no budget values: the new run takes the defaults the preview shows. M12a review fix batch 11: while model-prices.json
    // cannot be read, an origin with a cost budget derives one, so this creation fails as a storage error (shown below, nothing created);
    // the preview's budget note says so (only the API can create one meanwhile, with costLimit: null). No control is added here.
    try { const next = await lightweightClient.createLinkedRun(session.id, { boundaryStageId: stageId, ...bound }); onOpenTask?.(next); onClose(); }
    catch (failure) { setStatus(`Not created: ${errorText(failure)} This task was not changed.`); }
    finally { inFlight.current = false; setBusy(false); }
  }
  const run = preview?.newRun;
  return <div className="workflow-action-card" role="dialog" aria-modal="false" aria-label={`Linked run from after ${label}`} data-lw-linked-run-preview={stageId}>
    <div className="workflow-artifact-card-head"><strong>Linked run from after {label}</strong></div>
    {!preview ? <p role="status" className="muted">{status}</p> : <>
      <p className="muted">A new task inherits stages 1-{preview.boundary.stageNumber} of this task as read-only files (inherited/). This task is not changed.</p>
      <details open data-lw-preview-inherited=""><summary>Inherited content ({plural(preview.inheritedStages.length, "stage")}, {plural(preview.files, "file")}, {count(preview.bytes)} bytes)</summary>
        <ul>{preview.inheritedStages.map(stage => <li key={stage.stageId} className="muted">
          {stage.localNotes.some(note => note.kind === "historical_status")
            ? `${String(stage.stageNumber).padStart(2, "0")} ${stage.label} · stored in ${stage.deliveredInTask} · ${stage.localNotes.find(note => note.kind === "historical_status")!.text} · historical, to be re-checked`
            : `${String(stage.stageNumber).padStart(2, "0")} ${stage.label} · delivered in ${stage.deliveredInTask}${stage.deliveredAt ? ` ${lightweightClock(stage.deliveredAt)}` : ""}${stage.incomplete ? " · incomplete delivery" : ""}`}</li>)}</ul>
      </details>
      <LinkedRunPreviewLimits preview={preview} />
      <details open data-lw-preview-consumption=""><summary>Consumption so far</summary>
        <p className="muted">{`${preview.consumption.origin.taskId}: ${lightweightConsumptionText(preview.consumption.origin)}; its hard request budget: ${preview.consumption.origin.requestLimit ?? "not set"}${originBudgets(preview)}.`}</p>
        {preview.consumption.originInherited && <p className="muted">{`Inherited by it from earlier tasks: ${lightweightConsumptionText(preview.consumption.originInherited)}.`}</p>}
        <p className="muted">{`Cumulative before the new run: ${lightweightConsumptionText(preview.consumption.cumulative)}. The new run keeps its own account.`}</p>
        {(preview.consumption.linkedRuns?.length ?? 0) > 0 && <p className="muted" data-lw-preview-linked-runs="">{`Linked runs already created from ${preview.consumption.origin.taskId}: ${preview.consumption.linkedRuns!.map(item => `${item.taskId} (budget ${item.requestLimit ?? "not set"}, ${plural(item.requestsSent, "request")} sent${linkedRunHolds(item, preview.consumption.origin.currency)})`).join("; ")}.`}</p>}
      </details>
      {run && <LinkedRunNewConfig preview={preview} />}
      {(preview.afterBoundary.stages.length > 0 || preview.afterBoundary.calls > 0) && <p className="muted" data-lw-preview-after="">
        {`Records of this task after the boundary are listed, not inherited: ${preview.afterBoundary.stages.length} stage${preview.afterBoundary.stages.length === 1 ? "" : "s"}, ${plural(preview.afterBoundary.calls, "call")}, ${plural(preview.afterBoundary.files, "file")}.`}</p>}
      <div className="workflow-action-row">
        <button type="button" disabled={busy} onClick={() => void create()}>{busy ? "Creating..." : "Create linked run"}</button>
        <button type="button" className="ghost" disabled={busy} onClick={onClose}>Cancel</button>
      </div>
      {status && <p role="alert">{status}</p>}
    </>}
  </div>;
}

/** UI-13: "Create linked run from here…" on the card of a saved stage boundary (disabled, with the reason, where none can start). */
export function LinkedRunEntry({ session, stageId, label, onOpenTask }: { session: LightweightSession; stageId: string; label: string; onOpenTask?: (next: LightweightSession) => void }) {
  const [open, setOpen] = useState(false);
  const boundary = session.lwProjection.boundaries.find(item => item.stageId === stageId);
  const available = boundary?.available === true;
  return <>
    <div className="workflow-action-row" data-lw-linked-run-entry={stageId}>
      <button type="button" className="ghost" disabled={!available} aria-expanded={open}
        title={available ? `Preview a linked run that inherits the stages up to ${label}; nothing is created until you confirm.` : `Not available here: ${boundary?.reason ?? "not a saved stage boundary of this task"}.`}
        onClick={() => setOpen(value => !value)}>Create linked run from here…</button>
    </div>
    {open && <LinkedRunDialog session={session} stageId={stageId} label={label} onOpenTask={onOpenTask} onClose={() => setOpen(false)} />}
  </>;
}

/**
 * UI-15: the inherited stages of a linked run (read-only, never "Delivered"), with their source and the accounts. The controls
 * added beyond the agreed form (status lines rewritten) are removed in M11a part C; the files stay readable (inherited/ and the
 * file routes; the inheritance list goes with the requests). The entry "Create linked run from here…" on the boundary card stays
 * (UI-13, the way to a linked run from here).
 */
export function InheritedCards({ session, onOpenTask }: { session: LightweightSession; onOpenTask?: (next: LightweightSession) => void }) {
  const linked = session.lwProjection.linkedRun;
  if (session.lwProjection.linkedRunUnreadable) return <p role="alert" data-lw-inherited-unreadable="">{`The inheritance record of this linked run cannot be read: ${session.lwProjection.linkedRunUnreadable}`}</p>;
  if (!linked) return null;
  const thisRun = session.lwProjection.thisRun;
  return <>
    <article className="workflow-action-card" aria-label="Linked run" data-lw-linked-run="">
      <div className="workflow-artifact-card-head"><strong>Linked run</strong></div>
      <p className="muted workflow-artifact-status">{`Inherited from ${linked.originTaskId} after ${String(linked.boundary.stageNumber).padStart(2, "0")} ${linked.boundary.label} · created ${lightweightClock(linked.createdAt)} · ${plural(linked.files, "file")} in inherited/ (read-only) · ${plural(linked.limits.length, "limit")} recorded`}</p>
      <p className="muted workflow-artifact-status" data-lw-accounts="">{`This run: ${thisRun ? lightweightConsumptionText(thisRun) : "not readable"}. Before this run (${linked.originTaskId}${linked.consumption.originInherited ? " and earlier tasks" : ""}): ${lightweightConsumptionText(linked.consumption.cumulative)}; the budget of ${linked.originTaskId}: ${linked.consumption.origin.requestLimit ?? "not set"}${originBudgetsOf(linked.consumption.origin)}.`}</p>
    </article>
    {linked.stages.map(stage => <article key={stage.stageId} className="workflow-action-card" data-lw-inherited-stage={stage.stageId} aria-label={`${stage.label} inherited`}>
      <div className="workflow-artifact-card-head"><strong>{stage.label}</strong></div>
      <p className="muted workflow-artifact-status" data-lw-status-line="">{stage.statusLine}</p>
      {stage.stageId === linked.boundary.stageId && <LinkedRunEntry session={session} stageId={stage.stageId} label={stage.label} onOpenTask={onOpenTask} />}
    </article>)}
  </>;
}
