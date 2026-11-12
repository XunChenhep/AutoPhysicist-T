// The call deadline of the production wiring (implementation plan M8 item 1, blind timeouts; runtime-defaults.md):
// with AP_WORKFLOW_STEP_TIMEOUT_MS set, createLightweightFlow gives every API call that deadline, checked
// with the shared timeout chain (step + 5 min <= AP_REQUEST_TIMEOUT_MS and <= AP_LIVE_RELAY_WAIT_MS); unset,
// the flow definition's callTimeoutMs (30 min) applies. The run-01 chain is 90 < 95 < 100 min. Offline:
// deny-network shim, an injected fetch answers the call, and an injected compiler makes the PDF.
import "../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { LIGHTWEIGHT_FLOW } from "../../src/generated/lightweightFlow.generated.js";
import { lightweightCallTimeoutFromEnv } from "../../src/lightweight/mount.js";
import { flowFor, legacyFixture } from "./helpers/legacyApp.js";
import { FakeCompiler, MODEL, ScriptedFetch } from "./helpers/lightweightHttp.js";

const BLIND_CHAIN = { AP_WORKFLOW_STEP_TIMEOUT_MS: String(90 * 60_000), AP_REQUEST_TIMEOUT_MS: String(95 * 60_000), AP_LIVE_RELAY_WAIT_MS: String(100 * 60_000) };

test("M8 lightweightCallTimeoutFromEnv: unset keeps the definition's deadline; the blind chain gives 90 min; an inconsistent chain is refused", () => {
  assert.equal(lightweightCallTimeoutFromEnv({}), undefined);
  assert.equal(lightweightCallTimeoutFromEnv(BLIND_CHAIN), 90 * 60_000);
  assert.throws(() => lightweightCallTimeoutFromEnv({ ...BLIND_CHAIN, AP_REQUEST_TIMEOUT_MS: String(60 * 60_000) }), /AP_REQUEST_TIMEOUT_MS must be at least/);
  assert.throws(() => lightweightCallTimeoutFromEnv({ ...BLIND_CHAIN, AP_LIVE_RELAY_WAIT_MS: String(92 * 60_000) }), /AP_LIVE_RELAY_WAIT_MS must be at least/);
  assert.throws(() => lightweightCallTimeoutFromEnv({ AP_WORKFLOW_STEP_TIMEOUT_MS: "90min" }), /base-10 integer/);
});

for (const [name, env, expected] of [
  ["the blind chain (90/95/100 min)", BLIND_CHAIN, 90 * 60_000],
  ["no timeout environment", {}, LIGHTWEIGHT_FLOW.runtimeDefaults.callTimeoutMs],
] as const) {
  test(`M8 production wiring with ${name}: the recorded call deadline is ${expected / 60_000} min`, async t => {
    const legacy = await legacyFixture(t);
    const scripted = new ScriptedFetch();
    const flow = flowFor(legacy, { env, models: [MODEL], service: { fetch: scripted.fetch, compiler: new FakeCompiler().compile, serviceLog: () => undefined } });
    t.after(() => flow.dispose());
    const created = await flow.service.create({ modelId: MODEL.id });
    assert.ok(created.ok, JSON.stringify(created));
    const taskId = (created.value as { task: { taskId: string } }).task.taskId;
    await flow.service.advance(taskId, {});
    await flow.service.idle(taskId);
    assert.equal(scripted.count, 1);
    const timers = path.join(legacy.appData, "lightweight", "tasks", taskId, "service", "timers");
    const [file] = await fs.readdir(timers);
    const timer = JSON.parse(await fs.readFile(path.join(timers, file), "utf8")) as { timeoutMs: number; startedAt: string; deadlineAt: string; ended: string };
    assert.equal(timer.timeoutMs, expected);
    assert.equal(Date.parse(timer.deadlineAt) - Date.parse(timer.startedAt), expected);
    assert.equal(timer.ended, "answered");
  });
}
