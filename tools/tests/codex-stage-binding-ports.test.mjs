// Pure neutral metadata fixtures: no instance, service, API, model or scientific content.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { replayCodexStageBinding, validateCodexCaptureOfflineReceipts } from "../lightweight/blind/codexStageBinding.mjs";

const original = { frontend: 5177, backend: 8791, relay: 9806 };
const isolated = { frontend: 5178, backend: 8792, relay: 9807 };
const ports = value => [value.frontend, value.backend, value.relay];
const receipt = value => ({ schemaVersion: "codex-capture-offline-v1", platform: "win32", checkedAt: "2026-10-11T01:00:00.000Z",
  ports: ports(value), listeners: [], instanceProcessIds: [], excludedProcessIds: [1234] });
const guards = value => ({ offlineBefore: receipt(value), offlineAfter: receipt(value) });
const invalid = error => error?.code === "CODEX_STAGE_BINDING_INVALID";

test("offline capture receipts bind explicit default and isolated deployment ports without mutating metadata", () => {
  for (const value of [original, isolated, { frontend: 19000, backend: 18000, relay: 17000 }]) {
    const prepared = { ports: value }, observed = guards(value), before = JSON.stringify({ prepared, observed });
    assert.deepEqual(validateCodexCaptureOfflineReceipts(prepared, observed), ports(value));
    assert.equal(JSON.stringify({ prepared, observed }), before);
  }
  assert.deepEqual(validateCodexCaptureOfflineReceipts({ ports: { relay: 9807, frontend: 5178, backend: 8792 } }, guards(isolated)), ports(isolated),
    "receipt order is service-role order, not object insertion or numeric order");
});

test("a missing, malformed, partial, duplicate or out-of-range deployment port binding cannot qualify", () => {
  for (const value of [undefined, null, [], {}, { ...isolated, frontend: undefined }, { backend: 8792, relay: 9807 },
    { ...isolated, extra: 1234 }, { ...isolated, frontend: "5178" }, { ...isolated, frontend: 5178.5 },
    { ...isolated, frontend: 0 }, { ...isolated, frontend: -1 }, { ...isolated, frontend: 65536 },
    { ...isolated, frontend: NaN }, { ...isolated, frontend: Infinity }, { ...isolated, frontend: isolated.backend }])
    assert.throws(() => validateCodexCaptureOfflineReceipts({ ports: value }, guards(isolated)), invalid);
  assert.throws(() => validateCodexCaptureOfflineReceipts({}, guards(original)), invalid,
    "absence does not silently identify a historical default deployment");
});

test("both offline receipts must cover exactly this deployment rather than default or cross-deployment ports", () => {
  for (const field of ["offlineBefore", "offlineAfter"]) {
    for (const wrong of [ports(original), [5178, 8792, 9810], [8792, 5178, 9807], [5178, 8792], [5178, 8792, 9807, 9810],
      ["5178", 8792, 9807], [5178, 8792, 8792], undefined]) {
      const observed = guards(isolated);
      observed[field].ports = wrong;
      assert.throws(() => validateCodexCaptureOfflineReceipts({ ports: isolated }, observed), invalid);
    }
    const absent = guards(isolated);
    delete absent[field];
    assert.throws(() => validateCodexCaptureOfflineReceipts({ ports: isolated }, absent), invalid);
  }
});

test("dynamic ports preserve the existing offline schema and no-listener/process safeguards", () => {
  for (const field of ["offlineBefore", "offlineAfter"]) {
    for (const changed of [{ schemaVersion: "other" }, { platform: "linux" }, { checkedAt: "not-a-date" },
      { listeners: [5178] }, { instanceProcessIds: [9876] }, { excludedProcessIds: [] }, { excludedProcessIds: [0] },
      { excludedProcessIds: [1234.5] }, { excludedProcessIds: ["1234"] }]) {
      const observed = guards(isolated);
      Object.assign(observed[field], changed);
      assert.throws(() => validateCodexCaptureOfflineReceipts({ ports: isolated }, observed), invalid);
    }
  }
  assert.throws(() => validateCodexCaptureOfflineReceipts({ ports: isolated }), invalid);
});

test("stage replay invokes the same deployment-bound offline guard, with no fixed default receipt comparison", async () => {
  assert.match(replayCodexStageBinding.toString(), /validateCodexCaptureOfflineReceipts\(prepared, guards\)/);
  const source = await readFile(new URL("../lightweight/blind/codexStageBinding.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(source, /equal\(receipt\.ports,\s*\[5177,\s*8791,\s*9806\]\)/);
});
