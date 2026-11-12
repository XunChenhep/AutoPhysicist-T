// Constructed non-research end-to-end assurance. Real owned loopback relay,
// transport, engine and timer; fake metadata only, never a Native/model call.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { promises as fs } from "node:fs";
import net from "node:net";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import { ModelChannel, type CallTimer } from "../../src/lightweight/service/handoff.js";
import type { ModelConfig } from "../../src/types.js";
import { beforeRemoval, callIdsOnDisk, exists, isPause, newTask, readJson, readMeta, readState, tempDirectory } from "./helpers/taskFixture.js";
import { waitFor } from "./helpers/scriptedProvider.js";

const neutral = await import(new URL("../../../tools/tests/lightweight/blind-unknown-failure-notification.test.mjs", import.meta.url).href);
const protocol = await import(new URL("../../../tools/lightweight/blind/relayFailure.mjs", import.meta.url).href);
const projectRoot = fileURLToPath(new URL("../../../", import.meta.url));

async function actualRelay(t: TestContext) {
  const runtime = await tempDirectory(t), reservation = net.createServer();
  reservation.listen(0, "127.0.0.1"); await once(reservation, "listening");
  const port = (reservation.address() as net.AddressInfo).port;
  await new Promise<void>((resolve, reject) => reservation.close(error => error ? reject(error) : resolve()));
  const env = { ...process.env };
  for (const name of Object.keys(env)) if (/^(AP_LIVE_RELAY_|NODE_TEST_CONTEXT)/i.test(name)) delete env[name];
  const child = spawn(process.execPath, ["tools/live-api-relay.mjs", `--runtime=${runtime}`, `--port=${port}`, "--poll-ms=10", "--model=synthetic-model"],
    { cwd: projectRoot, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  let log = ""; child.stdout.on("data", bytes => { log += bytes; }); child.stderr.on("data", bytes => { log += bytes; });
  const closed = once(child, "close"), origin = `http://127.0.0.1:${port}`;
  beforeRemoval(runtime, async () => { if (child.exitCode === null) child.kill(); await closed; });
  await waitFor(async () => {
    if (child.exitCode !== null) assert.fail(`Neutral relay exited: ${log}`);
    return fetch(`${origin}/__status`, { signal: AbortSignal.timeout(1000) }).then(response => response.ok, () => false);
  }, 15_000);
  return { runtime, origin, log: () => log };
}

for (const kind of ["inventory-failed-exit0", "process-passed-channel-rejected"] as const) test(`UNKNOWN ${kind}: actual relay to engine closes the timer without Continue, answer, retry or stage advance`, { timeout: 30_000 }, async t => {
  const relay = await actualRelay(t), { tasksRoot, root } = await newTask(t);
  const model: ModelConfig = { id: "synthetic-model", label: "Synthetic", provider: "openai-compatible", model: "synthetic-model", baseUrl: `${relay.origin}/v1`, apiKey: "synthetic-not-a-secret" };
  let posts = 0;
  const channel = new ModelChannel({ models: [model], callTimeoutMs: 20_000, fetch: (async (...args: Parameters<typeof fetch>) => {
    if (String(args[0]).endsWith("/chat/completions")) posts++;
    return fetch(...args);
  }) as typeof fetch });
  const engine = await LightweightEngine.open(root, { provider: channel.providerFor(root, model.id), modelId: model.id, runtime: { technicalRetryDelaysMs: [0, 0, 0] } });
  await engine.setAuto(true);
  const advancing = engine.advance("auto");
  beforeRemoval(root, async () => { await advancing; });
  let requestName: string | undefined;
  await waitFor(async () => { requestName = (await fs.readdir(path.join(relay.runtime, "inbox"))).find(name => /^req-\d+\.json$/.test(name)); return Boolean(requestName); });
  const artifact = JSON.parse(await fs.readFile(path.join(relay.runtime, "inbox", requestName!), "utf8"));
  const before = await readState(root), callId = before.openCall!.callId;
  assert.equal(channel.isRunning(root, callId), true); assert.equal(before.machine.kind, "executing");
  const f = await neutral.unknownNotificationFixture(t, { relay: relay.runtime, origin: relay.origin, tasksRoot, taskId: path.basename(root), callId,
    stageId: before.position.stageId, model: model.id, relayId: artifact.id, text: artifact.request.messages[0].content });
  if (kind === "process-passed-channel-rejected") {
    f.completion.passed = true; f.completion.cleanupErrors = []; f.completion.inventoryVerification = { failures: 0, events: [] };
    await f.saveProcess(); await f.put(path.join(f.folder, "codex.failure.json"), { schemaVersion: "lightweight-codex-author-audit-v1", label: f.req,
      findingCodes: ["synthetic_channel_unqualified"], answerPublished: false }); await f.refreshRejectionEvidence();
  }
  assert.deepEqual(await f.notify(), { notified: true, code: protocol.RELAY_UNKNOWN_CODE });
  const paused = await advancing;
  assert.ok(isPause(paused.view, "call_outcome_unknown")); assert.equal(posts, 1);
  const state = await readState(root), meta = await readMeta(root, callId), timer = await readJson<CallTimer>(root, `service/timers/${callId}.json`);
  assert.equal(meta.status, "unknown"); assert.equal(meta.receipt, undefined); assert.equal(timer.ended, "failed"); assert.ok(timer.endedAt);
  assert.equal(timer.timeoutMs, 20_000); assert.deepEqual(timer.extensions, []); assert.ok(Date.parse(timer.endedAt!) < Date.parse(timer.deadlineAt));
  assert.equal(channel.isRunning(root, callId), false, "the channel finally removes its in-flight timer immediately on the unknown response");
  assert.equal(f.completion.passed, kind === "process-passed-channel-rejected", "the unknown route never rewrites original process observations");
  assert.deepEqual(state.position.delivered, []); assert.equal(state.position.stageId, before.position.stageId); assert.equal(state.openCall!.callId, callId);
  assert.equal(await exists(root, `calls/${callId}/answer.txt`), false); assert.equal(await exists(root, `calls/${callId}/partial-answer.txt`), false);
  assert.deepEqual(await callIdsOnDisk(root), [callId]); assert.equal(posts, 1, "no user Continue or automatic resend is needed to settle the call");
  const archived = JSON.parse(await fs.readFile(path.join(relay.runtime, "done", protocol.relayFailureName(artifact.id)), "utf8"));
  assert.equal(archived.code, protocol.RELAY_UNKNOWN_CODE); assert.equal(archived.schemaVersion, protocol.RELAY_UNKNOWN_SCHEMA);
  assert.doesNotMatch(JSON.stringify(archived), /SYNTHETIC exact launch input|Synthetic research note/);
  assert.doesNotMatch(relay.log(), /served \(/, "technical closure does not count as an assistant answer");
});
