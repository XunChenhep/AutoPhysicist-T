// M14a/b, UI-13/14: existing card forms only. The source stays frozen; opening the
// inline preview is a read, and Create linked run is the sole confirmed write.
import { useEffect, useRef, useState } from "react";
import type { V4Session } from "../../server/src/v4/types";
import { LinkedRunNewConfig, LinkedRunPreviewLimits } from "./LightweightLinkedRun";
import { lightweightConsumptionText } from "./display";
import { type LightweightSession } from "./projection";
import { legacyClient, legacyStorageFor, LegacyLinkedRunCreatedError, type LegacyClient, type LegacyLinkPreview, type LegacySavedBoundary } from "./legacyClient";

const errorText = (value: unknown) => value instanceof Error ? value.message : String(value);
const count = (value: number) => value.toLocaleString("en-US");

/** UI-14, including the seven sessionless old drafts; no write or model call. */
export function LegacyFrozenBanner({ sessionId, draft = false, sourceRevision }: { sessionId: string; draft?: boolean; sourceRevision?: number }) {
  const metadata = sourceRevision === undefined ? null : legacyStorageFor(sessionId, sourceRevision);
  return <div className="panel" role="status" data-lw-legacy-frozen={sessionId}>
    <p className="muted">{draft
      ? "This legacy draft is frozen and read-only. It has no saved stage boundary and cannot be started or converted here. Create a lightweight task for new research."
      : "This legacy task is frozen and read-only. Viewing, exports and request-package exports remain available. To continue research, use Create linked run from here… on a saved stage boundary."}</p>
    {metadata && <>
      <p className="muted" data-lw-legacy-storage="">{`Historical storage source ${metadata.rootKey}: ${metadata.sessionId}@r${metadata.revision}. Storage facts only; old judgements are historical, to be re-checked.`}</p>
      {metadata.limits.map((limit, index) => <p className="muted" key={`limit-${index}`} data-lw-legacy-limit={limit.kind}>{`${limit.kind} (${limit.path}): ${limit.message}`}</p>)}
      {metadata.originalErrors.map((error, index) => <p className="muted" key={`error-${index}`} data-lw-legacy-original-error="">{`Original recorded error (verbatim): ${error}`}</p>)}
    </>}
  </div>;
}

/** The approved preview text, isolated for offline rendering tests. No interpretation of scientific content. */
export function LegacyLinkedRunPreviewContents({ preview }: { preview: LegacyLinkPreview }) {
  return <>
    <p className="muted">{`A new task inherits historical stages 1-${preview.boundary.stageNumber} as read-only files (inherited/). ${preview.legacy.sessionId}@r${preview.legacy.revision} is not changed. These are historical records, not stages delivered in the new run.`}</p>
    <details open data-lw-preview-inherited=""><summary>{`Inherited content (${count(preview.inheritedStages.length)} stages, ${count(preview.files)} files, ${count(preview.bytes)} bytes)`}</summary>
      <ul>{preview.inheritedStages.map(stage => <li key={stage.stageId} className="muted" data-lw-legacy-inherited-stage={stage.stageId}>
        <span>{`${String(stage.stageNumber).padStart(2, "0")} ${stage.label} · historical source ${stage.deliveredInTask} · historical judgement, to be re-checked${stage.incomplete ? " · historical stage not accepted by the old flow (not a new-flow delivery)" : ""}`}</span>
        {stage.localNotes.map((note, index) => <p className="muted" key={index}>{note.text}</p>)}
      </li>)}</ul>
    </details>
    <LinkedRunPreviewLimits preview={preview} />
    <details open data-lw-preview-consumption=""><summary>Consumption so far</summary>
      <p className="muted">{`${preview.consumption.origin.taskId}: ${lightweightConsumptionText(preview.consumption.origin)}; its hard request budget: ${preview.consumption.origin.requestLimit ?? "not set"}.`}</p>
      {preview.consumption.originInherited && <p className="muted">{`Inherited by it from earlier tasks: ${lightweightConsumptionText(preview.consumption.originInherited)}.`}</p>}
      <p className="muted">{`Cumulative before the new run: ${lightweightConsumptionText(preview.consumption.cumulative)}. The new run keeps its own account.`}</p>
    </details>
    <LinkedRunNewConfig preview={preview} />
    {(preview.afterBoundary.stages.length > 0 || preview.afterBoundary.calls > 0 || preview.afterBoundary.files > 0) && <p className="muted" data-lw-preview-after="">
      {`Records after this boundary are listed, not inherited: ${count(preview.afterBoundary.stages.length)} stages, ${count(preview.afterBoundary.calls)} calls, ${count(preview.afterBoundary.files)} files.`}</p>}
  </>;
}

function LegacyLinkedRunDialog({ session, boundary, client, onOpenTask, onClose }: {
  session: V4Session; boundary: LegacySavedBoundary; client: LegacyClient; onOpenTask?: (next: LightweightSession) => void; onClose: () => void;
}) {
  const [preview, setPreview] = useState<LegacyLinkPreview | null>(null);
  const [status, setStatus] = useState("Reading what a linked run from this historical boundary would inherit...");
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState(false);
  const inFlight = useRef(false);
  useEffect(() => {
    const controller = new AbortController();
    void client.locate(session.id, session.revision, controller.signal)
      .then(source => client.preview(source, session.revision, boundary.stageId, controller.signal))
      .then(value => { if (!controller.signal.aborted) { setPreview(value); setStatus(""); } })
      .catch(error => { if (!controller.signal.aborted) setStatus(`The preview could not be read: ${errorText(error)} Nothing was created.`); });
    return () => controller.abort();
  }, [client, session.id, session.revision, boundary.stageId]);
  async function create() {
    if (inFlight.current || !preview || created) return;
    inFlight.current = true; setBusy(true); setStatus("");
    try { const next = await client.create(preview); setCreated(true); onOpenTask?.(next); onClose(); }
    catch (error) {
      if (error instanceof LegacyLinkedRunCreatedError) { setCreated(true); setStatus(error.message); }
      else setStatus(`Creation did not complete: ${errorText(error)} The historical task was not changed. Refresh Projects before repeating an uncertain request.`);
    } finally { inFlight.current = false; setBusy(false); }
  }
  return <div className="workflow-action-card" role="dialog" aria-modal="false" aria-label={`Linked run from after ${boundary.label}`} data-lw-legacy-linked-run-preview={boundary.stageId}>
    <div className="workflow-artifact-card-head"><strong>Linked run from after {boundary.label}</strong></div>
    {!preview ? <p role="status" className="muted">{status}</p> : <>
      <LegacyLinkedRunPreviewContents preview={preview} />
      <div className="workflow-action-row">
        <button type="button" disabled={busy || created || !onOpenTask} onClick={() => void create()}>{busy ? "Creating..." : "Create linked run"}</button>
        <button type="button" className="ghost" disabled={busy} onClick={onClose}>Cancel</button>
      </div>
      {status && <p role="alert">{status}</p>}
    </>}
  </div>;
}

/** UI-13: a saved historical boundary, including unjudged/in-progress/adverse records. */
export function LegacyLinkedRunEntry({ session, boundary, onOpenTask, client = legacyClient }: {
  session: V4Session; boundary: LegacySavedBoundary; onOpenTask?: (next: LightweightSession) => void; client?: LegacyClient;
}) {
  const [open, setOpen] = useState(false);
  return <>
    <div className="workflow-action-row" data-lw-legacy-linked-run-entry={boundary.stageId}>
      <button type="button" className="ghost" disabled={!boundary.available} aria-expanded={open}
        title={boundary.available ? `Preview historical records through ${boundary.label}; nothing is created until you confirm.` : `Not available here: ${boundary.reason}`}
        onClick={() => setOpen(value => !value)}>Create linked run from here…</button>
    </div>
    {open && <LegacyLinkedRunDialog key={`${session.id}@r${session.revision}:${boundary.stageId}`} session={session} boundary={boundary} client={client} onOpenTask={onOpenTask} onClose={() => setOpen(false)} />}
  </>;
}
