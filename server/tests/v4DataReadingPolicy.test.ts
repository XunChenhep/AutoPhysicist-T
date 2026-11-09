import assert from "node:assert/strict";
import test from "node:test";
import { DATA_SUPPLY_BINDING, LEGACY_DATA_SUPPLY_BINDING, dataReadingCompletionEnabled, hasDataSupplyPolicy, validDataSupplyPolicy } from "../src/v4/dataSupplyPolicy.js";

test("reading-completion policy preserves exact historical v1 and enables only newly bound Intake", () => {
  assert(validDataSupplyPolicy(undefined));
  assert(hasDataSupplyPolicy({ dataSupplyPolicy: LEGACY_DATA_SUPPLY_BINDING }));
  assert.equal(dataReadingCompletionEnabled({ stageId: "data_intake_validation", dataSupplyPolicy: LEGACY_DATA_SUPPLY_BINDING }), false);
  assert.equal(dataReadingCompletionEnabled({ stageId: "data_intake_validation", dataSupplyPolicy: DATA_SUPPLY_BINDING }), true);
  assert.equal(dataReadingCompletionEnabled({ stageId: "data_auto_acquisition", dataSupplyPolicy: DATA_SUPPLY_BINDING }), false);
  assert.equal(dataReadingCompletionEnabled({ stageId: "data_intake_validation" }), false);
  for (const binding of [LEGACY_DATA_SUPPLY_BINDING, DATA_SUPPLY_BINDING]) {
    assert.equal(validDataSupplyPolicy({ ...binding, sha256: "f".repeat(64) }), false);
    assert.throws(() => dataReadingCompletionEnabled({ stageId: "data_intake_validation", dataSupplyPolicy: { ...binding, extra: true } }), /no implicit migration/);
  }
});
