// SYNTHETIC / NOT RESEARCH. Real local composers only: no provider, Native,
// interpreter, service, network or original research/qualification file is used.
import "../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { pathToFileURL } from "node:url";
import { LIGHTWEIGHT_FLOW } from "../../src/generated/lightweightFlow.generated.js";
import { estimateTokens } from "../../src/lightweight/modelLimits.js";
import { generateRecordsSummary } from "../../src/lightweight/recordsSummary.js";
import { composeRequest, type InputEntry, type RequestContext } from "../../src/lightweight/request.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import type { RunState } from "../../src/lightweight/types.js";
import { newTask } from "./helpers/taskFixture.js";

const binding = await import(pathToFileURL(path.resolve(import.meta.dirname, "../../../tools/lightweight/blind/codexStageBinding.mjs")).href);
const STAGE = "computation_review", MODEL = "blind-relay/synthetic-residency-binding";
const CAPTURE = "call-00000000-0000-4000-8000-000000000001", ACTUAL = "call-00000000-0000-4000-8000-000000000002";
const AT_CAPTURE = "2026-10-05T01:00:00.000Z", AT_ACTUAL = "2026-10-05T01:01:00.000Z";
const HEADING = "## Saved read availability in this request", LABEL = "current local records summary, not a read_file result";
const sha = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value));
type Mode = "full resident" | "paths resident" | "released paths";
const MODES: Mode[] = ["full resident", "paths resident", "released paths"];
type Inputs = Awaited<ReturnType<typeof composeRequest>>["inventory"];
interface Pair {
  capturedRequest: Buffer; actualRequest: Buffer; capturedCallId: string; actualCallId: string;
  capturedInputs: Inputs; actualInputs: Inputs; capturedMeta: Record<string, unknown>; actualMeta: Record<string, unknown>;
  capturedSummary: Buffer; actualSummary: Buffer; stageId: typeof STAGE; estimateTokens: typeof estimateTokens;
}
const summaryPath = (call: string) => `calls/${call}/records-summary.md`;
const row = (call: string, hash: string, delivery: string) => `- ${summaryPath(call)} (${LABEL}; source current-inventory sha256 ${hash}; this request ${delivery})`;
function currentEntry(pair: Pair, side: "captured" | "actual"): InputEntry {
  const entries = pair[`${side}Inputs`].entries.filter(entry => entry.path === summaryPath(pair[`${side}CallId`]));
  assert.equal(entries.length, 1); return entries[0];
}
function replaceActual(pair: Pair, from: string, to: string): void {
  assert.equal(pair.actualRequest.toString().split(from).length, 2, "mutation must name one exact original field");
  pair.actualRequest = Buffer.from(pair.actualRequest.toString().replace(from, to));
}
function replaceRow(pair: Pair, side: "captured" | "actual", next: string): void {
  const original = row(pair[`${side}CallId`], sha(pair[`${side}Summary`]), currentEntry(pair, side).delivery);
  assert.equal(pair[`${side}Request`].toString().split(original).length, 2);
  pair[`${side}Request`] = Buffer.from(pair[`${side}Request`].toString().replace(original, next));
}
async function fixture(t: TestContext, mode: Mode): Promise<Pair> {
  const task = await newTask(t), store = new FileRunStore(task.root), original = await store.readState();
  const requestShape = mode === "full resident" ? "full" : "paths";
  const state: RunState = { ...original, requestShape, position: { ...original.position, stageId: STAGE } };
  // Both summaries observe the exact same untouched source before either file is saved.
  const capturedSummary = Buffer.from(await generateRecordsSummary({ root: task.root, callId: CAPTURE, stageId: STAGE, now: AT_CAPTURE }));
  const actualSummary = Buffer.from(await generateRecordsSummary({ root: task.root, callId: ACTUAL, stageId: STAGE, now: AT_ACTUAL }));
  await store.writeText(summaryPath(CAPTURE), capturedSummary.toString()); await store.writeText(summaryPath(ACTUAL), actualSummary.toString());
  const plan: RequestContext["plan"] = { purpose: "stage", ...(mode === "released paths" ? { releaseReadRetention: true } : {}) };
  const context: RequestContext = { plan, offeredTools: ["read_file", "python"], withheld: null, roundsUsed: 0, roundCap: 8,
    answerSoFar: [], continuation: null, toolRounds: [], declaredLimit: { modelId: MODEL, inputTokens: 210000 } };
  const captured = await composeRequest(store, state, CAPTURE, LIGHTWEIGHT_FLOW.version, { ...context, records: { summaryPath: summaryPath(CAPTURE) } });
  const actual = await composeRequest(store, state, ACTUAL, LIGHTWEIGHT_FLOW.version, { ...context, records: { summaryPath: summaryPath(ACTUAL) } });
  const meta = (callId: string, at: string) => ({ schemaVersion: 1, callId, stageId: STAGE, channel: "api", status: "prepared", author: { kind: "api", declared: false },
    preparedAt: at, history: [{ status: "prepared", at }], model: { id: MODEL }, requestShape, plan, offeredTools: ["read_file", "python"],
    definitionVersion: LIGHTWEIGHT_FLOW.version, definitionContentSha256: "a".repeat(64), releaseFingerprint: "b".repeat(64) });
  return { capturedRequest: Buffer.from(captured.text), actualRequest: Buffer.from(actual.text), capturedCallId: CAPTURE, actualCallId: ACTUAL,
    capturedInputs: captured.inventory, actualInputs: actual.inventory, capturedMeta: meta(CAPTURE, AT_CAPTURE), actualMeta: meta(ACTUAL, AT_ACTUAL),
    capturedSummary, actualSummary, stageId: STAGE, estimateTokens };
}

for (const mode of MODES) test(`M121 first binding accepts actual ${mode} directory with raw SHA and actual provision`, async t => {
  const pair = await fixture(t, mode), expected = mode === "released paths" ? "path_only" : "provided";
  const before = copy([pair.capturedInputs, pair.actualInputs, pair.capturedMeta, pair.actualMeta]);
  for (const side of ["captured", "actual"] as const) {
    const entry = currentEntry(pair, side), bytes = pair[`${side}Summary`], text = pair[`${side}Request`].toString(), ownPath = summaryPath(pair[`${side}CallId`]);
    assert.equal(entry.delivery, expected); assert.equal(entry.sha256, sha(bytes)); assert.equal(entry.bytes, bytes.length);
    assert.ok(text.includes(row(pair[`${side}CallId`], sha(bytes), expected))); assert.equal(text.split(HEADING).length, 2);
    assert.equal(text.includes(`----- begin ${ownPath} -----\n${bytes.toString()}`), expected === "provided");
    assert.equal(entry.note?.startsWith("bounded current records summary: ") ?? false, expected === "provided");
  }
  const result = binding.compareCodexFirstRequests(pair);
  assert.equal(result.rawRequestByteEqual, false); assert.notEqual(result.summary.captured.sha256, result.summary.actual.sha256);
  assert.notEqual(result.summary.normalizedSha256, result.summary.actual.sha256);
  for (const side of ["captured", "actual"] as const) {
    const facts = result.mechanicalDifferences[side].filter((item: { kind: string }) => item.kind === "current_summary_availability");
    assert.equal(facts.length, 1); assert.equal(facts[0].sha256, sha(pair[`${side}Summary`])); assert.equal(facts[0].delivery, expected);
    assert.equal(facts[0].original, row(pair[`${side}CallId`], sha(pair[`${side}Summary`]), expected));
  }
  assert.deepEqual([pair.capturedInputs, pair.actualInputs, pair.capturedMeta, pair.actualMeta], before, "binding cannot rewrite original evidence");
});

const directoryNegatives: [string, (pair: Pair) => void][] = [
  ["unwitnessed directory SHA", pair => replaceRow(pair, "actual", row(ACTUAL, "f".repeat(64), currentEntry(pair, "actual").delivery))],
  ["same forged directory SHA on both sides", pair => { for (const side of ["captured", "actual"] as const) replaceRow(pair, side, row(pair[`${side}CallId`], "f".repeat(64), currentEntry(pair, side).delivery)); }],
  ["directory provision differs from inventory", pair => replaceRow(pair, "actual", row(ACTUAL, sha(pair.actualSummary), currentEntry(pair, "actual").delivery === "provided" ? "path_only" : "provided"))],
  ["same false provision on both sides", pair => { for (const side of ["captured", "actual"] as const) replaceRow(pair, side, row(pair[`${side}CallId`], sha(pair[`${side}Summary`]), currentEntry(pair, side).delivery === "provided" ? "path_only" : "provided")); }],
  ["other current-call path in directory", pair => replaceRow(pair, "actual", row(CAPTURE, sha(pair.actualSummary), currentEntry(pair, "actual").delivery))],
  ["duplicated current summary row", pair => { const value = row(ACTUAL, sha(pair.actualSummary), currentEntry(pair, "actual").delivery); replaceActual(pair, value, `${value}\n${value}`); }],
  ["altered producer heading", pair => replaceActual(pair, HEADING, `${HEADING} (unverified)`) ],
  ["altered producer disclaimer", pair => replaceActual(pair, "Only provided bodies are present;", "All named bodies are present;")],
  ["row outside its producer directory", pair => replaceActual(pair, HEADING, "## Unrelated scientific prose")],
  ["partial provision", pair => { replaceRow(pair, "actual", row(ACTUAL, sha(pair.actualSummary), "partial")); currentEntry(pair, "actual").delivery = "partial"; }],
  ["forged inventory SHA plus matching row", pair => { replaceRow(pair, "actual", row(ACTUAL, "f".repeat(64), currentEntry(pair, "actual").delivery)); currentEntry(pair, "actual").sha256 = "f".repeat(64); }],
  ["forged inventory byte count", pair => { currentEntry(pair, "actual").bytes! += 1; }],
  ["duplicate source-path inventory role", pair => { pair.actualInputs.entries.push({ ...currentEntry(pair, "actual"), role: "anchor" }); }],
  ["inventory and row agree but inline body contradicts provision", pair => { const next = currentEntry(pair, "actual").delivery === "provided" ? "path_only" : "provided"; replaceRow(pair, "actual", row(ACTUAL, sha(pair.actualSummary), next)); currentEntry(pair, "actual").delivery = next; }],
];
for (const mode of MODES) for (const [name, change] of directoryNegatives) test(`M121 ${mode} rejects ${name}`, async t => {
  const pair = await fixture(t, mode); change(pair);
  assert.throws(() => binding.compareCodexFirstRequests(pair), { code: "CODEX_STAGE_BINDING_INVALID" });
});

test("M121 provided current summary rejects a duplicated complete block or copied generated header elsewhere", async t => {
  const original = await fixture(t, "paths resident");
  for (const copied of [original.actualSummary.toString().split("\n")[2], `----- begin ${summaryPath(ACTUAL)} -----\n${original.actualSummary}----- end ${summaryPath(ACTUAL)} -----`]) {
    const pair = { ...original, actualRequest: Buffer.concat([original.actualRequest, Buffer.from(`\n${copied}\n`)]) };
    assert.throws(() => binding.compareCodexFirstRequests(pair), { code: "CODEX_STAGE_BINDING_INVALID" });
  }
});

for (const [name, captured, actual] of [
  ["arbitrary call identity elsewhere", CAPTURE, ACTUAL],
  ["scientific date elsewhere", "2026-10-04T01:00:00.000Z", "2026-10-05T01:01:00.000Z"],
  ["scientific SHA elsewhere", "a".repeat(64), "b".repeat(64)],
  ["root anchor elsewhere", "F:/synthetic-original-root/anchor.md", "F:/synthetic-other-root/anchor.md"],
] as const) test(`M121 current summary directory cannot hide ${name}`, async t => {
  const pair = await fixture(t, "paths resident");
  pair.capturedRequest = Buffer.concat([pair.capturedRequest, Buffer.from(`\nSYNTHETIC scientific evidence: ${captured}\n`)]);
  pair.actualRequest = Buffer.concat([pair.actualRequest, Buffer.from(`\nSYNTHETIC scientific evidence: ${actual}\n`)]);
  assert.throws(() => binding.compareCodexFirstRequests(pair), { code: "CODEX_FIRST_REQUEST_DIFFERS" });
});

test("M121 current summary path cannot be normalized in unrelated scientific prose", async t => {
  const pair = await fixture(t, "paths resident");
  pair.capturedRequest = Buffer.concat([pair.capturedRequest, Buffer.from(`\nSYNTHETIC outside producer ${summaryPath(CAPTURE)}\n`)]);
  pair.actualRequest = Buffer.concat([pair.actualRequest, Buffer.from(`\nSYNTHETIC outside producer ${summaryPath(ACTUAL)}\n`)]);
  assert.throws(() => binding.compareCodexFirstRequests(pair), { code: "CODEX_STAGE_BINDING_INVALID" });
});

test("M121 raw summary body changes remain scientific differences even with locally consistent row and inventory", async t => {
  const pair = await fixture(t, "paths resident"), changed = Buffer.concat([pair.actualSummary, Buffer.from("SYNTHETIC new unvalidated observation.\n")]);
  pair.actualRequest = Buffer.from(pair.actualRequest.toString().replace(pair.actualSummary.toString(), changed.toString()));
  replaceRow(pair, "actual", row(ACTUAL, sha(changed), currentEntry(pair, "actual").delivery));
  pair.actualSummary = changed; currentEntry(pair, "actual").sha256 = sha(changed); currentEntry(pair, "actual").bytes = changed.length;
  assert.throws(() => binding.compareCodexFirstRequests(pair), { code: "CODEX_FIRST_REQUEST_DIFFERS" });
});

for (const [name, mutate] of [
  ["independent source SHA", (entry: InputEntry) => { entry.sha256 = "f".repeat(64); }],
  ["independent root/source path", (entry: InputEntry) => { entry.path = `sources/other-root/${entry.path}`; }],
] as const) test(`M121 current summary normalization preserves ${name}`, async t => {
  const pair = await fixture(t, "paths resident"), source = pair.actualInputs.entries.find(entry => entry.role !== "records_summary" && entry.sha256);
  assert.ok(source, "production request carries an independently pinned original source"); mutate(source);
  assert.throws(() => binding.compareCodexFirstRequests(pair), { code: "CODEX_FIRST_INPUTS_DIFFER" });
});

test("M121 current summary normalization retains unknown preparation metadata rejection", async t => {
  const pair = await fixture(t, "paths resident"); pair.actualMeta.unknownAvailabilityPolicy = true;
  assert.throws(() => binding.compareCodexFirstRequests(pair), { code: "CODEX_FIRST_META_DIFFERS" });
});
