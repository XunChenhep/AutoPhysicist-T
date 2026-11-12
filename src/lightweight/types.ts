// Browser-side shapes of the lightweight flow's HTTP answers (docs/lightweight/file-handoff.md sections 21-24).
// They mirror server/src/lightweight (service/tasks.ts, types.ts); the page cannot import those modules
// (they use Node types and a newer library than the page is compiled with), so the constant tables are
// copied here and server/tests/lightweight/projection.test.ts checks them against the server's tables.
// Every value is a local machine or interface word; none is asked of, shown to or parsed from a model.

export const LIGHTWEIGHT_API = "/api/v4/lightweight";
export const LIGHTWEIGHT_FLOW_ID = "autophysicist-lightweight";

export const LIGHTWEIGHT_EXECUTING_ACTIVITIES = ["model_call", "awaiting_manual", "tools", "rendering", "committing"] as const;
export type LightweightExecutingActivity = typeof LIGHTWEIGHT_EXECUTING_ACTIVITIES[number];
export const LIGHTWEIGHT_WAITING_REASONS = ["not_started", "between_stages", "stop_boundary", "user_paused", "user_stopped", "linked_run_created"] as const;
export type LightweightWaitingReason = typeof LIGHTWEIGHT_WAITING_REASONS[number];
/** Charter 7.1: the eight technical pause causes. */
export const LIGHTWEIGHT_PAUSE_CAUSES = ["provider_unavailable", "call_outcome_unknown", "storage_io", "incomplete_after_wrapup", "context_rejected",
  "local_exception", "hard_budget", "identity_mismatch"] as const;
export type LightweightPauseCause = typeof LIGHTWEIGHT_PAUSE_CAUSES[number];
/** Exits per cause (server/src/lightweight/types.ts TECHNICAL_PAUSE_EXITS); none is a prerequisite of another. */
export const LIGHTWEIGHT_PAUSE_EXITS = {
  provider_unavailable: ["retry", "retry_after_config_change", "shrink_materials_and_retry"],
  call_outcome_unknown: ["retry_after_check", "continue_with_limitation_new_call", "import_manual_answer"],
  storage_io: ["retry", "continue_with_limitation"],
  incomplete_after_wrapup: ["retry_wrapup", "register_incomplete_delivery"],
  context_rejected: ["retry", "retry_with_larger_model", "materials_as_paths_and_retry"],
  local_exception: ["retry", "continue_with_limitation"],
  hard_budget: ["adjust_budget"],
  identity_mismatch: ["restart_with_matching_build_and_retry", "refresh_frontend"],
} as const satisfies Record<LightweightPauseCause, readonly string[]>;
export type LightweightPauseExitId = typeof LIGHTWEIGHT_PAUSE_EXITS[LightweightPauseCause][number];
export const LIGHTWEIGHT_FILE_ORIGINS = ["user_provided", "retrieved", "extracted_from_source", "model_written", "program_output"] as const;
export type LightweightFileOrigin = typeof LIGHTWEIGHT_FILE_ORIGINS[number];
export const LIGHTWEIGHT_STATE_CLASSES = ["executing", "waiting_user", "technical_pause", "flow_complete"] as const;
export type LightweightStateClass = typeof LIGHTWEIGHT_STATE_CLASSES[number];

export type LightweightMachine =
  | { kind: "executing"; activity: LightweightExecutingActivity }
  | { kind: "waiting_user"; reason: LightweightWaitingReason }
  | { kind: "technical_pause"; cause: LightweightPauseCause; detail: string; saved: string[]; exits: LightweightPauseExitId[] }
  | { kind: "flow_complete" };

/** GET /tasks: one row per task. */
export interface LightweightTaskSummary {
  taskId: string;
  flowId: string;
  flowLabel: "lightweight";
  title: string;
  archived: boolean;
  createdAt: string;
  updatedAt: string;
  createdDefinitionVersion: string;
  machine: LightweightMachine;
  stateClass: LightweightStateClass;
  position: { stageId: string | null; stageLabel: string | null; delivered: number; total: number };
  auto: boolean;
  busy: boolean;
  requestCount: number;
  fileCount: number;
  /** M10a part B: the task a linked run was created from, and the boundary; null for other tasks (absent from older backends). */
  linkedFrom?: { taskId: string; boundaryStageId: string } | null;
}

export interface LightweightControl {
  request: "none" | "pause" | "stop"; auto: boolean; requestLimit: number | null; modelId: string | null;
  stopAfterStageId: string | null; roundCap: number; writingReserveRequests: number | null; updatedAt: string;
  /** M12a: the cost and time budgets and their writing reserves (absent from older backends). */
  costLimit?: number | null; timeLimitMs?: number | null; writingReserveCost?: number | null; writingReserveTimeMs?: number | null;
}

export interface LightweightCallTimer {
  schemaVersion: 1; callId: string; startedAt: string; deadlineAt: string; timeoutMs: number;
  extensions: { at: string; additionalSeconds: number }[]; endedAt: string | null;
  ended: "answered" | "failed" | "deadline" | "process_stopped" | null;
  /** True only while this backend process runs the call; otherwise the timer is history. */
  running: boolean;
}

export interface LightweightOpenCall {
  callId: string; stageId: string; status: string | null; channel: "api" | "manual" | null;
  preparedAt?: string; sentAt?: string | null; model?: string; timer?: LightweightCallTimer | null;
}

/** Read-only active wall-time union for one stage; distinct from summed task budget accounting. */
export interface LightweightStageActiveTiming {
  schemaVersion: 1; stageId: string | null; at: string; knownMs: number; running: boolean; unmeasured: number; reasons: string[];
}

export interface LightweightRegisteredFile {
  fileId: string; path: string; origin: LightweightFileOrigin; requestedBy: "user" | "model"; originalName: string; mediaType: string;
  bytes: number; sha256: string; addedAt: string; status: "in_use" | "unused"; unusedAt: string | null; note?: string;
}

export interface LightweightPdfView {
  status: "pending" | "available" | "failed" | "unreadable";
  current: { attemptId: string; pdfPath: string } | null;
  attempts: number;
  job: { reason: string; state: "queued" | "compiling" } | null;
  latestError: string | null;
  /** Characters missing from the PDF shown (no glyph in its fonts; M9, batch other-flow), or null. */
  latestWarning?: string | null;
}

/**
 * M13a part A (UI-07; server service/tasks.ts CurrentManuscriptView, tied by a compile-time check in frontend/currentManuscript.test.ts):
 * the current manuscript by the rule the requests use. With none, or when it cannot be determined, the fields that describe it are null,
 * files is empty and note says why ("none yet", "inherited manuscript of <task> is not the current manuscript", "cannot be determined:
 * …"); when it is determined, note is null or says that the edit records could not be read. A file's version is 1 as delivered and one
 * more for each change (null: found missing); changedBy names who changed it last (null: unchanged, or restored by a redo).
 */
export interface LightweightCurrentManuscript {
  stageId: string | null; stageLabel: string | null; deliveredAt: string | null; registeredAs: "manuscript_files" | "stage_body" | null;
  files: Array<{ path: string; version: number | null; changedByUser: boolean; changedBy: "user" | "test-driver" | "external" | null; at: string; terminated: boolean | null }>;
  incomplete: boolean; note: string | null;
}

/** M13a B3 (UI-07; server service/tasks.ts ManuscriptPdfView): the manuscript PDF of a manuscript stage whose delivery registered a manuscript. */
export interface LightweightManuscriptPdf {
  stageId: string;
  status: "pending" | "available" | "failed" | "unreadable";
  current: { attemptId: string; pdfPath: string } | null;
  attempts: number;
  job: { reason: string; state: "queued" | "compiling" } | null;
  latestError: string | null;
  latestWarning: string | null;
  format: "markdown" | "revtex" | "none" | null;
  mainFile: string | null;
  /** The author snapshot version a Markdown manuscript was typeset with and the task's version now (decision D12: no compile by itself). */
  authorSnapshot: { used: number | null; current: number | null; note: string | null };
  /** The route of the source bundle of the shown attempt (no button on the page; decision D29). */
  sourceBundle: string | null;
}

/**
 * M13a part D (UI-26; server service/tasks.ts LocalConclusionView): final/local-conclusion-<n>.md, one file per version. current: the
 * latest version written for the Final Report delivery the task has now; versions: every version, oldest first (earlierDelivery: written
 * for an earlier delivery of the Final Report, null when that is not known now, with a note saying why); pendingReason: why there is no
 * current version, or, with one, that a PDF of the task still compiles so a newer one may follow; unreadable: the index cannot be read.
 */
export interface LightweightLocalConclusion {
  current: { n: number; path: string; generatedAt: string; trigger: string } | null;
  versions: Array<{ n: number; path: string; sha256: string; generatedAt: string; trigger: string; earlierDelivery: boolean | null; note: string | null }>;
  pendingReason: string | null;
  unreadable: string | null;
}

export interface LightweightDelivery {
  stageId: string; number: number; label: string; status: "delivered" | "delivered_incomplete"; deliveredAt: string | null;
  definitionVersion: string | null; releaseFingerprint: string | null; bodyPath: string | null; files: string[]; pdf: LightweightPdfView;
}

export interface LightweightAuthorProfile { id: string; name: string; affiliation: string; address: string; email: string; orcid: string; fund: string }
export interface LightweightAuthorSnapshot { schemaVersion: 1; version: number; savedAt: string; source: "defaults_at_creation" | "user" | "origin_task_at_link"; originTaskId?: string; authors: LightweightAuthorProfile[] }

export interface LightweightServiceError { taskId: string | null; stageId: string | null; label: string; error: string; at: string; recorded: boolean }

/** GET /tasks/:id: the full view of one task. */
export interface LightweightTaskView {
  schemaVersion: 1;
  task: LightweightTaskSummary;
  engine: { taskId: string; machine: LightweightMachine; position: { stageId: string | null; delivered: string[]; inherited?: string[] } | null;
    openCall: { callId: string; stageId: string; status: string | null; channel: "api" | "manual" | null } | null; control: LightweightControl; busy: boolean };
  pause: { cause: LightweightPauseCause; detail: string; saved: string[]; exits: LightweightPauseExitId[] } | null;
  openCall: LightweightOpenCall | null;
  manualWait: { callId: string; stageId: string; requestPackage: string } | null;
  /** Absent from older backends; never reconstructed from request-deadline or startup-scan ends. */
  stageTiming?: LightweightStageActiveTiming;
  runConfig: { roundCap: number; requestLimit: number | null; writingReserveRequests: number | null; modelId: string | null; reviewerModelId: string | null;
    /** M11a review, chunk 5: why service/run-config.json cannot be used (a review call then pauses as storage_io); absent from older backends. */
    reviewerModelUnreadable?: string | null;
    stopAfterStageId: string | null; auto: boolean; autoInThisProcess: boolean;
    /**
     * M12a (UI-10): the cost budget (in the currency of the declared prices), the time budget (active time, ms) and their writing
     * reserves; null: not set. Absent from older backends.
     */
    costLimit?: number | null; timeLimitMs?: number | null; writingReserveCost?: number | null; writingReserveTimeMs?: number | null };
  deliveries: LightweightDelivery[];
  files: LightweightRegisteredFile[];
  authors: LightweightAuthorSnapshot | null;
  executionConfig: { schemaVersion: 1; pythonExecutable: string | null; workingDirectory: string; timeoutMs: number; savedAt: string | null; configured: boolean; detectedPython: string | null };
  userTools: Array<{ operationId: string; at: string; origin: string; tool: string; status: string; summary: string }>;
  /** M11a (UI-24, FP-R07): the program runs in flight in the backend process now (absent from older backends). */
  programRuns?: LightweightProgramRun[];
  serviceErrors: LightweightServiceError[];
  researchState: {
    researchNote: string; revisionRecord: string; userGoal: string; anchor: string | null;
    /** M13a part A (UI-07): the current manuscript as the next request takes it. Absent from older backends. */
    currentManuscript?: LightweightCurrentManuscript;
    /** M13a B3 (UI-07): the manuscript PDF of the current manuscript's stage, or null when there is no current manuscript. Absent from older backends. */
    currentManuscriptPdf?: LightweightManuscriptPdf | null;
  };
  /** M13a part D (UI-26): the local part of the Final Report (final/), its versions and why none is current yet. Absent from older backends. */
  localConclusion?: LightweightLocalConclusion;
  /** M10a (UI-08): once Research Contract is delivered, the paths of its body (and PDF) and of the user goal record. Absent from older backends. */
  rcSideBySide?: LightweightRcSideBySide | null;
  /** M10a (UI-09): whether the stage just delivered can be redone now, a pending redo, and the redos done. Absent from older backends. */
  redo?: LightweightRedoView;
  /** M10a (UI-09): the edit chains of the authoritative files (research note, stage bodies and files). Absent from older backends. */
  edits?: LightweightEditFile[];
  /** M10a part B (UI-13, UI-15): the linked run this task is, or null; an inheritance record that cannot be read gives { unreadable }. */
  linkedRun?: LightweightLinkedRun | { unreadable: string } | null;
  /** M10a part B (UI-13): the saved stage boundaries a linked run or a checkpoint ZIP can start from. */
  boundaries?: LightweightBoundary[];
  /** M10a part B: this run's own account (charter 9.2, 11). */
  consumption?: { thisRun: LightweightConsumption | null };
  /**
   * M12a (UI-10; charter 9.2): the usage of the task and its budget as the engine judges it; null when the call records cannot be
   * listed (usageUnreadable says why). Absent from older backends.
   */
  usage?: LightweightUsage | null;
  usageUnreadable?: string | null;
  /** M12a (UI-10, D23; charter 9.1): the output setting, the transport guards (bytes) and the call deadline in effect; null without a model channel. Absent from older backends. */
  limits?: LightweightChannelLimits | null;
  workspacePath: string;
}

/** M11a: a program run in flight (tools/python.ts): its start, deadline, time limit and extensions; the execution record is at recordPath. */
export interface LightweightProgramRun {
  execId: string; stageId: string | null; requestedBy: "model" | "user"; entrypoint: string; launchedAt: string | null; deadlineAt: string | null; timeoutMs: number;
  extensions: { at: string; additionalSeconds: number }[]; recordPath: string;
}

/** Calls and reported usage of a task (a linked run keeps its own account; linkedRun.consumption has the account before it). */
export interface LightweightConsumption {
  requestsSent: number | null; callRecords: number; inputTokens: number | null; outputTokens: number | null; callsWithoutUsage: number | null;
  historicalUsageUnknown?: boolean;
  /** M12a: the cost at the prices declared (null: not known, unknown.cost says why), the manual calls, the active time; absent before M12a. */
  cost?: number | null; currency?: string | null; manualCalls?: number; elapsedMs?: number | null; unknown?: { cost: string[]; time: string[]; requests?: string[] };
}

/** The budget items (server budget.ts BUDGET_ITEMS; projection.test.ts checks the copy). */
export const LIGHTWEIGHT_BUDGET_ITEMS = ["requests", "cost", "time"] as const;
export type LightweightBudgetItem = typeof LIGHTWEIGHT_BUDGET_ITEMS[number];
/** One budget item as the engine judges it before a request (server budget.ts BudgetItemStatus without its reserve, with remaining). */
export interface LightweightBudgetItemView {
  limit: number | null; used: number | null; knownUsed: number; applies: boolean; reason: string | null; reached: boolean; belowReserve: boolean; remaining: number | null;
}
export interface LightweightReserveView { total: number | null; held: number; items: Array<{ stageId: string; amount: number; released: boolean }> }
/** GET /tasks/:id usage (M12a; server service/tasks.ts usage): what the records give, never an estimate. */
export interface LightweightUsage {
  schemaVersion: 1; at: string; stageId: string | null;
  calls: { records: number; sent: number; notSent: number; byChannel: { api: number; manual: number }; unreadable: string[] };
  tokens: { input: number; output: number; callsWithUsage: number; callsWithoutUsage: number; partial: boolean };
  cost: { amount: number | null; knownAmount: number; currency: string | null; apiCalls: number; manualCalls: number; reasons: string[]; atDeclaredPrices: true; priceProblems: string[] };
  time: { activeMs: number | null; knownMs: number; reasons: string[]; unmeasured: number; manualWaitMs: number; programRuns: { ms: number; runs: number; unmeasured: number } };
  /** null with budgetUnreadable when control.json cannot be read. */
  budget: Record<LightweightBudgetItem, LightweightBudgetItemView> | null;
  reserve: Record<LightweightBudgetItem, LightweightReserveView> | null;
  /**
   * M12a review fix batch 2 (server budget.ts costValueCurrency): the currency the cost budget and the writing reserve of cost are read in,
   * and why one is not applied (read in another currency than the prices are declared in now); null with budgetUnreadable. Absent from older backends.
   */
  costCurrency?: Record<"budget" | "reserve", LightweightCostValueCurrency> | null;
  text: { remainingBudget: string; writingReserve: string } | null;
  reserveDetail: string | null;
  budgetUnreadable: string | null;
}
export interface LightweightCostValueCurrency { given: string | null; readIn: string | null; notApplied: string | null; note: string | null }
/** GET /tasks/:id limits (M12a; charter 9.1): three separate things, none a budget. */
export interface LightweightChannelLimits {
  outputTokens: { sent: boolean; value: number | null; note: string };
  transportGuard: { requestBytes: number; httpJsonBytes: number; responseBytes: number };
  callDeadlineMs: number;
  note?: string;
}
export interface LightweightLimit { kind: string; path: string | null; detail: string }
export interface LightweightBoundary { stageId: string; inherited: boolean; available: boolean; reason: string }
export interface LightweightInheritedStage {
  stageId: string; stageNumber: number; label: string; deliveredInTask: string; deliveredAt: string | null; incomplete: boolean;
  definitionVersion: string | null; releaseFingerprint: string | null; model: string | null; author: string | null;
  paths: { delivery: string | null; body: string | null; researchNote: string | null; issuesAndRevisions: string | null; files: string[]; presentation: string | null };
  localNotes: Array<{ kind: string; text: string }>; status: string;
  pdf?: { status: string; current: { attemptId: string; pdfPath: string } | null; attempts: unknown[] } | null;
}
export interface LightweightLinkAccount {
  origin: LightweightConsumption & { taskId: string; requestLimit: number | null; roundCap: number | null; writingReserveRequests: number | null;
    /** M12a: the origin's cost and time budgets and their writing reserves; absent before M12a. */
    costLimit?: number | null; timeLimitMs?: number | null; writingReserveCost?: number | null; writingReserveTimeMs?: number | null };
  originInherited: LightweightConsumption | null; cumulative: LightweightConsumption;
  /** The linked runs already created from the origin, and what each holds of its hard request budget (M10a review, batch 1). */
  linkedRuns?: Array<{ taskId: string; requestLimit: number | null; requestsSent: number; charged: number;
    /** M12a (D18): what each holds of the origin's cost and time budgets; absent before M12a. */
    costLimit?: number | null; costUsed?: number | null; costCharged?: number | null; timeLimitMs?: number | null; timeUsedMs?: number | null; timeChargedMs?: number | null }>;
}
export interface LightweightNewRunConfig {
  modelId: string | null; requestLimit: number | null; roundCap: number; writingReserveRequests: number | null; stopAfterStageId: string | null; auto: false;
  /** M11a review (chunk 4): the reviewer model of the review stages (null: the author model); absent in records written before it. */
  reviewerModelId?: string | null;
  /** M11a review (chunk 4): the execution configuration the new run starts with (null: none saved, the defaults apply); absent before it. */
  execution?: { pythonExecutable: string | null; workingDirectory: string; timeoutMs: number; outputBytes: number } | null;
  /** M12a (D18): the new run's cost and time budgets and writing reserves, and how the defaults were derived; absent before M12a. */
  costLimit?: number | null; timeLimitMs?: number | null; writingReserveCost?: number | null; writingReserveTimeMs?: number | null; budgetNotes?: string[];
}
export interface LightweightLinkedRun {
  originTaskId: string; boundary: { stageId: string; stageNumber: number; label: string }; createdAt: string; cutoff: string | null; historical: string;
  inheritanceList: string; inheritanceRecord: string; lineage: string; manifest: string; files: number; bytes: number; limits: LightweightLimit[];
  afterBoundary: { stages: string[]; calls: number; files: number; records: string[] }; consumption: LightweightLinkAccount; newRun: LightweightNewRunConfig;
  stages: LightweightInheritedStage[];
}
/** GET /tasks/:id/linked-runs/preview?boundary= (a pure read of the origin). */
export interface LightweightLinkPreview {
  origin: { taskId: string; title: string | null; busy: boolean; machine: LightweightMachine | null };
  boundary: { stageId: string; stageNumber: number; label: string }; cutoff: string | null; inheritedStages: LightweightInheritedStage[]; limits: LightweightLimit[];
  /** M10a review, batch 2: the boundary stage's delivery this preview shows; the creation sends it back (absent from older backends). */
  boundaryDeliveredAt?: string | null;
  afterBoundary: { stages: string[]; calls: number; files: number; records: string[] }; consumption: LightweightLinkAccount; newRun: LightweightNewRunConfig;
  researchNoteAtBoundary: string | null; anchor: string | null; userGoal: string | null; files: number; bytes: number; historical: string; afterCreation: string;
}

export interface LightweightRcSideBySide {
  stageId: string; label: string; deliveredAt: string | null; bodyPath: string | null;
  pdf: { attemptId: string; pdfPath: string } | null; userGoalPath: string; anchorPath: string | null;
}

export interface LightweightRedoDone {
  redoId: string; stageId: string; label: string; requestedAt: string; completedAt: string; deliveredAt: string | null; historyDirectory: string;
  bodyPath: string; pdfPath: string | null; supersededCalls: number;
}

export interface LightweightRedoView {
  available: boolean; stageId: string | null; reason: string;
  pending: { redoId: string; stageId: string; requestedAt: string } | null;
  done: LightweightRedoDone[];
}

export type LightweightEditKind = "original" | "edit" | "external_edit" | "baseline" | "redo_restore";
export interface LightweightEditFile {
  path: string; stageId: string | null; role: "research_note" | "stage_body" | "stage_file";
  versions: Array<{ version: number | null; kind: LightweightEditKind; editor: string | null; at: string; versionPath: string | null; sha256: string | null }>;
  changedByUser: boolean; unregisteredChange: boolean; sha256: string | null;
}

/** One line of run/events.jsonl (file-handoff.md section 9); lines this page does not know keep their fields. */
export interface LightweightEventRecord {
  at: string; kind: string; class: string; checkId?: string; cause?: string; exitId?: string; control?: string; origin?: string;
  stageId?: string | null; detail?: string; scope?: string; observedAt?: string; recordId?: string; source?: string; path?: string;
}
export interface LightweightActivityRecord { at: string; kind: string; stageId?: string | null; detail?: string }
/** GET /tasks/:id/events */
export interface LightweightEvents {
  events: LightweightEventRecord[]; activity: LightweightActivityRecord[]; unreadableLines: number; countsByClass: Record<string, number>;
}
/**
 * One file's part of GET /tasks/:id/events?eventsFrom=&activityFrom= (M6 review): the records of its complete
 * lines from `from` to `to` (a last line without its newline is left for a later read); restarted when the file
 * is now shorter than the count asked for, so the records start at its first line.
 */
export interface LightweightEventsRange { from: number; to: number; unreadableLines: number; restarted: boolean }
/** GET /tasks/:id/events with line counts: only the lines appended since (countsByClass covers the returned events). */
export interface LightweightEventsDelta extends LightweightEvents { range: { events: LightweightEventsRange; activity: LightweightEventsRange } }

export interface LightweightRejection { checkId: string; consequence: string; origin: string; httpStatus: number; message: string; location: string; value: string; acceptable: string }

/** GET /tasks/:id/stages/:stageId (derived presentation JSON; file-handoff.md section 23). */
export interface LightweightStagePresentation {
  schemaVersion: "autophysicist-lightweight-stage-presentation-v1";
  derivedFrom: string[]; notice: string; taskId: string; flowId: string;
  stage: { id: string; number: number; label: string; phase: string };
  primaryArtifact: { identity: string; label: string; kind: "stage_body"; format: "markdown"; path: string; legacyArtifactKinds: string[] | null };
  formats: { markdown: { path: string }; text: { path: string; note: string }; tex: { path: string; attemptId: string } | null;
    pdf: { path: string; attemptId: string } | null; json: { route: string } };
  delivery: { deliveredAt: string; incomplete: boolean; author: unknown; model: { id: string }; definitionVersion: string; releaseFingerprint: string;
    callIds: string[]; stageCallIds: string[]; localNotes: Array<{ kind: string; text: string; at: string }> };
  body: { path: string; text: string | null };
  researchNote: { givenSeparately: boolean; path: string };
  issuesAndRevisions: { givenSeparately: boolean; path: string | null; text: string | null };
  files: Array<{ path: string; name: string; bytes: number | null; sha256: string | null; manuscript: boolean }>;
  pdf: { status: string; current: { attemptId: string; pdfPath: string } | null; attempts: unknown[] };
}

/** GET /tasks/:id/requests/:callId */
export interface LightweightRequestPackage { taskId: string; callId: string; files: Array<{ name: string; path: string; bytes: number; sha256: string; text: string }> }

/** GET /tasks/:id/calls (pure read of calls/<callId>/meta.json and file sizes). */
export interface LightweightCallRecord {
  callId: string; stageId: string | null; purpose: string | null; channel: string | null; status: string | null; model: string | null;
  preparedAt: string | null; sentAt: string | null; finishReason: string | null; usage: { inputTokens?: number; outputTokens?: number } | null;
  requestBytes: number | null; answerBytes: number | null; partialAnswerBytes: number | null; wrapUp: string | null; outcomeDetail: string | null;
  paths: { request: string; inputs: string; meta: string; answer: string | null; partialAnswer: string | null };
  readable: boolean; problem: string | null;
  /** M12a: the received time, the active time the engine saw, the cost at the prices declared now (null: not known, or a manual call), never sent; absent from older backends. */
  receivedAt?: string | null; elapsedMs?: number | null; cost?: number | null; currency?: string | null; notSent?: boolean;
}

/** The body of POST /tasks/:id/release-mismatch (a frontend/backend incompatibility the page saw). */
export interface LightweightReleaseMismatchInput {
  recordId: string; observedAt: string; source: "write_guard" | "handshake"; pageRelease: string; backendRelease: string | null; operation: string | null;
}
