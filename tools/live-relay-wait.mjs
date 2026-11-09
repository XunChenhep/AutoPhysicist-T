import fs from "node:fs";
import {
  LIVE_RELAY_SOCKET_MARGIN_MS,
  NODE_TIMER_MAX_MS,
} from "../shared/workflow-timeouts.mjs";

export const RELAY_WAIT_POLICY_HEADER = "x-autophysicist-relay-wait-policy";
export const RELAY_WAIT_CEILING_HEADER = "x-autophysicist-relay-wait-ceiling-ms";
export const RELAY_WAIT_EXTENSION_POLICY = "bounded-user-extension-v1";
export const RELAY_WAIT_EXTENSION_MAX_MS = Math.min(
  24 * 60 * 60_000,
  NODE_TIMER_MAX_MS - LIVE_RELAY_SOCKET_MARGIN_MS,
);

/**
 * This ceiling only keeps the explicitly identified local bridge connection
 * available. The application's original request timer, and any user-authorized
 * extension of that timer, still decide when the client disconnects. Nothing in
 * this policy extends an attempt, stage, task, or model-call allowance.
 */
export function resolveLiveRelayWaitPolicy({
  headers,
  remoteAddress,
  originalWaitMs,
  acceptedAtMs = Date.now(),
}) {
  const policy = headers[RELAY_WAIT_POLICY_HEADER];
  const ceiling = headers[RELAY_WAIT_CEILING_HEADER];
  const originalDeadlineAtMs = acceptedAtMs + originalWaitMs;
  if (policy === undefined && ceiling === undefined) {
    return Object.freeze({
      mode: "default_wait",
      acceptedAtMs,
      originalWaitMs,
      originalDeadlineAtMs,
      finalDeadlineAtMs: originalDeadlineAtMs,
      ceilingSource: "configured_relay_wait",
      fixedCap: true,
    });
  }

  const localPeer = remoteAddress === "127.0.0.1"
    || remoteAddress === "::ffff:127.0.0.1"
    || remoteAddress === "::1";
  // Reject partial, duplicate/comma-joined, coerced, or unsupported headers.
  // Never silently fall back to a longer wait after an invalid opt-in.
  const finalDeadlineAtMs = typeof ceiling === "string" && /^\d+$/.test(ceiling)
    ? Number(ceiling)
    : Number.NaN;
  if (!localPeer || policy !== RELAY_WAIT_EXTENSION_POLICY
    || !Number.isSafeInteger(finalDeadlineAtMs)
    || finalDeadlineAtMs <= acceptedAtMs
    || finalDeadlineAtMs > acceptedAtMs + RELAY_WAIT_EXTENSION_MAX_MS) {
    throw new Error(
      "Relay wait extension requires a local peer, the exact bounded-user-extension-v1 policy, "
        + "and one future integer Unix-millisecond ceiling no more than 24 hours away.",
    );
  }

  return Object.freeze({
    mode: "bounded_user_extension",
    policy,
    acceptedAtMs,
    originalWaitMs,
    originalDeadlineAtMs,
    finalDeadlineAtMs,
    maximumWaitMs: RELAY_WAIT_EXTENSION_MAX_MS,
    ceilingSource: RELAY_WAIT_CEILING_HEADER,
    applicationTimerAuthority: "client_disconnect",
    fixedCap: true,
  });
}

/** A socket close must wake even a long poll or a Windows archive retry. */
export function waitForRelayDelay(milliseconds, signal) {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    let timer;
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    signal.addEventListener("abort", finish, { once: true });
    timer = setTimeout(finish, milliseconds);
  });
}

/**
 * Read one stable response without moving/removing it. The fixed deadline is
 * checked before and after every wait, including the file-stability check.
 * Clock/delay injection permits offline tests without a service or model call.
 */
export async function waitForLiveRelayResponseFile({
  responsePath,
  deadlineAtMs,
  pollMs,
  signal,
  nowMs = Date.now,
  delay = waitForRelayDelay,
  readFailure = () => null,
}) {
  const ended = () => signal.aborted ? "aborted" : nowMs() >= deadlineAtMs ? "timeout" : null;
  const pause = (duration) => delay(Math.min(duration, Math.max(0, deadlineAtMs - nowMs())), signal);
  for (;;) {
    const status = ended();
    if (status) return { status };
    const before = readFailure();
    if (before?.conflict && !ended()) return { status: "terminal_conflict" };
    if (fs.existsSync(responsePath)) {
      try {
        await pause(250);
        if (ended()) continue;
        const firstSize = fs.statSync(responsePath).size;
        await pause(250);
        if (ended()) continue;
        const secondSize = fs.statSync(responsePath).size;
        if (firstSize === secondSize && secondSize > 0) {
          const text = fs.readFileSync(responsePath, "utf8");
          const terminal = readFailure();
          if (terminal?.conflict && !ended()) return { status: "terminal_conflict" };
          if (!terminal && !ended()) return { status: "response", text };
        }
      } catch (error) {
        // An operator may replace/remove an unfinished response between polls.
        if (error?.code !== "ENOENT") throw error;
      }
    }
    const failure = readFailure();
    if (failure && !failure.conflict && !ended()) return { status: "author_failed", failure };
    await pause(pollMs);
  }
}
