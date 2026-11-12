import assert from "node:assert/strict";
import test from "node:test";
import { dataDerivationProtocolGuidance } from "../src/v4/dataDerivationProtocolGuidance.js";
import { DATA_DERIVATION_ASSESSMENT_BINDING } from "../src/v4/dataDerivationAssessmentPolicy.js";
import type { V4Session } from "../src/v4/types.js";

const oldCheckpoint = () => ({ stageProtocolId: "manual-research-v1", stageId: "data_need_check", terminal: null } as V4Session);
test("historical Data checkpoint explicitly explains unchanged protocol without claiming a retry or scientific failure", () => {
  const session = oldCheckpoint(), before = structuredClone(session);
  const notice = dataDerivationProtocolGuidance(session);
  assert.match(notice!, /earlier Data & Derivation answer format/);
  assert.match(notice!, /Reloading alone does not change/);
  assert.match(notice!, /does not retry/);
  assert.doesNotMatch(notice!, /v4|failed|passed/i);
  assert.deepEqual(session, before);
});
test("readiness notice does not mislabel native, adopted, other-stage or closed tasks", () => {
  const session = oldCheckpoint();
  assert.equal(dataDerivationProtocolGuidance({ ...session, dataDerivationAssessmentPolicy: DATA_DERIVATION_ASSESSMENT_BINDING }), null);
  assert.equal(dataDerivationProtocolGuidance({ ...session, dataDerivationAssessmentAdoption: {} as V4Session["dataDerivationAssessmentAdoption"] }), null);
  assert.equal(dataDerivationProtocolGuidance({ ...session, stageId: "research_target_contract" }), null);
  assert.equal(dataDerivationProtocolGuidance({ ...session, terminal: {} as NonNullable<V4Session["terminal"]> }), null);
  assert.equal(dataDerivationProtocolGuidance({ ...session, forwardCompletion: {} as NonNullable<V4Session["forwardCompletion"]> }), null);
});
