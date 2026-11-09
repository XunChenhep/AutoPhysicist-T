/** Synthetic time only. No network, model, research session or production writes. */
import assert from "node:assert/strict";
import test from "node:test";
import { ARXIV_MINIMUM_SPACING_MS, claimArxivDispatchSlot, resetArxivDispatchSpacingForTest } from "../src/v4/acquisitionHttp.js";

test("the published spacing is the three seconds arXiv asks for", () => {
  assert.equal(ARXIV_MINIMUM_SPACING_MS, 3000);
});

test("the first claim of a fresh process dispatches immediately", () => {
  resetArxivDispatchSpacingForTest();
  assert.equal(claimArxivDispatchSlot(1_000), 1_000);
  resetArxivDispatchSpacingForTest();
  assert.equal(claimArxivDispatchSlot(0), 0);
});

test("a claim inside the window is pushed to exactly the previous slot plus the spacing", () => {
  resetArxivDispatchSpacingForTest();
  const first = claimArxivDispatchSlot(1_000);
  for (const [now, expected] of [[1_000, 4_000], [4_500, 7_000], [6_999, 10_000]] as const) {
    assert.equal(claimArxivDispatchSlot(now), expected);
  }
  assert.equal(first, 1_000);
});

test("two operations that read the same instant before either awaits receive distinct slots one spacing apart", () => {
  resetArxivDispatchSpacingForTest();
  const now = 5_000;
  const slots = [claimArxivDispatchSlot(now), claimArxivDispatchSlot(now), claimArxivDispatchSlot(now)];
  assert.deepEqual(slots, [5_000, 8_000, 11_000]);
  assert.deepEqual(slots.slice(1).map((slot, index) => slot - slots[index]), [3_000, 3_000]);
  assert.equal(new Set(slots).size, slots.length);
});

test("a claim after a long idle dispatches immediately instead of inheriting a stale reservation", () => {
  resetArxivDispatchSpacingForTest();
  claimArxivDispatchSlot(0);
  assert.equal(claimArxivDispatchSlot(1_000_000), 1_000_000);
  assert.equal(claimArxivDispatchSlot(1_000_000), 1_003_000);
});

test("an abandoned reservation only widens the next gap, it never lets a burst through", () => {
  resetArxivDispatchSpacingForTest();
  const dispatched = claimArxivDispatchSlot(0);
  const cancelled = claimArxivDispatchSlot(0);
  const next = claimArxivDispatchSlot(0);
  assert.equal(cancelled - dispatched, 3_000);
  assert.equal(next - dispatched, 6_000);
  assert.ok(next - dispatched >= ARXIV_MINIMUM_SPACING_MS);
});

test("a claim never returns an instant already in the past, so the computed wait is never negative", () => {
  resetArxivDispatchSpacingForTest();
  let previous = -Infinity;
  for (const now of [0, 10, 2_999, 3_000, 3_001, 12_000, 12_000, 12_001, 99_999]) {
    const slot = claimArxivDispatchSlot(now);
    assert.ok(slot >= now, `slot ${slot} precedes now ${now}`);
    assert.ok(previous === -Infinity || slot - previous >= ARXIV_MINIMUM_SPACING_MS, `slot ${slot} follows ${previous} too closely`);
    previous = slot;
  }
});

test("the reset helper restores the fresh-process state so files cannot leak reservations", () => {
  resetArxivDispatchSpacingForTest();
  claimArxivDispatchSlot(10_000);
  claimArxivDispatchSlot(10_000);
  resetArxivDispatchSpacingForTest();
  assert.equal(claimArxivDispatchSlot(5), 5);
});
