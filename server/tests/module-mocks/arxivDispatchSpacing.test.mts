/** Synthetic DNS/HTTPS only: node:dns/promises and node:https are mocked, so the live arXiv branch runs with no network.
 *  Requires `node --experimental-test-module-mocks --import tsx --test`; see server/package.json test:arxiv-spacing. */
import assert from "node:assert/strict";
import test, { mock } from "node:test";
import { EventEmitter } from "node:events";
import { Readable } from "node:stream";

const dispatches: number[] = [];
let responseDelayMs = 0;
mock.module("node:dns/promises", { exports: { lookup: async () => [{ address: "151.101.1.195", family: 4 }] } });
mock.module("node:https", { exports: { request: (_url: unknown, _options: unknown, callback: (response: unknown) => void) => {
  const request = new EventEmitter() as EventEmitter & { end(): void };
  request.end = () => {
    dispatches.push(performance.now());
    setTimeout(() => {
      const response = Readable.from([Buffer.from("synthetic arXiv body")]) as Readable & { statusCode: number; headers: Record<string, string> };
      response.statusCode = 200;
      response.headers = { "content-type": "text/plain" };
      callback(response);
    }, responseDelayMs);
  };
  return request;
} } });

// A static import would be hoisted above mock.module and load the real node:https. The dynamic import is load-bearing.
const { ARXIV_MINIMUM_SPACING_MS, BoundedAcquisitionClient, claimArxivDispatchSlot, resetArxivDispatchSpacingForTest } =
  await import("../../src/v4/acquisitionHttp.js");
const query = "https://export.arxiv.org/api/query?id_list=2501.00001&max_results=1";
/** A slot is claimed a few milliseconds before the dispatch it schedules, and Windows timers are coarse, so an
 *  observed gap may undershoot the nominal spacing slightly. The defect this locks out produced a 0 ms gap. */
const TIMER_SLACK_MS = 100;

test.beforeEach(() => { dispatches.length = 0; responseDelayMs = 0; resetArxivDispatchSpacingForTest(); });

test("concurrent live operations dispatch one spacing apart instead of bursting together", async () => {
  const receipts = await Promise.all([new BoundedAcquisitionClient().getArxivSource(query),
    new BoundedAcquisitionClient().getArxivSource(query), new BoundedAcquisitionClient().getArxivSource(query)]);
  assert.deepEqual(receipts.map(receipt => receipt.status), ["ok", "ok", "ok"]);
  assert.deepEqual(receipts.map(receipt => receipt.dispatched), [true, true, true]);
  assert.equal(dispatches.length, 3);
  const gaps = dispatches.slice(1).map((instant, index) => instant - dispatches[index]);
  for (const gap of gaps) assert.ok(gap >= ARXIV_MINIMUM_SPACING_MS - TIMER_SLACK_MS, `dispatch gap ${Math.round(gap)} ms is below the arXiv spacing`);
});

test("a first live request against a free spacing slot is not delayed at all", async () => {
  const started = performance.now();
  const receipt = await new BoundedAcquisitionClient().getArxivSource(query);
  assert.equal(receipt.status, "ok");
  assert.ok(performance.now() - started < 1_000, "the first request must not wait");
});

test("the deliberate spacing wait is not charged to the per-request budget", async () => {
  claimArxivDispatchSlot(performance.now());       // a prior dispatch reserved the current slot
  responseDelayMs = 1_500;
  const client = new BoundedAcquisitionClient({ requestMs: ARXIV_MINIMUM_SPACING_MS + 500 });
  const receipt = await client.getArxivSource(query);
  assert.equal(receipt.status, "ok", receipt.error);
  assert.equal(receipt.dispatched, true);
  assert.equal(client.isExpired(), false);
});

test("cancelling during the spacing wait returns promptly and undispatched, leaving no orphan timer", async () => {
  claimArxivDispatchSlot(performance.now());
  const controller = new AbortController();
  const started = performance.now();
  const pending = new BoundedAcquisitionClient({}, { signal: controller.signal }).getArxivSource(query);
  setTimeout(() => controller.abort(), 100);
  const receipt = await pending;
  assert.equal(receipt.dispatched, false);
  assert.equal(receipt.error, "cancelled");
  assert.equal(dispatches.length, 0);
  assert.ok(performance.now() - started < 1_000, "cancellation must not wait out the spacing");
});

test("a per-request budget shorter than the spacing expires during the wait without dispatching, and leaves operation time", async () => {
  claimArxivDispatchSlot(performance.now());
  const client = new BoundedAcquisitionClient({ requestMs: 1_000, totalMs: 120_000 });
  const receipt = await client.getArxivSource(query);
  assert.equal(receipt.dispatched, false);
  assert.equal(receipt.error, "deadline_exhausted");
  assert.equal(dispatches.length, 0);
  assert.equal(client.isExpired(), false);
});

test("a slot beyond the operation deadline fails closed at once instead of sleeping toward the deadline", async () => {
  // Clamping the wait to the deadline used to sleep out the whole operation and then rely on an expiry check. Timers
  // were measured firing up to 14 ms early against performance.now(), so that check could still read "not expired" and
  // dispatch the request seconds before the slot it had just reserved. A slot past the deadline can never end in a
  // dispatch, so the claim is refused immediately and the remaining budget is not burned.
  claimArxivDispatchSlot(performance.now());
  const client = new BoundedAcquisitionClient({ totalMs: 500 });
  const started = performance.now();
  const receipt = await client.getArxivSource(query);
  const elapsed = performance.now() - started;
  assert.equal(receipt.dispatched, false);
  assert.equal(receipt.error, "deadline_exhausted");
  assert.equal(dispatches.length, 0);
  assert.ok(elapsed < 250, `failing closed must not wait out the operation deadline (took ${Math.round(elapsed)} ms)`);
  assert.ok(ARXIV_MINIMUM_SPACING_MS > 500, "this test only means anything while the spacing exceeds the deadline used here");
});
