// Run state model: four machine states, the stage position and the open call pointer.
// validateRunState only rejects shapes that cannot be a state this engine wrote; it never
// judges scientific content and never requires fields from the model.
import { isStageId, LIGHTWEIGHT_STAGES, type StageId } from "./stages.js";
import {
  CALL_PURPOSES, EXECUTING_ACTIVITIES, REQUEST_SHAPES, TECHNICAL_PAUSE_CAUSES, TECHNICAL_PAUSE_EXITS, WAITING_USER_REASONS, WRAP_UP_REASONS,
  type MachineState, type PauseExitId, type RunState, type TechnicalPause, type TechnicalPauseCause,
} from "./types.js";

export const CALL_ID_PATTERN = /^call-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const STAGE_IDS = LIGHTWEIGHT_STAGES.map(stage => stage.id);

function fail(message: string): never { throw new Error(`Invalid run state: ${message}`); }
const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const isRelativePath = (value: unknown) => typeof value === "string" && value.length > 0 && !value.includes("\\") && !value.startsWith("/")
  && !/^[a-zA-Z]:/.test(value) && value.split("/").every(part => part && part !== "." && part !== "..");

export function isPauseCause(value: unknown): value is TechnicalPauseCause {
  return typeof value === "string" && (TECHNICAL_PAUSE_CAUSES as readonly string[]).includes(value);
}

export function exitsForCause(cause: TechnicalPauseCause): readonly PauseExitId[] { return TECHNICAL_PAUSE_EXITS[cause]; }

export function validateMachine(machine: unknown): asserts machine is MachineState {
  if (!isRecord(machine)) fail("machine must be an object");
  switch (machine.kind) {
    case "executing":
      if (!(EXECUTING_ACTIVITIES as readonly unknown[]).includes(machine.activity)) fail("unknown executing activity");
      return;
    case "waiting_user":
      if (!(WAITING_USER_REASONS as readonly unknown[]).includes(machine.reason)) fail("unknown waiting reason");
      return;
    case "technical_pause": {
      if (!isPauseCause(machine.cause)) fail("unknown technical pause cause");
      if (typeof machine.detail !== "string") fail("pause detail must be text");
      if (!Array.isArray(machine.saved) || !machine.saved.every(isRelativePath)) fail("pause saved[] must list task-relative paths");
      const allowed: readonly string[] = TECHNICAL_PAUSE_EXITS[machine.cause];
      if (!Array.isArray(machine.exits) || machine.exits.length === 0 || machine.exits.some(exit => !allowed.includes(exit as string))
        || new Set(machine.exits).size !== machine.exits.length) fail("pause exits must be a non-empty subset of the exits for its cause");
      return;
    }
    case "flow_complete":
      return;
    default:
      fail("unknown machine state");
  }
}

export function validateRunState(state: unknown): asserts state is RunState {
  if (!isRecord(state) || state.schemaVersion !== 1) fail("schemaVersion must be 1");
  validateMachine(state.machine);
  const position = state.position;
  if (!isRecord(position) || !Array.isArray(position.delivered)) fail("position.delivered must be a list");
  // M10a part B: a linked run's inherited stages come first; inherited followed by delivered is a continuous navigator prefix.
  if (position.inherited !== undefined && !Array.isArray(position.inherited)) fail("position.inherited must be a list when present");
  const inherited = (position.inherited ?? []) as unknown[];
  const delivered = position.delivered as unknown[];
  const prefix = [...inherited, ...delivered];
  if (prefix.length > STAGE_IDS.length || prefix.some((id, index) => id !== STAGE_IDS[index])) fail("inherited and delivered stages must be a continuous navigator prefix");
  const next = STAGE_IDS[prefix.length] ?? null;
  if (position.stageId !== next) fail("the position must be the first undelivered stage");
  const machine = state.machine as MachineState;
  if ((machine.kind === "flow_complete") !== (next === null)) fail("flow_complete exactly when all 25 stages are delivered");
  const openCall = state.openCall;
  if (openCall !== null) {
    if (!isRecord(openCall) || typeof openCall.callId !== "string" || !CALL_ID_PATTERN.test(openCall.callId)) fail("openCall.callId is malformed");
    if (!isStageId(openCall.stageId) || openCall.stageId !== next) fail("openCall must belong to the current stage");
    if (openCall.plan !== undefined) validateCallPlan(openCall.plan);
  }
  if (machine.kind === "executing" && machine.activity === "awaiting_manual" && openCall === null) fail("awaiting_manual needs an open call");
  if (!(REQUEST_SHAPES as readonly unknown[]).includes(state.requestShape)) fail("unknown request shape");
  if (!Array.isArray(state.pendingNotes) || state.pendingNotes.some(note => !isRecord(note) || typeof note.kind !== "string" || typeof note.text !== "string")) fail("pendingNotes must be local notes");
  if (typeof state.identityUnverifiedAccepted !== "boolean") fail("identityUnverifiedAccepted must be boolean");
  if (typeof state.updatedAt !== "string") fail("updatedAt must be text");
}

/** A call plan this engine can have written (state.json openCall.plan, meta.json plan). */
export function validateCallPlan(plan: unknown): void {
  if (!isRecord(plan) || !(CALL_PURPOSES as readonly unknown[]).includes(plan.purpose)) fail("call plan purpose is unknown");
  if (plan.purpose === "continuation" && (typeof plan.continues !== "string" || !CALL_ID_PATTERN.test(plan.continues))) fail("a continuation names the call it continues");
  if (plan.wrapUpReason !== undefined && !(WRAP_UP_REASONS as readonly unknown[]).includes(plan.wrapUpReason)) fail("unknown wrap-up reason");
  if (plan.resendOf !== undefined && (!isRecord(plan.resendOf) || typeof plan.resendOf.callId !== "string" || !["technical_retry", "shrink"].includes(plan.resendOf.reason as string)
    || !Number.isSafeInteger(plan.resendOf.attempt))) fail("resendOf is malformed");
  if (plan.afterToolRound !== undefined && typeof plan.afterToolRound !== "string") fail("afterToolRound must be a call id");
  if (plan.incompleteAnswerOf !== undefined && typeof plan.incompleteAnswerOf !== "string") fail("incompleteAnswerOf must be a call id");
}

/**
 * The run state of a new task: waiting for the user, not started. A linked run (M10a part B) starts after its inherited
 * prefix and waits in linked_run_created (Auto off, nothing sent); the prefix never counts as delivered in this run.
 */
export function initialRunState(now: string, inherited: readonly StageId[] = []): RunState {
  return {
    schemaVersion: 1,
    machine: { kind: "waiting_user", reason: inherited.length ? "linked_run_created" : "not_started" },
    position: { stageId: STAGE_IDS[inherited.length] ?? null, delivered: [], ...(inherited.length ? { inherited: [...inherited] } : {}) },
    openCall: null,
    requestShape: "full",
    pendingNotes: [],
    identityUnverifiedAccepted: false,
    updatedAt: now,
  };
}

/**
 * Builds a pause record; conditional exits are offered only when they can act: shrinking materials
 * after an unrecognized 400, materials as paths when tools are available, and refreshing the page
 * only for a frontend/backend incompatibility (M6), never for a flowId mismatch.
 */
export function technicalPause(cause: TechnicalPauseCause, detail: string, saved: string[],
  options: { httpStatus?: number; toolsAvailable?: boolean; identityScope?: "flow" | "frontend" } = {}): TechnicalPause {
  const exits = exitsForCause(cause).filter(exit => (exit !== "shrink_materials_and_retry" || options.httpStatus === 400)
    && (exit !== "materials_as_paths_and_retry" || options.toolsAvailable === true)
    && (exit !== "refresh_frontend" || options.identityScope === "frontend"));
  return { kind: "technical_pause", cause, detail, saved: [...new Set(saved)], exits: [...exits] };
}

/** The first stage after the inherited prefix (a linked run, M10a part B) and the stages delivered in this run. */
export function nextStageAfter(delivered: readonly StageId[], inherited: readonly StageId[] = []): StageId | null { return STAGE_IDS[inherited.length + delivered.length] ?? null; }

/** The inherited prefix of a run state (empty for a task that is not a linked run). */
export const inheritedStages = (state: Pick<RunState, "position">): StageId[] => [...(state.position.inherited ?? [])];

/** The position with the inherited prefix kept (a linked run) and the given stages delivered in this run. */
export function positionAfter(state: Pick<RunState, "position">, delivered: readonly StageId[]): RunState["position"] {
  const inherited = inheritedStages(state);
  return { stageId: nextStageAfter(delivered, inherited), delivered: [...delivered], ...(inherited.length ? { inherited } : {}) };
}
