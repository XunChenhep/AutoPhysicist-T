import { useEffect, useRef, useState, type ReactNode } from "react";
import type { V4Artifact, V4Session } from "../server/src/v4/types";
import type { V4LabPresentation, V4LabStatus } from "./v4ControlLabClient";
import { createV4LabClient, retainV4Presentations } from "./v4ControlLabClient";
import V4ManualResearchPanel from "./V4ManualResearchPanel";
import { WORKFLOW_DEFINITION } from "../server/src/generated/workflowDefinition.generated";
import { readExecutionConfiguration, saveExecutionConfiguration, type V4ExecutionConfiguration } from "./v4ExecutionConfiguration";
import { LegacyLinkedRunEntry } from "./lightweight/LegacyLinkedRun";
import { savedLegacyBoundaries } from "./lightweight/legacyClient";
import type { LightweightSession } from "./lightweight/projection";
const api = createV4LabClient();

function ExecutionConfiguration({ session, disabled, onConfigured, onError, onBusy, detectedPython, suggestedWorkspace }: {
  session: V4Session; disabled: boolean; onConfigured: (value: V4ExecutionConfiguration) => void;
  onError: (value: string) => void; onBusy: (value: boolean) => void; detectedPython?: string; suggestedWorkspace?: string;
}) {
  const [shown, setShown] = useState<V4ExecutionConfiguration | null>(null);
  const [python, setPython] = useState("");
  const [workspace, setWorkspace] = useState(suggestedWorkspace ?? "");
  const [saving, setSaving] = useState(false);
  const saveInFlight = useRef(false);
  useEffect(() => {
    const controller = new AbortController();
    void readExecutionConfiguration(session.id, controller.signal).then(value => {
      if (controller.signal.aborted) return;
      setShown(value); onConfigured(value);
      setPython(value.configuration?.pythonExecutable ?? value.effective?.pythonExecutable ?? "");
      if (value.configuration?.workspacePath) setWorkspace(value.configuration.workspacePath);
    }).catch(error => { if (!controller.signal.aborted) onError(String(error)); });
    return () => controller.abort();
  }, [session.id, onConfigured, onError]);
  async function save() {
    if (!shown || saveInFlight.current || disabled) return;
    saveInFlight.current = true; setSaving(true); onBusy(true); onError("");
    try {
      const next = await saveExecutionConfiguration(session.id, session.revision, shown, python.trim(), workspace.trim());
      setShown(next); onConfigured(next);
    } catch (error) { onError(`${error instanceof Error ? error.message : String(error)} No execution or automatic retry was started.`); }
    finally { saveInFlight.current = false; setSaving(false); onBusy(false); }
  }
  return <section className="panel" aria-label="Execution configuration">
    <h3>Execution Configuration</h3>
    <p>Choose an existing Python executable and workspace. Saving only binds these paths; it does not run Python, install dependencies, or start a task.</p>
    {shown ? <p className="muted">{shown.configured ? `Configured from ${shown.source}` : "Not configured"} · configuration revision {shown.revision}{shown.pinnedAfterExecution ? " · pinned by execution history" : ""}</p> : <p role="status">Reading execution configuration...</p>}
    <label className="field-label">Absolute Python executable <input value={python} disabled={disabled || saving || !shown || shown.pinnedAfterExecution} onChange={event => setPython(event.target.value)} placeholder="Absolute path to an existing Python executable" /></label>
    <button type="button" className="ghost" disabled={disabled || saving || !shown || shown.pinnedAfterExecution || !detectedPython} onClick={() => { if (detectedPython) setPython(detectedPython); }}>Use Detected Python (do not run)</button>
    {!detectedPython && <p className="muted">No previously detected Python path is available. Enter the exact path, or explicitly use the original runtime rescan control.</p>}
    <label className="field-label">Existing workspace directory <input value={workspace} disabled={disabled || saving || !shown || shown.pinnedAfterExecution} onChange={event => setWorkspace(event.target.value)} placeholder="Absolute path to an existing workspace directory" /></label>
    <p><button type="button" disabled={disabled || saving || !shown || shown.pinnedAfterExecution || !python.trim() || !workspace.trim()} onClick={() => void save()}>Save Execution Configuration (do not run)</button></p>
    {shown && <p className="muted">{shown.notice}</p>}
  </section>;
}

export function V4OriginalTools({ session, disabled, onSession, onError, onBusy, onClose, initialFile, detectedPython, suggestedWorkspace, mode = "manual" }: {
  session: V4Session | null; disabled: boolean; onSession: (next: V4Session, created?: boolean) => void;
  onError: (value: string) => void; onBusy: (value: boolean) => void; onClose: () => void; initialFile?: File; detectedPython?: string; suggestedWorkspace?: string;
  /** Main workspace exposes contextual source upload only, never developer execution/handoff controls. */
  mode?: "manual" | "evidence" | "execution";
}) {
  const [status, setStatus] = useState<V4LabStatus | null>(null);
  const [executionConfiguration, setExecutionConfiguration] = useState<V4ExecutionConfiguration | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void api.status(controller.signal).then(setStatus).catch(error => { if (!controller.signal.aborted) onError(String(error)); });
    return () => controller.abort();
  }, [onError]);
  const effectiveStatus = status && session?.stageId === "program_execution" && status.manualResearch
    ? { ...status, manualResearch: { ...status.manualResearch, execution: { ...status.manualResearch.execution, enabled: executionConfiguration?.configured === true } } } : status;
  const heading = mode === "evidence" ? "Upload Source" : mode === "execution" ? "Execution Diagnostics" : session ? "Manual API tools" : "New Project";
  return <section className="panel" aria-label={heading}>
    <div className="section-head"><h2>{heading}</h2>{mode !== "execution" && <button className="ghost compact-button" disabled={disabled} onClick={onClose}>Close</button>}</div>
    {mode === "manual" && session && <p>{session.attempts.some(attempt => attempt.id === session.activeAttemptId && attempt.status === "waiting_manual")
      ? <a href={api.manualRequestHref(session.id, session.revision)} target="_blank" rel="noreferrer">Open current API request</a>
      : "No API request is currently waiting for a response."} · Responses are bound to their original request. No automatic retries or paid model calls.</p>}
    {mode !== "evidence" && session?.stageId === "program_execution" && <ExecutionConfiguration key={session.id} session={session} disabled={disabled} onConfigured={setExecutionConfiguration} onError={onError} onBusy={onBusy} detectedPython={detectedPython} suggestedWorkspace={suggestedWorkspace} />}
    {effectiveStatus ? <V4ManualResearchPanel key={`execution-config-${executionConfiguration?.revision ?? "unread"}`} section={mode === "manual" ? "all" : mode} initialFile={initialFile} status={effectiveStatus} session={session} disabled={disabled} onSession={onSession} onError={onError} onBusy={onBusy} /> : <p role="status">Loading capabilities...</p>}
  </section>;
}

/** The card's identity is the immutable accepted artifact, never a mutable current stage. */
export function V4OriginalArtifactCard({ sessionId, artifact, accepted, adverse = false, presentationContextKey = "", historical = false, linkedEntry, sourceRevision }: {
  sessionId: string; artifact: V4Artifact; accepted: boolean; adverse?: boolean; presentationContextKey?: string; historical?: boolean; linkedEntry?: ReactNode; sourceRevision?: number;
}) {
  const canPresent = accepted || adverse;
  const stageLabel = WORKFLOW_DEFINITION.navigatorStages.find(stage => stage.id === artifact.stageId)?.label ?? artifact.stageId;
  const recordLabel = artifact.kind.replace(/[_-]+/g, " ").replace(/\b\w/g, character => character.toUpperCase());
  const [presentations, setPresentations] = useState<V4LabPresentation[]>([]);
  const [error, setError] = useState("");
  const [inspectedContext, setInspectedContext] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const inFlight = useRef(false);
  const mounted = useRef(false);
  const intent = useRef<{ requestId: string; retry: boolean } | null>(null);
  const inspectionKey = JSON.stringify([sessionId, artifact.id, artifact.sha256, presentationContextKey]);
  const currentContext = useRef(inspectionKey);
  const inspected = inspectedContext === inspectionKey;
  const currentPresentations = inspected ? presentations.filter(record => record.isCurrentRecipe === true) : [];
  const latest = currentPresentations[currentPresentations.length - 1];
  useEffect(() => {
    currentContext.current = inspectionKey;
    intent.current = null;
  }, [inspectionKey]);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    if (!canPresent) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      try {
        const records = await api.presentations(sessionId, artifact.stageId, sourceRevision);
        if (records.some(record => record.stageId !== artifact.stageId)) throw new Error("Different-stage presentation receipt; no files were adopted.");
        if (cancelled) return;
        setPresentations(current => retainV4Presentations(current, records));
        setInspectedContext(inspectionKey); setError("");
        const currentRecords = records.filter(record => record.isCurrentRecipe === true);
        if (currentRecords[currentRecords.length - 1]?.status === "pending") timer = setTimeout(() => { void read(); }, 2000);
      } catch (failure) { if (!cancelled) { setError(String(failure)); setInspectedContext(null); } }
    };
    void read(); // Passive reads only, including pending receipt polling. Never auto-render or retry.
    return () => { cancelled = true; if (timer) clearTimeout(timer); };
  }, [sessionId, artifact.stageId, canPresent, refresh, inspectionKey, sourceRevision]);
  async function renderPresentation() {
    if (historical || !canPresent || !inspected || inFlight.current || latest?.status === "pending") return;
    inFlight.current = true; setBusy(true); setError("");
    // An uncertain POST keeps its exact request identity. Explicit failed compilation retries use a new identity.
    // Generic reports retain a shared authority retry budget across renderer upgrades;
    // manuscript author snapshots instead start a new presentation recipe.
    intent.current ??= { requestId: crypto.randomUUID(), retry: latest?.status === "failed"
      || artifact.stageId !== "manuscript_draft" && presentations.length > 0 };
    try {
      const receipt = await api.render(sessionId, artifact.stageId, intent.current.requestId, intent.current.retry);
      if (receipt.stageId !== artifact.stageId) throw new Error("Different-stage presentation receipt; no files were adopted.");
      if (!mounted.current) return;
      const sameContext = currentContext.current === inspectionKey;
      setPresentations(current => retainV4Presentations(current, [{ ...receipt, isCurrentRecipe: sameContext && receipt.isCurrentRecipe === true }]));
      intent.current = null;
      if (!sameContext) setInspectedContext(null);
      if (receipt.status === "pending" || !sameContext) setRefresh(value => value + 1);
    } catch (failure) {
      if (mounted.current && currentContext.current === inspectionKey) setError(`${failure instanceof Error ? failure.message : String(failure)} No automatic retry was started. Repeating this action retains the same request identity.`);
    } finally { inFlight.current = false; if (mounted.current) setBusy(false); }
  }
  const successful = presentations.filter(record => record.status === "succeeded");
  const currentSuccesses = inspected ? successful.filter(record => record.isCurrentRecipe === true) : [];
  const latestSuccess = currentSuccesses[currentSuccesses.length - 1] ?? successful[successful.length - 1];
  const earlierPdfs = successful.filter(record => record.files?.pdf && record.attemptId !== latestSuccess?.attemptId);
  const jsonReceipt = latestSuccess?.files?.json ? latestSuccess : undefined;
  const files = [{ label: "JSON", kind: "json" as const, receipt: jsonReceipt,
    href: jsonReceipt ? api.presentationFileHref(sessionId, artifact.stageId, jsonReceipt.attemptId, "json", sourceRevision) : api.artifactHref(sessionId, artifact.id, sourceRevision) },
    ...([ ["tex", "TEX"], ["text", "TXT"], ["pdf", "PDF"] ] as const).flatMap(([kind, label]) => latestSuccess?.files?.[kind]
      ? [{ label, kind, receipt: latestSuccess, href: api.presentationFileHref(sessionId, artifact.stageId, latestSuccess.attemptId, kind, sourceRevision) }] : [])];
  async function copyPath(kind: "json" | "tex" | "text" | "pdf", receipt: V4LabPresentation | undefined) {
    if (!receipt?.files?.[kind]) return;
    try {
      const location = await api.presentationFileLocation(sessionId, artifact.stageId, receipt.attemptId, kind, sourceRevision);
      const file = receipt.files[kind];
      if (location.sessionId !== sessionId || location.stageId !== artifact.stageId || location.artifactId !== artifact.id
        || location.authoritySha256 !== artifact.sha256 || location.attemptId !== receipt.attemptId || location.kind !== kind
        || (receipt.rendererVersion && location.rendererVersion !== receipt.rendererVersion)
        || location.sha256 !== file.sha256 || location.byteLength !== file.byteLength
        || typeof location.absolutePath !== "string" || !/^(?:[A-Za-z]:[\\/]|\/|\\\\)/.test(location.absolutePath)
        || Array.from(location.absolutePath).some(character => character.charCodeAt(0) < 32)) throw new Error("Unverified or differently bound local file path; nothing was copied.");
      if (!mounted.current) return;
      await navigator.clipboard.writeText(location.absolutePath);
      if (mounted.current) setError("");
    } catch (failure) { if (mounted.current) setError(String(failure)); }
  }
  return <article className="workflow-action-card">
    <div className="workflow-artifact-card-head"><strong>{canPresent ? stageLabel : `${stageLabel}: ${recordLabel}`}</strong></div>
    <p className="muted workflow-artifact-status">{files.length} available file{files.length === 1 ? "" : "s"}{historical ? " · historical record; old judgement, to be re-checked" : ""}{adverse ? " · recorded adverse conclusion; stage did not pass" : accepted ? " · accepted stage artifact" : " · recorded artifact"}</p>
    <div className="workflow-artifact-file-list">{files.map(file => <div className="workflow-artifact-file-row" key={file.label}>
      <span className="workflow-artifact-file-label">{file.label}</span><div className="workflow-action-row">
        <button type="button" className="ghost" disabled={!file.receipt}
          title={!file.receipt ? "No local presentation file exists yet. Open downloads the recorded JSON without generating a file." : undefined}
          onClick={() => { void copyPath(file.kind, file.receipt); }}>Copy Path</button>
        <a className="button-link ghost" href={file.href} target="_blank" rel="noreferrer">Open</a>
      </div>
    </div>)}</div>
    {canPresent && <div className="workflow-action-row">
      {!inspected ? <button type="button" className="ghost" disabled={busy} onClick={() => setRefresh(value => value + 1)}>Refresh PDF Status</button>
        : !historical && latest?.status !== "succeeded" && <button type="button" className="ghost" disabled={busy || latest?.status === "pending"} onClick={() => void renderPresentation()}>{busy || latest?.status === "pending" ? "Generating PDF..." : latest?.status === "failed" ? "Retry PDF" : "Generate PDF"}</button>}
    </div>}
    {latest?.status === "failed" && <p role="status">PDF generation failed: {latest.error ?? "See the recorded presentation details."} Accepted scientific content is unchanged.</p>}
    {historical && canPresent && inspected && <p className="muted">Historical saved presentation files only. Generation and retries are unavailable; missing files are not reconstructed.</p>}
    {!historical && canPresent && inspected && latestSuccess && latestSuccess.isCurrentRecipe !== true && <p className="muted">The available files use earlier presentation settings. Generate PDF creates an updated presentation.</p>}
    {latest?.warnings.length ? <details><summary>Presentation notes</summary>{latest.warnings.map((warning, index) => <p key={index}>{warning}</p>)}</details> : null}
    {earlierPdfs.length > 0 && <details><summary>Earlier PDF presentations</summary>{earlierPdfs.map(record => <p key={record.attemptId}><a className="button-link ghost" href={api.presentationFileHref(sessionId, artifact.stageId, record.attemptId, "pdf", sourceRevision)} target="_blank" rel="noreferrer">Open earlier PDF</a></p>)}</details>}
    {error && <p role="alert">{error}</p>}
    {linkedEntry}
  </article>;
}

export function V4OriginalArtifacts({ session, authors = [], legacyReadOnly = false, onOpenTask }: {
  session: V4Session; authors?: import("./types").AuthorProfile[]; legacyReadOnly?: boolean; onOpenTask?: (next: LightweightSession) => void;
}) {
  const artifacts = session.artifacts.filter(item => item.author !== "user_seed" && item.kind !== "external_evidence");
  // This only exposes a candidate record; the server verifies the exact accepted
  // adverse attempt and its immutable diagnostic before allowing a presentation.
  const isAdverse = (artifact: V4Artifact) => ["data_need_check", "data_contract", "data_auto_acquisition", "data_intake_validation",
    "derivation_plan", "derivation_execution", "derivation_review", "calculation_need_check", "evidence_synthesis"].includes(artifact.stageId)
    && session.stages[artifact.stageId]?.status === "failed"
    && session.forwardCompletion?.issues.some(issue => issue.stageId === artifact.stageId
      && (issue.kind === "evidence_insufficient" || (artifact.stageId !== "evidence_synthesis" && issue.kind === "invalid_premise"))) === true;
  // Stage membership alone also includes mechanical appendices and repair records.
  // Only the accepted output kind occupies the primary stage card, including factual final-report fallbacks.
  const isPrimary = (artifact: V4Artifact) => {
    const stage = session.stages[artifact.stageId];
    const binding = WORKFLOW_DEFINITION.forwardWorkflow.stages.find(item => item.id === artifact.stageId);
    return (stage?.status === "accepted" || isAdverse(artifact)) && stage.acceptedArtifactIds.includes(artifact.id)
      && binding?.requiredArtifactKinds.length === 1 && binding.requiredArtifactKinds[0] === artifact.kind;
  };
  const primary = artifacts.filter(isPrimary);
  const supporting = artifacts.filter(artifact => !isPrimary(artifact));
  const boundaries = legacyReadOnly ? savedLegacyBoundaries(session) : [];
  const displayed = [...primary, ...supporting];
  const entry = (artifact: V4Artifact) => {
    const boundary = boundaries.find(item => item.stageId === artifact.stageId);
    return boundary && displayed.find(item => item.stageId === artifact.stageId)?.id === artifact.id
      ? <LegacyLinkedRunEntry session={session} boundary={boundary} onOpenTask={onOpenTask} /> : undefined;
  };
  const withoutArtifacts = boundaries.filter(boundary => !displayed.some(artifact => artifact.stageId === boundary.stageId));
  return <>
    <div className="workflow-action-grid">{primary.map(artifact =>
      <V4OriginalArtifactCard key={`${session.id}:${artifact.id}`} sessionId={session.id} artifact={artifact} accepted={!isAdverse(artifact)} adverse={isAdverse(artifact)}
        historical={legacyReadOnly} sourceRevision={session.revision} linkedEntry={entry(artifact)} presentationContextKey={artifact.stageId === "manuscript_draft" ? JSON.stringify(authors) : ""} />)}
      {withoutArtifacts.map(boundary => <article key={boundary.stageId} className="workflow-action-card" data-lw-legacy-saved-stage={boundary.stageId}>
        <div className="workflow-artifact-card-head"><strong>{boundary.label}</strong></div>
        <p className="muted workflow-artifact-status">{`Historical saved stage record · ${boundary.historicalStatus} · old judgement, to be re-checked; not delivered in a new run.`}</p>
        {session.stages[boundary.stageId as keyof V4Session["stages"]]?.reason != null && <p className="muted">{`Historical engine stage record; author was not separately recorded. Verbatim: ${session.stages[boundary.stageId as keyof V4Session["stages"]].reason}`}</p>}
        <LegacyLinkedRunEntry session={session} boundary={boundary} onOpenTask={onOpenTask} />
      </article>)}</div>
    {supporting.length > 0 && <details className="artifact-supporting-files">
      <summary><span>Supporting Files</span><span className="subtle-badge">{supporting.length} files</span></summary>
      <div className="workflow-action-grid artifact-supporting-files-grid">{supporting.map(artifact =>
        <V4OriginalArtifactCard key={`${session.id}:${artifact.id}`} sessionId={session.id} artifact={artifact} accepted={false} historical={legacyReadOnly} sourceRevision={session.revision} linkedEntry={entry(artifact)} />)}</div>
    </details>}
    {!artifacts.length && <p className="empty-inline">No workflow artifacts generated yet.</p>}
    {session.terminal && <p><a href={api.finalDeliveryHref(session.id, session.revision)} target="_blank" rel="noreferrer">Open final delivery</a></p>}
  </>;
}
