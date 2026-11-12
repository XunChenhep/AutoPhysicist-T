import assert from "node:assert/strict";
import test from "node:test";
import { OpenAICompatibleAdapter } from "../src/adapters/openaiCompatible.js";
import type { ModelConfig } from "../src/types.js";

const model: ModelConfig = {
  id: "transport-budget-fixture",
  label: "Offline transport fixture",
  provider: "openai-compatible",
  model: "fixture",
  baseUrl: "https://api.z.ai/v1",
  apiKey: "offline-test-key",
  contextWindowTokens: 128_000,
  maxOutputTokens: 16_000,
};

const completion = (): Response => Response.json({ choices: [{ message: { content: "accepted" }, finish_reason: "stop" }] });

test("permanent provider failures are not repeated even when role fallback is available", async (t) => {
  for (const status of [400, 401, 403, 404, 413, 422]) {
    await t.test(`HTTP ${status}`, async (subtest) => {
      let calls = 0;
      subtest.mock.method(globalThis, "fetch", async () => {
        calls += 1;
        return new Response("Permanent request rejection", { status });
      });
      await assert.rejects(new OpenAICompatibleAdapter().complete(model, [{ role: "system", content: "Offline input" }]), new RegExp(`HTTP ${status}`));
      assert.equal(calls, 1, "a role-compatible model must not multiply permanent provider failures");
    });
  }
});

test("a transient failure gets one retry and cannot fall through to another role-retry pair", async (t) => {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls += 1;
    return new Response("Temporary service outage", { status: 503 });
  });
  await assert.rejects(new OpenAICompatibleAdapter().complete(model, [{ role: "system", content: "Offline input" }]), /HTTP 503/);
  assert.equal(calls, 2);
});

test("authentication denial cannot become a role retry because of words in the error body", async (t) => {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls += 1;
    return new Response("Authentication role is invalid", { status: 401 });
  });
  await assert.rejects(new OpenAICompatibleAdapter().complete(model, [{ role: "system", content: "Offline input" }]), /HTTP 401/);
  assert.equal(calls, 1);
});

test("an explicit unsupported message role receives the provider compatibility correction once", async (t) => {
  const roles: string[] = [];
  t.mock.method(globalThis, "fetch", async (_url: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { messages: Array<{ role: string }> };
    roles.push(body.messages[0]!.role);
    return roles.length === 1
      ? new Response("Unsupported message role", { status: 400 })
      : completion();
  });
  assert.equal(await new OpenAICompatibleAdapter().complete(model, [{ role: "system", content: "Offline input" }]), "accepted");
  assert.deepEqual(roles, ["system", "user"]);
});

test("a failed role correction has no independent retry budget", async (t) => {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls += 1;
    return calls === 1
      ? new Response("Unsupported message role", { status: 400 })
      : new Response("Temporary service outage", { status: 503 });
  });
  await assert.rejects(new OpenAICompatibleAdapter().complete(model, [{ role: "system", content: "Offline input" }]), /HTTP 503/);
  assert.equal(calls, 2);
});

test("role compatibility also handles an explicit role error in an HTTP 200 error payload", async (t) => {
  const roles: string[] = [];
  t.mock.method(globalThis, "fetch", async (_url: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { messages: Array<{ role: string }> };
    roles.push(body.messages[0]!.role);
    return roles.length === 1
      ? Response.json({ error: { message: "Unsupported message role" } })
      : completion();
  });
  assert.equal(await new OpenAICompatibleAdapter().complete(model, [{ role: "system", content: "Offline input" }]), "accepted");
  assert.deepEqual(roles, ["system", "user"]);
});

test("empty-response role compatibility shares its retry allowance with transport recovery", async (t) => {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls += 1;
    return calls === 1
      ? Response.json({ choices: [{ message: { content: "" }, finish_reason: "stop" }] })
      : new Response("Temporary service outage", { status: 503 });
  });
  await assert.rejects(new OpenAICompatibleAdapter().complete(model, [{ role: "system", content: "Offline input" }]), /HTTP 503/);
  assert.equal(calls, 2);
});
