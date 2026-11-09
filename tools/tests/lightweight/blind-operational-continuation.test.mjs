// Neutral DTOs; no deployment, task, request, process or provider is accessed.
import assert from "node:assert/strict";
import test from "node:test";
import { codexOperationalContinuationComplete } from "../../lightweight/blind/run.mjs";
const audit = () => ({ verdict: { clean: true, delivered: true }, findingCodes: [] });
const recovery = label => ({ label, state: "audited", recovery: { classification: "reserved_launched_provider_capacity_zero_response",
  eligibleContinuationOnly: true, proof: { label, maxRetries: 1, retryAttempt: 1, passedUnattended: false } } });
const fixture = () => ({ rejectedLaunches: [recovery("req-0002"), recovery("req-0023")], perRequest: [audit(), audit(), audit()],
  conditions: { noContaminated: false, noFindings: false, allDelivered: true, distinctAuthors: true } });
test("separately proved distinct one-use failures permit supervised operational completion only", () => {
  const f = fixture(); assert.equal(codexOperationalContinuationComplete(f), true);
  f.rejectedLaunches.pop(); assert.equal(codexOperationalContinuationComplete(f), true);
});
test("an authenticated checkpoint with no failed author can finish strict-clean but remains supervised", () => {
  const f = fixture(); f.rejectedLaunches = []; f.checkpointRegistered = true;
  f.conditions.noContaminated = true; f.conditions.noFindings = true;
  assert.equal(codexOperationalContinuationComplete(f), true);
  f.conditions.distinctAuthors = false; assert.equal(codexOperationalContinuationComplete(f), false);
});
test("a checkpoint flag cannot conceal a missing clean condition when no author was rejected", () => {
  const f = fixture(); f.rejectedLaunches = []; f.checkpointRegistered = true;
  assert.equal(codexOperationalContinuationComplete(f), false);
  f.conditions = {}; assert.equal(codexOperationalContinuationComplete(f), false);
});
for (const [name, change] of [
  ["duplicate logical requests", f => { f.rejectedLaunches[1] = recovery("req-0002"); }],
  ["more failed requests than audited requests", f => { f.perRequest = [audit()]; }],
  ["no failed requests", f => { f.rejectedLaunches = []; }],
  ["partial retry", f => { f.rejectedLaunches[1].state = "dispatched"; }],
  ["arbitrary recovery", f => { f.rejectedLaunches[1].recovery.classification = "arbitrary"; }],
  ["unqualified recovery", f => { f.rejectedLaunches[1].recovery.eligibleContinuationOnly = false; }],
  ["second retry of a call", f => { f.rejectedLaunches[1].recovery.proof.retryAttempt = 2; }],
  ["unbounded allowance", f => { f.rejectedLaunches[1].recovery.proof.maxRetries = 2; }],
  ["different proof label", f => { f.rejectedLaunches[1].recovery.proof.label = "req-0004"; }],
  ["unattended laundering", f => { f.rejectedLaunches[1].recovery.proof.passedUnattended = true; }],
  ["unclean accepted author", f => { f.perRequest[1].verdict.clean = false; }],
  ["missing engine delivery", f => { f.perRequest[1].verdict.delivered = false; }],
  ["author findings", f => { f.perRequest[1].findingCodes.push("bad"); }],
  ["other failed condition", f => { f.conditions.allDelivered = false; }],
  ["empty conditions", f => { f.conditions = {}; }],
]) test(`operational completion rejects ${name}`, () => { const f = fixture(); change(f); assert.equal(codexOperationalContinuationComplete(f), false); });
