// SYNTHETIC / NOT RESEARCH. M125 pure metadata provision/provenance regression tests.
// No task/engine/provider, filesystem or scientific bodies are used.
import "../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import type { InputEntry, InputInventory } from "../../src/lightweight/calls.js";
import type { EditRecord } from "../../src/lightweight/edits.js";
import { reviewModeOf, type ReviewMode, type SameAsAuthor } from "../../src/lightweight/reviewMode.js";
import { stageDirectory, type StageId } from "../../src/lightweight/stages.js";
import type { FileRunStore } from "../../src/lightweight/store.js";
import type { CallMeta } from "../../src/lightweight/types.js";

const NOW = "2026-10-14T00:00:00.000Z";
const STAGE: StageId = "computation_review", ORIGIN: StageId = "research_target_contract";
const REVIEW_CALL = "call-00000000-0000-4000-8000-0000000000aa";
const SECOND_CALL = "call-00000000-0000-4000-8000-0000000000cc";
const WRITER = "synthetic-source-writer", REVIEWER = "synthetic-selected-reviewer";
type Provision = InputEntry["delivery"];
const ALL_STATES: Provision[] = ["provided", "partial", "path_only", "missing"];
const LABELS: Record<Provision, string> = {
  provided: "Full contents provided (provided)",
  partial: "Partial contents provided (partial)",
  path_only: "Path/identity only (path_only; no file contents)",
  missing: "Missing (missing; no contents available)",
};
const hash = (raw: Uint8Array) => createHash("sha256").update(raw).digest("hex");

// Only the read-only metadata interface used by reviewModeOf; no real RunStore or disk writes.
class MemoryRecords {
  contents = new Map<string, Buffer>();
  reads: string[] = [];
  writes = 0;
  put(relative: string, value: unknown): void {
    this.contents.set(relative, Buffer.from(typeof value === "string" ? value : `${JSON.stringify(value)}\n`));
  }
  async readOptionalJson<T>(relative: string): Promise<T | null> {
    this.reads.push(relative);
    const raw = this.contents.get(relative);
    return raw ? JSON.parse(raw.toString("utf8")) as T : null;
  }
  async exists(relative: string): Promise<boolean> { this.reads.push(relative); return this.contents.has(relative); }
  async readText(relative: string): Promise<string> {
    this.reads.push(relative);
    const raw = this.contents.get(relative);
    assert.ok(raw, relative);
    return raw.toString("utf8");
  }
  immutable(): never { this.writes++; throw new Error("A review-mode observer must not write."); }
  async writeJson(): Promise<never> { return this.immutable(); }
  async writeText(): Promise<never> { return this.immutable(); }
  async writeBytes(): Promise<never> { return this.immutable(); }
  async appendText(): Promise<never> { return this.immutable(); }
  snapshot(): [string, Buffer][] { return [...this.contents].map(([relative, raw]): [string, Buffer] => [relative, Buffer.from(raw)]); }
}

function meta(callId: string, stageId: StageId, model: string, role: "author" | "reviewer"): CallMeta {
  return { schemaVersion: 1, callId, stageId, status: "received", history: [{ status: "received", at: NOW }],
    model: { id: model }, modelRole: role, channel: "api", author: { kind: "api", declared: false },
    requestShape: "full", preparedAt: NOW, definitionVersion: "synthetic-v1",
    definitionContentSha256: "a".repeat(64), releaseFingerprint: "b".repeat(64) };
}

function fixture(deliveries: readonly Provision[], options: { writers?: string[]; answerModel?: string; omitOrigin?: boolean } = {}) {
  const store = new MemoryRecords(), directory = stageDirectory(ORIGIN);
  const paths = deliveries.map((_, index) => `${directory}/files/artifact-${index}.md`);
  const sourceBytes = paths.map((_, index) => Buffer.from(`SYNTHETIC ORIGINAL ${index} - NOT RESEARCH\n`));
  const entries: InputEntry[] = paths.map((path, index) => ({ role: "stage_material", path, level: 2, fileType: "text", delivery: deliveries[index],
    bytes: deliveries[index] === "missing" ? null : sourceBytes[index].length,
    sha256: deliveries[index] === "missing" ? null : hash(sourceBytes[index]),
    ...(deliveries[index] === "partial" ? { ranges: [{ start: 0, end: 12 }] } : {}) }));
  const inventory: InputInventory = { schemaVersion: 1, callId: REVIEW_CALL, stageId: STAGE,
    requestShape: deliveries.every(state => state === "provided") ? "full" : "paths", entries };
  store.put(`calls/${REVIEW_CALL}/inputs.json`, inventory);
  if (!options.omitOrigin) {
    const writers = options.writers ?? [WRITER];
    const sourceIds = writers.map((writer, index) => {
      const callId = `call-00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`;
      store.put(`calls/${callId}/meta.json`, meta(callId, ORIGIN, writer, "author"));
      return callId;
    });
    store.put(`${directory}/delivery.json`, { schemaVersion: 1, stageId: ORIGIN, bodyPath: `${directory}/body.md`, files: paths,
      manuscriptFiles: [], callIds: sourceIds, stageCallIds: sourceIds, model: { id: writers[0] }, deliveredAt: NOW,
      fileSha256: Object.fromEntries(paths.map((path, index) => [path, hash(sourceBytes[index])])) });
  }
  const reviewCall = meta(REVIEW_CALL, STAGE, options.answerModel ?? REVIEWER, "reviewer");
  store.put(`calls/${REVIEW_CALL}/meta.json`, reviewCall);
  store.put("run/state.json", { synthetic: true, semanticReadingEstablished: "DO NOT INFER FROM THIS FIELD" });
  async function observe(stageCalls: readonly CallMeta[] = [reviewCall], chosen: string | null = REVIEWER): Promise<ReviewMode> {
    const before = store.snapshot();
    try { return await reviewModeOf(store as unknown as FileRunStore, STAGE, stageCalls, chosen); }
    finally {
      assert.deepEqual(store.snapshot(), before, "all original inventory, provenance and state bytes are unchanged");
      assert.equal(store.writes, 0);
      assert.ok(!store.reads.includes("run/state.json"), "no task state is used to infer semantic reading");
      assert.ok(paths.every(path => !store.reads.includes(path)), "no source body is read by this metadata-only observer");
    }
  }
  return { store, paths, sourceBytes, entries, inventory, reviewCall, observe };
}

function section(mode: ReviewMode, state: Provision): string {
  const marker = `${LABELS[state]}: `;
  const start = mode.text.indexOf(marker);
  assert.notEqual(start, -1, state);
  return mode.text.slice(start + marker.length).split(". ")[0];
}
function display(entry: InputEntry): string { return `${entry.path}${entry.sha256 ? ` (sha256 ${entry.sha256.slice(0, 16)})` : ""}`; }
function assertLedger(mode: ReviewMode, f: ReturnType<typeof fixture>, writers: string[] = [WRITER]): void {
  assert.equal(mode.schemaVersion, 1);
  assert.deepEqual(Object.keys(mode).sort(), ["schemaVersion", "stageId", "reviewerModelChosen", "calls", "models", "authorModels", "sameAsAuthor", "text"].sort());
  assert.equal(mode.calls.length, 1);
  assert.equal(mode.calls[0].received.length, f.entries.length);
  for (const [index, version] of mode.calls[0].received.entries()) {
    const entry = f.entries[index];
    assert.deepEqual(version, { path: entry.path, sha256: entry.sha256, bytes: entry.bytes, delivery: entry.delivery,
      role: entry.role, deliveredIn: ORIGIN, writtenBy: writers });
  }
  assert.match(mode.text, /Provision states describe request content, not whether a model read or understood it or whether the material is scientifically valid/);
  assert.match(mode.text, /not an external or independent peer review/);
  assert.ok(!mode.text.includes("Versions received:"), "unqualified received-version header is removed");
}

test("M125 synthetic: all-provided content is listed as full provision without changing schema-1 provenance", async () => {
  const f = fixture(["provided", "provided", "provided", "provided"]), mode = await f.observe();
  assertLedger(mode, f);
  assert.equal(section(mode, "provided"), f.entries.map(display).join(", "));
  for (const state of ALL_STATES.slice(1)) assert.equal(section(mode, state), "none");
  assert.deepEqual([mode.authorModels, mode.models, mode.sameAsAuthor], [[WRITER], [REVIEWER], "different"]);
});

test("M125 synthetic: mixed provision states remain separate; path-only hashes and missing identities are not full content", async () => {
  const f = fixture(ALL_STATES), mode = await f.observe();
  assertLedger(mode, f);
  for (const [index, state] of ALL_STATES.entries()) {
    assert.equal(section(mode, state), display(f.entries[index]));
    for (const other of ALL_STATES.filter(value => value !== state)) assert.ok(!section(mode, other).includes(f.paths[index]));
  }
  assert.deepEqual(mode.calls[0].received.map(version => version.delivery), ALL_STATES);
});

test("M125 synthetic: zero reviewed entries and zero answered calls do not invent provision or authors", async () => {
  const f = fixture([]), mode = await f.observe();
  assertLedger(mode, f);
  for (const state of ALL_STATES) assert.equal(section(mode, state), "none");
  assert.deepEqual([mode.authorModels, mode.models, mode.sameAsAuthor], [[], [REVIEWER], "unknown"]);
  const unanswered = await f.observe([]);
  assert.deepEqual([unanswered.calls, unanswered.models, unanswered.authorModels, unanswered.sameAsAuthor], [[], [], [], "unknown"]);
  assert.match(unanswered.text, /no answered call of this stage is recorded\.$/);
  assert.ok(!unanswered.text.includes("Full contents provided"));
});

test("M125 synthetic: provision wording preserves same/different/mixed/unknown model attribution", async () => {
  const cases: { writers?: string[]; answerModel: string; omitOrigin?: boolean; expected: SameAsAuthor; authorModels: string[] }[] = [
    { writers: [WRITER], answerModel: WRITER, expected: "same", authorModels: [WRITER] },
    { writers: [WRITER], answerModel: REVIEWER, expected: "different", authorModels: [WRITER] },
    { writers: [WRITER, REVIEWER], answerModel: REVIEWER, expected: "mixed", authorModels: [WRITER, REVIEWER] },
    { answerModel: REVIEWER, omitOrigin: true, expected: "unknown", authorModels: [] },
  ];
  for (const item of cases) {
    const f = fixture(ALL_STATES, item), mode = await f.observe();
    assertLedger(mode, f, item.authorModels);
    assert.deepEqual([mode.sameAsAuthor, mode.calls[0].sameAsAuthor, mode.authorModels, mode.models],
      [item.expected, item.expected, item.authorModels, [item.answerModel]]);
    assert.deepEqual([mode.reviewerModelChosen, mode.calls[0].modelRole, mode.calls[0].channel, mode.calls[0].author],
      [REVIEWER, "reviewer", "api", { kind: "api", declared: false }]);
  }
});

test("M125 synthetic: repeated paths in different calls retain both provision states, without inferring a merged full read", async () => {
  const f = fixture(["partial"]), second = meta(SECOND_CALL, STAGE, REVIEWER, "reviewer");
  f.store.put(`calls/${SECOND_CALL}/meta.json`, second);
  f.store.put(`calls/${SECOND_CALL}/inputs.json`, { ...f.inventory, callId: SECOND_CALL,
    entries: f.entries.map(entry => ({ ...entry, delivery: "provided", ranges: undefined })) });
  const mode = await f.observe([f.reviewCall, second]);
  assert.equal(mode.calls.length, 2);
  assert.deepEqual(mode.calls.map(call => call.received[0].delivery), ["partial", "provided"]);
  assert.equal(section(mode, "partial"), display(f.entries[0]));
  assert.equal(section(mode, "provided"), display(f.entries[0]));
  assert.deepEqual([mode.sameAsAuthor, mode.models, mode.authorModels], ["different", [REVIEWER], [WRITER]]);
  assert.match(mode.text, /not whether a model read or understood it/);
});

test("M125 synthetic: changed path-only identity keeps the exact edit-chain attribution without claiming changed contents arrived", async () => {
  const f = fixture(["path_only"], { answerModel: WRITER });
  const changedBytes = Buffer.from("SYNTHETIC CHANGED IDENTITY - NOT RESEARCH\n");
  f.entries[0].sha256 = hash(changedBytes);
  f.entries[0].bytes = changedBytes.length;
  f.store.put(`calls/${REVIEW_CALL}/inputs.json`, f.inventory);
  const edit: EditRecord = { schemaVersion: 1, editId: "synthetic-edit", kind: "edit", path: f.paths[0],
    scope: `${ORIGIN}@${NOW}`, stageId: ORIGIN, version: 2, versionPath: null, sha256: hash(changedBytes),
    bytes: changedBytes.length, editor: "user", at: NOW, previousSha256: hash(f.sourceBytes[0]) };
  f.store.put("run/edits.jsonl", `${JSON.stringify(edit)}\n`);
  const mode = await f.observe([f.reviewCall], null), version = mode.calls[0].received[0];
  assert.equal(version.delivery, "path_only");
  assert.equal(version.changedAfterDelivery, "changed after delivery (user edit v2)");
  assert.deepEqual(version.writtenBy, [WRITER, "changed after delivery (user edit v2)"]);
  assert.deepEqual([mode.sameAsAuthor, mode.authorModels], ["mixed", [WRITER]]);
  assert.equal(section(mode, "provided"), "none");
  assert.equal(section(mode, "path_only"), display(f.entries[0]));
  assert.ok(mode.text.includes(`Inventory identities with other hashes than their delivery wrote: ${f.paths[0]} (changed after delivery (user edit v2)).`));
  assert.ok(!mode.text.includes("Received with other bytes"));
  assert.match(mode.text, /no reviewer model is chosen in the run configuration, so the author model reviews/);
  assert.match(mode.text, /not an external or independent peer review/);
});

