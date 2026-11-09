/** The current creation binding. v4 adds exactly one declared behaviour on top of v3: a full-text evidence record's own
 * sourcePackage member texts are supplied once, in that same record's /record/text projection. The projection behaviour
 * itself, including that v1..v3 and unbound sessions keep their earlier bytes, is locked in v4EvidenceProjection.test.ts. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { CONTEXT_ECONOMY_BINDING, CONTEXT_ECONOMY_BEHAVIOUR_VERSION, CONTEXT_ECONOMY_POLICY,
  HISTORICAL_CONTEXT_ECONOMY_BINDINGS, contextEconomyVersion, validContextEconomyPolicy } from "../src/v4/contextEconomyPolicy.js";
import { WORKFLOW_DEFINITION } from "../src/generated/workflowDefinition.generated.js";

test("context economy v4 is the current creation binding and every earlier binding stays loadable with its own behaviour number", () => {
  assert.equal(CONTEXT_ECONOMY_BINDING.version, "4.2.16-context-economy-v4");
  assert.equal(CONTEXT_ECONOMY_BINDING.sha256, createHash("sha256").update(JSON.stringify(WORKFLOW_DEFINITION.contextEconomyPolicy)).digest("hex"));
  assert.equal(CONTEXT_ECONOMY_BEHAVIOUR_VERSION, 4);
  assert.equal(contextEconomyVersion({ contextEconomyPolicy: CONTEXT_ECONOMY_BINDING }), 4);
  assert.deepEqual(HISTORICAL_CONTEXT_ECONOMY_BINDINGS.map(binding => binding.behaviourVersion), [1, 2, 3]);
  for (const binding of HISTORICAL_CONTEXT_ECONOMY_BINDINGS)
    assert.equal(validContextEconomyPolicy({ version: binding.version, sha256: binding.sha256 }), true, binding.version + " must stay loadable");
  assert.equal(validContextEconomyPolicy({ ...CONTEXT_ECONOMY_BINDING, sha256: "0".repeat(64) }), false);
});

test("v4 declares the package-member text rule and keeps every earlier declared field unchanged", () => {
  const policy = CONTEXT_ECONOMY_POLICY as Record<string, unknown>;
  assert.equal(policy.sourcePackageMemberTextSuppliedOnceInRecordText, true);
  // The rule text states the honest scope: primary members are readable in /record/text, supporting members are
  // inventory-only, and nothing is ever claimed to be supplied by some other record, artifact or request.
  assert.match(String(policy.rule), /sourcePackage member texts are not repeated/);
  assert.match(String(policy.rule), /stay inventory-only/);
  assert.match(String(policy.rule), /Nothing is supplied from another record, another artifact or another request/);
  assert.equal(policy.executionReceiptIdentityOnlyAtFinalReport, true);
  assert.deepEqual(policy.programOutputReadableBudget, { perOutputFraction: 0.4 });
  assert.equal(policy.mechanicalEmptyDataStages, true);
  assert.equal(policy.noveltyFullTextMaxQueries, 2);
  assert.deepEqual(policy.capacityNarrowing, { maxRounds: 4 });
});
