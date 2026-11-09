// Artifact Actions of a lightweight task (implementation plan M6 item 1; interface adaptation UI-04, UI-06,
// UI-23; feature list FP-A01 to FP-A06, FP-W06, FP-G01, FP-G06). It stands beside V4OriginalArtifacts and
// reuses that panel's CSS classes only: V4OriginalArtifactCard is bound to forwardWorkflow.requiredArtifactKinds
// and cannot show a lightweight delivery. Every read here is a GET of the lightweight routes (pure reads);
// the only writes are the explicit PDF Retry / Regenerate buttons, which never call a model (M5 PDF queue).
// Nothing is fabricated: card identities are the navigator stages of the deliveries, paths are the ones the
// backend reported, and "Delivered" is a neutral statement that the stage's files were saved.
// M13a part E (interface adaptation v0.24, decision D29): UI-07, the current manuscript on the Research state card (one FileRow per
// file and one for its manuscript PDF, with a line of each), and UI-26, the local part of the Final Report (a FileRow on the Final
// Report card, one Supporting Files card per version). Both reuse FileRow (Copy Path, Open: GETs); neither adds a control.
import { useEffect, useMemo, useRef, useState } from "react";
import { WORKFLOW_DEFINITION } from "../../server/src/generated/workflowDefinition.generated";
import { lightweightClient } from "./client";
import {
  lightweightClock, lightweightCurrentManuscriptLine, lightweightFileHref, lightweightLocalConclusionDetail, lightweightLocalConclusionLabel,
  lightweightLocalConclusionStatus, lightweightManuscriptPdfHref, lightweightManuscriptPdfLine, lightweightPdfFileHref, lightweightRequestFileHref,
  type LightweightSession,
} from "./projection";
import type {
  LightweightActivityRecord, LightweightCallRecord, LightweightCurrentManuscript, LightweightEditFile, LightweightManuscriptPdf, LightweightStagePresentation,
} from "./types";
import { copyLightweightPath, LIGHTWEIGHT_RECORD_PATHS, lightweightEditLine, lightweightOutsideChangesAfterFinalReport } from "./display";
import { InheritedCards, LinkedRunEntry } from "./LightweightLinkedRun";
import {
  lightweightPresentationProblem, lightweightPresentationsDue, lightweightPresentationSignature, mergeLightweightPresentationRead,
  type LightweightPresentationCache, type LightweightPresentationRead,
} from "./stagePresentations";

const stageLabel = (stageId: string | null | undefined) => WORKFLOW_DEFINITION.navigatorStages.find(stage => stage.id === stageId)?.label ?? (stageId || "no stage");
/** The stage whose card carries the local part of the Final Report (UI-26). */
const FINAL_REPORT_STAGE = "final_report";
const bytes = (value: number | null | undefined) => typeof value !== "number" ? "—" : value < 1024 ? `${value} B` : `${(value / 1024).toFixed(1)} KB`;
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);

function FileRow({ label, href, path, session, disabledTitle, onError }: {
  label: string; href: string | null; path: string | null; session: LightweightSession; disabledTitle?: string; onError: (message: string) => void;
}) {
  return <div className="workflow-artifact-file-row">
    <span className="workflow-artifact-file-label">{label}</span>
    <div className="workflow-action-row">
      <button type="button" className="ghost" disabled={!path} title={path ? `Copy the absolute path of ${path}` : disabledTitle}
        aria-label={`Copy Path ${label}`} onClick={() => { if (path) void copyLightweightPath(session, path).then(() => onError("")).catch(error => onError(errorText(error))); }}>Copy Path</button>
      {href ? <a className="button-link ghost" href={href} target="_blank" rel="noreferrer" aria-label={`Open ${label}`}>Open</a>
        : <span className="muted" title={disabledTitle}>not available</span>}
    </div>
  </div>;
}

/**
 * UI-09 Edit: the folded editor of one authoritative file in its card. Save as new version keeps the version it
 * replaces (POST edits with the sha256 it started from, so a file changed meanwhile is not overwritten).
 */
function EditFold({ session, path, label, file, onSession, onClose }: {
  session: LightweightSession; path: string; label: string; file: LightweightEditFile | undefined; onSession?: (next: LightweightSession) => void; onClose: () => void;
}) {
  const [text, setText] = useState<string | null>(null);
  const [base, setBase] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const startSha = file?.sha256 ?? null;
  useEffect(() => {
    const controller = new AbortController();
    void globalThis.fetch(lightweightFileHref(session.id, path), { cache: "no-store", signal: controller.signal })
      .then(async response => { if (!response.ok) throw new Error(`${path} could not be read (HTTP ${response.status}).`); return response.text(); })
      .then(value => { if (!controller.signal.aborted) { setText(value); setBase(startSha); } })
      .catch(failure => { if (!controller.signal.aborted) setStatus(errorText(failure)); });
    return () => controller.abort();
    // The file is read once when the editor opens; a later poll does not replace what the user is typing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.id, path]);
  return <div className="workflow-action-card" data-lw-edit={path} aria-label={`Edit ${label}`}>
    <p className="muted">Editing {path.split("/").pop()}: saves a new version; the version it replaces is kept.</p>
    {text === null ? <p role="status" className="muted">{status || "Reading the current version..."}</p>
      : <textarea rows={12} style={{ minHeight: "12rem", width: "100%" }} value={text} aria-label={`Text of ${label}`} onChange={event => { setText(event.target.value); setStatus(""); }} />}
    <div className="workflow-action-row">
      <button type="button" disabled={busy || text === null} onClick={() => {
        if (text === null) return;
        setBusy(true); setStatus("");
        void lightweightClient.edit(session.id, { path, content: text, baseSha256: base }).then(next => { onSession?.(next); onClose(); })
          .catch(failure => setStatus(`Not saved; your text is still here. ${errorText(failure)}`)).finally(() => setBusy(false));
      }}>{busy ? "Saving..." : "Save as new version"}</button>
      <button type="button" className="ghost" disabled={busy} onClick={onClose}>Cancel</button>
    </div>
    {status && text !== null && <p role="alert">{status}</p>}
  </div>;
}

/**
 * UI-07 (M13a part E; interface adaptation v0.24): the current manuscript as the next request takes it. A line names the stage whose
 * delivery registered it, when, and what the records say of its files (projection.ts lightweightCurrentManuscriptLine); each file has a
 * FileRow (its bytes as saved now), and the manuscript PDF of that stage a FileRow and a line of its state. With no current manuscript,
 * or one that cannot be determined, only the line, with the view's note. No Retry, Regenerate, source bundle or Edit (decision D29: they
 * stay in the API).
 */
function CurrentManuscript({ session, manuscript, pdf, onError }: {
  session: LightweightSession; manuscript: LightweightCurrentManuscript; pdf: LightweightManuscriptPdf | null; onError: (message: string) => void;
}) {
  const pdfLine = manuscript.stageId && pdf ? lightweightManuscriptPdfLine(pdf) : null;
  return <>
    <p className="muted" data-lw-current-manuscript={manuscript.stageId ?? ""}>{lightweightCurrentManuscriptLine(manuscript, session.lwProjection.edits)}</p>
    {manuscript.stageId && <div className="workflow-artifact-file-list" data-lw-current-manuscript-files="">
      {manuscript.files.map(file => <FileRow key={file.path} label={file.path.split("/").pop() || file.path} path={file.version === null ? null : file.path}
        href={file.version === null ? null : lightweightFileHref(session.id, file.path)} session={session} onError={onError}
        disabledTitle={`${file.path} was found missing outside the app.`} />)}
      {pdf && <FileRow label="Manuscript PDF" path={pdf.current?.pdfPath ?? null} href={pdf.current ? lightweightManuscriptPdfHref(session.id, pdf.stageId, pdf.current.attemptId) : null}
        session={session} onError={onError} disabledTitle={pdfLine ?? undefined} />}
    </div>}
    {pdfLine && <p className="muted" data-lw-manuscript-pdf-status="">{pdfLine}</p>}
  </>;
}

/** Owner-approved shortcut (2026-10-23): the same saved files, before the original cards; never generates a manuscript or PDF. */
function CurrentManuscriptCard({ session }: { session: LightweightSession }) {
  const manuscript = session.lwProjection.researchState.currentManuscript;
  const pdf = session.lwProjection.researchState.currentManuscriptPdf;
  const changedSource = manuscript?.files.some(file => file.version === null || session.lwProjection.edits.some(edit => edit.path === file.path && edit.unregisteredChange));
  const sourceNotice = manuscript?.stageId && manuscript.note ? `${manuscript.note}; a current PDF is not confirmed. Earlier saved PDFs remain in Research state.`
    : changedSource ? "Source files have changed or are missing; a current PDF is not confirmed. Earlier saved PDFs remain in Research state."
    : manuscript?.stageId && pdf && pdf.stageId !== manuscript.stageId ? "The saved PDF belongs to another manuscript stage; a current PDF is not confirmed." : null;
  // The original Research state entry retains earlier saved PDFs. This shortcut must not offer one as the current rendering
  // while the source is missing/changed, a newer compile is pending/failed, or it belongs to a different manuscript stage.
  const currentPdf = manuscript?.stageId && pdf?.stageId === manuscript.stageId && pdf.status === "available"
    && !pdf.job && !pdf.latestError && !changedSource && !manuscript.note ? pdf.current : null;
  const pdfLine = manuscript?.stageId && pdf ? lightweightManuscriptPdfLine(pdf) : null;
  const sourceLine = manuscript?.stageId ? [manuscript.stageLabel ?? stageLabel(manuscript.stageId),
    ...manuscript.files.map(file => `${file.path.split("/").pop() || file.path}: ${file.version === null ? "missing" : `v${file.version}`}`),
    manuscript.incomplete ? "incomplete delivery" : null].filter(Boolean).join(" · ")
    : manuscript ? lightweightCurrentManuscriptLine(manuscript) : "Current manuscript: not available from this backend";
  const showPdfStatus = pdf && (!currentPdf || pdf.latestWarning || (pdf.authorSnapshot.used !== null && pdf.authorSnapshot.current !== null
    && pdf.authorSnapshot.used !== pdf.authorSnapshot.current));
  return <article className="workflow-action-card" aria-label="Current manuscript" data-lw-manuscript-shortcut="">
    <div className="workflow-artifact-card-head"><strong>Current manuscript</strong></div>
    <p className="muted">{sourceLine}</p>
    {manuscript?.stageId && <div className="workflow-action-row">
      {currentPdf && pdf ? <a className="button-link ghost" href={lightweightManuscriptPdfHref(session.id, pdf.stageId, currentPdf.attemptId)}
        target="_blank" rel="noreferrer" aria-label="Open Current manuscript PDF">Open PDF</a>
        : <span className="muted" title={sourceNotice ?? pdfLine ?? "A manuscript PDF is not available yet."}>PDF not available</span>}
      {manuscript.files.map(file => file.version === null ? <span className="muted" key={file.path}>{file.path.split("/").pop()}: not available</span>
        : <a className="button-link ghost" key={file.path} href={lightweightFileHref(session.id, file.path)} target="_blank" rel="noreferrer"
          aria-label={`Open Editable source: ${file.path.split("/").pop() || file.path}`}>{file.path.split("/").pop() || file.path}</a>)}
    </div>}
    {showPdfStatus && pdfLine && !sourceNotice && <p className="muted" data-lw-manuscript-shortcut-pdf-status="">{pdfLine}</p>}
    {sourceNotice && <p className="muted">{sourceNotice}</p>}
  </article>;
}

/**
 * UI-06: the research note and the revision record of the task; UI-07 (M13a part E): the current manuscript (absent from an older
 * backend's view, then not shown). M11a part C (owner's decision of 2026-09-29, "一般来说不要动UI"): the card's Edit and its "Redone
 * stages (N)" fold, added beyond the agreed form of UI-09, are removed; the research note can still be edited outside the application
 * (registered as an outside edit) or through POST edits, and redone stages stay in the API (the task view's redo.done, their files in history/).
 */
function ResearchStateCard({ session }: { session: LightweightSession }) {
  const [error, setError] = useState("");
  const state = session.lwProjection.researchState;
  const noteLine = lightweightEditLine(session.lwProjection.edits.find(file => file.role === "research_note"), lightweightOutsideChangesAfterFinalReport(session.lwProjection));
  return <article className="workflow-action-card" aria-label="Research state" data-lw-research-state="">
    <div className="workflow-artifact-card-head"><strong>Research state</strong></div>
    <p className="muted workflow-artifact-status">Current research note, the revision record and the current manuscript of this task, as saved.</p>
    {noteLine && <p className="muted" data-lw-edit-line={state.researchNote}>Research note: {noteLine}</p>}
    <div className="workflow-artifact-file-list">
      <FileRow label="Research note" path={state.researchNote} href={lightweightFileHref(session.id, state.researchNote)} session={session} onError={setError} />
      <FileRow label="Revision record" path={state.revisionRecord} href={lightweightFileHref(session.id, state.revisionRecord)} session={session} onError={setError} />
    </div>
    {state.currentManuscript && <CurrentManuscript session={session} manuscript={state.currentManuscript} pdf={state.currentManuscriptPdf ?? null} onError={setError} />}
    {error && <p role="alert">{error}</p>}
  </article>;
}

type Delivery = LightweightSession["lwProjection"]["deliveries"][number];
interface PdfAttemptRecord { attemptId: string; number: number; status: string }
const isAvailableAttempt = (value: unknown): value is PdfAttemptRecord => Boolean(value) && typeof value === "object"
  && (value as { status?: unknown }).status === "available" && typeof (value as { attemptId?: unknown }).attemptId === "string";

/** One delivered stage (FP-A01): identity = the navigator stage; files MD, TXT, TEX, PDF and the derived JSON (FP-A02). */
function DeliveryCard({ session, delivery, presentation, problem, onSession, onOpenTask }: {
  session: LightweightSession; delivery: Delivery; presentation: LightweightStagePresentation | null; problem: string | null; onSession?: (next: LightweightSession) => void;
  onOpenTask?: (next: LightweightSession) => void;
}) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const current = delivery.pdf.current;
  const body = delivery.bodyPath;
  const tex = presentation?.formats.tex ?? null;
  const pdf = presentation?.formats.pdf ?? (current ? { path: current.pdfPath, attemptId: current.attemptId } : null);
  const json = presentation?.formats.json.route ?? null;
  const earlier = (presentation?.pdf.attempts ?? []).filter(isAvailableAttempt).filter(attempt => attempt.attemptId !== current?.attemptId);
  const [editing, setEditing] = useState(false);
  const bodyEdits = session.lwProjection.edits.find(file => file.path === body);
  const editLine = lightweightEditLine(bodyEdits, lightweightOutsideChangesAfterFinalReport(session.lwProjection));
  const redo = session.lwProjection.redo;
  const redoHere = redo.stageId === delivery.stageId;
  // UI-26 (M13a part E): the Final Report card carries the current version of its local part, and a line when none is current or a newer one may follow.
  const local = delivery.stageId === FINAL_REPORT_STAGE ? session.lwProjection.localConclusion : null;
  const localStatus = local ? lightweightLocalConclusionStatus(local) : null;
  const redoTitle = redoHere ? (redo.available ? `Redo ${delivery.label}: the delivered files are kept as history, the research note returns to its version before this delivery, and the stage runs again when you continue. The next stage has not sent any call.` : `Redo is not available now: ${redo.reason}.`)
    : "Only the most recently delivered stage can be redone, and only before the next stage sends any call.";
  async function redoStage() {
    if (inFlight.current || !redo.available || !redoHere) return;
    if (!window.confirm(`Redo ${delivery.label}? Its delivery is kept as history, the research note returns to the version before it, and the stage runs again when you continue (or at once with Auto on). Calls and usage stay counted.`)) return;
    inFlight.current = true; setBusy(true); setError("");
    try { const next = await lightweightClient.redo(session.id, delivery.stageId); onSession?.(next); }
    catch (failure) { setError(`${errorText(failure)} No model was called.`); }
    finally { inFlight.current = false; setBusy(false); }
  }
  async function renderAgain(reason: "retry" | "regenerate") {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true); setError("");
    try { const next = await lightweightClient.renderAgain(session.id, delivery.stageId, reason); onSession?.(next); }
    catch (failure) { setError(`${errorText(failure)} No model was called; the delivery is unchanged.`); }
    finally { inFlight.current = false; setBusy(false); }
  }
  return <article className="workflow-action-card" data-lw-stage={delivery.stageId} aria-label={`${delivery.label} delivery`}>
    <div className="workflow-artifact-card-head"><strong>{delivery.label}</strong></div>
    <p className="muted workflow-artifact-status" data-lw-status-line="">{delivery.statusLine}</p>
    <div className="workflow-artifact-file-list">
      <FileRow label="MD" path={body} href={body ? lightweightFileHref(session.id, body) : null} session={session} onError={setError} disabledTitle="The stage body path was not recorded." />
      <FileRow label="TXT" path={body} href={body ? lightweightFileHref(session.id, body) : null} session={session} onError={setError} disabledTitle="The stage body path was not recorded." />
      <FileRow label="TEX" path={tex?.path ?? null} href={tex ? lightweightPdfFileHref(session.id, delivery.stageId, tex.attemptId, "tex") : null} session={session} onError={setError}
        disabledTitle={delivery.pdfStatusLine} />
      <FileRow label="PDF" path={pdf?.path ?? null} href={pdf ? lightweightPdfFileHref(session.id, delivery.stageId, pdf.attemptId, "pdf") : null} session={session} onError={setError}
        disabledTitle={delivery.pdfStatusLine} />
      <FileRow label="JSON" path={null} href={json} session={session} onError={setError}
        disabledTitle="Derived from the stage files and local records for display; it is not saved as a file, so there is no path to copy." />
      {local?.current && <FileRow label={lightweightLocalConclusionLabel(local.current.n)} path={local.current.path} href={lightweightFileHref(session.id, local.current.path)}
        session={session} onError={setError} />}
    </div>
    {editLine && <p className="muted" data-lw-edit-line={body ?? ""}>Body: {editLine}</p>}
    <p className="muted" data-lw-pdf-status="">{delivery.pdfStatusLine}</p>
    {localStatus && <p className="muted" data-lw-local-conclusion-status="">{localStatus}</p>}
    {problem && <p className="muted" data-lw-presentation-problem="">{problem}</p>}
    {delivery.pdfAction && <div className="workflow-action-row">
      <button type="button" className="ghost" disabled={busy} onClick={() => void renderAgain(delivery.pdfAction!)}
        title={delivery.pdfAction === "regenerate" ? "Compile the reading version again from the saved stage files (no model call); earlier PDFs are kept."
          : "Compile the reading version again from the saved stage files (no model call)."}>
        {busy ? "Working..." : delivery.pdfAction === "regenerate" ? "Regenerate PDF" : "Retry PDF"}
      </button>
    </div>}
    {/* UI-09: Edit (the authoritative body, saved as a new version) and Redo stage (only the stage just delivered, before the next stage sends any call). */}
    <div className="workflow-action-row" data-lw-edit-redo={delivery.stageId}>
      <button type="button" className="ghost" disabled={!body} aria-expanded={editing}
        title={body ? "Edit the stage body; it is saved as a new version and the original is kept. Later requests say that you changed it." : "The stage body path was not recorded."}
        onClick={() => setEditing(value => !value)}>Edit</button>
      <button type="button" className="ghost" disabled={busy || !redoHere || !redo.available} title={redoTitle} aria-label={`Redo stage ${delivery.label}`}
        onClick={() => void redoStage()}>Redo stage</button>
    </div>
    {editing && body && <EditFold session={session} path={body} label={`${delivery.label} body`} file={bodyEdits} onSession={onSession} onClose={() => setEditing(false)} />}
    {/* UI-13 (M10a part B): a linked run from this saved stage boundary, with its preview (the checkpoint ZIP link was removed in M11a part C; the route stays). */}
    <LinkedRunEntry session={session} stageId={delivery.stageId} label={delivery.label} onOpenTask={onOpenTask} />
    {earlier.length > 0 && <details><summary>Earlier PDF presentations</summary>{earlier.map(attempt =>
      <p key={attempt.attemptId}><a className="button-link ghost" href={lightweightPdfFileHref(session.id, delivery.stageId, attempt.attemptId, "pdf")} target="_blank" rel="noreferrer">
        Open earlier PDF (attempt {attempt.number})</a></p>)}</details>}
    {error && <p role="alert">{error}</p>}
  </article>;
}

/** One card of Supporting Files; localConclusion: the version number of a local part of the Final Report (UI-26). */
interface SupportingFile { key: string; stageId: string; label: string; path: string; detail: string; localConclusion?: number }

/** UI-23: every call with its stage, purpose, status, finish reason and sizes; the run records; all pure reads. */
function RawRecords({ session }: { session: LightweightSession }) {
  const [open, setOpen] = useState(false);
  const [calls, setCalls] = useState<LightweightCallRecord[] | null>(null);
  const [activity, setActivity] = useState<LightweightActivityRecord[] | null>(null);
  const [error, setError] = useState("");
  const signature = `${session.id}:${session.updatedAt}:${session.lwProjection.deliveries.length}:${session.lwProjection.openCall?.callId ?? ""}:${session.lwProjection.stateLabel}`;
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    void Promise.all([lightweightClient.calls(session.id, controller.signal), lightweightClient.events(session.id, controller.signal)]).then(([nextCalls, events]) => {
      if (controller.signal.aborted) return;
      setCalls(nextCalls); setActivity(events.activity); setError("");
    }).catch(failure => { if (!controller.signal.aborted) setError(errorText(failure)); });
    return () => controller.abort();
  }, [open, signature, session.id]);
  const records: Array<{ label: string; path: string }> = [
    { label: "events.jsonl", path: LIGHTWEIGHT_RECORD_PATHS.events }, { label: "activity", path: LIGHTWEIGHT_RECORD_PATHS.activity },
    { label: "revision index", path: LIGHTWEIGHT_RECORD_PATHS.revisionIndex }, { label: "tool operations", path: LIGHTWEIGHT_RECORD_PATHS.userTools },
  ];
  return <details className="artifact-supporting-files" data-lw-raw-records="" onToggle={event => setOpen((event.currentTarget as HTMLDetailsElement).open)}>
    <summary><span>Raw records &amp; diagnostics</span><span className="subtle-badge">{calls ? `${calls.length} call${calls.length === 1 ? "" : "s"}` : `${session.lwSummary.requestCount} calls`}</span></summary>
    <div className="workflow-action-grid artifact-supporting-files-grid">
      {open && !calls && !error && <p role="status" className="muted">Reading call records...</p>}
      {(calls ?? []).map(call => <article className="workflow-action-card" key={call.callId} data-lw-call={call.callId}>
        <div className="workflow-artifact-card-head"><strong>{call.callId}</strong></div>
        <p className="muted workflow-artifact-status">
          {[stageLabel(call.stageId), call.purpose ?? "purpose not recorded", call.channel ?? "channel not recorded", call.status ?? "status not recorded",
            `finish: ${call.finishReason ?? "not recorded"}`,
            `${bytes(call.requestBytes)} sent / ${call.answerBytes !== null ? bytes(call.answerBytes) : call.partialAnswerBytes !== null ? `${bytes(call.partialAnswerBytes)} partial` : "—"} received`,
            call.model ? `model ${call.model}` : "", call.preparedAt ? lightweightClock(call.preparedAt) : ""].filter(Boolean).join(" · ")}
          {!call.readable && call.problem ? ` · record not readable: ${call.problem}` : ""}
        </p>
        <div className="workflow-action-row">
          <a className="button-link ghost" href={lightweightRequestFileHref(session.id, call.callId, "request.md")} target="_blank" rel="noreferrer">Request</a>
          <a className="button-link ghost" href={lightweightRequestFileHref(session.id, call.callId, "inputs.json")} target="_blank" rel="noreferrer">Inputs</a>
          <a className="button-link ghost" href={lightweightRequestFileHref(session.id, call.callId, "meta.json")} target="_blank" rel="noreferrer">Meta</a>
          {call.paths.answer ? <a className="button-link ghost" href={lightweightFileHref(session.id, call.paths.answer)} target="_blank" rel="noreferrer">Answer</a>
            : call.paths.partialAnswer ? <a className="button-link ghost" href={lightweightFileHref(session.id, call.paths.partialAnswer)} target="_blank" rel="noreferrer">Partial answer</a>
              : <span className="muted">no answer saved</span>}
        </div>
      </article>)}
      {calls && calls.length === 0 && <p className="empty-inline">No call has been prepared in this task.</p>}
      <article className="workflow-action-card" data-lw-run-records="">
        <div className="workflow-artifact-card-head"><strong>Run records</strong></div>
        <div className="workflow-action-row">{records.map(record =>
          <a key={record.path} className="button-link ghost" href={lightweightFileHref(session.id, record.path)} target="_blank" rel="noreferrer">{record.label}</a>)}</div>
        {activity && activity.length > 0 && <details><summary>Activity ({activity.length})</summary>
          {activity.slice(-50).map((item, index) => <p key={index} className="muted" data-lw-activity={item.kind}>
            {[lightweightClock(item.at), item.kind, item.stageId ? stageLabel(item.stageId) : "", item.detail ?? ""].filter(Boolean).join(" · ")}</p>)}</details>}
        {session.lwProjection.userTools.length > 0 && <details><summary>Tool operations ({session.lwProjection.userTools.length})</summary>
          {session.lwProjection.userTools.map(tool => <p key={tool.operationId} className="muted">{[lightweightClock(tool.at), tool.tool, tool.status, tool.summary].join(" · ")}</p>)}</details>}
        <p className="muted">Read-only. The separate diagnostics page stays at ?v4ControlTest=1.</p>
      </article>
      {error && <p role="alert">{error}</p>}
    </div>
  </details>;
}

/**
 * The Artifact Actions content of a lightweight task: the Research state card, one card per delivered stage
 * in stage order, Supporting Files (stage files and issues-and-revisions records; M13a part E: the versions of the Final Report's
 * local part, UI-26), and the folded raw records.
 */
export function LightweightArtifacts({ session, onSession, onOpenTask }: {
  session: LightweightSession; onSession?: (next: LightweightSession) => void;
  /** M10a part B (UI-13): opens another task (a linked run just created) in the workspace. */
  onOpenTask?: (next: LightweightSession) => void;
}) {
  const deliveries = useMemo(() => [...session.lwProjection.deliveries].sort((left, right) => left.number - right.number), [session.lwProjection.deliveries]);
  const [cache, setCache] = useState<LightweightPresentationCache>({});
  const [supportingError, setSupportingError] = useState("");
  // Derived JSON of each delivered stage (GET /stages/:stageId; pure reads): TEX path, attachments, earlier PDFs.
  // Each stage is read when its own delivery signature changes; a failed read keeps the earlier value and is sent
  // again after the next poll of the task (displayOrder), never in a loop (stagePresentations.ts; M6 review, batch 4).
  const poll = session.lwProjection.displayOrder;
  const signatures = new Map(deliveries.map(item => [item.stageId, lightweightPresentationSignature(item)]));
  const due = lightweightPresentationsDue([...signatures].map(([stageId, signature]) => ({ stageId, signature })), cache, poll);
  const dueKey = due.length ? JSON.stringify({ poll, due }) : "";
  const reads = useRef<{ request: number; inFlight: Map<string, string>; signal: AbortSignal | null }>({ request: 0, inFlight: new Map(), signal: null });
  useEffect(() => {
    const controller = new AbortController();
    const state = reads.current;
    state.signal = controller.signal;
    return () => { controller.abort(); state.inFlight.clear(); state.signal = null; };
  }, [session.id]);
  useEffect(() => {
    const state = reads.current;
    const signal = state.signal;
    if (!dueKey || !signal) return;
    const { poll: sentAt, due: pending } = JSON.parse(dueKey) as { poll: number; due: LightweightPresentationRead[] };
    for (const item of pending) {
      if (state.inFlight.get(item.stageId) === item.signature) continue; // already being read for this signature
      const request = ++state.request;
      state.inFlight.set(item.stageId, item.signature);
      void lightweightClient.stagePresentation(session.id, item.stageId, signal)
        .then(value => ({ ok: true as const, value }), (failure: unknown) => ({ ok: false as const, message: errorText(failure) }))
        .then(outcome => {
          if (signal.aborted) return;
          if (state.inFlight.get(item.stageId) === item.signature) state.inFlight.delete(item.stageId);
          setCache(current => mergeLightweightPresentationRead(current, { ...item, request, poll: sentAt, outcome }));
        });
    }
  }, [session.id, dueKey]);
  const presentationOf = (stageId: string) => cache[stageId]?.value ?? null;
  const supporting: SupportingFile[] = deliveries.flatMap(item => {
    const derived = presentationOf(item.stageId);
    const files = (derived?.files ?? []).map(file => ({ key: `${item.stageId}:${file.path}`, stageId: item.stageId, label: file.name, path: file.path,
      detail: `${item.label} · stage file · ${bytes(file.bytes)}${file.manuscript ? " · manuscript file" : ""}` }));
    const issues = derived?.issuesAndRevisions.path ? [{ key: `${item.stageId}:issues`, stageId: item.stageId, label: "Issues and revisions", path: derived.issuesAndRevisions.path,
      detail: `${item.label} · issues and revisions given with the delivery` }] : [];
    return [...files, ...issues];
  });
  // UI-26 (M13a part E): every version of the local part of the Final Report, oldest first as the view lists them, the earlier ones marked.
  const local = session.lwProjection.localConclusion;
  for (const version of local?.versions ?? []) supporting.push({ key: `local-conclusion:${version.n}`, stageId: FINAL_REPORT_STAGE,
    label: lightweightLocalConclusionLabel(version.n), path: version.path, detail: lightweightLocalConclusionDetail(version, local?.current ?? null), localConclusion: version.n });
  return <>
    <div className="workflow-action-grid">
      <CurrentManuscriptCard session={session} />
      <ResearchStateCard session={session} />
      <InheritedCards session={session} onOpenTask={onOpenTask} />
      {deliveries.map(item => <DeliveryCard key={`${session.id}:${item.stageId}`} session={session} delivery={item} presentation={presentationOf(item.stageId)}
        problem={lightweightPresentationProblem(cache[item.stageId], signatures.get(item.stageId) ?? "")} onSession={onSession} onOpenTask={onOpenTask} />)}
    </div>
    {!deliveries.length && <p className="empty-inline">{session.lwProjection.linkedRun ? "No stage delivered in this linked run yet. Its inherited stages are above; delivered stages appear here with their files."
      : "No stage delivered yet. Delivered stages appear here with their files."}</p>}
    {supporting.length > 0 && <details className="artifact-supporting-files" data-lw-supporting="">
      <summary><span>Supporting Files</span><span className="subtle-badge">{supporting.length} files</span></summary>
      <div className="workflow-action-grid artifact-supporting-files-grid">{supporting.map(file => <article className="workflow-action-card" key={file.key} data-lw-local-conclusion={file.localConclusion}>
        <div className="workflow-artifact-card-head"><strong>{file.label}</strong></div>
        <p className="muted workflow-artifact-status">{file.detail}</p>
        <div className="workflow-artifact-file-list">
          <FileRow label="File" path={file.path} href={lightweightFileHref(session.id, file.path)} session={session} onError={setSupportingError} />
        </div>
      </article>)}</div>
      {supportingError && <p role="alert">{supportingError}</p>}
    </details>}
    <RawRecords session={session} />
  </>;
}
