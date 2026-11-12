/** Policy lifecycle only: isolated temporary journals, no research execution or provider dispatch. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { V4Controller } from "../src/v4/controller.js";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { V4SessionStore } from "../src/v4/sessionStore.js";
import { STAGE_CONTINUITY_BINDING, hasStageContinuityPolicy, validStageContinuityPolicy } from "../src/v4/stageContinuityPolicy.js";
import type { V4Session } from "../src/v4/types.js";

async function fixture(t: TestContext) {
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "ap-v4-continuity-lifecycle-"));
  const root = path.join(temporary, "sessions"), store = new V4SessionStore(root);
  let calls = 0;
  const controller = new V4Controller({ store, stageProtocols: [manualResearchProtocol], provider: {
    mode: "simulation", complete: async () => { calls++; throw new Error("Policy lifecycle tests must never dispatch research."); },
  } });
  t.after(async () => {
    controller.dispose();
    const resolved = path.resolve(temporary);
    assert.equal(path.dirname(resolved), path.resolve(os.tmpdir()));
    assert.match(path.basename(resolved), /^ap-v4-continuity-lifecycle-/);
    await fs.rm(resolved, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  });
  const state = await controller.create({ seed: { synthetic: true, purpose: "Isolated policy fixture only." },
    stageProtocolId: manualResearchProtocol.id, manualProvider: fixedManualProvider("synthetic-policy-only") });
  return { root, store, controller, state, calls: () => calls };
}

const invalidBindings: unknown[] = [null, [], "4.1.9", {},
  { ...STAGE_CONTINUITY_BINDING, version: "unknown" },
  { ...STAGE_CONTINUITY_BINDING, sha256: "0".repeat(64) },
  { ...STAGE_CONTINUITY_BINDING, extra: true }];

test("continuity binding accepts only exact creation identity or historical absence", () => {
  assert.equal(validStageContinuityPolicy(undefined), true);
  assert.equal(hasStageContinuityPolicy({}), false);
  assert.equal(validStageContinuityPolicy(structuredClone(STAGE_CONTINUITY_BINDING)), true);
  assert.equal(hasStageContinuityPolicy({ stageContinuityPolicy: structuredClone(STAGE_CONTINUITY_BINDING) }), true);
  for (const value of invalidBindings) {
    assert.equal(validStageContinuityPolicy(value), false);
    assert.throws(() => hasStageContinuityPolicy({ stageContinuityPolicy: value }), /Unknown stage continuity policy/);
  }
});

test("durable creation and commit reject malformed continuity identities without changing the existing journal", async t => {
  const f = await fixture(t);
  assert.deepEqual(f.state.stageContinuityPolicy, STAGE_CONTINUITY_BINDING);
  const journal = path.join(f.root, f.state.id, "revision-0.json"), originalBytes = await fs.readFile(journal);
  for (const [index, value] of invalidBindings.entries()) {
    const invalid = { ...structuredClone(f.state), stageContinuityPolicy: value } as V4Session;
    await assert.rejects(f.store.create({ ...invalid, id: `${f.state.id}-bad-${index}` }), /Invalid stage continuity policy/);
    await assert.rejects(f.store.commit(f.state.id, f.state.revision, { ...invalid, revision: f.state.revision + 1 }), /Invalid stage continuity policy/);
    assert.deepEqual(await fs.readFile(journal), originalBytes);
    assert.deepEqual(await new V4SessionStore(f.root).read(f.state.id), f.state);
  }
  assert.deepEqual(await fs.readdir(f.root), [f.state.id]);
  assert.equal(f.calls(), 0);
});

test("durable read rejects an unknown policy even in a self-consistently hashed synthetic journal", async t => {
  const f = await fixture(t);
  const journal = path.join(f.root, f.state.id, "revision-0.json");
  const record = JSON.parse(await fs.readFile(journal, "utf8"));
  record.session.stageContinuityPolicy = { ...STAGE_CONTINUITY_BINDING, version: "unknown" };
  record.payloadSha256 = createHash("sha256").update(JSON.stringify(record.session)).digest("hex");
  // Corruption injection is restricted to this test's newly created temporary journal.
  await fs.writeFile(journal, JSON.stringify(record));
  const injected = await fs.readFile(journal);
  await assert.rejects(new V4SessionStore(f.root).read(f.state.id), /Invalid stage continuity policy/);
  await assert.rejects(f.controller.read(f.state.id), /Invalid stage continuity policy/);
  assert.deepEqual(await fs.readFile(journal), injected, "A read must not repair or migrate an unknown policy.");
  assert.equal(f.calls(), 0);
});

test("controller independently rejects unknown policy from its store and passive historical reads preserve absence", async t => {
  const f = await fixture(t);
  const old = { ...structuredClone(f.state), id: `${f.state.id}-historical` };
  delete old.stageContinuityPolicy;
  await f.store.create(old);
  const before = await fs.readFile(path.join(f.root, old.id, "revision-0.json"));
  assert.deepEqual(await f.controller.read(old.id), old);
  assert.deepEqual(await fs.readFile(path.join(f.root, old.id, "revision-0.json")), before);
  const unknown = { ...structuredClone(f.state), stageContinuityPolicy: { ...STAGE_CONTINUITY_BINDING, sha256: "0".repeat(64) } };
  const read = t.mock.method(f.store, "read", async () => structuredClone(unknown));
  await assert.rejects(f.controller.read(f.state.id), /Unknown stage continuity policy/);
  read.mock.restore();
  assert.deepEqual(await f.controller.read(f.state.id), f.state);
  assert.equal(f.calls(), 0);
});
