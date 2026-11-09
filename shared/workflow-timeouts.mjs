/**
 * Canonical workflow timeout policy shared by the browser, server, and local
 * Codex Live relay. All public values use integer milliseconds.
 *
 * Keep this module free of process/global side effects so consumers can resolve
 * environment- or UI-specific values explicitly and tests can import it safely.
 */

export const TIMEOUT_UNIT = "milliseconds";
export const NODE_TIMER_MAX_MS = 2_147_483_647;
export const WORKFLOW_STEP_TIMEOUT_MIN_MS = 60_000;
export const WORKFLOW_TIMEOUT_SAFETY_MARGIN_MS = 5 * 60_000;
export const LIVE_RELAY_SOCKET_MARGIN_MS = 60_000;

/** Actual v4 API/program work, independently of transport cleanup/socket grace. */
export const OPERATION_TIMEOUT_POLICY_ID = "v4-single-operation-30m-v1";
export const DEFAULT_OPERATION_TIMEOUT_MS = 30 * 60_000;
export const DEFAULT_WORKFLOW_STEP_TIMEOUT_MS = DEFAULT_OPERATION_TIMEOUT_MS;
/** Legacy outer transport envelope; never use it as the v4 operation deadline. */
export const DEFAULT_REQUEST_TIMEOUT_MS =
  DEFAULT_WORKFLOW_STEP_TIMEOUT_MS + WORKFLOW_TIMEOUT_SAFETY_MARGIN_MS;
export const DEFAULT_LIVE_RELAY_WAIT_MS = DEFAULT_REQUEST_TIMEOUT_MS;

export const LIVE_RELAY_WAIT_MAX_MS = NODE_TIMER_MAX_MS - LIVE_RELAY_SOCKET_MARGIN_MS;
export const WORKFLOW_STEP_TIMEOUT_MAX_MS =
  LIVE_RELAY_WAIT_MAX_MS - WORKFLOW_TIMEOUT_SAFETY_MARGIN_MS;

export const WORKFLOW_TIMEOUT_ENV = Object.freeze({
  workflowStep: "AP_WORKFLOW_STEP_TIMEOUT_MS",
  request: "AP_REQUEST_TIMEOUT_MS",
  liveRelayWait: "AP_LIVE_RELAY_WAIT_MS",
});

const DECIMAL_INTEGER = /^\d+$/;

function describeRange(minMs, maxMs) {
  return `${minMs}..${maxMs} ${TIMEOUT_UNIT}`;
}

/**
 * Parse one timeout without accepting JS numeric conveniences such as 6e4,
 * hexadecimal, Infinity, fractional values, or implicit units.
 */
export function parseIntegerMilliseconds(
  value,
  {
    name = "timeout",
    minMs = WORKFLOW_STEP_TIMEOUT_MIN_MS,
    maxMs = NODE_TIMER_MAX_MS,
  } = {},
) {
  let parsed;
  if (typeof value === "number") {
    parsed = value;
  } else if (typeof value === "string" && DECIMAL_INTEGER.test(value.trim())) {
    parsed = Number(value.trim());
  } else {
    throw new Error(
      `${name} must be a base-10 integer in ${TIMEOUT_UNIT} (${describeRange(minMs, maxMs)}); received ${JSON.stringify(value)}`,
    );
  }

  if (!Number.isSafeInteger(parsed) || parsed < minMs || parsed > maxMs) {
    throw new Error(
      `${name} must be a base-10 integer in ${TIMEOUT_UNIT} (${describeRange(minMs, maxMs)}); received ${JSON.stringify(value)}`,
    );
  }
  return parsed;
}

function optionalTimeout(value, options) {
  return value === undefined || value === null
    ? undefined
    : parseIntegerMilliseconds(value, options);
}

/**
 * Resolve and cross-check the three timeout layers.
 *
 * Both outer budgets must outlive a workflow step by at least five minutes.
 * The relay wait maximum also leaves one minute for Node's server socket timer,
 * keeping every timer at or below Node's signed 32-bit timer ceiling.
 */
export function resolveWorkflowTimeoutConfig({
  workflowStepTimeoutMs,
  requestTimeoutMs,
  liveRelayWaitMs,
} = {}) {
  const workflowStepMs = optionalTimeout(workflowStepTimeoutMs, {
    name: WORKFLOW_TIMEOUT_ENV.workflowStep,
    minMs: WORKFLOW_STEP_TIMEOUT_MIN_MS,
    maxMs: WORKFLOW_STEP_TIMEOUT_MAX_MS,
  }) ?? DEFAULT_WORKFLOW_STEP_TIMEOUT_MS;

  const minimumOuterTimeoutMs = workflowStepMs + WORKFLOW_TIMEOUT_SAFETY_MARGIN_MS;
  const requestMs = optionalTimeout(requestTimeoutMs, {
    name: WORKFLOW_TIMEOUT_ENV.request,
    minMs: WORKFLOW_STEP_TIMEOUT_MIN_MS,
    maxMs: NODE_TIMER_MAX_MS,
  }) ?? Math.max(DEFAULT_REQUEST_TIMEOUT_MS, minimumOuterTimeoutMs);
  const liveRelayWaitResolvedMs = optionalTimeout(liveRelayWaitMs, {
    name: WORKFLOW_TIMEOUT_ENV.liveRelayWait,
    minMs: WORKFLOW_STEP_TIMEOUT_MIN_MS,
    maxMs: LIVE_RELAY_WAIT_MAX_MS,
  }) ?? Math.max(DEFAULT_LIVE_RELAY_WAIT_MS, minimumOuterTimeoutMs);

  if (requestMs < minimumOuterTimeoutMs) {
    throw new Error(
      `${WORKFLOW_TIMEOUT_ENV.request} must be at least ${minimumOuterTimeoutMs} ${TIMEOUT_UNIT} `
        + `(${WORKFLOW_TIMEOUT_ENV.workflowStep} plus ${WORKFLOW_TIMEOUT_SAFETY_MARGIN_MS} ${TIMEOUT_UNIT} safety margin); received ${requestMs}`,
    );
  }
  if (liveRelayWaitResolvedMs < minimumOuterTimeoutMs) {
    throw new Error(
      `${WORKFLOW_TIMEOUT_ENV.liveRelayWait} must be at least ${minimumOuterTimeoutMs} ${TIMEOUT_UNIT} `
        + `(${WORKFLOW_TIMEOUT_ENV.workflowStep} plus ${WORKFLOW_TIMEOUT_SAFETY_MARGIN_MS} ${TIMEOUT_UNIT} safety margin); received ${liveRelayWaitResolvedMs}`,
    );
  }

  return Object.freeze({
    unit: TIMEOUT_UNIT,
    workflowStepMs,
    requestMs,
    liveRelayWaitMs: liveRelayWaitResolvedMs,
    safetyMarginMs: WORKFLOW_TIMEOUT_SAFETY_MARGIN_MS,
    liveRelaySocketMarginMs: LIVE_RELAY_SOCKET_MARGIN_MS,
  });
}

/** Resolve the policy from an explicit environment-like object. */
export function resolveWorkflowTimeoutConfigFromEnv(environment = {}, overrides = {}) {
  return resolveWorkflowTimeoutConfig({
    workflowStepTimeoutMs:
      overrides.workflowStepTimeoutMs ?? environment[WORKFLOW_TIMEOUT_ENV.workflowStep],
    requestTimeoutMs:
      overrides.requestTimeoutMs ?? environment[WORKFLOW_TIMEOUT_ENV.request],
    liveRelayWaitMs:
      overrides.liveRelayWaitMs ?? environment[WORKFLOW_TIMEOUT_ENV.liveRelayWait],
  });
}
