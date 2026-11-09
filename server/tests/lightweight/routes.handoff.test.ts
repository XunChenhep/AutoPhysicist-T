// M5 hand-over over HTTP: the M3 transport wired through the service (injected fetch, no network), the
// request package equal to the bytes sent and free of keys, environment values and the user's e-mail,
// the manual answer bound to its callId only, and the chat turn's three branches.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { callPaths } from "../../src/lightweight/calls.js";
import type { ModelConfig } from "../../src/types.js";
import { ENV_MODEL, LW, MODEL, startHarness, TEST_EMAIL, TEST_ENV_SECRET, TEST_SECRET, type Harness } from "./helpers/lightweightHttp.js";
import { readJson, snapshotChanges, snapshotTask } from "./helpers/taskFixture.js";

const taskRoot = (h: Harness, taskId: string) => path.join(h.appData, "lightweight", "tasks", taskId);

async function allFiles(root: string): Promise<{ path: string; text: string }[]> {
  const found: { path: string; text: string }[] = [];
  for (const entry of await fs.readdir(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const absolute = path.join(entry.parentPath, entry.name);
    found.push({ path: path.relative(root, absolute), text: await fs.readFile(absolute, "utf8") });
  }
  return found;
}

test("FP-G01 the transport runs through the service: the request package equals the bytes sent, with the call's inventory and record", async t => {
  const h = await startHarness(t);
  const taskId = (await h.call("POST", `${LW}/tasks`, { modelId: MODEL.id })).body.task.taskId as string;
  await h.call("POST", `${LW}/tasks/${taskId}/advance`, {});
  await h.service.idle(taskId);
  assert.equal(h.fetch.count, 1);
  const sent = h.fetch.bodies[0];
  assert.equal(sent.url, "https://provider.invalid/v1/chat/completions");
  assert.equal(sent.body.model, MODEL.model);
  assert.equal(h.fetch.headers[0].authorization, `Bearer ${TEST_SECRET}`, "the configured key is used for the call");
  assert.equal("max_tokens" in sent.body, false, "no output token parameter by default");
  const callId = (await readJson<{ callIds: string[] }>(taskRoot(h, taskId), "stages/01-reference_intake/delivery.json")).callIds[0];
  const pkg = await h.call("GET", `${LW}/tasks/${taskId}/requests/${callId}`);
  assert.equal(pkg.status, 200);
  assert.deepEqual(pkg.body.files.map((file: { name: string }) => file.name), ["request.md", "inputs.json", "meta.json"]);
  const request = pkg.body.files[0];
  // The request is the only message sent: nothing is added before or after it.
  assert.deepEqual(sent.body.messages.map(message => message.role), ["user"], "exactly one message, the request");
  assert.deepEqual(Object.keys(sent.body).sort(), ["messages", "model", "stream"], "no other field reaches the provider");
  assert.equal(request.text, sent.body.messages[0].content, "the package's request is exactly what was sent");
  assert.equal(request.sha256, createHash("sha256").update(Buffer.from(sent.body.messages[0].content, "utf8")).digest("hex"));
  const raw = await h.call("GET", `${LW}/tasks/${taskId}/requests/${callId}/request.md`);
  assert.deepEqual(raw.raw, Buffer.from(sent.body.messages[0].content, "utf8"));
  assert.equal(raw.headers.get("x-content-sha256"), request.sha256);
  assert.equal((await h.call("GET", `${LW}/tasks/${taskId}/requests/call-00000000-0000-4000-8000-000000000000`)).status, 404);
  assert.equal((await h.call("GET", `${LW}/tasks/${taskId}/requests/not-a-call`)).status, 404);
  const meta = JSON.parse(pkg.body.files[2].text);
  assert.deepEqual([meta.channel, meta.status, meta.model.id], ["api", "received", MODEL.id]);
});

test("FP-M07 no key, environment value or user e-mail reaches the request package or the request files, even when the provider echoes the key", async t => {
  const h = await startHarness(t);
  h.fetch.script = (_text, number) => number === 1
    ? { content: "", status: 401, body: JSON.stringify({ error: { message: `invalid key ${TEST_SECRET}` } }) }
    : { content: "Delivered after the model change.\n" };
  const taskId = (await h.call("POST", `${LW}/tasks`, { modelId: MODEL.id })).body.task.taskId as string;
  await h.call("POST", `${LW}/tasks/${taskId}/advance`, {});
  await h.service.idle(taskId);
  let view = (await h.call("GET", `${LW}/tasks/${taskId}`)).body;
  assert.equal(view.pause.cause, "provider_unavailable");
  assert.ok(!view.pause.detail.includes(TEST_SECRET), "the echoed key is removed from the pause detail");
  await h.call("POST", `${LW}/tasks/${taskId}/exit`, { exitId: "retry_after_config_change", modelId: ENV_MODEL.id });
  await h.service.idle(taskId);
  view = (await h.call("GET", `${LW}/tasks/${taskId}`)).body;
  assert.deepEqual(view.engine.position.delivered, ["reference_intake"]);
  assert.equal(h.fetch.headers[1].authorization, `Bearer ${TEST_ENV_SECRET}`, "the environment key is used for that model");
  const root = taskRoot(h, taskId);
  for (const file of await allFiles(root)) {
    assert.ok(!file.text.includes(TEST_SECRET), `${file.path} has no key`);
    assert.ok(!file.text.includes(TEST_ENV_SECRET), `${file.path} has no environment value`);
    if (!file.path.startsWith(`service${path.sep}authors`)) assert.ok(!file.text.includes(TEST_EMAIL), `${file.path} has no user e-mail`);
  }
  for (const callId of (await fs.readdir(path.join(root, "calls")))) {
    const pkg = await h.call("GET", `${LW}/tasks/${taskId}/requests/${callId}`);
    const text = JSON.stringify(pkg.body);
    for (const secret of [TEST_SECRET, TEST_ENV_SECRET, TEST_EMAIL]) assert.ok(!text.includes(secret), `package of ${callId}`);
  }
});

test("the local-relay key rule is kept: a loopback model whose id ends in -live needs no key", async t => {
  const relay: ModelConfig = { id: "relay-live", label: "Relay", provider: "openai-compatible", model: "relay-model", baseUrl: "http://127.0.0.1:9/v1" };
  const noKey: ModelConfig = { id: "remote-no-key", label: "No key", provider: "openai-compatible", model: "remote", baseUrl: "https://remote.invalid/v1" };
  const h = await startHarness(t, { models: [relay, noKey] });
  const taskId = (await h.call("POST", `${LW}/tasks`, { modelId: relay.id })).body.task.taskId as string;
  await h.call("POST", `${LW}/tasks/${taskId}/advance`, {});
  await h.service.idle(taskId);
  assert.equal(h.fetch.headers[0].authorization, "Bearer local-human-relay");
  const other = (await h.call("POST", `${LW}/tasks`, { modelId: noKey.id })).body.task.taskId as string;
  await h.call("POST", `${LW}/tasks/${other}/advance`, {});
  await h.service.idle(other);
  const view = (await h.call("GET", `${LW}/tasks/${other}`)).body;
  assert.equal(view.pause.cause, "provider_unavailable", "a remote model without a key is refused before any request");
  assert.equal(h.fetch.count, 1);
});

test("FP-G02 a manual answer binds to its callId only; a wrong, stale or repeated import is rejected and changes nothing", async t => {
  const h = await startHarness(t);
  const taskId = (await h.call("POST", `${LW}/tasks`, {})).body.task.taskId as string;
  await h.call("POST", `${LW}/tasks/${taskId}/advance`, {});
  await h.service.idle(taskId);
  const callId = (await h.call("GET", `${LW}/tasks/${taskId}`)).body.manualWait.callId as string;
  const root = taskRoot(h, taskId);
  const before = await snapshotTask(root);
  const wrong = await h.call("POST", `${LW}/tasks/${taskId}/manual-response`, { callId: "call-00000000-0000-4000-8000-000000000000", text: "wrong call" });
  assert.equal(wrong.status, 409);
  assert.equal(wrong.body.rejection.checkId, "answer-not-for-open-call");
  const missing = await h.call("POST", `${LW}/tasks/${taskId}/manual-response`, { text: "no call id" });
  assert.equal(missing.body.rejection.checkId, "operation-input-invalid");
  assert.deepEqual(snapshotChanges(before, await snapshotTask(root)), ["run/events.jsonl"], "rejections only add their events");
  const accepted = await h.call("POST", `${LW}/tasks/${taskId}/manual-response`, { callId, text: "# Reference Intake\n\nManual answer.\n", declaredAuthorKind: "blind agent" });
  assert.equal(accepted.status, 202);
  await h.service.idle(taskId);
  const meta = await readJson<{ author: unknown; channel: string }>(root, callPaths(callId).meta);
  assert.deepEqual(meta.author, { kind: "blind agent", declared: true });
  assert.equal(await fs.readFile(path.join(root, callPaths(callId).answer), "utf8"), "# Reference Intake\n\nManual answer.\n");
  const repeated = await h.call("POST", `${LW}/tasks/${taskId}/manual-response`, { callId, text: "again" });
  assert.equal(repeated.status, 409);
  assert.equal(repeated.body.rejection.checkId, "answer-not-for-open-call");
  assert.equal(await fs.readFile(path.join(root, callPaths(callId).answer), "utf8"), "# Reference Intake\n\nManual answer.\n", "the saved answer is never replaced");
});

test("chat turns: a command advances, a manual answer given with its callId is imported, and free text only gets an inline hint", async t => {
  const h = await startHarness(t);
  const taskId = (await h.call("POST", `${LW}/tasks`, {})).body.task.taskId as string;
  const root = taskRoot(h, taskId);
  // Free text: nothing is sent, nothing is written, the user goal is unchanged.
  const before = await snapshotTask(root);
  const hint = await h.call("POST", `${LW}/tasks/${taskId}/messages`, { content: "Please also look at the second paper." });
  assert.equal(hint.status, 200);
  assert.equal(hint.body.handled, "hint");
  assert.match(hint.body.hint, /not sent to a model/);
  assert.deepEqual(snapshotChanges(before, await snapshotTask(root)), []);
  // The continue command advances (the manual channel prepares the request).
  const command = await h.call("POST", `${LW}/tasks/${taskId}/workflow/turn`, { content: "continue" });
  assert.equal(command.status, 202);
  await h.service.idle(taskId);
  const callId = (await h.call("GET", `${LW}/tasks/${taskId}`)).body.manualWait.callId as string;
  // Free text while a call waits is still only a hint, and names the waiting call.
  const waitingHint = await h.call("POST", `${LW}/tasks/${taskId}/messages`, { content: "Here is my answer without a call id." });
  assert.equal(waitingHint.body.waitingCallId, callId);
  // A manual answer as JSON with its callId is imported for that call.
  const answer = await h.call("POST", `${LW}/tasks/${taskId}/messages`, { content: JSON.stringify({ callId, text: "# Reference Intake\n\nFrom the chat.\n" }) });
  assert.equal(answer.status, 202);
  await h.service.idle(taskId);
  assert.deepEqual((await h.call("GET", `${LW}/tasks/${taskId}`)).body.engine.position.delivered, ["reference_intake"]);
  // The pause and stop commands.
  assert.deepEqual((await h.call("POST", `${LW}/tasks/${taskId}/messages`, { content: "pause" })).body.engine.machine, { kind: "waiting_user", reason: "user_paused" });
  assert.equal(h.fetch.count, 0);
});
