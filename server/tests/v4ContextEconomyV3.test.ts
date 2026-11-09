import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { CONTEXT_ECONOMY_BINDING, CONTEXT_ECONOMY_POLICY, HISTORICAL_CONTEXT_ECONOMY_BINDINGS,
  contextEconomyVersion, hasContextEconomyPolicy, validContextEconomyPolicy } from "../src/v4/contextEconomyPolicy.js";
import { WORKFLOW_DEFINITION } from "../src/generated/workflowDefinition.generated.js";

const V2 = { version: "4.2.12-context-economy-v2", sha256: "fc7aaf9502db0d4f959f01eead89b070011faf318e9298c25aa727a16389093b" };
const V1 = { version: "4.2.11-context-economy-v1", sha256: "27fa123617fe810075557a9a8e28cce11eca851ce4fd9dbaf588aad935a9c51f" };
const V3 = { version: "4.2.13-context-economy-v3", sha256: "e2384e3e4833fca53ff1936c2d551d4cbafefca7fb220b9e7228274a84b6c4c6" };

// v3 stopped being the current binding at context economy v4; the current binding is covered by v4ContextEconomyV4.test.ts.
test("context economy v3 is a historical creation binding and keeps its own behaviour number alongside v1 and v2", () => {
  assert.equal(CONTEXT_ECONOMY_BINDING.sha256, createHash("sha256").update(JSON.stringify(WORKFLOW_DEFINITION.contextEconomyPolicy)).digest("hex"));
  assert.deepEqual(HISTORICAL_CONTEXT_ECONOMY_BINDINGS.map(b => [b.version, b.behaviourVersion]), [[V1.version, 1], [V2.version, 2], [V3.version, 3]]);
  for (const binding of [V1, V2, V3, CONTEXT_ECONOMY_BINDING]) assert.equal(validContextEconomyPolicy(binding), true);
  assert.equal(validContextEconomyPolicy({ ...V2, sha256: "0".repeat(64) }), false);
  assert.equal(contextEconomyVersion({ contextEconomyPolicy: V1 }), 1);
  assert.equal(contextEconomyVersion({ contextEconomyPolicy: V2 }), 2);
  assert.equal(contextEconomyVersion({ contextEconomyPolicy: V3 }), 3);
  assert.equal(contextEconomyVersion({}), 0);
  assert.equal(hasContextEconomyPolicy({ contextEconomyPolicy: V2 }), true);
  assert.throws(() => hasContextEconomyPolicy({ contextEconomyPolicy: { version: "4.2.13-context-economy-v3", sha256: "1".repeat(64) } }), /Unknown context economy policy/);
});

test("the v3 rules (Final Report receipt identities, readable output budget) are still declared by the current policy", () => {
  const policy = CONTEXT_ECONOMY_POLICY as Record<string, unknown>;
  assert.equal(policy.executionReceiptIdentityOnlyAtFinalReport, true);
  assert.deepEqual(policy.programOutputReadableBudget, { perOutputFraction: 0.4 });
  // v2 rules are unchanged
  assert.equal(policy.identityOnlyLiteratureSearchRecordsOutsideStage, true);
  assert.equal(policy.downstreamFullTextReceiptIdentityOnly, true);
  assert.equal(policy.mechanicalEmptyDataStages, true);
  assert.equal(policy.noveltyFullTextMaxQueries, 2);
  assert.deepEqual(policy.identityOnlyLiteratureAccessLevels, ["full_text", "abstract", "metadata"]);
  assert.deepEqual(policy.capacityNarrowing, { maxRounds: 4 });
  assert.match(String(policy.rule), /execution receipts \(raw program outputs\) are identity-listed/);
  assert.match(String(policy.rule), /readable output budget/);
});
