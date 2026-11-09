// SYNTHETIC / NOT RESEARCH: UTF-8 request-material ordering and offline composition only.
// No provider, interpreter, tool operation, service or scientific task is used.
import "../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import type { InputEntry } from "../../src/lightweight/calls.js";
import {
  actionId, decideItem, fileTypeOf, ladderActionsAfter, levelTwoLadderOrder, renderItem, sha256, type MaterialItem,
} from "../../src/lightweight/materials.js";
import { estimateTokens } from "../../src/lightweight/modelLimits.js";
import { composeRequest, type RequestContext } from "../../src/lightweight/request.js";
import { RESEARCH_NOTE_PATH } from "../../src/lightweight/researchRecords.js";
import { initialRunState } from "../../src/lightweight/state.js";
import { stageDirectory } from "../../src/lightweight/stages.js";
import { FileRunStore, StorageIoError } from "../../src/lightweight/store.js";
import type { RequestShape } from "../../src/lightweight/types.js";

const FIXTURE = "SYNTHETIC MATERIAL RESIDENCY FIXTURE - NOT RESEARCH";
const NOW = "2026-10-11T00:00:00.000Z";
const CALL = "call-00000000-0000-4000-8000-000000000082";
const REASON = "synthetic declared capacity exceeded; range and path remain available";

function item(key: string, role: MaterialItem["role"], value: string | Buffer, fields: Partial<MaterialItem> = {}): MaterialItem {
  const bytes = Buffer.isBuffer(value) ? value : Buffer.from(value, "utf8");
  return { key, level: 2, role, label: key, file: { path: key, bytes, size: bytes.length, unavailable: null, fileType: fileTypeOf(key, bytes) },
    provide: "full", shrinkTo: null, listed: false, ...fields };
}

/** An independent byte accounting of the actual full/path renderings, including either listing. */
function savedRequestBytes(value: MaterialItem, reason: string): number {
  const bytesOf = (decision: "full" | "path") => {
    const rendered = renderItem(value, decision, reason);
    return Buffer.byteLength(rendered.text, "utf8") + Buffer.byteLength(rendered.listing ?? "", "utf8");
  };
  return bytesOf("full") - bytesOf("path");
}

test("material residency: release a large rendered log before a short direct review object, irrespective of gathered role order", () => {
  const body = item("stages/19-program_execution/body.md", "previous_stage_body", `${FIXTURE}\nShort direct object.\n`);
  const log = item("run/executions/synthetic/stdout.txt", "program_log", Array.from({ length: 160 }, (_, index) => `${index} ${"L".repeat(600)}\n`).join(""));
  const smallResult = item("working/result.json", "program_file", '{"synthetic":true,"status":"failed"}\n');
  assert.ok(savedRequestBytes(log, REASON) > savedRequestBytes(body, REASON));
  assert.ok(savedRequestBytes(body, REASON) > savedRequestBytes(smallResult, REASON));
  assert.deepEqual(levelTwoLadderOrder([body, smallResult, log], REASON).map(value => value.key), [log.key, smallResult.key, body.key]);
  // Mechanical role protection is generic, not a favorable-science/content selector.
  const textA = item("working/first.txt", "stage_material", "A".repeat(1600));
  const textB = item("working/other.txt", "program_source", "B".repeat(3200));
  assert.deepEqual(levelTwoLadderOrder([textA, textB], REASON).map(value => value.key), [textA.key, textB.key]);
});

test("material residency: a huge binary original has a small hex rendering; byte accounting remains exact while source-role protection takes precedence", () => {
  const binary = item("working/massive.npz", "program_file", Buffer.alloc(2_000_000, 7));
  const source = item("working/program.py", "program_source", `${FIXTURE}\n${"print('synthetic')\n".repeat(800)}`);
  assert.ok(binary.file.size! > source.file.size!);
  assert.ok(savedRequestBytes(source, REASON) > savedRequestBytes(binary, REASON));
  assert.deepEqual(levelTwoLadderOrder([binary, source], REASON).map(value => value.key), [binary.key, source.key]);
  const shorterSource = item("working/short.py", "program_source", `${FIXTURE}\nprint('synthetic')\n`);
  assert.ok(savedRequestBytes(source, REASON) > savedRequestBytes(shorterSource, REASON));
  assert.deepEqual(levelTwoLadderOrder([shorterSource, source], REASON), [source, shorterSource], "within one protected role, actual rendered net bytes still order release");
  const excerpt = renderItem(binary, "full", REASON);
  assert.equal(excerpt.delivery, "partial");
  assert.deepEqual(excerpt.ranges, [{ start: 0, end: 64 }, { start: 1_999_936, end: 2_000_000 }]);
  assert.match(excerpt.text, /hex/);
  assert.match(excerpt.listing ?? "", /2,000,000 bytes/);
});

test("material residency: equal UTF-8 net release retains input order; multibyte text is charged in bytes, not characters", () => {
  const a = item("a.md", "stage_material", "x".repeat(2000));
  const b = item("b.md", "previous_stage_file", "y".repeat(2000));
  const c = item("c.md", "previous_stage_file", "z".repeat(2000));
  assert.equal(savedRequestBytes(a, REASON), savedRequestBytes(b, REASON));
  assert.equal(savedRequestBytes(b, REASON), savedRequestBytes(c, REASON));
  assert.deepEqual(levelTwoLadderOrder([c, a, b], REASON), [c, a, b]);
  const protectedSource = item("d.md", "program_source", "z".repeat(2000));
  assert.deepEqual(levelTwoLadderOrder([protectedSource, c, a, b], REASON), [c, a, b, protectedSource]);
  const ascii = item("a.md", "stage_material", "x".repeat(800));
  const unicode = item("b.md", "stage_material", "🔬".repeat(400));
  assert.ok(unicode.file.bytes!.toString("utf8").length <= ascii.file.bytes!.toString("utf8").length);
  assert.ok(savedRequestBytes(unicode, REASON) > savedRequestBytes(ascii, REASON));
  assert.deepEqual(levelTwoLadderOrder([ascii, unicode], REASON), [unicode, ascii]);
});

test("material residency: records summaries remain first, previous body just before manuscripts, and manuscripts last regardless of savings; level three is excluded", () => {
  const summaryA = item("summary-a.md", "records_summary", "s");
  const summaryB = item("summary-b.md", "records_summary", "s".repeat(10_000));
  const manuscriptA = item("paper-a.tex", "manuscript_file", "m".repeat(100_000));
  const manuscriptB = item("paper-b.bib", "manuscript_file", "b");
  const body = item("body.md", "previous_stage_body", "t");
  const source = item("script.py", "program_source", "r".repeat(3000));
  const other = item("other.md", "other_material", "o".repeat(1_000_000), { level: 3 });
  const items = [manuscriptA, body, summaryA, other, source, manuscriptB, summaryB];
  const original = [...items];
  assert.deepEqual(levelTwoLadderOrder(items, REASON), [summaryA, summaryB, source, body, manuscriptA, manuscriptB]);
  assert.deepEqual(items, original, "ordering does not mutate gathered items");
});

test("material residency: a large direct previous-stage body is released after ordinary objects but before manuscript files, and is not permanently resident", () => {
  const body = item("previous/body.md", "previous_stage_body", "direct object\n".repeat(20_000));
  const laterBody = item("previous/extra.md", "previous_stage_body", "extra direct object\n");
  const source = item("working/main.py", "program_source", "source\n".repeat(400));
  const manuscript = item("paper.tex", "manuscript_file", "tiny manuscript\n");
  assert.ok(savedRequestBytes(body, REASON) > savedRequestBytes(source, REASON), "body retention is a generic role boundary, not a scientific or size selector");
  assert.deepEqual(levelTwoLadderOrder([body, manuscript, source, laterBody], REASON), [source, body, laterBody, manuscript]);
  assert.deepEqual(ladderActionsAfter("full", ["full", "reduced", "paths"], [body, manuscript, source, laterBody], 0, true, [], REASON).map(actionId),
    ["level2:working/main.py", "level2:previous/body.md", "level2:previous/extra.md", "level2:paper.tex"]);
  for (const value of [body, laterBody]) assert.equal(decideItem(value, { shape: "paths", readTool: true, revisionCount: 0, extra: new Set() }), "path");
});

test("material residency: listed or missing objects do not become fabricated full text; no-benefit objects remain on the releasable ladder", () => {
  const text = item("source.md", "program_source", "source".repeat(1000));
  const absent = item("absent.md", "stage_material", "", { file: { path: "absent.md", bytes: null, size: null, unavailable: "synthetic unreadable file", fileType: "text" } });
  const listed = item("listed.md", "program_file", "", { listed: true, provide: "path",
    file: { path: "listed.md", bytes: null, size: 10_000_000, unavailable: null, fileType: "text", byPathOnly: true } });
  const ordered = levelTwoLadderOrder([listed, absent, text], REASON);
  assert.deepEqual(ordered, [text, listed, absent], "already-listed and missing objects are zero-release stable ties, regardless of original size");
  assert.equal(renderItem(absent, "path", REASON).delivery, "missing");
  assert.equal(renderItem(listed, "path", REASON).delivery, "path_only");
  assert.deepEqual(new Set(ladderActionsAfter("full", ["full", "reduced", "paths"], [listed, absent, text], 0, true, [], REASON).map(actionId)),
    new Set(["level2:listed.md", "level2:absent.md", "level2:source.md"]));
  const tiny = item("tiny.md", "previous_stage_body", "x");
  assert.ok(savedRequestBytes(tiny, REASON.repeat(20)) < 0, "disclosure overhead can exceed the tiny original; this is not a fixed residency gate");
  assert.deepEqual(levelTwoLadderOrder([tiny], REASON.repeat(20)), [tiny]);
});

test("material residency: shape paths still releases every level-two object with a reader, while no reader excludes all level-two steps", () => {
  const items = [item("summary.md", "records_summary", "summary"), item("body.md", "previous_stage_body", "body"), item("paper.tex", "manuscript_file", "paper")];
  for (const value of items) {
    assert.equal(decideItem(value, { shape: "paths", readTool: true, revisionCount: 0, extra: new Set() }), "path");
    assert.equal(decideItem(value, { shape: "paths", readTool: false, revisionCount: 0, extra: new Set() }), "full");
  }
  assert.deepEqual(new Set(ladderActionsAfter("full", ["full", "reduced", "paths"], items, 0, true).map(actionId)),
    new Set(items.map(value => `level2:${value.key}`)));
  assert.deepEqual(ladderActionsAfter("full", ["full", "reduced", "paths"], items, 0, false), []);
  assert.deepEqual(ladderActionsAfter("paths", ["full", "reduced", "paths"], items, 0, true), []);
});

class ReadOnlyMemoryStore extends FileRunStore {
  readonly contents = new Map<string, Buffer>();
  readonly reads: string[] = [];
  writes = 0;
  constructor() { super("F:/synthetic-material-residency-memory-store-never-created"); }
  put(relative: string, value: string | Buffer | object): void {
    this.contents.set(relative, Buffer.isBuffer(value) ? Buffer.from(value) : Buffer.from(typeof value === "string" ? value : `${JSON.stringify(value)}\n`, "utf8"));
  }
  override async readBytes(relative: string): Promise<Buffer> {
    this.reads.push(relative);
    const bytes = this.contents.get(relative);
    if (!bytes) throw new StorageIoError("read", relative, Object.assign(new Error("Synthetic absent file"), { code: "ENOENT" }));
    return Buffer.from(bytes);
  }
  override async readText(relative: string): Promise<string> { return (await this.readBytes(relative)).toString("utf8"); }
  override async exists(relative: string): Promise<boolean> { return this.contents.has(relative); }
  override async list(): Promise<string[]> { return []; }
  override async fileSize(relative: string): Promise<number> { return (await this.readBytes(relative)).length; }
  override async fileStat(relative: string): Promise<{ size: number; mtimeNs: string } | null> {
    const bytes = this.contents.get(relative);
    return bytes ? { size: bytes.length, mtimeNs: "0" } : null;
  }
  private cannotWrite(): never { this.writes++; throw new Error("Material residency composition must not write"); }
  override async writeText(): Promise<void> { this.cannotWrite(); }
  override async writeJson(): Promise<void> { this.cannotWrite(); }
  override async appendText(): Promise<void> { this.cannotWrite(); }
  snapshot(): [string, string][] { return [...this.contents].map(([relative, bytes]) => [relative, sha256(bytes)]); }
}

function fixture() {
  const store = new ReadOnlyMemoryStore();
  const stageId = "computation_review" as const, previous = "program_execution" as const;
  const directory = stageDirectory(previous), bodyPath = `${directory}/body.md`;
  const logPath = `${directory}/files/large.log`, binaryPath = `${directory}/files/array.npz`, resultPath = `${directory}/files/result.json`;
  const adverse = "Withdrawn claim stays withdrawn. Failed original criterion remains failed. No calculation was executed.\n";
  const body = `${FIXTURE}\nShort direct review object.\n${adverse}`;
  const log = `${Array.from({ length: 180 }, (_, index) => `${index + 1}: ${"L".repeat(800)}\n`).join("")}`;
  store.put(RESEARCH_NOTE_PATH, `${FIXTURE}\n${adverse}`);
  store.put(bodyPath, body);
  store.put(logPath, log);
  store.put(binaryPath, Buffer.alloc(1_000_000, 7));
  store.put(resultPath, '{"synthetic":true,"status":"failed","value":null}\n');
  store.put(`${directory}/delivery.json`, { bodyPath, files: [logPath, binaryPath, resultPath], manuscriptFiles: [], callIds: [], stageCallIds: [] });
  const state = { ...initialRunState(NOW), position: { stageId, delivered: [previous] } };
  const context: RequestContext = { plan: { purpose: "stage" }, offeredTools: ["read_file"], withheld: null, roundsUsed: 0, roundCap: 1,
    answerSoFar: [], continuation: null, toolRounds: [], materialOverrides: { [stageId]: { level2: [{ stage: previous, parts: ["body", "files"] }], level3: [] } } };
  const before = store.snapshot();
  const compose = (shape: RequestShape = "full", overrides: Partial<RequestContext> = {}) =>
    composeRequest(store, { ...state, requestShape: shape }, CALL, "synthetic-material-residency", { ...context, ...overrides });
  return { store, body, bodyPath, log, logPath, binaryPath, resultPath, before, compose };
}

type Composed = Awaited<ReturnType<typeof composeRequest>>;
function entryOf(composed: Composed, relative: string): InputEntry {
  const entries = composed.inventory.entries.filter(value => value.path === relative);
  assert.equal(entries.length, 1, `${relative}: exactly one inventory entry`);
  return entries[0];
}
function assertOriginal(f: ReturnType<typeof fixture>, composed: Composed): void {
  for (const relative of [f.bodyPath, f.logPath, f.binaryPath, f.resultPath]) {
    const entry = entryOf(composed, relative), original = f.store.contents.get(relative)!;
    assert.equal(entry.sha256, sha256(original), `${relative}: original hash, not rendered text's hash`);
    assert.equal(entry.bytes, original.length, `${relative}: original byte size`);
    assert.equal(entry.level, 2);
    for (const range of entry.ranges ?? []) assert.ok(range.start >= 0 && range.end <= original.length && range.end > range.start);
  }
  assert.equal(f.store.writes, 0);
  assert.deepEqual(f.store.snapshot(), f.before);
}

test("material residency declared-limit composition: release the large log, keep short PE body and adverse facts; no provider call or task mutation", async () => {
  const f = fixture();
  const allPaths = await f.compose("paths");
  const inputTokens = estimateTokens(allPaths.text) + 5000;
  const full = await f.compose();
  assert.ok(estimateTokens(full.text) > inputTokens);
  const limited = await f.compose("full", { declaredLimit: { modelId: "synthetic-material-residency", inputTokens } });
  assert.deepEqual(limited.limitWalk?.steps, [`level2:${f.logPath}`]);
  assert.equal(limited.limitWalk?.stillOver, false);
  assert.equal(entryOf(limited, f.logPath).delivery, "path_only");
  assert.equal(entryOf(limited, f.bodyPath).delivery, "provided");
  assert.ok(limited.text.includes(f.body));
  assert.ok(limited.text.includes("Withdrawn claim stays withdrawn. Failed original criterion remains failed."));
  assert.match(limited.text, /large\.log.*by path \(the local estimate/s);
  assertOriginal(f, limited);
  const log = entryOf(full, f.logPath);
  assert.equal(log.delivery, "partial");
  assert.equal(log.ranges?.length, 2);
  for (const range of log.ranges!) assert.ok(full.text.includes(Buffer.from(f.log).subarray(range.start, range.end).toString("utf8")), "original excerpt bytes are supplied verbatim");
  assert.deepEqual(entryOf(full, f.binaryPath).ranges, [{ start: 0, end: 64 }, { start: 999_936, end: 1_000_000 }]);
  assertOriginal(f, full);
});

test("material residency no-reader composition: full text/type excerpts without pressure and explicit identity-preserving paths when a finishing limit cannot fit", async () => {
  const f = fixture();
  const overrides: Partial<RequestContext> = { offeredTools: [], withheld: { reason: "rounds_exhausted" }, plan: { purpose: "wrapup", wrapUpReason: "rounds_exhausted" } };
  const full = await f.compose("full", overrides);
  const noPressurePaths = await f.compose("paths", overrides);
  const paths = await f.compose("paths", { ...overrides, declaredLimit: { modelId: "synthetic-no-reader", inputTokens: 1 } });
  assert.equal(paths.limitWalk?.stillOver, true, "still-over estimate is reported, not treated as a local admission gate");
  assert.ok(paths.limitWalk?.steps.some(step => step.startsWith("level2:")));
  assert.ok(noPressurePaths.text.includes(f.body));
  for (const relative of [f.bodyPath, f.logPath, f.binaryPath, f.resultPath]) {
    const before = entryOf(full, relative), unchanged = entryOf(noPressurePaths, relative), after = entryOf(paths, relative);
    assert.deepEqual([unchanged.delivery, unchanged.ranges, unchanged.sha256], [before.delivery, before.ranges, before.sha256]);
    assert.notEqual(unchanged.delivery, "path_only", "no release without capacity pressure");
    assert.equal(after.delivery, "path_only");
    assert.deepEqual([after.bytes, after.sha256], [before.bytes, before.sha256]);
    assert.equal(after.ranges, undefined, "a listed original is not misrepresented as supplied ranges");
  }
  assertOriginal(f, paths);
});

test("material residency actual paths composition remains fully releasable and declared one-token pressure remains observable", async () => {
  const f = fixture();
  for (const overrides of [{}, { declaredLimit: { modelId: "synthetic-path-pressure", inputTokens: 1 } }]) {
    const composed = await f.compose("paths", overrides);
    for (const relative of [f.bodyPath, f.logPath, f.binaryPath, f.resultPath]) assert.equal(entryOf(composed, relative).delivery, "path_only");
    assert.equal(entryOf(composed, RESEARCH_NOTE_PATH).delivery, "provided");
    assert.ok(composed.text.includes("Withdrawn claim stays withdrawn. Failed original criterion remains failed."));
    if (overrides.declaredLimit) assert.equal(composed.limitWalk?.stillOver, true);
    assertOriginal(f, composed);
  }
});
