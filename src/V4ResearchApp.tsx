import { useCallback, useEffect, useRef, useState } from "react";
import type { V4Command, V4Session } from "../server/src/v4/types";
import { WORKFLOW_DEFINITION } from "../server/src/generated/workflowDefinition.generated";
import autoPhysicistLogoMark from "./assets/autophysicist-logo-mark.svg";
import V4ManualResearchPanel from "./V4ManualResearchPanel";
import { createV4LabClient, retainV4Presentations, v4SessionIdFromSearch, type V4FinalDelivery, type V4LabPresentation, type V4LabStatus, type V4WorkspaceSummary } from "./v4ControlLabClient";
import { retainV4ResearchSnapshot, v4ResearchHref, v4ResearchStatusLabels as labels, v4ResearchTerminalLabels as terminalLabels, v4StageVisualStatus, v4UploadedFiles } from "./v4ResearchView";
import "./v4ResearchApp.css";

const api = createV4LabClient();
const message = (error: unknown) => error instanceof Error ? error.message : String(error);
const time = (value: number) => new Date(value).toLocaleString();
function initialLocation() {
  const historical = new URLSearchParams(window.location.search).get("legacyResearch") === "1";
  try { return { id: historical ? null : v4SessionIdFromSearch(window.location.search), historical, error: "" }; }
  catch (error) { return { id: null, historical, error: message(error) }; }
}

/** Original workspace visual structure, with an exclusively v4, explicit-action state boundary. */
export default function V4ResearchApp() {
  const [initial] = useState(initialLocation);
  const [sessionId, setSessionId] = useState(initial.id);
  const [session, setSession] = useState<V4Session | null>(null);
  const [status, setStatus] = useState<V4LabStatus | null>(null);
  const [projects, setProjects] = useState<V4WorkspaceSummary[]>([]);
  const [listingIssues, setListingIssues] = useState<string[]>([]);
  const [error, setError] = useState(initial.error);
  const [busy, setBusy] = useState(false);
  const [interruptBusy, setInterruptBusy] = useState(false);
  const [newProject, setNewProject] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [draftAttemptId, setDraftAttemptId] = useState<string | null>(null);
  const [selectedStage, setSelectedStage] = useState<string | null>(null);
  const [delivery, setDelivery] = useState<V4FinalDelivery | null>(null);
  const [presentations, setPresentations] = useState<Record<string, V4LabPresentation[]>>({});
  const mounted = useRef(false);
  const activeId = useRef(initial.id);
  const primaryLock = useRef(false);
  const interruptLock = useRef(false);
  const submissionIdentity = useRef<{ identity: string; requestId: string } | null>(null);
  const terminalRevision = session?.terminal ? session.revision : null;

  const applySnapshot = useCallback((next: V4Session, id: string) => {
    if (!mounted.current || activeId.current !== id) return;
    if (!retainV4ResearchSnapshot(null, next, id)) {
      setError("此任务不属于 v4 全流程人工 API 协议，未接入或推进。请使用诊断入口查看历史验证任务。"); return;
    }
    setSession(current => retainV4ResearchSnapshot(current, next, id));
  }, []);
  const refreshSession = useCallback(async (id: string, signal?: AbortSignal) => {
    try { const next = await api.read(id, signal); if (!signal?.aborted) applySnapshot(next, id); }
    catch (failure) { if (!signal?.aborted && mounted.current && activeId.current === id) setError(message(failure)); }
  }, [applySnapshot]);
  const refreshProjects = useCallback(async (signal?: AbortSignal) => {
    try {
      const result = await api.sessions(signal);
      if (!signal?.aborted && mounted.current) {
        setProjects(result.sessions.filter(item => item.stageProtocolId === "manual-research-v1"));
        setListingIssues(result.issues.map(item => `${item.sessionId}: ${item.message}`));
      }
    } catch (failure) { if (!signal?.aborted && mounted.current) setError(message(failure)); }
  }, []);
  useEffect(() => {
    mounted.current = true;
    const abort = new AbortController();
    if (!initial.historical) {
      void api.status(abort.signal).then(next => {
        if (abort.signal.aborted) return;
        if (next.mode !== "simulation" || !next.manualResearch?.enabled) throw new Error("v4 人工 API 入口未启用，不会回退旧引擎。");
        setStatus(next);
      }).catch(failure => { if (!abort.signal.aborted) setError(message(failure)); });
      void Promise.resolve().then(() => { if (!abort.signal.aborted) return refreshProjects(abort.signal); });
    }
    return () => { mounted.current = false; abort.abort(); };
  }, [initial.historical, refreshProjects]);
  useEffect(() => {
    if (!sessionId || initial.historical) return;
    const abort = new AbortController();
    void Promise.resolve().then(() => { if (!abort.signal.aborted) return refreshSession(sessionId, abort.signal); });
    return () => abort.abort();
  }, [sessionId, initial.historical, refreshSession]);
  useEffect(() => {
    if (!sessionId || terminalRevision === null || initial.historical) return;
    const abort = new AbortController();
    void api.finalDelivery(sessionId, abort.signal).then(result => {
      if (!abort.signal.aborted && mounted.current && activeId.current === sessionId && result.sessionId === sessionId
        && result.revision >= terminalRevision && result.status === "closed" && result.publicationReady === false) setDelivery(result);
    }).catch(failure => { if (!abort.signal.aborted && activeId.current === sessionId) setError(message(failure)); });
    return () => abort.abort();
  }, [sessionId, terminalRevision, initial.historical]);

  function selectProject(id: string) {
    if (primaryLock.current || initial.historical) return;
    try { window.history.replaceState(null, "", v4ResearchHref(window.location.href, id)); }
    catch (failure) { setError(message(failure)); return; }
    activeId.current = id; setSessionId(id); setSession(null); setDraft(""); setDelivery(null);
    setPresentations({}); setSelectedStage(null); setToolsOpen(false); setError(""); submissionIdentity.current = null;
  }
  function createdSession(next: V4Session, created?: boolean) {
    if (!created || !mounted.current || !retainV4ResearchSnapshot(null, next, next.id)) return;
    activeId.current = next.id;
    window.history.replaceState(null, "", v4ResearchHref(window.location.href, next.id));
    setSessionId(next.id); setSession(next); setNewProject(false); setToolsOpen(false); setDelivery(null);
    setDraft(""); setSelectedStage(null); setPresentations({}); submissionIdentity.current = null;
    void refreshProjects();
  }
  async function send(action: V4Command["action"]) {
    const id = activeId.current;
    const interrupt = action === "pause" || action === "stop";
    if (!id || !session || session.terminal || initial.historical || (interrupt ? interruptLock.current : primaryLock.current)) return;
    if (interrupt) { interruptLock.current = true; setInterruptBusy(true); }
    else { primaryLock.current = true; setBusy(true); }
    setError("");
    try { applySnapshot(await api.command(id, action, crypto.randomUUID()), id); void refreshProjects(); }
    catch (failure) {
      if (mounted.current && activeId.current === id) {
        setError(`${message(failure)} 未自动重试或续期；请只读刷新核对，然后明确选择恢复或继续。`);
        void refreshSession(id);
      }
    } finally {
      if (interrupt) { interruptLock.current = false; if (mounted.current) setInterruptBusy(false); }
      else { primaryLock.current = false; if (mounted.current) setBusy(false); }
    }
  }
  const waiting = session?.attempts.find(item => item.id === session.activeAttemptId && item.status === "waiting_manual");
  const visibleDraft = draftAttemptId === waiting?.id ? draft : "";
  async function submit() {
    const id = activeId.current;
    if (!id || !waiting?.preparedInput || !visibleDraft.trim() || primaryLock.current || initial.historical || session?.terminal) return;
    primaryLock.current = true; setBusy(true); setError("");
    try {
      if (new TextEncoder().encode(draft).length > (status?.manualResearch?.responseByteLimit ?? 512 * 1024)) throw new Error("回答超过完整响应容量，未截断或提交。");
      const identity = JSON.stringify({ id, attemptId: waiting.id, draft });
      if (submissionIdentity.current?.identity !== identity) submissionIdentity.current = { identity, requestId: crypto.randomUUID() };
      const next = await api.submitManual(id, { requestId: submissionIdentity.current.requestId,
        attemptId: waiting.id, inputFingerprint: waiting.inputFingerprint, promptSha256: waiting.preparedInput.promptSha256, response: draft });
      applySnapshot(next, id);
      if (mounted.current && activeId.current === id) setDraft("");
      void refreshProjects();
    } catch (failure) {
      if (mounted.current && activeId.current === id) { setError(`${message(failure)} 未自动重交；回答保留。请只读刷新确认。`); void refreshSession(id); }
    } finally { primaryLock.current = false; if (mounted.current) setBusy(false); }
  }
  async function loadResponse(file: File | undefined) {
    const id = activeId.current; const attemptId = waiting?.id;
    if (!file || primaryLock.current || !attemptId) return;
    try {
      if (file.size > (status?.manualResearch?.responseByteLimit ?? 512 * 1024)) throw new Error("回答文件超过容量，没有读取或提交。");
      const value = await file.text();
      if (mounted.current && activeId.current === id) { setDraft(value); setDraftAttemptId(attemptId); }
    } catch (failure) { if (activeId.current === id) setError(message(failure)); }
  }
  async function readPresentation(stageId: string, render = false) {
    const id = activeId.current;
    if (!id || (render && primaryLock.current)) return;
    if (render) { primaryLock.current = true; setBusy(true); }
    try {
      if (render) await api.render(id, stageId, crypto.randomUUID(), false);
      const next = await api.presentations(id, stageId);
      if (mounted.current && activeId.current === id) setPresentations(current => ({ ...current, [stageId]: retainV4Presentations(current[stageId] ?? [], next) }));
    } catch (failure) { if (mounted.current && activeId.current === id) setError(`${message(failure)} 没有自动生成 PDF 或重试。`); }
    finally { if (render) { primaryLock.current = false; if (mounted.current) setBusy(false); } }
  }
  function refresh() {
    if (initial.historical) return;
    setError(""); void refreshProjects(); if (sessionId) void refreshSession(sessionId);
    void api.status().then(next => {
      if (mounted.current && next.mode === "simulation" && next.manualResearch?.enabled) setStatus(next);
    }).catch(failure => { if (mounted.current) setError(message(failure)); });
  }
  const currentStage = status?.stages.find(item => item.id === session?.stageId);
  const inspectedStage = selectedStage ?? session?.stageId;
  const stageArtifacts = session?.artifacts.filter(item => item.stageId === inspectedStage) ?? [];
  const uploadedFiles = v4UploadedFiles(session);
  const knownFileCount = uploadedFiles.filter(item => item.knownFile).length;
  const unknownFileRecords = uploadedFiles.length - knownFileCount;
  const disabled = busy || initial.historical;
  const projectTitle = projects.find(item => item.id === sessionId)?.title ?? (session ? `Research · ${session.id.slice(-8)}` : "No session selected");

  return <div className="codex-shell v4-research-workspace" data-engine="v4-forward">
    <aside className="left-rail">
      <div className="brand-card panel">
        <div className="brand-lockup"><img className="brand-logo-mark" src={autoPhysicistLogoMark} alt="" aria-hidden="true" />
          <p className="brand-wordmark autophysicist-wordmark" aria-label="AutoPhysicist-T"><span className="autophysicist-wordmark-auto">Auto</span><span className="autophysicist-wordmark-physicist">Physicist</span><span className="autophysicist-wordmark-suffix">-T</span></p></div>
        <p className="muted">Research, Derivation, Program and Writing Paper</p>
        <button onClick={() => setNewProject(true)} disabled={disabled || !status}>New Project</button>
      </div>
      <div className="panel"><div className="section-head"><h2>Models</h2><span className="subtle-badge">ChairAI</span></div>
        <div className="current-model-card"><div><span className="current-model-label">ChairAI</span><strong className="chairperson-name">{session?.manualProvider?.modelId ?? "Assistant · Manual API"}</strong><p className="muted">人工 API 验证 · 不调用付费模型</p></div></div>
        <label className="field-label chairperson-label" htmlFor="v4-model">ChairAI</label><select id="v4-model" disabled value="manual"><option value="manual">{session?.manualProvider?.modelId ?? "创建时明确声明模型与容量"}</option></select>
        <div className="model-stack"><button className="model-chip active current" disabled><span className="model-chip-copy"><strong>Manual API</strong><small>由操作者交接请求与回答</small></span><span className="subtle-badge">ChairAI</span></button></div>
        <p className="note-text">实时 API 设置尚未接入，不会沿用旧引擎或猜测模型容量。</p>
      </div>
      <div className="panel"><div className="section-head"><h2>Workspace</h2></div><label className="field-label" htmlFor="v4-workspace">Active root</label><input id="v4-workspace" readOnly value="autophysicistv4 · isolated workspace" />
        <p className="note-text">新任务与历史旧引擎分开保存。刷新只读，不创建或继续任务。</p><button className="ghost" onClick={refresh} disabled={initial.historical}>只读刷新</button></div>
      <div className="panel"><div className="section-head"><h2>API Settings</h2><span className="subtle-badge">Manual</span></div><button className="ghost" disabled>Add Model</button><p className="note-text">当前入口不配置密钥、不自动检索。计算需检查代码与独立授权；本机执行不是安全沙箱。</p><a href="?v4ControlTest=1">独立诊断入口</a></div>
    </aside>

    <main className="conversation-column">
      <header className="conversation-header panel"><div><p className="eyebrow">Live Run</p><h2>{projectTitle}</h2></div><div className="header-stats">
        <div className="stat-card"><strong>{session?.attempts.filter(item => item.response !== null).length ?? 0}</strong><span>responses</span></div>
        <div className="stat-card"><strong>{session?.commands.length ?? 0}</strong><span>events</span></div>
        <div className="stat-card"><strong>{knownFileCount}{unknownFileRecords ? " + ?" : ""}</strong><span>uploaded files</span></div>
        <div className="stat-card warning"><strong>{waiting ? 1 : 0}</strong><span>pending actions</span></div></div></header>
      {initial.historical ? <div className="panel" role="note"><strong>历史入口 · 只读边界</strong><p>旧 App 源码保留，但旧任务只读浏览尚未接入。为避免旧界面自动创建任务，这里不加载旧引擎、不请求旧接口。</p><a href="/">返回原外观的 v4 工作区</a></div>
        : <div className="panel v4-mode-note" role="note"><strong>v4 · 单向研究流程</strong><span>人工 API 验证 · 科学结果可降级，已用额度不重置。流程完成不代表期刊论文通过。</span></div>}
      {error && <div className="error-banner" role="alert">{error}</div>}
      {listingIssues.length > 0 && <div className="error-banner" role="alert">任务完整性检查发现问题，未隐藏损坏记录：{listingIssues.map(item => <p key={item}>{item}</p>)}</div>}
      {newProject && status && !initial.historical && <section className="v4-project-form"><div className="section-head"><h2>New Project · Upload Source</h2><button className="ghost compact-button" disabled={busy} onClick={() => setNewProject(false)}>关闭新建</button></div>
        <V4ManualResearchPanel status={status} session={null} disabled={busy} onSession={createdSession} onError={setError} onBusy={value => { primaryLock.current = value; setBusy(value); }} /></section>}

      <section className="conversation-body panel"><div className="message-list">
        {!session ? <div className="empty-state"><h3>Start from a source paper</h3><p>上传 TeX 源文件或论文 PDF，从来源消化、文献调研开始，推进到研究合同及最终报告。</p><p>点击 New Project 后选择文件并填写人工 API 容量。打开页面不会自动创建任务。</p></div> : <>
          <article className="message-card role-user"><div className="message-topline"><strong>Source · 已登记来源</strong><span>{time(session.createdAt)}</span></div><p>{session.id}</p><p className="muted">模型：{session.manualProvider?.modelId} · 来源和接受产物不可变；补充材料通过独立登记入口。</p></article>
          {session.attempts.map(attempt => <article key={attempt.id} className={`message-card ${attempt.response ? "role-assistant" : "role-tool"}`}><div className="message-topline"><strong>{status?.stages.find(item => item.id === attempt.stageId)?.label ?? attempt.stageId}</strong><span>{labels[attempt.status] ?? attempt.status} · {attempt.kind} · {time(attempt.startedAt)}</span></div>
            {attempt.error && <p className="v4-attempt-error">{attempt.error}</p>}{attempt.response ? <details><summary>查看原始 API 回答（完整文本）</summary><pre>{attempt.response}</pre></details> : <p className="muted">{attempt.status === "waiting_manual" ? "请求已固定。导出请求包后，由助手或外部模型回答，再在下方提交。" : "按持久化调用记录显示，未推断科学结论。"}</p>}</article>)}
          {session.repairIssues.length > 0 && <article className="message-card role-tool"><strong>待处理问题</strong>{session.repairIssues.map((issue, index) => <p key={index}>{issue}</p>)}</article>}
          {session.terminal && <article className="message-card role-tool" data-final-delivery="closed"><strong>最终交付 · {terminalLabels[session.terminal.kind]}</strong><p>{session.terminal.reason}</p>
            {delivery ? <><p>{delivery.scientificFinalReport ? "科学 Final Report 产物已接受；完整报告同时保留控制记录。" : delivery.scientificFinalReportExecuted ? "科学 Final Report 阶段曾尝试，但没有已接受的科学报告；下方为统一结案记录。" : "本任务提前结案，科学 Final Report 阶段未执行；下方为统一结案报告，不冒充科学终稿。"}</p><a href={api.finalDeliveryHref(session.id)} target="_blank" rel="noreferrer">下载最终交付报告</a><details><summary>阅读最终交付报告</summary><pre>{delivery.reportText}</pre></details></>
              : <><p>正在读取统一结案报告。当前终态来自已保存记录：</p><pre>{session.terminal.reportText}</pre><a href={api.finalDeliveryHref(session.id)} target="_blank" rel="noreferrer">读取最终交付报告</a></>}
            <p className="muted">publicationReady: false · 需要独立科研评估，未执行阶段不会显示为通过。</p></article>}
        </>}
      </div></section>

      <section className="panel workflow-panel"><div className="section-head"><h2>Research Workflow</h2><span className="subtle-badge">{session ? labels[session.status] : "Ready"}</span></div><div className="workflow-summary-card"><strong>{currentStage?.label ?? "Start from Reference Intake"}</strong><p className="muted">{session ? `请求 ${session.totalRequests}/${session.limits.taskRequests} · 当前站 ${session.stages[session.stageId]?.requests ?? 0}/${session.limits.stageRequests} · 固定截止 ${time(session.deadlineAt)}` : "单向推进，站内有界修复；证据不足可诚实结案。"}</p></div>
        <div className="workflow-phase-stack">{WORKFLOW_DEFINITION.navigatorPhases.map(phase => {
          const stages = status?.stages.filter(stage => WORKFLOW_DEFINITION.navigatorStages.some(item => item.id === stage.id && item.phase === phase.id)) ?? [];
          const accepted = stages.filter(stage => session?.stages[stage.id]?.status === "accepted").length;
          return <section key={phase.id} className={`workflow-phase-card ${stages.some(stage => session?.stages[stage.id]?.status === "active") ? "current" : "upcoming"}`}><div className="workflow-phase-head"><div><strong>{phase.label}</strong><small>{phase.caption}</small></div><span className="workflow-phase-count">{accepted}/{stages.length} accepted</span></div><div className="workflow-stage-track">
            {stages.map(stage => <button key={stage.id} type="button" className={`workflow-stage-chip ${v4StageVisualStatus(session?.stages[stage.id]?.status)}`} onClick={() => setSelectedStage(stage.id)} title="只读查看该阶段产物，不跳转或重跑流程"><span className="workflow-stage-index">{(status?.stages.findIndex(item => item.id === stage.id) ?? 0) + 1}</span><span className="workflow-stage-copy"><strong>{stage.label}</strong><small>{labels[session?.stages[stage.id]?.status ?? "not_started"]}</small></span></button>)}
          </div></section>;
        })}</div>
      </section>

      <form className="composer panel" onSubmit={event => { event.preventDefault(); void submit(); }}>
        <label className="field-label" htmlFor="v4-api-response">API Response · {waiting ? `等待 ${currentStage?.label ?? waiting.stageId}` : "尚无待回答请求"}</label>
        <textarea id="v4-api-response" value={visibleDraft} onChange={event => { setDraft(event.target.value); setDraftAttemptId(waiting?.id ?? null); }} disabled={!waiting || disabled || Boolean(session?.terminal)} placeholder={waiting ? "粘贴当前请求包所要求的完整 JSON 回答；不会自动提交或调用模型。" : "点击 Continue 准备当前阶段请求；此处不接受自由聊天自动推进。"} rows={10} />
        <div className="composer-footer"><div className="auto-research-panel"><div className="auto-research-head"><strong>Auto Research</strong><div className="auto-research-toggle"><button type="button" className="compact-button toggle-active" disabled>Off</button><button type="button" className="compact-button ghost" disabled title="当前是人工 API 交接，自动模型执行尚未接入">On</button></div></div><p className="muted">仅明确操作推进。科学与格式修复分别记账，不回跳、不续期。</p></div>
          <div className="composer-actions"><button type="button" className="ghost" disabled={!session || Boolean(session.terminal) || interruptBusy || initial.historical} onClick={() => { void send("pause"); }}>Pause</button><button type="button" className="ghost" disabled={!session || Boolean(session.terminal) || disabled} onClick={() => { void send("recover"); }}>Resume</button><button type="button" className="ghost danger-button" disabled={!session || Boolean(session.terminal) || interruptBusy || initial.historical} onClick={() => { void send("stop"); }}>Stop</button>
            <button type="button" disabled={!session || Boolean(session.terminal) || Boolean(waiting) || session.status === "paused" || disabled} onClick={() => { void send("continue"); }}>Continue</button><button type="submit" disabled={!waiting || !visibleDraft.trim() || disabled || Boolean(session?.terminal)}>提交 API 回答</button></div></div>
        <div className="composer-tools"><button type="button" className="ghost" disabled={disabled || !status} onClick={() => setNewProject(true)}>Upload Source</button>{session && <button type="button" className="ghost" disabled={initial.historical} onClick={() => setToolsOpen(value => !value)}>证据 / 计算授权</button>}{waiting && session && <><a href={api.manualRequestHref(session.id)} target="_blank" rel="noreferrer">导出当前 API 请求包</a><label className="upload-control"><input type="file" accept=".json,.txt" disabled={disabled} onChange={event => { void loadResponse(event.target.files?.[0]); }} /><span>载入回答文件（不提交）</span></label></>}<p className="muted">实际 API 用量未知；请求次数不等于模型费用。不会根据文件名推断成功。</p></div>
      </form>
      {toolsOpen && session && status && <div className="v4-existing-tools"><V4ManualResearchPanel key={`${session.id}:${session.stageId}`} status={status} session={session} disabled={busy} onSession={next => applySnapshot(next, session.id)} onError={setError} onBusy={value => { primaryLock.current = value; setBusy(value); }} /></div>}
    </main>

    <aside className="inspector-column">
      <section className="panel inspector-panel inspector-scroll-panel projects-panel"><div className="section-head"><h2>Projects</h2><span className="subtle-badge">{projects.length}</span></div><div className="session-list scrollable-panel-content projects-scrollable-content">
        {projects.length === 0 && <p className="empty-inline">暂无 v4 研究任务。新建需明确操作。</p>}{projects.map(project => <div className="session-card-row" key={project.id}><button type="button" className={`session-card ${project.id === sessionId ? "active" : ""}`} disabled={busy} onClick={() => selectProject(project.id)}><strong>{project.title}</strong><span>{time(project.lastObservedAt)}</span><div className="session-stats"><small>{project.totalRequests} requests</small><small>{project.artifactCount} files</small><small>{project.terminalKind ? terminalLabels[project.terminalKind] : labels[project.status]}</small></div></button></div>)}
      </div></section>
      <section className="panel inspector-panel inspector-scroll-panel pdf-documents-panel"><div className="section-head"><h2>Uploaded Files</h2><span className="subtle-badge">{knownFileCount}{unknownFileRecords ? ` + ${unknownFileRecords} 未知登记` : ""}</span></div><div className="document-list scrollable-panel-content pdf-documents-scrollable-content">{session && uploadedFiles.map(file => <div className="document-row" key={file.key}><div className="document-name"><strong>{file.fileName ?? (file.origin === "source" ? "来源文件明细未知" : "补充证据文件明细未知")}</strong>
        {file.knownFile ? <small>{file.rawBytes} bytes · {file.mediaType} · {file.origin === "source" ? "原始来源" : "补充证据"}</small> : <small>无法读取文件结构；未把登记包当作一个已知文件。</small>}
        {file.sourceIndex !== null && <p><a href={api.sourceFileHref(session.id, file.sourceIndex)} target="_blank" rel="noreferrer">下载原始文件</a></p>}
        <a href={api.artifactHref(session.id, file.artifactId)} target="_blank" rel="noreferrer">查看完整登记材料</a></div></div>)}</div></section>
      <section className="panel inspector-panel inspector-scroll-panel artifact-actions-panel"><div className="section-head"><h2>Artifacts</h2><span className="subtle-badge">{stageArtifacts.length}</span></div><p className="muted">{status?.stages.find(item => item.id === inspectedStage)?.label ?? "选择阶段查看"} · 只读</p><div className="document-list scrollable-panel-content artifact-actions-scrollable-content">{stageArtifacts.map(artifact => <div key={artifact.id} className="workflow-artifact-card"><strong>{artifact.kind}</strong><small className="muted">{artifact.sha256.slice(0, 16)}…</small><p><a href={api.artifactHref(session!.id, artifact.id)} target="_blank" rel="noreferrer">查看 / 下载完整 JSON</a></p></div>)}</div>
        {session && inspectedStage && ["source_resolution_digest", "source_formula_ledger"].includes(inspectedStage) && session.stages[inspectedStage]?.status === "accepted" && <div className="v4-presentation-tools"><button className="ghost compact-button" onClick={() => { void readPresentation(inspectedStage); }}>读取 PDF 展示记录</button><button className="ghost compact-button" disabled={busy} onClick={() => { void readPresentation(inspectedStage, true); }}>生成展示 PDF（非 API）</button>{presentations[inspectedStage]?.map(record => <div key={record.attemptId}><p>{record.status}{record.error ? ` · ${record.error}` : ""}</p>{record.files?.pdf && <a href={api.presentationFileHref(session.id, inspectedStage, record.attemptId, "pdf")} target="_blank" rel="noreferrer">打开 PDF</a>}{record.warnings.map((warning, index) => <p key={index}>{warning}</p>)}</div>)}<p className="note-text">PDF 是展示副本。提取文字或编译成功不等于公式视觉核对通过。</p></div>}
      </section>
      <section className="panel inspector-panel inspector-scroll-panel"><div className="section-head"><h2>Activity</h2><span className="subtle-badge">{session?.commands.length ?? 0}</span></div><div className="timeline scrollable-panel-content">{session?.commands.map(command => <div className="timeline-item" key={command.key}><span className="timeline-dot" /><div className="timeline-content"><div className="timeline-topline"><strong>{command.status}</strong><span>revision {command.revisionStarted}</span></div><p>{command.key}</p></div></div>)}</div></section>
    </aside>
  </div>;
}
