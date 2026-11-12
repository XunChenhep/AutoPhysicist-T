// Synthetic engineering assurance only: no Native, model, historical task,
// qualification or external network. These imports register the new tool tests
// in the existing blind test layer instead of leaving them standalone.
import assert from "node:assert/strict";
import test from "node:test";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import { ModelChannel } from "../../src/lightweight/service/handoff.js";
import type { ModelConfig } from "../../src/types.js";
import { exists, isPause, newTask, readJson, readMeta, readState } from "./helpers/taskFixture.js";
import type { CallTimer } from "../../src/lightweight/service/handoff.js";

await import(new URL("../../../tools/tests/lightweight/blind-codex-failed-process.test.mjs", import.meta.url).href);
await import(new URL("../../../tools/tests/live-relay-failure.test.mjs", import.meta.url).href);
await import(new URL("../../../tools/tests/lightweight/blind-failure-notification.test.mjs", import.meta.url).href);
const { relayFailureError } = await import(new URL("../../../tools/lightweight/blind/relayFailure.mjs", import.meta.url).href);

const MODEL: ModelConfig = { id: "synthetic-model", label: "Synthetic", provider: "openai-compatible", model: "synthetic-model",
  baseUrl: "https://never-contacted.example.invalid/v1", apiKey: "synthetic-not-a-secret" };

for (const conflict of [false, true]) test(`actual transport/channel/engine: ${conflict ? "terminal conflict" : "failed author"} is unknown, timer failed, never an answer or retry`, async t => {
  const { root } = await newTask(t); let calls = 0;
  const channel = new ModelChannel({ models: [MODEL], callTimeoutMs: 60_000,
    fetch: (async () => { calls++; return new Response(JSON.stringify(relayFailureError(conflict)), { status: 200,
      headers: { "content-type": "application/json" } }); }) as typeof fetch });
  const engine = await LightweightEngine.open(root, { provider: channel.providerFor(root, MODEL.id), modelId: MODEL.id,
    runtime: { technicalRetryDelaysMs: [0, 0, 0] } });
  const paused = await engine.advance();
  assert.ok(isPause(paused.view, "call_outcome_unknown")); assert.equal(calls, 1);
  const state = await readState(root), callId = state.openCall!.callId;
  const meta = await readMeta(root, callId), timer = await readJson<CallTimer>(root, `service/timers/${callId}.json`);
  assert.equal(meta.status, "unknown"); assert.equal(timer.ended, "failed"); assert.ok(timer.endedAt);
  assert.equal(timer.timeoutMs, 60_000); assert.deepEqual(timer.extensions, []);
  assert.ok(Date.parse(timer.endedAt!) < Date.parse(timer.deadlineAt), "the original timer closes without waiting for its deadline");
  assert.equal(await exists(root, `calls/${callId}/answer.txt`), false);
  assert.equal(await exists(root, `calls/${callId}/partial-answer.txt`), false, "the technical envelope is not a partial scientific answer");
  assert.equal(meta.receipt, undefined); assert.deepEqual(state.position.delivered, []);
  assert.ok(isPause((await engine.advance()).view, "call_outcome_unknown")); assert.equal(calls, 1, "Continue cannot resend an unknown outcome");
});
