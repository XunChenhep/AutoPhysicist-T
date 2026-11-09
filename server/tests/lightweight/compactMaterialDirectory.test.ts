// SYNTHETIC / NOT RESEARCH. Pure composition, no provider/tool/interpreter/service.
import "../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { INHERITANCE_LIST_PATH, INHERITANCE_RECORD_PATH, MANIFEST_PATH } from "../../src/lightweight/linkedRunRecords.js";
import { composeRequest, readRetentionReleaseWouldShrink, type RequestContext } from "../../src/lightweight/request.js";
import { sha256 } from "../../src/lightweight/materials.js";
import { encodeMaterialDirectory, decodeMaterialDirectory, renderMaterialDirectory, type DirectoryListingLine } from "../../src/lightweight/materialDirectory.js";
import { estimateTokens } from "../../src/lightweight/modelLimits.js";
import { RESEARCH_NOTE_PATH } from "../../src/lightweight/researchRecords.js";
import { initialRunState } from "../../src/lightweight/state.js";
import { LIGHTWEIGHT_STAGES, stageDirectory, stageIndex, type StageId } from "../../src/lightweight/stages.js";
import { FileRunStore, normalizeTaskPath, StorageIoError } from "../../src/lightweight/store.js";
import { toolOutputPath, toolRoundPaths } from "../../src/lightweight/toolRounds.js";

const NOW = "2026-10-12T00:00:00.000Z", CALL = "call-00000000-0000-4000-8000-000000000099";
const FIXTURE = "SYNTHETIC DIRECTORY - NOT RESEARCH";
class MemoryStore extends FileRunStore {
  readonly files = new Map<string, Buffer>();
  readonly reads: string[] = [];
  writes = 0;
  constructor() { super("F:/synthetic-compact-directory-never-created"); }
  put(relative: string, value: string | object) { this.files.set(relative, Buffer.from(typeof value === "string" ? value : JSON.stringify(value) + "\n")); }
  override async readBytes(relative: string): Promise<Buffer> {
    normalizeTaskPath(relative); this.reads.push(relative); const raw = this.files.get(relative);
    if (!raw) throw new StorageIoError("read", relative, Object.assign(new Error("Synthetic absent file"), { code: "ENOENT" }));
    return Buffer.from(raw);
  }
  override async readText(relative: string) { return (await this.readBytes(relative)).toString("utf8"); }
  override async exists(relative: string) { return this.files.has(relative); }
  override async fileSize(relative: string) {
    normalizeTaskPath(relative); const raw = this.files.get(relative);
    if (!raw) throw new StorageIoError("read", relative, Object.assign(new Error("Synthetic absent file"), { code: "ENOENT" }));
    return raw.length;
  }
  override async fileStat(relative: string) { const bytes = this.files.get(relative); return bytes ? { size: bytes.length, mtimeNs: "0" } : null; }
  override async list() { return []; }
  override async writeText(): Promise<void> { this.writes++; throw new Error("Composition must remain read-only"); }
  override async writeJson(): Promise<void> { this.writes++; throw new Error("Composition must remain read-only"); }
  override async appendText(): Promise<void> { this.writes++; throw new Error("Composition must remain read-only"); }
}
function fixture({ stageId = "programming_plan", fileCount = 512, readCatalogFile = false }: {
  stageId?: StageId; fileCount?: number; readCatalogFile?: boolean;
} = {}) {
  const store = new MemoryStore();
  const inherited = LIGHTWEIGHT_STAGES.slice(0, stageIndex(stageId)).map(stage => stage.id), sourceTask = "lw-11111111-1111-4111-8111-111111111111";
  store.put(RESEARCH_NOTE_PATH, FIXTURE + "\n");
  const registeredFiles = Array.from({ length: fileCount }, (_, index) => {
    const relative = `inherited/working/synthetic-parent-${index % 8}/file-${String(index).padStart(4, "0")}.json`;
    const content = readCatalogFile && index === 0 ? FIXTURE + "\nEXACT_REQUESTED_CATALOG_BODY\n" : FIXTURE + "\n";
    store.put(relative, content);
    return { fileId: `synthetic-${index}`, path: relative, originPath: relative.slice("inherited/".length), registeredInTask: sourceTask,
      origin: "program_output", requestedBy: "model", originalName: relative, addedAt: NOW, status: "in_use", bytes: Buffer.byteLength(content),
      sha256: sha256(content), mediaType: "application/json",
      execution: { recordPath: `run/executions/call-00000000-0000-4000-8000-${String(index % 8).padStart(12, "0")}-op-01/record.json` } };
  });
  const inheritedStages = inherited.map((id, index) => {
    const dir = stageDirectory(id);
    store.put(`inherited/${dir}/body.md`, FIXTURE + "\n");
    store.put(`inherited/${dir}/delivery.json`, { bodyPath: `${dir}/body.md`, files: [], manuscriptFiles: [], callIds: [] });
    return { stageId: id, stageNumber: index + 1, label: LIGHTWEIGHT_STAGES[index].label, deliveredInTask: sourceTask,
      paths: { delivery: `inherited/${dir}/delivery.json`, body: `inherited/${dir}/body.md`, researchNote: null, issuesAndRevisions: null, files: [], presentation: null } };
  });
  const inheritance = `${FIXTURE}\n` + registeredFiles.map(file => `${file.path} exported unchanged from ${sourceTask}; historical metadata, not a new delivery or reading.\n`).join("");
  store.put(INHERITANCE_LIST_PATH, inheritance);
  store.put(INHERITANCE_RECORD_PATH, { schemaVersion: 1, kind: "autophysicist-lightweight-inheritance", inheritedStages,
    origin: { taskId: sourceTask }, boundary: { stageId: inherited.at(-1), stageNumber: inherited.length, label: "Synthetic boundary" },
    researchNoteAtBoundary: null, anchor: null, records: [], registeredFiles, files: fileCount, bytes: registeredFiles.reduce((sum, file) => sum + file.bytes, 0) });
  const round = "call-00000000-0000-4000-8000-000000000001", paths = toolRoundPaths(round), outputPath = toolOutputPath(round, 1);
  const target = readCatalogFile ? registeredFiles[0].path : "working/unopened-source.py";
  const code = readCatalogFile ? store.files.get(target)!.toString("utf8") : `${FIXTURE}\nCURRENT_COMPLETE_SAVED_READ\n` + "synthetic_equation_value = 17\n".repeat(720);
  store.put(paths.outside, "");
  store.put(paths.round, { schemaVersion: 1, callId: round, stageId, segments: [round], at: NOW, blockForms: ["json"], outsidePath: paths.outside,
    entries: [{ position: 1, tool: "read_file", executable: true, params: { path: target }, problems: [], adjustments: [], defects: [] }], offeredTools: ["read_file"], notes: [] });
  store.put(outputPath, code);
  store.put(paths.op(1), { schemaVersion: 1, opId: `${round}-op-01`, callId: round, stageId, position: 1, tool: "read_file", params: { path: target },
    status: "result_saved", history: [], result: { outcome: "completed", summary: FIXTURE, outputPath, outputBytes: Buffer.byteLength(code), outputSha256: sha256(code) } });
  const state = { ...initialRunState(NOW), position: { stageId, inherited, delivered: [] }, requestShape: "full" as const };
  const context: RequestContext = { plan: { purpose: "stage" }, offeredTools: ["read_file"], withheld: null, roundsUsed: 4, roundCap: 8,
    toolRounds: [round], answerSoFar: [], continuation: null, declaredLimit: { modelId: "synthetic-model", inputTokens: 75_000 },
    materialOverrides: { [stageId]: { level2: [], level3: [] } } };
  return { store, state, context, registeredFiles, inheritance, code, outputPath };
}
test("512-file linked directory frees declared capacity for a current 20KB saved read without losing original input identities", async () => {
  const f = fixture(), before = [...f.store.files].map(([p, b]) => [p, sha256(b)]);
  const result = await composeRequest(f.store, f.state, CALL, "synthetic-directory", f.context);
  const original = result.inventory.entries.find(entry => entry.path === INHERITANCE_LIST_PATH)!;
  assert.equal(original.delivery, "path_only", "a compact directory is not the original inheritance text");
  assert.equal(original.bytes, Buffer.byteLength(f.inheritance)); assert.equal(original.sha256, sha256(f.inheritance));
  assert.ok(!result.text.includes(f.inheritance), "first linked inheritance is a mechanical view, not repeated full text");
  assert.equal(result.inventory.entries.find(entry => entry.path === f.outputPath)?.delivery, "provided");
  assert.ok(result.text.includes(f.code), "the exact successful current read is resident, not a scientific summary");
  assert.equal(result.limitWalk?.stillOver, false);
  for (const file of f.registeredFiles) {
    const entries = result.inventory.entries.filter(entry => entry.path === file.path);
    assert.equal(entries.length, 1); assert.equal(entries[0].delivery, "path_only"); assert.equal(entries[0].sha256, null, "listing did not hash-read the source file");
  }
  assert.equal(f.store.writes, 0); assert.deepEqual([...f.store.files].map(([p, b]) => [p, sha256(b)]), before);
  assert.ok(f.registeredFiles.every(file => !f.store.reads.includes(file.path)), "directory lookup never opens the registered scientific file");
});
test("compact inheritance no-reader wrap-up keeps unpressured originals and truthful paths under tiny capacity", async () => {
  const f = fixture();
  const unpressured = await composeRequest(f.store, f.state, CALL, "synthetic-directory", { ...f.context, offeredTools: [], withheld: { reason: "rounds_exhausted" },
    declaredLimit: null });
  assert.ok(unpressured.text.includes(f.code), "without capacity pressure, current-round saved scientific bytes still go complete");
  assert.equal(unpressured.inventory.entries.find(entry => entry.path === f.outputPath)?.delivery, "provided");
  const result = await composeRequest(f.store, f.state, CALL, "synthetic-directory", { ...f.context, offeredTools: [], withheld: { reason: "rounds_exhausted" },
    declaredLimit: { modelId: "synthetic-model", inputTokens: 1 } });
  assert.equal(result.inventory.entries.find(entry => entry.path === INHERITANCE_LIST_PATH)?.delivery, "path_only");
  assert.match(result.text, /No tools|no tools|not offered/i); assert.equal(result.limitWalk?.stillOver, true);
  const output = result.inventory.entries.find(entry => entry.path === f.outputPath)!;
  assert.equal(output.delivery, "path_only"); assert.equal(output.bytes, Buffer.byteLength(f.code)); assert.equal(output.sha256, sha256(f.code));
  assert.ok(!result.text.includes(f.code), "released bytes are not falsely presented as supplied");
  assert.equal(await f.store.readText(f.outputPath), f.code, "pressure changes presentation, not the saved scientific bytes");
  assert.equal(f.store.writes, 0);
});
test("M367 dense manuscript finishing fits 96k by deferring unrelated catalog metadata, preserving requested and unavailable entries", async () => {
  const f = fixture({ stageId: "manuscript_draft", fileCount: 768, readCatalogFile: true });
  const requested = f.registeredFiles[0].path, missing = f.registeredFiles[1].path;
  f.store.files.delete(missing);
  const note = FIXTURE + "\n" + "0".repeat(75_000) + "\n";
  f.store.put(RESEARCH_NOTE_PATH, note);
  const before = [...f.store.files].map(([file, bytes]) => [file, sha256(bytes)]);
  const context: RequestContext = { ...f.context, offeredTools: [], withheld: { reason: "rounds_exhausted" },
    materialOverrides: { manuscript_draft: { level2: [{ stage: "previous", parts: ["body"] }], level3: [] } } };
  const compose = (overrides: Partial<RequestContext> = {}) => composeRequest(f.store, f.state, CALL, "synthetic-directory", { ...context, ...overrides });
  const unrestricted = await compose({ declaredLimit: null });
  const underLimit = await compose({ declaredLimit: { modelId: "synthetic-model", inputTokens: estimateTokens(unrestricted.text) } });
  assert.equal(underLimit.text, unrestricted.text);
  assert.deepEqual(underLimit.inventory.entries, unrestricted.inventory.entries);
  assert.deepEqual(underLimit.limitWalk?.steps, []);

  const cap = 96_000;
  assert.ok(estimateTokens(unrestricted.text) > cap, "fixture enters the real finishing pressure path");
  const result = await compose({ declaredLimit: { modelId: "synthetic-model", inputTokens: cap } });
  assert.equal(result.limitWalk?.declaredInputTokens, cap);
  assert.equal(result.limitWalk?.stillOver, false);
  assert.ok(result.limitWalk!.estimatedTokens <= cap);
  assert.ok(result.text.includes(note), "the original research note remains complete");
  const deferredPrefix = "Unrequested finishing catalog entry:";
  const deferred = result.inventory.entries.filter(entry => entry.note?.startsWith(deferredPrefix));
  assert.equal(deferred.length, f.registeredFiles.length - 2);
  assert.match(result.text, /This finishing request offers no tool that can read that inventory/);
  const deferredEntry = deferred.at(-1)!;
  const originalEntry = unrestricted.inventory.entries.find(entry => entry.path === deferredEntry.path)!;
  const { note: deferredNote, ...unchangedEntry } = deferredEntry;
  assert.deepEqual(unchangedEntry, originalEntry,
    "only the existing metadata note changes for an omitted directory row");
  assert.equal(deferredEntry.delivery, "path_only");
  assert.ok(deferredNote!.includes("Original inventory metadata only, no body or reading supplied by this directory entry: - " + deferredEntry.path));
  assert.ok(!result.text.includes(deferredEntry.path));
  for (const file of [requested, missing]) {
    const entry = result.inventory.entries.find(item => item.path === file)!;
    assert.deepEqual(entry, unrestricted.inventory.entries.find(item => item.path === file));
    assert.ok(result.text.includes(file), "requested and unavailable files keep their explicit locators");
  }
  assert.equal(result.inventory.entries.find(entry => entry.path === missing)?.bytes, null);
  assert.equal(result.inventory.entries.find(entry => entry.path === f.outputPath)?.delivery, "provided");
  assert.equal(result.inventory.entries.find(entry => entry.path === f.outputPath)?.sha256, sha256(f.code));
  assert.ok(result.text.includes(f.code), "the complete requested body remains supplied");
  const ordinary = await compose({ offeredTools: ["read_file"], withheld: null, declaredLimit: { modelId: "synthetic-model", inputTokens: cap } });
  assert.ok(!ordinary.inventory.entries.some(entry => entry.note?.startsWith(deferredPrefix)));
  assert.ok(ordinary.text.includes(deferredEntry.path), "a reader-enabled request keeps the exact usable locator");
  assert.equal(f.store.writes, 0);
  assert.deepEqual([...f.store.files].map(([file, bytes]) => [file, sha256(bytes)]), before);
});
test("M367 small non-review finishing catalog keeps literal entries even when the request cannot fit", async () => {
  const f = fixture({ stageId: "manuscript_draft", fileCount: 4 });
  const result = await composeRequest(f.store, f.state, CALL, "synthetic-directory", { ...f.context, offeredTools: [],
    withheld: { reason: "rounds_exhausted" }, declaredLimit: { modelId: "synthetic-model", inputTokens: 1 } });
  assert.equal(result.limitWalk?.stillOver, true);
  assert.ok(!result.text.includes("Focused mechanical directory"));
  for (const file of f.registeredFiles) assert.ok(result.text.includes(file.path));
  assert.equal(f.store.writes, 0);
});
test("Final Report tool follow-up fits 96k with the exact linked manuscript, review and completed read still supplied", async () => {
  const f = fixture({ stageId: "final_report", fileCount: 768, readCatalogFile: true });
  const round = f.context.toolRounds[0], review = stageDirectory("journal_fit_review");
  const manuscript = `${review}/files/manuscript.md`, historicalManuscript = `inherited/${manuscript}`;
  const body = `inherited/${review}/body.md`, delivery = `inherited/${review}/delivery.json`;
  const summary = `calls/${CALL}/records-summary.md`;
  const manuscriptText = `${FIXTURE}\nEXACT_LINKED_MANUSCRIPT\n${"m".repeat(18_000)}\n`;
  const reviewText = `${FIXTURE}\nEXACT_LINKED_REVIEW\n${"r".repeat(12_000)}\n`;
  const summaryText = `${FIXTURE}\nEXACT_CURRENT_RECORDS_SUMMARY\n${"s".repeat(14_000)}\n`;
  const note = `${FIXTURE}\n${"0".repeat(59_000)}\n`;
  const pdf = "presentations/24-journal_fit_review/manuscript/attempt-synthetic/manuscript.pdf";
  const status = "inherited/presentations/24-journal_fit_review/manuscript/status.json";
  f.store.put(RESEARCH_NOTE_PATH, note);
  f.store.put(historicalManuscript, manuscriptText);
  f.store.put(body, reviewText);
  f.store.put(summary, summaryText);
  f.store.put(delivery, { bodyPath: `${review}/body.md`, files: [manuscript], manuscriptFiles: [manuscript], callIds: [] });
  f.store.put(`inherited/${pdf}`, "%PDF-1.7 synthetic bytes, not a PDF for inspection");
  f.store.put(status, { schemaVersion: 1, stageId: "journal_fit_review", status: "available",
    current: { attemptId: "attempt-synthetic", pdfPath: pdf }, attempts: [{ attemptId: "attempt-synthetic", status: "available", pdfPath: pdf,
      inputs: [{ path: manuscript, bytes: Buffer.byteLength(manuscriptText), sha256: sha256(manuscriptText) }] }] });
  const linked = JSON.parse(f.store.files.get(INHERITANCE_RECORD_PATH)!.toString());
  linked.taskId = "lw-22222222-2222-4222-8222-222222222222";
  f.store.put(INHERITANCE_RECORD_PATH, linked);
  f.store.put(MANIFEST_PATH, { schemaVersion: 1, taskId: linked.taskId, originTaskId: linked.origin.taskId,
    files: [historicalManuscript, delivery, status, `inherited/${pdf}`].map(path => {
      const bytes = f.store.files.get(path)!;
      return { path, bytes: bytes.length, sha256: sha256(bytes), verification: "not_recorded" };
    }) });
  const unavailable = f.registeredFiles[1].path;
  f.store.files.delete(unavailable);
  const before = [...f.store.files].map(([path, bytes]) => [path, sha256(bytes)]);
  const context: RequestContext = { ...f.context, plan: { purpose: "stage", afterToolRound: round }, records: { summaryPath: summary },
    materialOverrides: undefined, declaredLimit: null };
  const compose = (overrides: Partial<RequestContext> = {}) => composeRequest(f.store, f.state, CALL, "synthetic-directory", { ...context, ...overrides });
  const unrestricted = await compose();
  const unchanged = await compose({ declaredLimit: { modelId: "synthetic-model", inputTokens: estimateTokens(unrestricted.text) } });
  assert.equal(unchanged.text, unrestricted.text);
  assert.deepEqual(unchanged.inventory.entries, unrestricted.inventory.entries);
  assert.deepEqual(unchanged.limitWalk?.steps, []);

  const cap = 96_000;
  assert.ok(estimateTokens(unrestricted.text) > cap, "fixture exercises request pressure");
  const limit = { modelId: "synthetic-model", inputTokens: cap };
  const result = await compose({ declaredLimit: limit });
  assert.equal(result.limitWalk?.declaredInputTokens, cap);
  assert.equal(result.limitWalk?.stillOver, false);
  assert.ok(result.limitWalk!.estimatedTokens <= cap);
  assert.equal(result.limitWalk!.steps[0], "directory:unrequested-level-three");
  for (const [path, value] of [[historicalManuscript, manuscriptText], [body, reviewText], [summary, summaryText], [f.outputPath, f.code]]) {
    const entry = result.inventory.entries.find(item => item.path === path);
    assert.equal(entry?.delivery, "provided", path);
    assert.equal(entry?.sha256, sha256(value));
    assert.ok(result.text.includes(value), path);
  }
  assert.equal(result.inventory.entries.find(item => item.path === historicalManuscript)?.role, "previous_stage_file");
  assert.match(result.text, /registered inherited manuscript review target; exported bytes\/SHA matched; historical, not this run's current manuscript/);
  assert.ok(result.text.includes(`recorded inherited PDF inherited/${pdf}`));
  assert.ok(result.text.includes(`export SHA256 ${sha256(f.store.files.get(`inherited/${pdf}`)!)}`));
  assert.ok(!result.inventory.entries.some(entry => entry.path === `inherited/${pdf}` && entry.delivery === "provided"));
  const prefix = "Unrequested Final Report follow-up catalog entry:";
  const deferred = result.inventory.entries.filter(entry => entry.note?.startsWith(prefix));
  assert.equal(deferred.length, f.registeredFiles.length - 2);
  const { note: deferredNote, ...identity } = deferred.at(-1)!;
  assert.deepEqual(identity, unrestricted.inventory.entries.find(entry => entry.path === identity.path));
  assert.equal(identity.delivery, "path_only");
  assert.ok(deferredNote!.includes(identity.path));
  assert.ok(!result.text.includes(identity.path));
  assert.match(result.text, /inputs\.json/);
  for (const path of [f.registeredFiles[0].path, unavailable]) {
    assert.deepEqual(result.inventory.entries.find(entry => entry.path === path), unrestricted.inventory.entries.find(entry => entry.path === path));
    assert.ok(result.text.includes(path));
  }
  const initial = await compose({ plan: { purpose: "stage" }, declaredLimit: limit });
  assert.ok(!initial.inventory.entries.some(entry => entry.note?.startsWith(prefix)));
  assert.equal(f.store.writes, 0);
  assert.deepEqual([...f.store.files].map(([path, bytes]) => [path, sha256(bytes)]), before);

  f.store.put(`inherited/${pdf}`, "%PDF-1.7 changed bytes");
  const corrupted = await compose({ declaredLimit: limit });
  assert.ok(corrupted.text.includes(manuscriptText));
  assert.ok(!corrupted.text.includes(`recorded inherited PDF inherited/${pdf}`), "a stale presentation pin supplies no presentation fact");
});
test("all 512 leaf paths and complete distinct provenance round-trip with net byte and estimate reduction", () => {
  const lines: DirectoryListingLine[] = Array.from({ length: 512 }, (_, n) => {
    const relative = `inherited/working/synthetic-directory-${n % 8}/distinct-${n}.json`, label = `Program output of exact retained run ${n % 8}; `
      + "historical source identity and execution provenance, not a current run or scientific approval; ".repeat(3),
      suffix = "; level three, listed by path; data file, 100 bytes";
    return { text: `- ${relative} (${label}${suffix})`, path: relative, label };
  });
  const encoded = encodeMaterialDirectory(lines), text = renderMaterialDirectory(lines), original = lines.map(line => line.text).join("\n");
  assert.deepEqual(decodeMaterialDirectory(encoded), lines.map(line => line.text));
  assert.equal(encoded.rows.length, 512); assert.equal(encoded.prefixes.length, 8); assert.equal(encoded.labels.length, 8);
  for (const line of lines) assert.ok(text.includes(JSON.stringify(line.path)), "every complete read_file path remains visible without concatenation or an extra directory read");
  assert.ok(Buffer.byteLength(text) < Buffer.byteLength(original) / 3, "net encoding includes dictionaries and disclosure");
  assert.ok(estimateTokens(text) < estimateTokens(original) / 3);
});
test("quotes Unicode newlines dictionary-like text, duplicate paths and distinct historical descriptions remain exact", () => {
  const path = 'inherited/working/Ω "P0".json', labels = ['older run, unused; path \\D0\n历史判断', 'newer run, changed; "L0"\nnot verified'];
  const lines = labels.flatMap(label => Array.from({ length: 3 }, () => ({ path, label,
    text: `- ${path} (${label}; partial: bytes 0-10, omitted 10-40; not found on disk: the file does not exist now)` })));
  const encoded = encodeMaterialDirectory(lines);
  assert.deepEqual(decodeMaterialDirectory(encoded), lines.map(line => line.text));
  assert.equal(encoded.rows.length, 6, "equal path or equal data hashes are never an identity deduplication rule");
  assert.equal(new Set(encoded.labels).size, 2);
});
test("tiny or no-benefit mechanical directories keep the original rendering", () => {
  for (const count of [0, 1, 2]) {
    const lines = Array.from({ length: count }, (_, n) => ({ text: `- a${n} (short)`, path: `a${n}`, label: "short" }));
    assert.equal(renderMaterialDirectory(lines), lines.map(line => line.text).join("\n"));
  }
  const unmatched = [{ text: "- opaque prior range record", path: "another-path", label: "different-label" }];
  assert.deepEqual(decodeMaterialDirectory(encodeMaterialDirectory(unmatched)), unmatched.map(line => line.text));
});
test("missing inherited files remain explicit unknown-byte paths, not verified exports or scientific bodies", async () => {
  const f = fixture(), missing = f.registeredFiles[0].path; f.store.files.delete(missing);
  const result = await composeRequest(f.store, f.state, CALL, "synthetic-directory", f.context);
  const entry = result.inventory.entries.find(item => item.path === missing)!;
  assert.equal(entry.delivery, "path_only"); assert.equal(entry.bytes, null); assert.equal(entry.sha256, null);
  assert.match(result.text, /not found on disk.*the file does not exist now/);
  assert.equal(f.store.writes, 0);
});
test("damaged inheritance metadata preserves strict refusal and tolerant unknown source disclosure", async () => {
  const f = fixture(); f.store.put(INHERITANCE_RECORD_PATH, { schemaVersion: 1, kind: "damaged", inheritedStages: [] });
  await assert.rejects(() => composeRequest(f.store, f.state, CALL, "synthetic-directory", f.context), StorageIoError);
  const result = await composeRequest(f.store, f.state, CALL, "synthetic-directory", f.context, { tolerateMissingInputs: true });
  assert.ok(result.missing.some(item => item.path === INHERITANCE_RECORD_PATH));
  assert.match(result.text, /unknown \(no valid count recorded\)/);
  assert.equal(result.inventory.entries.find(item => item.path === INHERITANCE_LIST_PATH)?.sha256, sha256(f.inheritance));
  assert.equal(f.store.writes, 0);
});
test("absent original inheritance directory is missing, never reconstructed from metadata", async () => {
  const f = fixture(); f.store.files.delete(INHERITANCE_LIST_PATH);
  await assert.rejects(() => composeRequest(f.store, f.state, CALL, "synthetic-directory", f.context), StorageIoError);
  const result = await composeRequest(f.store, f.state, CALL, "synthetic-directory", f.context, { tolerateMissingInputs: true });
  const entry = result.inventory.entries.find(item => item.path === INHERITANCE_LIST_PATH)!;
  assert.equal(entry.delivery, "missing"); assert.equal(entry.bytes, null); assert.equal(entry.sha256, null);
  assert.ok(!result.text.includes("Original directory text:")); assert.equal(f.store.writes, 0);
});
test("dictionary encoding preserves unsafe spelling as a diagnostic, never resolves it into a different readable path", () => {
  const unsafe = "inherited/../../outside.json", label = "untrusted historical location";
  const lines = Array.from({ length: 3 }, () => ({ path: unsafe, label, text: `- ${unsafe} (${label}; not available)` }));
  assert.deepEqual(decodeMaterialDirectory(encodeMaterialDirectory(lines)), lines.map(line => line.text));
  assert.throws(() => normalizeTaskPath(unsafe));
});

test("512 unique mechanical labels share exact prefixes and suffixes without hiding timestamps or leaf names", () => {
  const lines = Array.from({ length: 512 }, (_, n) => {
    const path = `inherited/working/group-${n % 8}/leaf-${n}.json`, label = `Saved run ${n % 8}: `
      + "mechanical historical source identity, not a current execution; ".repeat(4)
      + `unique-timestamp-${n}-name-${n}` + "; inherited from exact original task, read-only; not a new judgement".repeat(3);
    return { path, label, text: `- ${path} (${label}; level three, by path; 100 bytes)` };
  });
  const directory = encodeMaterialDirectory(lines), text = renderMaterialDirectory(lines), original = lines.map(line => line.text).join("\n");
  assert.equal(directory.labels.length, 0, "no complete labels are identical");
  assert.deepEqual(decodeMaterialDirectory(directory), lines.map(line => line.text));
  assert.ok(Buffer.byteLength(text) < Buffer.byteLength(original) / 2, "unique metadata still shares mechanical prefix/suffix strings");
  assert.ok(estimateTokens(text) < estimateTokens(original) / 2);
  for (let n = 0; n < 512; n++) {
    assert.ok(text.includes(JSON.stringify(lines[n].path)), "the complete path is directly copyable");
    assert.ok(decodeMaterialDirectory(directory)[n].includes(`unique-timestamp-${n}-name-${n}`), "dictionary concatenation preserves the whole unique metadata exactly");
  }
});

test("real length rejection release crosses the compact-view threshold only with smaller actual complete composition", async () => {
  for (const count of [0, 512]) {
    const f = fixture(), originalRecord = JSON.parse(f.store.files.get(INHERITANCE_RECORD_PATH)!.toString());
    originalRecord.registeredFiles = originalRecord.registeredFiles.slice(0, count); f.store.put(INHERITANCE_RECORD_PATH, originalRecord);
    const output = FIXTURE + "\n" + "s".repeat(6200 - FIXTURE.length - 2) + "\n";
    f.store.put(f.outputPath, output);
    const round = f.context.toolRounds[0], opPath = toolRoundPaths(round).op(1), op = JSON.parse(f.store.files.get(opPath)!.toString());
    op.result.outputBytes = Buffer.byteLength(output); op.result.outputSha256 = sha256(output); f.store.put(opPath, op);
    const stageId = count ? f.state.position.stageId : LIGHTWEIGHT_STAGES[0].id;
    const state = { ...f.state, requestShape: "paths" as const, position: { ...f.state.position, stageId, inherited: count ? f.state.position.inherited : [] } },
      context = { ...f.context, declaredLimit: null, materialOverrides: { [stageId!]: { level2: [], level3: [] } } };
    const original = await composeRequest(f.store, state, CALL, "synthetic-directory", context);
    const incompletion = { kind: "rejected_for_length" as const, callId: CALL, httpStatus: 413 }, reason = `the request of call ${CALL} was rejected for its length`;
    assert.equal(original.inventory.entries.find(entry => entry.path === f.outputPath)?.delivery, "provided");
    assert.equal(await readRetentionReleaseWouldShrink(f.store, original.inventory.entries, reason, incompletion), true);
    const released = await composeRequest(f.store, state, "call-00000000-0000-4000-8000-000000000098", "synthetic-directory",
      { ...context, plan: { purpose: "stage", releaseReadRetention: true }, shrinkReason: reason, lastIncompletion: incompletion });
    assert.equal(released.inventory.entries.find(entry => entry.path === f.outputPath)?.delivery, "path_only");
    assert.equal(released.inventory.entries.find(entry => entry.path === f.outputPath)?.sha256, sha256(output));
    assert.ok(!released.text.includes(output)); assert.ok(released.text.includes(CALL));
    assert.equal(released.text.includes("Compact mechanical directory:"), count > 0);
    assert.ok(Buffer.byteLength(released.text) < Buffer.byteLength(original.text), "whole request including encoding-switch disclosure is smaller");
    assert.ok(estimateTokens(released.text) < estimateTokens(original.text));
    assert.equal(f.store.files.get(f.outputPath)!.toString(), output); assert.equal(f.store.writes, 0);
  }
});

test("small directories keep old literal lines; a weak literal-path reader copies every large-directory path without dictionary assembly", () => {
  const lines: DirectoryListingLine[] = Array.from({ length: 64 }, (_, n) => {
    const path = `inherited/working/完整目录 Ω/${n}-"literal".json`, label = "SYNTHETIC historical provenance, not current scientific evidence; ".repeat(8);
    return { path, label, text: `- ${path} (${label}; level three, listed by path; 100 bytes)` };
  });
  const small = lines.slice(0, 63); assert.equal(renderMaterialDirectory(small), small.map(line => line.text).join("\n"));
  const rendered = renderMaterialDirectory(lines); assert.match(rendered, /Compact mechanical directory:/);
  // This intentionally limited simulated reader only copies the row's one JSON
  // path literal. It never looks up P/LP/LS or reconstructs a scientific answer.
  const weakPaths = rendered.split("\n").filter(line => line.startsWith('- "')).map(line => {
    const literal = /^- ("(?:\\.|[^"\\])*") \| /.exec(line)?.[1]; assert.ok(literal, "one complete copyable path is present");
    return JSON.parse(literal) as string;
  });
  assert.deepEqual(weakPaths, lines.map(line => line.path));
  assert.doesNotMatch(rendered, /^P\d+ =|^- P\d+ \+/m);
  assert.deepEqual(decodeMaterialDirectory(encodeMaterialDirectory(lines)), lines.map(line => line.text));
});

test("M277 distinct read provenance shares exact suffix edges while retaining every hash, status, range and full path", () => {
  const lines: DirectoryListingLine[] = Array.from({ length: 128 }, (_unused, n) => {
    const path = `calls/call-00000000-0000-4000-8000-000000000010/ops/${String(n + 1).padStart(3, "0")}.output.txt`;
    const label = "Saved original read, mechanical availability only";
    const sourceSha = String(n % 4).repeat(64), savedSha = n.toString(16).padStart(64, "0");
    const status = ["provided", "partial", "path_only", "missing"][n % 4];
    return { path, label, text: `- ${path} (${label}; source current-inventory sha256 ${sourceSha}; saved-body sha256 ${savedSha}; range ${n + 1}-${n + 7}; original identity matched; this request ${status}; no scientific approval or source-full reading is established)` };
  });
  const original = lines.map(line => line.text).join("\n"), encoded = encodeMaterialDirectory(lines), rendered = renderMaterialDirectory(lines);
  assert.equal(encoded.suffixes.length, 0, "all provenance tails have distinct saved identities/ranges");
  assert.deepEqual(decodeMaterialDirectory(encoded), lines.map(line => line.text));
  assert.equal(encoded.rows.length, lines.length);
  assert.ok(Buffer.byteLength(rendered) < Buffer.byteLength(original) * 0.8, "all dictionaries and instructions must pay for themselves");
  assert.ok(estimateTokens(rendered) < estimateTokens(original) * 0.8);
  for (const line of lines) assert.ok(rendered.includes(JSON.stringify(line.path)), "the original complete read_file path stays directly copyable");
  for (const status of ["provided", "partial", "path_only", "missing"]) assert.ok(decodeMaterialDirectory(encoded).some(line => line.includes(`this request ${status}`)));
});

test("M277 suffix encoding preserves adversarial literals, unavailable/stale identities and duplicate paths without merging", () => {
  const lines: DirectoryListingLine[] = Array.from({ length: 80 }, (_unused, n) => {
    const path = `inherited/working/Ω DP0 literal ${n % 3}.txt`, label = `historical original ${n % 5}; never a current execution`;
    const unique = `unique-${n}-"DS0"-\\-\n-条件未满足`;
    return { path, label, text: `- ${path} (${label}; shared exact original source identity is unknown or changed; ${unique}; requested range is not actual coverage; path_only and adverse result remain)` };
  });
  const encoded = encodeMaterialDirectory(lines);
  assert.deepEqual(decodeMaterialDirectory(encoded), lines.map(line => line.text));
  assert.equal(encoded.rows.length, 80);
  assert.equal(new Set(lines.map(line => line.path)).size, 3);
  for (let n = 0; n < lines.length; n++) assert.equal(decodeMaterialDirectory(encoded)[n], lines[n].text);
  const small = lines.slice(0, 63); assert.equal(renderMaterialDirectory(small), small.map(line => line.text).join("\n"));
});
