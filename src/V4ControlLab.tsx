import { useCallback, useEffect, useRef, useState } from "react";
import type { V4Command, V4Session } from "../server/src/v4/types";
import { createV4LabClient, retainV4Presentations, retainV4Snapshot, v4SessionHref, v4SessionIdFromSearch, type V4LabStatus, type V4LabPresentation } from "./v4ControlLabClient";
import V4ManualResearchPanel from "./V4ManualResearchPanel";
import { MODEL_CAPACITY_POLICY, fixedManualProvider } from "../shared/model-capacity.mjs";

const api = createV4LabClient();
const scenarioLabels: Record<string, string> = {
  success: "Complete simulated forward run", no_calculation: "Recorded no-calculation skip", missing_evidence: "Close with insufficient evidence",
  invalid_premise: "Close with invalid premise", format_once: "Recover after one format error", format_failure: "Repeated format errors",
  network_failure: "Simulated network failure (offline)", permanent_failure: "Permanent capability failure",
  repair_once: "One in-stage scientific repair", repair_exhausted: "In-stage scientific repair budget exhausted",
};
const statuses: Record<string, string> = {
  ready: "Ready", running: "Running", paused: "Paused", terminal: "Closed", not_started: "Not started",
  active: "Active", accepted: "Accepted (simulation profile)", skipped: "Skipped", failed: "Not accepted", not_executed: "Not executed",
};
const terminalLabels: Record<string, string> = {
  manuscript_candidate: "Simulated manuscript-candidate endpoint", evidence_insufficient: "Simulated evidence-insufficient closure", invalid_premise: "Simulated invalid-premise closure",
  technical_stop: "Technical stop (no scientific conclusion)", cancelled: "User stop (no scientific conclusion)",
};
const actionLabels: Record<V4Command["action"], string> = { continue: "Step", auto: "Auto", pause: "Pause", recover: "Recover", stop: "Stop" };
const layout = { display: "flex", gap: "0.75rem", flexWrap: "wrap" as const, alignItems: "center" };
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);

function initialLocation() {
  try { return { id: typeof window === "undefined" ? null : v4SessionIdFromSearch(window.location.search), error: "" }; }
  catch (error) { return { id: null, error: errorText(error) }; }
}

export default function V4ControlLab({ readOnly = true }: { readOnly?: boolean } = {}) {
  const [initial] = useState(initialLocation);
  const [sessionId, setSessionId] = useState(initial.id);
  const [session, setSession] = useState<V4Session | null>(null);
  const [status, setStatus] = useState<V4LabStatus | null>(null);
  const [scenario, setScenario] = useState("success");
  const [sourceScenario, setSourceScenario] = useState("success");
  const [presentations, setPresentations] = useState<Record<string, V4LabPresentation[]>>({});
  const [presentationBusy, setPresentationBusy] = useState(false);
  const [error, setError] = useState(initial.error);
  const [busy, setBusy] = useState<string | null>(null);
  const [interruptBusy, setInterruptBusy] = useState(false);
  const [sourceFile, setSourceFile] = useState<File | null>(null);
  const [manualModel, setManualModel] = useState("");
  const [manualResponse, setManualResponse] = useState("");
  const [reportedInput, setReportedInput] = useState("");
  const [reportedOutput, setReportedOutput] = useState("");
  const activeId = useRef(initial.id);
  const mounted = useRef(false);
  const primaryLock = useRef(false);
  const interruptLock = useRef(false);
  const presentationLock = useRef(false);
  const submissionIdentity = useRef<{ attemptId: string; response: string; requestId: string; input: string; output: string } | null>(null);

  const applySnapshot = useCallback((next: V4Session, id: string) => {
    if (mounted.current && activeId.current === id) setSession(current => retainV4Snapshot(current, next, id));
  }, []);

  const refresh = useCallback(async (id: string, signal?: AbortSignal) => {
    try { applySnapshot(await api.read(id, signal), id); }
    catch (failure) {
      if (!signal?.aborted && mounted.current && activeId.current === id) setError(errorText(failure));
    }
  }, [applySnapshot]);

  useEffect(() => {
    mounted.current = true;
    const abort = new AbortController();
    void api.status(abort.signal).then(value => {
      if (abort.signal.aborted) return;
      if (value.mode !== "simulation") throw new Error("This endpoint is not in simulation mode. Session creation is disabled.");
      setStatus(value);
      setScenario(current => value.scenarios.includes(current) ? current : value.scenarios[0] ?? "");
    }).catch(failure => { if (!abort.signal.aborted) setError(errorText(failure)); });
    return () => { mounted.current = false; abort.abort(); };
  }, []);

  useEffect(() => {
    if (!sessionId) return;
    const abort = new AbortController();
    void refresh(sessionId, abort.signal);
    return () => abort.abort();
  }, [sessionId, refresh]);

  const observing = (busy !== null && busy !== "create") || session?.status === "running" || Boolean(session?.activeCommandKey);
  useEffect(() => {
    if (readOnly || !sessionId || !observing || session?.terminal) return;
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function poll() {
      await refresh(sessionId!, abort.signal);
      if (!abort.signal.aborted) timer = setTimeout(() => { void poll(); }, 1500);
    }
    timer = setTimeout(() => { void poll(); }, 1500);
    return () => { abort.abort(); if (timer) clearTimeout(timer); };
  }, [readOnly, sessionId, observing, session?.terminal, refresh]);

  async function createSession(source = false) {
    if (readOnly || primaryLock.current || !status || !scenario || observing || (source && !status.sourceLab?.enabled)) return;
    primaryLock.current = true;
    setBusy("create"); setError("");
    try {
      const next = source ? await api.createSource(sourceScenario) : await api.create(scenario);
      if (!mounted.current) return;
      if (!retainV4Snapshot(null, next, next.id)) throw new Error("The service returned an invalid simulation session. The page was not switched.");
      const href = v4SessionHref(window.location.href, next.id);
      activeId.current = next.id;
      window.history.replaceState(null, "", href);
      setSessionId(next.id); setSession(next); setPresentations({});
    } catch (failure) { if (mounted.current) setError(`${errorText(failure)} No automatic retry was made. Check the service status first.`); }
    finally { primaryLock.current = false; if (mounted.current) setBusy(null); }
  }

  async function readPresentations(stageId: string) {
    const id = activeId.current;
    if (!id) return;
    try {
      const records = await api.presentations(id, stageId);
      if (mounted.current && activeId.current === id) setPresentations(current => ({ ...current,
        [stageId]: retainV4Presentations(current[stageId] ?? [], records) }));
    } catch (failure) { if (mounted.current && activeId.current === id) setError(errorText(failure)); }
  }

  async function createProvidedSession() {
    if (readOnly || primaryLock.current || !sourceFile || !status?.sourceValidation?.enabled || observing) return;
    primaryLock.current = true; setBusy("create"); setError("");
    try {
      // The server applies the stricter full-seed bound after preserving both bytes and text.
      if (!sourceFile.size || sourceFile.size > status.sourceValidation.seedByteLimit) throw new Error("The file is empty or exceeds 64 KiB. The source will not be truncated.");
      const bytes = new Uint8Array(await sourceFile.arrayBuffer());
      let binary = "";
      for (const byte of bytes) binary += String.fromCharCode(byte);
      if (!manualModel.trim()) throw new Error("Declare the model ID. Token capacity uses the fixed project policy.");
      const next = await api.createProvidedSource({ fileName: sourceFile.name,
        mediaType: /\.(?:tex|ltx)$/i.test(sourceFile.name) ? "application/x-tex" : "text/plain", contentBase64: btoa(binary) },
        fixedManualProvider(manualModel.trim()));
      if (!mounted.current) return;
      if (!retainV4Snapshot(null, next, next.id)) throw new Error("The returned validation session is invalid. The page was not switched.");
      activeId.current = next.id;
      window.history.replaceState(null, "", v4SessionHref(window.location.href, next.id));
      setSessionId(next.id); setSession(next); setPresentations({}); setManualResponse("");
      submissionIdentity.current = null;
    } catch (failure) { if (mounted.current) setError(`${errorText(failure)} No automatic creation or retry was made.`); }
    finally { primaryLock.current = false; if (mounted.current) setBusy(null); }
  }

  async function submitManualResponse() {
    const id = activeId.current;
    const attempt = session?.attempts?.find(item => item.id === session.activeAttemptId && item.status === "waiting_manual");
    if (readOnly || !id || !attempt?.preparedInput || !manualResponse.trim() || primaryLock.current) return;
    primaryLock.current = true; setBusy("manual-submit"); setError("");
    try {
      const parseUsage = (value: string) => {
        if (!value) return null;
        if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) throw new Error("Leave usage blank (unknown), or enter a nonnegative integer.");
        return Number(value);
      };
      const usage = { inputTokens: parseUsage(reportedInput), outputTokens: parseUsage(reportedOutput) };
      const previous = submissionIdentity.current;
      const key = previous && previous.attemptId === attempt.id && previous.response === manualResponse
        && previous.input === reportedInput && previous.output === reportedOutput ? previous.requestId : crypto.randomUUID();
      submissionIdentity.current = { attemptId: attempt.id, response: manualResponse, requestId: key, input: reportedInput, output: reportedOutput };
      const next = await api.submitManual(id, { requestId: key, attemptId: attempt.id, inputFingerprint: attempt.inputFingerprint,
        promptSha256: attempt.preparedInput.promptSha256, response: manualResponse,
        ...(!reportedInput && !reportedOutput ? {} : { usage }) });
      applySnapshot(next, id);
      if (mounted.current && activeId.current === id) { setManualResponse(""); setReportedInput(""); setReportedOutput(""); }
    } catch (failure) {
      if (mounted.current && activeId.current === id) { setError(`${errorText(failure)} The response was not automatically resubmitted and no next request was prepared. Refresh read-only first.`); void refresh(id); }
    } finally { primaryLock.current = false; if (mounted.current) setBusy(null); }
  }

  async function renderPresentation(stageId: string, retry: boolean) {
    const id = activeId.current;
    if (readOnly || !id || presentationLock.current) return;
    presentationLock.current = true; setPresentationBusy(true); setError("");
    try {
      await api.render(id, stageId, crypto.randomUUID(), retry);
      if (activeId.current === id) await readPresentations(stageId);
    } catch (failure) {
      if (mounted.current && activeId.current === id) {
        setError(`${errorText(failure)} No automatic recompilation or scientific API call was made. Read the presentation records first.`);
        void readPresentations(stageId);
      }
    } finally { presentationLock.current = false; if (mounted.current) setPresentationBusy(false); }
  }

  async function send(action: V4Command["action"]) {
    const id = activeId.current;
    const interrupt = action === "pause" || action === "stop";
    if (readOnly || !id || session?.terminal || (interrupt ? interruptLock.current : primaryLock.current)) return;
    if (interrupt) { interruptLock.current = true; setInterruptBusy(true); }
    else { primaryLock.current = true; setBusy(action); }
    setError("");
    try { applySnapshot(await api.command(id, action, crypto.randomUUID()), id); }
    catch (failure) {
      if (mounted.current && activeId.current === id) {
        setError(`${errorText(failure)} No automatic resend was made. Refresh read-only to inspect the state, then explicitly choose Recover or Step.`);
        // Ambiguous POST outcome is inspected with GET, never replayed here.
        void refresh(id);
      }
    } finally {
      if (interrupt) { interruptLock.current = false; if (mounted.current) setInterruptBusy(false); }
      else { primaryLock.current = false; if (mounted.current) setBusy(null); }
    }
  }

  const terminal = session?.terminal;
  const stage = session?.stages[session.stageId];
  const limits = session?.limits ?? status?.limits;
  const waitingManual = session?.attempts?.find(item => item.id === session.activeAttemptId && item.status === "waiting_manual");
  const sourceCheckpoint = Boolean(session?.stageProtocolId && session.stageProtocolId !== "manual-research-v1" && session.stageId === "idea_generation" && session.stages.literature_survey?.status === "accepted");
  return <main style={{ maxWidth: 1150, margin: "0 auto", padding: "2rem 1rem", display: "grid", gap: "1rem" }}>
    <header>
      <p>{readOnly ? "AutoPhysicist · Historical v4" : "AutoPhysicist v4 · Independent Control Diagnostics"}</p>
      <h1>{readOnly ? "Historical v4 Records" : "Forward-Only Workflow Validation"}</h1>
      <p role="note">{readOnly
        ? "Inspect saved v4 sessions, request packages, artifacts and presentation files. Use the Research workspace to start a lightweight project."
        : "Synthetic control tests are separate from manual API research validation. This mode makes no real model API calls or automatic web searches. Research code requires separate inspection and explicit approval. Host execution is not a secure sandbox. Request counts are not measured costs, and workflow acceptance is not journal-level validation."}</p>
    </header>
    <section className="panel" aria-labelledby="scenario-heading">
      <h2 id="scenario-heading">{readOnly ? "Read-only History" : "New Simulation Session"}</h2>
      {readOnly ? <a href="/">Open Research Workspace</a> : <><div style={layout}>
        <label style={{ flex: "1 1 260px" }}>Simulation scenario
          <select value={scenario} onChange={event => setScenario(event.target.value)} disabled={!status || Boolean(busy) || observing}>
            {!status && <option value="success">Loading simulation settings…</option>}
            {status?.scenarios.map(value => <option key={value} value={value}>{scenarioLabels[value] ?? value}</option>)}
          </select>
        </label>
        <button disabled={!status || !scenario || Boolean(busy) || observing} onClick={() => { void createSession(); }}>Create (do not advance)</button>
      </div>
      <p>Refreshing reads only the session ID in the URL. It does not automatically create, recover, or advance a session.</p></>}
    </section>
    {!readOnly && status?.sourceLab?.enabled && <section className="panel" aria-labelledby="source-lab-heading">
      <h2 id="source-lab-heading">Source → Literature Artifact Validation</h2>
      <p>Uses built-in synthetic material with local source registration. Digest, Ledger, and Literature normally use one simulated request each. Stops before Idea Generation; no live literature retrieval occurs.</p>
      <div style={layout}>
        <label>Source-chain scenario <select value={sourceScenario} onChange={event => setSourceScenario(event.target.value)} disabled={Boolean(busy) || observing}>
          {status.sourceLab.scenarios.map(value => <option key={value} value={value}>{({ success: "Complete structure", unknown: "Explicit permitted unknowns", ledger_format_once: "One Ledger format repair" } as Record<string, string>)[value] ?? value}</option>)}
        </select></label>
        <button disabled={Boolean(busy) || observing} onClick={() => { void createSession(true); }}>Create Source Chain (do not advance)</button>
      </div>
    </section>}
    {!readOnly && status?.manualResearch?.enabled && <V4ManualResearchPanel key={`${session?.id ?? "new"}:${session?.stageId ?? "new"}`} status={status} session={session} disabled={Boolean(busy) || observing}
      onError={setError} onBusy={value => { primaryLock.current = value; setBusy(value ? "manual-research" : null); }}
      onSession={(next, created) => {
        if (!created) { applySnapshot(next, next.id); return; }
        if (!retainV4Snapshot(null, next, next.id)) { setError("The returned full-workflow validation session is invalid."); return; }
        activeId.current = next.id; window.history.replaceState(null, "", v4SessionHref(window.location.href, next.id));
        setSessionId(next.id); setSession(next); setPresentations({}); setManualResponse(""); submissionIdentity.current = null;
      }} />}
    {!readOnly && status?.sourceValidation?.enabled && <section className="panel" aria-labelledby="provided-source-heading">
      <h2 id="provided-source-heading">User Source + Manual API Validation</h2>
      <p>Accepts one UTF-8 text or TeX file with its exact original bytes. PDF, archives, and server paths are not accepted here. The complete input, including original bytes, text, and receipts, is limited to 64 KiB; the usable file size is therefore smaller. Oversized inputs are explicitly rejected, not truncated.</p>
      <div style={layout}>
        <label>Source file <input type="file" accept=".txt,.text,.tex,.ltx" disabled={Boolean(busy) || observing} onChange={event => setSourceFile(event.target.files?.[0] ?? null)} /></label>
        <label>Model ID <input value={manualModel} onChange={event => setManualModel(event.target.value)} placeholder="Explicit declaration; no credentials read" /></label>
        <p>Fixed project capacity: {MODEL_CAPACITY_POLICY.contextTokens.toLocaleString("en-US")} total context / {MODEL_CAPACITY_POLICY.maxOutputTokens.toLocaleString("en-US")} maximum output tokens; {MODEL_CAPACITY_POLICY.safetyTokens.toLocaleString("en-US")} safety reserve.</p>
        <button disabled={Boolean(busy) || observing || !sourceFile || !manualModel.trim()}
          onClick={() => { void createProvidedSession(); }}>Create Source Validation (do not advance)</button>
      </div>
      <p>Registers locally first. Each subsequent Step saves one request package and pauses; submit its manual response before deciding the next step. Token capacity follows the fixed project policy, not measured provider capability; it is not automatically expanded. The literature stage preserves the fact that live retrieval was not performed and stops before Idea Generation.</p>
    </section>}
    {error && <div className="panel" role="alert">{error}</div>}
    {sessionId && <section className="panel" aria-labelledby="control-heading">
      <h2 id="control-heading">{readOnly ? "Saved Session" : "Current Validation Session"}</h2>
      <p style={{ overflowWrap: "anywhere" }}>{sessionId}</p>
      <p aria-live="polite">{session ? `${statuses[session.status] ?? session.status} · ${status?.stages.find(item => item.id === session.stageId)?.label ?? session.stageId} · revision ${session.revision}` : "Reading passively; no advance command was sent."}</p>
      <div style={layout}>
        {!readOnly && <>{(["continue", "auto", "pause", "recover", "stop"] as const).map(action => {
          const interrupt = action === "pause" || action === "stop";
          const disabled = !session || Boolean(terminal) || (sourceCheckpoint && action !== "stop")
            || (Boolean(waitingManual) && action !== "stop" && action !== "recover")
            || (interrupt ? interruptBusy : Boolean(busy) || (action !== "recover" && observing));
          return <button key={action} className={action === "stop" ? "ghost danger-button" : "ghost"} disabled={disabled} onClick={() => { void send(action); }}>{actionLabels[action]}</button>;
        })}</>}
        <button className="ghost" onClick={() => { void refresh(sessionId); }}>Refresh (read-only)</button>
      </div>
      {busy && <p role="status">{busy === "create" ? "Creating" : busy === "manual-submit" ? "Saving and validating the manual response. No next request is prepared automatically." : `${actionLabels[busy as V4Command["action"]]} command is being processed. An automatic run can still be paused or stopped.`}</p>}
      {!readOnly && <p>Step reserves at most one request. Manual mode only reserves the allowance and saves the request package. Recover does not imply a resend or scientific acceptance. Technical and user stops are not classified as scientific conclusions.</p>}
      {!readOnly && sourceCheckpoint && <p role="status">The source-chain checkpoint is complete. Idea Generation has not started and the full research workflow has not completed. Inspect the accepted JSON and optionally generate separate presentation copies.</p>}
      {session?.activeAttemptId && <p style={{ overflowWrap: "anywhere" }}>Saved pending attempt: {session.activeAttemptId}.{!readOnly && (waitingManual ? " The manual request is saved. After a restart, it can be read and submitted without preparing another request." : " After restarting, inspect the state and explicitly click Recover.")}</p>}
    </section>}
    {waitingManual?.preparedInput && session && <section className="panel" aria-labelledby="manual-heading">
      <h2 id="manual-heading">{readOnly ? "Saved Manual Request" : "Waiting Manual API Request"}</h2>
      <p>{readOnly ? "The saved request package contains its original prompt, template and binding information. Recorded deadline: " : "One request allowance is reserved; no model API call was sent. The download contains the complete prompt, template, and binding information. Request deadline: "}{new Date(waitingManual.deadlineAt).toLocaleString()}.</p>
      <p><a href={api.manualRequestHref(session.id)}>Download Saved Request (read-only)</a></p>
      <details><summary>View Complete Prompt</summary><pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", maxHeight: 420, overflow: "auto" }}>{waitingManual.preparedInput.prompt}</pre></details>
      {!readOnly && <><label>Paste the complete matching JSON response (limit {session?.stageProtocolId === "manual-research-v1" ? 512 : 128} KiB)
        <textarea rows={12} value={manualResponse} onChange={event => setManualResponse(event.target.value)} disabled={Boolean(busy)} />
      </label>
      <div style={layout}>
        <label>Reported input tokens (blank means unknown)<input inputMode="numeric" value={reportedInput} onChange={event => setReportedInput(event.target.value)} /></label>
        <label>Reported output tokens (blank means unknown)<input inputMode="numeric" value={reportedOutput} onChange={event => setReportedOutput(event.target.value)} /></label>
        <button disabled={Boolean(busy) || !manualResponse.trim()} onClick={() => { void submitManualResponse(); }}>Submit This Response (do not advance)</button>
      </div>
      <p>Usage is operator-reported, not measured by the application. Unreported tokens and costs remain unknown, not zero.</p></>}
    </section>}
    {readOnly && session && <section className="panel" aria-labelledby="saved-artifacts-heading">
      <h2 id="saved-artifacts-heading">Saved Artifacts</h2>
      <ul>{session.artifacts.map(artifact => <li key={artifact.id}><a href={api.artifactHref(session.id, artifact.id)} target="_blank" rel="noreferrer">{artifact.kind} · {artifact.id}</a></li>)}</ul>
      {session.stageProtocolId === "manual-research-v1" && session.artifacts.some(artifact => artifact.kind === "final_report") &&
        <a href={api.scientificReportHref(session.id)} target="_blank" rel="noreferrer">Open Saved Final Report</a>}
    </section>}
    {session?.stageProtocolId && status?.sourceLab?.presentationEnabled && <section className="panel" aria-labelledby="presentation-heading">
      <h2 id="presentation-heading">{readOnly ? "Saved Presentation Copies" : "Independent Presentation Copies"}</h2>
      {!readOnly && <p>PDF compilation occurs locally only after an explicit click. Failure does not regenerate scientific JSON or consume model allowance. Each authority artifact has at most three local compilation attempts. Equation-preview limitations and original formulas remain in the presentation records.</p>}
      {(["source_resolution_digest", "source_formula_ledger"] as const).map(stageId => <div key={stageId} style={{ marginBottom: "1rem" }}>
        <h3>{stageId === "source_resolution_digest" ? "Source Digest" : "Source Formula Ledger"}</h3>
        <div style={layout}>
          {!readOnly && <><button disabled={presentationBusy || session.stages[stageId]?.status !== "accepted"} onClick={() => { void renderPresentation(stageId, false); }}>Generate Presentation (preserve existing copies)</button>
          <button disabled={presentationBusy || session.stages[stageId]?.status !== "accepted"} onClick={() => { void renderPresentation(stageId, true); }}>Retry Local Presentation Explicitly</button></>}
          <button onClick={() => { void readPresentations(stageId); }}>Read Presentation Records</button>
        </div>
        {(presentations[stageId] ?? []).map(record => <div key={record.attemptId}>
          <p>{({ pending: "Pending / outcome unconfirmed", succeeded: "Presentation generated", failed: "Presentation failed; scientific JSON preserved" })[record.status]} {record.error ?? ""}</p>
          {record.warnings?.map((warning, index) => <p key={index}>{warning}</p>)}
          {record.status !== "pending" && <p>{(["json", "tex", "text", "log", "pdf"] as const).filter(kind => record.files?.[kind]).map(kind =>
            <a key={kind} href={api.presentationFileHref(session.id, stageId, record.attemptId, kind)} target="_blank" rel="noreferrer" style={{ marginRight: "1rem" }}>{kind.toUpperCase()}</a>)}</p>}
        </div>)}
      </div>)}
    </section>}
    {limits && <section className="panel" aria-labelledby="budget-heading">
      <h2 id="budget-heading">Pinned Budget</h2>
      <p>{session?.manualProvider ? "Manual request reservations (not actual HTTP calls)" : "Simulated request allowance"}: task {session?.totalRequests ?? 0} / {limits.taskRequests}; current stage {stage?.requests ?? 0} / {limits.stageRequests}.</p>
      <p>Per stage: scientific repairs {stage?.calls.scientific_repair ?? 0}/{limits.scientificRepairs}; format repairs {stage?.calls.format_repair ?? 0}/{limits.formatRepairs}; transport retries {stage?.calls.transport_retry ?? 0}/{limits.transportRetries}; artifact access {stage?.calls.artifact_access ?? 0}/{limits.artifactAccess}; continuation {stage?.calls.continuation ?? 0}/{limits.continuations}.</p>
      <p>Task {limits.taskMs / 1000} seconds; stage {limits.stageMs / 1000} seconds; request {limits.requestMs / 1000} seconds. Refreshing, changing commands, or recovering does not reset the budget.</p>
      {session && <p>Pinned task deadline: {new Date(session.deadlineAt).toLocaleString()}. Actual tokens / costs: not measured.</p>}
    </section>}
    {session && <section className="panel" aria-labelledby="stages-heading">
      <h2 id="stages-heading">Stage Ledger</h2>
      <div style={{ overflowX: "auto" }}><table style={{ width: "100%", textAlign: "left", borderSpacing: "0 0.5rem" }}>
        <thead><tr><th>Stage</th><th>Status</th><th>Requests</th><th>Reason</th></tr></thead>
        <tbody>{Object.entries(session.stages).map(([id, value]) => <tr key={id} aria-current={id === session.stageId ? "step" : undefined}>
          <td>{status?.stages.find(item => item.id === id)?.label ?? id}</td><td>{statuses[value.status] ?? value.status}</td><td>{value.requests}</td><td style={{ overflowWrap: "anywhere", maxWidth: 420 }}>{value.reason ?? "—"}</td>
        </tr>)}</tbody>
      </table></div>
    </section>}
    {terminal && session && <section className="panel" aria-labelledby="terminal-heading">
      <h2 id="terminal-heading">{readOnly ? "Recorded Outcome" : terminalLabels[terminal.kind] ?? terminal.kind}</h2>
      <p>{readOnly ? "This is the saved v4 terminal record." : "This terminal state is immutable. The following is the simulation control record, not a manuscript or scientific acceptance."}</p>
      <pre>{terminal.reportText}</pre>
      <p><a href={api.reportHref(session.id)} target="_blank" rel="noreferrer">Open Terminal Text Report (read-only)</a></p>
    </section>}
  </main>;
}
