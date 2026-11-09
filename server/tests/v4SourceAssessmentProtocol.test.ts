import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { buildProvidedSourceContext } from "../src/v4/providedSourceProtocol.js";
import { SOURCE_ASSESSMENT_BINDING } from "../src/v4/sourceAssessmentPolicy.js";
import { decodeSourceAssessment, prepareSourceAssessment, validateSourceAssessment } from "../src/v4/sourceAssessmentProtocol.js";
import { validateV4Result } from "../src/v4/contract.js";
import { providedSourceTestRequest, providedSourceTestSeed } from "./helpers/v4ProvidedSourceFixture.js";
import type { V4ProviderRequest } from "../src/v4/types.js";

type Json = Record<string, unknown>;
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const body = () => ({ summary: "Test-only author observation; scientific verification was not performed.", read: "all", questions: [], claims: [], annotations: [], notes: [], limitations: [] });
function fixture(stage = "source_formula_ledger", source?: string, tex = true) {
  const request = providedSourceTestRequest(stage, source === undefined ? undefined : providedSourceTestSeed(source, tex));
  request.stageProtocolId = "manual-research-v1";
  request.sourceAssessmentPolicy = { ...SOURCE_ASSESSMENT_BINDING };
  const context = buildProvidedSourceContext(request);
  request.preparedInput = prepareSourceAssessment(request, context);
  return { request, context };
}
function correction(request: V4ProviderRequest, raw: string) {
  return { ...request, kind: "format_repair" as const, attemptId: "isolated-source-correction", repairIssues: ["Test-only malformed source slot."], responseCorrection: {
    sourceAttemptId: request.attemptId, sourcePromptSha256: request.preparedInput!.promptSha256, sourceInputBytes: request.preparedInput!.inputBytes,
    sourceResponseSha256: sha(raw), sourceResponse: raw, inputFingerprint: request.inputFingerprint, stageId: request.stageId,
    modelId: request.modelId, repairIssuesSha256: sha("test feedback"), authoritySha256: sha("test authorities"), providerSha256: sha("test provider") } };
}
function content(raw: Json, current = fixture()) {
  const result = decodeSourceAssessment(JSON.stringify(raw), current.request, current.context);
  assert.deepEqual(validateSourceAssessment(result, current.request, current.context), []);
  assert.deepEqual(validateV4Result(JSON.stringify(result), current.request), result);
  return result.artifacts[0].content;
}

for (const stage of ["source_resolution_digest", "source_formula_ledger"]) test(`${stage}: zero annotations preserve the entire catalogue without fabricating completeness`, () => {
  const current = fixture(stage), c = content(body(), current);
  assert.equal(c.status, "recorded");
  assert.equal(c.scope, "catalogued_not_scientifically_certified");
  assert.equal((c.coverage as Json).scientificAssessmentStatus, "unassessed");
  assert.equal((c.equations as Json[]).length, current.context.displayTemplate.length);
  assert.equal((c.inlineMathEntries as Json[]).length, current.context.inlineCandidates.length);
  for (const row of [...c.equations as Json[], ...c.inlineMathEntries as Json[]]) {
    assert.equal(row.assessmentStatus, "unassessed");
    assert.equal(row.scientificReview, "not_performed");
    assert.equal(Object.hasOwn(row, "executableStatus"), false);
    assert.equal(Object.hasOwn(row, "role"), false);
  }
});

test("sparse valid annotations preserve exact formula bytes, aliases and authored negative findings", () => {
  const current = fixture(), input = { ...body(), annotations: [{ ref: "F1", role: "A source-reported test relation, not a verified model.", assessment: "partial", missing: ["External validation is absent."] }] };
  const c = content(input, current), row = (c.equations as Json[])[0];
  assert.equal(row.id, current.context.displayTemplate[0].suggestedId);
  assert.equal(row.sourceExactTex, current.context.displayTemplate[0].sourceExactTex);
  assert.equal(row.assessmentStatus, "assessed");
  assert.equal(row.executableStatus, "partial");
  assert.deepEqual(row.missingItems, input.annotations[0].missing);
  assert.equal((c.inlineMathEntries as Json[])[0].assessmentStatus, "unassessed");
  assert.deepEqual((c.sourceAuthoring as Json).authored, input);
  assert.deepEqual((c.sourceAuthoring as Json).merged, input);
  assert.equal((c.sourceAuthoring as Json).raw, JSON.stringify(input));
});

test("conflicting duplicates are all quarantined while another independent valid row survives", () => {
  const c = content({ ...body(), annotations: [
    { ref: "F1", role: "one", assessment: "executable", missing: [] },
    { ref: "F1", role: "incompatible", assessment: "unreadable", missing: ["Unknown source role."] },
    { ref: "I1", role: "Printed symbol.", assessment: "formula_family", missing: [] },
  ] });
  assert.equal((c.equations as Json[])[0].assessmentStatus, "unassessed");
  assert.equal((c.inlineMathEntries as Json[])[0].assessmentStatus, "assessed");
  assert.equal((c.quarantinedAssessments as Json[]).length, 2);
  assert.ok((c.quarantinedAssessments as Json[]).every(row => /Repeated/.test(String(row.reason)) && row.scientificAcceptance === false));
});

test("unknown refs, wrong fields and malformed independent slots never gain bindings or destroy valid observations", () => {
  const input = { ...body(), supported: true, claims: ["Source-reported test claim.", 17], notes: [{ ref: "C1", text: "Author notes an unresolved scientific assumption." }, { ref: "C999", text: "Unbound observation." }],
    annotations: [{ ref: "I1", role: "Source symbol.", assessment: "partial", missing: [] }, { ref: "F999", role: "Wrong source.", assessment: "executable", missing: [] }, { ref: "F1", role: "Missing status." }] };
  const c = content(input);
  assert.deepEqual(c.sourceClaims, [input.claims[0]]);
  assert.equal((c.statementsAndConstraints as Json[]).length, 1);
  assert.match(String((c.statementsAndConstraints as Json[])[0].id), /__note_0001$/);
  assert.equal((c.inlineMathEntries as Json[])[0].assessmentStatus, "assessed");
  assert.equal((c.equations as Json[])[0].assessmentStatus, "unassessed");
  assert.equal((c.quarantinedAssessments as Json[]).length, 5);
  assert.deepEqual((c.sourceAuthoring as Json).authored, input);
  assert.equal(Object.hasOwn(c, "supported"), false);
});

test("quarantined route-shaped fields remain inert raw audit data rather than acquiring routing authority", () => {
  const input = { ...body(), upstreamRoute: "source_resolution_digest", annotations: [
    { ref: "F1", role: "Invalid extra routing field.", assessment: "executable", missing: [], repairRoute: { returnStage: "reference_intake" } },
    { ref: "I1", role: "Independent valid symbol note.", assessment: "partial", missing: [] },
  ] };
  const c = content(input);
  assert.equal((c.quarantinedAssessments as Json[]).length, 2);
  assert.equal((c.equations as Json[])[0].assessmentStatus, "unassessed");
  assert.equal((c.inlineMathEntries as Json[])[0].assessmentStatus, "assessed");
  assert.deepEqual((c.sourceAuthoring as Json).authored, input);
  assert.equal(Object.hasOwn(c, "upstreamRoute"), false);
});

test("missing or false reading is never converted to a read declaration; missing summary remains a genuine repair", () => {
  const { request, context } = fixture();
  for (const input of [{ summary: "test" }, { summary: "test", read: false }, { summary: "test", read: "some" }])
    assert.throws(() => decodeSourceAssessment(JSON.stringify(input), request, context), /truthful read/);
  assert.throws(() => decodeSourceAssessment('{"read":"all"}', request, context), /summary/);
  assert.throws(() => decodeSourceAssessment('not json', request, context), /small JSON/);
});

test("native JSON rejects duplicate member names at every depth before last-key-wins can assert reading or assessment", () => {
  for (const stage of ["source_resolution_digest", "source_formula_ledger"]) {
    const { request, context } = fixture(stage);
    const before = JSON.stringify(request.artifacts);
    for (const raw of [
      '{"summary":"test","read":false,"read":"all"}',
      '{"summary":"test","read":"all","read":false}',
      '{"summary":"test","read":"all","read":"all"}',
      String.raw`{"summary":"test","read":false,"r\u0065ad":"all"}`,
      '{"summary":"test","read":"all","annotations":[{"ref":"F1","role":"test","assessment":"unreadable","assessment":"executable","missing":[]}]}',
      String.raw`{"summary":"test","read":"all","notes":[{"ref":"C1","text":"one","te\u0078t":"two"}]}`,
      '{"summary":"test","read":"all","unknown":[[],{"deep":{"__proto__":false,"__proto__":true}}]}',
    ]) assert.throws(() => decodeSourceAssessment(raw, request, context), /duplicate JSON member names.*complete small JSON object.*not a patch/);
    assert.equal(JSON.stringify(request.artifacts), before);
  }
});

test("separate objects may reuse member names and strings containing JSON punctuation are not scanned as objects", () => {
  const input = { ...body(), summary: 'Literal {"read":false,"read":"all"}, arrays [}], escaped quotes " and backslashes \\ remain text.',
    annotations: [
      { ref: "F1", role: 'Literal "assessment":"a","assessment":"b"', assessment: "partial", missing: ["[]{}", "\\\""] },
      { ref: "I1", role: "Independent object with the same field names.", assessment: "partial", missing: [] },
    ], unknown: [{ same: true }, [null, false, 1.25e-3, { same: false }]] };
  const c = content(input);
  assert.deepEqual((c.sourceAuthoring as Json).authored, input);
  assert.equal((c.equations as Json[])[0].assessmentStatus, "assessed");
  assert.equal((c.inlineMathEntries as Json[])[0].assessmentStatus, "assessed");
});

test("an ambiguous rejected native object permits a complete small correction but cannot be patched or inherited", () => {
  const { request, context } = fixture();
  const original = '{"summary":"conflicting first summary","summary":"conflicting last summary","read":false,"read":"all"}';
  const next = correction(request, original); next.preparedInput = prepareSourceAssessment(next, context);
  assert.throws(() => decodeSourceAssessment('{"patch":{"read":"all"}}', next, context), /duplicate JSON member names/);
  const replacement = JSON.stringify(body()), result = decodeSourceAssessment(replacement, next, context);
  assert.deepEqual(validateSourceAssessment(result, next, context), []);
  const authored = result.artifacts[0].content.sourceAuthoring as Json;
  assert.equal(authored.raw, replacement);
  assert.deepEqual(authored.merged, body());
  assert.equal((authored.correction as Json).sourceResponse, original);
  assert.equal((authored.correction as Json).mode, "full_response_after_unparseable_or_legacy_input");
  const validPrior = correction(request, JSON.stringify({ ...body(), read: false }));
  validPrior.preparedInput = prepareSourceAssessment(validPrior, context);
  assert.throws(() => decodeSourceAssessment('{"patch":{"read":false,"read":"all"}}', validPrior, context), /duplicate JSON member names/);
});

test("the whole prompt contains exact primary source and complete accepted records, not the old authored ledger schema", () => {
  const source = "\uFEFF" + String.raw`\documentclass{article}
\begin{document}
Complete first text. \(x\)
\begin{align}a&=b+1,\\b&=c/2.\end{align}
` + "Complete intervening prose.\n".repeat(350) + String.raw`\(z\)\begin{equation}z=2\end{equation}\end{document}`;
  const { request, context } = fixture("source_formula_ledger", source), prepared = request.preparedInput!;
  const block = (name: string) => JSON.parse(prepared.prompt.split("\n\n").find(part => part.startsWith(`${name} `))!.slice(name.length + 1));
  assert.deepEqual(block("COMPLETE_SOURCE_CHUNKS").map((row: Json) => row.text), context.chunks.map(chunk => chunk.text));
  assert.deepEqual(block("ACCEPTED_UPSTREAM_JSON"), context.inputs.filter(item => item.author !== "user_seed").map(({ id, kind, sha256, content: c }) => ({ id, kind, sha256, content: c })));
  assert.deepEqual(block("SOURCE_RECEIPT"), context.sourceReceipt);
  const refs = block("SOURCE_REFERENCE_DIRECTORY");
  assert.deepEqual(refs.formulas.map((row: Json) => row.tex), context.displayTemplate.map(row => row.sourceExactTex));
  assert.deepEqual(refs.inline.map((row: Json) => row.tex), context.inlineCandidates.map(row => row.sourceExactTex));
  assert.deepEqual(refs.inline.map((row: Json) => row.occurrence), context.inlineCandidates.map(row => row.inlineIndexInChunk));
  assert(refs.formulas.every((row: Json) => !Object.hasOwn(row, "suggestedId") && !Object.hasOwn(row, "templateId")));
  assert.equal(prepared.promptSha256, sha(prepared.prompt));
  assert.equal(prepared.inputBytes, Buffer.byteLength(prepared.prompt));
  assert.equal(prepared.responseTemplate.templateKind, "source_assessment_slots_v1");
  assert.equal(Object.hasOwn(prepared.responseTemplate, "envelope"), false);
  const c = content(body(), { request, context });
  assert.deepEqual((c.equations as Json[]).map(row => row.sourceExactTex), context.displayTemplate.map(row => row.sourceExactTex));
  assert.deepEqual((c.inlineMathEntries as Json[]).map(row => row.sourceExactTex), context.inlineCandidates.map(row => row.sourceExactTex));
});

test("Digest and Ledger have distinct writing purposes without changing the preserved source directory or answer slots", () => {
  const digest = fixture("source_resolution_digest"), ledger = fixture("source_formula_ledger");
  const digestInput = digest.request.preparedInput!, ledgerInput = ledger.request.preparedInput!;
  assert.match(digestInput.prompt, /DIGEST STAGE\..*question, method, inputs and source-reported conclusions/);
  assert.match(digestInput.prompt, /Leave the detailed relation\/dependency inventory to Source Formula Ledger/);
  assert.match(ledgerInput.prompt, /LEDGER STAGE\..*dependencies on exact F\/I refs, variable meanings, units\/conventions/);
  assert.match(ledgerInput.prompt, /do not inherit an upstream verdict or copy all prior annotations/);
  for (const input of [digestInput, ledgerInput]) {
    assert.match(input.prompt, /not a target length or assessment quota/);
    assert.match(input.prompt, /Separate unread material from read-but-unresolved science/);
    assert.doesNotMatch(input.prompt, /assess every entry you can justify|Re-state the assessments you still hold/);
    assert.deepEqual(Object.keys(input.responseTemplate.wireShape as Json), ["summary", "read", "questions", "claims", "annotations", "notes", "limitations"]);
  }
  assert.equal(digestInput.responseTemplate.directorySha256, ledgerInput.responseTemplate.directorySha256);
  for (const current of [digest, ledger]) {
    const c = content({ ...body(), questions: ["Source input conditions remain unresolved."],
      notes: [{ ref: "C1", text: "Relation dependency: a source definition is available; physical units are not stated." }] }, current);
    assert.deepEqual(c.mainQuestions, ["Source input conditions remain unresolved."]);
    assert.equal((c.statementsAndConstraints as Json[])[0].statement, "Relation dependency: a source definition is available; physical units are not stated.");
    assert.equal((c.coverage as Json).scientificAssessmentStatus, "partial");
    assert((c.equations as Json[]).every(row => row.assessmentStatus === "unassessed"));
  }
});

test("older saved Source guidance still decodes with the exact directory and negative findings", () => {
  const { request, context } = fixture();
  request.preparedInput!.responseTemplate.fieldGuidance = { required: "Archived authoring guidance; no new response slots." };
  const raw = JSON.stringify({ ...body(), annotations: [{ ref: "F1", role: "Existing unresolved relation.", assessment: "partial", missing: ["The required input was not supplied."] }] });
  const result = decodeSourceAssessment(raw, request, context);
  assert.deepEqual(validateSourceAssessment(result, request, context), []);
  assert.deepEqual((result.artifacts[0].content.equations as Json[])[0].missingItems, ["The required input was not supplied."]);
  assert.equal((result.artifacts[0].content.sourceAuthoring as Json).raw, raw);
});

test("plain-text source is retained without invented original TeX or a certified empty formula ledger", () => {
  const current = fixture("source_formula_ledger", "A text-only source: a = b + 1.\r\n", false);
  const c = content({ ...body(), notes: [{ ref: "C1", text: "Text states a = b + 1; original TeX is unavailable." }] }, current);
  assert.deepEqual(c.equations, []);
  assert.deepEqual(c.inlineMathEntries, []);
  assert.equal((c.statementsAndConstraints as Json[])[0].scientificReview, "not_performed");
  assert.equal(c.status, "recorded");
});

test("native preparation preserves the frozen task retrieval budget and refuses complete-input capacity overflow", () => {
  const { request, context } = fixture();
  request.workspaceRetrievalBudget = { limit: 4, used: 1, remaining: 3 };
  const prepared = prepareSourceAssessment(request, context);
  assert.deepEqual(prepared.workspaceRetrievalBudget, request.workspaceRetrievalBudget);
  assert.match(prepared.prompt, /TASK RETRIEVAL BUDGET: \{"limit":4,"used":1,"remaining":3\}/);
  assert.throws(() => prepareSourceAssessment({ ...request, manualProvider: { ...request.manualProvider!, contextTokens: 2000, maxOutputTokens: 1000, safetyTokens: 500 } }, context), /capacity/);
  assert.deepEqual(request.workspaceRetrievalBudget, { limit: 4, used: 1, remaining: 3 });
});

test("a bound top-level correction keeps the original raw response and all untouched scientific slots", () => {
  const { request, context } = fixture();
  const original = JSON.stringify({ ...body(), read: false, notes: [{ ref: "C1", text: "Preserve this valid unresolved observation." }] });
  const next = correction(request, original);
  next.preparedInput = prepareSourceAssessment(next, context);
  const raw = '{"patch":{"read":"all"}}', result = decodeSourceAssessment(raw, next, context), c = result.artifacts[0].content;
  assert.deepEqual(validateSourceAssessment(result, next, context), []);
  assert.equal((c.sourceAuthoring as Json).raw, raw);
  const history = (c.sourceAuthoring as Json).correction as Json;
  assert.equal(history.sourceResponse, original);
  assert.equal(history.sourceResponseSha256, sha(original));
  assert.equal((c.statementsAndConstraints as Json[])[0].statement, "Preserve this valid unresolved observation.");
});

test("targeted annotation corrections preserve valid rows and fix only the selected invalid reference", () => {
  const { request, context } = fixture();
  const originalBody = { ...body(), annotations: [{ ref: "F1", role: "Missing status." }, { ref: "I1", role: "Keep me.", assessment: "partial", missing: ["Still unknown."] }, { ref: "F999", role: "Still unbound." }] };
  const original = JSON.stringify(originalBody), next = correction(request, original);
  next.preparedInput = prepareSourceAssessment(next, context);
  const fixed = { ref: "F1", role: "Missing status.", assessment: "partial", missing: ["Unassessed validation."] };
  const result = decodeSourceAssessment(JSON.stringify({ patch: { annotations: [fixed] } }), next, context), c = result.artifacts[0].content;
  assert.deepEqual(validateSourceAssessment(result, next, context), []);
  assert.equal((c.equations as Json[])[0].assessmentStatus, "assessed");
  assert.equal((c.inlineMathEntries as Json[])[0].role, "Keep me.");
  assert.equal((c.quarantinedAssessments as Json[]).length, 1);
  assert.equal(((c.sourceAuthoring as Json).correction as Json).sourceResponse, original);
  assert.throws(() => decodeSourceAssessment(JSON.stringify({ patch: { annotations: [{ ref: "I1", role: "Changed science", assessment: "executable", missing: [] }] } }), next, context), /cannot change valid/);
  assert.throws(() => decodeSourceAssessment(JSON.stringify({ patch: { summary: "Replace science." } }), next, context), /cannot change/);
  assert.throws(() => decodeSourceAssessment(JSON.stringify({ ...body(), summary: "Replace science via full compact answer." }), next, context), /cannot change/);
});

test("notes correction keeps earlier valid observations and refuses to rewrite their scientific text", () => {
  const { request, context } = fixture(), original = JSON.stringify({ ...body(), notes: [{ ref: "C1", text: "Keep source observation." }] });
  const next = correction(request, original); next.preparedInput = prepareSourceAssessment(next, context);
  const result = decodeSourceAssessment('{"patch":{"notes":[{"ref":"C1","text":"Keep source observation."}]}}', next, context);
  assert.equal((result.artifacts[0].content.statementsAndConstraints as Json[]).length, 1);
  assert.throws(() => decodeSourceAssessment('{"patch":{"notes":[{"ref":"C1","text":"Invent a new conclusion."}]}}', next, context), /cannot change valid/);
});

test("patch binding, malformed prior JSON, legacy envelope and policy downgrade attempts fail without authority changes", () => {
  const { request, context } = fixture();
  assert.throws(() => decodeSourceAssessment('{"patch":{"read":"all"}}', request, context), /durable/);
  for (const prior of ["{bad json", '{"schemaVersion":"legacy","artifacts":[]}']) {
    const next = correction(request, prior); next.preparedInput = prepareSourceAssessment(next, context);
    assert.throws(() => decodeSourceAssessment('{"patch":{"read":"all"}}', next, context));
    assert.doesNotThrow(() => decodeSourceAssessment(JSON.stringify(body()), next, context));
  }
  const next = correction(request, JSON.stringify(body())); next.preparedInput = prepareSourceAssessment(next, context);
  next.responseCorrection!.sourceResponseSha256 = "0".repeat(64);
  assert.throws(() => decodeSourceAssessment('{"patch":{"read":"all"}}', next, context), /binding/);
  assert.throws(() => decodeSourceAssessment(JSON.stringify(body()), { ...request, sourceAssessmentPolicy: undefined }, context), /policy/);
  assert.throws(() => decodeSourceAssessment(JSON.stringify(body()), { ...request, preparedInput: { ...request.preparedInput!, responseTemplate: {} } }, context), /template/);
});

test("canonical revalidation rejects changed original bytes, copied hashes, false review and source identity changes", () => {
  const { request, context } = fixture(), result = decodeSourceAssessment(JSON.stringify(body()), request, context);
  const before = JSON.stringify(request.artifacts);
  const changes: Array<(value: typeof result) => void> = [
    value => { (value.artifacts[0].content.equations as Json[])[0].sourceExactTex = "x = fabricated"; },
    value => { value.artifacts[0].content.status = "complete"; },
    value => { (value.artifacts[0].content.sourceAuthoring as Json).responseSha256 = "a".repeat(64); },
    value => { value.decision.remainingClaims = "supported"; },
    value => { (value.artifacts[0].content.equations as Json[])[0].assessmentStatus = "assessed"; },
    value => { value.artifacts[0].content.quarantinedAssessments = [{ fabricated: true }]; },
  ];
  for (const mutate of changes) { const copy = structuredClone(result); mutate(copy); assert.notDeepEqual(validateSourceAssessment(copy, request, context), []); }
  assert.equal(JSON.stringify(request.artifacts), before);
  assert.throws(() => decodeSourceAssessment(JSON.stringify(body()), request, { ...context, displayTemplate: [] }), /directory/);
});
