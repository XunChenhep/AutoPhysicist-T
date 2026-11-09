// SYNTHETIC / NOT RESEARCH. Real local SourceTools readings reach the real request
// composer. Execution records below are neutral fixtures, not executed calculations.
import "../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { executionPaths, type ProgramRunRecord } from "../../src/lightweight/executionRecords.js";
import { sha256 } from "../../src/lightweight/materials.js";
import { estimateTokens } from "../../src/lightweight/modelLimits.js";
import { READING_RECORD_PATH, registerFiles, type ReadingRecord } from "../../src/lightweight/provenance.js";
import { composeRequest, REVIEW_READ_RESIDENCY, SHORT_READ_RESIDENCY, type InputEntry, type RequestContext } from "../../src/lightweight/request.js";
import { RESEARCH_NOTE_PATH } from "../../src/lightweight/researchRecords.js";
import { initialRunState } from "../../src/lightweight/state.js";
import { stageDirectory, type StageId } from "../../src/lightweight/stages.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import { toolOutputPath, toolRoundPaths, type ToolOpRecord } from "../../src/lightweight/toolRounds.js";
import { SourceTools } from "../../src/lightweight/tools/sources.js";
import type { RunState } from "../../src/lightweight/types.js";
import { newTask, snapshotChanges, snapshotTree } from "./helpers/taskFixture.js";

const FIXTURE = "SYNTHETIC M285 SUPPLEMENTAL REVIEW / NOT RESEARCH";
const NOW = "2026-10-29T00:00:00.000Z", STAGE = "manuscript_review";
const FINAL = "call-00000000-0000-4000-8000-000000000099";
const PRODUCER = "call-00000000-0000-4000-8000-000000000088", EXEC = `${PRODUCER}-op-01`;
const RUN = executionPaths(EXEC), CODE = "working/neutral.py", RESULT = "working/neutral-result.json";
const CONTRACT = `${stageDirectory("research_target_contract")}/body.md`;
const DERIVATION = `${stageDirectory("derivation_execution")}/body.md`;
const MANUSCRIPT = `${stageDirectory("manuscript_draft")}/body.md`;
const AUXILIARY = "working/auxiliary.txt";
const text = (seed: string, label: string, rows: number, padding = 142) =>
  Array.from({ length: rows }, (_, n) => `${FIXTURE} ${seed} ${label} ${n + 1} ${"x".repeat(padding)}\n`).join("");
type Fact = { target: string; path: string; body: string; op: ToolOpRecord };
type Variant = "valid" | "unknown-source-registration" | "false-coverage" | "failed-read" | "changed-output" | "foreign-operation" | "missing-reading-record" | "oversized-source" | "core-pressure";

async function fixture(t: TestContext, seed: "character-map" | "group-counts", variant: Variant = "valid") {
  const { root } = await newTask(t, { researchNote: FIXTURE });
  const store = new FileRunStore(root), reader = new SourceTools({ cacheRoot: null, fetch: async () => assert.fail("offline fixture") });
  const first = `sources/${seed}/first-paper.tex`, second = `sources/${seed}/second-paper.txt`;
  const sourceBodies = new Map([[first, text(seed, "FIRST DISTINCT REFERENCE", variant === "oversized-source" ? 1250 : seed === "group-counts" ? 420 : 320)],
    [second, text(seed, "SECOND DISTINCT REFERENCE", 280, 157)]]);
  for (const [file, body] of sourceBodies) await store.writeText(file, body);
  await registerFiles(store, [...sourceBodies].map(([path, body]) => ({ path, origin: "retrieved" as const,
    requestedBy: "model" as const, bytes: Buffer.from(body), mediaType: "text/plain" })), NOW);
  if (variant === "unknown-source-registration") {
    const registry = (await store.readText("run/files.jsonl")).trim().split("\n").map(line => JSON.parse(line));
    registry.find(line => line.path === first).sha256 = "unknown";
    await store.writeText("run/files.jsonl", registry.map(line => JSON.stringify(line)).join("\n") + "\n");
  }
  const bodies = new Map([[CONTRACT, text(seed, "CONTRACT", 26)], [DERIVATION, text(seed, "EARLIER DERIVATION", 210)],
    [MANUSCRIPT, text(seed, "CURRENT MANUSCRIPT", 22)], [`${stageDirectory("program_execution")}/body.md`, `${FIXTURE}\n`]]);
  for (const [file, body] of bodies) await store.writeText(file, body);
  for (const stage of ["research_target_contract", "derivation_execution", "program_execution", "manuscript_draft"] as const)
    await store.writeJson(`${stageDirectory(stage)}/delivery.json`, { bodyPath: `${stageDirectory(stage)}/body.md`, files: [], manuscriptFiles: [],
      callIds: stage === "program_execution" ? [PRODUCER] : [], stageCallIds: stage === "program_execution" ? [PRODUCER] : [] });
  await store.writeText(CODE, text(seed, "SYNTHETIC EXECUTION SOURCE", 42));
  await store.writeText(RESULT, text(seed, "SYNTHETIC RECORDED OUTPUT", 42));
  await store.writeText(RUN.stdout, ""); await store.writeText(RUN.stderr, "");
  await store.writeText(RUN.receipt, text(seed, "SYNTHETIC ORIGINAL RECEIPT", 42));
  const run: ProgramRunRecord = { schemaVersion: 1, execId: EXEC, requestedBy: "model", operation: { callId: PRODUCER, opId: EXEC, stageId: "program_execution" },
    entrypoint: CODE, entrypointSha256: sha256(await store.readBytes(CODE)), args: [], registeredAt: NOW, launchedAt: NOW, endedAt: NOW,
    status: "completed", exitCode: 0, exitSignal: null, stdout: { path: RUN.stdout, bytes: 0 }, stderr: { path: RUN.stderr, bytes: 0 }, receipt: RUN.receipt,
    produced: [{ path: RESULT, bytes: (await store.readBytes(RESULT)).length, sha256: sha256(await store.readBytes(RESULT)), registered: true, change: "created" }] };
  await store.writeJson(RUN.record, run);
  await registerFiles(store, [{ path: RESULT, origin: "program_output", requestedBy: "model", bytes: await store.readBytes(RESULT),
    execution: { recordPath: RUN.record } }], NOW);
  await store.writeText(AUXILIARY, text(seed, "UNRELATED READ", 310));
  const facts: Fact[] = [], rounds: string[] = [];
  const requests = [[{ path: CODE }, { path: RESULT }, { path: RUN.receipt }, { path: DERIVATION },
    { path: first, startLine: 20, endLine: 75 }, { path: second, startLine: 30, endLine: 85 }],
  [{ path: first, startLine: 76, endLine: 135 }, { path: second, startLine: 86, endLine: 145 }],
  [{ path: AUXILIARY }, ...(variant === "core-pressure" ? [{ path: RESULT, startLine: 5, endLine: 20 }] : [])]];
  for (const [number, specs] of requests.entries()) {
    const callId = `call-00000000-0000-4000-8000-${String(number + 1).padStart(12, "0")}`, paths = toolRoundPaths(callId);
    rounds.push(callId); await store.writeText(paths.outside, `${FIXTURE} neutral supplementary request ${number + 1}\n`);
    const entries = specs.map((params, n) => ({ position: n + 1, tool: "read_file", executable: true, params, problems: [], adjustments: [], defects: [] }));
    await store.writeJson(paths.round, { schemaVersion: 1, callId, stageId: STAGE, segments: [callId], at: NOW,
      blockForms: ["json"], entries, outsidePath: paths.outside, offeredTools: ["read_file"], notes: [] });
    for (const entry of entries) {
      const opId = `${callId}-op-${String(entry.position).padStart(2, "0")}`, answer = await reader.execute({ opId, callId, stageId: STAGE,
        position: entry.position, tool: "read_file", params: entry.params, taskRoot: root, signal: new AbortController().signal });
      assert.equal(answer.outcome, "completed"); assert.equal(typeof answer.output, "string");
      const outputPath = toolOutputPath(callId, entry.position), output = answer.output!;
      if (!(variant === "core-pressure" && entry.params.path === RESULT && "startLine" in entry.params))
        assert.ok(Buffer.byteLength(output) > SHORT_READ_RESIDENCY.itemBytes, "supplementary targets must cross the old short-read boundary");
      await store.writeText(outputPath, output);
      const op: ToolOpRecord = { schemaVersion: 1, opId, callId, stageId: STAGE, position: entry.position, tool: "read_file",
        params: entry.params, status: "result_saved", history: [], result: { outcome: "completed", summary: answer.summary,
          outputPath, outputBytes: Buffer.byteLength(output), outputSha256: sha256(output) } };
      await store.writeJson(paths.op(entry.position), op);
      facts.push({ target: entry.params.path, path: outputPath, body: output, op });
    }
  }
  // Establish valid producer evidence before any intentionally adverse variant. A fixture
  // identity mismatch must fail here, not masquerade as the old residency defect.
  const actualReadings = (await store.readText(READING_RECORD_PATH)).trim().split("\n").map(line => JSON.parse(line) as ReadingRecord);
  assert.equal(actualReadings.length, facts.length);
  for (const fact of facts) {
    const rows = actualReadings.filter(row => row.opId === fact.op.opId); assert.equal(rows.length, 1);
    const row = rows[0], source = await store.readBytes(fact.target);
    assert.equal(row.path, fact.target); assert.equal(row.requestedBy, "model"); assert.equal(row.representation, "text");
    assert.equal(row.bytes, source.length); assert.equal(row.sha256, sha256(source));
    assert.equal(fact.op.opId, `${fact.op.callId}-op-${String(fact.op.position).padStart(2, "0")}`);
    assert.equal(fact.op.result!.outcome, "completed"); assert.equal(fact.op.result!.outputBytes, Buffer.byteLength(fact.body));
    assert.equal(fact.op.result!.outputSha256, sha256(fact.body));
    assert.ok(fact.body.startsWith(`----- begin lines ${row.startLine}-${row.endLine} of ${row.totalLines} of ${fact.target} `));
    assert.ok(fact.body.endsWith(`----- end lines ${row.startLine}-${row.endLine} of ${fact.target} -----\n`));
  }
  if (["failed-read", "changed-output", "foreign-operation"].includes(variant)) {
    const fact = facts.find(fact => fact.target === first)!;
    if (variant === "failed-read") fact.op.result!.outcome = "failed";
    if (variant === "changed-output") fact.op.result!.outputSha256 = "0".repeat(64);
    if (variant === "foreign-operation") fact.op.callId = PRODUCER;
    await store.writeJson(toolRoundPaths(rounds[0]).op(fact.op.position), fact.op);
  }
  if (variant === "false-coverage" || variant === "missing-reading-record") {
    const rows = (await store.readText(READING_RECORD_PATH)).trim().split("\n").map(line => JSON.parse(line) as ReadingRecord);
    const row = rows.find(row => row.path === first)!;
    if (variant === "false-coverage") { row.startLine = 1; row.endLine = row.totalLines!; }
    await store.writeText(READING_RECORD_PATH, rows.filter(item => variant !== "missing-reading-record" || item !== row).map(row => JSON.stringify(row)).join("\n") + "\n");
  }
  await store.writeText(RESEARCH_NOTE_PATH, `${FIXTURE} ${seed} capacity fixture\n${"q".repeat(330_000)}\n`);
  const state: RunState = { ...initialRunState(NOW), requestShape: "paths",
    position: { stageId: STAGE, delivered: ["research_target_contract", "derivation_execution", "program_execution", "manuscript_draft"] as StageId[] } };
  const base: RequestContext = { plan: { purpose: "wrapup", wrapUpReason: "rounds_exhausted" }, offeredTools: [], withheld: { reason: "rounds_exhausted" },
    roundsUsed: rounds.length, roundCap: rounds.length, answerSoFar: [], continuation: null, toolRounds: rounds,
    declaredLimit: { modelId: `synthetic-${seed}`, inputTokens: 250_000 },
    materialOverrides: { [STAGE]: { level2: [{ stage: "research_target_contract", parts: ["body"] }, { stage: "manuscript_draft", parts: ["body"] },
      { stage: "program_execution", parts: ["body", "programs"] }], level3: [] } } };
  const compose = async (override: Partial<RequestContext> = {}) => {
    const before = await snapshotTree(root);
    const composed = await composeRequest(store, state, FINAL, "synthetic-m285", { ...base, ...override });
    assert.deepEqual(snapshotChanges(before, await snapshotTree(root)), [], "composing does not rewrite source, original registration or tool evidence");
    return composed;
  };
  return { root, store, first, second, facts, rounds, base, compose };
}

function entry(composed: Awaited<ReturnType<typeof composeRequest>>, path: string): InputEntry {
  const found = composed.inventory.entries.filter(entry => entry.path === path); assert.equal(found.length, 1); return found[0];
}
function assertProvided(composed: Awaited<ReturnType<typeof composeRequest>>, fact: Fact) {
  const supplied = entry(composed, fact.path); assert.equal(supplied.delivery, "provided", `same request contains ${fact.target}: ${fact.path}`);
  assert.equal(supplied.bytes, Buffer.byteLength(fact.body)); assert.equal(supplied.sha256, sha256(fact.body));
  assert.equal(supplied.ranges, undefined, "the saved output is not silently converted to a source coverage certificate");
  assert.ok(composed.text.includes(fact.body), "whole actual saved tool output is present in this request");
}

for (const seed of ["character-map", "group-counts"] as const) test(`M285 ${seed}: actual upstream proof and complementary paper reads survive one bounded manuscript review`, async t => {
  const f = await fixture(t, seed), composed = await f.compose();
  assert.equal(composed.limitWalk?.declaredInputTokens, 250_000); assert.equal(composed.limitWalk?.stillOver, false);
  assert.equal(composed.limitWalk?.estimatedTokens, estimateTokens(composed.text));
  for (const fact of f.facts.filter(fact => fact.target !== AUXILIARY)) assertProvided(composed, fact);
  assert.equal(entry(composed, DERIVATION).delivery, "path_only", "historical body stays L3, not automatically supplied as a new full source");
  for (const path of [f.first, f.second]) assert.equal(entry(composed, path).delivery, "path_only");
  assert.deepEqual(REVIEW_READ_RESIDENCY, { itemBytes: 65536, totalBytes: 196608, items: 16 });
  assert.deepEqual(SHORT_READ_RESIDENCY, { itemBytes: 8192, totalBytes: 32768, items: 16 });
  const ordinary = await f.compose({ plan: { purpose: "stage" }, offeredTools: ["read_file"], withheld: null, roundCap: 4 });
  for (const fact of f.facts.filter(fact => fact.target !== AUXILIARY)) assertProvided(ordinary, fact);
});

test("M285 old source-registration SHA remains unknown while independently recorded current range bodies stay honest", async t => {
  const f = await fixture(t, "group-counts", "unknown-source-registration");
  const registryBefore = await f.store.readText("run/files.jsonl"), composed = await f.compose();
  for (const fact of f.facts.filter(fact => fact.target === f.first)) assertProvided(composed, fact);
  assert.equal(await f.store.readText("run/files.jsonl"), registryBefore);
  assert.equal(registryBefore.trim().split("\n").map(line => JSON.parse(line)).find(row => row.path === f.first).sha256, "unknown");
  assert.equal(entry(composed, f.first).delivery, "path_only");
});

test("M285 an ordinary theoretical review retains actual proof and reference reads without an execution-packet demand", async t => {
  const f = await fixture(t, "character-map"), composed = await f.compose({ plan: { purpose: "stage" }, offeredTools: ["read_file"], withheld: null,
    roundCap: 4, materialOverrides: { [STAGE]: { level2: [{ stage: "research_target_contract", parts: ["body"] },
      { stage: "manuscript_draft", parts: ["body"] }], level3: [] } } });
  for (const fact of f.facts.filter(fact => [DERIVATION, f.first, f.second].includes(fact.target))) assertProvided(composed, fact);
});

test("M285 a small reading of an over128KiB source does not broaden the composer's original whole-source verification I/O", async t => {
  const f = await fixture(t, "group-counts", "oversized-source"), originalRead = f.store.readBytes.bind(f.store);
  assert.ok((await originalRead(f.first)).length > 128 * 1024);
  let sourceReadAttempts = 0;
  f.store.readBytes = async relative => { if (relative === f.first) { sourceReadAttempts++; throw new Error("oversized source must not be reopened by this composer"); } return originalRead(relative); };
  const composed = await f.compose();
  assert.equal(sourceReadAttempts, 0);
  for (const fact of f.facts.filter(fact => fact.target === f.first)) assert.notEqual(entry(composed, fact.path).delivery, "provided");
  assertProvided(composed, f.facts.find(fact => fact.target === DERIVATION)!);
});

test("M285 supplementary readings share existing spare quota without evicting complete original program/output/receipt reads", async t => {
  const f = await fixture(t, "character-map", "core-pressure"), summaryPath = `calls/${FINAL}/records-summary.md`;
  const summary = `${FIXTURE} synthetic current mechanical summary\n${"s".repeat(60_000)}\n`;
  await f.store.writeText(summaryPath, summary);
  const allDesiredBytes = f.facts.filter(fact => fact.target !== AUXILIARY).reduce((sum, fact) => sum + Buffer.byteLength(fact.body), Buffer.byteLength(summary));
  assert.ok(allDesiredBytes > REVIEW_READ_RESIDENCY.totalBytes, "the neutral test actually exceeds the unchanged shared pool");
  const composed = await f.compose({ records: { summaryPath } });
  for (const target of [CODE, RESULT, RUN.receipt]) assertProvided(composed, f.facts.find(fact => fact.target === target)!);
  assert.ok(f.facts.filter(fact => [DERIVATION, f.first, f.second].includes(fact.target))
    .some(fact => entry(composed, fact.path).delivery !== "provided"), "some additional reading must yield; no unbounded minimum is promised");
  assert.deepEqual(REVIEW_READ_RESIDENCY, { itemBytes: 65536, totalBytes: 196608, items: 16 });
});

for (const variant of ["false-coverage", "failed-read", "changed-output", "foreign-operation", "missing-reading-record"] as const) test(`M285 ${variant}: a request or bad operation cannot invent medium source-reading proof`, async t => {
  const f = await fixture(t, "character-map", variant), composed = await f.compose();
  const adverse = f.facts.find(fact => fact.target === f.first)!;
  assert.notEqual(entry(composed, adverse.path).delivery, "provided", "an honestly disclosed old excerpt may remain, but never the complete protected body");
  assert.ok(!entry(composed, adverse.path).note?.startsWith("bounded core review read result:"));
  assert.ok(!composed.text.includes(adverse.body), "the invalid older saved output receives no medium preference");
  assertProvided(composed, f.facts.filter(fact => fact.target === f.first).at(-1)!);
});

test("M285 insufficient capacity and real-rejection release remain bounded and do not promise every read stays resident", async t => {
  const f = await fixture(t, "character-map"), before = await snapshotTree(f.root);
  for (const override of [{ declaredLimit: { modelId: "synthetic-tiny", inputTokens: 1 } }, { plan: { purpose: "stage" as const, releaseReadRetention: true as const } }]) {
    const composed = await f.compose(override);
    for (const fact of f.facts) assert.equal(entry(composed, fact.path).delivery, "path_only");
    if ("declaredLimit" in override) assert.equal(composed.limitWalk?.stillOver, true);
  }
  assert.deepEqual(snapshotChanges(before, await snapshotTree(f.root)), []);
});
