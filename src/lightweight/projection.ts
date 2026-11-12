// Display projection of lightweight tasks into the original three-column workspace (implementation plan
// M6 item 1; interface adaptation UI-01, UI-02, UI-04, UI-17, UI-18, UI-20, UI-24). Pure and deterministic:
// it reads the task view, its events and the page's own release record, and never recovers, advances,
// renders or calls anything. It fabricates no V4Session, accepted artifact ids, stage protocol ids or hashes:
// the only identities are the task id, the stage ids and the paths the backend reported.
// Rules (charter 7.1, 10): "Delivered" and "Delivered (incomplete)" are not success states (the navigator
// marks them with tone "neutral"); a technical pause keeps its stage current, with the cause in the status
// label, and is never "failed"; waiting for the user and a technical pause are counted separately; flow
// completion is not a submission approval. The stage mapping is the one of v4OriginalProjection.ts.
// M12a part C (UI-10, UI-02; decisions D21-D24): the usage and the limits of the view are passed through as the backend gives them
// (the page never judges a budget itself); hard_budget is "Hard budget reached" with the exit "Adjust the budget", whose three budget
// fields are optional (prefilled, clearable to "not set").
// M13a part E (UI-07, UI-26; decision D29): the current manuscript, its manuscript PDF and the local part of the Final Report are passed
// through as the view gives them; the lines that describe them name only facts of the records (stage, times, versions, who changed a
// file, PDF states), never anything of the manuscript's content, and never call a completed flow ready for submission.
import { WORKFLOW_DEFINITION, type ResearchWorkflowStageId, type V4ForwardStageId } from "../../server/src/generated/workflowDefinition.generated";
import type { ActivityEvent, ResearchSession, ResearchWorkflowNavigatorProjection, SessionDocument, SessionMessage, SessionSummary } from "../types";
import type { V4WorkspaceRuntime } from "../v4OriginalProjection";
import { emptyWorkflow, legacyDisplayStage } from "../v4OriginalProjection";
import type { V4RequestTiming } from "../v4RequestTiming";
import {
  LIGHTWEIGHT_API, LIGHTWEIGHT_PAUSE_EXITS,
  type LightweightDelivery, type LightweightEvents, type LightweightExecutingActivity, type LightweightFileOrigin, type LightweightMachine,
  type LightweightPauseCause, type LightweightPauseExitId, type LightweightRegisteredFile, type LightweightStateClass, type LightweightTaskSummary,
  type LightweightTaskView, type LightweightWaitingReason, type LightweightRcSideBySide, type LightweightRedoView, type LightweightEditFile,
  type LightweightBoundary, type LightweightConsumption, type LightweightInheritedStage, type LightweightLinkedRun, type LightweightUsage,
  type LightweightChannelLimits, type LightweightCurrentManuscript, type LightweightLocalConclusion, type LightweightManuscriptPdf,
} from "./types";

export const LIGHTWEIGHT_TASK_ID_PATTERN = /^lw-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** Task ids of the lightweight flow are lw-<uuid>; legacy v4 ids never match. */
export function isLightweightTaskId(value: unknown): value is string {
  return typeof value === "string" && LIGHTWEIGHT_TASK_ID_PATTERN.test(value);
}

const STAGES = WORKFLOW_DEFINITION.navigatorStages;
const PHASES = WORKFLOW_DEFINITION.navigatorPhases;
const stageLabel = (stageId: string | null | undefined) => STAGES.find(stage => stage.id === stageId)?.label ?? (stageId || "the current stage");

/** The legacy display stage of a lightweight stage (the same table as v4OriginalProjection.ts:125-134). */
export function lightweightDisplayStage(stageId: string | null | undefined): ResearchWorkflowStageId {
  const known = STAGES.find(stage => stage.id === stageId);
  return legacyDisplayStage[(known?.id ?? "final_report") as V4ForwardStageId];
}

export const EXECUTING_ACTIVITY_LABELS: Record<LightweightExecutingActivity, string> = {
  model_call: "model call", awaiting_manual: "waiting for manual answer", tools: "tools", rendering: "rendering", committing: "committing",
};
export const WAITING_REASON_LABELS: Record<LightweightWaitingReason, string> = {
  not_started: "not started", between_stages: "between stages", stop_boundary: "pause-after boundary", user_paused: "paused", user_stopped: "stopped",
  linked_run_created: "linked run created",
};
export const PAUSE_CAUSE_LABELS: Record<LightweightPauseCause, string> = {
  provider_unavailable: "Model provider unavailable", call_outcome_unknown: "Call outcome unknown", storage_io: "Local files could not be read or written",
  incomplete_after_wrapup: "Answer still incomplete after wrap-up", context_rejected: "Request rejected for its length", local_exception: "Local exception",
  hard_budget: "Hard budget reached", identity_mismatch: "Task and engine identities differ",
};
/** identity_mismatch seen by this page (release handshake or write-release guard), not by the engine. */
export const FRONTEND_MISMATCH_LABEL = "Frontend and backend versions differ";
export const PAUSE_EXIT_LABELS: Record<LightweightPauseExitId, string> = {
  retry: "Retry", retry_after_config_change: "Retry after changing model settings", shrink_materials_and_retry: "Shrink materials and retry",
  retry_after_check: "Retry with a new call after checking", continue_with_limitation_new_call: "Record as a limitation and continue with a new call",
  import_manual_answer: "Import a manual answer for this call", continue_with_limitation: "Record as a limitation and continue",
  retry_wrapup: "Retry the wrap-up", register_incomplete_delivery: "Register as an incomplete delivery and continue",
  retry_with_larger_model: "Retry with a model with a larger declared limit", materials_as_paths_and_retry: "Give materials as paths and retry",
  adjust_budget: "Adjust the budget", restart_with_matching_build_and_retry: "Retry after restarting the matching backend", refresh_frontend: "Refresh page",
};
export const FILE_ORIGIN_LABELS: Record<LightweightFileOrigin, string> = {
  user_provided: "User provided", retrieved: "Retrieved", extracted_from_source: "Extracted", model_written: "Model-written", program_output: "Program output",
};
/** The parameters an exit can take on this page (POST /tasks/:id/exit). */
export type LightweightExitField = "modelId" | "requestLimit" | "costLimit" | "timeLimitMs" | "callId" | "text" | "declaredAuthorKind";
/**
 * Parameters an exit takes (POST /tasks/:id/exit); "required" ones must be asked of the user before sending. adjust_budget (M12a,
 * decision D24): the three budgets, each optional, prefilled with the current value and clearable to "not set" (null); the engine
 * takes any of them (at least one is always sent); the writing reserves are kept (set in Run settings).
 */
export const PAUSE_EXIT_FIELDS: Partial<Record<LightweightPauseExitId, Partial<Record<LightweightExitField, "required" | "optional">>>> = {
  retry_after_config_change: { modelId: "optional" }, retry_with_larger_model: { modelId: "required" },
  adjust_budget: { requestLimit: "optional", costLimit: "optional", timeLimitMs: "optional" },
  import_manual_answer: { callId: "required", text: "required", declaredAuthorKind: "optional" },
};

/** A frontend/backend incompatibility this page saw for a task (release handshake or the write-release guard's 409). */
export interface LightweightReleaseMismatchDisplay {
  recordId: string; taskId: string | null; observedAt: string; source: "write_guard" | "handshake"; pageRelease: string; backendRelease: string | null;
  operation: string | null; message: string;
}

export interface LightweightPauseExit {
  id: LightweightPauseExitId; label: string;
  /** engine_exit: POST /tasks/:id/exit; reload_page: reload this page; retry_last_write: send the refused write again (frontend mismatch). */
  action: "engine_exit" | "reload_page" | "retry_last_write";
  fields: Partial<Record<LightweightExitField, "required" | "optional">>;
}

/** UI-02: the in-place panel of a technical pause (role=alert), its exits and the separate run counts. */
export interface LightweightPausePanel {
  scope: "engine" | "frontend"; cause: LightweightPauseCause; causeLabel: string; title: string; stageId: string | null; stageLabel: string;
  detail: string; saved: string[]; exits: LightweightPauseExit[]; runRecordLabel: string;
}

export interface LightweightRunCounts {
  /** Technical pauses recorded in run/events.jsonl, by cause (charter 7.1). */
  technicalPauses: number; technicalPausesByCause: Partial<Record<string, number>>;
  /** Frontend/backend incompatibilities this page saw that are not yet in run/events.jsonl (recorded on the next successful write). */
  releaseMismatchesNotYetRecorded: number;
  /**
   * Waits the user asked for or set, as recorded: pauses and stops (events) and pause-after boundary arrivals
   * (activity); never counted as technical pauses. Not the charter's whole "waiting for the user" (section 7.1):
   * the waits between stages with Auto off and before the first Continue are states, not records, and are not
   * counted, so the label names what is counted (M6 review, batch 4).
   */
  waitsForYou: number; userPauses: number; userStops: number; userResumes: number; stopBoundaryWaits: number;
  exitsChosen: number; delivered: number; deliveredIncomplete: number; total: number;
  countsByClass: Record<string, number>; unreadableLines: number;
}

export interface LightweightStageDisplay {
  id: string; number: number; label: string; phase: string;
  /** inherited (M10a part B, UI-15): a stage a linked run inherited, never "delivered" in this run. */
  state: "delivered" | "delivered_incomplete" | "inherited" | "current" | "upcoming";
  /** neutral: delivered (never a success colour or icon); current: the current stage; upcoming: not started. */
  tone: "neutral" | "current" | "upcoming";
  statusLabel: string;
  /** UI-04: "Delivered · flow definition x.y.z · build abcdef12 · time", from the stage's delivery.json. */
  title: string | null;
}

export interface LightweightDocument extends SessionDocument {
  lwFile: { fileId: string; path: string; origin: LightweightFileOrigin; originLabel: string; requestedBy: "user" | "model"; status: "in_use" | "unused";
    unusedAt: string | null; bytes: number; sha256: string; href: string; note: string | null };
}

export interface LightweightProjection {
  schemaVersion: "lightweight-session-projection-v1"; engine: "lightweight"; projectionOnly: true;
  taskId: string; flowId: string; createdDefinitionVersion: string;
  /** Order in which this page accepted the view (display ordering only; also used as workflowRevision). */
  displayOrder: number;
  stateClass: LightweightStateClass; machine: LightweightMachine; stageId: string | null; stageLabel: string | null;
  /** The badge words without the stage: "Running · model call", "Waiting for you · between stages", "Technical pause · …", "Flow complete · …". */
  stateLabel: string;
  pause: LightweightPausePanel | null;
  releaseMismatch: LightweightReleaseMismatchDisplay | null;
  manualWait: (LightweightTaskView["manualWait"] & { stageLabel: string; model: string | null; requestPackageHref: string }) | null;
  stages: LightweightStageDisplay[];
  deliveries: Array<LightweightDelivery & { statusLine: string; pdfAction: "retry" | "regenerate" | null; pdfStatusLine: string }>;
  counts: LightweightRunCounts;
  runConfig: LightweightTaskView["runConfig"];
  openCall: LightweightTaskView["openCall"];
  stageTiming: LightweightTaskView["stageTiming"] | null;
  authors: { snapshot: LightweightTaskView["authors"]; description: string };
  /** UI-06; M13a (UI-07): with the current manuscript and its manuscript PDF (absent from an older backend). */
  researchState: LightweightTaskView["researchState"];
  /** M13a part D (UI-26): the local part of the Final Report, passed through (null from an older backend). */
  localConclusion: LightweightLocalConclusion | null;
  /** M10a (UI-08, UI-09): passed through from the view (null / neutral values from an older backend). */
  rcSideBySide: LightweightRcSideBySide | null;
  redo: LightweightRedoView;
  edits: LightweightEditFile[];
  /** M10a part B (UI-13, UI-15): the linked run this task is (null otherwise; unreadable says why), the boundaries a linked run can start from, this run's account. */
  linkedRun: (Omit<LightweightLinkedRun, "stages"> & { stages: Array<LightweightInheritedStage & { statusLine: string }> }) | null;
  linkedRunUnreadable: string | null;
  boundaries: LightweightBoundary[];
  thisRun: LightweightConsumption | null;
  /**
   * M12a (UI-10): the view's usage and budget (null from an older backend, or when the call records cannot be listed: usageUnreadable
   * gives the backend's reason) and the limits of §9.1 (null from an older backend or a service without a model channel). Passed through.
   */
  usage: LightweightUsage | null;
  usageUnreadable: string | null;
  limits: LightweightChannelLimits | null;
  serviceErrors: LightweightTaskView["serviceErrors"];
  userTools: LightweightTaskView["userTools"];
  executionConfig: LightweightTaskView["executionConfig"];
  /** M11a (UI-24): the program runs in flight (empty from an older backend). */
  programRuns: NonNullable<LightweightTaskView["programRuns"]>;
  busy: boolean;
  /** A notice of the write that returned this projection (for example: Auto off selects no model); absent on reads. */
  notice?: string;
}

export interface LightweightSummary extends SessionSummary {
  lwSummary: {
    schemaVersion: "lightweight-summary-projection-v1"; projectionOnly: true; flowLabel: "Lightweight";
    stateClass: LightweightStateClass; stateLabel: string; stageId: string | null; stageLabel: string | null; delivered: number; total: number;
    requestCount: number; fileCount: number; auto: boolean; busy: boolean; archived: boolean; createdDefinitionVersion: string;
  };
}

export interface LightweightSession extends ResearchSession, LightweightSummary {
  documents: LightweightDocument[];
  /** Display runtime for the existing controls (busy, Auto, selected ChairAI); not a v4 journal or receipt. */
  v4Workspace: V4WorkspaceRuntime;
  lwProjection: LightweightProjection;
}

const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
export function isLightweightSession(value: unknown): value is LightweightSession {
  return record(value) && isLightweightTaskId(value.id) && record(value.lwProjection) && value.lwProjection.engine === "lightweight"
    && value.lwProjection.projectionOnly === true;
}
export function isLightweightSummary(value: unknown): value is LightweightSummary {
  return record(value) && isLightweightTaskId(value.id) && record(value.lwSummary) && value.lwSummary.projectionOnly === true;
}

const encoded = (taskId: string) => `${LIGHTWEIGHT_API}/tasks/${encodeURIComponent(taskId)}`;
/** A task file as saved (GET files/content; pure read). */
export const lightweightFileHref = (taskId: string, relative: string) => `${encoded(taskId)}/files/content?path=${encodeURIComponent(relative)}`;
export const lightweightRequestFileHref = (taskId: string, callId: string, file: "request.md" | "inputs.json" | "meta.json") =>
  `${encoded(taskId)}/requests/${encodeURIComponent(callId)}/${file}`;
export const lightweightPdfFileHref = (taskId: string, stageId: string, attemptId: string, kind: "pdf" | "tex" | "log") =>
  `${encoded(taskId)}/pdf/${encodeURIComponent(stageId)}/${encodeURIComponent(attemptId)}/${kind}`;
export const lightweightStagePresentationHref = (taskId: string, stageId: string) => `${encoded(taskId)}/stages/${encodeURIComponent(stageId)}`;
/** M13a B3 (UI-07): the PDF of a manuscript PDF attempt (GET …/pdf/:stageId/manuscript/:attemptId/pdf; pure read). */
export const lightweightManuscriptPdfHref = (taskId: string, stageId: string, attemptId: string) =>
  `${encoded(taskId)}/pdf/${encodeURIComponent(stageId)}/manuscript/${encodeURIComponent(attemptId)}/pdf`;

const clock = (iso: string | null | undefined) => {
  const time = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(time)) return "time not recorded";
  const value = new Date(time);
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")} ${String(value.getHours()).padStart(2, "0")}:${String(value.getMinutes()).padStart(2, "0")}`;
};
/** Local "YYYY-MM-DD HH:MM" of a recorded ISO time (display only). */
export const lightweightClock = clock;

/** The badge words of a machine state, without the stage name. */
export function lightweightStateLabel(machine: LightweightMachine, mismatch: LightweightReleaseMismatchDisplay | null = null): string {
  if (mismatch) return `Technical pause · ${FRONTEND_MISMATCH_LABEL}`;
  switch (machine.kind) {
    case "executing": return `Running · ${EXECUTING_ACTIVITY_LABELS[machine.activity] ?? machine.activity}`;
    case "waiting_user": return `Waiting for you · ${WAITING_REASON_LABELS[machine.reason] ?? machine.reason}`;
    case "technical_pause": return `Technical pause · ${PAUSE_CAUSE_LABELS[machine.cause] ?? machine.cause}`;
    case "flow_complete": return "Flow complete · all 25 stages delivered · not a submission approval";
  }
}

export function lightweightRunCounts(view: Pick<LightweightTaskView, "deliveries">, events: LightweightEvents | null, notYetRecorded = 0): LightweightRunCounts {
  const byCause: Partial<Record<string, number>> = {};
  let technicalPauses = 0, userPauses = 0, userStops = 0, userResumes = 0, exitsChosen = 0;
  for (const event of events?.events ?? []) {
    if (event.kind === "technical_pause") { technicalPauses++; byCause[String(event.cause)] = (byCause[String(event.cause)] ?? 0) + 1; }
    else if (event.kind === "user_control") {
      if (event.control === "pause") userPauses++; else if (event.control === "stop") userStops++; else if (event.control === "resume") userResumes++;
    } else if (event.kind === "exit") exitsChosen++;
  }
  const stopBoundaryWaits = (events?.activity ?? []).filter(item => item.kind === "stop_boundary").length;
  const deliveredIncomplete = view.deliveries.filter(item => item.status === "delivered_incomplete").length;
  return { technicalPauses, technicalPausesByCause: byCause, releaseMismatchesNotYetRecorded: notYetRecorded,
    waitsForYou: userPauses + userStops + stopBoundaryWaits, userPauses, userStops, userResumes, stopBoundaryWaits, exitsChosen,
    delivered: view.deliveries.length - deliveredIncomplete, deliveredIncomplete, total: STAGES.length,
    countsByClass: { ...(events?.countsByClass ?? {}) }, unreadableLines: events?.unreadableLines ?? 0 };
}

/**
 * "Run record · technical pauses N · user pauses, stops and boundary waits M" (the pause panel's folded record;
 * the two are never merged). M counts only recorded waits (see waitsForYou), so it is not labelled as every wait
 * for the user.
 */
export function lightweightRunRecordLabel(counts: LightweightRunCounts): string {
  const pending = counts.releaseMismatchesNotYetRecorded ? ` (+${counts.releaseMismatchesNotYetRecorded} not yet recorded)` : "";
  return `Run record · technical pauses ${counts.technicalPauses}${pending} · user pauses, stops and boundary waits ${counts.waitsForYou}`;
}

function exitsFor(cause: LightweightPauseCause, offered: readonly LightweightPauseExitId[], scope: "engine" | "frontend"): LightweightPauseExit[] {
  return offered.filter(id => (LIGHTWEIGHT_PAUSE_EXITS[cause] as readonly string[]).includes(id)).map(id => ({ id, label: PAUSE_EXIT_LABELS[id] ?? id,
    action: scope === "frontend" ? id === "refresh_frontend" ? "reload_page" : "retry_last_write" : "engine_exit",
    fields: scope === "frontend" ? {} : { ...(PAUSE_EXIT_FIELDS[id] ?? {}) } }));
}

/** The message of a frontend/backend incompatibility (the panel's detail). */
export function releaseMismatchDetail(mismatch: Pick<LightweightReleaseMismatchDisplay, "pageRelease" | "backendRelease" | "source" | "operation">): string {
  const page = `${mismatch.pageRelease.slice(0, 8)}…`;
  const backend = mismatch.backendRelease ? `${mismatch.backendRelease.slice(0, 8)}…` : "a different release";
  return mismatch.source === "handshake"
    ? `This page was built for release ${page}; the local server reports ${backend}. No project request was sent and nothing was changed.`
    : `This page was built for release ${page}; the local server refused ${mismatch.operation ?? "the write"} (it runs ${backend}). Nothing was changed. `
      + "Refresh the page, or restart the backend that matches this page and retry.";
}

function pausePanel(view: LightweightTaskView, counts: LightweightRunCounts, mismatch: LightweightReleaseMismatchDisplay | null): LightweightPausePanel | null {
  const stageId = view.engine.position?.stageId ?? view.openCall?.stageId ?? null;
  const runRecordLabel = lightweightRunRecordLabel(counts);
  if (mismatch) {
    return { scope: "frontend", cause: "identity_mismatch", causeLabel: FRONTEND_MISMATCH_LABEL, title: `Technical pause · ${FRONTEND_MISMATCH_LABEL}`,
      stageId, stageLabel: stageLabel(stageId), detail: releaseMismatchDetail(mismatch), saved: [],
      exits: exitsFor("identity_mismatch", LIGHTWEIGHT_PAUSE_EXITS.identity_mismatch, "frontend"), runRecordLabel };
  }
  const machine = view.engine.machine;
  if (machine.kind !== "technical_pause") return null;
  const causeLabel = PAUSE_CAUSE_LABELS[machine.cause] ?? machine.cause;
  return { scope: "engine", cause: machine.cause, causeLabel, title: `Technical pause · ${causeLabel}`, stageId, stageLabel: stageLabel(stageId),
    detail: machine.detail, saved: [...machine.saved], exits: exitsFor(machine.cause, machine.exits, "engine"), runRecordLabel };
}

/**
 * The call the pause panel names after the stage (" · call <id>"): the view's open call only when it belongs to the paused stage and is
 * still open (prepared or sent); otherwise none (review ruling G1). The hard-budget gate before preparing (M12a part B1) pauses after
 * the engine opened the paused stage's new call id and before it prepared anything of it: the view's openCall then belongs to the
 * paused stage but has no status (null, never prepared), so the stage check alone does not leave it out; the status check does.
 * Naming that call would read as if it were held.
 */
export function lightweightPauseCallId(pause: Pick<LightweightPausePanel, "stageId"> | null, openCall: LightweightTaskView["openCall"]): string | null {
  if (!pause || !openCall || !pause.stageId || openCall.stageId !== pause.stageId) return null;
  return openCall.status === "prepared" || openCall.status === "sent" ? openCall.callId : null;
}

/** UI-04: the status line of a delivered stage's card (and its chip title). */
export function lightweightDeliveryStatusLine(delivery: Pick<LightweightDelivery, "status" | "definitionVersion" | "releaseFingerprint" | "deliveredAt">): string {
  return [delivery.status === "delivered_incomplete" ? "Delivered (incomplete)" : "Delivered",
    `flow definition ${delivery.definitionVersion ?? "not recorded"}`, `build ${delivery.releaseFingerprint ? delivery.releaseFingerprint.slice(0, 8) : "not recorded"}`,
    clock(delivery.deliveredAt)].join(" · ");
}

/** The PDF of a delivered stage in words; a pending stage without a job says why instead of waiting forever (file-handoff.md 24). */
export function lightweightPdfStatusLine(pdf: LightweightDelivery["pdf"]): string {
  if (pdf.job) return pdf.job.state === "compiling" ? "Reading version: compiling" : "Reading version: queued";
  if (pdf.status === "available") {
    // The PDF shown may lack characters no font had a glyph for (M9 F1): the line says which.
    const notes = [pdf.latestError ? `latest attempt failed: ${pdf.latestError}` : "", pdf.latestWarning ?? ""].filter(Boolean);
    return notes.length ? `Reading version: available (${notes.join("; ")})` : "Reading version: available";
  }
  if (pdf.status === "failed") return `Reading version: failed${pdf.latestError ? ` (${pdf.latestError})` : ""}`;
  if (pdf.status === "unreadable") return pdf.latestError ?? "Reading version: status cannot be read";
  return pdf.latestError ? `Reading version: not made (${pdf.latestError})` : "Reading version: pending";
}

/** UI-07: the last change of a file of the current manuscript, as the next request's label says it (request.ts currentManuscriptLabel), or null. */
function manuscriptFileChange(file: LightweightCurrentManuscript["files"][number]): string | null {
  if (file.version === null) return `found missing outside the app · ${clock(file.at)}`;
  if (file.changedBy === "user") return `user edit v${file.version} · saved ${clock(file.at)}`;
  if (file.changedBy === "test-driver") return `saved by a test driver, v${file.version} · ${clock(file.at)}`;
  if (file.changedBy === "external") return `changed outside the app, v${file.version} · registered ${clock(file.at)}`;
  return file.version > 1 ? `v${file.version} restored by a redo · ${clock(file.at)}` : null;
}

/**
 * UI-07 (M13a part E): the line of the current manuscript on the Research state card: "Current manuscript: Stage NN <label> ·
 * registered <time>", then what the records say of it (the stage body registered as the manuscript; a delivery recorded as incomplete;
 * each file's last change, named by its file when there are several; a file block not terminated; a change found on disk and not
 * registered yet, from the edit view; the view's note). With no current manuscript, or one that cannot be determined: the view's note.
 */
export function lightweightCurrentManuscriptLine(manuscript: LightweightCurrentManuscript, edits: readonly LightweightEditFile[] = []): string {
  if (!manuscript.stageId) return `Current manuscript: ${manuscript.note ?? "not known"}`;
  const number = STAGES.findIndex(stage => stage.id === manuscript.stageId) + 1;
  const parts = [`Current manuscript: Stage ${number ? String(number).padStart(2, "0") : "?"} ${manuscript.stageLabel ?? stageLabel(manuscript.stageId)}`,
    `registered ${clock(manuscript.deliveredAt)}`];
  if (manuscript.registeredAs === "stage_body") parts.push("the stage body");
  if (manuscript.incomplete) parts.push("registered by a delivery recorded as incomplete");
  for (const file of manuscript.files) {
    const facts = [manuscriptFileChange(file), file.terminated === false ? "file block not terminated" : null,
      edits.some(item => item.path === file.path && item.unregisteredChange) ? "changed outside the app since; not registered yet" : null]
      .filter((fact): fact is string => Boolean(fact));
    if (facts.length) parts.push(manuscript.files.length > 1 ? `${file.path.split("/").pop()}: ${facts.join(", ")}` : facts.join(" · "));
  }
  if (manuscript.note) parts.push(manuscript.note);
  return parts.join(" · ");
}

/**
 * UI-07 (M13a part E): the manuscript PDF of the current manuscript in words: queued or compiling while a job is there, else the latest
 * attempt's state (a failure with its error); the format and main file (its name) of the attempt shown; its warnings; and, for a Markdown manuscript
 * typeset with an earlier author snapshot, that it is not compiled again by itself (decision D12). Nothing here is a button (D29).
 */
export function lightweightManuscriptPdfLine(pdf: LightweightManuscriptPdf): string {
  const state = pdf.job ? `Manuscript PDF: ${pdf.job.state === "compiling" ? "compiling" : "queued"}`
    : pdf.status === "available" ? "Manuscript PDF: available"
      : pdf.status === "failed" ? `Manuscript PDF: failed${pdf.latestError ? ` (${pdf.latestError})` : ""}`
        : pdf.status === "unreadable" ? pdf.latestError ?? "Manuscript PDF: status cannot be read"
          : pdf.latestError ? `Manuscript PDF: not made (${pdf.latestError})` : "Manuscript PDF: pending";
  const format = pdf.format === "revtex" ? "REVTeX source" : pdf.format === "markdown" ? "Markdown manuscript" : null;
  const used = pdf.authorSnapshot.used, now = pdf.authorSnapshot.current;
  return [state, format ? `${format}${pdf.mainFile ? `, main file ${pdf.mainFile.split("/").pop()}` : ""}` : null,
    pdf.status === "available" && pdf.latestError ? `latest attempt failed: ${pdf.latestError}` : null, pdf.latestWarning,
    used !== null && now !== null && used !== now ? `typeset with author snapshot v${used}; the task's author snapshot is now v${now} (not compiled again by itself)` : null]
    .filter((part): part is string => Boolean(part)).join(" · ");
}

/** UI-26 (M13a part E): label a local Final Report version; English UI copy per the owner-approved workspace design. */
export const lightweightLocalConclusionLabel = (n: number) => `Local conclusion v${n} (locally generated)`;
const LOCAL_CONCLUSION_TRIGGER_WORDS: Record<string, string> = {
  operation: "after a run operation", startup: "at a backend start", edit: "after an edit", pdf: "after a PDF compile ended", direct: "by a direct call",
};

/**
 * UI-26 (M13a part E): the Supporting Files line of one version: when and on what it was generated, whether it is the current version or
 * an earlier one (a lower number than the current version, or one the view says was written for an earlier Final Report delivery), and
 * the view's note (which delivery it belongs to, or why that is not known now).
 */
export function lightweightLocalConclusionDetail(version: LightweightLocalConclusion["versions"][number], current: LightweightLocalConclusion["current"]): string {
  const mark = current?.n === version.n ? "current version" : (current && version.n < current.n) || version.earlierDelivery === true ? "earlier version" : null;
  return ["Final Report · local part", `generated ${clock(version.generatedAt)} ${LOCAL_CONCLUSION_TRIGGER_WORDS[version.trigger] ?? `(${version.trigger})`}`, mark, version.note]
    .filter((part): part is string => Boolean(part)).join(" · ");
}

/**
 * UI-26 (M13a part E): the Final Report card's line on its local part: why no version is current, or, with one, that a newer one may
 * follow (a PDF of the task still compiles); that the index cannot be read; null otherwise.
 */
export function lightweightLocalConclusionStatus(local: LightweightLocalConclusion): string | null {
  if (local.unreadable) return `Local conclusion: ${local.unreadable}`;
  return local.pendingReason ? `Local conclusion: ${local.pendingReason}` : null;
}

/**
 * Which PDF action a card offers (M5 decision): Regenerate when a PDF is available (a retry would be
 * refused with 409), Retry after a failed or unfinished compile, nothing while a job is queued or compiling.
 */
export function lightweightPdfAction(pdf: LightweightDelivery["pdf"]): "retry" | "regenerate" | null {
  if (pdf.job) return null;
  return pdf.current || pdf.status === "available" ? "regenerate" : "retry";
}

/**
 * UI-15: the status line of an inherited stage's card (and its chip title): "Inherited · from lw-… · delivered <time> · flow
 * definition x.y.z · historical judgement, to be re-checked". Never "Delivered" or "Accepted".
 */
export function lightweightInheritedStatusLine(stage: Pick<LightweightInheritedStage, "deliveredInTask" | "deliveredAt" | "definitionVersion" | "incomplete" | "status"> & Partial<Pick<LightweightInheritedStage, "localNotes">>): string {
  const historical = stage.localNotes?.find(note => note.kind === "historical_status");
  const delivery = historical ? `stored historical record; ${historical.text}` : `delivered there ${clock(stage.deliveredAt)}${stage.incomplete ? " (incomplete)" : ""}`;
  return ["Inherited", `from ${stage.deliveredInTask}`, delivery,
    `flow definition ${stage.definitionVersion ?? "not recorded"}`, stage.status].join(" · ");
}

const linkedRunOf = (view: LightweightTaskView): LightweightLinkedRun | null => (view.linkedRun && !("unreadable" in view.linkedRun) ? view.linkedRun : null);

function stageDisplays(view: LightweightTaskView, stateLabel: string): LightweightStageDisplay[] {
  const delivered = new Map(view.deliveries.map(item => [item.stageId, item]));
  const inherited = new Map((linkedRunOf(view)?.stages ?? []).map(item => [item.stageId, item]));
  const inheritedIds = new Set(view.engine.position?.inherited ?? []);
  const complete = view.engine.machine.kind === "flow_complete";
  const currentId = complete ? null : view.engine.position?.stageId ?? null;
  return STAGES.map((stage, index) => {
    if (inheritedIds.has(stage.id) || inherited.has(stage.id)) {
      const record = inherited.get(stage.id);
      return { id: stage.id, number: index + 1, label: stage.label, phase: stage.phase, state: "inherited", tone: "neutral", statusLabel: "Inherited",
        title: record ? lightweightInheritedStatusLine(record) : "Inherited · the inheritance record cannot be read" };
    }
    const delivery = delivered.get(stage.id);
    if (delivery) {
      const incomplete = delivery.status === "delivered_incomplete";
      return { id: stage.id, number: index + 1, label: stage.label, phase: stage.phase, state: incomplete ? "delivered_incomplete" : "delivered", tone: "neutral",
        statusLabel: incomplete ? "Delivered (incomplete)" : "Delivered", title: lightweightDeliveryStatusLine(delivery) };
    }
    if (stage.id === currentId) return { id: stage.id, number: index + 1, label: stage.label, phase: stage.phase, state: "current", tone: "current", statusLabel: stateLabel, title: null };
    return { id: stage.id, number: index + 1, label: stage.label, phase: stage.phase, state: "upcoming", tone: "upcoming", statusLabel: "Not started", title: null };
  });
}

/**
 * The original navigator contract. Delivered stages use the enum's "done" (they count as finished for the
 * phase cards) with the label "Delivered"; the page must style lightweight chips from lwProjection.stages
 * tone (neutral), never with the success colour of "done". The current stage is "current" in every state.
 */
function navigator(view: LightweightTaskView, stages: LightweightStageDisplay[], badge: string, displayOrder: number, generatedAt: string): ResearchWorkflowNavigatorProjection {
  const machine = view.engine.machine;
  const stageId = machine.kind === "flow_complete" ? null : view.engine.position?.stageId ?? null;
  return {
    schemaVersion: "autophysicist-workflow-navigator-projection-v1", revision: displayOrder, generatedAt,
    runtimeStage: lightweightDisplayStage(stageId ?? "final_report"), ...(stageId ? { activeStageId: stageId } : {}), badge,
    reason: machine.kind === "flow_complete" ? "complete" : machine.kind === "executing" ? "running" : "checkpoint",
    stages: stages.map(stage => ({ id: stage.id, status: stage.state === "current" ? "current" : stage.state === "upcoming" ? "upcoming" : "done", statusLabel: stage.statusLabel })),
    invariantIssues: [],
  };
}

/**
 * UI-18 / FP-W04: the conversation of a lightweight task, projected from local records only: user controls
 * and exits (events), technical pauses (events), stage deliveries (delivery.json via the view), stop-boundary
 * arrivals, user goal additions and tool rounds (activity), and one card for the current state (waiting for
 * the user, a manual answer, a technical pause, running, complete). Model answers and audit JSON are not
 * shown here (UI-23). Ids are stable across polls (record positions), so nothing repeats after a refresh.
 */
export function projectLightweightConversation(view: LightweightTaskView, events: LightweightEvents | null, stateCard: { title: string; body: string }): SessionMessage[] {
  const taskId = view.task.taskId;
  const rows: Array<SessionMessage & { order: number }> = [];
  const push = (row: SessionMessage, order: number) => rows.push({ ...row, order });
  (events?.events ?? []).forEach((event, index) => {
    const at = event.at ?? "";
    const stage = event.stageId ? stageLabel(event.stageId) : "";
    if (event.kind === "user_control" && event.control) {
      push({ id: `${taskId}:event:${index}`, role: "user", createdAt: at, toolName: "lw_user_control", content: event.control }, index);
    } else if (event.kind === "exit" && event.exitId) {
      const label = PAUSE_EXIT_LABELS[event.exitId as LightweightPauseExitId] ?? event.exitId;
      push({ id: `${taskId}:event:${index}`, role: "user", createdAt: at, toolName: "lw_exit", content: `Exit: ${label}` }, index);
    } else if (event.kind === "technical_pause") {
      const frontend = event.scope === "frontend";
      const label = frontend ? FRONTEND_MISMATCH_LABEL : PAUSE_CAUSE_LABELS[event.cause as LightweightPauseCause] ?? String(event.cause);
      push({ id: `${taskId}:event:${index}`, role: "assistant", createdAt: at, toolName: "lw_technical_pause",
        content: `### ${stage ? `${stage} · ` : ""}Technical pause · ${label}\n\n${event.detail ?? ""}`.trimEnd() }, index);
    }
  });
  const offset = events?.events?.length ?? 0;
  (events?.activity ?? []).forEach((item, index) => {
    const stage = item.stageId ? `${stageLabel(item.stageId)} · ` : "";
    // M12a (UI-10 (f)): a call set aside by exit adjust_budget, and a change of the declared model prices (the cost is computed at them).
    const title = item.kind === "stop_boundary" ? "Waiting for you · pause-after boundary" : item.kind === "user_goal_addition" ? "User goal note appended"
      : item.kind === "tool_round" ? "Tool round" : item.kind === "linked_run" ? "Linked run created"
        : item.kind === "budget_adjusted" ? "Budget adjusted" : item.kind === "model_prices" ? "Declared model prices changed" : null;
    if (!title) return;
    push({ id: `${taskId}:activity:${index}`, role: "assistant", createdAt: item.at ?? "", toolName: "lw_activity",
      content: `### ${stage}${title}\n\n${item.detail ?? ""}`.trimEnd() }, offset + index);
  });
  const deliveredOffset = offset + (events?.activity?.length ?? 0);
  view.deliveries.forEach((delivery, index) => {
    const files = delivery.files.length;
    push({ id: `${taskId}:delivered:${delivery.stageId}`, role: "assistant", createdAt: delivery.deliveredAt ?? "", toolName: "lw_delivery",
      content: `### ${delivery.label} · ${delivery.status === "delivered_incomplete" ? "Delivered (incomplete)" : "Delivered"}\n\n`
        + `${lightweightDeliveryStatusLine(delivery)}. Body${files ? ` and ${files} file${files === 1 ? "" : "s"}` : ""} saved. `
        + "Delivered means the stage's files were saved; it is not a scientific pass." }, deliveredOffset + index);
  });
  // Recorded times first (ISO strings of one clock compare as text); records without a time keep their place.
  rows.sort((left, right) => (left.createdAt && right.createdAt && left.createdAt !== right.createdAt ? left.createdAt.localeCompare(right.createdAt) : left.order - right.order));
  const messages: SessionMessage[] = rows.map(({ order: _order, ...row }) => { void _order; return row; });
  messages.push({ id: `${taskId}:state`, role: "assistant", createdAt: view.task.updatedAt, toolName: "lw_state", content: `### ${stateCard.title}\n\n${stateCard.body}`.trimEnd() });
  return messages;
}

function nextStageLabel(view: LightweightTaskView): string { return stageLabel(view.engine.position?.stageId ?? null); }

/** The ordinary Auto-off handoff names the saved delivery separately from the stage that will run. */
function stageChoiceText(deliveries: LightweightTaskView["deliveries"], next: string | null, redoAvailable: boolean): string {
  const latest = deliveries[deliveries.length - 1];
  const position = `${latest ? `Latest delivered: ${latest.label}. ` : ""}${next ? `Next stage: ${next}. ` : ""}`;
  const advance = next ? `Type 1 and Send to run ${next}, then stop.` : "";
  const redo = latest && redoAvailable ? `Type 2 and Send to redo ${latest.label}; add any instructions after 2 for this redo only. Earlier drafts, PDFs, errors and usage are kept.` : "";
  return `${position}${[advance, redo].filter(Boolean).join(" ")}`;
}

/** The current-state card of the conversation (and the composer hint's source). */
function stateCard(view: LightweightTaskView, pause: LightweightPausePanel | null, mismatch: LightweightReleaseMismatchDisplay | null): { title: string; body: string } {
  const machine = view.engine.machine;
  const stage = stageLabel(view.engine.position?.stageId ?? null);
  const auto = view.runConfig.autoInThisProcess ? "Auto is on." : "Auto is off.";
  if (mismatch || pause) return { title: `${pause!.stageLabel} · ${pause!.title}`, body: `${pause!.detail}\n\nExits: ${pause!.exits.map(exit => exit.label).join("; ")}.` };
  switch (machine.kind) {
    case "flow_complete": return { title: "Flow complete · all 25 stages delivered", body: "This is not a submission approval: delivered means each stage's files were saved."
      + (!view.runConfig.autoInThisProcess && !view.openCall && !view.engine.busy && view.redo?.available ? ` ${stageChoiceText(view.deliveries, null, true)}` : "") };
    case "executing":
      if (machine.activity === "awaiting_manual" && view.manualWait)
        return { title: `${stage} · Waiting for a manual answer`, body: `Call ${view.manualWait.callId} waits for its answer. Export its request package, then paste the complete answer and Send; it is imported for that call only.` };
      return { title: `${stage} · Running · ${EXECUTING_ACTIVITY_LABELS[machine.activity] ?? machine.activity}`, body: auto };
    case "waiting_user": {
      const reason = WAITING_REASON_LABELS[machine.reason] ?? machine.reason;
      if (!view.runConfig.autoInThisProcess && !view.openCall && !view.engine.busy && machine.reason !== "user_paused" && machine.reason !== "user_stopped") {
        const inherited = machine.reason === "linked_run_created" ? `This linked run inherited stages 1-${view.engine.position?.inherited?.length ?? "?"} (read-only, not delivered in this run); nothing has been sent. ` : "";
        return { title: `${stage} · Waiting for you · ${reason}`, body: `${inherited}${stageChoiceText(view.deliveries, nextStageLabel(view), Boolean(view.redo?.available))} ${auto}` };
      }
      const next = machine.reason === "user_paused" || machine.reason === "user_stopped" ? "Type resume, then Send, to continue."
        : machine.reason === "stop_boundary" ? `The run waits at a saved boundary before ${nextStageLabel(view)}.`
          : machine.reason === "linked_run_created"
            ? `This linked run inherited stages 1-${view.engine.position?.inherited?.length ?? "?"} (read-only, not delivered in this run); nothing has been sent. Continue starts ${nextStageLabel(view)}; its first request carries the inheritance list and the user goal record.`
            : `Continue starts ${nextStageLabel(view)}.`;
      return { title: `${stage} · Waiting for you · ${reason}`, body: `${next} ${auto}` };
    }
    case "technical_pause": return { title: `${stage} · Technical pause`, body: machine.detail };
  }
}

/** UI-19 / UI-22 / 1914: the composer placeholder of a lightweight task. */
export function lightweightComposerPlaceholder(session: LightweightSession): string {
  const projection = session.lwProjection;
  const machine = projection.machine;
  if (projection.releaseMismatch) return "This page and the local server are different releases. Refresh the page, or restart the matching backend, before sending.";
  if (projection.manualWait) return `Paste the complete answer for call ${projection.manualWait.callId} and Send. It is imported for that call only.`;
  // The Stop button shown while the call runs cancels it (M6 review, second pass): the original page's words, not "pause".
  if (projection.busy || machine.kind === "executing") return "AutoPhysicist is running the current stage. Wait for its result, or use Stop to interrupt the current request.";
  if (machine.kind === "flow_complete") return "All 25 stages are delivered. Flow completion is not a submission approval."
    + (!projection.runConfig.autoInThisProcess && !projection.openCall && projection.redo.available ? ` ${stageChoiceText(projection.deliveries, null, true)}` : "");
  if (machine.kind === "technical_pause") return `This task is in a technical pause (${PAUSE_CAUSE_LABELS[machine.cause] ?? machine.cause}). Choose one of its exits; other text is not sent to a model.`;
  if (machine.reason === "user_paused" || machine.reason === "user_stopped") return "The run waits for you. Type resume, then Send, to continue. Other text is not sent to a model.";
  if (!projection.runConfig.autoInThisProcess && !projection.openCall)
    return stageChoiceText(projection.deliveries, projection.stageLabel ?? "the current stage", projection.redo.available);
  if (projection.openCall) return "A call is still open. Follow its saved request status before sending another stage command.";
  if (projection.runConfig.autoInThisProcess) return "Auto is on. Wait for the current stage to finish, or use Off to stop after it.";
  return `Type continue (or 1), then Send, to run ${projection.stageLabel ?? "the current stage"}. Other text is not sent to a model.`;
}

/** UI-17: the author form's description line. */
export function lightweightAuthorDescription(snapshot: LightweightTaskView["authors"]): string {
  if (!snapshot) return "Task author snapshot not recorded. Saving creates version 1; delivered manuscripts keep the snapshot they were written with.";
  return `Task author snapshot v${snapshot.version} · saved ${clock(snapshot.savedAt)}. Saving creates a new snapshot version; delivered manuscripts keep the snapshot they were written with.`;
}

/**
 * UI-20: registered files with their origin label; files no longer used stay listed (greyed by the page) with the time.
 * pageCount and charCount are required by SessionDocument but not recorded for these files: the 0s are placeholders
 * that are never shown (the Uploaded Files row shows lightweightDocumentStats, the byte count), as for v4 draft sources.
 */
export function lightweightDocuments(view: LightweightTaskView): LightweightDocument[] {
  const taskId = view.task.taskId;
  return view.files.map((file: LightweightRegisteredFile) => {
    const originLabel = FILE_ORIGIN_LABELS[file.origin] ?? file.origin;
    const href = lightweightFileHref(taskId, file.path);
    return { id: file.fileId, name: file.originalName, mimeType: file.mediaType, fileType: file.mediaType === "application/pdf" ? "pdf" : "source",
      uploadedAt: file.addedAt, pageCount: 0, charCount: 0, pdfPath: file.mediaType === "application/pdf" ? href : "", textPath: "", filePath: href, excerpt: "",
      sourceResolutionNote: `${file.bytes} original bytes · ${originLabel}${file.status === "unused" ? ` · No longer used · original kept · ${clock(file.unusedAt)}` : ""}. `
        + "Page count is not recorded; the original bytes are kept as uploaded.",
      lwFile: { fileId: file.fileId, path: file.path, origin: file.origin, originLabel, requestedBy: file.requestedBy, status: file.status, unusedAt: file.unusedAt,
        bytes: file.bytes, sha256: file.sha256, href, note: file.note ?? null } };
  });
}

/** Phase card counts for lightweight tasks (FP-W03): delivered, current state and not started; nothing is "skipped". */
export function lightweightPhaseSummary(session: LightweightSession, phaseId: string): string {
  const stages = session.lwProjection.stages.filter(stage => stage.phase === phaseId);
  const inherited = stages.filter(stage => stage.state === "inherited").length;
  const delivered = stages.filter(stage => stage.state === "delivered").length;
  const incomplete = stages.filter(stage => stage.state === "delivered_incomplete").length;
  const current = stages.find(stage => stage.state === "current");
  const upcoming = stages.filter(stage => stage.state === "upcoming").length;
  return [inherited ? `${inherited} inherited` : "", delivered ? `${delivered} delivered` : "", incomplete ? `${incomplete} delivered (incomplete)` : "",
    current ? `1 ${session.lwProjection.stateLabel.split(" · ")[0].toLowerCase()}` : "", upcoming ? `${upcoming} not started` : ""].filter(Boolean).join(" / ");
}
export const LIGHTWEIGHT_PHASE_IDS: readonly string[] = PHASES.map(phase => phase.id);

/**
 * The record kinds the engine writes to both files for one happening (engine.ts recordPause and recordExit): the
 * run/events.jsonl record, then a copy in run/activity.jsonl whose detail begins with the cause ("cause: detail";
 * an exit's is "cause: exitId").
 */
const RECORDED_IN_BOTH_FILES: ReadonlySet<string> = new Set(["technical_pause", "exit"]);
const pairKey = (kind: string, stageId: string | null | undefined, cause: string | null | undefined, exitId: string | null | undefined) =>
  JSON.stringify([kind, stageId ?? null, cause ?? null, kind === "exit" ? exitId ?? null : null]);

/**
 * FP-W03 (post-M8 fix A2.1): the page header's "events" count reads session.activity.length (App.tsx). For a
 * lightweight task it is the readable records of run/events.jsonl and run/activity.jsonl, one entry per record
 * in file order (unreadable lines are not records), as UI-23 lists them; nothing before they are read. A
 * technical pause and an exit are recorded in both files (RECORDED_IN_BOTH_FILES): the activity copy that
 * matches an events record of the same kind, stage and cause (an exit: also the same exit) is not counted again, so one
 * pause or exit counts once, as the conversation and the pause panel's run record count it (post-M8 review:
 * each counted twice); a copy without such a record (its events line was lost) counts. As in
 * v4OriginalProjection.ts, each entry is kind "session", status "info"; its summary names only the file, the
 * record kind and the stage (the record's detail is in the conversation and the raw records, not repeated).
 */
function lightweightActivity(taskId: string, events: LightweightEvents | null): ActivityEvent[] {
  const entry = (file: "events" | "activity", record: { at?: string; kind?: string; stageId?: string | null }, index: number): ActivityEvent => ({
    id: `${taskId}:run-${file}:${index}`, kind: "session", status: "info", createdAt: record.at ?? "",
    summary: `${file} · ${record.kind || "record"}${record.stageId ? ` · ${stageLabel(record.stageId)}` : ""}`,
  });
  const unmatched = new Map<string, number>();
  for (const record of events?.events ?? []) {
    if (!RECORDED_IN_BOTH_FILES.has(record.kind)) continue;
    const key = pairKey(record.kind, record.stageId, record.cause, record.exitId);
    unmatched.set(key, (unmatched.get(key) ?? 0) + 1);
  }
  const activity: ActivityEvent[] = [];
  (events?.activity ?? []).forEach((record, index) => {
    if (RECORDED_IN_BOTH_FILES.has(record.kind)) {
      const detail = String(record.detail ?? "");
      const colon = detail.indexOf(":");
      const key = pairKey(record.kind, record.stageId, colon < 0 ? null : detail.slice(0, colon), colon < 0 ? null : detail.slice(colon + 1).trim());
      const left = unmatched.get(key) ?? 0;
      if (left > 0) { unmatched.set(key, left - 1); return; }
    }
    activity.push(entry("activity", record, index));
  });
  return [...(events?.events ?? []).map((record, index) => entry("events", record, index)), ...activity];
}

export interface ProjectOptions {
  displayOrder: number;
  releaseMismatch?: LightweightReleaseMismatchDisplay | null;
  /** Release mismatches of this task seen by the page and not yet in run/events.jsonl. */
  releaseMismatchesNotYetRecorded?: number;
}

/** A task view (and its events) as a session of the original workspace. Pure. */
export function projectLightweightSession(view: LightweightTaskView, events: LightweightEvents | null, options: ProjectOptions): LightweightSession {
  if (!view || view.schemaVersion !== 1 || !isLightweightTaskId(view.task?.taskId) || !view.engine || !view.runConfig)
    throw new TypeError("The lightweight task view has an invalid identity; nothing was displayed.");
  const summary = projectLightweightSummary(view.task, view.workspacePath);
  const mismatch = options.releaseMismatch ?? null;
  const counts = lightweightRunCounts(view, events, options.releaseMismatchesNotYetRecorded ?? 0);
  const machine = view.engine.machine;
  const stateLabel = lightweightStateLabel(machine, mismatch);
  const stageId = machine.kind === "flow_complete" ? null : view.engine.position?.stageId ?? null;
  const badge = machine.kind === "flow_complete" && !mismatch ? stateLabel : `${stageLabel(stageId)} · ${stateLabel}`;
  const pause = pausePanel(view, counts, mismatch);
  const stages = stageDisplays(view, stateLabel);
  const busy = Boolean(view.engine.busy || view.task.busy) && !(machine.kind === "executing" && machine.activity === "awaiting_manual");
  const documents = lightweightDocuments(view);
  const messages = projectLightweightConversation(view, events, stateCard(view, pause, mismatch));
  const generatedAt = view.task.updatedAt || view.task.createdAt;
  const manualWait = view.manualWait ? { ...view.manualWait, stageLabel: stageLabel(view.manualWait.stageId), model: view.openCall?.model ?? null,
    requestPackageHref: view.manualWait.requestPackage } : null;
  const runtime: V4WorkspaceRuntime = { busy, autoResearchEnabled: view.runConfig.autoInThisProcess, externalDataAcquisitionEnabled: true,
    selectedModelId: view.runConfig.modelId, error: null, automatic: null };
  const activity = lightweightActivity(view.task.taskId, events);
  return {
    ...summary, documentCount: documents.filter(item => item.lwFile.status === "in_use").length, messageCount: messages.length, activityCount: activity.length,
    autoResearchEnabled: view.runConfig.autoInThisProcess, externalDataAcquisitionEnabled: true, workflowRevision: options.displayOrder,
    workflowProjection: navigator(view, stages, badge, options.displayOrder, generatedAt), workflow: emptyWorkflow(lightweightDisplayStage(stageId ?? "final_report")),
    authors: structuredClone(view.authors?.authors ?? []), documents, messages, pendingWrites: [], pendingCommands: [], isolatedRuns: [], activity,
    v4Workspace: runtime,
    lwProjection: { schemaVersion: "lightweight-session-projection-v1", engine: "lightweight", projectionOnly: true, taskId: view.task.taskId, flowId: view.task.flowId,
      createdDefinitionVersion: view.task.createdDefinitionVersion, displayOrder: options.displayOrder, stateClass: machine.kind, machine: structuredClone(machine),
      stageId, stageLabel: stageId ? stageLabel(stageId) : null, stateLabel, pause, releaseMismatch: mismatch ? { ...mismatch } : null, manualWait, stages,
      deliveries: view.deliveries.map(delivery => ({ ...structuredClone(delivery), statusLine: lightweightDeliveryStatusLine(delivery), pdfAction: lightweightPdfAction(delivery.pdf),
        pdfStatusLine: lightweightPdfStatusLine(delivery.pdf) })),
      counts, runConfig: { ...view.runConfig }, openCall: view.openCall ? structuredClone(view.openCall) : null,
      authors: { snapshot: view.authors ? structuredClone(view.authors) : null, description: lightweightAuthorDescription(view.authors) },
      researchState: structuredClone(view.researchState),
      localConclusion: view.localConclusion ? structuredClone(view.localConclusion) : null,
      rcSideBySide: view.rcSideBySide ? structuredClone(view.rcSideBySide) : null,
      redo: view.redo ? structuredClone(view.redo) : { available: false, stageId: null, reason: "this backend does not offer redo", pending: null, done: [] },
      edits: structuredClone(view.edits ?? []),
      linkedRun: linkedRunOf(view) ? { ...structuredClone(linkedRunOf(view)!), stages: linkedRunOf(view)!.stages.map(stage => ({ ...structuredClone(stage), statusLine: lightweightInheritedStatusLine(stage) })) } : null,
      linkedRunUnreadable: view.linkedRun && "unreadable" in view.linkedRun ? view.linkedRun.unreadable : null,
      boundaries: structuredClone(view.boundaries ?? []),
      thisRun: view.consumption?.thisRun ? structuredClone(view.consumption.thisRun) : null,
      usage: view.usage ? structuredClone(view.usage) : null, usageUnreadable: view.usageUnreadable ?? null, limits: view.limits ? structuredClone(view.limits) : null,
      serviceErrors: structuredClone(view.serviceErrors ?? []), userTools: structuredClone(view.userTools ?? []),
      executionConfig: structuredClone(view.executionConfig), programRuns: structuredClone(view.programRuns ?? []),
      stageTiming: view.stageTiming ? structuredClone(view.stageTiming) : null, busy },
  };
}

/** A GET /tasks row as a Projects card of the original list (UI-01): requests and files come from the lw summary. */
export function projectLightweightSummary(summary: LightweightTaskSummary, workspacePath = ""): LightweightSummary {
  if (!summary || !isLightweightTaskId(summary.taskId)) throw new TypeError("A lightweight task summary has an invalid task id; nothing was listed.");
  const stageId = summary.machine?.kind === "flow_complete" ? null : summary.position?.stageId ?? null;
  return {
    schemaVersion: "autophysicist-research-session-v1", id: summary.taskId, title: summary.title, createdAt: summary.createdAt, updatedAt: summary.updatedAt || summary.createdAt,
    workspacePath, documentCount: summary.fileCount, messageCount: 0, pendingWriteCount: 0, pendingCommandCount: 0, activityCount: 0,
    lwSummary: { schemaVersion: "lightweight-summary-projection-v1", projectionOnly: true, flowLabel: "Lightweight", stateClass: summary.stateClass,
      stateLabel: summary.machine ? lightweightStateLabel(summary.machine) : summary.stateClass, stageId, stageLabel: stageId ? stageLabel(stageId) : null,
      delivered: summary.position?.delivered ?? 0, total: summary.position?.total ?? STAGES.length, requestCount: summary.requestCount, fileCount: summary.fileCount,
      auto: summary.auto, busy: summary.busy, archived: summary.archived, createdDefinitionVersion: summary.createdDefinitionVersion },
  };
}

/** M11a (UI-24, FP-R07): the timer of the program run in flight (the first, when there are several), or null. */
function projectLightweightProgramTiming(session: LightweightSession, nowMs: number): V4RequestTiming | null {
  const run = (session.lwProjection.programRuns ?? []).find(item => item.launchedAt && item.deadlineAt);
  if (!run) return null;
  const startedAt = Date.parse(run.launchedAt!), deadlineAt = Date.parse(run.deadlineAt!);
  if (!Number.isFinite(startedAt) || !Number.isFinite(deadlineAt) || deadlineAt <= startedAt || !Number.isFinite(nowMs) || nowMs < startedAt) return null;
  const originalDeadlineAt = Number.isSafeInteger(run.timeoutMs) && run.timeoutMs > 0 ? startedAt + run.timeoutMs : deadlineAt;
  return { kind: "program_execution", sessionId: session.id, attemptId: run.execId, stageId: run.stageId ?? session.lwProjection.stageId ?? "", startedAt, originalDeadlineAt, deadlineAt,
    requestTimeoutMs: Number.isSafeInteger(run.timeoutMs) ? run.timeoutMs : null,
    elapsedSeconds: Math.floor((nowMs - startedAt) / 1000), remainingSeconds: Math.max(0, Math.ceil((deadlineAt - nowMs) / 1000)), expired: nowMs >= deadlineAt };
}

/** The display runtime of a lightweight session (busy, Auto in this process, selected ChairAI). */
export function lightweightDisplayRuntime(session: LightweightSession): V4WorkspaceRuntime { return structuredClone(session.v4Workspace); }

/**
 * UI-24: the existing request timer from the lightweight call record: shown only while the backend runs the
 * call in this process (timer.running); after a restart (ended: process_stopped) the record is history and
 * nothing counts down. Extensions (+30m/+1h) are already in deadlineAt. M11a: while a program runs, the same timer
 * shows it ("Program run active"; kind program_execution, so +30m/+1h extend the run and Stop ends its process tree).
 */
export function projectLightweightTiming(session: LightweightSession | null, nowMs: number): V4RequestTiming | null {
  const program = session ? projectLightweightProgramTiming(session, nowMs) : null;
  if (program) return program;
  const call = session?.lwProjection.openCall, timer = call?.timer;
  if (!session || !call || !timer || timer.running !== true || timer.ended !== null || timer.callId !== call.callId) return null;
  const startedAt = Date.parse(timer.startedAt), deadlineAt = Date.parse(timer.deadlineAt);
  if (!Number.isFinite(startedAt) || !Number.isFinite(deadlineAt) || deadlineAt <= startedAt || !Number.isFinite(nowMs) || nowMs < startedAt) return null;
  const originalDeadlineAt = Number.isSafeInteger(timer.timeoutMs) && timer.timeoutMs > 0 ? startedAt + timer.timeoutMs : deadlineAt;
  return { sessionId: session.id, attemptId: call.callId, stageId: call.stageId, startedAt, originalDeadlineAt, deadlineAt,
    requestTimeoutMs: Number.isSafeInteger(timer.timeoutMs) ? timer.timeoutMs : null,
    elapsedSeconds: Math.floor((nowMs - startedAt) / 1000), remainingSeconds: Math.max(0, Math.ceil((deadlineAt - nowMs) / 1000)), expired: nowMs >= deadlineAt };
}

/** The Send-adjacent stage total, not the per-request countdown or an amount used for a budget. */
export function projectLightweightStageTiming(session: LightweightSession | null, nowMs: number): { elapsedSeconds: number; incomplete: boolean; title: string } | null {
  const timing = session?.lwProjection.stageTiming;
  if (!timing?.stageId || !Number.isFinite(timing.knownMs) || timing.knownMs < 0
    || (timing.knownMs === 0 && !timing.running && timing.unmeasured === 0)) return null;
  const sampledAt = Date.parse(timing.at);
  const tail = timing.running && Number.isFinite(sampledAt) && Number.isFinite(nowMs) ? Math.max(0, nowMs - sampledAt) : 0;
  return { elapsedSeconds: Math.floor((timing.knownMs + tail) / 1000), incomplete: timing.unmeasured > 0,
    title: `${stageLabel(timing.stageId)}: accumulated active time across this stage's API calls and model tools (including redo history); excludes waits.`
      + (timing.unmeasured > 0 ? ` Known time only; the total is unknown. ${timing.reasons.join("; ")}` : "") };
}
