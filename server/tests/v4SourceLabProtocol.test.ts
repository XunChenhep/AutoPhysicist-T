import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { validateV4Result } from "../src/v4/contract.js";
import { buildSourceLabContext, createSourceLabSeed, SOURCE_LAB_PROTOCOL_ID, sourceLabProtocol, sourceLabResultForRequest } from "../src/v4/sourceLabProtocol.js";
import { SOURCE_LAB_DOCUMENT, type SourceLabScenario } from "../src/v4/sourceLabFixture.js";
import { V4SourceLabProvider } from "../src/v4/sourceLabProvider.js";
import type { V4Artifact, V4ProviderRequest, V4StageResult } from "../src/v4/types.js";

const sha = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");
type Json = Record<string, unknown>;
function requestFor(stageId: string, scenario: SourceLabScenario = "success"): V4ProviderRequest {
  const content = createSourceLabSeed(scenario);
  const artifacts: V4Artifact[] = [{ id: "seed", stageId: "reference_intake", kind: "source_seed", content, sha256: sha(JSON.stringify(content)), author: "user_seed" }];
  const base = (id: string): V4ProviderRequest => ({ sessionId: "isolated-source-lab", attemptId: `attempt-${id}`, stageId: id,
    kind: "author", modelId: "fixture-only", inputFingerprint: "a".repeat(64), subject: { kind: "source_scope", artifactId: "seed" },
    artifacts: structuredClone(artifacts), requiredArtifactKinds: [id], repairIssues: [], signal: new AbortController().signal });
  for (const prior of sourceLabProtocol.stageIds) {
    if (prior === stageId) break;
    const request = base(prior);
    const result = sourceLabProtocol.materialize!(sourceLabResultForRequest(request), request);
    assert.deepEqual(sourceLabProtocol.validate(result, request), []);
    const artifact = result.artifacts[0];
    artifacts.push({ id: `${prior}:${prior}`, stageId: prior, ...artifact, sha256: sha(JSON.stringify(artifact.content)), author: prior === "reference_intake" ? "local_mechanical" : "simulated_api" });
  }
  return base(stageId);
}
function accepted(request: V4ProviderRequest): V4StageResult {
  return sourceLabProtocol.materialize!(validateV4Result(JSON.stringify(sourceLabResultForRequest(request)), request), request);
}
function promptJson(prompt: string, label: string): unknown {
  const line = prompt.split("\n\n").find(item => item.startsWith(`${label} `));
  assert.ok(line, label);
  return JSON.parse(line.slice(label.length + 1));
}

for (const stageId of ["source_resolution_digest", "source_formula_ledger", "literature_survey"]) {
  test(`${stageId}: both complete and genuinely unknown examples satisfy the real stage contract after mechanical binding`, () => {
    const request = requestFor(stageId);
    const input = sourceLabProtocol.prepare(request);
    for (const label of ["COMPLETE_RESPONSE_EXAMPLE", "COMPLETE_UNKNOWN_EXAMPLE"]) {
      const raw = promptJson(input.prompt, label);
      const parsed = validateV4Result(JSON.stringify(raw), request);
      const joined = sourceLabProtocol.materialize!(parsed, request);
      assert.deepEqual(sourceLabProtocol.validate(joined, request), []);
      assert.equal(Object.hasOwn(parsed.artifacts[0].content, "sourceReceipt"), false, "known mechanical metadata can be omitted");
      assert.equal(joined.decision.remainingClaims, "unassessed");
      assert.equal(joined.decision.remainingContribution, "unassessed");
    }
    assert.equal(input.inputBytes, Buffer.byteLength(input.prompt, "utf8"));
    assert.equal(input.promptSha256, sha(input.prompt));
    assert.equal(input.inputTokenUpperBound, input.inputBytes);
    assert.equal(input.estimateKind, "utf8_byte_upper_bound");
    assert.equal(input.contextTokens, 65536);
    assert.equal(input.maxOutputTokens, 16384);
    assert.equal(input.safetyTokens, 2048);
    assert.ok(input.inputTokenUpperBound + input.maxOutputTokens + input.safetyTokens <= input.contextTokens);
  });
}

test("actual prompt has full source exactly once, each accepted upstream JSON once, and exact identity/hash receipts", () => {
  for (const stageId of ["source_resolution_digest", "source_formula_ledger", "literature_survey"]) {
    const request = requestFor(stageId);
    const context = buildSourceLabContext(request);
    const input = sourceLabProtocol.prepare(request);
    const chunks = promptJson(input.prompt, "COMPLETE_SOURCE_CHUNKS") as Array<{ id: string; text: string }>;
    assert.deepEqual(chunks, context.chunks.map(({ id, text }) => ({ id, text })));
    for (const chunk of chunks) assert.equal(input.prompt.split(JSON.stringify(chunk.text)).length - 1, 1);
    assert.ok(chunks[0].text.includes("Nothing here establishes novelty."));
    assert.equal(context.sourceReceipt.textSha256, sha(SOURCE_LAB_DOCUMENT.text));
    assert.equal(context.sourceReceipt.textBytes, Buffer.byteLength(SOURCE_LAB_DOCUMENT.text, "utf8"));
    assert.equal(context.sourceReceipt.externalFetchPerformed, false);
    const upstream = promptJson(input.prompt, "ACCEPTED_UPSTREAM_JSON") as Array<Json>;
    assert.deepEqual(upstream, request.artifacts.filter(item => item.author !== "user_seed").map(({ id, kind, sha256, content }) => ({ id, kind, sha256, content })));
    assert.deepEqual(input.readArtifactIds, request.artifacts.map(item => item.id));
    assert.ok(!input.prompt.includes("head-window"));
  }
});

test("Ledger annotations preserve complete multiline displays and every exact inline occurrence without requiring report LaTeX", () => {
  const request = requestFor("source_formula_ledger");
  const context = buildSourceLabContext(request);
  const original = sourceLabResultForRequest(request);
  const joined = sourceLabProtocol.materialize!(original, request);
  const content = joined.artifacts[0].content;
  assert.deepEqual(sourceLabProtocol.validate(joined, request), []);
  const equations = content.equations as Json[];
  assert.equal(equations.length, 2);
  assert.deepEqual(equations.map(row => row.sourceExactTex), context.displayTemplate.map(row => row.sourceExactTex));
  assert.ok(String(equations[1].sourceExactTex).includes("\\\\"));
  assert.ok(String(equations[1].sourceExactTex).includes("\\frac{1}{2}"));
  assert.equal((content.inlineMathEntries as Json[]).length, context.inlineCandidates.length);
  assert.deepEqual(original.artifacts[0].content.equations, (sourceLabResultForRequest(request).artifacts[0].content.equations));
  assert.equal(Object.hasOwn(content, "apiPdfLatex"), false);
  assert.equal(Object.hasOwn(content, "pdfPath"), false);
});

test("conflicting exact TeX, nextStage, receipt, reverse provenance and effective status are rejected instead of overwritten", () => {
  const request = requestFor("source_formula_ledger");
  const mutations: Array<(content: Json) => void> = [
    content => { (content.equations as Json[])[0].sourceExactTex = "x=999"; },
    content => { content.nextStage = "idea_generation"; },
    content => { content.sourceReceipt = { sourceId: "different" }; },
    content => { (content.parametersAndQuantities as Json[])[0].provenanceIds = ["invented-fit"]; },
    content => { (content.equations as Json[])[0].effectiveExecutableStatus = "unreadable"; },
  ];
  for (const mutate of mutations) {
    const result = sourceLabResultForRequest(request);
    mutate(result.artifacts[0].content);
    assert.throws(() => sourceLabProtocol.materialize!(result, request), /conflict|cannot change authored array length/i);
  }
});

test("even identical inline annotations cannot be silently reordered onto different source formulas", () => {
  const request = requestFor("source_formula_ledger");
  const result = sourceLabResultForRequest(request);
  const rows = result.artifacts[0].content.inlineMathEntries as Json[];
  [rows[0], rows[1]] = [rows[1], rows[0]];
  assert.throws(() => sourceLabProtocol.materialize!(result, request), /exact source order/);
});

test("missing scientific explanation is not repaired by mechanical templates", () => {
  const request = requestFor("source_formula_ledger");
  const result = sourceLabResultForRequest(request);
  delete (result.artifacts[0].content.equations as Json[])[0].role;
  const joined = sourceLabProtocol.materialize!(result, request);
  assert.equal(Object.hasOwn((joined.artifacts[0].content.equations as Json[])[0], "role"), false);
  assert.ok(sourceLabProtocol.validate(joined, request).some(issue => issue.includes("role")));
});

test("complete unknown is not incomplete source, fake executable evidence or a science pass", () => {
  const request = requestFor("source_formula_ledger", "unknown");
  const result = accepted(request);
  assert.deepEqual(sourceLabProtocol.validate(result, request), []);
  const content = result.artifacts[0].content;
  assert.equal(content.status, "complete");
  assert.ok((content.equations as Json[]).every(row => row.executableStatus === "partial" && row.effectiveExecutableStatus === "partial"));
  assert.ok((content.parametersAndQuantities as Json[]).every(row => row.computationalUse === "unavailable"));
  result.decision.remainingClaims = "supported";
  assert.ok(sourceLabProtocol.validate(result, request).some(issue => issue.includes("cannot certify")));
  result.decision.remainingClaims = "unassessed";
  content.status = "incomplete_source";
  assert.ok(sourceLabProtocol.validate(result, request).some(issue => issue.includes("cannot advance")));
});

test("literature no execution cannot masquerade as zero hits, new candidate, external fulltext or live novelty review", () => {
  const request = requestFor("literature_survey");
  const result = accepted(request);
  assert.deepEqual(sourceLabProtocol.validate(result, request), []);
  const content = result.artifacts[0].content;
  assert.equal((content.retrievalReceipt as Json).mode, "no_live_retrieval");
  assert.equal((content.retrievalReceipt as Json).liveRetrievalPerformed, false);
  const edits: Array<(item: Json) => void> = [
    item => { (item.retrievalReceipt as Json).mode = "zero_results"; },
    item => { item.referenceAssessments = [{ id: "made-up-paper", role: "core" }]; },
    item => { (item.coverage as Json).fullTextReviewedCandidateIds = ["made-up-paper"]; },
    item => { (item.coverage as Json).liveRetrievalPerformed = true; },
    item => { (item.coverage as Json).noveltyAssessment = "passed"; },
  ];
  for (const edit of edits) {
    const modified = structuredClone(result);
    edit(modified.artifacts[0].content);
    assert.ok(sourceLabProtocol.validate(modified, request).length);
  }
});

test("substituted real source, fabricated retrieval and measured-capability claims cannot enter the fixed mock profile", () => {
  const request = requestFor("source_resolution_digest");
  const mutations: Array<(seed: Json) => void> = [
    seed => { (seed.sourceDocument as Json).text = "arbitrary new real paper"; },
    seed => { (seed.sourceDocument as Json).arxivId = "2512.01836"; },
    seed => { (seed.literatureInput as Json).queries = [{ query: "not executed" }]; },
    seed => { (seed.capability as Json).provenance = "measured_real_provider"; },
    seed => { (seed.capability as Json).contextTokens = 1_000_000; },
  ];
  for (const mutate of mutations) {
    const copy = { ...request, artifacts: structuredClone(request.artifacts) };
    mutate(copy.artifacts[0].content);
    assert.throws(() => sourceLabProtocol.prepare(copy));
  }
  const shrunk = { ...request, artifacts: structuredClone(request.artifacts) };
  (shrunk.artifacts[0].content.capability as Json).contextTokens = 500;
  const input = sourceLabProtocol.prepare(shrunk);
  assert.equal(input.contextTokens, 500);
  assert.ok(input.inputTokenUpperBound > 500, "whole input remains intact for controller predispatch rejection");
});

test("provider requires bound full prompt and never falls back to old mock or spends a Reference Intake call", async () => {
  const provider = new V4SourceLabProvider();
  const request = requestFor("source_resolution_digest");
  await assert.rejects(provider.complete(request), /exact bound/);
  request.preparedInput = sourceLabProtocol.prepare(request);
  assert.equal(request.preparedInput.protocolId, SOURCE_LAB_PROTOCOL_ID);
  assert.deepEqual(JSON.parse(await provider.complete(request)), sourceLabResultForRequest(request));
  request.preparedInput.prompt += "unbound tail";
  await assert.rejects(provider.complete(request), /exact bound/);
  const intake = requestFor("reference_intake");
  intake.preparedInput = sourceLabProtocol.prepare(intake);
  await assert.rejects(provider.complete(intake), /must not dispatch/);
});
