/** Synthetic policy/state tests only. No real scientific session, network or model is used.
 * Covers plan section 0 (context economy creation-time binding): module validity, controller creation binding,
 * session-store immutability including historical absence, and fingerprint neutrality of the creation-only binding. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test, { type TestContext } from "node:test";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { V4Controller } from "../src/v4/controller.js";
import { V4SessionStore } from "../src/v4/sessionStore.js";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { fingerprintForSession } from "../src/v4/contract.js";
import { WORKFLOW_DEFINITION } from "../src/generated/workflowDefinition.generated.js";
import { CONTEXT_ECONOMY_BINDING, CONTEXT_ECONOMY_POLICY, IDENTITY_ONLY_LITERATURE_STAGES,
  hasContextEconomyPolicy, validContextEconomyPolicy } from "../src/v4/contextEconomyPolicy.js";
import type { V4Session } from "../src/v4/types.js";

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

async function fixture(t: TestContext) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "ap-v4-context-economy-policy-"));
  const store = new V4SessionStore(path.join(root, "sessions"));
  let calls = 0;
  const controller = new V4Controller({ store, stageProtocols: [manualResearchProtocol], provider: {
    mode: "simulation", complete: async () => { calls++; throw new Error("No scientific dispatch in policy tests."); },
  } });
  t.after(async () => {
    controller.dispose();
    assert.equal(path.dirname(path.resolve(root)), path.resolve(os.tmpdir()));
    assert.match(path.basename(root), /^ap-v4-context-economy-policy-/);
    await fs.rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  });
  const session = await controller.create({ stageProtocolId: manualResearchProtocol.id,
    manualProvider: fixedManualProvider("synthetic-policy-test"), seed: { synthetic: true, purpose: "Context economy policy mechanics only." } });
  return { root, store, controller, session, calls: () => calls };
}

/** A historical session: byte-identical to a fresh one except the creation-only field never existed. */
function historicalOf(session: V4Session, suffix = "-historical"): V4Session {
  const historical = structuredClone(session);
  delete historical.contextEconomyPolicy;
  historical.id += suffix;
  return historical;
}

test("binding is derived from the generated workflow definition and frozen", () => {
  assert.deepEqual(CONTEXT_ECONOMY_POLICY, WORKFLOW_DEFINITION.contextEconomyPolicy);
  assert.equal(typeof CONTEXT_ECONOMY_POLICY.version, "string");
  assert.match(CONTEXT_ECONOMY_POLICY.version, /context-economy/);
  assert.deepEqual(CONTEXT_ECONOMY_BINDING, { version: CONTEXT_ECONOMY_POLICY.version, sha256: sha256(JSON.stringify(CONTEXT_ECONOMY_POLICY)) });
  assert.match(CONTEXT_ECONOMY_BINDING.sha256, /^[0-9a-f]{64}$/);
  assert.deepEqual(Object.keys(CONTEXT_ECONOMY_BINDING).sort(), ["sha256", "version"]);
  assert(Object.isFrozen(CONTEXT_ECONOMY_BINDING));
  assert(Object.isFrozen(CONTEXT_ECONOMY_POLICY));
  assert(Object.isFrozen(IDENTITY_ONLY_LITERATURE_STAGES));
  assert.deepEqual([...IDENTITY_ONLY_LITERATURE_STAGES], [...CONTEXT_ECONOMY_POLICY.identityOnlyLiteratureStages]);
  assert.notEqual(IDENTITY_ONLY_LITERATURE_STAGES, CONTEXT_ECONOMY_POLICY.identityOnlyLiteratureStages, "exported stage list is a defensive copy");
});

test("(i) historical absence is valid and unbound; tampered or foreign bindings are rejected without implicit migration", () => {
  assert.equal(validContextEconomyPolicy(undefined), true);
  assert.equal(hasContextEconomyPolicy({}), false);
  assert.equal(hasContextEconomyPolicy({ contextEconomyPolicy: undefined }), false);
  assert.equal(validContextEconomyPolicy(CONTEXT_ECONOMY_BINDING), true);
  assert.equal(validContextEconomyPolicy({ ...CONTEXT_ECONOMY_BINDING }), true, "structural equality, not identity");
  assert.equal(hasContextEconomyPolicy({ contextEconomyPolicy: { ...CONTEXT_ECONOMY_BINDING } }), true);
  const tampered = { ...CONTEXT_ECONOMY_BINDING, sha256: "0".repeat(64) };
  assert.equal(validContextEconomyPolicy(tampered), false);
  assert.throws(() => hasContextEconomyPolicy({ contextEconomyPolicy: tampered }), /no implicit migration/);
  assert.throws(() => hasContextEconomyPolicy({ contextEconomyPolicy: tampered }), TypeError);
  for (const bad of [null, {}, [], "", 0, false, { ...CONTEXT_ECONOMY_BINDING, version: "unknown" },
    { ...CONTEXT_ECONOMY_BINDING, extra: true }, { version: CONTEXT_ECONOMY_BINDING.version }, { sha256: CONTEXT_ECONOMY_BINDING.sha256 }]) {
    assert.equal(validContextEconomyPolicy(bad), false, `rejects ${JSON.stringify(bad)}`);
    assert.throws(() => hasContextEconomyPolicy({ contextEconomyPolicy: bad }), /Unknown context economy policy; no implicit migration\./);
  }
});

test("(ii) V4Controller.create binds the manual-research session once; creation sends no model calls", async t => {
  const f = await fixture(t);
  assert.equal(f.session.stageProtocolId, "manual-research-v1");
  assert.deepEqual(f.session.contextEconomyPolicy, CONTEXT_ECONOMY_BINDING);
  assert.notEqual(f.session.contextEconomyPolicy, CONTEXT_ECONOMY_BINDING, "session carries its own copy, not the frozen module constant");
  assert.equal(hasContextEconomyPolicy(f.session), true);
  assert.equal(f.session.totalRequests, 0);
  assert.equal(f.session.revision, 0);
  assert.deepEqual((await f.store.read(f.session.id))?.contextEconomyPolicy, CONTEXT_ECONOMY_BINDING);
  assert.deepEqual((await new V4SessionStore(path.join(f.root, "sessions")).read(f.session.id))?.contextEconomyPolicy, CONTEXT_ECONOMY_BINDING);
  assert.deepEqual((await f.controller.read(f.session.id))?.contextEconomyPolicy, CONTEXT_ECONOMY_BINDING);
  assert.equal(f.calls(), 0);
});

test("(ii) committing a mutation that deletes the binding is rejected as creation-only and immutable", async t => {
  const f = await fixture(t);
  const next = structuredClone(f.session);
  next.revision++;
  delete next.contextEconomyPolicy;
  await assert.rejects(f.store.commit(f.session.id, f.session.revision, next), /Context economy policy is creation-only and immutable, including historical absence\./);
  await assert.rejects(f.store.commit(f.session.id, f.session.revision, next), /creation-only and immutable/);
  assert.deepEqual(await f.store.read(f.session.id), f.session, "rejected commit leaves the stored revision untouched");
  assert.equal(f.calls(), 0);
});

test("(ii) historical absence is immutable too: a later commit cannot add the binding, and corrupted bindings never load", async t => {
  const f = await fixture(t);
  const old = historicalOf(f.session, "-old");
  await f.store.create(old);
  assert.deepEqual(await f.controller.read(old.id), old, "controller.validateSession accepts historical absence");
  assert.equal(hasContextEconomyPolicy(old), false);
  const migrated = structuredClone(old);
  migrated.revision++;
  migrated.contextEconomyPolicy = { ...CONTEXT_ECONOMY_BINDING };
  await assert.rejects(f.store.commit(old.id, old.revision, migrated), /creation-only and immutable, including historical absence/);
  assert.deepEqual(await f.store.read(old.id), old);
  const corrupt: V4Session = { ...structuredClone(f.session), revision: f.session.revision + 1,
    contextEconomyPolicy: { ...CONTEXT_ECONOMY_BINDING, sha256: "0".repeat(64) } };
  await assert.rejects(f.store.commit(f.session.id, f.session.revision, corrupt), /Invalid context economy policy/);
  assert.deepEqual(await f.store.read(f.session.id), f.session);
  const corruptCreate: V4Session = { ...structuredClone(f.session), id: `${f.session.id}-corrupt`,
    contextEconomyPolicy: { version: "unknown", sha256: CONTEXT_ECONOMY_BINDING.sha256 } };
  await assert.rejects(f.store.create(corruptCreate), /Invalid context economy policy/);
  assert.equal(await f.store.read(corruptCreate.id), null);
  assert.equal(f.calls(), 0);
});

test("(iii) fingerprint: the creation-only binding is not an input-fingerprint component; historical and bound sessions fingerprint alike", async t => {
  const f = await fixture(t);
  const bound = fingerprintForSession(f.session);
  const historical = structuredClone(f.session); delete historical.contextEconomyPolicy;
  const absent = fingerprintForSession(historical);
  // The binding cannot change within a session (creation-only, store-immutable) and the closure it selects is recorded per request
  // in READ_MANIFEST/readArtifactIds; it therefore adds nothing to the science input fingerprint, and historical fingerprints stay byte-identical.
  assert.equal(bound, absent, "presence of the binding does not move the fingerprint");
  assert.equal(fingerprintForSession({ ...historical, contextEconomyPolicy: { ...CONTEXT_ECONOMY_BINDING } }), bound);
  assert.equal(fingerprintForSession({ ...historical, contextEconomyPolicy: undefined }), absent, "key present but undefined is absence");
  assert.equal(fingerprintForSession(structuredClone(historical)), absent, "deterministic");
  assert.equal(fingerprintForSession({ ...f.session, revision: f.session.revision + 5 }), bound, "runtime counters are not science inputs");
  assert.notEqual(fingerprintForSession({ ...f.session, id: `${f.session.id}-other` }), bound, "the session identity remains a fingerprint input");
});

test("developmentSourceProbe forwards the binding through its policyKeys allow-list", async () => {
  // policyKeys is a function-local constant, so the allow-list is checked against the module source text.
  const source = await fs.readFile(fileURLToPath(new URL("../src/v4/developmentSourceProbe.ts", import.meta.url)), "utf8");
  const match = source.match(/const policyKeys = \[([^\]]*)\] as const;/);
  assert(match, "developmentSourceProbe.ts declares `const policyKeys = [...] as const`");
  const keys = [...match[1].matchAll(/"([A-Za-z]+)"/g)].map(m => m[1]);
  assert(keys.includes("contextEconomyPolicy"), `policyKeys ${JSON.stringify(keys)} must include contextEconomyPolicy`);
  assert(keys.includes("flowHardeningPolicy"), "pattern sanity: the existing flow hardening key is still listed");
});
