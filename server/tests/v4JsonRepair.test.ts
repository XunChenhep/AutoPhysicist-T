import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { V4Controller } from "../src/v4/controller.js";
import { mockStageSuccess } from "../src/v4/mockProvider.js";
import { V4SessionStore } from "../src/v4/sessionStore.js";
import type { V4Provider, V4ProviderRequest } from "../src/v4/types.js";

// Real controller and durable store; no live API, scientific execution, or
// production workspace. Rejected transport bytes remain strings in the journal.
const responseSha = (raw: string) => createHash("sha256").update(raw, "utf8").digest("hex");
const finiteContent = () => ({
  measurements: { tiny: 1e-300, subnormal: 5e-324, large: 1e308, negative: -1e308, zero: 0 },
  vector: [1e-100, -1e-100, 0.125],
  literal: "1e400 is a quoted scientific expression, not a parsed number.",
  simulation: true,
});

function validResponse(request: V4ProviderRequest): string {
  const result = mockStageSuccess(request);
  result.artifacts[0].content = finiteContent();
  return JSON.stringify(result);
}

const invalidCases: Array<{ name: string; issue: RegExp; raw(request: V4ProviderRequest): string }> = [
  {
    name: "positive 1e400 overflow",
    issue: /non-finite JSON number/,
    raw(request) {
      const result = mockStageSuccess(request);
      result.artifacts[0].content = { measuredValue: "OVERFLOW_NUMBER" };
      return JSON.stringify(result).replace('"OVERFLOW_NUMBER"', "1e400");
    },
  },
  {
    name: "negative -1e400 inside nested arrays",
    issue: /non-finite JSON number/,
    raw(request) {
      const result = mockStageSuccess(request);
      result.artifacts[0].content = { groups: [{ samples: [1, ["OVERFLOW_NUMBER", 2]] }] };
      return JSON.stringify(result).replace('"OVERFLOW_NUMBER"', "-1e400");
    },
  },
  {
    name: "JSON deeper than the declared 64-level envelope",
    issue: /nesting limit of 64/,
    raw(request) {
      const result = mockStageSuccess(request);
      let nested: unknown = "exact deep leaf";
      for (let depth = 0; depth < 70; depth++) nested = [nested];
      result.artifacts[0].content = { nested };
      return JSON.stringify(result);
    },
  },
];

async function fixture(t: TestContext, provider: V4Provider) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-v4-json-repair-"));
  const controllers: V4Controller[] = [];
  const controller = () => {
    const instance = new V4Controller({ store: new V4SessionStore(root), provider });
    controllers.push(instance);
    return instance;
  };
  t.after(async () => {
    controllers.forEach(instance => instance.dispose());
    const resolved = path.resolve(root);
    const relative = path.relative(path.resolve(os.tmpdir()), resolved);
    assert.ok(relative && !relative.startsWith("..") && !path.isAbsolute(relative));
    assert.equal(path.dirname(relative), ".");
    assert.ok(path.basename(resolved).startsWith("autophysicist-v4-json-repair-"));
    for (let attempt = 0; attempt < 3; attempt++) {
      try { await fs.rm(resolved, { recursive: true, force: true, maxRetries: 0 }); return; }
      catch (error) {
        if (!["EBUSY", "EPERM", "ENOTEMPTY"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
        if (attempt === 2) { t.diagnostic(`Locked isolated fixture retained: ${resolved}`); return; }
        await new Promise(resolve => setTimeout(resolve, 50));
      }
    }
  });
  return { root, controller, read: (id: string) => new V4SessionStore(root).read(id) };
}

for (const example of invalidCases) {
  test(`v4 JSON repair: ${example.name} becomes one format repair and survives explicit restart/recovery`, async t => {
    const requests: Array<{ kind: string; modelId: string; fingerprint: string }> = [];
    const responses: string[] = [];
    const provider: V4Provider = {
      mode: "simulation",
      async complete(request) {
        requests.push({ kind: request.kind, modelId: request.modelId, fingerprint: request.inputFingerprint });
        const raw = requests.length === 1 ? example.raw(request) : validResponse(request);
        responses.push(raw);
        return raw;
      },
    };
    const f = await fixture(t, provider);
    const engine = f.controller();
    const initial = await engine.create({ seed: { simulation: true, purpose: "JSON transport boundary" }, limits: { retryBackoffMs: 0 } });
    const rejected = await engine.command(initial.id, { requestId: "initial-author", action: "continue", modelId: "mock-first" });
    assert.equal(requests.length, 1);
    assert.equal(rejected.totalRequests, 1);
    assert.equal(rejected.stageId, "reference_intake");
    assert.equal(rejected.nextCallKind, "format_repair");
    assert.equal(rejected.activeAttemptId, null, "bad JSON must not remain an unfinalizable recorded response");
    assert.equal(rejected.activeCommandKey, null);
    assert.equal(rejected.terminal, null);
    assert.equal(rejected.attempts[0].status, "rejected");
    assert.equal(rejected.attempts[0].response, responses[0]);
    assert.equal(rejected.attempts[0].responseSha256, responseSha(responses[0]));
    assert.match(rejected.repairIssues.join("\n"), example.issue);
    assert.deepEqual(rejected.artifacts, initial.artifacts, "neither Infinity nor deep content is promoted or rewritten");
    assert.deepEqual(await f.read(initial.id), rejected, "the actual journal remains fully readable");
    engine.dispose();
    const restarted = f.controller();
    assert.deepEqual(await restarted.read(initial.id), rejected);
    const recovered = await restarted.command(initial.id, { requestId: "explicit-recovery", action: "recover" });
    assert.equal(requests.length, 1, "recovery neither resends nor invents repaired science");
    assert.equal(recovered.nextCallKind, "format_repair");
    assert.equal(recovered.totalRequests, 1);
    assert.equal(recovered.stages.reference_intake.calls.format_repair, 0);
    assert.equal(recovered.stages.reference_intake.calls.scientific_repair, 0);
    const accepted = await restarted.command(initial.id, { requestId: "explicit-format-repair", action: "continue", modelId: "mock-second" });
    assert.equal(requests.length, 2);
    assert.equal(accepted.totalRequests, 2);
    assert.deepEqual(requests.map(item => item.kind), ["author", "format_repair"]);
    assert.equal(requests[0].fingerprint, requests[1].fingerprint);
    assert.deepEqual(requests.map(item => item.modelId), ["mock-first", "mock-second"]);
    assert.equal(accepted.stages.reference_intake.requests, 2);
    assert.equal(accepted.stages.reference_intake.calls.format_repair, 1);
    assert.equal(accepted.stages.reference_intake.calls.scientific_repair, 0);
    assert.equal(accepted.stages.reference_intake.calls.transport_retry, 0);
    assert.deepEqual(accepted.attempts.map(item => item.status), ["rejected", "accepted"]);
    assert.equal(accepted.stageId, "source_resolution_digest");
    assert.equal(accepted.terminal, null);
    assert.equal(accepted.attempts[0].response, responses[0], "original bad bytes remain immutable after repair");
    assert.equal(accepted.attempts[1].response, responses[1]);
    assert.deepEqual(accepted.artifacts.find(item => item.id === "reference_intake:reference_intake")!.content, finiteContent());
    assert.deepEqual(await f.read(initial.id), accepted);
  });

  test(`v4 JSON repair: repeated ${example.name} ends technically after exactly two requests`, async t => {
    const responses: string[] = [];
    const kinds: string[] = [];
    const provider: V4Provider = {
      mode: "simulation",
      async complete(request) {
        kinds.push(request.kind);
        const raw = example.raw(request);
        responses.push(raw);
        return raw;
      },
    };
    const f = await fixture(t, provider);
    const engine = f.controller();
    const initial = await engine.create({ seed: { simulation: true }, limits: { retryBackoffMs: 0 } });
    const ended = await engine.command(initial.id, { requestId: "bounded-invalid-json", action: "auto" });
    assert.deepEqual(kinds, ["author", "format_repair"]);
    assert.equal(ended.totalRequests, 2);
    assert.equal(ended.terminal?.kind, "technical_stop");
    assert.equal(ended.terminal?.decisionAttemptId, null);
    assert.equal(ended.terminal?.publicationReady, false);
    assert.equal(ended.stages.reference_intake.calls.format_repair, 1);
    assert.equal(ended.stages.reference_intake.calls.scientific_repair, 0);
    assert.equal(ended.stages.reference_intake.calls.transport_retry, 0);
    assert.equal(ended.stages.source_resolution_digest.status, "not_executed");
    assert.deepEqual(ended.artifacts, initial.artifacts);
    assert.deepEqual(ended.attempts.map(item => item.status), ["rejected", "rejected"]);
    for (let index = 0; index < 2; index++) {
      assert.equal(ended.attempts[index].response, responses[index]);
      assert.equal(ended.attempts[index].responseSha256, responseSha(responses[index]));
      assert.match(ended.attempts[index].error!, example.issue);
    }
    assert.equal(ended.activeAttemptId, null);
    assert.deepEqual(await f.read(initial.id), ended);
    engine.dispose();
    const restarted = f.controller();
    for (const action of ["recover", "continue", "auto"] as const)
      assert.deepEqual(await restarted.command(initial.id, { requestId: `terminal-${action}`, action, modelId: "changed-model" }), ended);
    assert.equal(responses.length, 2, "an extra command/model/restart never renews the exhausted format allowance");
  });
}

test("v4 JSON transport preserves representable finite extremes and quoted exponent expressions without local scientific changes", async t => {
  let sends = 0;
  let raw = "";
  const f = await fixture(t, {
    mode: "simulation",
    async complete(request) { sends++; raw = validResponse(request); return raw; },
  });
  const engine = f.controller();
  const initial = await engine.create({ seed: { simulation: true } });
  const accepted = await engine.command(initial.id, { requestId: "finite-extremes", action: "continue" });
  const content = accepted.artifacts.find(item => item.id === "reference_intake:reference_intake")!.content;
  assert.equal(sends, 1);
  assert.equal(accepted.totalRequests, 1);
  assert.equal(accepted.attempts[0].status, "accepted");
  assert.equal(accepted.attempts[0].response, raw);
  assert.equal(accepted.attempts[0].responseSha256, responseSha(raw));
  assert.deepEqual(content, finiteContent());
  assert.equal((content.measurements as Record<string, number>).subnormal, Number.MIN_VALUE);
  assert.equal((content.measurements as Record<string, number>).tiny, 1e-300);
  assert.equal((content.measurements as Record<string, number>).large, 1e308);
  assert.equal(accepted.stages.reference_intake.calls.format_repair, 0);
  assert.equal(accepted.stages.reference_intake.calls.scientific_repair, 0);
  assert.deepEqual(await f.read(initial.id), accepted);
});
