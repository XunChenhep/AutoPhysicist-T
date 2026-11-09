import assert from "node:assert/strict";
import test from "node:test";

import {
  DEFAULT_LIVE_RELAY_WAIT_MS,
  DEFAULT_OPERATION_TIMEOUT_MS,
  DEFAULT_REQUEST_TIMEOUT_MS,
  DEFAULT_WORKFLOW_STEP_TIMEOUT_MS,
  LIVE_RELAY_SOCKET_MARGIN_MS,
  LIVE_RELAY_WAIT_MAX_MS,
  NODE_TIMER_MAX_MS,
  OPERATION_TIMEOUT_POLICY_ID,
  WORKFLOW_STEP_TIMEOUT_MAX_MS,
  WORKFLOW_TIMEOUT_ENV,
  WORKFLOW_TIMEOUT_SAFETY_MARGIN_MS,
  parseIntegerMilliseconds,
  resolveWorkflowTimeoutConfig,
  resolveWorkflowTimeoutConfigFromEnv,
} from "../../shared/workflow-timeouts.mjs";

test("default workflow, request, and relay budgets use one policy", () => {
  const config = resolveWorkflowTimeoutConfig();

  assert.equal(config.workflowStepMs, DEFAULT_WORKFLOW_STEP_TIMEOUT_MS);
  assert.equal(config.requestMs, DEFAULT_REQUEST_TIMEOUT_MS);
  assert.equal(config.liveRelayWaitMs, DEFAULT_LIVE_RELAY_WAIT_MS);
  assert.equal(config.requestMs - config.workflowStepMs, WORKFLOW_TIMEOUT_SAFETY_MARGIN_MS);
  assert.equal(config.liveRelayWaitMs - config.workflowStepMs, WORKFLOW_TIMEOUT_SAFETY_MARGIN_MS);
});

test("v4 actual single-operation work is thirty minutes, distinct from outer socket grace", () => {
  assert.equal(OPERATION_TIMEOUT_POLICY_ID, "v4-single-operation-30m-v1");
  assert.equal(DEFAULT_OPERATION_TIMEOUT_MS, 1_800_000);
  assert.equal(DEFAULT_WORKFLOW_STEP_TIMEOUT_MS, DEFAULT_OPERATION_TIMEOUT_MS);
  const outer = resolveWorkflowTimeoutConfigFromEnv({ AP_WORKFLOW_STEP_TIMEOUT_MS: "2400000" });
  assert.equal(outer.requestMs, 2_700_000);
  assert.equal(DEFAULT_OPERATION_TIMEOUT_MS, 1_800_000, "legacy environment knobs cannot grant a v4 operation extension");
});

test("outer defaults grow when the workflow step budget grows", () => {
  const workflowStepMs = 40 * 60_000;
  const config = resolveWorkflowTimeoutConfig({ workflowStepTimeoutMs: workflowStepMs });

  assert.equal(config.workflowStepMs, workflowStepMs);
  assert.equal(config.requestMs, workflowStepMs + WORKFLOW_TIMEOUT_SAFETY_MARGIN_MS);
  assert.equal(config.liveRelayWaitMs, workflowStepMs + WORKFLOW_TIMEOUT_SAFETY_MARGIN_MS);
});

test("explicit outer budgets must retain the safety margin", () => {
  const workflowStepTimeoutMs = 30 * 60_000;
  const unsafeOuterMs = workflowStepTimeoutMs + WORKFLOW_TIMEOUT_SAFETY_MARGIN_MS - 1;

  assert.throws(
    () => resolveWorkflowTimeoutConfig({ workflowStepTimeoutMs, requestTimeoutMs: unsafeOuterMs }),
    new RegExp(WORKFLOW_TIMEOUT_ENV.request),
  );
  assert.throws(
    () => resolveWorkflowTimeoutConfig({ workflowStepTimeoutMs, liveRelayWaitMs: unsafeOuterMs }),
    new RegExp(WORKFLOW_TIMEOUT_ENV.liveRelayWait),
  );
});

test("environment values are parsed as integer milliseconds", () => {
  const config = resolveWorkflowTimeoutConfigFromEnv({
    AP_WORKFLOW_STEP_TIMEOUT_MS: "120000",
    AP_REQUEST_TIMEOUT_MS: "500000",
    AP_LIVE_RELAY_WAIT_MS: "600000",
  });

  assert.equal(config.workflowStepMs, 120_000);
  assert.equal(config.requestMs, 500_000);
  assert.equal(config.liveRelayWaitMs, 600_000);
});

test("relay CLI-style override takes precedence over its environment value", () => {
  const config = resolveWorkflowTimeoutConfigFromEnv(
    { AP_LIVE_RELAY_WAIT_MS: "2200000" },
    { liveRelayWaitMs: "2300000" },
  );
  assert.equal(config.liveRelayWaitMs, 2_300_000);
});

test("parser rejects implicit units and JavaScript numeric shorthand", () => {
  for (const invalid of ["", "60s", "6e4", "0xea60", "60000.5", "-60000", Infinity, 60_000.5]) {
    assert.throws(
      () => parseIntegerMilliseconds(invalid),
      /base-10 integer in milliseconds/,
      String(invalid),
    );
  }
});

test("Node timer ceiling and relay socket margin cannot overflow", () => {
  const config = resolveWorkflowTimeoutConfig({
    workflowStepTimeoutMs: WORKFLOW_STEP_TIMEOUT_MAX_MS,
    requestTimeoutMs: NODE_TIMER_MAX_MS,
    liveRelayWaitMs: LIVE_RELAY_WAIT_MAX_MS,
  });

  assert.equal(
    config.liveRelayWaitMs + LIVE_RELAY_SOCKET_MARGIN_MS,
    NODE_TIMER_MAX_MS,
  );
  assert.throws(
    () => resolveWorkflowTimeoutConfig({ workflowStepTimeoutMs: WORKFLOW_STEP_TIMEOUT_MAX_MS + 1 }),
    /base-10 integer in milliseconds/,
  );
  assert.throws(
    () => resolveWorkflowTimeoutConfig({ liveRelayWaitMs: LIVE_RELAY_WAIT_MAX_MS + 1 }),
    /base-10 integer in milliseconds/,
  );
});
