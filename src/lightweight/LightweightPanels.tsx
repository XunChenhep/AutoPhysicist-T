// The lightweight elements of the original three-column page (implementation plan M6 items 2 and 5;
// interface adaptation UI-01, UI-02, UI-16, UI-19, UI-21, UI-22 and the Delete All outcome of
// section 3; the hard-budget exit of UI-02). App.tsx mounts them at the agreed touch points only, and only for lightweight tasks or with
// AP_LIGHTWEIGHT_FLOW=1 (config.lightweightFlow); with the flag off none of them renders. They reuse the page's
// existing CSS classes. Reads are GETs of the lightweight routes; writes are the explicit buttons, each one
// request through the lightweight client (release identity, one primary operation per task).
// M187 removes the User goal and Pause after inputs; their stored backend records remain historical data.
// AP-UX-001 also removes ordinary Run settings and Usage; backend safeguards and accounting remain unchanged.
import { useEffect, useRef, useState } from "react";
import type { AuthorProfile, ModelConfig } from "../types";
import { lightweightClient, type LightweightExitInput } from "./client";
import {
  lightweightBudgetInput, lightweightBudgetTimeValue, lightweightBudgetValue, lightweightCostBudgetState, lightweightCostInput, lightweightCostValue, lightweightExitFormKey,
} from "./display";
import { lightweightPauseCallId, lightweightRequestFileHref, type LightweightPauseExit, type LightweightSession } from "./projection";
import type { LightweightAuthorProfile, LightweightBudgetItem } from "./types";
import {
  DECLARED_AUTHOR_KINDS, setLightweightArchiveOutcome, setLightweightDeclaredAuthorKind,
  useLightweightArchiveOutcome, useLightweightDeclaredAuthorKind, useLightweightHint, useLightweightListNotice,
} from "./uiState";

const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);

// ---------------------------------------------------------------- UI-02 technical pause panel

/** The label of a hard-budget technical exit input (UI-02): the cost in the currency of the declared prices. */
const budgetLabel = (item: LightweightBudgetItem, currency: string | null | undefined) =>
  item === "requests" ? "requests" : item === "cost" ? `cost${currency ? ` (${currency})` : ""}` : "time (minutes)";

/**
 * The inputs of an exit that takes parameters (UI-02), opened from the pause panel. M12a (decision D24): adjust_budget shows the three
 * budgets, each optional, prefilled with the current value and clearable to "not set"; exported for the page tests. M12a review fix
 * batch 10 (recheck of findings 9 and 12): a cost budget set but not applied for its currency is prefilled with that currency ("12 JPY"),
 * the reason is written under it, and left so it is not sent (the budget keeps its currency); edited, it is restated in the one declared now.
 * M12a review fix batch 11: the prefills are taken when the form opens; the pause panel keys the form on usage.costCurrency.budget.notApplied
 * too, so a change of the declared currency while it is open opens it again with new prefills.
 * Batch 11 (recheck): that key holds the currency state only for a form with a cost input (lightweightExitFormKey), and keeps the last
 * state read across a view that cannot read control.json (lightweightCostBudgetState); the prefills come again only with the page's next
 * poll (at most 5 s while paused), so the cost input is sent only when edited (lightweightCostValue against its prefilled text), and one
 * left as prefilled is never re-saved in the new currency, also when submitted before that poll.
 */
export function LightweightExitFields({ exit, session, models, onSubmit, onCancel, busy }: {
  exit: LightweightPauseExit; session: LightweightSession; models: ModelConfig[]; busy: boolean;
  onSubmit: (fields: LightweightExitInput) => void; onCancel: () => void;
}) {
  const fields = exit.fields;
  const config = session.lwProjection.runConfig;
  const currency = session.lwProjection.usage?.cost.currency ?? null;
  const [modelId, setModelId] = useState(config.modelId ?? "");
  // M12a (decision D24): each budget prefilled with its current value; emptied, it is sent as null (not set). The time budget left as
  // prefilled is sent as the saved milliseconds (review ruling G2: the minutes shown are rounded).
  const [requestLimit, setRequestLimit] = useState(lightweightBudgetInput(config.requestLimit));
  const costCurrency = session.lwProjection.usage?.costCurrency?.budget ?? null;
  const [costPrefill] = useState(() => lightweightCostInput(config.costLimit, costCurrency));
  const [costLimit, setCostLimit] = useState(costPrefill.text);
  const costValue = lightweightCostValue(costLimit, costPrefill.text);
  const [savedTimeMs] = useState(config.timeLimitMs ?? null);
  const [timeLimit, setTimeLimit] = useState(lightweightBudgetInput(savedTimeMs, "minutes"));
  const [callId, setCallId] = useState(session.lwProjection.openCall?.callId ?? session.lwProjection.manualWait?.callId ?? "");
  const [text, setText] = useState("");
  const [declared, setDeclared] = useState<string>(DECLARED_AUTHOR_KINDS[0].value);
  const missing = (fields.modelId === "required" && !modelId) || (fields.requestLimit === "required" && !/^\d+$/.test(requestLimit.trim()))
    || (fields.callId === "required" && !callId.trim()) || (fields.text === "required" && !text.trim());
  return <form className="workflow-action-card" aria-label={`${exit.label} fields`} onSubmit={event => {
    event.preventDefault();
    if (missing) return;
    onSubmit({ ...(fields.modelId && modelId ? { modelId } : {}), ...(fields.requestLimit ? { requestLimit: lightweightBudgetValue(requestLimit) } : {}),
      ...(fields.costLimit && costValue !== undefined ? { costLimit: costValue } : {}), ...(fields.timeLimitMs ? { timeLimitMs: lightweightBudgetTimeValue(timeLimit, savedTimeMs) } : {}),
      ...(fields.callId ? { callId: callId.trim() } : {}), ...(fields.text ? { text } : {}), ...(fields.declaredAuthorKind ? { declaredAuthorKind: declared } : {}) });
  }}>
    {fields.modelId && <label className="field-label">Model{fields.modelId === "optional" ? " (optional)" : ""}
      <select value={modelId} onChange={event => setModelId(event.target.value)}>
        <option value="">{fields.modelId === "optional" ? "Keep the current model" : "Choose a model"}</option>
        {models.map(model => <option key={model.id} value={model.id}>{model.label}</option>)}
      </select></label>}
    {fields.requestLimit && <label className="field-label">{`Budget · ${budgetLabel("requests", currency)}`}
      <input inputMode="numeric" value={requestLimit} onChange={event => setRequestLimit(event.target.value)} placeholder="not set" /></label>}
    {fields.costLimit && <label className="field-label">{`Budget · ${budgetLabel("cost", currency)}`}
      <input inputMode="decimal" value={costLimit} onChange={event => setCostLimit(event.target.value)} placeholder="not set" /></label>}
    {fields.costLimit && costPrefill.kept !== null && costCurrency?.notApplied
      ? <p className="muted" data-lw-budget-not-applied="cost">{`Cannot be applied: ${costCurrency.notApplied}`}</p> : null}
    {fields.timeLimitMs && <label className="field-label">{`Budget · ${budgetLabel("time", currency)}`}
      <input inputMode="decimal" value={timeLimit} onChange={event => setTimeLimit(event.target.value)} placeholder="not set" /></label>}
    {fields.callId && <label className="field-label">Call ID<input value={callId} onChange={event => setCallId(event.target.value)} /></label>}
    {fields.text && <label className="field-label">Complete answer<textarea rows={6} value={text} onChange={event => setText(event.target.value)} /></label>}
    {fields.declaredAuthorKind && <label className="field-label">Answer written by
      <select value={declared} onChange={event => setDeclared(event.target.value)}>{DECLARED_AUTHOR_KINDS.map(kind => <option key={kind.value} value={kind.value}>{kind.label}</option>)}</select></label>}
    <div className="workflow-action-row">
      <button type="submit" disabled={busy || missing}>{exit.label}</button>
      <button type="button" className="ghost" onClick={onCancel}>Cancel</button>
    </div>
  </form>;
}

/**
 * UI-02: the in-place panel of a technical pause (role=alert) in the error-banner position: cause, what is
 * saved, the exits of that cause (none is a prerequisite of another), and the folded run record that counts
 * technical pauses and waits for the user separately. A frontend/backend release mismatch shows here as
 * identity_mismatch with Refresh page and Retry after restarting the matching backend.
 */
export function LightweightPausePanel({ session, models, onSession, onError }: {
  session: LightweightSession; models: ModelConfig[]; onSession: (next: LightweightSession) => void; onError: (message: string) => void;
}) {
  const pause = session.lwProjection.pause;
  const [chosen, setChosen] = useState<LightweightPauseExit | null>(null);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  // M12a review fix batch 11 (recheck): the cost budget's currency state as last read; a view that cannot read it keeps the one before.
  const costRead = session.lwProjection.usage?.costCurrency?.budget;
  const [costState, setCostState] = useState(() => lightweightCostBudgetState(null, costRead));
  const costBudgetState = lightweightCostBudgetState(costState, costRead);
  if (costBudgetState !== costState) setCostState(costBudgetState);
  if (!pause) return null;
  const counts = session.lwProjection.counts;
  // Review ruling G1: the open call only when it is the paused stage's and still open (prepared or sent).
  const callId = lightweightPauseCallId(pause, session.lwProjection.openCall);
  async function run(exit: LightweightPauseExit, fields: Parameters<typeof lightweightClient.exit>[2] = {}) {
    if (inFlight.current) return;
    if (exit.action === "reload_page") { window.location.reload(); return; }
    inFlight.current = true; setBusy(true); onError("");
    try {
      const next = exit.action === "retry_last_write" ? await lightweightClient.retryRefusedWrite(session.id) : await lightweightClient.exit(session.id, exit.id, fields);
      setChosen(null); onSession(next);
    } catch (failure) { onError(`${errorText(failure)} Nothing else was sent.`); }
    finally { inFlight.current = false; setBusy(false); }
  }
  const byCause = Object.entries(counts.technicalPausesByCause).filter(([, value]) => value);
  return <div className="error-banner" role="alert" data-lw-pause-panel={pause.scope}>
    <p><strong>{pause.title}.</strong> {pause.stageLabel}{callId ? ` · call ${callId}` : ""}. {pause.detail}</p>
    <p>{pause.saved.length ? `Saved: ${pause.saved.join(", ")}.` : "Nothing new was saved for this stage."} The stage position is unchanged; this pause waits for your choice.</p>
    <div className="workflow-action-row">{pause.exits.map(exit =>
      <button key={exit.id} type="button" className={exit === pause.exits[0] ? undefined : "ghost"} disabled={busy}
        onClick={() => { if (Object.values(exit.fields).some(value => value)) setChosen(exit); else void run(exit); }}>{exit.label}</button>)}</div>
    {/* M12a review fix batch 11: keyed also on why the saved cost budget is not applied for its currency, so a change of
        the declared currency while the form is open prefills it again with the page's next poll (at most 5 s while paused). Batch 11
        (recheck): only a form with a cost input (Adjust the budget) is keyed so, and a view that cannot read control.json changes no key; a
        cost input left as prefilled is never sent, so never re-saved in the new currency, also before that poll. */}
    {chosen && <LightweightExitFields key={lightweightExitFormKey(chosen, costBudgetState)} exit={chosen} session={session} models={models} busy={busy}
      onCancel={() => setChosen(null)} onSubmit={fields => void run(chosen, fields)} />}
    <details><summary>{pause.runRecordLabel}</summary>
      <p className="muted">Technical pauses by cause: {byCause.length ? byCause.map(([cause, value]) => `${cause} ${value}`).join(", ") : "none recorded"}
        {counts.releaseMismatchesNotYetRecorded ? ` · ${counts.releaseMismatchesNotYetRecorded} version mismatch${counts.releaseMismatchesNotYetRecorded === 1 ? "" : "es"} seen by this page, recorded with the next accepted request` : ""}.</p>
      <p className="muted">Waits you asked for or set (never counted as technical pauses): pauses {counts.userPauses}, stops {counts.userStops}, pause-after boundary {counts.stopBoundaryWaits} · resumes {counts.userResumes} · exits chosen {counts.exitsChosen}. Waits between stages with Auto off are not recorded and not counted.</p>
    </details>
  </div>;
}

// ---------------------------------------------------------------- UI-19 and UI-22 (composer)

/**
 * UI-19: the inline hint after free text (role=note): not sent to a model, not added to the user goal; the text stays.
 * The hint appears after Send, so it sits in a polite live region that is always present on a lightweight task and
 * read out when the hint is added (M6 review, batch 4). The region has display: contents: it adds no box, so the
 * composer grid (and its gaps) is the same as before while no hint is shown.
 */
export function LightweightComposerHint({ sessionId }: { sessionId: string }) {
  const hint = useLightweightHint(sessionId);
  return <div aria-live="polite" style={{ display: "contents" }} data-lw-hint-live="">
    {hint && <p className="note-text" role="note" data-lw-hint="">{hint.hint}</p>}
  </div>;
}

/** UI-22: only while a call waits for a manual answer: export its request package and declare who wrote the answer. */
export function LightweightManualHandoff({ session }: { session: LightweightSession }) {
  const declared = useLightweightDeclaredAuthorKind();
  const wait = session.lwProjection.manualWait;
  if (!wait) return null;
  // The status role covers the heading text only (M6 review, batch 4): the links and the author select stay outside
  // the live region, so choosing an author does not make the whole banner be read again.
  return <div className="workflow-selection-banner" data-lw-manual-wait={wait.callId}>
    <div className="workflow-selection-banner-copy">
      <div className="workflow-selection-banner-head" role="status"><strong>Waiting for a manual answer</strong>
        <span>{`${wait.stageLabel} · call ${wait.callId}${wait.model && wait.model !== "manual" ? ` · model ${wait.model}` : " · manual channel"}`}</span></div>
      <div className="workflow-action-row">
        <a className="button-link ghost" href={wait.requestPackageHref} download={`${wait.callId}-request-package.json`} data-lw-export-package="">Export request package</a>
        <a className="button-link ghost" href={lightweightRequestFileHref(session.id, wait.callId, "request.md")} target="_blank" rel="noreferrer">Open request</a>
        <label className="field-label">Answer written by
          <select value={declared} aria-label="Answer written by" onChange={event => setLightweightDeclaredAuthorKind(event.target.value)}>
            {DECLARED_AUTHOR_KINDS.map(kind => <option key={kind.value} value={kind.value}>{kind.label}</option>)}
          </select></label>
      </div>
      <span className="muted">Paste the complete answer below and Send: it is imported for this call only and recorded as manual with the declared author. Waiting survives refresh and restart.</span>
    </div>
  </div>;
}

// ---------------------------------------------------------------- UI-21 and Delete All

/** UI-21 (legacy list error as an inline notice) and the confirmed outcome of Delete All. */
export function LightweightListNotices() {
  const notice = useLightweightListNotice();
  const outcome = useLightweightArchiveOutcome();
  if (!notice && !outcome) return null;
  return <>
    {notice && <div className="note-text" role="status" data-lw-list-notice="">
      <p>{notice.message}</p>
      <details><summary>Details</summary>{notice.details.map((item, index) =>
        <p key={index} className="muted">{`${item.flow === "legacy" ? "v4" : "Lightweight"}${item.id ? ` ${item.id}` : ""}: ${item.message}`}</p>)}</details>
    </div>}
    {outcome && <div className="note-text" role="status" data-lw-archive-outcome="">
      <p>{`Moved ${outcome.recycled} lightweight project${outcome.recycled === 1 ? "" : "s"} to the Windows Recycle Bin.`}
        {outcome.archived ? ` Archived ${outcome.archived} legacy project${outcome.archived === 1 ? "" : "s"} in the workspace.` : ""}
        {outcome.kept.length ? ` ${outcome.kept.length} ${outcome.kept.length === 1 ? "was" : "were"} not removed.` : ""}</p>
      {outcome.kept.length > 0 && <details open><summary>Not removed</summary>{outcome.kept.map(item =>
        <p key={item.id} className="muted">{`${item.id}: ${item.reason}`}</p>)}</details>}
      <button type="button" className="ghost compact-button" onClick={() => setLightweightArchiveOutcome(null)}>Dismiss</button>
    </div>}
  </>;
}

// ---------------------------------------------------------------- UI-16 empty-workspace authors

const AUTHOR_FIELDS: Array<{ field: keyof Omit<AuthorProfile, "id">; label: string; placeholder: string; wide?: boolean }> = [
  { field: "name", label: "Name", placeholder: "Full name" }, { field: "affiliation", label: "Affiliation", placeholder: "Institution" },
  { field: "address", label: "Address", placeholder: "Institution address", wide: true }, { field: "email", label: "Email", placeholder: "name@example.com" },
  { field: "orcid", label: "ORCID", placeholder: "0000-0000-0000-0000" }, { field: "fund", label: "Acknowledgments", placeholder: "Acknowledgments / funding support", wide: true },
];
const blankAuthor = (): LightweightAuthorProfile => ({ id: `author-${crypto.randomUUID()}`, name: "", affiliation: "", address: "", email: "", orcid: "", fund: "" });

/**
 * UI-16: with no current project, the folded author form in the same place edits the default authors that a
 * New Project copies into its author snapshot (PUT author-defaults); it creates no task and rewrites no
 * existing task's snapshot.
 */
export function LightweightDefaultAuthors() {
  const [open, setOpen] = useState(false);
  const [authors, setAuthors] = useState<LightweightAuthorProfile[] | null>(null);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open || authors) return;
    const controller = new AbortController();
    void lightweightClient.authorDefaults(controller.signal).then(value => { if (!controller.signal.aborted) setAuthors(value.length ? value : [blankAuthor()]); })
      .catch(failure => { if (!controller.signal.aborted) setStatus(errorText(failure)); });
    return () => controller.abort();
  }, [open, authors]);
  const edit = (index: number, field: keyof Omit<AuthorProfile, "id">, value: string) => { setStatus(""); setAuthors(current => (current ?? []).map((author, at) => at === index ? { ...author, [field]: value } : author)); };
  const move = (index: number, by: number) => setAuthors(current => { const next = [...(current ?? [])]; const [item] = next.splice(index, 1); next.splice(index + by, 0, item); return next; });
  return <section className="author-metadata panel" data-lw-default-authors="">
    <details onToggle={event => setOpen((event.currentTarget as HTMLDetailsElement).open)}>
      <summary><strong>Author Information</strong> · default authors for new projects</summary>
      <p className="muted">Saved as the default authors. A New Project copies them into its own author snapshot; changing them never rewrites an existing project or manuscript. No project is created here.</p>
      {authors ? <>
        <div className="author-meta-actions">
          <button className="ghost compact-button" type="button" onClick={() => setAuthors(current => [...(current ?? []), blankAuthor()])}>Add Author</button>
          <button className="ghost compact-button" type="button" disabled={busy} onClick={() => {
            const cleaned = authors.map(author => Object.fromEntries(Object.entries(author).map(([key, value]) => [key, key === "id" ? value : String(value).trim()])) as unknown as LightweightAuthorProfile)
              .filter(author => AUTHOR_FIELDS.some(item => author[item.field]));
            setBusy(true); setStatus("");
            void lightweightClient.saveAuthorDefaults(cleaned).then(saved => { setAuthors(saved.length ? saved : [blankAuthor()]); setStatus("Saved as default authors."); })
              .catch(failure => setStatus(`Save failed; your entries are still in the form. ${errorText(failure)}`)).finally(() => setBusy(false));
          }}>{busy ? "Saving..." : "Save Default Authors"}</button>
        </div>
        <div className="author-list">{authors.map((author, index) => <article key={author.id} className="author-card">
          <div className="author-card-head"><strong>{index === 0 ? "First Author" : `Author ${index + 1}`}</strong>
            <div className="author-card-actions">
              <button className="ghost compact-button" type="button" disabled={index === 0} onClick={() => move(index, -1)}>Up</button>
              <button className="ghost compact-button" type="button" disabled={index === authors.length - 1} onClick={() => move(index, 1)}>Down</button>
              <button className="ghost compact-button" type="button" disabled={authors.length === 1} onClick={() => setAuthors(current => (current ?? []).filter((_, at) => at !== index))}>Remove</button>
            </div></div>
          <div className="author-grid">{AUTHOR_FIELDS.map(item => <label key={item.field} className={`author-field${item.wide ? " author-field-wide" : ""}`}>
            <span className="field-label">{item.label}</span>
            <input name={`defaultAuthors.${index}.${item.field}`} value={author[item.field]} placeholder={item.placeholder} onChange={event => edit(index, item.field, event.target.value)} />
          </label>)}</div>
        </article>)}</div>
      </> : null}
      {/* One status region for reading, saving and failures (M6 review, batch 4): the save result is read out too. */}
      <div role="status" data-lw-default-authors-status="">
        {authors ? status && <p className="note-text author-save-status">{status}</p> : <p className="muted">{status || (open ? "Reading the default authors..." : "")}</p>}
      </div>
    </details>
  </section>;
}
