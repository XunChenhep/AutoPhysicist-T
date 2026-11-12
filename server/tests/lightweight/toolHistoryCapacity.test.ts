// M13a capacity regression. Synthetic bytes only; no network, real tools, model, service or research data.
// Request-only cases use a read-only memory store; engine cases use newTask's disposable synthetic task.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { callPaths, type InputEntry, type InputInventory } from "../../src/lightweight/calls.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import { estimateTokens } from "../../src/lightweight/modelLimits.js";
import { composeRequest, shapeWouldChangeRequest, type RequestContext } from "../../src/lightweight/request.js";
import { RESEARCH_NOTE_PATH } from "../../src/lightweight/researchRecords.js";
import { initialRunState } from "../../src/lightweight/state.js";
import { LIGHTWEIGHT_STAGES, stageDirectory } from "../../src/lightweight/stages.js";
import { FileRunStore, StorageIoError } from "../../src/lightweight/store.js";
import { toolOutputPath, toolRoundPaths, type ToolOpRecord } from "../../src/lightweight/toolRounds.js";
import { ProviderFailure, type RequestShape } from "../../src/lightweight/types.js";
import { ScriptedProvider, syntheticAnswer } from "./helpers/scriptedProvider.js";
import { ScriptedTools, toolBlock } from "./helpers/scriptedTools.js";
import { assertRequestRecords, isPause, newTask, readBytes, readJson, readMeta } from "./helpers/taskFixture.js";

const FIRST = LIGHTWEIGHT_STAGES[0].id;
const SECOND = LIGHTWEIGHT_STAGES[1].id;
const NOW = "2026-10-04T00:00:00.000Z";
const CALL = "call-00000000-0000-4000-8000-0000000000ff";
const FIXTURE = "SYNTHETIC CAPACITY FIXTURE - NOT RESEARCH";
const digest = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const outputText = (label: string, count = 120) => Array.from({ length: count }, (_unused, index) =>
  `${label} LINE ${String(index + 1).padStart(3, "0")} ${FIXTURE} 历史Ω🔬 ${"Q".repeat(48)}\n`).join("");

class ReadOnlyMemoryStore extends FileRunStore {
  readonly contents = new Map<string, Buffer>();
  writes = 0;
  constructor() { super("F:/synthetic-capacity-memory-store-never-created"); }
  put(relative: string, value: string | object): void {
    this.contents.set(relative, Buffer.from(typeof value === "string" ? value : `${JSON.stringify(value)}\n`, "utf8"));
  }
  override async readBytes(relative: string): Promise<Buffer> {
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
  private cannotWrite(): never { this.writes++; throw new Error("Capacity request composition must not write"); }
  override async writeText(): Promise<void> { this.cannotWrite(); }
  override async writeJson(): Promise<void> { this.cannotWrite(); }
  override async appendText(): Promise<void> { this.cannotWrite(); }
  snapshot(): [string, string][] { return [...this.contents].map(([relative, bytes]) => [relative, digest(bytes)]); }
}

function memoryFixture(options: { inlineOldest?: boolean; shortHistory?: boolean; longHistoricalLine?: boolean;
  historicalText?: string; malformedHistory?: boolean; firstStage?: boolean; twoRounds?: boolean } = {}) {
  const store = new ReadOnlyMemoryStore();
  const stageId = options.firstStage ? FIRST : SECOND;
  store.put(RESEARCH_NOTE_PATH, `${FIXTURE}\nCurrent note in full.\n`);
  const bodyPath = `${stageDirectory(FIRST)}/body.md`;
  const filePath = `${stageDirectory(FIRST)}/files/level-two-fixture.txt`;
  const levelTwo = options.firstStage ? [] : [{ path: bodyPath, text: outputText("LEVEL TWO BODY") }, { path: filePath, text: outputText("LEVEL TWO FILE") }];
  for (const item of levelTwo) store.put(item.path, item.text);
  store.put(`${stageDirectory(FIRST)}/delivery.json`, { bodyPath, files: [filePath], manuscriptFiles: [], callIds: [], stageCallIds: [] });
  const rounds = (options.twoRounds ? [1, 2] : [1, 2, 3]).map(number => `call-00000000-0000-4000-8000-${String(number).padStart(12, "0")}`);
  const outputs: { path: string; text: string; round: number; inline: boolean }[] = [];
  const outside: { path: string; text: string }[] = [];
  for (const [roundIndex, callId] of rounds.entries()) {
    const paths = toolRoundPaths(callId);
    const authorText = `AUTHOR OUTSIDE ROUND ${roundIndex + 1}: every byte stays.\n  Indented 作者 Ω🔬.\n`;
    store.put(paths.outside, authorText);
    outside.push({ path: paths.outside, text: authorText });
    // Two operations in the newest round ensure that the whole newest round is protected, not just its last operation.
    const entries = Array.from({ length: roundIndex === 2 ? 2 : 1 }, (_unused, entryIndex) => ({
      position: entryIndex + 1, tool: "read_file", executable: true, params: { path: `sources/synthetic-${roundIndex}-${entryIndex}.txt` },
      problems: [], adjustments: [], defects: [],
    }));
    store.put(paths.round, { schemaVersion: 1, callId, stageId, segments: [callId], at: NOW, blockForms: ["json_with_text"],
      blocksWithText: [{ block: 1, text: `UNPARSED AUTHOR BLOCK ROUND ${roundIndex + 1}\n` }], entries,
      outsidePath: paths.outside, offeredTools: ["read_file"], notes: [] });
    for (const entry of entries) {
      const inline = Boolean(options.inlineOldest && roundIndex === 0);
      let text = outputText(`ROUND ${roundIndex + 1} OP ${entry.position}`, options.shortHistory && roundIndex < 2 ? 2 : 120);
      if (options.historicalText !== undefined && roundIndex < rounds.length - 1) text = options.historicalText;
      if (options.longHistoricalLine && roundIndex === 0) text = `LONG UTF8 HEAD ${"🔬".repeat(600)}\n${text.slice(text.indexOf("\n") + 1)}`;
      const outputPath = toolOutputPath(callId, entry.position);
      const summary = `OPERATION FACT ROUND ${roundIndex + 1} OP ${entry.position}`;
      store.put(paths.op(entry.position), { schemaVersion: 1, opId: `${callId}-op-${entry.position}`, callId, stageId,
        position: entry.position, tool: "read_file", params: entry.params, status: "result_saved", history: [],
        result: { outcome: "completed", summary, ...(inline ? { output: text } : { outputPath, outputBytes: Buffer.byteLength(text), outputSha256: digest(Buffer.from(text)) }) } });
      if (options.malformedHistory && roundIndex < 2) store.put(paths.op(entry.position), "SYNTHETIC MALFORMED OP RECORD\n");
      if (!inline) store.put(outputPath, text);
      outputs.push({ path: outputPath, text, round: roundIndex, inline });
    }
  }
  const state = { ...initialRunState(NOW), position: { stageId, delivered: options.firstStage ? [] : [FIRST] } };
  const context: RequestContext = { plan: { purpose: "wrapup", wrapUpReason: "rounds_exhausted" }, offeredTools: [],
    withheld: { reason: "rounds_exhausted" }, roundsUsed: rounds.length, roundCap: rounds.length,
    answerSoFar: [], continuation: null, toolRounds: rounds,
    materialOverrides: { [stageId]: { level2: options.firstStage ? [] : [{ stage: FIRST, parts: ["body", "files"] }], level3: [] } } };
  const before = store.snapshot();
  const compose = (shape: RequestShape, overrides: Partial<RequestContext> = {}, requestOptions: Parameters<typeof composeRequest>[5] = {}) =>
    composeRequest(store, { ...state, requestShape: shape }, CALL, "capacity-fixture", { ...context, ...overrides }, requestOptions);
  return { store, state, context, outputs, outside, levelTwo, before, compose };
}

function assertFullFacts(fixture: ReturnType<typeof memoryFixture>, composed: Awaited<ReturnType<typeof composeRequest>>, pressure = false): void {
  for (const item of fixture.levelTwo) {
    const entry = composed.inventory.entries.find(entry => entry.path === item.path)!;
    if (!pressure || entry.delivery === "provided") { assert.ok(composed.text.includes(item.text), `${item.path}: no-pressure level two stays complete`); assert.equal(entry.delivery, "provided"); }
    else { assert.equal(entry.delivery, "path_only"); assert.ok(!composed.text.includes(item.text)); assert.ok(composed.text.includes(item.path)); }
    assert.equal(entry.bytes, Buffer.byteLength(item.text)); assert.equal(entry.sha256, digest(Buffer.from(item.text)));
  }
  for (const item of fixture.outside) {
    assert.ok(composed.text.includes(item.text), `${item.path}: author's outside text remains verbatim`);
    assert.equal(composed.inventory.entries.find(entry => entry.path === item.path)?.delivery, "provided");
  }
  for (let round = 1; round <= 3; round++) {
    assert.ok(composed.text.includes(`UNPARSED AUTHOR BLOCK ROUND ${round}\n`));
    assert.ok(composed.text.includes(`OPERATION FACT ROUND ${round} OP 1`));
  }
  for (const entry of composed.inventory.entries.filter(item => ["tool_round", "tool_result", "tool_round_text"].includes(item.role))) {
    assert.equal(entry.delivery, "provided", `${entry.role}: operation and author records are never shortened`);
    const bytes = fixture.store.contents.get(entry.path)!;
    assert.equal(entry.bytes, bytes.length);
    assert.equal(entry.sha256, digest(bytes));
  }
  assert.equal(fixture.store.writes, 0);
  assert.deepEqual(fixture.store.snapshot(), fixture.before, "request composition preserves every original byte and hash");
}

function assertPartialOutput(entry: InputEntry, text: string, request: string): void {
  const bytes = Buffer.from(text, "utf8");
  const lines = text.match(/[^\n]*\n/g)!;
  const headEnd = Buffer.byteLength(lines.slice(0, 40).join(""));
  const tailStart = Buffer.byteLength(lines.slice(0, 80).join(""));
  assert.equal(entry.delivery, "partial");
  assert.equal(entry.bytes, bytes.length, "partial bytes describe the saved original, not the excerpt");
  assert.equal(entry.sha256, digest(bytes), "partial digest describes the saved original");
  assert.deepEqual(entry.ranges, [{ start: 0, end: headEnd }, { start: tailStart, end: bytes.length }]);
  for (const range of entry.ranges!) assert.ok(request.includes(bytes.subarray(range.start, range.end).toString("utf8")));
  assert.ok(!request.includes(lines[59]), "the historical middle is absent");
  assert.ok(request.includes(`begin lines 1-40 of ${entry.path}`));
  assert.ok(request.includes(`begin lines 81-120 of ${entry.path}`));
  const listing = request.slice(request.indexOf("## Materials not provided complete in this request"));
  assert.ok(listing.includes(entry.path), "each partial output is listed with its original path");
  assert.match(listing, /offers no tool that can read/);
}

test("capacity: an undeclared full no-reader finishing request preserves all history until a legal shrink trigger", async () => {
  const fixture = memoryFixture();
  const composed = await fixture.compose("full");
  assert.equal(composed.limitWalk, undefined);
  assert.equal(composed.inventory.entries.filter(entry => entry.role === "tool_output").length, 4);
  for (const output of fixture.outputs) {
    assert.ok(composed.text.includes(output.text));
    assert.equal(composed.inventory.entries.find(entry => entry.path === output.path)?.delivery, "provided");
  }
  assert.ok(!composed.text.includes("## Materials not provided complete in this request"));
  assertFullFacts(fixture, composed);
});

test("capacity: no-reader paths mechanically excerpt only saved historical outputs, preserve every newest-round output, and inventory exact ranges", async () => {
  const fixture = memoryFixture();
  const composed = await fixture.compose("paths");
  for (const output of fixture.outputs) {
    const entry = composed.inventory.entries.find(item => item.role === "tool_output" && item.path === output.path)!;
    if (output.round < 2) assertPartialOutput(entry, output.text, composed.text);
    else {
      assert.equal(entry.delivery, "provided");
      assert.equal(entry.ranges, undefined);
      assert.ok(composed.text.includes(output.text), "every output of the newest round stays complete, even a long one");
    }
  }
  assertFullFacts(fixture, composed);
});

test("capacity: declared finishing pressure can release L2 and latest saved outputs; original identities and honest still-over remain", async () => {
  const fixture = memoryFixture();
  const composed = await fixture.compose("full", { declaredLimit: { modelId: "capacity-fixture", inputTokens: 1 } });
  assert.equal(composed.inventory.requestShape, "full", "estimate walk only arranges this request");
  assert.equal(composed.limitWalk?.stillOver, true, "level one alone can leave the estimate over its limit");
  assert.deepEqual(composed.limitWalk?.steps.filter(step => step.startsWith("tool:")), fixture.outputs.map(output => `tool:${output.path}`));
  assert.equal(composed.limitWalk?.steps.filter(step => step.startsWith("level2:")).length, fixture.levelTwo.length);
  for (const output of fixture.outputs) {
    const entry = composed.inventory.entries.find(entry => entry.path === output.path)!;
    assert.equal(entry.delivery, "path_only"); assert.equal(entry.sha256, digest(Buffer.from(output.text))); assert.equal(entry.bytes, Buffer.byteLength(output.text));
    assert.ok(!composed.text.includes(output.text));
  }
  assert.match(composed.text, /the local estimate of this request exceeded the input limit declared/);
  assertFullFacts(fixture, composed, true);
});

test("capacity: inline legacy output stays complete and creates no saved output, while separately saved historical output can be partial", async () => {
  const fixture = memoryFixture({ inlineOldest: true });
  const composed = await fixture.compose("paths");
  const legacy = fixture.outputs[0];
  assert.ok(composed.text.includes(legacy.text), "pre-M7 inline bytes remain complete");
  assert.equal(composed.inventory.entries.some(entry => entry.role === "tool_output" && entry.path === legacy.path), false);
  assert.equal(fixture.store.contents.has(legacy.path), false, "read-only composition never invents or migrates a legacy output file");
  const savedHistorical = fixture.outputs[1];
  assertPartialOutput(composed.inventory.entries.find(entry => entry.path === savedHistorical.path)!, savedHistorical.text, composed.text);
  assertFullFacts(fixture, composed);
});

test("capacity: the declared finishing walk stops as soon as its material arrangement fits and preserves supplied identities", async () => {
  const fixture = memoryFixture();
  const full = await fixture.compose("full"), smallest = await fixture.compose("paths");
  const fullEstimate = estimateTokens(full.text), smallestEstimate = estimateTokens(smallest.text);
  assert.ok(smallestEstimate < fullEstimate, "mechanical historical excerpts actually reduce the request estimate");
  const inputTokens = Math.ceil((fullEstimate + smallestEstimate) / 2);
  const composed = await fixture.compose("full", { declaredLimit: { modelId: "capacity-fixture", inputTokens } });
  assert.equal(composed.limitWalk?.stillOver, false);
  assert.ok(composed.limitWalk!.estimatedTokens <= inputTokens);
  assert.ok(composed.limitWalk!.steps.length >= 1 && composed.limitWalk!.steps.length <= 2);
  assert.ok(composed.limitWalk!.steps.every(step => fixture.levelTwo.some(item => step === `level2:${item.path}`) || fixture.outputs.some(output => step === `tool:${output.path}`)));
  for (const output of fixture.outputs.filter(output => output.round === 2)) assert.ok(composed.text.includes(output.text));
  assertFullFacts(fixture, composed, true);
});

test("capacity: mechanical historical head/tail ranges cut a long line at a UTF-8 boundary and explicitly name every omitted byte", async () => {
  const fixture = memoryFixture({ longHistoricalLine: true });
  const composed = await fixture.compose("paths");
  const original = fixture.outputs[0], bytes = Buffer.from(original.text, "utf8");
  const entry = composed.inventory.entries.find(item => item.path === original.path)!;
  assert.equal(entry.delivery, "partial");
  assert.equal(entry.sha256, digest(bytes));
  assert.ok(entry.ranges!.length >= 3, "the long-line cut is its own exact range before the other head lines and tail");
  const first = entry.ranges![0];
  assert.equal(first.start, 0);
  assert.ok(first.end <= 2000 && first.end > 1995, "the prefix ends at the largest UTF-8 boundary within the mechanical line cap");
  for (const range of entry.ranges!) {
    const slice = bytes.subarray(range.start, range.end), text = slice.toString("utf8");
    assert.ok(Buffer.from(text, "utf8").equals(slice), "each retained range has whole UTF-8 characters");
    assert.ok(composed.text.includes(text));
  }
  assert.match(composed.text, /line 1 is cut here: \d+ more bytes of it are not shown/);
  assert.ok(!composed.text.includes("ROUND 1 OP 1 LINE 060"));
  assert.ok(composed.text.slice(composed.text.indexOf("## Materials not provided complete in this request")).includes(original.path));
  assertFullFacts(fixture, composed);
});

const BROAD_HISTORY = Array.from({ length: 60 }, (_value, index) => `${String(index).padStart(2, "0")}: ${"科学Ω🔬 ".repeat(50)}\n`).join("");

test("capacity: broad short historical tables use precise UTF-8 byte ranges only on the existing shrink ladder", async () => {
  const middle = "ADVERSE DIAGNOSTIC ONLY_IN_OMITTED_MIDDLE: synthetic failure, not a measured result.\n";
  const text = `${BROAD_HISTORY.slice(0, BROAD_HISTORY.length / 2)}${middle}${BROAD_HISTORY.slice(BROAD_HISTORY.length / 2)}`;
  const fixture = memoryFixture({ historicalText: text });
  const original = fixture.outputs[0], bytes = Buffer.from(original.text);
  let full = await fixture.compose("full");
  assert.ok(full.text.includes(text), "no estimate or rejection: old history is not automatically excerpted");
  // Preserve the failure facts outside its result payload. No keyword selector rescues the middle.
  const opPath = toolRoundPaths(fixture.context.toolRounds[0]).op(1);
  const op = JSON.parse((await fixture.store.readBytes(opPath)).toString("utf8")) as ToolOpRecord;
  op.result!.outcome = "failed";
  op.result!.summary = "OPERATION FACT ROUND 1 OP 1: SYNTHETIC failed operation, no validated result; diagnostic saved in the output.";
  fixture.store.put(opPath, op);
  fixture.before.splice(0, fixture.before.length, ...fixture.store.snapshot());
  full = await fixture.compose("full");
  const paths = await fixture.compose("paths");
  const entry = paths.inventory.entries.find(item => item.path === original.path)!;
  assert.equal(entry.delivery, "partial");
  assert.equal(entry.sha256, digest(bytes));
  assert.equal(entry.bytes, bytes.length);
  assert.equal(entry.ranges!.length, 2);
  const [head, tail] = entry.ranges!;
  assert.equal(head.start, 0);
  assert.ok(head.end <= 2000 && head.end > 1996);
  assert.equal(tail.end, bytes.length);
  assert.ok(bytes.length - tail.start <= 2000 && bytes.length - tail.start > 1996);
  assert.ok(head.end < tail.start);
  for (const range of entry.ranges!) {
    const retained = bytes.subarray(range.start, range.end);
    assert.ok(Buffer.from(new TextDecoder("utf-8", { fatal: true }).decode(retained)).equals(retained));
    assert.ok(paths.text.includes(retained.toString("utf8")));
    assert.ok(paths.text.includes(`begin bytes ${range.start}-${range.end} of ${original.path} (end exclusive)`));
  }
  assert.ok(!paths.text.includes(middle), "an explicitly omitted adverse middle is not falsely reported as supplied");
  assert.ok(paths.text.includes(`Bytes ${head.end}-${tail.start} are not supplied: ${tail.start - head.end} bytes omitted`));
  assert.ok(paths.text.includes("failed. OPERATION FACT ROUND 1 OP 1: SYNTHETIC failed operation, no validated result"));
  assert.ok(paths.text.includes(JSON.stringify({ tool: "read_file", path: "sources/synthetic-0-0.txt" })));
  assert.match(paths.text, /offers no tool that can read/);
  assert.match(paths.text, /not full text supplied in this call/);
  assert.match(paths.text, /not a scientific summary/);
  assert.ok(Buffer.byteLength(paths.text) < Buffer.byteLength(full.text));
  assert.ok(estimateTokens(paths.text) < estimateTokens(full.text));
  for (const output of fixture.outputs.filter(item => item.round === 2)) {
    assert.ok(paths.text.includes(output.text), "the entire latest round stays full");
    assert.equal(paths.inventory.entries.find(item => item.path === output.path)?.delivery, "provided");
  }
  const declared = await fixture.compose("full", { declaredLimit: { modelId: "broad-history", inputTokens: 1 } });
  assert.equal(declared.limitWalk?.stillOver, true, "an over-limit estimate still composes a request, not a refusal");
  const declaredEntry = declared.inventory.entries.find(item => item.path === original.path)!;
  assert.equal(declaredEntry.delivery, "path_only"); assert.equal(declaredEntry.ranges, undefined); assert.equal(declaredEntry.sha256, entry.sha256); assert.equal(declaredEntry.bytes, entry.bytes);
  assertFullFacts(fixture, paths);
  assertFullFacts(fixture, declared, true);
});

test("capacity: broad historical inline results and invalid UTF-8 never use the new byte fallback", async () => {
  const inline = memoryFixture({ inlineOldest: true, historicalText: BROAD_HISTORY });
  const composed = await inline.compose("paths");
  assert.ok(composed.text.includes(inline.outputs[0].text));
  assert.equal(composed.inventory.entries.some(entry => entry.path === inline.outputs[0].path), false);
  assertFullFacts(inline, composed);
  const fixture = memoryFixture({ historicalText: BROAD_HISTORY });
  const corrupt = Buffer.from(BROAD_HISTORY);
  corrupt[5] = 0xff;
  fixture.store.contents.set(fixture.outputs[0].path, corrupt);
  const full = await fixture.compose("full"), paths = await fixture.compose("paths");
  const entry = paths.inventory.entries.find(item => item.path === fixture.outputs[0].path)!;
  assert.equal(entry.delivery, "provided", "invalid UTF-8 keeps the old full result representation");
  assert.equal(entry.sha256, digest(corrupt));
  assert.ok(paths.text.includes(corrupt.toString("utf8")));
  assert.ok(full.text.includes(corrupt.toString("utf8")));
  assert.equal(fixture.store.writes, 0);
  assert.ok((await fixture.store.readBytes(fixture.outputs[0].path)).equals(corrupt));
});

for (const rejectAgain of [false, true]) test(`capacity: broad short history after a real scripted 413 ${rejectAgain ? "pauses on a second rejection" : "delivers with a strictly smaller resend"}`, async t => {
  const { root } = await newTask(t, { roundCap: 2 });
  const latest = `${BROAD_HISTORY}LATEST ROUND REMAINS COMPLETE\n`;
  const tools = new ScriptedTools((_operation, number) => ({ outcome: "completed", summary: `SYNTHETIC operation ${number}`, output: number === 1 ? BROAD_HISTORY : latest }));
  const provider = new ScriptedProvider((request, number) => {
    if (number <= 2) return { text: toolBlock([{ tool: "read_file", path: "sources/synthetic.txt" }]), finishReason: "stop" };
    if (number === 3 || rejectAgain) throw new ProviderFailure("context_rejected", "Synthetic HTTP 413: broad history too large", 413);
    return syntheticAnswer(request);
  });
  const result = await (await LightweightEngine.open(root, { provider, tools })).advance();
  assert.equal(provider.count, 4, "one genuinely smaller resend only");
  assert.equal(tools.count, 2, "no repeat operation or extra tool round for shrink recovery");
  const first = provider.requests[2], second = provider.requests[3];
  assert.ok(Buffer.byteLength(second.requestText) < Buffer.byteLength(first.requestText));
  assert.ok(estimateTokens(second.requestText) < estimateTokens(first.requestText));
  assert.ok(first.requestText.includes(latest), "no pressure: the initial finishing request carries the complete latest result");
  assert.ok(!second.requestText.includes(latest), "actual capacity refusal permits releasing the latest saved result by path");
  const entries = (await readJson<InputInventory>(root, callPaths(second.callId).inputs)).entries.filter(entry => entry.role === "tool_output");
  assert.deepEqual(entries.map(entry => entry.delivery), ["path_only", "path_only"]);
  assert.equal(entries[0].ranges, undefined); assert.equal(entries[0].sha256, digest(Buffer.from(BROAD_HISTORY)));
  assert.equal((await readBytes(root, entries[0].path)).toString("utf8"), BROAD_HISTORY);
  if (rejectAgain) assert.ok(isPause(result.view, "context_rejected"));
  else assert.deepEqual(result.view.position?.delivered, [FIRST]);
  await assertRequestRecords(root, provider.requests);
});

test("capacity: long saved read_file outputs remain by path, including the newest round", async () => {
  const fixture = memoryFixture();
  const composed = await fixture.compose("paths", { plan: { purpose: "stage" }, offeredTools: ["read_file"], withheld: null });
  assert.deepEqual(composed.inventory.entries.filter(entry => entry.role === "tool_output").map(entry => entry.delivery), ["path_only", "path_only", "path_only", "path_only"]);
  for (const output of fixture.outputs) {
    assert.ok(!composed.text.includes(output.text));
    assert.ok(composed.text.slice(composed.text.indexOf("## Materials not provided complete in this request")).includes(output.path));
  }
  for (const item of fixture.outside) assert.ok(composed.text.includes(item.text));
  assert.equal(fixture.store.writes, 0);
  assert.deepEqual(fixture.store.snapshot(), fixture.before);
});

for (const rejectAgain of [false, true]) test(`capacity: scripted 413 after two rounds recovers once with saved paths${rejectAgain ? " then pauses after another rejection" : " and delivers"}; resends are bounded and never rounds`, async t => {
  const { root } = await newTask(t, { roundCap: 2 });
  const old = outputText("ENGINE OLD"), latest = outputText("ENGINE LATEST");
  const tools = new ScriptedTools((_operation, number) => ({ outcome: "completed", summary: `ENGINE FACT ${number}`, output: number === 1 ? old : latest }));
  const provider = new ScriptedProvider((request, number) => {
    if (number <= 2) return { text: toolBlock([{ tool: "read_file", path: "sources/synthetic.txt" }], `ENGINE AUTHOR ${number}\n`), finishReason: "stop" };
    if (number === 3 || rejectAgain) throw new ProviderFailure("context_rejected", "Synthetic HTTP 413: request too large", 413);
    return syntheticAnswer(request);
  });
  const engine = await LightweightEngine.open(root, { provider, tools });
  const result = await engine.advance();
  assert.equal(provider.count, 4, "two rounds, one rejected full finishing request, one changed resend only");
  assert.equal(tools.count, 2, "length recovery never executes or consumes another tool round");
  const initial = provider.requests[2], retried = provider.requests[3];
  assert.ok(initial.requestText.includes(old) && initial.requestText.includes(latest), "without a declared limit history stays full until the 413");
  assert.ok(initial.requestText.includes("No tools are offered in this request."));
  const inventory = await readJson<InputInventory>(root, callPaths(retried.callId).inputs);
  const outputs = inventory.entries.filter(entry => entry.role === "tool_output");
  assert.deepEqual(outputs.map(entry => entry.delivery), ["path_only", "path_only"]);
  assert.ok(Buffer.byteLength(retried.requestText) < Buffer.byteLength(initial.requestText)); assert.ok(estimateTokens(retried.requestText) < estimateTokens(initial.requestText));
  for (const [index, text] of [old, latest].entries()) { assert.equal(outputs[index].sha256, digest(Buffer.from(text))); assert.equal(outputs[index].bytes, Buffer.byteLength(text)); assert.ok(!retried.requestText.includes(text)); }
  assert.ok(retried.requestText.includes("ENGINE AUTHOR 1\n") && retried.requestText.includes("ENGINE AUTHOR 2\n"));
  assert.ok(retried.requestText.includes("ENGINE FACT 1") && retried.requestText.includes("ENGINE FACT 2"));
  const meta = await readMeta(root, retried.callId);
  assert.equal(meta.plan?.resendOf?.reason, "shrink");
  assert.deepEqual(meta.offeredTools, []);
  const rounds = await readJson<{ byStage: Record<string, { answers: unknown[] }> }>(root, "run/rounds.json");
  assert.equal(rounds.byStage[FIRST].answers.length, 2);
  for (const [index, text] of [old, latest].entries()) {
    const outputPath = toolOutputPath(provider.callIds[index], 1);
    const bytes = await readBytes(root, outputPath);
    const op = await readJson<ToolOpRecord>(root, toolRoundPaths(provider.callIds[index]).op(1));
    assert.equal(bytes.toString("utf8"), text);
    assert.equal(op.result?.outputSha256, digest(bytes));
  }
  if (rejectAgain) {
    assert.ok(isPause(result.view, "context_rejected"));
    assert.deepEqual(result.view.machine.kind === "technical_pause" && result.view.machine.exits, ["retry", "retry_with_larger_model"]);
  } else assert.deepEqual(result.view.position?.delivered, [FIRST]);
  await assertRequestRecords(root, provider.requests);
});

test("capacity: short history is complete without pressure; a refused finishing request can release the newest long saved output once", async t => {
  const { root } = await newTask(t, { roundCap: 2 });
  const old = outputText("SHORT OLD", 2), latest = outputText("LONG LATEST");
  const tools = new ScriptedTools((_operation, number) => ({ outcome: "completed", summary: "Synthetic short-history result", output: number === 1 ? old : latest }));
  const provider = new ScriptedProvider((_request, number) => {
    if (number <= 2) return { text: toolBlock([{ tool: "read_file", path: "sources/synthetic.txt" }]), finishReason: "stop" };
    throw new ProviderFailure("context_rejected", "Synthetic HTTP 413: request too large", 413);
  });
  const result = await (await LightweightEngine.open(root, { provider, tools })).advance();
  assert.ok(isPause(result.view, "context_rejected"));
  assert.equal(provider.count, 4, "the new latest-output path fallback earns exactly one smaller resend");
  assert.equal(tools.count, 2);
  assert.ok(provider.requests[2].requestText.includes(old) && provider.requests[2].requestText.includes(latest));
  assert.ok(Buffer.byteLength(provider.requests[3].requestText) < Buffer.byteLength(provider.requests[2].requestText)); assert.ok(estimateTokens(provider.requests[3].requestText) < estimateTokens(provider.requests[2].requestText));
  await assertRequestRecords(root, provider.requests);
});

const NON_BENEFICIAL_HISTORY = [
  { label: "81 tiny lines", text: "a\n".repeat(81) },
  { label: "a 2001-byte single line", text: "a".repeat(2001) },
  { label: "three 1500-byte broad lines", text: `${"a".repeat(1499)}\n`.repeat(3) },
] as const;

for (const example of NON_BENEFICIAL_HISTORY) {
  test(`capacity-benefit: ${example.label} stays full without pressure; declared finishing pressure preserves its identity by path`, async () => {
    const fixture = memoryFixture({ historicalText: example.text });
    const full = await fixture.compose("full"), paths = await fixture.compose("paths");
    assert.deepEqual(paths.inventory.entries.filter(entry => entry.role === "tool_output").map(entry => entry.delivery), ["provided", "provided", "provided", "provided"]);
    assert.equal(paths.text, full.text, "a shrink shape must never enlarge the rendered request with labels and disclosures");
    const limited = await fixture.compose("full", { declaredLimit: { modelId: "capacity-fixture", inputTokens: 1 } });
    assert.ok(limited.limitWalk!.steps.length > 0, "the authorized path fallback differs from the non-beneficial excerpt");
    assert.equal(limited.limitWalk?.stillOver, true, "an estimate cannot refuse protected full materials");
    assert.ok(Buffer.byteLength(limited.text) < Buffer.byteLength(full.text));
    for (const output of fixture.outputs) { const entry = limited.inventory.entries.find(item => item.path === output.path)!; assert.equal(entry.delivery, "path_only"); assert.equal(entry.sha256, digest(Buffer.from(output.text))); assert.equal(entry.bytes, Buffer.byteLength(output.text)); }
    assertFullFacts(fixture, paths);
    assertFullFacts(fixture, limited, true);
  });

  test(`capacity-benefit: ${example.label} does not force a larger excerpt; the latest large saved output permits one smaller path resend`, async t => {
    const { root } = await newTask(t, { roundCap: 2 });
    const latest = outputText("NON-BENEFICIAL LATEST");
    const tools = new ScriptedTools((_operation, number) => ({ outcome: "completed", summary: "Synthetic non-beneficial history", output: number === 1 ? example.text : latest }));
    const provider = new ScriptedProvider((_request, number) => {
      if (number <= 2) return { text: toolBlock([{ tool: "read_file", path: "sources/synthetic.txt" }]), finishReason: "stop" };
      throw new ProviderFailure("context_rejected", "Synthetic HTTP 413: request too large", 413);
    });
    const result = await (await LightweightEngine.open(root, { provider, tools })).advance();
    assert.ok(isPause(result.view, "context_rejected"));
    assert.equal(provider.count, 4, "two rounds, one refused finishing request and one strictly smaller saved-path resend");
    assert.equal(tools.count, 2);
    assert.ok(provider.requests[2].requestText.includes(example.text) && provider.requests[2].requestText.includes(latest));
    assert.ok(Buffer.byteLength(provider.requests[3].requestText) < Buffer.byteLength(provider.requests[2].requestText)); assert.ok(estimateTokens(provider.requests[3].requestText) < estimateTokens(provider.requests[2].requestText));
    await assertRequestRecords(root, provider.requests);
  });
}

test("capacity-missing-history: a malformed earlier operation already supplied as missing cannot throw in the shape predicate or create phantom resends", async () => {
  const fixture = memoryFixture({ malformedHistory: true });
  const composed = await fixture.compose("full", {}, { tolerateMissingInputs: true });
  const outputs = composed.inventory.entries.filter(entry => entry.role === "tool_output");
  assert.equal(outputs.length, 2, "only the two outputs of the latest intact round were actually supplied");
  assert.ok(outputs.every(entry => entry.delivery === "provided"));
  for (const output of fixture.outputs) {
    if (output.round < 2) {
      assert.ok(!outputs.some(entry => entry.path === output.path), "the rejected inventory contains no output from a legally omitted bad operation");
      assert.ok(composed.missing.some(item => item.path === output.path.replace(/\.output\.txt$/, ".json")));
    } else assert.ok(composed.text.includes(output.text));
  }
  assert.equal(composed.inventory.entries.filter(entry => entry.role === "tool_result" && entry.delivery === "missing").length, 2);
  const helps = await shapeWouldChangeRequest(fixture.store, fixture.state, { from: "full", to: "paths", readTool: false,
    materialOverrides: fixture.context.materialOverrides, toolRounds: fixture.context.toolRounds, inputEntries: composed.inventory.entries });
  assert.equal(helps, false, "missing earlier operations must be filtered by the rejected inventory before parsing their records");
  assert.equal(fixture.store.writes, 0);
  assert.deepEqual(fixture.store.snapshot(), fixture.before);
});

test("capacity-recovery-account: the mandatory rejection account makes a marginal historical excerpt non-beneficial at no-reader paths", async () => {
  const fixture = memoryFixture({ firstStage: true, twoRounds: true, historicalText: "aaa!".repeat(843) });
  const rejectedCallId = "call-00000000-0000-4000-8000-0000000000fe";
  const context: Partial<RequestContext> = { plan: { purpose: "stage" }, withheld: { reason: "no_tools_configured" }, shrinkReason: `the request of call ${rejectedCallId} was rejected for its length`,
    lastIncompletion: { kind: "rejected_for_length", callId: rejectedCallId, httpStatus: 413 } };
  const recoveryFull = await fixture.compose("full", context), candidate = await fixture.compose("paths", context);
  assert.equal(candidate.inventory.entries.filter(entry => entry.level === 2 || entry.level === 3).length, 0);
  assert.deepEqual(candidate.inventory.entries.filter(entry => entry.role === "tool_output").map(entry => entry.delivery), ["provided", "provided"],
    "charge previousRequestText(rejected_for_length, true), including the newly required listing account, before allowing the excerpt");
  assert.equal(candidate.text, recoveryFull.text, "the marginal excerpt cannot earn a shrink decision after the mandatory recovery account is charged");
  assert.match(candidate.text, /## Previous request of this stage/);
  assert.ok(candidate.text.includes(rejectedCallId));
  for (const output of fixture.outputs) assert.ok(candidate.text.includes(output.text));
  assert.equal(fixture.store.writes, 0);
  assert.deepEqual(fixture.store.snapshot(), fixture.before);
});

test("capacity-recovery-account: HTTP413 and transport refusal permit only the genuinely smaller latest-output path resend", async t => {
  const observed: { transportGuard: boolean; calls: number }[] = [];
  for (const transportGuard of [false, true]) {
    const { root } = await newTask(t, { roundCap: 2 });
    const old = "aaa!".repeat(843), latest = outputText("RECOVERY ACCOUNT LATEST");
    const tools = new ScriptedTools((_operation, number) => ({ outcome: "completed", summary: "Synthetic marginal recovery result", output: number === 1 ? old : latest }));
    const provider = new ScriptedProvider((_request, number) => {
      if (number <= 2) return { text: toolBlock([{ tool: "read_file", path: "sources/synthetic.txt" }]), finishReason: "stop" };
      throw transportGuard
        ? new ProviderFailure("context_rejected", "Synthetic transport guard: request too large", undefined, { transportGuard: true, localRefusal: true })
        : new ProviderFailure("context_rejected", "Synthetic HTTP 413: request too large", 413);
    });
    const result = await (await LightweightEngine.open(root, { provider, tools })).advance();
    assert.ok(isPause(result.view, "context_rejected"));
    const sentBytes = provider.requests.slice(2).map(request => Buffer.byteLength(request.requestText));
    assert.equal(sentBytes.length, 2); assert.ok(sentBytes[1] < sentBytes[0]); assert.ok(estimateTokens(provider.requests[3].requestText) < estimateTokens(provider.requests[2].requestText));
    t.diagnostic(`${transportGuard ? "transport guard" : "HTTP 413"}: finishing request bytes ${sentBytes.join(" -> ")}`);
    observed.push({ transportGuard, calls: provider.count });
    assert.equal(tools.count, 2);
    assert.ok(provider.requests[2].requestText.includes(old) && provider.requests[2].requestText.includes(latest));
    assert.equal((await readMeta(root, provider.callIds[2])).notSent === true, transportGuard);
    await assertRequestRecords(root, provider.requests);
  }
  assert.deepEqual(observed, [{ transportGuard: false, calls: 4 }, { transportGuard: true, calls: 4 }],
    "both routes allow exactly one strictly smaller saved-path resend, then pause on the second rejection");
});
