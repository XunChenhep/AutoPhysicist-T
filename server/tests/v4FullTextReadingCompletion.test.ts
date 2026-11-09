/** Synthetic immutable source fixtures only; no model, scientific task or real HTTP. */
import assert from "node:assert/strict";
import test from "node:test";
import { acquisitionHash } from "../src/v4/acquisitionHttp.js";
import { DATA_SUPPLY_BINDING, LEGACY_DATA_SUPPLY_BINDING } from "../src/v4/dataSupplyPolicy.js";
import { FULL_TEXT_READING_KIND, FULL_TEXT_READING_VERSION, FULL_TEXT_READING_VERSION_V2,
  getPendingFullTextReading, materializeFullTextReading, prepareFullTextReading, readingProgressSummary,
  usableFullTextReadingNotes, validatedReadingNotes } from "../src/v4/fullTextReading.js";
import { validatedFullTextResources } from "../src/v4/fullTextResources.js";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import type { V4Artifact, V4ProviderRequest } from "../src/v4/types.js";
import { admitted, fixture, hash, rehash } from "./helpers/v4FullTextResourceFixture.js";

type Note = { resourceArtifactId: string; resourceSha256: string; coverage: Array<{ fileName: string; sha256: string; bytes: number; utf16Length: number }>;
  completion: "complete" | "incomplete"; incompleteReason: string | null; status: string; comparison: string; unitsAndConventions: string;
  limitations: string[]; evidenceQuotes: Array<{ fileName: string; text: string; start?: number; end?: number }>;
  readRanges: Array<{ fileName: string; sha256: string; utf16Length: number; ranges: Array<{ start: number; end: number }> }>;
  supersedes: null | { artifactId: string; artifactSha256: string; resourceArtifactId: string } };
type Answer = { schemaVersion: string; batchId: string; inputFingerprint: string; notes: Note[] };
async function requestFor(count = 3): Promise<V4ProviderRequest> {
  const f = await fixture({ count }); admitted(f);
  for (const kind of ["research_contract_bundle", "data_need_check", "data_auto_acquisition"]) {
    const authority: V4Artifact = { id: `${kind}:${kind}`, kind, stageId: kind, author: "externally_supplied",
      sha256: "", content: { summary: "Exact synthetic authority; no scientific verdict." } };
    rehash(authority); f.session.artifacts.push(authority);
  }
  return { stageProtocolId: "manual-research-v1", sessionId: f.session.id, attemptId: "completion-1", stageId: "data_intake_validation", kind: "author",
    modelId: "synthetic-reading", manualProvider: fixedManualProvider("synthetic-reading"), inputFingerprint: "a".repeat(64), dataSupplyPolicy: { ...DATA_SUPPLY_BINDING },
    subject: { kind: "research_target", artifactId: "research_contract_bundle:research_contract_bundle" }, artifacts: f.session.artifacts,
    requiredArtifactKinds: ["data_intake_validation"], repairIssues: [], signal: new AbortController().signal,
    remainingReadingBudget: { requests: 8, artifactAccess: 4 } };
}
function prepare(request: V4ProviderRequest) {
  const packet = prepareFullTextReading(request, 1000); assert(packet);
  request.preparedInput = { ...packet, protocolId: "manual-research-v1", protocolSha256: "a".repeat(64), promptSha256: acquisitionHash(packet.prompt),
    inputBytes: Buffer.byteLength(packet.prompt), inputTokenUpperBound: Buffer.byteLength(packet.prompt), ...request.manualProvider!, estimateKind: "utf8_byte_upper_bound" };
  return packet;
}
function answer(request: V4ProviderRequest): Answer {
  const template = request.preparedInput!.responseTemplate as { envelope: Answer }, body = structuredClone(template.envelope);
  const resources = validatedFullTextResources(request.artifacts);
  for (const note of body.notes) {
    const resource = resources.find(item => item.artifact.id === note.resourceArtifactId)!, quoted = resource.files.find(item => item.fileName === "part.tex")!;
    note.completion = "complete"; note.incompleteReason = null; note.status = "read_with_limitations";
    note.comparison = "Synthetic reading with an unresolved normalization, not a publication verdict.";
    note.unitsAndConventions = "Synthetic units only.";
    note.readRanges = note.coverage.map(file => ({ fileName: file.fileName, sha256: file.sha256, utf16Length: file.utf16Length,
      ranges: file.utf16Length ? [{ start: 0, end: file.utf16Length }] : [] }));
    note.evidenceQuotes = [{ fileName: quoted.fileName, text: quoted.text }];
  }
  return body;
}
function partial(note: Note) {
  note.completion = "incomplete"; note.incompleteReason = "Only the first half of the main source was actually read.";
  const main = note.readRanges.find(item => item.fileName === "main.tex")!;
  main.ranges = [{ start: 0, end: Math.floor(main.utf16Length / 2) }];
}
function record(request: V4ProviderRequest, body = answer(request)) {
  const result = materializeFullTextReading(JSON.stringify(body), request); assert(result);
  const artifact: V4Artifact = { ...result, kind: FULL_TEXT_READING_KIND, stageId: request.stageId, author: "externally_supplied", sha256: hash(result.content) };
  request.artifacts.push(artifact); return artifact;
}
function next(request: V4ProviderRequest, number = 2) {
  request.attemptId = `completion-${number}`; request.inputFingerprint = String(number).repeat(64); request.kind = "artifact_access";
  request.remainingReadingBudget = { requests: 8 - number, artifactAccess: 5 - number };
}

test("v2 reading resupplies only unfinished N3 complete text and exact prior notes; appends bound completion without mutation", async () => {
  const request = await requestFor(), originalArtifacts = structuredClone(request.artifacts), packet = prepare(request);
  assert.equal(packet.responseTemplate.templateKind, FULL_TEXT_READING_VERSION_V2);
  const first = answer(request); partial(first.notes[2]); const prior = record(request, first), priorBytes = JSON.stringify(prior);
  const summary = readingProgressSummary(request);
  assert.equal(summary.completeResources, 2); assert.equal(summary.pendingResources, 1);
  assert.equal(summary.resources[2].completion, "incomplete");
  assert(summary.resources[2].readUtf16Length < summary.resources[2].utf16Length);
  assert.deepEqual(getPendingFullTextReading(request).map(item => item.artifact.id), [first.notes[2].resourceArtifactId]);
  next(request); const budget = structuredClone(request.remainingReadingBudget), resumed = prepare(request);
  assert(resumed.readArtifactIds.includes(prior.id)); assert.equal(resumed.responseTemplate.resources.length, 1);
  const sourceLine = resumed.prompt.split("\n\n").find(line => line.startsWith("COMPLETE_SOURCE_FILES "))!;
  const supplied = JSON.parse(sourceLine.slice("COMPLETE_SOURCE_FILES ".length));
  const actual = validatedFullTextResources(request.artifacts)[2];
  assert.equal(supplied.length, 1); assert.equal(supplied[0].resourceArtifactId, actual.artifact.id);
  assert.deepEqual(supplied[0].files.map((file: {fileName: string; text: string}) => ({ fileName: file.fileName, text: file.text })), actual.files);
  assert.match(resumed.prompt, /Never copy inherited ranges into this request/);
  assert(resumed.prompt.includes(prior.sha256)); assert(resumed.prompt.includes(first.notes[2].incompleteReason!));
  const second = answer(request), remaining = second.notes[0].readRanges.find(item => item.fileName === "main.tex")!;
  remaining.ranges = [{ start: Math.floor(remaining.utf16Length / 2), end: remaining.utf16Length }];
  const final = record(request, second);
  assert.deepEqual(second.notes[0].supersedes, { artifactId: prior.id, artifactSha256: prior.sha256, resourceArtifactId: actual.artifact.id });
  assert.equal(validatedReadingNotes(request.artifacts).length, 4); assert.equal(readingProgressSummary(request).pendingResources, 0);
  assert.equal(readingProgressSummary(request).resources[2].latestNoteArtifactId, final.id);
  assert.equal(prepareFullTextReading(request, 1000), null);
  assert.equal(JSON.stringify(prior), priorBytes); assert.deepEqual(request.artifacts.slice(0, originalArtifacts.length), originalArtifacts);
  assert.deepEqual(request.remainingReadingBudget, budget);
  assert.equal(usableFullTextReadingNotes(request.artifacts, true).length, 3);
});

test("a complete scientifically unusable source exits reading and cannot be claimed usable", async () => {
  const request = await requestFor(1); prepare(request); const body = answer(request); body.notes[0].status = "unusable"; record(request, body);
  assert.equal(getPendingFullTextReading(request).length, 0); assert.equal(prepareFullTextReading(request, 1000), null);
  assert.equal(readingProgressSummary(request).resources[0].completion, "complete");
  assert.equal(usableFullTextReadingNotes(request.artifacts).length, 0);
});

for (const [name, mutate, pattern] of [
  ["resource hash", (note: Note) => { note.resourceSha256 = "f".repeat(64); }, /resourceSha256/],
  ["invented predecessor", (note: Note) => { note.supersedes = { artifactId: "other", artifactSha256: "f".repeat(64), resourceArtifactId: note.resourceArtifactId }; }, /supersedes/],
  ["file hash", (note: Note) => { note.readRanges[0].sha256 = "f".repeat(64); }, /exact supplied filename/],
  ["range overflow", (note: Note) => { note.readRanges[0].ranges[0].end++; }, /intervals/],
  ["fractional offsets", (note: Note) => { note.readRanges[0].ranges[0].start = 0.5; }, /intervals/],
  ["range overlap", (note: Note) => { note.readRanges[0].ranges.push({ start: 0, end: 1 }); }, /intervals/],
  ["false complete coverage", (note: Note) => { note.readRanges[0].ranges[0].end--; }, /cannot be complete/],
  ["quote outside current read", (note: Note) => { partial(note); note.readRanges.find(item => item.fileName === "part.tex")!.ranges = []; }, /wholly within ranges/],
  ["partial usable", (note: Note) => { partial(note); note.status = "read_usable_for_comparison"; }, /cannot mark an incomplete reading usable/],
  ["missing incomplete reason", (note: Note) => { partial(note); note.incompleteReason = ""; }, /incompleteReason/],
] as const) test(`v2 rejects ${name} without appending or mutating originals`, async () => {
  const request = await requestFor(1); prepare(request); const body = answer(request), before = structuredClone(request.artifacts);
  mutate(body.notes[0]); assert.throws(() => materializeFullTextReading(JSON.stringify(body), request), pattern);
  assert.deepEqual(request.artifacts, before); assert.equal(validatedReadingNotes(request.artifacts).length, 0);
});

test("continuations reject stale predecessor hashes, forks, changed resources and deleted earlier limitations", async () => {
  const request = await requestFor(1); prepare(request); const first = answer(request); partial(first.notes[0]); const initial = record(request, first);
  next(request); prepare(request); const correct = answer(request);
  for (const mutate of [
    (note: Note) => { note.supersedes!.artifactSha256 = "f".repeat(64); },
    (note: Note) => { note.supersedes!.resourceArtifactId = "another-source"; },
    (note: Note) => { note.supersedes!.artifactId = `reading:${request.attemptId}`; },
    (note: Note) => { note.limitations = []; },
  ]) { const body = structuredClone(correct); mutate(body.notes[0]); assert.throws(() => materializeFullTextReading(JSON.stringify(body), request)); }
  const second = structuredClone(correct); partial(second.notes[0]); const intermediate = record(request, second);
  next(request, 3); prepare(request); const branch = answer(request);
  branch.notes[0].supersedes = { artifactId: initial.id, artifactSha256: initial.sha256, resourceArtifactId: first.notes[0].resourceArtifactId };
  assert.throws(() => materializeFullTextReading(JSON.stringify(branch), request), /supersedes/);
  const good = answer(request), result = record(request, good); assert.equal(validatedReadingNotes(request.artifacts).length, 3);
  intermediate.sha256 = "f".repeat(64);
  assert.equal(validatedReadingNotes(request.artifacts).length, 1, "Breaking one link invalidates its dependent completion.");
  assert.equal(getPendingFullTextReading(request).length, 1); assert.equal(usableFullTextReadingNotes(request.artifacts, true).length, 0);
  assert(result.content.notes);
});

test("an honest zero-read incomplete note is recorded without invented quotes or usability", async () => {
  const request = await requestFor(1); prepare(request); const body = answer(request), note = body.notes[0]; partial(note);
  note.incompleteReason = "Could not read any source section during this call."; note.readRanges.forEach(file => { file.ranges = []; }); note.evidenceQuotes = [];
  record(request, body); assert.equal(readingProgressSummary(request).resources[0].readUtf16Length, 0);
  assert.equal(getPendingFullTextReading(request).length, 1);
});

test("partial reading retains the original budget and leaves the final judgment reserved", async () => {
  const request = await requestFor(1); prepare(request); const first = answer(request); partial(first.notes[0]); record(request, first);
  next(request); request.remainingReadingBudget = { requests: 1, artifactAccess: 1 };
  const before = structuredClone(request.artifacts), budget = structuredClone(request.remainingReadingBudget);
  assert.throws(() => prepareFullTextReading(request, 1000), /remaining original call allowance/);
  assert.deepEqual(request.artifacts, before); assert.deepEqual(request.remainingReadingBudget, budget);
  request.remainingReadingBudget = { requests: 2, artifactAccess: 1 };
  assert.throws(() => prepareFullTextReading(request, 1000), /remaining original call allowance/);
  request.remainingReadingBudget = { requests: 2, artifactAccess: 2 }; assert(prepareFullTextReading(request, 1000));
  assert.throws(() => prepareFullTextReading(request, 584000), /final Intake authorities/);
});

test("historical v1 notes and packets retain old semantics and cannot auto-upgrade to v2 completion", async () => {
  const request = await requestFor(1); request.dataSupplyPolicy = { ...LEGACY_DATA_SUPPLY_BINDING };
  const packet = prepare(request); assert.equal(packet.responseTemplate.templateKind, FULL_TEXT_READING_VERSION);
  const template = request.preparedInput!.responseTemplate as { envelope: Record<string, unknown> }, body = structuredClone(template.envelope);
  const note = (body.notes as Record<string, unknown>[])[0], quoted = validatedFullTextResources(request.artifacts)[0].files[1];
  note.status = "read_with_limitations"; note.comparison = "Historical comparison with partial reading disclosed."; note.unitsAndConventions = "Unresolved.";
  note.limitations = ["Historical v1 cannot identify actual ranges."]; note.evidenceQuotes = [{ fileName: quoted.fileName, text: quoted.text }];
  const old = record(request, body as unknown as Answer), before = JSON.stringify(old);
  assert.equal(prepareFullTextReading(request, 1000), null); assert.equal(usableFullTextReadingNotes(request.artifacts).length, 1);
  assert.equal(usableFullTextReadingNotes(request.artifacts, true).length, 0);
  request.dataSupplyPolicy = { ...DATA_SUPPLY_BINDING }; next(request); const resumed = prepare(request);
  assert.equal(resumed.responseTemplate.templateKind, FULL_TEXT_READING_VERSION_V2);
  assert.equal(readingProgressSummary(request).resources[0].completion, "historical_unverified");
  const proposed = answer(request); proposed.notes[0].readRanges[0].ranges[0].start = 1;
  assert.throws(() => materializeFullTextReading(JSON.stringify(proposed), request), /Historical v1 notes do not establish ranges/);
  record(request, answer(request)); assert.equal(prepareFullTextReading(request, 1000), null); assert.equal(JSON.stringify(old), before);
});

test("note size remains fixed across continuations and old limitations cannot silently disappear", async () => {
  const request = await requestFor(1); const packet = prepare(request); assert.equal(packet.responseTemplate.noteByteLimit, 12000);
  const body = answer(request); body.notes[0].comparison = "x".repeat(12000);
  assert.throws(() => materializeFullTextReading(JSON.stringify(body), request), /12000 limit/);
  assert.equal(validatedReadingNotes(request.artifacts).length, 0);
});

test("a continuation cannot bind old notes that were omitted from its actual prepared authority manifest", async () => {
  const request = await requestFor(1); prepare(request); const first = answer(request); partial(first.notes[0]); const old = record(request, first);
  next(request); prepare(request); request.preparedInput!.readArtifactIds = request.preparedInput!.readArtifactIds.filter(id => id !== old.id);
  assert.throws(() => materializeFullTextReading(JSON.stringify(answer(request)), request), /exact prior reading artifact/);
  assert.equal(readingProgressSummary(request).pendingResources, 1);
});

test("v1 policy leaves its prepared reading prompt byte-identical to the unbound historical route", async () => {
  const request = await requestFor(1); request.dataSupplyPolicy = undefined;
  const historical = prepareFullTextReading(request, 1000); assert(historical);
  request.dataSupplyPolicy = { ...LEGACY_DATA_SUPPLY_BINDING };
  assert.deepEqual(prepareFullTextReading(request, 1000), historical);
});
