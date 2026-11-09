// Machine and UI vocabulary of the lightweight engine. None of these values is asked of,
// shown to, or parsed from the model.
import type { StageId } from "./stages.js";

export const EXECUTING_ACTIVITIES = ["model_call", "awaiting_manual", "tools", "rendering", "committing"] as const;
export type ExecutingActivity = typeof EXECUTING_ACTIVITIES[number];

export const WAITING_USER_REASONS = ["not_started", "between_stages", "stop_boundary", "user_paused", "user_stopped", "linked_run_created"] as const;
export type WaitingUserReason = typeof WAITING_USER_REASONS[number];

/** Charter 7.1: the complete list of technical pause causes. Nothing else may pause a run. */
export const TECHNICAL_PAUSE_CAUSES = [
  "provider_unavailable",
  "call_outcome_unknown",
  "storage_io",
  "incomplete_after_wrapup",
  "context_rejected",
  "local_exception",
  "hard_budget",
  "identity_mismatch",
] as const;
export type TechnicalPauseCause = typeof TECHNICAL_PAUSE_CAUSES[number];

/**
 * Exits per cause (file-handoff.md). Each exit is executable on its own, none is a
 * prerequisite of another, and none depends on a grant or quota.
 */
export const TECHNICAL_PAUSE_EXITS = {
  provider_unavailable: ["retry", "retry_after_config_change", "shrink_materials_and_retry"],
  call_outcome_unknown: ["retry_after_check", "continue_with_limitation_new_call", "import_manual_answer"],
  storage_io: ["retry", "continue_with_limitation"],
  incomplete_after_wrapup: ["retry_wrapup", "register_incomplete_delivery"],
  context_rejected: ["retry", "retry_with_larger_model", "materials_as_paths_and_retry"],
  local_exception: ["retry", "continue_with_limitation"],
  hard_budget: ["adjust_budget"],
  identity_mismatch: ["restart_with_matching_build_and_retry", "refresh_frontend"],
} as const satisfies Record<TechnicalPauseCause, readonly string[]>;
export type PauseExitId = typeof TECHNICAL_PAUSE_EXITS[TechnicalPauseCause][number];

export type MachineState =
  | { kind: "executing"; activity: ExecutingActivity }
  | { kind: "waiting_user"; reason: WaitingUserReason }
  | { kind: "technical_pause"; cause: TechnicalPauseCause; detail: string; saved: string[]; exits: PauseExitId[] }
  | { kind: "flow_complete" };
export type TechnicalPause = Extract<MachineState, { kind: "technical_pause" }>;

/** How the request presents second-level material; changed only by an exit after a rejection. */
export const REQUEST_SHAPES = ["full", "reduced", "paths"] as const;
export type RequestShape = typeof REQUEST_SHAPES[number];

export interface LocalNote { kind: string; text: string; checkId?: string; at: string }

export const CALL_PURPOSES = ["stage", "continuation", "wrapup"] as const;
export type CallPurpose = typeof CALL_PURPOSES[number];
/** Why a request offers no tools and is a wrap-up request (charter 6, 7.1). */
export const WRAP_UP_REASONS = ["rounds_exhausted", "budget_reserve", "incomplete_after_continuations", "retry_wrapup", "local_defect_bound"] as const;
export type WrapUpReason = typeof WRAP_UP_REASONS[number];

/**
 * What the next request of the stage is for. Written with the call pointer before any request file,
 * so a restart prepares the same request again.
 */
export interface CallPlan {
  purpose: CallPurpose;
  /** A continuation continues the answer of this call (the previous segment). */
  continues?: string;
  /** A wrap-up request asked for explicitly; wrap-ups after the rounds or the budget run out are decided when the request is prepared. */
  wrapUpReason?: WrapUpReason;
  /** A resend of a call confirmed not delivered (technical retry) or rejected for length (next shrink level); never counted as a round. */
  resendOf?: { callId: string; reason: "technical_retry" | "shrink"; attempt: number };
  /** Set only for an actual length-rejection resend. Survives transport retries; a new tool follow-up has a fresh plan. */
  releaseReadRetention?: true;
  /** The tool round whose results this request returns. */
  afterToolRound?: string;
  /** A wrap-up that replaces an incomplete answer: the last segment of that answer (its text goes with the request). */
  incompleteAnswerOf?: string;
}

/** run/state.json */
export interface RunState {
  schemaVersion: 1;
  machine: MachineState;
  /**
   * delivered: the stages delivered in this run. inherited (M10a part B, a linked run): the navigator prefix exported from
   * the origin task into inherited/ at creation, never delivered in this run; absent or empty for every other task.
   * inherited followed by delivered is a continuous navigator prefix, and stageId is the first stage after it.
   */
  position: { stageId: StageId | null; delivered: StageId[]; inherited?: StageId[] };
  openCall: { callId: string; stageId: StageId; plan?: CallPlan } | null;
  requestShape: RequestShape;
  /** Local notes carried into the next delivery record. */
  pendingNotes: LocalNote[];
  /** Set only by the storage_io exit continue_with_limitation while task.json is unreadable. */
  identityUnverifiedAccepted: boolean;
  updatedAt: string;
}

export const CALL_STATUSES = ["prepared", "sent", "received", "unknown", "no_response_confirmed", "sent_after_stop"] as const;
export type CallStatus = typeof CALL_STATUSES[number];
export type CallChannel = "api" | "manual";

export interface BuildStamp { definitionVersion: string; definitionContentSha256: string; releaseFingerprint: string }

/** calls/<callId>/meta.json; written before the call is marked sent. */
export interface CallMeta extends BuildStamp {
  schemaVersion: 1;
  callId: string;
  /** Auxiliary technical diagnosis, never part of a scientific answer or delivery chain. */
  technicalRescue?: { attempt: number; blockedCallId: string };
  /** Ordinary scientific replacement reserved by the shared technical ledger; never an auxiliary answer. */
  transportRecovery?: { attempt: number; blockedCallId: string };
  stageId: StageId;
  channel: CallChannel;
  status: CallStatus;
  history: { status: CallStatus; at: string }[];
  model: { id: string };
  /**
   * M11a (charter 8.1): why this model answers the call: author (the model selected for the run, control.json modelId) or
   * reviewer (the reviewer model chosen in the run configuration for a review stage). Absent in records before M11a: author.
   */
  modelRole?: "author" | "reviewer";
  /** api: recorded by the engine; manual: the importer's declaration, marked declared. */
  author: { kind: "api"; declared: false } | { kind: string; declared: true } | null;
  requestShape: RequestShape;
  preparedAt: string;
  /** Build that actually sent a prepared call (a restarted engine may be newer than the preparer). */
  sentWith?: BuildStamp & { at: string };
  /**
   * Written before answer.txt so a restart can finish the receipt without guessing. finishReason is
   * the value the engine judges (the transport maps known provider values onto stop and length);
   * providerFinishReason is the value the provider reported, kept when it differs.
   */
  receipt?: { finishReason: string; providerFinishReason?: string; usage?: ProviderUsage; receivedAt: string; stoppedWhileInFlight?: boolean; transportNote?: string };
  outcomeDetail?: string;
  /**
   * The request never left this engine. It was withheld by a pause or stop, or refused locally
   * before any network request, possibly after the sent mark was written ahead of the hand-over.
   * Such a call is not counted as sent anywhere.
   */
  notSent?: true;
  /** How a call recorded as no_response_confirmed failed: the provider failure kind, or withheld. */
  confirmedFailure?: { kind: ProviderFailure["kind"] | "withheld"; httpStatus?: number; authorNoAnswer?: AuthorNoAnswerEvidence };
  /** Text received before the outcome became unknown (broken or unfinished stream, timeout, stop), saved beside the call; never delivered by itself. */
  partialAnswerPath?: string;
  resolution?: { exit: PauseExitId; at: string };
  /** A prepared call sent through the other channel than the one it was prepared for (provider added or removed across a restart). */
  channelChange?: { from: CallChannel; to: CallChannel; at: string };
  /** Engine core M3: the plan this request was prepared for (absent in M2 records: a stage request). */
  plan?: CallPlan;
  /** Tools offered in this request (empty: none). */
  offeredTools?: string[];
  /** Set when this request is a wrap-up request: it offers no tools and its answer is never a tool round. */
  wrapUp?: WrapUpReason | null;
  /**
   * M12a part B (decision D15): for a budget_reserve wrap-up, the figures its reason sentence gave (budget.ts reserveDetail) when it
   * was prepared. A continuation of its answer gives the same sentence; the figures are never computed again for it (they may have
   * changed since, and a budget raised meanwhile would otherwise leave nothing below the reserve to state).
   */
  wrapUpDetail?: string;
  /**
   * M12a part B (decision D10): when the engine saw this call end, written only with the write that records that end in this process
   * (the answer received, a failure the provider confirmed, an unknown outcome, a stop while in flight). A call whose end was found
   * after a restart, or recorded before M12a, has none: its active time is not known (budget.ts).
   */
  endedAt?: string;
}

export interface ProviderUsage { inputTokens?: number; outputTokens?: number }

export interface ProviderRequest {
  callId: string;
  stageId: StageId;
  model: { id: string };
  requestText: string;
  signal: AbortSignal;
}

/** The provider returns raw text only; every answer reaches the stage through one delivery entry point. */
export interface ProviderAnswer {
  text: string;
  finishReason: string;
  usage?: ProviderUsage;
  /** Set by the transport when it changed what it returns (for example a response cut at the response byte guard). */
  transportNote?: string;
  /** The finish reason exactly as the provider reported it, when finishReason is its normalized form. */
  providerFinishReason?: string;
}

export interface LightweightProvider { send(request: ProviderRequest): Promise<ProviderAnswer> }

/** A trusted cooperative text worker ended without publishing an answer. Processing/usage may have occurred. */
export interface AuthorNoAnswerEvidence {
  schemaVersion: "cooperative-author-no-answer-v1";
  code: "SELECTED_MODEL_AT_CAPACITY" | "TERMINAL_PACKET_INCOMPLETE";
  taskId: string; callId: string; stageId: string; modelId: string;
  requestSha256: string; failureSha256: string; claimSha256: string; workerId: string;
}

/** Shape only: transport and engine must additionally bind every identity to the actual current request. */
export function isAuthorNoAnswerEvidence(value: unknown): value is AuthorNoAnswerEvidence {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>, names = ["schemaVersion", "code", "taskId", "callId", "stageId", "modelId", "requestSha256", "failureSha256", "claimSha256", "workerId"];
  const uuid = "[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}";
  return Object.keys(v).sort().join("|") === names.sort().join("|")
    && v.schemaVersion === "cooperative-author-no-answer-v1" && (v.code === "SELECTED_MODEL_AT_CAPACITY" || v.code === "TERMINAL_PACKET_INCOMPLETE")
    && typeof v.taskId === "string" && new RegExp(`^lw-${uuid}$`).test(v.taskId)
    && typeof v.callId === "string" && new RegExp(`^call-${uuid}$`).test(v.callId)
    && typeof v.stageId === "string" && /^[a-z][a-z0-9_]*$/.test(v.stageId)
    && typeof v.modelId === "string" && v.modelId.length > 0 && v.modelId.length <= 200
    && [v.requestSha256, v.failureSha256, v.claimSha256].every(item => typeof item === "string" && /^[a-f0-9]{64}$/.test(item))
    && typeof v.workerId === "string" && v.workerId.length > 0 && v.workerId.length <= 500;
}

/**
 * Classified provider/author failures (the transport classification in transport.ts):
 * not_sent          confirmed not delivered or not processed (no connection, 429, 503/529 with an
 *                   error body): bounded technical retries, then provider_unavailable;
 * model_unavailable the selected model cannot be used (401/403/404/405/415/422, unrecognized 400,
 *                   configuration): provider_unavailable;
 * context_rejected  a context-length rejection (400/413), or the transport guard refused to send the
 *                   request: the next shrink level, and context_rejected after the last one.
 * author_no_answer  a bound terminal cooperative text worker supplied no accepted answer. Processing,
 *                   reasoning and usage may have occurred. Only a new task's explicit shared recovery
 *                   policy can replay this pure-text contract; it is never classified as not_sent.
 * Anything else thrown after a call is marked sent leaves the outcome unknown; it is never resent.
 */
export class ProviderFailure extends Error {
  /**
   * options.transportGuard: the request body exceeded a transport byte guard; options.localRefusal: the
   * request was refused locally before any network request (guard or configuration), so it never left.
   */
  constructor(readonly kind: "not_sent" | "model_unavailable" | "context_rejected" | "author_no_answer", message: string, readonly httpStatus?: number,
    readonly options: { transportGuard?: boolean; localRefusal?: boolean; authorNoAnswer?: AuthorNoAnswerEvidence } = {}) {
    super(message);
    this.name = "ProviderFailure";
  }
}

/**
 * A call whose outcome is unknown after part of its answer arrived (a broken or unfinished stream, a
 * timeout or a stop while the answer was arriving). The text received so far is kept with the error;
 * the engine saves it beside the call and never delivers it by itself.
 */
export class OutcomeUnknownError extends Error {
  constructor(message: string, readonly receivedText: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "OutcomeUnknownError";
  }
}

export const EVENT_CLASSES = ["technical_condition", "local_defect", "format_or_representation", "user_action"] as const;
export type EventClass = typeof EVENT_CLASSES[number];

/** model: an entry of a tool request written by the model; the others are operations of the user, a driver or the Auto runner. */
export type OperationOrigin = "user" | "driver" | "auto" | "model";

export interface ControlFile {
  schemaVersion: 1;
  request: "none" | "pause" | "stop";
  auto: boolean;
  /** Hard request budget; null means no local hard budget. Usage is never reset. */
  requestLimit: number | null;
  /**
   * M12a part B (charter 9.2; decisions D10-D14): the hard cost budget, in the currency of the declared model prices, and the hard
   * budget of active time in milliseconds; null: none. Like requestLimit, each is checked before every model request (budget.ts) and
   * applies only while its usage is known; usage is never reset.
   */
  costLimit: number | null;
  timeLimitMs: number | null;
  /**
   * M12a review fix batch 2 (findings 9 and 12): the currency the declared prices named when costLimit, and when writingReserveCost,
   * was given (run configuration, exit adjust_budget, a linked run's creation); null: given while no currency was declared (it is
   * then read in the first currency declared), or no value is set. A cost value is applied only while the prices are declared in the
   * currency it is read in (budget.ts costValueCurrency): no amount is ever read in a currency it was not given in. Absent in a
   * record written before them: read as null. schemaVersion stays 1.
   */
  costCurrency?: string | null;
  writingReserveCostCurrency?: string | null;
  /** Model chosen by the user for later calls; null uses the configured model. */
  modelId: string | null;
  /** Stop boundary (charter 9.3): after this stage is delivered the run waits until the user changes it. */
  stopAfterStageId: StageId | null;
  /** Supplementary tool rounds per stage (the same for every stage); set from the runtime default at creation. */
  roundCap: number;
  /**
   * The writing reserve of each budget item (M12a part B, decisions D8 and D9): one total, divided equally among the stages that
   * release it (runtimeDefaults.budget.reserveReleaseStages); while the remaining budget of an item is below the part still kept,
   * requests offer no tools. null: no reserve of that item.
   */
  writingReserveRequests: number | null;
  writingReserveCost: number | null;
  writingReserveTimeMs: number | null;
  updatedAt: string;
}

/**
 * M11a (charter 7, implementation plan M11a item 3): composes the records summary a request of Derivation Review, Computation
 * Review, Evidence Synthesis, the three manuscript stages and Final Report carries, from the task's local records (calls,
 * file provenance, retrieval, program executions). The service passes the generator (recordsSummary.ts) to the engine, so
 * the engine's advance and branch modules never import it (importRules.test.ts); the summary is never a condition for advancing.
 */
export type RecordsSummaryGenerator = (input: { root: string; callId: string; stageId: string; now: string }) => Promise<string>;
