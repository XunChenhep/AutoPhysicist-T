// SYNTHETIC / NOT RESEARCH. Exact task-source presentation regression.
// Pure renderMaterialItems and read-only MemoryStore composition; no real task or execution.
// No real task, model, interpreter or source paper. Every compose uses read-only MemoryStore.
import "../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import {
  actionId, fileTypeOf, renderMaterialItems, sha256,
  type DecisionInput, type MaterialItem,
} from "../../src/lightweight/materials.js";
import { currentBuildIdentity } from "../../src/lightweight/identity.js";
import { estimateTokens } from "../../src/lightweight/modelLimits.js";
import { composeRequest, type RequestContext } from "../../src/lightweight/request.js";
import { RESEARCH_NOTE_PATH } from "../../src/lightweight/researchRecords.js";
import { initialRunState } from "../../src/lightweight/state.js";
import { stageDirectory, type StageId } from "../../src/lightweight/stages.js";
import { FileRunStore, StorageIoError } from "../../src/lightweight/store.js";
import { registrationLine, FILE_REGISTRY_PATH } from "../../src/lightweight/userFiles.js";

const NOW = "2026-10-15T00:00:00.000Z", CALL = "call-00000000-0000-4000-8000-000000000129";
const FIXTURE = "SYNTHETIC M129 SOURCE PRESENTATION ONLY - NOT RESEARCH";
const prefix = `\\documentclass{article}\n% ${FIXTURE}\n`;
const SOURCE = `${(prefix + "% Neutral opaque source bytes; no scientific content.\n".repeat(4000)).slice(0, 126249)}\n`;
const UPLOAD = "uploads/file-00000000-0000-4000-8000-000000000001/neutral.tex";
const EXTRACTED = "sources/neutral-archive/member.tex", ARCHIVE = "sources/neutral-archive.tar.gz";
const ALIAS = "same-request compatible identical full bytes carried once at ";
const decision = (fields: Partial<DecisionInput> = {}): DecisionInput => ({ shape: "full", readTool: true, extra: new Set(), revisionCount: 0, ...fields });
const reason = () => "synthetic capacity reason";
function item(path: string, role: MaterialItem["role"], content: string | Buffer = SOURCE, fields: Partial<MaterialItem> = {}): MaterialItem {
  const bytes = Buffer.isBuffer(content) ? Buffer.from(content) : Buffer.from(content);
  return { key: path, role, level: 2, label: `Distinct original provenance ${role} ${path}`, provide: "full", shrinkTo: null, listed: false,
    file: { path, bytes, size: bytes.length, unavailable: null, fileType: fileTypeOf(path, bytes) }, ...fields };
}
const occurrences = (text: string, source = SOURCE) => text.split(source).length - 1;
const payloads = (rendered: ReturnType<typeof renderMaterialItems>, source = SOURCE) => [...rendered.values()].reduce((sum, value) => sum + occurrences(value.text, source), 0);
const snapshot = (store: MemoryStore) => [...store.contents].map(([path, bytes]) => [path, sha256(bytes)]);

class MemoryStore extends FileRunStore {
  readonly contents = new Map<string, Buffer>();
  readonly reads: string[] = [];
  writes = 0;
  constructor() { super("F:/synthetic-m129-main-test-memory-never-created"); }
  put(path: string, value: string | Buffer | object): void {
    this.contents.set(path, Buffer.isBuffer(value) ? Buffer.from(value) : Buffer.from(typeof value === "string" ? value : JSON.stringify(value)));
  }
  override async readBytes(path: string): Promise<Buffer> {
    this.reads.push(path); const bytes = this.contents.get(path);
    if (!bytes) throw new StorageIoError("read", path, Object.assign(new Error("Synthetic missing"), { code: "ENOENT" }));
    return Buffer.from(bytes);
  }
  override async readText(path: string): Promise<string> { return (await this.readBytes(path)).toString("utf8"); }
  override async readJson<T>(path: string): Promise<T> { return JSON.parse(await this.readText(path)) as T; }
  override async readOptionalJson<T>(path: string): Promise<T | null> { return this.contents.has(path) ? this.readJson<T>(path) : null; }
  override async exists(path: string): Promise<boolean> { return this.contents.has(path); }
  override async list(path = ""): Promise<string[]> {
    const start = path ? `${path}/` : "";
    return [...new Set([...this.contents.keys()].filter(key => key.startsWith(start)).map(key => key.slice(start.length).split("/")[0]))];
  }
  override async fileSize(path: string): Promise<number> { return (await this.readBytes(path)).length; }
  override async fileStat(path: string): Promise<{ size: number; mtimeNs: string } | null> {
    const bytes = this.contents.get(path); return bytes ? { size: bytes.length, mtimeNs: "0" } : null;
  }
  override async writeText(): Promise<void> { this.writes++; throw new Error("Memory fixture is read-only"); }
  override async writeJson(): Promise<void> { this.writes++; throw new Error("Memory fixture is read-only"); }
  override async appendText(): Promise<void> { this.writes++; throw new Error("Memory fixture is read-only"); }
}
function fixture(stage: "source_resolution_digest" | "source_formula_ledger", source = SOURCE, extractedBytes = source) {
  const store = new MemoryStore();
  store.put(RESEARCH_NOTE_PATH, `${FIXTURE}\nNo scientific claim or reading certification.\n`);
  store.put(UPLOAD, source); store.put(EXTRACTED, extractedBytes);
  const upload = registrationLine({ fileId: "file-00000000-0000-4000-8000-000000000001", path: UPLOAD, originalName: "neutral.tex", mediaType: "text/x-tex", bytes: Buffer.from(source), at: NOW });
  const extracted = { schemaVersion: 1, event: "registered", fileId: "file-00000000-0000-4000-8000-000000000002", path: EXTRACTED,
    origin: "extracted_from_source", requestedBy: "model", originalName: "member.tex", mediaType: "text/x-tex", bytes: Buffer.byteLength(extractedBytes), sha256: sha256(extractedBytes), at: NOW,
    operation: { opId: "synthetic-extraction", tool: "extract_source", callId: CALL, stageId: "reference_intake" },
    extraction: { from: ARCHIVE, fromSha256: "a".repeat(64), representation: "tex_source", location: "member.tex", extractor: "synthetic-neutral-v1", status: "complete", fileCount: 1 } };
  store.put(FILE_REGISTRY_PATH, `${JSON.stringify(upload)}\n${JSON.stringify(extracted)}\n`);
  const delivered: StageId[] = stage === "source_resolution_digest" ? ["reference_intake"] : ["reference_intake", "source_resolution_digest"];
  for (const previous of delivered) {
    const dir = stageDirectory(previous), bodyPath = `${dir}/body.md`;
    store.put(bodyPath, `${FIXTURE}\nNeutral accepted predecessor ${previous}.\n`);
    store.put(`${dir}/delivery.json`, { bodyPath, files: [], manuscriptFiles: [], callIds: [], stageCallIds: [] });
  }
  const state = { ...initialRunState(NOW), position: { stageId: stage, delivered } };
  const context: RequestContext = { plan: { purpose: "stage" }, offeredTools: ["read_file"], withheld: null, roundsUsed: 0, roundCap: 1,
    answerSoFar: [], continuation: null, toolRounds: [], declaredLimit: { modelId: "synthetic-source-model", inputTokens: 210000 } };
  return { store, state, context };
}
function assertShared(items: MaterialItem[], input = decision()): ReturnType<typeof renderMaterialItems> {
  const rendered = renderMaterialItems(items, input, reason);
  const full = items.filter(value => rendered.get(value.key)!.delivery === "provided"), aliases = items.filter(value => rendered.get(value.key)!.note?.startsWith(ALIAS));
  assert.equal(full.length, 1); assert.equal(aliases.length, items.length - 1); assert.equal(payloads(rendered), 1);
  for (const original of aliases) {
    const value = rendered.get(original.key)!;
    assert.equal(value.delivery, "path_only"); assert.equal(value.ranges, undefined);
    assert.ok(value.text.includes(original.label)); assert.ok(value.listing!.includes(original.file.path));
    assert.ok(value.note!.includes(full[0].file.path)); assert.ok(value.note!.includes(sha256(original.file.bytes!)));
    assert.match(value.note!, /not a claim this path was supplied or read/);
  }
  return rendered;
}

test("M129 exact same-L2 task-source text is shared once, with independent provenance and identities", () => {
  const a = item(UPLOAD, "user_file"), b = item(EXTRACTED, "source_file"), before = [a, b].map(value => ({ ...value, file: { ...value.file, bytes: sha256(value.file.bytes!) } }));
  assertShared([a, b]); assertShared([b, a]);
  assert.deepEqual([a, b].map(value => ({ ...value, file: { ...value.file, bytes: sha256(value.file.bytes!) } })), before);
  assertShared([a, item("sources/another-representation.txt", "source_file")]);
});

test("M129 same-level task-source exception does not broaden program-source or other identity boundaries", () => {
  for (const difference of ["bytes", "level", "program_role", "body", "stderr", "size", "invalid_utf8", "binary", "missing", "path_only", "listed", "declared_range"] as const) {
    const a = item(UPLOAD, "user_file"), b = item(EXTRACTED, "source_file");
    if (difference === "bytes") b.file.bytes = Buffer.from(`${SOURCE.slice(0, -2)}X\n`);
    if (difference === "level") b.level = 3;
    if (difference === "program_role") { a.role = "program_source"; a.file.path = "working/a.py"; b.file.path = "uploads/b.py"; }
    if (difference === "body") b.stageBody = true;
    if (difference === "stderr") b.programStderr = true;
    if (difference === "size") b.file.size = b.file.size! + 1;
    if (difference === "invalid_utf8") for (const value of [a, b]) Object.assign(value.file, { bytes: Buffer.from([0xff, 0xfe]), size: 2, fileType: "text" });
    if (difference === "binary") for (const value of [a, b]) value.file.fileType = "binary";
    if (difference === "missing") b.file.unavailable = "synthetic unavailable";
    if (difference === "path_only") b.file.byPathOnly = true;
    if (difference === "listed") b.listed = true;
    if (difference === "declared_range") { a.level = 3; b.level = 3; b.provide = { lines: [1, 99999] }; }
    for (const value of renderMaterialItems([a, b], decision(), reason).values()) assert.equal(value.note, undefined, difference);
  }
});

test("M129 equal-looking but nonidentical line endings or BOM are never normalized into an alias", () => {
  for (const changed of [SOURCE.replaceAll("\n", "\r\n"), `\uFEFF${SOURCE}`]) {
    const rendered = renderMaterialItems([item(UPLOAD, "user_file"), item(EXTRACTED, "source_file", changed)], decision(), reason);
    for (const value of rendered.values()) { assert.equal(value.delivery, "provided"); assert.equal(value.note, undefined); }
  }
});

test("M129 no reader retains both complete source identities under every shape", () => {
  for (const shape of ["full", "reduced", "paths"] as const) {
    const rendered = renderMaterialItems([item(UPLOAD, "user_file"), item(EXTRACTED, "source_file")], decision({ shape, readTool: false }), reason);
    assert.equal(payloads(rendered), 2);
    for (const value of rendered.values()) { assert.equal(value.delivery, "provided"); assert.equal(value.note, undefined); }
  }
});

test("M129 aliases follow actual full decisions when either identity or both are released", () => {
  const items = [item(UPLOAD, "user_file"), item(EXTRACTED, "source_file")], full = assertShared(items);
  const canonical = items.find(value => full.get(value.key)!.delivery === "provided")!, alias = items.find(value => value !== canonical)!;
  for (const released of [alias, canonical]) {
    const rendered = renderMaterialItems(items, decision({ extra: new Set([actionId({ kind: "level2", key: released.key })]) }), reason);
    assert.equal(rendered.get(released.key)!.delivery, "path_only"); assert.equal(rendered.get(released.key)!.note, undefined);
    const survivor = items.find(value => value !== released)!;
    assert.equal(rendered.get(survivor.key)!.delivery, "provided"); assert.ok(rendered.get(survivor.key)!.text.includes(SOURCE));
    assert.equal(payloads(rendered), 1);
  }
  const paths = renderMaterialItems(items, decision({ shape: "paths" }), reason);
  assert.equal(payloads(paths), 0);
  for (const value of paths.values()) { assert.equal(value.delivery, "path_only"); assert.equal(value.note, undefined); }
});

test("M129 small payload or very long identity metadata never forces a negative local saving", () => {
  for (const [source, suffix] of [["tiny", ""], ["% neutral\n".repeat(50), "long-identity-".repeat(200)]]) {
    const rendered = renderMaterialItems([item(`uploads/${suffix}a.tex`, "user_file", source), item(`sources/${suffix}b.tex`, "source_file", source)], decision(), reason);
    for (const value of rendered.values()) { assert.equal(value.delivery, "provided"); assert.equal(value.note, undefined); }
  }
});

for (const stage of ["source_resolution_digest", "source_formula_ledger"] as const)
  test(`M129 real sources:task compose shares payload without changing provenance or reading at ${stage}`, async () => {
    const { store, state, context } = fixture(stage), before = snapshot(store), registry = store.contents.get(FILE_REGISTRY_PATH)!.toString("utf8");
    const full = await composeRequest(store, state, CALL, currentBuildIdentity().definitionVersion, context);
    const rows = full.inventory.entries.filter(value => [UPLOAD, EXTRACTED].includes(value.path));
    assert.equal(rows.length, 2); assert.deepEqual(rows.map(value => value.role).sort(), ["source_file", "user_file"]);
    assert.equal(rows.filter(value => value.delivery === "provided").length, 1);
    const alias = rows.find(value => value.delivery === "path_only")!;
    assert.ok(alias.note!.startsWith(ALIAS)); assert.equal(alias.ranges, undefined);
    for (const row of rows) { assert.equal(row.level, 2); assert.equal(row.bytes, 126250); assert.equal(row.sha256, sha256(SOURCE)); }
    assert.equal(occurrences(full.text), 1); assert.ok(full.text.includes("User-provided file")); assert.ok(full.text.includes("Extracted text (TeX source, member.tex; requested by the model)"));
    assert.deepEqual(full.limitWalk?.steps, []); assert.equal(full.limitWalk?.stillOver, false);
    // A one-byte-different neutral twin disables aliasing without a special production switch.
    // This comparison does not claim the twin is the same source; the complete-request guard itself remains production logic.
    const twin = fixture(stage, SOURCE, `${SOURCE.slice(0, -2)}X\n`), twinBefore = snapshot(twin.store);
    const unshared = await composeRequest(twin.store, twin.state, CALL, currentBuildIdentity().definitionVersion, twin.context);
    assert.equal(unshared.inventory.entries.filter(value => [UPLOAD, EXTRACTED].includes(value.path) && value.delivery === "provided").length, 2);
    assert.ok(Buffer.byteLength(full.text) < Buffer.byteLength(unshared.text)); assert.ok(estimateTokens(full.text) <= estimateTokens(unshared.text));
    const paths = await composeRequest(store, { ...state, requestShape: "paths" }, CALL, currentBuildIdentity().definitionVersion, context);
    for (const row of paths.inventory.entries.filter(value => [UPLOAD, EXTRACTED].includes(value.path))) { assert.equal(row.delivery, "path_only"); assert.equal(row.note, undefined); }
    assert.equal(occurrences(paths.text), 0);
    assert.equal(store.contents.get(FILE_REGISTRY_PATH)!.toString("utf8"), registry); assert.deepEqual(snapshot(store), before); assert.deepEqual(snapshot(twin.store), twinBefore);
    assert.equal(store.writes, 0); assert.equal(twin.store.writes, 0); assert.equal(store.contents.has("run/reading.jsonl"), false);
  });

test("M129 complete-request overhead can reject an otherwise locally beneficial source alias", async () => {
  let observed = false;
  for (let size = 500; size <= 4000 && !observed; size += 50) {
    const source = `% ${"x".repeat(size)}\n`, { store, state, context } = fixture("source_resolution_digest", source);
    const local = renderMaterialItems([
      item(UPLOAD, "user_file", source, { label: `User-provided file "neutral.tex", added ${NOW}` }),
      item(EXTRACTED, "source_file", source, { label: "Extracted text (TeX source, member.tex; requested by the model)" }),
    ], decision(), reason);
    if (![...local.values()].some(value => value.note?.startsWith(ALIAS))) continue;
    const composed = await composeRequest(store, state, CALL, currentBuildIdentity().definitionVersion, context);
    const rows = composed.inventory.entries.filter(value => [UPLOAD, EXTRACTED].includes(value.path));
    if (rows.every(value => value.delivery === "provided")) {
      observed = true; assert.ok(rows.every(value => value.note === undefined)); assert.equal(occurrences(composed.text, source), 2); assert.equal(store.writes, 0);
    }
  }
  assert.ok(observed, "actual whole-request overhead must override local alias savings without forged path_only entries");
});
