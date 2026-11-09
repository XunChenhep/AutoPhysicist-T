export const TIMEOUT_UNIT: "milliseconds";
export const NODE_TIMER_MAX_MS: number;
export const WORKFLOW_STEP_TIMEOUT_MIN_MS: number;
export const WORKFLOW_TIMEOUT_SAFETY_MARGIN_MS: number;
export const LIVE_RELAY_SOCKET_MARGIN_MS: number;
export const OPERATION_TIMEOUT_POLICY_ID: "v4-single-operation-30m-v1";
export const DEFAULT_OPERATION_TIMEOUT_MS: number;
export const DEFAULT_WORKFLOW_STEP_TIMEOUT_MS: number;
export const DEFAULT_REQUEST_TIMEOUT_MS: number;
export const DEFAULT_LIVE_RELAY_WAIT_MS: number;
export const LIVE_RELAY_WAIT_MAX_MS: number;
export const WORKFLOW_STEP_TIMEOUT_MAX_MS: number;

export const WORKFLOW_TIMEOUT_ENV: Readonly<{
  workflowStep: "AP_WORKFLOW_STEP_TIMEOUT_MS";
  request: "AP_REQUEST_TIMEOUT_MS";
  liveRelayWait: "AP_LIVE_RELAY_WAIT_MS";
}>;

export interface TimeoutParseOptions {
  name?: string;
  minMs?: number;
  maxMs?: number;
}

export interface WorkflowTimeoutInputs {
  workflowStepTimeoutMs?: string | number | null;
  requestTimeoutMs?: string | number | null;
  liveRelayWaitMs?: string | number | null;
}

export interface WorkflowTimeoutConfig {
  readonly unit: "milliseconds";
  readonly workflowStepMs: number;
  readonly requestMs: number;
  readonly liveRelayWaitMs: number;
  readonly safetyMarginMs: number;
  readonly liveRelaySocketMarginMs: number;
}

export function parseIntegerMilliseconds(
  value: unknown,
  options?: TimeoutParseOptions,
): number;

export function resolveWorkflowTimeoutConfig(
  inputs?: WorkflowTimeoutInputs,
): WorkflowTimeoutConfig;

export function resolveWorkflowTimeoutConfigFromEnv(
  environment?: Readonly<Record<string, string | undefined>>,
  overrides?: WorkflowTimeoutInputs,
): WorkflowTimeoutConfig;
