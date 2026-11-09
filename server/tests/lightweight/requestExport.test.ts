// Request package export (implementation plan M4 item 5): exactly the bytes sent, with the input
// inventory and the call record; nothing else (no model key, environment value or author e-mail);
// read-only. Engineering fixtures only: no network, no model call.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { callPaths } from "../../src/lightweight/calls.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import { exportRequestPackage, REQUEST_PACKAGE_FILES, RequestPackageUnavailable } from "../../src/lightweight/requestExport.js";
import { LightweightTransport } from "../../src/lightweight/transport.js";
import type { ModelConfig } from "../../src/types.js";
import { ScriptedProvider, syntheticAnswer } from "./helpers/scriptedProvider.js";
import { ScriptedTools, toolBlock } from "./helpers/scriptedTools.js";
import { callIdsOnDisk, newTask, readBytes, readMeta, readState, snapshotChanges, snapshotTask } from "./helpers/taskFixture.js";

test("a request package is exactly the bytes sent (request.md), the input inventory and the call record, byte for byte; exporting writes nothing", async t => {
  const { root } = await newTask(t);
  const provider = new ScriptedProvider((request, number) => (number === 2 ? { text: toolBlock([{ tool: "list_files" }]), finishReason: "stop" } : syntheticAnswer(request)));
  const engine = await LightweightEngine.open(root, { provider, tools: new ScriptedTools() });
  await engine.advance();
  await engine.advance();
  assert.equal(provider.count, 3, "stage one, a tool round and the delivery of stage two");
  const before = await snapshotTask(root);
  for (const request of provider.requests) {
    const pack = await exportRequestPackage(root, request.callId);
    assert.deepEqual(pack.files.map(file => file.name), [...REQUEST_PACKAGE_FILES], "exactly three files");
    assert.equal(pack.callId, request.callId);
    assert.equal(pack.taskId, root.split(/[\\/]/).at(-1));
    const [sent, inputs, meta] = pack.files;
    assert.ok(sent.bytes.equals(Buffer.from(request.requestText, "utf8")), "request.md is byte for byte what the provider received");
    assert.ok(inputs.bytes.equals(await readBytes(root, callPaths(request.callId).inputs)));
    assert.ok(meta.bytes.equals(await readBytes(root, callPaths(request.callId).meta)));
    for (const file of pack.files) assert.equal(file.sha256, createHash("sha256").update(file.bytes).digest("hex"));
  }
  assert.deepEqual(snapshotChanges(before, await snapshotTask(root)), [], "exporting does not write, send or change anything");
});

test("a manual call waiting for its answer can be exported (the package is what the manual author receives); an unknown or malformed call id has no package", async t => {
  const { root } = await newTask(t);
  const engine = await LightweightEngine.open(root);
  await engine.advance();
  const callId = (await readState(root)).openCall!.callId;
  const pack = await exportRequestPackage(root, callId);
  assert.equal(pack.files[0].bytes.toString("utf8"), await engine.readRequest(callId));
  await assert.rejects(exportRequestPackage(root, "call-00000000-0000-4000-8000-00000000ffff"), (error: unknown) => error instanceof RequestPackageUnavailable && /not on disk/.test(error.message));
  await assert.rejects(exportRequestPackage(root, "../control.json"), RequestPackageUnavailable);
});

test("a package never includes a model key, an environment value or the author's e-mail: they are not written into any call file", async t => {
  const { root } = await newTask(t);
  const secrets = { key: "sk-SYNTHETIC-KEY-7f3a91c0", envKey: "sk-SYNTHETIC-ENV-KEY-55e0aa", email: "author.synthetic@example.org", envValue: "SYNTHETIC-ENV-VALUE-19c2" };
  const env = { ...process.env, AP_TEST_MODEL_KEY: secrets.envKey, AP_TEST_AUTHOR_EMAIL: secrets.email, AP_TEST_OTHER: secrets.envValue };
  const models: ModelConfig[] = [
    { id: "keyed-model", label: "Keyed", provider: "openai-compatible", model: "gpt-test", baseUrl: "https://api.example.test/v1", apiKey: secrets.key, contextWindowTokens: 1_000_000, maxOutputTokens: 384_000 },
    { id: "env-model", label: "Env", provider: "openai-compatible", model: "gpt-test", baseUrl: "https://api.example.test/v1", apiKeyEnv: "AP_TEST_MODEL_KEY", contextWindowTokens: 1_000_000, maxOutputTokens: 384_000 },
  ];
  const headers: string[] = [];
  const fetchImpl = (async (_url: string | URL, init?: RequestInit) => {
    headers.push(JSON.stringify(init?.headers));
    return new Response(JSON.stringify({ choices: [{ message: { content: "Synthetic delivery.\n" }, finish_reason: "stop" }] }), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  const transport = new LightweightTransport({ models, fetch: fetchImpl, env });
  const first = await LightweightEngine.open(root, { provider: transport, modelId: "keyed-model" });
  await first.advance();
  const second = await LightweightEngine.open(root, { provider: transport, modelId: "env-model" });
  await second.advance();
  assert.ok(headers[0].includes(secrets.key) && headers[1].includes(secrets.envKey), "the keys were really used for the calls");
  const ids = await callIdsOnDisk(root);
  assert.equal(ids.length, 2);
  for (const callId of ids) {
    const pack = await exportRequestPackage(root, callId);
    const all = Buffer.concat(pack.files.map(file => file.bytes)).toString("utf8");
    for (const [name, value] of Object.entries(secrets)) assert.ok(!all.includes(value), `${callId}: the package does not contain the ${name}`);
    assert.ok(!/apiKey|Authorization|Bearer/.test(all), `${callId}: no credential field`);
  }
});

test("a provider error body that echoes the key: the key reaches no task file, no pause detail, no later request (to the same or another provider) and no request package; the next request says only how the call ended (M4 review)", async t => {
  const { root } = await newTask(t);
  const keyA = "sk-SYNTHETIC-KEY-A-7f3a91c0deadbeef";
  const keyB = "sk-SYNTHETIC-KEY-B-19c2aa55";
  const envKey = "sk-SYNTHETIC-ENV-KEY-5e0a1b2c";
  const env = { ...process.env, AP_TEST_ECHO_KEY: envKey };
  const models: ModelConfig[] = [
    { id: "vendor-a", label: "A", provider: "openai-compatible", model: "gpt-test", baseUrl: "https://api.vendor-a.test/v1", apiKey: keyA, contextWindowTokens: 1_000_000, maxOutputTokens: 384_000 },
    { id: "vendor-env", label: "Env", provider: "openai-compatible", model: "gpt-test", baseUrl: "https://api.vendor-env.test/v1", apiKeyEnv: "AP_TEST_ECHO_KEY", contextWindowTokens: 1_000_000, maxOutputTokens: 384_000 },
    { id: "vendor-b", label: "B", provider: "openai-compatible", model: "gpt-test", baseUrl: "https://api.vendor-b.test/v1", apiKey: keyB, contextWindowTokens: 1_000_000, maxOutputTokens: 384_000 },
  ];
  const sent: { url: string; body: string }[] = [];
  const fetchImpl = (async (url: string | URL, init?: RequestInit) => {
    sent.push({ url: String(url), body: String(init?.body) });
    const authorization = new Headers(init?.headers).get("authorization") ?? "";
    if (!String(url).includes("vendor-b")) {
      // The provider (or a gateway) echoes the credential it received in its error body.
      return new Response(JSON.stringify({ error: { message: `Invalid API key: ${authorization.replace(/^Bearer /, "")}`, type: "invalid_request_error" } }), { status: 401, headers: { "content-type": "application/json" } });
    }
    return new Response(JSON.stringify({ choices: [{ message: { content: "Synthetic delivery.\n" }, finish_reason: "stop" }] }), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  const transport = new LightweightTransport({ models, fetch: fetchImpl, env });
  for (const [modelId, key] of [["vendor-a", keyA], ["vendor-env", envKey]] as const) {
    const engine = await LightweightEngine.open(root, { provider: transport, modelId });
    const paused = await engine.advance();
    assert.equal(paused.view.machine.kind === "technical_pause" && paused.view.machine.cause, "provider_unavailable");
    assert.ok(paused.view.machine.kind === "technical_pause" && !paused.view.machine.detail.includes(key) && paused.view.machine.detail.includes("[credential removed]"), "the pause detail names no key");
    assert.equal((await engine.executeExit("retry_after_config_change", { modelId: modelId === "vendor-a" ? "vendor-env" : "vendor-b" })).rejection, undefined);
  }
  assert.deepEqual((await readState(root)).position.delivered, ["reference_intake"]);
  assert.deepEqual(sent.map(item => new URL(item.url).hostname), ["api.vendor-a.test", "api.vendor-env.test", "api.vendor-b.test"]);
  for (const [index, item] of sent.entries()) for (const key of [keyA, envKey]) assert.ok(!item.body.includes(key), `request ${index + 1} carries no echoed key`);
  const last = JSON.parse(sent[2].body) as { messages: { content: string }[] };
  assert.match(last.messages[0].content, /## Previous request of this stage\n\nThe request of call call-[0-9a-f-]+ was not processed \(HTTP 401\)\.\n/, "only how the call ended: the failure and its HTTP status");
  const files = await snapshotTask(root);
  for (const [file, base64] of Object.entries(files)) {
    const text = Buffer.from(base64, "base64").toString("utf8");
    for (const key of [keyA, envKey, keyB]) assert.ok(!text.includes(key), `${file} does not contain a key`);
  }
  for (const callId of await callIdsOnDisk(root)) {
    const all = Buffer.concat((await exportRequestPackage(root, callId)).files.map(file => file.bytes)).toString("utf8");
    for (const key of [keyA, envKey, keyB]) assert.ok(!all.includes(key), `${callId}: the package contains no key`);
  }
  const details = await Promise.all((await callIdsOnDisk(root)).map(async callId => (await readMeta(root, callId)).outcomeDetail ?? ""));
  assert.equal(details.filter(detail => detail.includes("Invalid API key: [credential removed]")).length, 2, "the call records keep the provider's message, with the key removed");
});

