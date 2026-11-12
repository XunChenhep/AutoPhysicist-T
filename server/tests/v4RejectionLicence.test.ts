import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { rejectedReferenceIds } from "../src/v4/scientificValidation.js";
import { unansweredRejectionIssues } from "../src/v4/rejectedResponseDiagnostics.js";
import { fingerprintForSession } from "../src/v4/contract.js";
import { RESPONSE_RECOVERY_BINDING } from "../src/v4/responseRecoveryPolicy.js";
import { researchFixtureInitialArtifacts } from "./helpers/v4ResearchFixture.js";
import type { V4Attempt, V4Session } from "../src/v4/types.js";

const MARKER = "reference only, no ID on this line is licensed for deletion: ";
const subsetIssue = 'claimIds must be distinct accepted IDs; unknown ["X9"].\n'
  + `${MARKER}accepted ["C1","C2"]\n`;

test("the accepted set is printed but never licensed, while the offender it names still is", () => {
  const licensed = rejectedReferenceIds([subsetIssue]);
  assert.equal(licensed.has("X9"), true);
  assert.equal(licensed.has("C1"), false);
  assert.equal(licensed.has("C2"), false);
});

test("a missing or repeated ID is informational; an unexpected ID stays licensed", () => {
  const cover = `coverage must cover exact accepted IDs; unexpected ["Z9"]; add the missing IDs shown on the reference line below.\n${MARKER}missing ["C1"]\n`;
  const licensed = rejectedReferenceIds([cover]);
  assert.equal(licensed.has("Z9"), true);
  assert.equal(licensed.has("C1"), false);
  const duplicate = rejectedReferenceIds([`coverage contains duplicate IDs.\n${MARKER}repeated ["C1"]\n`]);
  assert.equal(duplicate.has("C1"), false);
});

test("an issue string written before the marker existed yields exactly the set it always did", () => {
  const legacy = ['claimIds must be distinct accepted IDs; unknown ["X9"], accepted ["C1"].',
    "Source-use pair P7/entry-3 must be present in the frozen novelty closure.",
    "Manuscript retained claims must cover exact accepted IDs; missing [C1], unexpected [C9]."];
  const reference = new Set(legacy.flatMap(issue => issue.split(/[^\w.:@/-]+/)).filter(Boolean)
    .flatMap(token => { const parts = token.split(/[:/]+/).filter(Boolean);
      return [token, ...(parts.length > 1 && parts.every(part => /\d/.test(part)) ? parts.filter(part => !/^\d+$/.test(part)) : [])]; }));
  assert.deepEqual([...rejectedReferenceIds(legacy)].sort(), [...reference].sort());
});

test("text imitating the marker can only remove tokens, never add one", () => {
  const forged = `Some rule names ["A1"].\n${MARKER}but also mentions B2\nand C3 on a later line.`;
  const licensed = rejectedReferenceIds([forged]);
  assert.equal(licensed.has("B2"), false, "a forged marker line is dropped, which can only shrink the licence");
  assert.equal(licensed.has("A1"), true);
  assert.equal(licensed.has("C3"), true, "only the marked physical line is dropped, not the rest of the issue");
});

test("a following issue keeps its own licence when an array of issues is collapsed into one string", () => {
  // controller.ts:1703 falls back to [attempt.error], which is `issues.join("; ")` from controller.ts:957.
  const joined = [subsetIssue, 'other must be distinct accepted IDs; unknown ["Q7"].'].join("; ");
  assert.equal(rejectedReferenceIds([joined]).has("Q7"), true, "the trailing newline must end the marked line");
  assert.equal(rejectedReferenceIds([joined]).has("C1"), false);
});

const sha = (value: string) => createHash("sha256").update(value).digest("hex");
function session(attempts: Array<Partial<V4Attempt>>, repairIssues: string[] = ["receipt"]): V4Session {
  const base = { id: "s1", definitionSha256: sha("d"), workflowVersion: "v", artifactProtocolVersion: "a",
    responseRecoveryPolicy: { ...RESPONSE_RECOVERY_BINDING }, stageId: "programming_plan",
    artifacts: researchFixtureInitialArtifacts(),
    attempts: [], repairIssues } as unknown as V4Session;
  const fingerprint = fingerprintForSession(base);
  base.attempts = attempts.map((attempt, index) => ({ id: `a${index}`, stageId: "programming_plan",
    inputFingerprint: fingerprint, ...attempt } as V4Attempt));
  return base;
}

test("validator issues an interrupted attempt was sent to fix are restored exactly once", () => {
  const owed = session([{ status: "rejected", rejectionIssues: ["I1", "I2"] }, { status: "outcome_unknown" }]);
  assert.deepEqual(unansweredRejectionIssues(owed), ["I1", "I2"]);
  owed.repairIssues = ["receipt", "I1", "I2"];
  assert.deepEqual(unansweredRejectionIssues(owed), [], "a second interruption appends nothing");
  const twice = session([{ status: "rejected", rejectionIssues: ["I1"] }, { status: "outcome_unknown" }, { status: "outcome_unknown" }]);
  assert.deepEqual(unansweredRejectionIssues(twice), ["I1"]);
});

test("nothing is restated when the rejection is the last attempt, or the trailing attempt answered", () => {
  assert.deepEqual(unansweredRejectionIssues(session([{ status: "rejected", rejectionIssues: ["I1"] }])), []);
  for (const status of ["accepted", "response_recorded", "dispatching", "waiting_manual"] as const)
    assert.deepEqual(unansweredRejectionIssues(session([{ status: "rejected", rejectionIssues: ["I1"] }, { status }])), [], status);
});

test("feedback computed against a different authority set is not carried forward", () => {
  const stale = session([{ status: "rejected", rejectionIssues: ["I1"] }, { status: "outcome_unknown" }]);
  stale.attempts[0].inputFingerprint = sha("a different authority set");
  assert.deepEqual(unansweredRejectionIssues(stale), []);
});

test("only this stage's own history contributes, and a policy-free session carries nothing", () => {
  const other = session([{ status: "rejected", rejectionIssues: ["I1"], stageId: "derivation_plan" }, { status: "outcome_unknown" }]);
  assert.deepEqual(unansweredRejectionIssues(other), []);
  const unbound = session([{ status: "rejected", rejectionIssues: ["I1"] }, { status: "outcome_unknown" }]);
  delete (unbound as { responseRecoveryPolicy?: unknown }).responseRecoveryPolicy;
  assert.deepEqual(unansweredRejectionIssues(unbound), []);
});
