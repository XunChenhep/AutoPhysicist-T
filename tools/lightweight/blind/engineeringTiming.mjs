// Engineering-report telemetry only. No I/O, controls or authority checks.
// Durations are inclusive samples: never add parent/child or concurrent totals
// to infer wall time, cost, a deadline, qualification or scientific correctness.
import { types } from "node:util";

export const ENGINEERING_TIMING_SCHEMA = "lightweight-codex-engineering-timing-v1";
export const ENGINEERING_TIMING_UNAVAILABLE = "engineering_timing_unavailable";
export const ENGINEERING_TIMING_MAX_REQUESTS = 5;
export const ENGINEERING_TIMING_MAX_SAMPLES = 10_000;
export const ENGINEERING_TIMING_PHASES = Object.freeze([
  "prepare", "acquire", "predecessor", "begin", "deployment", "snapshot",
  "wait", "firstCall", "finalAudit", "checkpoint", "finish", "release",
  "intake", "admit.claim", "claim", "admit.reserve", "reserve", "admit.launch",
  "watch.start", "launch.total", "watch.close", "admit.publish", "publish",
  "uptake", "audit", "retainFailure", "guards.release.adapter",
  "guards.release.instance", "guards.supervision", "guards.loadRun",
  "guards.profile", "admit.boundary", "admit.deployment", "intake.snapshot",
  "intake.stock", "launch.profile", "launch.stock", "publish.stock", "audit.stock",
  "deployment.stock", "audit.replay",
]);

const PHASES = new Set(ENGINEERING_TIMING_PHASES);
const MAX_NS = BigInt(Number.MAX_SAFE_INTEGER);
// Absolute monotonic timestamps may exceed Number's exact range on a long-lived
// host. Only durations/sums become Numbers; timestamp storage stays bounded.
const MAX_CLOCK_NS = (1n << 128n) - 1n;
const REQUEST = /^req-[0-9]{4,12}$/;
const OWNED = new WeakMap();
const promiseThen = Promise.prototype.then;
const discardClockSettlement = () => {};

function bucket() {
  return {
    samples: 0, resolvedSamples: 0, rejectedSamples: 0, measuredSamples: 0,
    unavailableSamples: 0, sumInclusiveNs: 0n, maxInclusiveNs: 0n,
  };
}

function view(phase, value) {
  return {
    phase, samples: value.samples, resolvedSamples: value.resolvedSamples,
    rejectedSamples: value.rejectedSamples,
    pendingSamples: value.samples - value.resolvedSamples - value.rejectedSamples,
    measuredSamples: value.measuredSamples, unavailableSamples: value.unavailableSamples,
    sumInclusiveMs: value.measuredSamples ? Number(value.sumInclusiveNs) / 1e6 : null,
    maxInclusiveMs: value.measuredSamples ? Number(value.maxInclusiveNs) / 1e6 : null,
  };
}

/**
 * nowNs is a programmatic neutral-test seam, not a CLI/config/permission option.
 * measure is async: awaited values and thrown/rejected values preserve identity;
 * it does not promise to preserve the identity of a callback's Promise object.
 * Only known phase labels, validated request labels and bounded numbers survive.
 */
export function createEngineeringTiming(options = {}) {
  let nowNs, lastClock = null, unavailableEvents = 0;
  let truncated = false, requestsTruncated = false;
  const phases = new Map(), requests = new Map();
  const unavailable = () => {
    unavailableEvents = Math.min(ENGINEERING_TIMING_MAX_SAMPLES, unavailableEvents + 1);
  };
  try {
    const selected = options?.nowNs;
    nowNs = selected === undefined ? () => process.hrtime.bigint() : selected;
    if (typeof nowNs !== "function") { nowNs = null; unavailable(); }
  } catch { nowNs = null; unavailable(); }

  const readClock = () => {
    try {
      const result = nowNs?.();
      if (typeof result !== "bigint") {
        // An async clock is invalid. Consume real Promise rejections without
        // awaiting the clock or reading an untrusted then getter. isPromise
        // also recognizes Promises from other realms; both handlers discard
        // the clock's value/payload and cannot change the protected callback.
        if (types.isPromise(result)) promiseThen.call(result, discardClockSettlement, discardClockSettlement);
        unavailable(); return null;
      }
      if (result < 0n || result > MAX_CLOCK_NS
        || lastClock !== null && result < lastClock) {
        unavailable(); return null;
      }
      lastClock = result;
      return result;
    } catch { unavailable(); return null; }
  };

  const take = (map, phase) => {
    let value = map.get(phase);
    if (!value) { value = bucket(); map.set(phase, value); }
    if (value.samples >= ENGINEERING_TIMING_MAX_SAMPLES) {
      truncated = true; unavailable(); return null;
    }
    value.samples += 1;
    return value;
  };

  const begin = (phase, supplied) => {
    // Do not stringify or enumerate untrusted telemetry values.
    if (typeof phase !== "string" || !PHASES.has(phase)) {
      unavailable(); return null;
    }
    let req;
    try { req = supplied?.req ?? null; }
    catch { unavailable(); return null; }
    if (req !== null && (typeof req !== "string" || !REQUEST.test(req) || !/[1-9]/.test(req))) {
      unavailable(); return null;
    }
    const values = [], global = take(phases, phase);
    if (global) values.push(global);
    if (req !== null) {
      let map = requests.get(req);
      if (!map && requests.size < ENGINEERING_TIMING_MAX_REQUESTS) {
        map = new Map(); requests.set(req, map);
      }
      if (!map) { truncated = true; requestsTruncated = true; unavailable(); }
      else {
        const local = take(map, phase);
        if (local) values.push(local);
      }
    }
    return { values, started: readClock() };
  };

  const end = (ticket, resolved) => {
    if (ticket === null) return;
    const ended = readClock();
    const duration = ticket.started === null || ended === null || ended < ticket.started
      ? null : ended - ticket.started;
    for (const value of ticket.values) {
      if (resolved) value.resolvedSamples += 1;
      else value.rejectedSamples += 1;
      if (duration === null || duration > MAX_NS || value.sumInclusiveNs + duration > MAX_NS) {
        value.unavailableSamples += 1;
        if (duration !== null) { truncated = true; unavailable(); }
      } else {
        value.measuredSamples += 1;
        value.sumInclusiveNs += duration;
        if (duration > value.maxInclusiveNs) value.maxInclusiveNs = duration;
      }
    }
  };

  const measure = async (phase, callback, supplied = {}) => {
    let ticket = null, resolved = false;
    try { ticket = begin(phase, supplied); }
    catch { unavailable(); }
    try {
      const result = await callback();
      resolved = true;
      return result;
    } finally {
      // Telemetry cannot replace the callback's original return/rejection.
      try { end(ticket, resolved); } catch { unavailable(); }
    }
  };

  const phaseViews = map => ENGINEERING_TIMING_PHASES
    .filter(phase => map.has(phase)).map(phase => view(phase, map.get(phase)));
  const snapshot = () => ({
    schemaVersion: ENGINEERING_TIMING_SCHEMA, instrumentationOnly: true,
    usedForDecisions: false, clock: "monotonic-nanoseconds", unit: "milliseconds",
    accounting: "inclusive-samples-no-cross-phase-or-concurrent-wall-total",
    available: unavailableEvents === 0,
    unavailableCodes: unavailableEvents ? [ENGINEERING_TIMING_UNAVAILABLE] : [],
    unavailableEvents, truncated, requestsTruncated,
    bounds: { requestSlots: ENGINEERING_TIMING_MAX_REQUESTS,
      phases: ENGINEERING_TIMING_PHASES.length, samplesPerBucket: ENGINEERING_TIMING_MAX_SAMPLES },
    phases: phaseViews(phases),
    requests: [...requests].map(([req, values]) => ({ req, phases: phaseViews(values) })),
  });
  const collector = Object.freeze({ measure, snapshot });
  OWNED.set(collector, measure);
  return collector;
}


/** Unowned/cloned/spoofed telemetry cannot replace a protected operation. */
export function measureEngineeringTiming(collector, phase, callback, options = {}) {
  const measure = OWNED.get(collector);
  return measure ? measure(phase, callback, options) : callback();
}
