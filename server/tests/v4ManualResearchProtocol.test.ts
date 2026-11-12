import assert from "node:assert/strict";
import test from "node:test";
import { manualResearchProtocol, researchContextArtifacts } from "../src/v4/manualResearchProtocol.js";
import { manualSourceContext } from "../src/v4/manualSourceStages.js";
import { buildSourcePackage } from "../src/v4/sourcePackage.js";
import { prepareExternalEvidence } from "../src/v4/externalEvidence.js";
import { validateV4Result } from "../src/v4/contract.js";
import { V4OperatorActionRequired } from "../src/v4/manualResearchPolicy.js";
import { RESEARCH_STAGE_SCHEMAS } from "../src/v4/scientificSchemas.js";
import { LOSSLESS_CONTEXT_FORMAT } from "../src/v4/losslessContextEncoding.js";
import { readResearchPromptSection } from "../src/v4/losslessPromptSections.js";
import { researchRecord as rec, researchRows as rows } from "../src/v4/scientificScope.js";
import { providedSourceTestResult } from "./helpers/v4ProvidedSourceFixture.js";
import { providedResearchTestResult, researchFixtureArtifact, researchFixtureReceipt, researchFixtureRequest } from "./helpers/v4ResearchFixture.js";
import type { V4Artifact, V4ProviderRequest, V4StageResult } from "../src/v4/types.js";

const capacity = { modelId: "test-only-author", contextTokens: 2_000_000, maxOutputTokens: 32768, safetyTokens: 2048 };
const source = String.raw`\documentclass{article}
\begin{document}
Synthetic protocol fixture, not a paper or result. The real scalars satisfy
\[q=2r\]
There is no calibration or empirical fit in this synthetic source.
\end{document}
`;
async function preparedChain() {
  const seed = await buildSourcePackage({ files: [{ fileName: "main.tex", mediaType: "application/x-tex", contentBase64: Buffer.from(source).toString("base64") }] });
  const artifacts: V4Artifact[] = [{ ...researchFixtureArtifact("source_seed", seed, "reference_intake", "seed"), author: "user_seed" }];
  const cases = new Map<string, { request: V4ProviderRequest; result: V4StageResult }>();
  const requestFor = (stageId: string): V4ProviderRequest => {
    const ordinary = Object.hasOwn(RESEARCH_STAGE_SCHEMAS, stageId) ? researchFixtureRequest(stageId, structuredClone(artifacts)) : {
      stageProtocolId: "manual-research-v1", sessionId: "v4-research-test", attemptId: `attempt-${stageId}`, stageId, kind: "author" as const, modelId: capacity.modelId,
      inputFingerprint: "a".repeat(64), subject: { kind: "source_scope" as const, artifactId: "seed" }, artifacts: structuredClone(artifacts), requiredArtifactKinds: [stageId], repairIssues: [], signal: new AbortController().signal,
    };
    return { ...ordinary, manualProvider: { ...capacity } };
  };
  for (const stage of ["reference_intake", "source_resolution_digest", "source_formula_ledger"]) {
    const request = requestFor(stage);
    let result: V4StageResult;
    if (stage === "reference_intake") result = manualResearchProtocol.localIntake!(request);
    else {
      request.preparedInput = manualResearchProtocol.prepare(request);
      result = manualResearchProtocol.materialize!(providedSourceTestResult(request, manualSourceContext(request)), request);
      assert.deepEqual(manualResearchProtocol.validate(result, request), [], stage);
    }
    const output = result.artifacts[0]; artifacts.push(researchFixtureArtifact(output.kind, output.content, stage));
  }
  const external = prepareExternalEvidence({ category: "literature_document", title: "Synthetic supplied comparator", fileName: "method.txt", mediaType: "text/plain", contentBase64: Buffer.from("Synthetic comparison only: exact symbolic substitution is stated. No real novelty claim or live search.").toString("base64"), observedAt: "2026-09-08T00:00:00Z", accessLevel: "full_text" });
  artifacts.push({ ...researchFixtureArtifact("external_evidence", { schemaVersion: "v4-external-evidence-v1", admission: "operator_supplied", sourceInputFingerprint: "a".repeat(64), record: external }, "literature_survey", "external:method"), author: "local_mechanical" });
  const literatureRequest = requestFor("literature_survey"); literatureRequest.preparedInput = manualResearchProtocol.prepare(literatureRequest);
  const literature: V4StageResult = { schemaVersion: "autophysicist-v4-stage-result-v1", stageId: "literature_survey", disposition: "advance", artifacts: [{ kind: "literature_survey", content: {
    summary: "Test-only supplied literature review.", evidenceScope: "supplied_only", references: [{ evidenceArtifactId: "external:method", locator: "/text", accessLevel: "full_text", topicRelevance: "Toy exact substitution.", findings: "The synthetic comparator permits protocol testing, not a real journal claim.", limitations: ["Synthetic evidence."] }], searchRecords: [], unresolvedIssues: [], limitationsAndUnknowns: ["No live retrieval."], downstreamUseRules: ["Do not treat a synthetic fixture as novel science."] } }],
    decision: { summary: "Honest supplied-only review.", evidenceIds: ["external:method"], readArtifactIds: literatureRequest.preparedInput.readArtifactIds, unresolvedIssues: [], blockingIssues: [], reviewStatus: "not_required", remainingClaims: "unassessed", remainingContribution: "unassessed" } };
  assert.deepEqual(manualResearchProtocol.validate(literature, literatureRequest), []);
  artifacts.push(researchFixtureArtifact("literature_survey", literature.artifacts[0].content));
  cases.set("literature_survey", { request: literatureRequest, result: literature });
  for (const stage of Object.keys(RESEARCH_STAGE_SCHEMAS)) {
    if (stage === "program_execution") artifacts.push({ ...researchFixtureReceipt(artifacts), author: "local_mechanical" }); // synthetic trust fixture only; no process ran here
    const request = requestFor(stage); request.preparedInput = manualResearchProtocol.prepare(request);
    const result = providedResearchTestResult(request);
    cases.set(stage, { request, result });
    const output = result.artifacts[0]; artifacts.push(researchFixtureArtifact(output.kind, output.content, stage));
  }
  return cases;
}
const cases = await preparedChain();

function promptValue(prompt: string, name: string): unknown {
  return readResearchPromptSection(prompt, name);
}

test("actual manual protocol prepares/validates 21 scientific fixture stages from an actual uploaded Source package", () => {
  for (const [stage, item] of cases) {
    assert.deepEqual(manualResearchProtocol.validate(item.result, item.request), [], stage);
    assert.doesNotThrow(() => validateV4Result(JSON.stringify(item.result), item.request), stage);
    assert.equal(item.request.preparedInput!.inputBytes, Buffer.byteLength(item.request.preparedInput!.prompt));
    assert.ok(item.request.preparedInput!.prompt.includes("RESPONSE_STRUCTURE"));
  }
});

test("manual decision guidance uses supplied read evidence and does not invite output self-citations", () => {
  for (const [stage, item] of cases) {
    const prepared = item.request.preparedInput!;
    const template = promptValue(prepared.prompt, "RESPONSE_STRUCTURE") as {
      envelope: { decision: { evidenceIds: string; readArtifactIds: string[] } };
    };
    assert.match(template.envelope.decision.evidenceIds, /choose exact supplied IDs.*readArtifactIds.*do not cite the new output artifact/, stage);
    assert.deepEqual(template.envelope.decision.readArtifactIds, prepared.readArtifactIds, stage);
    assert.match(prepared.prompt, /every cited evidence ID must also appear in readArtifactIds/, stage);
    assert.doesNotMatch(template.envelope.decision.evidenceIds, /read or authored/, stage);
    const newId = `${stage}:${item.result.artifacts[0].kind}`;
    assert.ok(!prepared.readArtifactIds.includes(newId), stage);
    const invalid = structuredClone(item.result);
    invalid.decision.evidenceIds.push(newId);
    assert.throws(() => validateV4Result(JSON.stringify(invalid), item.request), /absent from readArtifactIds/, stage);
  }
});
test("a diagnostic closure remains legal without an invented normal stage artifact, but cannot cite omitted identities", () => {
  const original = cases.get("idea_generation")!; const result = structuredClone(original.result);
  result.artifacts = []; result.disposition = "close_evidence_insufficient"; result.decision.reviewStatus = "complete";
  result.decision.remainingClaims = "insufficient"; result.decision.remainingContribution = "insufficient";
  result.decision.unresolvedIssues = ["No adequate real novelty evidence exists in this synthetic context."];
  assert.deepEqual(manualResearchProtocol.validate(result, original.request), []);
  assert.doesNotThrow(() => validateV4Result(JSON.stringify(result), original.request));
  result.decision.readArtifactIds.push("omitted:not-real");
  assert.match(manualResearchProtocol.validate(result, original.request).join(" "), /not supplied/);
});

test("early novelty is prospective while complete evidence and later execution requirements remain intact", () => {
  for (const stage of ["idea_generation", "novelty_context_check", "idea_confirmation"]) {
    const request = cases.get(stage)!.request;
    const prepared = manualResearchProtocol.prepare(request);
    assert.match(prepared.prompt, /eligibility and novelty assessment are prospective/);
    assert.match(prepared.prompt, /not by itself an early ineligibility gate/);
    assert.match(prepared.prompt, /already invalid premise must still be reported/);
    assert.match(prepared.prompt, /Preserve every required field/);
    const decoded = promptValue(prepared.prompt, "AUTHORITY_JSON_WITH_DECLARED_EVIDENCE_REPRESENTATIONS") as V4Artifact[];
    for (const original of researchContextArtifacts(request).filter(item => item.author !== "user_seed" && item.kind !== "external_evidence"))
      assert.deepEqual(decoded.find(item => item.id === original.id), original);
    assert.equal(prepared.protocolSha256, "92457a4d5f8a6eb54591920de03f72e214cc79cb124cd19845c3dac5d0256755");
  }
  const execution = manualResearchProtocol.prepare(cases.get("derivation_execution")!.request);
  assert.ok(!execution.prompt.includes("eligibility and novelty assessment are prospective"));
  assert.match(execution.prompt, /Provide complete algebra, not an outline/);
  assert.match(execution.prompt, /not permission to abridge accepted authorities/);
});
test("context budget failure is explicit and source text never gets a head-window workaround", () => {
  const item = cases.get("idea_generation")!;
  const request = { ...item.request, preparedInput: undefined, manualProvider: { modelId: capacity.modelId, contextTokens: 2048, maxOutputTokens: 1024, safetyTokens: 512 } };
  assert.throws(() => manualResearchProtocol.prepare(request), V4OperatorActionRequired);
});

test("forward support guidance retains the frozen protocol and computation review receives complete earlier mathematical review", () => {
  for (const stage of ["research_target_contract", "derivation_plan", "derivation_review", "data_contract", "computation_review"]) {
    const request = cases.get(stage)!.request, prepared = manualResearchProtocol.prepare(request);
    assert.equal(prepared.protocolSha256, "92457a4d5f8a6eb54591920de03f72e214cc79cb124cd19845c3dac5d0256755");
    if (stage === "data_contract") assert.match(prepared.prompt, /not a metadata artifact ID/);
    else if (stage !== "computation_review") assert.match(prepared.prompt, /before its transitive parents/);
    else {
      assert.match(prepared.prompt, /exactly one dedicated passed checks entry/);
      const original = request.artifacts.find(item => item.kind === "derivation_review")!;
      assert(original); assert(prepared.readArtifactIds.includes(original.id));
      const decoded = promptValue(prepared.prompt, "AUTHORITY_JSON_WITH_DECLARED_EVIDENCE_REPRESENTATIONS") as V4Artifact[];
      assert.deepEqual(decoded.find(item => item.id === original.id), original);
    }
  }
});
test("program execution preparation requires actual admitted engine provenance, never an operator success record", () => {
  const item = cases.get("program_execution")!;
  const artifacts = structuredClone(item.request.artifacts);
  artifacts.find(x => x.id === "external:receipt")!.content.admission = "operator_supplied";
  assert.throws(() => manualResearchProtocol.prepare({ ...item.request, preparedInput: undefined, artifacts }), /awaits an engine-observed receipt/);
});
test("program output ID hints preserve the frozen protocol and exact planned output coverage", () => {
  const schemaBefore = JSON.stringify(RESEARCH_STAGE_SCHEMAS);
  for (const stage of ["programming_plan", "program_data_preparation"]) {
    const item = cases.get(stage)!, before = JSON.stringify(item.request.artifacts);
    const prepared = manualResearchProtocol.prepare(item.request);
    assert.match(prepared.prompt, /algorithms\[\]\.outputs.*stable output IDs|stable output IDs.*algorithms\[\]\.outputs/, stage);
    assert.match(prepared.prompt, /copied exactly to programPackage\.outputContracts\[\]\.id|copy every distinct ID exactly to programPackage\.outputContracts\[\]\.id/, stage);
    assert.match(prepared.prompt, /output descriptions.*algorithms\[\]\.method/, stage);
    assert.match(prepared.prompt, /must preserve all/, stage);
    assert.match(prepared.prompt, /AUTOPHYSICIST_EXECUTION_POLICY_PATH=\.engine\/runtime-policy\.json/, stage);
    assert.match(prepared.prompt, /Periodically reread and honor its current deadline/, stage);
    assert.match(prepared.prompt, /Do not self-renew or hard-code a 600\/900\/1800-second early exit/, stage);
    assert.match(prepared.prompt, /Preserve predeclared scientific sampling ranges, precision\/convergence criteria/, stage);
    assert.match(prepared.prompt, /global resource hard stop/, stage);
    assert.equal(prepared.protocolSha256, "92457a4d5f8a6eb54591920de03f72e214cc79cb124cd19845c3dac5d0256755", stage);
    assert.equal(JSON.stringify(item.request.artifacts), before, stage);
    assert.deepEqual(rec(promptValue(prepared.prompt, "RESPONSE_STRUCTURE")).contentSchema, RESEARCH_STAGE_SCHEMAS[stage].content, stage);
    assert.deepEqual(manualResearchProtocol.validate(item.result, { ...item.request, preparedInput: prepared }), [], stage);
  }
  assert.equal(JSON.stringify(RESEARCH_STAGE_SCHEMAS), schemaBefore);
  assert(!manualResearchProtocol.prepare(cases.get("computation_review")!.request).prompt.includes("AUTOPHYSICIST_EXECUTION_POLICY_PATH="), "Runtime code-authoring detail is not repeated in downstream prompts.");

  const item = cases.get("program_data_preparation")!;
  const renamed = structuredClone(item.result);
  rows(rec(renamed.artifacts[0].content.programPackage).outputContracts)[0].id = "O1-renamed";
  // sameIds now quotes both lists, prints only the clause that fired, and carries the IDs a repair must
  // RESTORE on the trailing reference-only line, which grants no deletion licence. [\s\S] because that
  // line is separated by a real newline.
  assert.match(manualResearchProtocol.validate(renamed, item.request).join(" "),
    /Program package planned output coverage must cover exact accepted IDs; unexpected \["O1-renamed"\];[\s\S]*missing \["O1"\]/);

  const artifacts = structuredClone(item.request.artifacts);
  const planIndex = artifacts.findIndex(artifact => artifact.kind === "programming_plan");
  const plan = artifacts[planIndex];
  rows(plan.content.algorithms)[0].outputs = ["O1", "O2"];
  artifacts[planIndex] = researchFixtureArtifact(plan.kind, plan.content, plan.stageId, plan.id);
  const request: V4ProviderRequest = { ...item.request, artifacts, preparedInput: undefined };
  request.preparedInput = manualResearchProtocol.prepare(request);
  const missingOnly = manualResearchProtocol.validate(item.result, request).join(" ");
  assert.match(missingOnly, /Program package planned output coverage must cover exact accepted IDs;[\s\S]*missing \["O2"\]/);
  assert.doesNotMatch(missingOnly, /unexpected/, "a clause that did not fire is no longer printed");
});
test("selected original authorities remain exact; text bytes may use explicitly declared equivalent representation", () => {
  const item = cases.get("computation_review")!; const before = JSON.stringify(item.request.artifacts);
  const prepared = manualResearchProtocol.prepare(item.request);
  assert.equal(JSON.stringify(item.request.artifacts), before);
  assert.ok(prepared.prompt.includes("complete_byte_equivalent_utf8_text"));
  assert.ok(prepared.prompt.includes('\\"q\\":6'));
  assert.ok(prepared.prompt.includes("raw_bytes_identity_described_not_visually_read"));
  const received = researchContextArtifacts(item.request);
  assert.ok(received.some(x => x.kind === "program_execution"));
  assert.ok(received.some(x => x.id === "external:receipt"));
});
test("numeric-only records cannot masquerade as full-text closest work despite sharing a receipt ID", () => {
  const item = cases.get("novelty_context_check")!; const artifacts = structuredClone(item.request.artifacts);
  rec(artifacts.find(x => x.id === "external:method")!.content.record).accessLevel = "numeric_payload";
  const request = { ...item.request, artifacts };
  request.preparedInput = manualResearchProtocol.prepare(request);
  assert.match(manualResearchProtocol.validate(item.result, request).join(" "), /higher access/);
});
test("independently verified receipt bytes, not metadata-only output prose, constrain computation review", () => {
  const item = cases.get("computation_review")!; const artifacts = structuredClone(item.request.artifacts);
  const receipt = rec(artifacts.find(x => x.id === "external:receipt")!.content.record);
  delete rows(receipt.outputs)[0].text;
  const request = { ...item.request, artifacts }; request.preparedInput = manualResearchProtocol.prepare(request);
  assert.ok(request.preparedInput.prompt.includes("raw_binary_omitted_not_read"));
  assert.match(manualResearchProtocol.validate(item.result, request).join(" "), /binary metadata/);
});
test("provenance and historical read lists do not recursively pull unrelated history, while decisive evidence closes transitively", () => {
  const original = cases.get("derivation_review")!; const artifacts = structuredClone(original.request.artifacts);
  const unrelated = researchFixtureArtifact("historical_trace", { text: "Not decisive scientific evidence for this review." }, "reference_intake", "hidden:provenance-only");
  const direct = researchFixtureArtifact("supporting_authority", { text: "Complete directly cited evidence.", evidenceIds: ["needed:transitive"] }, "derivation_execution", "needed:direct");
  const transitive = researchFixtureArtifact("supporting_authority_2", { text: "Complete transitive decisive evidence." }, "derivation_execution", "needed:transitive");
  artifacts.push(unrelated, direct, transitive);
  const derivation = artifacts.find(x => x.kind === "derivation_execution")!;
  derivation.content.summary = unrelated.id;
  derivation.content.sourceReceipt = { inputArtifactId: unrelated.id, evidenceIds: [unrelated.id] };
  derivation.content.readArtifactIds = [unrelated.id];
  derivation.content.reviewedArtifactIds = [unrelated.id];
  rows(derivation.content.stepResults)[0].evidenceIds = ["needed:direct"];
  const selected = researchContextArtifacts({ ...original.request, artifacts });
  assert.equal(selected.some(x => x.id === unrelated.id), false);
  assert.equal(selected.some(x => x.id === direct.id), true);
  assert.equal(selected.some(x => x.id === transitive.id), true);
  for (const kind of ["research_contract_bundle", "source_formula_ledger", "derivation_plan", "derivation_execution", "data_intake_validation"])
    assert.ok(selected.some(x => x.kind === kind), `${kind} remains complete decisive input`);
  assert.equal(selected.find(x => x.id === direct.id)?.content.text, direct.content.text);
  assert.equal(selected.find(x => x.id === transitive.id)?.content.text, transitive.content.text);
});

test("a Source seed used only as subject identity is explicitly unread while all required accepted authority is reversible", () => {
  const request = cases.get("literature_survey")!.request;
  const before = JSON.stringify(request.artifacts);
  const schemaBefore = JSON.stringify(RESEARCH_STAGE_SCHEMAS);
  const prepared = manualResearchProtocol.prepare(request);
  const selected = researchContextArtifacts(request);
  assert.ok(!prepared.readArtifactIds.includes("seed"));
  assert.ok(!prepared.prompt.includes("COMPLETE_SOURCE_CHUNKS "));
  const omitted = promptValue(prepared.prompt, "OMITTED_IDENTITIES_NOT_READ") as Array<Record<string, unknown>>;
  assert.equal(omitted.find(item => item.id === "seed")?.sha256, request.artifacts.find(item => item.id === "seed")!.sha256);
  assert.match(String(omitted.find(item => item.id === "seed")?.reason), /subject_identity_only_original_source_text_not_read/);
  const manifest = promptValue(prepared.prompt, "READ_MANIFEST") as Array<Record<string, unknown>>;
  const decoded = promptValue(prepared.prompt, "AUTHORITY_JSON_WITH_DECLARED_EVIDENCE_REPRESENTATIONS") as V4Artifact[];
  for (const kind of ["source_resolution_digest", "source_formula_ledger", "reference_intake"]) {
    const original = selected.find(item => item.kind === kind)!;
    assert.deepEqual(decoded.find(item => item.id === original.id), original, `${kind} retains every field and scientific finding`);
    assert.equal(manifest.find(item => item.id === original.id)?.contextEncoding, LOSSLESS_CONTEXT_FORMAT);
    assert.equal(manifest.find(item => item.id === original.id)?.representation, "complete_json_losslessly_encoded");
  }
  const receipt = selected.find(item => item.kind === "reference_intake")!.content.sourceReceipt;
  assert.deepEqual(prepared.sourceReceipts, [receipt], "the complete accepted source receipt remains traceable without claiming a seed reread");
  for (const original of selected.filter(item => item.kind === "external_evidence")) {
    const projected = decoded.find(item => item.id === original.id)!;
    assert.equal(rec(projected.content.record).text, rec(original.content.record).text, "every supplied external text byte remains represented");
  }
  assert.equal(JSON.stringify(request.artifacts), before);
  assert.equal(JSON.stringify(RESEARCH_STAGE_SCHEMAS), schemaBefore);
  assert.equal(prepared.protocolSha256, "92457a4d5f8a6eb54591920de03f72e214cc79cb124cd19845c3dac5d0256755", "representation changes do not alter the pinned scientific protocol hash");
});

test("an explicit evidence dependency pulls the complete original seed back through transitive closure", () => {
  const original = cases.get("literature_survey")!.request;
  const artifacts = structuredClone(original.artifacts);
  artifacts.find(item => item.kind === "source_resolution_digest")!.content.evidenceIds = ["support:needs-source"];
  artifacts.push(researchFixtureArtifact("supporting_authority", { evidenceIds: ["seed"], text: "The original source is explicitly required." }, "source_resolution_digest", "support:needs-source"));
  const request = { ...original, artifacts, preparedInput: undefined };
  const prepared = manualResearchProtocol.prepare(request);
  assert.ok(prepared.readArtifactIds.includes("seed"));
  assert.ok(prepared.readArtifactIds.includes("support:needs-source"));
  const sourceContext = manualSourceContext({ ...request, stageId: "source_formula_ledger" });
  assert.deepEqual(promptValue(prepared.prompt, "COMPLETE_SOURCE_CHUNKS"), sourceContext.chunks.map(({ id, text }) => ({ id, text })));
  assert.deepEqual(promptValue(prepared.prompt, "SOURCE_RECEIPT"), sourceContext.sourceReceipt);
  assert.deepEqual(prepared.sourceReceipts, [sourceContext.sourceReceipt]);
  const result = structuredClone(cases.get("literature_survey")!.result);
  result.decision.readArtifactIds = prepared.readArtifactIds.filter(id => id !== "seed");
  assert.throws(() => validateV4Result(JSON.stringify(result), { ...request, preparedInput: prepared }), /exact bound subject/);
  const falsifiedReads = { ...prepared, readArtifactIds: prepared.readArtifactIds.filter(id => id !== "seed") };
  assert.throws(() => validateV4Result(JSON.stringify(result), { ...request, preparedInput: falsifiedReads }), /exact bound subject/, "an explicit seed dependency cannot masquerade as identity-only by deleting a read-manifest entry");
});

test("unread source identity requires exact receipt binding and never bypasses a required seed", () => {
  const item = cases.get("literature_survey")!;
  const prepared = manualResearchProtocol.prepare(item.request);
  assert.doesNotThrow(() => validateV4Result(JSON.stringify(item.result), { ...item.request, preparedInput: prepared }));
  for (const sourceReceipts of [[], [{ ...prepared.sourceReceipts[0], inputArtifactId: "wrong-seed" }],
    [{ ...prepared.sourceReceipts[0], inputArtifactSha256: "f".repeat(64) }]]) {
    assert.throws(() => validateV4Result(JSON.stringify(item.result), { ...item.request, preparedInput: { ...prepared, sourceReceipts } }), /exact bound subject/);
  }
  const artifacts = structuredClone(item.request.artifacts);
  artifacts.find(artifact => artifact.author === "user_seed")!.kind = "source_formula_ledger";
  assert.throws(() => validateV4Result(JSON.stringify(item.result), { ...item.request, artifacts, preparedInput: prepared }), /exact bound subject/, "a required input kind cannot be an unread identity anchor");
  assert.throws(() => validateV4Result(JSON.stringify(item.result), { ...item.request, preparedInput: undefined }), /exact bound subject/);
});

test("reversible context still enforces exact pinned capacity without reserving or mutating anything", () => {
  const original = cases.get("literature_survey")!.request;
  const before = JSON.stringify(original.artifacts);
  const fitting = manualResearchProtocol.prepare(original);
  assert.ok(fitting.inputBytes > 1);
  const request = { ...original, preparedInput: undefined, manualProvider: {
    ...original.manualProvider!, contextTokens: original.manualProvider!.maxOutputTokens + original.manualProvider!.safetyTokens + 1,
  } };
  assert.throws(() => manualResearchProtocol.prepare(request), /No text was truncated and no call was reserved/);
  assert.equal(JSON.stringify(original.artifacts), before);
});
