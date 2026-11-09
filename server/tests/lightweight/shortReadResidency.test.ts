// SYNTHETIC / NOT RESEARCH: request composition only, with immutable in-memory
// tool records. No tool, interpreter, provider, service or source file is opened.
import "../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import type { InputEntry } from "../../src/lightweight/calls.js";
import { estimateTokens } from "../../src/lightweight/modelLimits.js";
import { composeRequest, SHORT_READ_RESIDENCY, type RequestContext } from "../../src/lightweight/request.js";
import { RESEARCH_NOTE_PATH } from "../../src/lightweight/researchRecords.js";
import { initialRunState } from "../../src/lightweight/state.js";
import { LIGHTWEIGHT_STAGES } from "../../src/lightweight/stages.js";
import { FileRunStore, StorageIoError } from "../../src/lightweight/store.js";
import { toolOutputPath, toolRoundPaths } from "../../src/lightweight/toolRounds.js";
import type { ToolName } from "../../src/lightweight/toolRequests.js";
import type { RequestShape } from "../../src/lightweight/types.js";

const FIXTURE = "SYNTHETIC SHORT READ RESIDENCY FIXTURE - NOT RESEARCH";
const STAGE = LIGHTWEIGHT_STAGES[0].id;
const NOW = "2026-10-11T00:00:00.000Z";
const CALL = "call-00000000-0000-4000-8000-0000000000ff";
const digest = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

class ReadOnlyMemoryStore extends FileRunStore {
  readonly contents = new Map<string, Buffer>();
  readonly reads: string[] = [];
  readonly forbiddenSources = new Set<string>();
  writes = 0;
  constructor() { super("F:/synthetic-short-read-memory-store-never-created"); }
  put(relative: string, value: string | object): void {
    this.contents.set(relative, Buffer.from(typeof value === "string" ? value : `${JSON.stringify(value)}\n`, "utf8"));
  }
  override async readBytes(relative: string): Promise<Buffer> {
    this.reads.push(relative);
    assert.ok(!this.forbiddenSources.has(relative), `${FIXTURE}: must not reopen params.path ${relative}`);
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
  private cannotWrite(): never { this.writes++; throw new Error("Short-read composition must not write"); }
  override async writeText(): Promise<void> { this.cannotWrite(); }
  override async writeJson(): Promise<void> { this.cannotWrite(); }
  override async appendText(): Promise<void> { this.cannotWrite(); }
  snapshot(): [string, string][] { return [...this.contents].map(([relative, bytes]) => [relative, digest(bytes)]); }
}

interface Spec {
  text: string;
  original?: string;
  tool?: ToolName;
  outcome?: "completed" | "failed";
  inline?: boolean;
  params?: Record<string, unknown>;
}
interface Output extends Spec { path: string; round: number; position: number; tool: ToolName; outcome: "completed" | "failed" }

function fixture(roundSpecs: readonly (readonly Spec[])[], note = `${FIXTURE}\nNo research was performed.\n`) {
  const store = new ReadOnlyMemoryStore();
  store.put(RESEARCH_NOTE_PATH, note);
  const rounds: string[] = [], outputs: Output[] = [], outside: string[] = [];
  for (const [round, specs] of roundSpecs.entries()) {
    const callId = `call-00000000-0000-4000-8000-${String(round + 1).padStart(12, "0")}`;
    rounds.push(callId);
    const paths = toolRoundPaths(callId);
    const author = `${FIXTURE}\nAUTHOR ROUND ${round + 1}:  原样 Ω🔬.\n`;
    outside.push(author);
    store.put(paths.outside, author);
    const entries = specs.map((spec, index) => ({ position: index + 1, tool: spec.tool ?? "read_file", executable: true,
      params: spec.params ?? { path: `sources/never-reopen-${round + 1}-${index + 1}.txt` }, problems: [], adjustments: [], defects: [] }));
    store.put(paths.round, { schemaVersion: 1, callId, stageId: STAGE, segments: [callId], at: NOW, blockForms: ["json"],
      entries, outsidePath: paths.outside, offeredTools: ["read_file"], notes: [] });
    for (const [index, spec] of specs.entries()) {
      const entry = entries[index], outcome = spec.outcome ?? "completed";
      const path = toolOutputPath(callId, entry.position), bytes = Buffer.from(spec.original ?? spec.text, "utf8");
      if (typeof entry.params.path === "string") store.forbiddenSources.add(entry.params.path);
      store.put(paths.op(entry.position), { schemaVersion: 1, opId: `${callId}-op-${entry.position}`, callId, stageId: STAGE,
        position: entry.position, tool: entry.tool, params: entry.params, status: "result_saved", history: [],
        result: { outcome, summary: `${FIXTURE}: ${outcome} operation ${round + 1}/${entry.position}`,
          ...(spec.inline ? { output: spec.text } : { outputPath: path, outputBytes: bytes.length, outputSha256: digest(bytes) }) } });
      if (!spec.inline) store.put(path, spec.text);
      outputs.push({ ...spec, path, round, position: entry.position, tool: entry.tool, outcome });
    }
  }
  const state = { ...initialRunState(NOW), position: { stageId: STAGE, delivered: [] } };
  const context: RequestContext = { plan: { purpose: "stage" }, offeredTools: ["read_file"], withheld: null,
    roundsUsed: rounds.length, roundCap: rounds.length + 1, answerSoFar: [], continuation: null, toolRounds: rounds,
    materialOverrides: { [STAGE]: { level2: [], level3: [] } } };
  const before = store.snapshot();
  const compose = (shape: RequestShape = "paths", overrides: Partial<RequestContext> = {}) =>
    composeRequest(store, { ...state, requestShape: shape }, CALL, "synthetic-short-read-fixture", { ...context, ...overrides });
  return { store, rounds, outputs, outside, before, compose };
}
type Fixture = ReturnType<typeof fixture>;
type Composed = Awaited<ReturnType<typeof composeRequest>>;

function outputEntry(composed: Composed, output: Output): InputEntry {
  const entries = composed.inventory.entries.filter(entry => entry.role === "tool_output" && entry.path === output.path);
  assert.equal(entries.length, 1, `${output.path}: one saved output entry`);
  return entries[0];
}
function renderedOutput(output: Output): string {
  return `  Output (output of entry ${output.position} (${output.tool}) of tool round ${output.round + 1}, saved as ${output.path}):\n\n`
    + output.text + (output.text.endsWith("\n") ? "" : "\n");
}
function assertIdentity(entry: InputEntry, output: Output): void {
  const bytes = Buffer.from(output.text, "utf8");
  assert.equal(entry.bytes, bytes.length, "inventory describes the original saved output bytes");
  assert.equal(entry.sha256, digest(bytes), "inventory preserves the saved output's original hash");
}
function assertUnchanged(f: Fixture): void {
  assert.equal(f.store.writes, 0);
  assert.deepEqual(f.store.snapshot(), f.before);
  assert.ok(f.store.reads.every(relative => !f.store.forbiddenSources.has(relative)), "only saved outputs, never params.path, were read");
}

test("short read paths: completed current-stage saved reads remain verbatim across several later rounds (SYNTHETIC / NOT RESEARCH)", async () => {
  const f = fixture([[{ text: `${FIXTURE}\n  2| 范围 Ω🔬\n  3| leading spaces stay.\n` }],
    [{ text: `${FIXTURE}\nSECOND READ\n` }], [{ text: `${FIXTURE}\nTHIRD READ without final newline` }]]);
  for (const count of [1, 2, 3]) {
    const composed = await f.compose("paths", { toolRounds: f.rounds.slice(0, count), roundsUsed: count });
    for (const output of f.outputs.slice(0, count)) {
      const entry = outputEntry(composed, output);
      assert.equal(entry.delivery, "provided");
      assert.match(entry.note ?? "", /^bounded verbatim read result:/);
      assert.equal(entry.ranges, undefined, "resident results are whole bytes, not a new excerpt");
      assert.ok(composed.text.includes(renderedOutput(output)), "saved text, including whitespace, is copied verbatim");
      assertIdentity(entry, output);
    }
    for (const author of f.outside.slice(0, count)) assert.ok(composed.text.includes(author));
  }
  for (const output of f.outputs) assert.ok(f.store.reads.includes(output.path));
  assertUnchanged(f);
});

test("short read quota: 8192 saved bytes are eligible but 8193 bytes are not, including multibyte UTF-8 (SYNTHETIC / NOT RESEARCH)", async () => {
  assert.deepEqual(SHORT_READ_RESIDENCY, { itemBytes: 8192, totalBytes: 32768, items: 16 });
  const exact = `Ω${"a".repeat(8190)}`;
  assert.equal(Buffer.byteLength(exact), 8192);
  const f = fixture([[{ text: exact }, { text: `${exact}b` }]]);
  const composed = await f.compose();
  assert.deepEqual(f.outputs.map(output => outputEntry(composed, output).delivery), ["provided", "path_only"]);
  assert.ok(composed.text.includes(renderedOutput(f.outputs[0])));
  assert.ok(!composed.text.includes(f.outputs[1].text));
  for (const output of f.outputs) assertIdentity(outputEntry(composed, output), output);
  assertUnchanged(f);
});

test("short read quota: rendered labels count toward 32768 bytes and newest eligible reads win (SYNTHETIC / NOT RESEARCH)", async () => {
  const f = fixture(Array.from({ length: 4 }, (_unused, index) => [{ text: `${index}${"q".repeat(8191)}` }]));
  assert.equal(f.outputs.reduce((sum, output) => sum + Buffer.byteLength(output.text), 0), 32768);
  assert.ok(f.outputs.reduce((sum, output) => sum + Buffer.byteLength(renderedOutput(output)), 0) > 32768,
    "the raw payload total would fit, but its four labels would not");
  const composed = await f.compose();
  assert.deepEqual(f.outputs.map(output => outputEntry(composed, output).delivery), ["path_only", "provided", "provided", "provided"]);
  const retained = f.outputs.filter(output => outputEntry(composed, output).delivery === "provided");
  assert.ok(retained.reduce((sum, output) => sum + Buffer.byteLength(renderedOutput(output)), 0) <= 32768);
  for (const output of retained) assert.ok(composed.text.includes(renderedOutput(output)));
  assertUnchanged(f);
});

test("short read quota: at most sixteen results, latest first across rounds and within a round (SYNTHETIC / NOT RESEARCH)", async () => {
  for (const sameRound of [false, true]) {
    const specs = Array.from({ length: 20 }, (_unused, index) => ({ text: `${FIXTURE}\nREAD ${String(index).padStart(2, "0")}\n` }));
    const f = fixture(sameRound ? [specs] : specs.map(spec => [spec]));
    const composed = await f.compose();
    assert.deepEqual(f.outputs.map(output => outputEntry(composed, output).delivery),
      [...Array<string>(4).fill("path_only"), ...Array<string>(16).fill("provided")]);
    assert.equal(composed.inventory.entries.filter(entry => entry.note?.startsWith("bounded verbatim read result:")).length, 16);
    for (const output of f.outputs.slice(4)) assert.ok(composed.text.includes(renderedOutput(output)));
    assertUnchanged(f);
  }
});

test("short read eligibility: failed reads, search, python and list outputs get no protection; legacy inline remains complete (SYNTHETIC / NOT RESEARCH)", async () => {
  const tools: ToolName[] = ["read_file", "search", "python", "list_files"];
  const f = fixture([tools.map((tool, index) => ({ tool, outcome: index === 0 ? "failed" as const : "completed" as const,
    text: `${FIXTURE}\nUNPROTECTED ${tool}\n` })),
  [{ tool: "read_file", inline: true, text: `${FIXTURE}\nINLINE ORIGINAL ${"v".repeat(40000)}\n` },
    { text: `${FIXTURE}\nSAVED COMPLETED READ\n` }]]);
  const composed = await f.compose();
  for (const output of f.outputs.slice(0, 4)) {
    const entry = outputEntry(composed, output);
    assert.equal(entry.delivery, "path_only");
    assert.ok(!entry.note?.startsWith("bounded verbatim read result:"));
    assert.ok(!composed.text.includes(output.text));
    assertIdentity(entry, output);
  }
  const inline = f.outputs[4];
  assert.ok(composed.text.includes(inline.text), "inline originals keep their previous full behavior even over the new quota");
  assert.equal(composed.inventory.entries.some(entry => entry.role === "tool_output" && entry.path === inline.path), false);
  assert.equal(f.store.contents.has(inline.path), false, "no inline-to-file migration");
  assert.equal(outputEntry(composed, f.outputs[5]).delivery, "provided");
  assert.match(composed.text, /failed operation 1\/1/);
  assertUnchanged(f);
});

test("short read pressure: paths can release residents against a one-token declared capacity and truthfully remain over (SYNTHETIC / NOT RESEARCH)", async () => {
  const f = fixture([[{ text: `${FIXTURE}\nOLDER\n` }], [{ text: `${FIXTURE}\nLATEST\n` }]]);
  const composed = await f.compose("paths", { declaredLimit: { modelId: "synthetic-residency", inputTokens: 1 } });
  assert.deepEqual(f.outputs.map(output => outputEntry(composed, output).delivery), ["path_only", "path_only"]);
  assert.deepEqual(composed.limitWalk?.steps, f.outputs.map(output => `tool:${output.path}`), "release older reads first, including the newest when needed");
  assert.equal(composed.limitWalk?.stillOver, true);
  assert.equal(composed.limitWalk?.estimatedTokens, estimateTokens(composed.text));
  assert.equal(composed.inventory.limitWalk?.stillOver, true);
  assert.equal(composed.inventory.requestShape, "paths");
  assert.equal(composed.toolsWithdrawn, false);
  assert.deepEqual(composed.missing, []);
  assert.ok(composed.text.length > 0, "composition returns the over-estimate request instead of imposing a send refusal");
  for (const output of f.outputs) assertIdentity(outputEntry(composed, output), output);
  assertUnchanged(f);
});

test("short read release plan: a paths resend can explicitly release retention without changing original records (SYNTHETIC / NOT RESEARCH)", async () => {
  const f = fixture([[{ text: `${FIXTURE}\nREAD TO RELEASE\n` }]]);
  const resident = await f.compose();
  assert.equal(outputEntry(resident, f.outputs[0]).delivery, "provided");
  const released = await f.compose("paths", { plan: { purpose: "stage", releaseReadRetention: true } });
  assert.equal(outputEntry(released, f.outputs[0]).delivery, "path_only");
  assert.ok(!released.text.includes(f.outputs[0].text));
  assertIdentity(outputEntry(released, f.outputs[0]), f.outputs[0]);
  assertUnchanged(f);
});

test("short read presentation: saved UTF-8 ranges, source hash annotations, empty hex and empty output stay unchanged (SYNTHETIC / NOT RESEARCH)", async () => {
  const sourceBytes = Buffer.from("unused source line\n范围 Ω🔬\n", "utf8"), sourceHash = digest(sourceBytes);
  const range = `----- begin lines 2-2 of 2 of sources/range.txt (sha256 ${sourceHash.slice(0, 16)}; line numbers added) -----\n2| 范围 Ω🔬\n----- end lines 2-2 of sources/range.txt -----\n`;
  const hex = "bytes 0-0 of sources/empty.bin (hex): \n";
  const f = fixture([[{ text: range, params: { path: "sources/range.txt", startLine: 2, endLine: 2 } },
    { text: hex, params: { path: "sources/empty.bin" } }, { text: "", params: { path: "sources/empty.txt" } }]]);
  const composed = await f.compose();
  for (const output of f.outputs) {
    const entry = outputEntry(composed, output);
    assert.equal(entry.delivery, "provided");
    assert.equal(entry.ranges, undefined, "saved range/hex rendering is not reinterpreted as source bytes");
    assertIdentity(entry, output);
    assert.ok(composed.text.includes(renderedOutput(output)));
  }
  assert.ok(composed.text.includes(sourceHash.slice(0, 16)));
  assert.equal(outputEntry(composed, f.outputs[2]).sha256, digest(Buffer.alloc(0)));
  assertUnchanged(f);
});

test("short read no-reader regression: historical UTF-8 ranges/full latest without pressure; truthful paths under pressure (SYNTHETIC / NOT RESEARCH)", async () => {
  const lines = Array.from({ length: 120 }, (_unused, index) => `${String(index).padStart(3, "0")} 历史 Ω🔬 ${"z".repeat(100)}\n`);
  const historical = lines.join(""), latest = `${FIXTURE}\nLATEST ${"y".repeat(40000)}\n`;
  const f = fixture([[{ text: historical }], [{ text: latest }]]);
  for (const declaredLimit of [undefined, { modelId: "synthetic-no-reader", inputTokens: 1 }]) {
    const composed = await f.compose("paths", { plan: { purpose: "wrapup", wrapUpReason: "rounds_exhausted" }, offeredTools: [],
      withheld: { reason: "rounds_exhausted" }, declaredLimit });
    const earlier = outputEntry(composed, f.outputs[0]);
    if (declaredLimit) {
      for (const output of f.outputs) {
        const entry = outputEntry(composed, output);
        assert.equal(entry.delivery, "path_only");
        assertIdentity(entry, output);
        assert.equal(entry.ranges, undefined);
        assert.ok(!composed.text.includes(output.text));
      }
      assert.equal(composed.limitWalk?.stillOver, true);
      continue;
    }
    assert.equal(earlier.delivery, "partial");
    assertIdentity(earlier, f.outputs[0]);
    assert.deepEqual(earlier.ranges, [{ start: 0, end: Buffer.byteLength(lines.slice(0, 40).join("")) },
      { start: Buffer.byteLength(lines.slice(0, 80).join("")), end: Buffer.byteLength(historical) }]);
    for (const range of earlier.ranges!) {
      const decoded = Buffer.from(historical).subarray(range.start, range.end).toString("utf8");
      assert.ok(composed.text.includes(decoded));
      assert.ok(!decoded.includes("�"), "UTF-8 range boundaries do not split characters");
    }
    assert.ok(!composed.text.includes(lines[59]));
    const newest = outputEntry(composed, f.outputs[1]);
    assert.equal(newest.delivery, "provided", "no-reader latest output is not subject to the short-read quota");
    assert.equal(newest.note, undefined);
    assert.ok(composed.text.includes(latest));
    assertIdentity(newest, f.outputs[1]);
    assert.ok(composed.inventory.entries.every(entry => !entry.note?.startsWith("bounded verbatim read result:")));
    if (declaredLimit) assert.equal(composed.limitWalk?.stillOver, true);
  }
  assertUnchanged(f);
});

test("declared read priority: ordinary saved outputs, old residents, then current successful reads by net rendered release", async () => {
  const f = fixture([[{ tool: "python", text: "old ordinary\n".repeat(2000) }, { text: "old resident\n".repeat(100) }],
    [{ text: "current first\n".repeat(1600) }, { text: "current larger\n".repeat(4500) },
      { text: "current failed\n".repeat(2500), outcome: "failed" }]]);
  const composed = await f.compose("full", { declaredLimit: { modelId: "synthetic-read-priority", inputTokens: 1 } });
  assert.deepEqual(composed.limitWalk?.steps, [0, 4, 1, 3, 2].map(index => `tool:${f.outputs[index].path}`));
  assert.equal(composed.limitWalk?.stillOver, true, "the declared estimate is not a new admission or scientific gate");
  assert.equal(composed.inventory.requestShape, "full");
  for (const output of f.outputs) {
    assert.equal(outputEntry(composed, output).delivery, "path_only");
    assertIdentity(outputEntry(composed, output), output);
    assert.ok(composed.text.includes(output.path));
  }
  assertUnchanged(f);
});

test("declared current-read priority: a later 62KB result does not crowd out a freshly requested 23KB result at the same 210000-token capacity", async () => {
  // Req21-shaped occupancy, but every byte is synthetic: a large immutable context and
  // a freshly requested code-size result preceding a much larger read result. No names/claims gate the choice.
  const sized = (size: number, prefix: string) => `${prefix}\n${"x".repeat(size - Buffer.byteLength(prefix) - 2)}\n`;
  const values = [sized(23576, "SYNTHETIC FIRST REQUESTED RESULT"), sized(62415, "SYNTHETIC LATER REQUESTED RESULT")];
  const f = fixture([values.map(text => ({ text }))], `${FIXTURE}\n${"generic ".repeat(62000)}\n`);
  const full = await f.compose("full");
  assert.ok(estimateTokens(full.text) > 210000, "the fixture actually needs a declared-capacity step");
  const composed = await f.compose("full", { declaredLimit: { modelId: "synthetic-210k", inputTokens: 210000 } });
  assert.deepEqual(composed.limitWalk?.steps, [`tool:${f.outputs[1].path}`], "release only the larger net occupancy, irrespective of request order");
  assert.equal(composed.limitWalk?.stillOver, false);
  assert.ok(estimateTokens(composed.text) <= 210000);
  assert.equal(outputEntry(composed, f.outputs[0]).delivery, "provided");
  assert.ok(composed.text.includes(renderedOutput(f.outputs[0])), "the saved 23KB rendering is genuinely present, not just inventoried");
  assert.equal(outputEntry(composed, f.outputs[1]).delivery, "path_only");
  assert.ok(!composed.text.includes(values[1]));
  assert.match(composed.text, /Materials not provided complete in this request/);
  assert.ok(composed.text.includes(f.outputs[1].path));
  assert.ok(Buffer.byteLength(composed.text) < Buffer.byteLength(full.text));
  for (const output of f.outputs) assertIdentity(outputEntry(composed, output), output);
  // Neither a true paths shape nor an explicit release flag creates large-read residency.
  for (const overrides of [{}, { plan: { purpose: "stage" as const, releaseReadRetention: true as const } }]) {
    const paths = await f.compose("paths", overrides);
    assert.deepEqual(f.outputs.map(output => outputEntry(paths, output).delivery), ["path_only", "path_only"]);
  }
  assertUnchanged(f);
});

test("declared current-read priority charges full/path disclosure bytes and retains recorded order on exact ties", async () => {
  const f = fixture([[{ text: "\n".repeat(1000) }, { text: "a".repeat(1000) },
    { text: "b".repeat(2000) }, { text: "c".repeat(2000) }, { text: "🔬".repeat(600) }, { text: "" }]]);
  const reason = "the local estimate of this request exceeded the input limit declared for model synthetic-net-delta (1 tokens)";
  const savings = (output: Output) => {
    const bytes = Buffer.byteLength(output.text).toLocaleString("en-US");
    const lines = (output.text.match(/\n/g)?.length ?? 0) + (output.text.endsWith("\n") ? 0 : 1);
    const count = Math.max(1, lines).toLocaleString("en-US");
    const placeholder = `  Output: not included in this request (${bytes} bytes, ${count} lines); listed at the end.`;
    const listing = `- ${output.path} (output of entry ${output.position} (${output.tool}) of tool round ${output.round + 1}; by path (${reason}); ${bytes} bytes, ${count} lines)`;
    return Buffer.byteLength(renderedOutput(output)) - Buffer.byteLength(`${placeholder}\n\n${listing}`);
  };
  assert.equal(Buffer.byteLength(f.outputs[0].text), Buffer.byteLength(f.outputs[1].text));
  assert.ok(savings(f.outputs[1]) > savings(f.outputs[0]), "line-count and newline disclosure overhead differs despite equal original bytes");
  assert.equal(savings(f.outputs[2]), savings(f.outputs[3]), "equal actual net deltas retain recorded order");
  assert.ok(savings(f.outputs[4]) > savings(f.outputs[2]), "UTF-8 bytes, not JS character count, determine net release");
  assert.ok(savings(f.outputs[5]) < 0, "a zero-byte result is kept to the end, not treated as a useful early release");
  const composed = await f.compose("full", { declaredLimit: { modelId: "synthetic-net-delta", inputTokens: 1 } });
  assert.deepEqual(composed.limitWalk?.steps, [4, 2, 3, 1, 0, 5].map(index => `tool:${f.outputs[index].path}`));
  assert.equal(new Set(composed.limitWalk?.steps).size, composed.limitWalk?.steps.length, "every eligible result is visited at most once");
  for (const output of f.outputs) assertIdentity(outputEntry(composed, output), output);
  assertUnchanged(f);
});

test("declared paths pressure keeps old-resident precedence, then releases larger current residents first", async () => {
  const f = fixture([[{ text: "old\n".repeat(100) }], [{ text: "current small\n".repeat(50) }, { text: "current larger\n".repeat(350) }]]);
  const paths = await f.compose();
  assert.deepEqual(f.outputs.map(output => outputEntry(paths, output).delivery), ["provided", "provided", "provided"]);
  const composed = await f.compose("paths", { declaredLimit: { modelId: "synthetic-path-priority", inputTokens: 1 } });
  assert.deepEqual(composed.limitWalk?.steps, [0, 2, 1].map(index => `tool:${f.outputs[index].path}`));
  assert.equal(composed.limitWalk?.stillOver, true);
  for (const output of f.outputs) {
    assert.equal(outputEntry(composed, output).delivery, "path_only");
    assertIdentity(outputEntry(composed, output), output);
  }
  assertUnchanged(f);
});

test("active residency still releases stale small bodies before a newly requested bounded body", async () => {
  const old = `${FIXTURE}\nSTALE READ\n${"o".repeat(7000)}\n`;
  const fresh = `${FIXTURE}\nFRESH CONTRACT HEADER\n${"n".repeat(2500)}\n`;
  const f = fixture([[{ text: old }], [{ text: fresh }]]), full = await f.compose("full");
  const inputTokens = estimateTokens(full.text) - Math.floor(estimateTokens(old) / 2);
  const composed = await f.compose("full", { declaredLimit: { modelId: "synthetic-fresh-body", inputTokens } });
  assert.equal(composed.limitWalk?.stillOver, false);
  assert.deepEqual(composed.limitWalk?.steps, [`tool:${f.outputs[0].path}`]);
  assert.equal(outputEntry(composed, f.outputs[0]).delivery, "path_only");
  assert.equal(outputEntry(composed, f.outputs[1]).delivery, "provided");
  assert.ok(composed.text.includes(renderedOutput(f.outputs[1])));
  assertUnchanged(f);
});

test("same saved range deduplicates while overlapping ranges, distinct targets and changed revisions stay distinct", async () => {
  const target = "working/arbitrary_mapper.py", other = "working/another_mapper.py";
  const body = (start: number, end: number, revision = "a", path = target) =>
    `----- begin lines ${start}-${end} of 100 of ${path} (sha256 ${revision.repeat(16)}; line numbers added) -----\n`
    + Array.from({ length: end - start + 1 }, (_unused, n) => `${n + start}| # ${"arbitrary line Ω ".repeat(8)}\n`).join("")
    + `----- end lines ${start}-${end} of ${path} -----\n`;
  const first = body(21, 35), overlap = body(30, 45), revision = body(21, 35, "b"), distinct = body(60, 70);
  const f = fixture([[{ text: first, params: { path: target, startLine: 21, endLine: 35 } }],
  [{ text: first, params: { path: target, startLine: 21, endLine: 35 } },
    { text: overlap, params: { path: target, startLine: 30, endLine: 45 } },
    { text: revision, params: { path: target, startLine: 21, endLine: 35 } },
    { text: distinct, params: { path: target, startLine: 60, endLine: 70 } },
    { text: first, params: { path: other, startLine: 21, endLine: 35 } }]]);
  const composed = await f.compose("full");
  assert.equal(outputEntry(composed, f.outputs[0]).delivery, "path_only");
  assert.equal(outputEntry(composed, f.outputs[0]).note, `identical saved read body provided at ${f.outputs[1].path}`);
  for (const output of f.outputs.slice(1)) {
    assert.equal(outputEntry(composed, output).delivery, "provided");
    assert.ok(composed.text.includes(renderedOutput(output)));
    assertIdentity(outputEntry(composed, output), output);
    assert.equal(outputEntry(composed, output).ranges, undefined, "saved rendered ranges do not become source coverage");
  }
  assert.equal(composed.text.split(first).length - 1, 2, "one body for the same identity, plus an independent different target");
  assert.equal(composed.text.split(overlap).length - 1, 1);
  assert.equal(composed.text.split(revision).length - 1, 1);
  assert.equal(composed.text.split(distinct).length - 1, 1);
  assertUnchanged(f);
});

test("a mismatched original saved identity cannot gain residency or alias an independently matched body", async () => {
  const text = `${FIXTURE}\nitem,group,status\n${"neutral,arbitrary,unknown\n".repeat(80)}`;
  const f = fixture([[{ text, original: text.replace("unknown", "pending") }], [{ text }]]);
  for (const shape of ["full", "paths"] as const) {
    const composed = await f.compose(shape), bad = outputEntry(composed, f.outputs[0]);
    assert.ok(!bad.note?.startsWith("bounded verbatim read result:"));
    assert.ok(!bad.note?.startsWith("identical saved read body provided at "));
    if (shape === "paths") assert.equal(bad.delivery, "path_only");
    assert.match(bad.note ?? "", /saved output original identity: changed/);
    assert.equal(outputEntry(composed, f.outputs[1]).delivery, "provided");
    assert.ok(composed.text.includes(renderedOutput(f.outputs[1])));
    for (const output of f.outputs) assertIdentity(outputEntry(composed, output), output);
  }
  assertUnchanged(f);
});
