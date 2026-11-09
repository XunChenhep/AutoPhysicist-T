/** Synthetic whole-paper reading only; no provider, real article or production journal. */
import assert from "node:assert/strict";
import test from "node:test";
import { acquisitionHash } from "../src/v4/acquisitionHttp.js";
import { prepareFullTextReading, materializeFullTextReading, validatedReadingNotes, FULL_TEXT_READING_KIND } from "../src/v4/fullTextReading.js";
import { validatedFullTextResources } from "../src/v4/fullTextResources.js";
import { researchContextArtifacts } from "../src/v4/manualResearchProtocol.js";
import { encodeLosslessContext } from "../src/v4/losslessContextEncoding.js";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import type { V4Artifact, V4ProviderRequest } from "../src/v4/types.js";
import { fixture, admitted, hash, rehash } from "./helpers/v4FullTextResourceFixture.js";
import { workspaceRetrievalBudget } from "../src/v4/workspaceRetrievalBudget.js";

async function requestFor(count = 2, textChars = 0, proactiveRouting = false): Promise<V4ProviderRequest> {
  const f = await fixture({ count, textChars, proactiveRouting }); admitted(f);
  for (const kind of ["research_contract_bundle", "data_need_check", "data_auto_acquisition"]) {
    const artifact: V4Artifact = { id: `${kind}:${kind}`, kind, stageId: kind, content: { summary: "Synthetic authority only." }, author: "externally_supplied", sha256: "" };
    rehash(artifact); f.session.artifacts.push(artifact);
  }
  return { stageProtocolId: "manual-research-v1", sessionId: f.session.id, attemptId: "reading-1", stageId: "data_intake_validation", kind: "author",
    modelId: "test-reading", manualProvider: fixedManualProvider("test-reading"), inputFingerprint: "a".repeat(64),
    subject: { kind: "research_target", artifactId: "research_contract_bundle:research_contract_bundle" }, artifacts: f.session.artifacts,
    requiredArtifactKinds: ["data_intake_validation"], repairIssues: [], signal: new AbortController().signal,
    remainingReadingBudget: { requests: 8, artifactAccess: 2 } };
}
test("full-text reading: exhausted retrieval claims do not block complete reading or grant a tool", async () => {
  const request = await requestFor(1); request.workspaceRetrievalBudget = workspaceRetrievalBudget(4);
  const reading = prepareFullTextReading(request, 1000); assert(reading);
  assert.match(reading.prompt, /TASK RETRIEVAL BUDGET: \{"limit":4,"used":4,"remaining":0\}/);
  assert.match(reading.prompt, /REMAINING READING BUDGET: \{"requests":8,"artifactAccess":2\}/);
  assert.match(reading.prompt, /No retrieval or code execution is authorized/);
  assert.equal((reading.responseTemplate as Record<string, unknown>).workspaceToolCapability, undefined);
  assert.equal(request.remainingReadingBudget!.artifactAccess, 2);
});

function prepare(request: V4ProviderRequest) {
  const result = prepareFullTextReading(request, 1000); assert(result);
  request.preparedInput = { ...result, protocolId: "manual-research-v1", protocolSha256: "a".repeat(64), promptSha256: acquisitionHash(result.prompt),
    inputBytes: Buffer.byteLength(result.prompt), inputTokenUpperBound: Buffer.byteLength(result.prompt), ...request.manualProvider!, estimateKind: "utf8_byte_upper_bound" };
  return result;
}
function answer(request: V4ProviderRequest) {
  const template = request.preparedInput!.responseTemplate as { batchId: string; resources: Array<{resourceArtifactId: string; files: unknown[]}> };
  const resources = validatedFullTextResources(request.artifacts);
  return { schemaVersion: "v4-full-text-reading-result-v1", batchId: template.batchId, inputFingerprint: request.inputFingerprint,
    notes: template.resources.map(item => {
      const resource = resources.find(value => value.artifact.id === item.resourceArtifactId)!, file = resource.files.find(value => value.fileName === "part.tex")!;
      return { resourceArtifactId: item.resourceArtifactId, coverage: item.files, status: "read_with_limitations", comparison: "Synthetic exact-identity fixture, not a science verdict.",
        unitsAndConventions: "No real units claimed.", limitations: ["Synthetic fixture; no visual inspection."], evidenceQuotes: [{fileName: file.fileName, text: file.text}] };
    }) };
}
function record(request: V4ProviderRequest, raw = JSON.stringify(answer(request))) {
  const result = materializeFullTextReading(raw, request); assert(result);
  const artifact: V4Artifact = { ...result, kind: FULL_TEXT_READING_KIND, stageId: "data_intake_validation", author: "externally_supplied", sha256: hash(result.content) };
  request.artifacts.push(artifact); return artifact;
}
test("bounded whole-paper coverage carries complete descriptors, not complete library read claims", async () => {
  const request = await requestFor(), result = prepare(request), resources = validatedFullTextResources(request.artifacts);
  for (const resource of resources) {
    assert(result.readArtifactIds.includes(resource.artifact.id)); assert(!result.readArtifactIds.includes(resource.libraryArtifact.id));
    for (const file of resource.files) assert(result.prompt.includes(JSON.stringify(file.text)));
  }
  assert(result.readArtifactIds.includes(request.subject.artifactId));
  const artifact = record(request); assert.equal(validatedReadingNotes(request.artifacts).length, 2);
  const quote = ((artifact.content.notes as Array<{ evidenceQuotes: unknown[] }>)[0].evidenceQuotes[0]) as {start: number; end: number; text: string};
  assert.equal(quote.start, 0); assert.equal(quote.end, quote.text.length, "Only exact unique offsets are mechanically bound.");
  assert.equal(prepareFullTextReading(request, 1000), null, "Completed reading does not manufacture a final Intake verdict.");
  const selected = researchContextArtifacts(request);
  assert(selected.includes(artifact)); assert(!selected.some(item => item === resources[0].libraryArtifact));
});
test("six complete large papers require two original counted batches and leave final verdict capacity", async () => {
  const request = await requestFor(6, 100_000), first = prepare(request), firstCount = first.responseTemplate.resources.length;
  assert(firstCount > 0 && firstCount < 6); assert(Buffer.byteLength(first.prompt) <= 584000);
  record(request); request.kind = "artifact_access"; request.attemptId = "reading-2";
  request.inputFingerprint = "b".repeat(64); request.remainingReadingBudget = {requests: 7, artifactAccess: 2};
  const second = prepare(request); assert.equal(second.responseTemplate.resources.length, 6-firstCount);
  record(request); assert.equal(validatedReadingNotes(request.artifacts).length, 6); assert.equal(prepareFullTextReading(request, 1000), null);
});

test("successful resource routing still requires the actual whole-paper API read and cannot hide directly cited originals", async () => {
  const request = await requestFor(2, 100000, true), originals = structuredClone(request.artifacts);
  assert.equal(validatedReadingNotes(request.artifacts).length, 0);
  const packet = prepare(request), resources = validatedFullTextResources(request.artifacts);
  assert.equal(packet.responseTemplate.resources.length, 2);
  resources.forEach(resource => resource.files.forEach(file => assert(packet.prompt.includes(JSON.stringify(file.text)))));
  const note = record(request);
  assert.equal(validatedReadingNotes(request.artifacts).length, 2);
  assert.deepEqual(request.artifacts.slice(0, originals.length), originals);
  assert.equal(prepareFullTextReading(request, 1000), null);
  const selected = researchContextArtifacts(request);
  assert(selected.includes(note)); assert(!selected.includes(resources[0].libraryArtifact));
  resources.forEach(resource => assert(selected.includes(resource.artifact)));
  const acquisition = request.artifacts.find(item => item.kind === "data_auto_acquisition")!;
  acquisition.content.evidenceIds = [resources[0].libraryArtifact.id]; rehash(acquisition);
  assert.throws(() => researchContextArtifacts(request), /directly requires the original full-text library/);
});
test("preflight rejects insufficient remaining calls, final-context overflow and oversized single papers without mutations", async () => {
  const request = await requestFor(6, 100_000); const before = structuredClone(request.artifacts);
  request.remainingReadingBudget = {requests: 2, artifactAccess: 2}; assert.throws(()=>prepare(request),/remaining original call allowance/);
  request.remainingReadingBudget = {requests: 8, artifactAccess: 1}; assert.throws(()=>prepare(request),/remaining original call allowance/);
  request.remainingReadingBudget = {requests: 8, artifactAccess: 2}; assert.throws(()=>prepareFullTextReading(request, 580000),/final Intake authorities/);
  assert.deepEqual(request.artifacts,before);
  assert.equal(request.preparedInput, undefined);
  // Stay below the 512-KiB source-admission limit, but use unique synthetic
  // authority text so exact repeated-text sharing cannot erase the overflow.
  const huge = await requestFor(1, 500_000);
  const authority = huge.artifacts.find(item => item.kind === "research_contract_bundle")!;
  authority.content.exactAuthority = Array.from({ length: 3125 }, (_, index) => acquisitionHash(`synthetic-overflow-authority-${index}`)).join("\n");
  rehash(authority);
  const hugeBefore = structuredClone(huge.artifacts), resources = validatedFullTextResources(huge.artifacts);
  const capacity = huge.manualProvider!, limit = capacity.contextTokens - capacity.maxOutputTokens - capacity.safetyTokens;
  const sourceBytes = resources.flatMap(resource => resource.files).reduce((sum, file) => sum + Buffer.byteLength(file.text), 0);
  const authorities = huge.artifacts.filter(item => ["research_contract_bundle", "data_contract", "data_need_check", "data_auto_acquisition"].includes(item.kind));
  const encodedAuthorityBytes = Buffer.byteLength(JSON.stringify(encodeLosslessContext(authorities.concat(resources.map(resource => resource.artifact)))));
  assert(sourceBytes + encodedAuthorityBytes > limit, "The complete paper plus actual encoded authorities must exceed the fixed input allowance, even before other prompt fields.");
  assert.throws(()=>prepare(huge),/complete individual paper/);
  assert.deepEqual(huge.artifacts, hugeBefore);
  assert.equal(huge.preparedInput, undefined);
});
for (const [name, mutate] of [
  ["wrong fingerprint", (body: ReturnType<typeof answer>) => {body.inputFingerprint="f".repeat(64);}],
  ["missing paper", (body: ReturnType<typeof answer>) => {body.notes.pop();}],
  ["incomplete files", (body: ReturnType<typeof answer>) => {body.notes[0].coverage.pop();}],
  ["changed quote", (body: ReturnType<typeof answer>) => {body.notes[0].evidenceQuotes[0].text += "invented";}],
  ["invented filename", (body: ReturnType<typeof answer>) => {body.notes[0].evidenceQuotes[0].fileName="missing.tex";}],
  ["empty quotes", (body: ReturnType<typeof answer>) => {body.notes[0].evidenceQuotes=[];}],
] as const) test(`reading result rejects ${name}`, async()=>{
  const request=await requestFor();prepare(request);const body=answer(request);mutate(body);
  assert.throws(()=>materializeFullTextReading(JSON.stringify(body),request));assert.equal(validatedReadingNotes(request.artifacts).length,0);
});
test("operator lookalikes and stale hash/coverage cannot establish reading", async()=>{
  const request=await requestFor();prepare(request);const note=record(request), original=structuredClone(note);
  note.author="local_mechanical";assert.equal(validatedReadingNotes(request.artifacts).length,0);
  Object.assign(note,original);note.content.inputFingerprint="f".repeat(64);rehash(note);assert.equal(validatedReadingNotes(request.artifacts).length,0);
  Object.assign(note,structuredClone(original));note.sha256="f".repeat(64);assert.equal(validatedReadingNotes(request.artifacts).length,0);
});
