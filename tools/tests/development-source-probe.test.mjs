import assert from "node:assert/strict";
import test from "node:test";
import { parseDevelopmentProbeArguments, publicDevelopmentProbeSummary } from "../development-source-probe.mjs";

test("development probe CLI distinguishes preparation from an explicit single dispatch", () => {
  const input = parseDevelopmentProbeArguments(["prepare", "--origin", "v4-fixture", "--revision", "15", "--origin-attempt", "attempt-fixture",
    "--evaluation", "v4-devprobe-fixture", "--attempt", "dev-attempt-fixture"]);
  assert.equal(input.mode, "prepare"); assert.equal(input.revision, "15");
  for (const mode of ["dispatch", "inspect", "recover", "prepare-case", "import-case"]) {
    assert.equal(parseDevelopmentProbeArguments([mode, "--evaluation", "v4-devprobe-fixture", "--attempt", "dev-attempt-fixture"]).mode, mode);
  }
  assert.deepEqual(parseDevelopmentProbeArguments(["--help"]), { mode: "help" });
  const correction = parseDevelopmentProbeArguments(["prepare-correction", "--evaluation", "v4-devprobe-fixture",
    "--previous-attempt", "dev-attempt-first", "--attempt", "dev-attempt-correction"]);
  assert.equal(correction.mode, "prepare-correction"); assert.equal(correction["previous-attempt"], "dev-attempt-first");
});
test("development probe CLI rejects ambiguous identities, missing parameters and hidden extra modes", () => {
  for (const args of [[], ["create"], ["auto"], ["dispatch"], ["dispatch", "--evaluation", "../x", "--attempt", "dev-attempt-fixture"],
    ["dispatch", "--evaluation", "v4-devprobe-x", "--attempt", "../x"],
    ["dispatch", "--evaluation", "v4-devprobe-x", "--attempt", "dev-attempt-x", "--model", "other"],
    ["dispatch", "--evaluation", "v4-devprobe-x", "--attempt", "dev-attempt-x", "--attempt", "dev-attempt-y"],
    ["prepare", "--origin", "v4-x", "--revision", "-1", "--origin-attempt", "a", "--evaluation", "v4-devprobe-x", "--attempt", "dev-attempt-x"],
    ["prepare-correction", "--evaluation", "v4-devprobe-x", "--attempt", "dev-attempt-x"],
    ["prepare-correction", "--evaluation", "v4-devprobe-x", "--previous-attempt", "dev-attempt-x", "--attempt", "dev-attempt-x"],
    ["prepare-correction", "--evaluation", "v4-devprobe-x", "--previous-attempt", "../x", "--attempt", "dev-attempt-x"],
  ]) assert.throws(() => parseDevelopmentProbeArguments(args));
});

test("native Source assessment is an explicit new preparation only, never a dispatch-time migration", () => {
  const prepare = ["prepare", "--origin", "v4-fixture", "--revision", "15", "--origin-attempt", "attempt-fixture",
    "--evaluation", "v4-devprobe-fixture", "--attempt", "dev-attempt-native"];
  assert.equal(parseDevelopmentProbeArguments([...prepare, "--source-assessment", "current"])["source-assessment"], "current");
  assert.equal(parseDevelopmentProbeArguments(prepare)["source-assessment"], undefined);
  assert.throws(() => parseDevelopmentProbeArguments([...prepare, "--source-assessment", "unknown"]));
  for (const mode of ["dispatch", "inspect", "recover", "prepare-case", "import-case"])
    assert.throws(() => parseDevelopmentProbeArguments([mode, "--evaluation", "v4-devprobe-fixture", "--attempt", "dev-attempt-native", "--source-assessment", "current"]));
  assert.throws(() => parseDevelopmentProbeArguments(["prepare-correction", "--evaluation", "v4-devprobe-fixture",
    "--previous-attempt", "dev-attempt-first", "--attempt", "dev-attempt-repair", "--source-assessment", "current"]));
});
test("developer summaries show only checkpoint status, not credentials, scientific bodies or raw transport", () => {
  const checkpoint = { schemaVersion: "v4-development-source-checkpoint-v1", caseId: "case", attemptId: "attempt", status: "validated_non_advance",
    hold: false, issues: ["private diagnostic"], result: { disposition: "close_evidence_insufficient", artifacts: [{ content: "private science" }] },
    usage: { status: "unknown", inputTokens: null, outputTokens: null, cost: null } };
  const result = publicDevelopmentProbeSummary({ state: "checkpoint", paths: { checkpoint: "/local/checkpoint.json" },
    checkpoint: { value: checkpoint }, claim: { apiKey: "fake-secret" }, response: { raw: "private response" } });
  assert.equal(result.status, "validated_non_advance"); assert.equal(result.formalAccepted, false);
  assert.equal(result.disposition, "close_evidence_insufficient"); assert.equal(result.issueCount, 1);
  assert(!JSON.stringify(result).includes("private")); assert(!JSON.stringify(result).includes("secret"));
  assert.equal(publicDevelopmentProbeSummary(null).formalAccepted, false);
  assert.equal(publicDevelopmentProbeSummary(null).state, "not_found");
  assert.equal(publicDevelopmentProbeSummary({ state: "pending_unknown", claim: { value: { probe: { caseId: "case", attemptId: "attempt" } } } }).attemptId, "attempt");
  assert.equal(publicDevelopmentProbeSummary(checkpoint).status, checkpoint.status);
});
