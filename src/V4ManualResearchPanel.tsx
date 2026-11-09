import { useEffect, useRef, useState } from "react";
import type { V4Session } from "../server/src/v4/types";
import { createV4LabClient, type V4LabStatus } from "./v4ControlLabClient";
import { MODEL_CAPACITY_POLICY, MODEL_CAPACITY_INPUT_TOKENS, fixedManualProvider } from "../shared/model-capacity.mjs";
const api = createV4LabClient();
const layout = { display: "flex", gap: "0.75rem", flexWrap: "wrap" as const, alignItems: "center" };
const media = (name: string) => /\.pdf$/i.test(name) ? "application/pdf" : /\.(tex|ltx|bib|sty|cls)$/i.test(name) ? "application/x-tex" : /\.csv$/i.test(name) ? "text/csv" : /\.json$/i.test(name) ? "application/json" : "text/plain";
async function fileBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += 8192) parts.push(String.fromCharCode(...bytes.subarray(i, i + 8192)));
  return btoa(parts.join(""));
}
export default function V4ManualResearchPanel({ status, session, disabled, initialFile, onSession, onError, onBusy, section = "all" }: {
  status: V4LabStatus; session: V4Session | null; disabled: boolean;
  initialFile?: File;
  onSession: (next: V4Session, created?: boolean) => void; onError: (message: string) => void; onBusy: (busy: boolean) => void;
  section?: "all" | "evidence" | "execution";
}) {
  const [files, setFiles] = useState<File[]>(() => !session && initialFile ? [initialFile] : []);
  const [main, setMain] = useState("");
  const [model, setModel] = useState("");
  const [evidenceFile, setEvidenceFile] = useState<File | null>(() => session && initialFile ? initialFile : null);
  const [category, setCategory] = useState("literature_document");
  const [title, setTitle] = useState("");
  const [access, setAccess] = useState("");
  const [url, setUrl] = useState("");
  const [observedAt, setObservedAt] = useState("");
  const [query, setQuery] = useState("");
  const [provider, setProvider] = useState("");
  const [replace, setReplace] = useState(false);
  const [scope, setScope] = useState<Record<string, unknown> | null>(null);
  const [execution, setExecution] = useState("");
  const [cancelRunId, setCancelRunId] = useState("");
  const lock = useRef(false);
  const interruptLock = useRef(false);
  const mounted = useRef(true);
  const currentId = useRef(session?.id);
  const importIdentity = useRef<{ identity: string; input: Parameters<typeof api.evidence>[1] } | null>(null);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const isResearch = session?.stageProtocolId === "manual-research-v1";
  const waiting = session?.attempts.find(item => item.id === session.activeAttemptId && item.status === "waiting_manual");
  async function action(work: () => Promise<void>, interrupt = false, readOnly = false) {
    if (readOnly) {
      try { await work(); }
      catch (error) { if (mounted.current) onError(`${error instanceof Error ? error.message : String(error)} Read-only request failed. No retry or execution-state change was made.`); }
      return;
    }
    if (interrupt ? interruptLock.current : lock.current || disabled) return;
    if (interrupt) interruptLock.current = true;
    else { lock.current = true; onBusy(true); }
    onError("");
    try { await work(); }
    catch (error) { if (mounted.current) onError(`${error instanceof Error ? error.message : String(error)} No automatic retry, budget increase, or other action was taken. Refresh read-only first.`); }
    finally { if (interrupt) interruptLock.current = false; else { lock.current = false; onBusy(false); } }
  }
  async function create() {
    await action(async () => {
      const limits = status.manualResearch!.sourceLimits;
      if (!files.length || files.length > limits.maxFiles || files.some(file => !file.size || file.size > limits.maxFileBytes)
        || files.reduce((total, file) => total + file.size, 0) > limits.maxRawBytes) throw new Error("Source files are empty or exceed the fixed capacity. No content will be truncated.");
      if (!model.trim()) throw new Error("Declare the model ID. Token capacity uses the fixed project policy.");
      const uploaded = await Promise.all(files.map(async file => ({ fileName: file.webkitRelativePath || file.name, mediaType: media(file.name), contentBase64: await fileBase64(file) })));
      const next = await api.createResearch({ files: uploaded, ...(main ? { mainSourcePath: main } : {}) },
        fixedManualProvider(model.trim()));
      if (mounted.current) onSession(next, true);
    });
  }
  async function attach() {
    const id = session?.id;
    if (!id || !evidenceFile) return;
    await action(async () => {
      if (evidenceFile.size > 2 * 1024 * 1024) throw new Error("This evidence upload form is limited to 2 MiB. Larger uploads require an explicit API capacity check; no content will be truncated.");
      const evidence = { category, title, accessLevel: access, observedAt, fileName: evidenceFile.name, mediaType: media(evidenceFile.name), contentBase64: await fileBase64(evidenceFile),
        ...(url ? { sourceUrl: url } : {}), ...(category === "literature_search" ? { query, provider } : {}) };
      const identity = JSON.stringify({ id, evidence, replaceWaitingAttemptId: replace ? waiting?.id : null });
      let saved = importIdentity.current;
      if (!saved || saved.identity !== identity) {
        const context = await api.context(id);
        saved = { identity, input: { requestId: crypto.randomUUID(), inputFingerprint: context.inputFingerprint, evidence,
          ...(replace && waiting ? { replaceWaitingAttemptId: waiting.id } : {}) } };
        importIdentity.current = saved;
      }
      const next = await api.evidence(id, saved.input);
      if (mounted.current && currentId.current === id) { onSession(next); setReplace(false); }
    });
  }
  async function executionAction(kind: "read" | "prepare" | "recover" | "cancel" | "admit") {
    const id = session?.id;
    if (!id) return;
    await action(async () => {
      if (kind === "read") {
        const records = await api.executionRead(id);
        if (mounted.current && currentId.current === id) setExecution(JSON.stringify(records, null, 2));
        return;
      }
      let input: Record<string, unknown> = {};
      if (kind !== "prepare") {
        if (["cancel", "admit"].includes(kind) && !cancelRunId.trim()) throw new Error("Enter the exact runId from the read-only execution records for cancellation or receipt admission.");
        input = kind === "admit" ? { runId: cancelRunId } : { requestId: crypto.randomUUID(), ...(kind === "cancel" ? { runId: cancelRunId } : {}) };
      }
      const result = await api.executionAction(id, kind, input);
      if (mounted.current && currentId.current === id) {
        if (kind === "prepare") setScope(result);
        else { setExecution(JSON.stringify(result, null, 2)); if (result.session) onSession(result.session as V4Session); }
      }
    }, kind === "cancel", kind === "read");
  }
  return <>
    {section === "all" && !session && <section className="panel" aria-labelledby="full-research-heading">
      <h2 id="full-research-heading">New Project · Manual API</h2>
      <p>All 25 stages use their actual stage contracts. The operator supplies API responses; this mode does not call paid models. Upload original TeX or PDF files. TeX macros are not executed and archives are not extracted. Include the primary source here; register literature and data separately. PDF text extraction is not visual verification of equations.</p>
      <div style={layout}>
        <label>Source files <input type="file" multiple accept=".txt,.tex,.ltx,.bib,.sty,.cls,.pdf" onChange={event => setFiles(Array.from(event.target.files ?? []))} /></label>
        <label>Main file (select explicitly for multiple TeX files)<select value={main} onChange={event => setMain(event.target.value)}><option value="">Not specified</option>{files.map(file => <option key={file.name} value={file.webkitRelativePath || file.name}>{file.name}</option>)}</select></label>
        <label>Model ID <input value={model} onChange={event => setModel(event.target.value)} /></label>
        <p className="note-text">Fixed project capacity: {MODEL_CAPACITY_POLICY.contextTokens.toLocaleString("en-US")} total context / {MODEL_CAPACITY_POLICY.maxOutputTokens.toLocaleString("en-US")} maximum output tokens. Safety reserve: {MODEL_CAPACITY_POLICY.safetyTokens.toLocaleString("en-US")}; input allowance: {MODEL_CAPACITY_INPUT_TOKENS.toLocaleString("en-US")} tokens. This is the application policy, not a measurement of the selected provider.</p>
        <button disabled={disabled || !files.length} onClick={() => { void create(); }}>Create Project (do not advance)</button>
      </div>
      {files.length > 0 && <p className="note-text">Selected source files: {files.map(file => file.name).join(", ")}</p>}
      <p>Manual handoff deadlines are fixed at creation: 24 hours per request, 48 hours per stage, and 14 days per task. These are not HTTP timeouts. An oversized complete input pauses the task; it is not truncated and the model is not changed automatically. Workflow acceptance is not scientific review or journal acceptance.</p>
    </section>}
    {section !== "execution" && isResearch && session && <section className="panel" aria-labelledby="research-evidence-heading">
      <h2 id="research-evidence-heading">Literature / Data Evidence</h2>
      <p>Register evidence before preparing a stage request. Uploaded external search results are identified as operator-reported, not application-executed retrieval. A URL alone does not establish full-text access.</p>
      <div style={layout}>
        <label>Evidence file <input type="file" accept=".txt,.tex,.json,.csv,.pdf" onChange={event => setEvidenceFile(event.target.files?.[0] ?? null)} /></label>
        <label>Category <select value={category} onChange={event => setCategory(event.target.value)}><option value="literature_document">Literature document</option><option value="literature_search">Original search receipt</option><option value="dataset">Dataset</option><option value="supporting_document">Supporting document</option></select></label>
        <label>Title <input value={title} onChange={event => setTitle(event.target.value)} /></label>
        <label>Actual access level <select value={access} onChange={event => setAccess(event.target.value)}><option value="">Select explicitly</option>{["metadata", "abstract", "full_text", "numeric_payload", "supporting_material"].map(value => <option key={value}>{value}</option>)}</select></label>
        <label>Source URL (optional)<input value={url} onChange={event => setUrl(event.target.value)} /></label>
        <label>Actual retrieval time (ISO, with time zone)<input value={observedAt} onChange={event => setObservedAt(event.target.value)} placeholder="YYYY-MM-DDTHH:mm:ssZ" /></label>
        {category === "literature_search" && <><label>Query <input value={query} onChange={event => setQuery(event.target.value)} /></label><label>Search provider <input value={provider} onChange={event => setProvider(event.target.value)} /></label></>}
      </div>
      {evidenceFile && <p className="note-text">Selected evidence file: {evidenceFile.name}</p>}
      {waiting && <label><input type="checkbox" checked={replace} onChange={event => setReplace(event.target.checked)} />Explicitly invalidate the waiting request to add new evidence. Its old response will no longer be accepted; used budget is not refunded, and the next preparation consumes an artifact-access allowance.</label>}
      <p><button disabled={disabled || Boolean(session.terminal) || !evidenceFile || !title || !access || !observedAt || Boolean(waiting && !replace)} onClick={() => { void attach(); }}>Register Evidence</button></p>
      <details><summary>Immutable registered materials (read-only downloads)</summary><ul>{session.artifacts.map(artifact => <li key={artifact.id}><a href={api.artifactHref(session.id, artifact.id)} target="_blank" rel="noreferrer">{artifact.kind} · {artifact.id}</a></li>)}</ul></details>
    </section>}
    {section !== "evidence" && isResearch && session?.stageId === "program_execution" && <section className="panel" aria-labelledby="execution-approval-heading">
      <h2 id="execution-approval-heading">Execution Diagnostics</h2>
      <p>Start or Continue runs the accepted program through the normal task controls; no separate approval is required. These diagnostic operations do not start another run. Local execution is not a secure sandbox; network access and dependency installation are not implied.</p>
      {!status.manualResearch?.execution.enabled && <p>No execution interpreter is configured for this project. Use the explicit Execution Configuration form, or configure the service environment. No interpreter will be guessed, installed, or run.</p>}
      <div style={layout}>{(["read", "prepare", "recover", "cancel"] as const).map(kind => <button key={kind} disabled={(disabled && kind !== "read" && kind !== "cancel") || !status.manualResearch?.execution.enabled || (Boolean(session.terminal) && kind !== "read" && kind !== "cancel")} onClick={() => { void executionAction(kind); }}>{({ read: "Read Execution Records", prepare: "Inspect Scope (do not run)", recover: "Recover Records (do not rerun)", cancel: "Cancel Execution" })[kind]}</button>)}</div>
      <label>Exact runId for cancellation / receipt admission <input value={cancelRunId} onChange={event => setCancelRunId(event.target.value)} /></label>
      <p><button disabled={disabled || !cancelRunId || !status.manualResearch?.execution.enabled} onClick={() => { void executionAction("admit"); }}>Admit Saved Receipt (do not run)</button> After refreshing, read the execution records first. If execution completed but its receipt was not admitted, use the original runId to admit it. Do not start a new run instead of recovering the existing one.</p>
      {scope && <pre style={{ maxHeight: 320, overflow: "auto" }}>{JSON.stringify(scope, null, 2)}</pre>}
      {execution && <pre style={{ maxHeight: 320, overflow: "auto" }}>{execution}</pre>}
    </section>}
    {section === "all" && isResearch && session?.artifacts.some(item => item.kind === "final_report") && <p><a href={api.scientificReportHref(session.id)} target="_blank" rel="noreferrer">Read the API-authored Final Report (separate from the control report)</a></p>}
  </>;
}
