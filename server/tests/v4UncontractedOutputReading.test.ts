/** Synthetic receipt transport only: no process, provider, filesystem or scientific execution. */
import assert from "node:assert/strict";
import test from "node:test";
import { recoverContextInput, materializeContextReading, CONTEXT_READING_KIND, CONTEXT_READING_VERSION } from "../src/v4/contextEvidenceReading.js";
import { CONTEXT_RECOVERY_BINDING } from "../src/v4/contextRecoveryPolicy.js";
import { evidenceTextRepresentation } from "../src/v4/evidenceTextRepresentation.js";
import { encodeResearchPromptSections, readResearchPromptSection } from "../src/v4/losslessPromptSections.js";
import { executionCanonical, executionHash as hash, validateExecutionSource } from "../src/v4/programPackage.js";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { researchFixtureArtifact as artifact } from "./helpers/v4ResearchFixture.js";
import type { V4Artifact, V4ProviderRequest } from "../src/v4/types.js";
import type { V4PreparedInput } from "../src/v4/stageProtocol.js";

interface Output {
  relativePath: string; outputId?: unknown; sha256: string; bytes: number; contentBase64: string; text?: unknown;
}
const completeText = (relativePath: string, outputId: string | null, text: string): Output => ({
  relativePath, outputId, text, sha256: hash(text), bytes: Buffer.byteLength(text), contentBase64: Buffer.from(text).toString("base64"),
});
const noise = (tag: string, size: number) => Array.from({ length: Math.ceil(size / 65) }, (_, index) => hash(`${tag}:${index}:synthetic-only`)).join("\n");
const INPUT_LIMIT = 420000;

function fixture(stageId = "program_execution", contractCount = 3, largeTextBytes = 170000) {
  const outputs = Array.from({ length: contractCount }, (_, index) => completeText(`outputs/results/output-${index + 1}.txt`, `O${index + 1}`,
    index < 3 ? noise(`O${index + 1}`, largeTextBytes) : noise(`O${index + 1}`, 130)));
  outputs.push(completeText("outputs/.engine/fontlist-v3.11.0.json", null, JSON.stringify({ version: 311, family: "Synthetic 字体", testOnly: true })),
    completeText("outputs/diagnostics/uncontracted.txt", null, "Uncontracted diagnostic: preserve this adverse synthetic observation.\n"));
  const programPackage = {
    files: [{ path: "fixture.py", content: "# Synthetic transport fixture; this code is never executed.\n" }],
    entryPoint: "fixture.py", arguments: [], requirements: [], inputBindings: [], smokeChecks: [],
    outputContracts: outputs.filter(output => output.outputId !== null).map(output => ({ id: output.outputId as string,
      relativePath: output.relativePath.slice("outputs/".length), kind: "text", claimIds: ["C1"] })),
  };
  const pkg = artifact("program_data_preparation", { programPackage });
  const contract = artifact("research_contract_bundle", { question: "Synthetic receipt transport, not scientific evidence." }, "research_target_contract");
  const source = { sessionId: "v4-uncontracted-output-test", stageId: "program_execution" as const,
    inputFingerprint: hash("synthetic checkpoint"), packageArtifactId: pkg.id, packageArtifactSha256: pkg.sha256, programPackage, inputs: [] };
  validateExecutionSource(source);
  const stdout = completeText("logs/stdout.bin", null, "Synthetic execution finished.\n"), stderr = completeText("logs/stderr.bin", null, "");
  delete stdout.outputId; delete stderr.outputId;
  const record: Record<string, unknown> = {
    schemaVersion: "v4-execution-receipt-v1", provenance: "engine_observed_host_execution", isolation: "host_execution_not_sandboxed",
    sessionId: source.sessionId, runId: "run-2", scopeSha256: hash("synthetic scope"), inputFingerprint: source.inputFingerprint,
    packageArtifactId: pkg.id, packageArtifactSha256: pkg.sha256, packageSha256: hash(executionCanonical(programPackage)),
    status: "completed", startedAt: 1, finishedAt: 2, exitCode: 0, signal: null, processStarted: true, processExitConfirmed: true,
    codeFiles: programPackage.files.map(file => ({ relativePath: file.path, bytes: Buffer.byteLength(file.content), sha256: hash(file.content) })),
    inputs: [], outputs, missingOutputIds: [], issues: [], scientificValidation: "not_performed", processTreeTermination: "not_requested",
    stdout: { ...stdout, observedBytes: stdout.bytes, truncated: false },
    stderr: { ...stderr, observedBytes: stderr.bytes, truncated: false },
  };
  record.receiptSha256 = hash(executionCanonical(record));
  const receipt: V4Artifact = { ...artifact("external_evidence", { admission: "engine_observed", record }, "program_execution", "external:uncontracted-receipt"), author: "local_mechanical" };
  const request: V4ProviderRequest = { sessionId: source.sessionId, attemptId: "synthetic-reading-1", stageId, kind: "author", modelId: "synthetic-model",
    inputFingerprint: source.inputFingerprint, subject: { kind: "research_target", artifactId: contract.id }, artifacts: [contract, pkg, receipt],
    requiredArtifactKinds: [stageId], repairIssues: [], signal: new AbortController().signal, manualProvider: fixedManualProvider("synthetic-model"),
    contextRecoveryPolicy: { ...CONTEXT_RECOVERY_BINDING }, contextRecoveryLimit: { stageId, inputBytes: INPUT_LIMIT,
      attemptId: "synthetic-rejected-request", receiptSha256: hash("synthetic rejection") }, remainingReadingBudget: { requests: 8, artifactAccess: 2 } };
  const fields = { readArtifactIds: request.artifacts.map(item => item.id), sourceReceipts: [], responseTemplate: { normalStage: stageId } };
  function packet() {
    // Seal altered synthetic fixtures too, so malformed file metadata is not masked by an unrelated outer-artifact hash failure.
    delete record.receiptSha256; record.receiptSha256 = hash(executionCanonical(record));
    receipt.sha256 = artifact(receipt.kind, receipt.content, receipt.stageId, receipt.id).sha256;
    const selected = request.artifacts.filter(item => fields.readArtifactIds.includes(item.id)).map(evidenceTextRepresentation);
    const prompt = `Synthetic normal stage instructions.\n\n${encodeResearchPromptSections({ AUTHORITY_JSON_WITH_DECLARED_EVIDENCE_REPRESENTATIONS: selected,
      READ_MANIFEST: selected.map(item => ({ id: item.id, sha256: item.sha256, representation: "complete_json" })),
      OMITTED_IDENTITIES_NOT_READ: [], RESPONSE_STRUCTURE: fields.responseTemplate })}`;
    return { prompt, fields };
  }
  function recover() { const prepared = packet(); return recoverContextInput(request, prepared.prompt, prepared.fields); }
  return { request, outputs, receipt, programPackage, fields, packet, recover };
}
type Fixture = ReturnType<typeof fixture>;
type Prepared = ReturnType<typeof recoverContextInput>;
type ReadingUnit = { unitId: string; outputId: string };
function invalidFixture(contractCount = 3) {
  const f = fixture("program_execution", contractCount, 256);
  // Identity/text authentication precedes capacity planning. A small forced-recovery
  // packet exercises those guards without repeatedly encoding half a megabyte.
  f.request.contextRecoveryLimit!.inputBytes = 1;
  return f;
}
const declaredUnits = (prepared: Prepared) => prepared.fields.responseTemplate.units as ReadingUnit[];
function outputViews(f: Fixture, prepared: Prepared): Output[] {
  const authorities = readResearchPromptSection(prepared.prompt, "AUTHORITY_JSON_WITH_DECLARED_EVIDENCE_REPRESENTATIONS") as V4Artifact[];
  return (authorities.find(item => item.id === f.receipt.id)!.content.record as { outputs: Output[] }).outputs;
}
function assertUncontractedPreserved(f: Fixture, prepared: Prepared) {
  const original = (evidenceTextRepresentation(f.receipt).content.record as { outputs: Output[] }).outputs;
  const views = outputViews(f, prepared);
  assert.equal(views.length, f.outputs.length);
  for (const output of original.filter(item => item.outputId === null))
    assert.deepEqual(views.find(item => item.relativePath === output.relativePath), output, `Uncontracted file remains complete: ${output.relativePath}`);
}
function authoredResponse(f: Fixture, prepared: Prepared) {
  return JSON.stringify({ schemaVersion: CONTEXT_READING_VERSION, batchId: prepared.fields.responseTemplate.batchId,
    inputFingerprint: f.request.inputFingerprint, mode: prepared.fields.responseTemplate.mode,
    notes: declaredUnits(prepared).map(unit => {
      const output = f.outputs.find(item => item.outputId === unit.outputId)!;
      assert.equal(typeof output.text, "string");
      return { unitId: unit.unitId, status: "read", findings: "Synthetic authored reading only; no scientific result inferred.",
        limitations: ["Synthetic transport fixture."], excerpts: [{ start: 0, end: 48, text: (output.text as string).slice(0, 48) }] };
    }) });
}
function saveReading(f: Fixture, prepared: Prepared) {
  f.request.preparedInput = { ...prepared.fields, protocolId: "manual-research-v1", prompt: prepared.prompt,
    promptSha256: hash(prepared.prompt) } as V4PreparedInput;
  const response = authoredResponse(f, prepared), reading = materializeContextReading(response, f.request)!;
  assert(reading);
  f.request.artifacts.push(artifact(CONTEXT_READING_KIND, reading.content, f.request.stageId, reading.id));
  return { response, reading, saved: structuredClone(f.request.preparedInput) };
}

test("uncontracted outputs: thirteen exact contracts and multiple null files produce only named reading units", () => {
  const f = fixture("program_execution", 13), original = structuredClone(f.request.artifacts), budget = structuredClone(f.request.remainingReadingBudget);
  const prepared = f.recover();
  assert.equal(f.programPackage.outputContracts.length, 13);
  assert.equal(prepared.fields.responseTemplate.templateKind, CONTEXT_READING_VERSION);
  assert.equal((prepared.fields.responseTemplate.recoveryPlan as { remainingBatches: number }).remainingBatches, 2);
  assert(declaredUnits(prepared).every(unit => typeof unit.outputId === "string" && unit.outputId.startsWith("O")));
  assertUncontractedPreserved(f, prepared);
  assert.deepEqual(f.request.artifacts, original);
  assert.deepEqual(f.request.remainingReadingBudget, budget);
});

test("uncontracted outputs: missing, nonstring, empty and whitespace identities remain invalid", () => {
  for (const invalid of [undefined, 0, false, {}, [], "", " \t"]) {
    const f = invalidFixture();
    if (invalid === undefined) delete f.outputs[3].outputId; else f.outputs[3].outputId = invalid;
    assert.throws(() => f.recover(), /missing or invalid execution output identity/, `Reject ${JSON.stringify(invalid)}`);
  }
});

test("uncontracted outputs: duplicate named identities remain invalid even for binary files", () => {
  const f = invalidFixture(); f.outputs[3].outputId = f.outputs[0].outputId; delete f.outputs[3].text;
  assert.throws(() => f.recover(), /duplicate execution output identities/);
});

test("uncontracted outputs: real hash and byte-length mismatches are rejected for named and null text", () => {
  for (const index of [0, 3]) for (const field of ["sha256", "bytes"] as const) {
    const f = invalidFixture();
    if (field === "sha256") f.outputs[index].sha256 = hash("different bytes"); else f.outputs[index].bytes++;
    assert.throws(() => f.recover(), field === "sha256" ? /immutable execution hash/ : /immutable execution byte length/);
  }
});

test("uncontracted outputs: nontext text fields are not silently treated as binary", () => {
  for (const text of [null, 42, {}, []]) {
    const f = invalidFixture(); f.outputs[3].text = text;
    assert.throws(() => f.recover(), /invalid execution output text representation/);
  }
});

test("uncontracted outputs: empty text is authenticated and binary metadata never establishes text reading", () => {
  const f = fixture("program_execution", 5);
  f.outputs[3] = completeText(f.outputs[3].relativePath, "O4", "");
  const binary = Buffer.from([0, 255, 1, 128]);
  f.outputs[4] = { relativePath: f.outputs[4].relativePath, outputId: "O5", bytes: binary.length,
    sha256: hash(binary), contentBase64: binary.toString("base64") };
  f.outputs.push(completeText("outputs/diagnostics/empty.txt", null, ""),
    { ...f.outputs[4], relativePath: "outputs/.engine/binary-cache.bin", outputId: null });
  const prepared = f.recover();
  assert(declaredUnits(prepared).every(unit => !["O4", "O5"].includes(unit.outputId)));
  const coverage = readResearchPromptSection(prepared.prompt, "CONTEXT_READING_COVERAGE") as { suppliedUnits: ReadingUnit[]; otherUnits: ReadingUnit[] };
  assert.equal(coverage.suppliedUnits.length + coverage.otherUnits.length, 3);
  assertUncontractedPreserved(f, prepared);
  const binaryView = outputViews(f, prepared).find(output => output.outputId === "O5")!;
  assert.equal(binaryView.text, undefined);
  assert.equal((binaryView as Output & { rawRepresentation: { suppliedAs: string } }).rawRepresentation.suppliedAs, "raw_binary_omitted_not_read");
  for (const index of [0, 3]) {
    const invalid = invalidFixture(), output = invalid.outputs[index];
    invalid.outputs[index] = completeText(output.relativePath, output.outputId as string | null, "");
    invalid.outputs[index].sha256 = hash("not empty");
    assert.throws(() => invalid.recover(), /immutable execution hash/);
    invalid.outputs[index].sha256 = hash(""); invalid.outputs[index].bytes = 1;
    assert.throws(() => invalid.recover(), /immutable execution byte length/);
  }
});

test("uncontracted outputs: two readings reach assessment with every named output covered and null files intact", () => {
  const f = fixture(), original = structuredClone(f.request.artifacts), seen = new Set<string>();
  for (let index = 0; index < 2; index++) {
    f.request.attemptId = `synthetic-reading-${index + 1}`;
    f.request.kind = index === 0 ? "author" : "artifact_access";
    f.request.remainingReadingBudget = { requests: 8 - index, artifactAccess: 2 };
    const budget = structuredClone(f.request.remainingReadingBudget), prepared = f.recover();
    assertUncontractedPreserved(f, prepared);
    for (const unit of declaredUnits(prepared)) { assert(!seen.has(unit.outputId)); seen.add(unit.outputId); }
    saveReading(f, prepared);
    assert.deepEqual(f.request.remainingReadingBudget, budget, "Pure preparation/materialization cannot grant quota");
  }
  f.request.attemptId = "synthetic-assessment"; f.request.remainingReadingBudget = { requests: 6, artifactAccess: 1 };
  const assessment = f.recover();
  assert.equal(assessment.fields.responseTemplate.normalStage, "program_execution");
  assert.equal(assessment.fields.responseTemplate.templateKind, undefined);
  assert.deepEqual([...seen].sort(), f.programPackage.outputContracts.map(output => output.id).sort());
  const coverage = readResearchPromptSection(assessment.prompt, "CONTEXT_READING_COVERAGE") as { pendingUnitIds: string[]; units: ReadingUnit[] };
  assert.deepEqual(coverage.pendingUnitIds, []); assert.equal(coverage.units.length, f.programPackage.outputContracts.length);
  assertUncontractedPreserved(f, assessment);
  assert(Buffer.byteLength(assessment.prompt) <= INPUT_LIMIT);
  assert.deepEqual(f.request.artifacts.slice(0, original.length), original);
  assert.deepEqual(f.request.remainingReadingBudget, { requests: 6, artifactAccess: 1 });
});

test("uncontracted outputs: inadequate existing reading quota still fails without changing the budget", () => {
  for (const remaining of [{ requests: 8, artifactAccess: 1 }, { requests: 2, artifactAccess: 2 }]) {
    const f = fixture(); f.request.remainingReadingBudget = structuredClone(remaining);
    assert.throws(() => f.recover(), /remaining original requests=.*material accesses=/);
    assert.deepEqual(f.request.remainingReadingBudget, remaining);
  }
});

test("uncontracted outputs: a huge null file remains counted against context instead of disappearing", () => {
  const f = fixture(); f.outputs[3] = completeText(f.outputs[3].relativePath, null, noise("oversized-null", 600000));
  const packet = f.packet(), original = structuredClone(f.request.artifacts), budget = structuredClone(f.request.remainingReadingBudget);
  assert(Buffer.byteLength(packet.prompt) > INPUT_LIMIT);
  assert.throws(() => recoverContextInput(f.request, packet.prompt, packet.fields), /Context capacity recovery.*cannot fit.*final authorities/);
  assert.deepEqual(f.request.artifacts, original); assert.deepEqual(f.request.remainingReadingBudget, budget);
});

test("uncontracted outputs: saved reading packets replay unchanged and historical policy absence is not migrated", () => {
  const f = fixture(), prepared = f.recover(), { response, reading, saved } = saveReading(f, prepared);
  const before = JSON.stringify(f.request.preparedInput);
  assert.deepEqual(materializeContextReading(response, f.request), reading);
  assert.equal(JSON.stringify(f.request.preparedInput), before);
  assert.deepEqual(f.request.preparedInput, saved);
  assert.equal(hash(saved.prompt), saved.promptSha256);
  const historical = fixture(); delete historical.request.contextRecoveryPolicy;
  const packet = historical.packet();
  assert.equal(recoverContextInput(historical.request, packet.prompt, packet.fields).prompt, packet.prompt);
  assert.equal(historical.request.contextRecoveryPolicy, undefined);
});

test("uncontracted outputs: computation review starts its own full named-output reading coverage", () => {
  const f = fixture(), prepared = f.recover(); saveReading(f, prepared);
  f.request.stageId = "computation_review"; f.request.contextRecoveryLimit!.stageId = "computation_review";
  f.request.attemptId = "synthetic-review-1";
  const review = f.recover();
  assert.equal(review.fields.responseTemplate.mode, "fresh_context_same_model");
  assert.equal((review.fields.responseTemplate.recoveryPlan as { remainingBatches: number }).remainingBatches, 2);
  const coverage = readResearchPromptSection(review.prompt, "CONTEXT_READING_COVERAGE") as { suppliedUnits: ReadingUnit[]; otherUnits: ReadingUnit[] };
  assert.equal(coverage.suppliedUnits.length + coverage.otherUnits.length, f.programPackage.outputContracts.length);
  assertUncontractedPreserved(f, review);
  assert.deepEqual(f.request.remainingReadingBudget, { requests: 8, artifactAccess: 2 });
});
