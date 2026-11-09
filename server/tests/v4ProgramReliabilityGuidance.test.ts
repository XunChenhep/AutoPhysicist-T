import assert from "node:assert/strict";
import test from "node:test";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { programReliabilityGuidance } from "../src/v4/programReliabilityGuidance.js";
import { V4_EXECUTION_DEFAULT_LIMITS } from "../src/v4/programPackage.js";
import { FORWARD_RUNTIME_POLICY_BINDING } from "../src/v4/forwardRuntimePolicy.js";
import { researchStageSchema } from "../src/v4/scientificSchemas.js";
import { readResearchPromptSection } from "../src/v4/losslessPromptSections.js";
import type { V4ProviderRequest } from "../src/v4/types.js";
import { researchFixtureArtifact, researchFixtureReceipt } from "./helpers/v4ResearchFixture.js";

function request(stageId: string): V4ProviderRequest {
  const schema = researchStageSchema(stageId), artifacts = schema.requiredInputKinds.map(kind => researchFixtureArtifact(kind,
    kind === "program_data_preparation" ? { programPackage: { files: [{ path: "fixture.py", content: "# Synthetic fixture, never executed.\n" }],
      entryPoint: "fixture.py", arguments: [], requirements: [], inputBindings: [], outputContracts: [], smokeChecks: [] } } : { syntheticPromptFixtureOnly: true }));
  if (stageId === "program_execution") artifacts.push({ ...researchFixtureReceipt(artifacts), author: "local_mechanical" });
  return { stageProtocolId: manualResearchProtocol.id, sessionId: "v4-program-reliability", attemptId: `attempt:${stageId}`,
    stageId, kind: "author", modelId: "test-only", inputFingerprint: "a".repeat(64),
    subject: { kind: "source_scope", artifactId: artifacts[0].id }, artifacts, requiredArtifactKinds: [schema.artifactKind],
    repairIssues: [], signal: new AbortController().signal, manualProvider: fixedManualProvider("test-only"), forwardRuntimePolicy: FORWARD_RUNTIME_POLICY_BINDING };
}

for (const stageId of ["programming_plan", "program_data_preparation", "program_execution", "computation_review"]) {
  test(`${stageId}: actual prepared request carries prospective reliability guidance without modifying scientific inputs or response schema`, () => {
    const req = request(stageId), before = JSON.stringify(req), prepared = manualResearchProtocol.prepare(req);
    for (const paragraph of programReliabilityGuidance(stageId, true)) assert(prepared.prompt.includes(paragraph));
    const template = readResearchPromptSection(prepared.prompt, "RESPONSE_STRUCTURE") as Record<string, unknown>;
    assert.deepEqual(template.contentSchema, researchStageSchema(stageId).content);
    assert.deepEqual((template.envelope as { artifacts: { content: unknown }[] }).artifacts[0].content, {});
    assert.equal(prepared.protocolSha256, "92457a4d5f8a6eb54591920de03f72e214cc79cb124cd19845c3dac5d0256755");
    assert.equal(JSON.stringify(req), before);
    assert.equal(prepared.inputBytes, Buffer.byteLength(prepared.prompt));
  });
}

test("planning distinguishes temporary storage from model capacity and uses actual engine default values", () => {
  const text = programReliabilityGuidance("programming_plan", true).join("\n");
  for (const key of ["outputBytes", "outputFiles", "stdoutBytes", "stderrBytes"] as const)
    assert(text.includes(`"${key}":${V4_EXECUTION_DEFAULT_LIMITS[key]}`));
  assert.match(text, /old-plus-new copies/);
  assert.match(text, /defaults, not proof of this run's configured scope/);
  assert.match(text, /Distinguish runtime storage from model input capacity/);
  assert.match(text, /Do not omit required results, narrow the scientific grid, weaken precision or delete failed evidence/i);
});

test("preparation requires actually implemented early checks without granting execution, package rewriting or hidden output exclusions", () => {
  const text = programReliabilityGuidance("program_data_preparation", true).join("\n");
  assert.match(text, /actual entry point before its bulk work/);
  assert.match(text, /not a list of promised or already-passed tests/);
  assert.match(text, /Do not claim execution during preparation/);
  assert.match(text, /after acceptance neither a self-test nor review authorizes rewriting its code/);
  assert.match(text, /historical sidecars may lack these optional fields, which means unavailable rather than unlimited/);
  assert.match(text, /ordinary \.engine HOME\/TEMP\/cache files/);
  assert.match(text, /Do not write or hide results in those exclusions/);
});

test("review distinguishes actual observations, scan error, unknown history and scientific status", () => {
  const text = programReliabilityGuidance("computation_review", true).join("\n");
  assert.match(text, /non_atomic_samples_not_process_peak/);
  assert.match(text, /not an atomic filesystem snapshot or the true continuous process peak/);
  assert.match(text, /missing historical telemetry are not zero/);
  assert.match(text, /non-quota scan errors/);
  assert.match(text, /do not rewrite accepted code or infer publication readiness/);
  for (const caseSpecific of ["CALC1", "CALC2", "Fefferman", "0.02689428", "blackening", "EMD"])
    assert.equal(text.includes(caseSpecific), false, "No scientific answer for the previous case is injected.");
});

test("unbound history and unrelated stages do not acquire a new operational guide", () => {
  for (const stageId of ["programming_plan", "program_data_preparation", "program_execution", "computation_review"]) {
    const req = request(stageId); delete req.forwardRuntimePolicy;
    assert.deepEqual(programReliabilityGuidance(stageId, false), []);
    assert(!manualResearchProtocol.prepare(req).prompt.includes("PROGRAM RELIABILITY"));
  }
  for (const stageId of ["research_target_contract", "derivation_execution", "evidence_synthesis", "final_report"])
    assert.deepEqual(programReliabilityGuidance(stageId, true), []);
});
