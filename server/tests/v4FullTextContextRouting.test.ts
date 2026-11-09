import assert from "node:assert/strict";
import test from "node:test";
import { fullTextContextRouting, validFullTextContextRouting } from "../src/v4/fullTextContextRouting.js";
import { CONTEXT_ADMISSION_BINDING } from "../src/v4/contextAdmissionPolicy.js";

test("full-text routing is a declared cost choice inside unchanged capacity, never an overflow waiver", () => {
  assert.equal(fullTextContextRouting(350400, 100000, 2), null);
  assert.equal(fullTextContextRouting(350401, 71999, 2), null);
  assert.equal(fullTextContextRouting(584001, 100000, 2), null);
  assert.equal(fullTextContextRouting(400000, 100000, 0), null);
  assert.equal(fullTextContextRouting(400000.5, 100000, 2), null);
  const route = fullTextContextRouting(467812, 306797, 2);
  assert(route); assert.equal(route.inputAllowance, 584000); assert.equal(route.directEmbeddingThreshold, 350400);
  assert.equal(validFullTextContextRouting(route), true);
  for (const altered of [{ ...route, inputAllowance: 1000000 }, { ...route, sourceCount: 0 }, { ...route, inputBytes: "467812" },
    { ...route, notice: "read and passed" }, { ...route, unexpected: true }, null]) assert.equal(validFullTextContextRouting(altered), false);
});

test("soft-admitted full text still selects complete reading instead of repeated risk-band embedding", () => {
  for (const bytes of [584001, 1168000]) {
    const route = fullTextContextRouting(bytes, 300000, 1, CONTEXT_ADMISSION_BINDING);
    assert(route); assert.equal(route.schemaVersion, "v4-full-text-context-routing-v2");
    assert.equal(route.inputAllowance, 584000); assert.equal(route.splitInputBytes, 1168000);
    assert.equal(validFullTextContextRouting(route), true);
    for (const altered of [{ ...route, contextAdmissionPolicy: undefined }, { ...route, splitInputBytes: 2000000 },
      { ...route, inputBytes: 1168001 }, { ...route, schemaVersion: "v4-full-text-context-routing-v1" }])
      assert.equal(validFullTextContextRouting(altered), false);
  }
  assert.equal(fullTextContextRouting(1168001, 300000, 1, CONTEXT_ADMISSION_BINDING), null);
  assert.equal(fullTextContextRouting(600000, 300000, 1, { ...CONTEXT_ADMISSION_BINDING, sha256: "wrong" }), null);
  assert.deepEqual(fullTextContextRouting(500000, 300000, 1, CONTEXT_ADMISSION_BINDING), fullTextContextRouting(500000, 300000, 1));
});
