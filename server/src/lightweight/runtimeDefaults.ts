// Runtime defaults of the lightweight flow. The flow definition is their single source
// (shared/lightweight-flow/definition.json, compiled into the generated module); the rationale of
// each value is in docs/lightweight/runtime-defaults.md. A run may override values through the
// engine options (tests, service configuration); nothing here is a scientific admission threshold.
import { LIGHTWEIGHT_FLOW } from "../generated/lightweightFlow.generated.js";
import type { StageId } from "./stages.js";
import type { RequestShape } from "./types.js";

export interface RuntimeDefaults {
  /** Bounded continuation requests after a truncated or empty answer (not counted as rounds). */
  continuationLimit: number;
  /** Waits before each technical retry of a request confirmed not delivered or not processed. */
  technicalRetryDelaysMs: readonly number[];
  /** Transport timeout of one model call; its outcome is then unknown and it is never resent. */
  callTimeoutMs: number;
  /** Sent as the output token parameter only when configured; null leaves the provider default. */
  maxOutputTokens: number | null;
  /** Supplementary tool rounds per stage, the same for every stage. */
  roundCap: number;
  /** Request shapes tried in order after a context-length rejection; the first is the normal shape. */
  shrinkLadder: readonly RequestShape[];
  /** After a stop, how long an aborted call or tool may still settle before the operation ends. */
  stopGraceMs: number;
  /** Auto Research at task creation. */
  auto: boolean;
  /** Desired submission potential recorded when the user gives none. */
  defaultSubmissionPotential: string;
  /**
   * M11a: program execution (tools/python.ts). timeoutMs: the program time limit and outputBytes: the output limit (standard
   * output and standard error together) of a task whose execution configuration names none (service/execution-config.json).
   */
  python: Readonly<{ timeoutMs: number; outputBytes: number }>;
  /**
   * M12a part B (decision D19; charter 9.2): the budget a new task starts with (control.json; null: none) and the stages that release
   * the writing reserve, in navigator order (budget.ts: each reserve is divided equally among them and the part of a stage is no longer
   * kept once the run reaches it). All budgets are off by default (implementation plan M12a item 2).
   */
  budget: Readonly<{
    requestLimit: number | null; costLimit: number | null; timeLimitMs: number | null;
    writingReserve: Readonly<{ requests: number | null; cost: number | null; timeMs: number | null }>;
    reserveReleaseStages: readonly StageId[];
  }>;
}

const defined = LIGHTWEIGHT_FLOW.runtimeDefaults;

export const RUNTIME_DEFAULTS: Readonly<RuntimeDefaults> = Object.freeze({
  continuationLimit: defined.continuationLimit,
  technicalRetryDelaysMs: Object.freeze([...defined.technicalRetryDelaysMs]),
  callTimeoutMs: defined.callTimeoutMs,
  maxOutputTokens: defined.maxOutputTokens,
  roundCap: defined.roundCap,
  shrinkLadder: Object.freeze([...defined.shrinkLadder] as RequestShape[]),
  stopGraceMs: defined.stopGraceMs,
  auto: defined.auto,
  defaultSubmissionPotential: defined.defaultSubmissionPotential,
  python: Object.freeze({ timeoutMs: defined.python.timeoutMs, outputBytes: defined.python.outputBytes }),
  budget: Object.freeze({
    requestLimit: defined.budget.requestLimit as number | null, costLimit: defined.budget.costLimit as number | null, timeLimitMs: defined.budget.timeLimitMs as number | null,
    writingReserve: Object.freeze({ requests: defined.budget.writingReserve.requests as number | null, cost: defined.budget.writingReserve.cost as number | null,
      timeMs: defined.budget.writingReserve.timeMs as number | null }),
    reserveReleaseStages: Object.freeze([...defined.budget.reserveReleaseStages] as StageId[]),
  }),
});

export function runtimeDefaults(overrides: Partial<RuntimeDefaults> = {}): RuntimeDefaults {
  return { ...RUNTIME_DEFAULTS, ...overrides };
}

// Common texts are filled by commonBlocks.ts fillCommon (M4): a text receives exactly the values it
// names, and a name the engine does not provide is an error, never an empty string.
