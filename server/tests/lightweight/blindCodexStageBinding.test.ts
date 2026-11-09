// Synthetic deployment provenance only: no model, API, service, interpreter or real research source.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { newTask, readJson, readText, tempDirectory } from "./helpers/taskFixture.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import { OutcomeUnknownError, type ProviderRequest } from "../../src/lightweight/types.js";
import { budgetStatus, NO_DECLARED_PRICES, readUsage } from "../../src/lightweight/budget.js";
import { defaultControl } from "../../src/lightweight/control.js";
import { composeRequest } from "../../src/lightweight/request.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import { LIGHTWEIGHT_FLOW } from "../../src/generated/lightweightFlow.generated.js";
import { LIGHTWEIGHT_STAGES } from "../../src/lightweight/stages.js";
import { generateRecordsSummary } from "../../src/lightweight/recordsSummary.js";
import { estimateTokens } from "../../src/lightweight/modelLimits.js";
import type { RunState } from "../../src/lightweight/types.js";

const rootModule = path.resolve(import.meta.dirname, "../../../tools/lightweight/blind");
const binding = await import(pathToFileURL(path.join(rootModule, "codexStageBinding.mjs")).href);
const prepare = await import(pathToFileURL(path.join(rootModule, "prepare-run.mjs")).href);
const harness = await import(pathToFileURL(path.join(rootModule, "run.mjs")).href);
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- synthetic ESM proof mutations deliberately exercise arbitrary malformed JSON
type Json = Record<string, any>;
const hash = (value: Buffer | string) => createHash("sha256").update(value).digest("hex");
const jsonBytes = (value: unknown) => Buffer.from(JSON.stringify(value) + "\n");
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value));
const taskId = "lw-00000000-0000-4000-8000-000000000001";
const capturedCallId = "call-00000000-0000-4000-8000-000000000001";
const actualCallId = "call-00000000-0000-4000-8000-000000000002";
const stageId = "manuscript_draft", atCapture = "2026-10-05T01:00:00.000Z", atActual = "2026-10-05T01:01:00.000Z";
const atCreated = "2026-10-05T00:59:00.000Z";
const modelId = "blind-relay/synthetic-codex-exec";
const meta = (callId: string, at: string): Json => ({ schemaVersion: 1, callId, stageId, channel: "api", status: "sent", author: { kind: "api", declared: false },
  history: [{ status: "prepared", at }, { status: "sent", at }], preparedAt: at, model: { id: modelId }, definitionVersion: "synthetic-1", definitionContentSha256: "a".repeat(64),
  releaseFingerprint: "b".repeat(64), requestShape: "full", plan: { purpose: "stage" }, offeredTools: ["read_file", "python"], wrapUp: null });
const summary = (callId: string, at: string) => Buffer.from(`# Records summary of this task\n\nGenerated locally by the application for call ${callId} (stage 22 Manuscript Draft) at ${at}${binding.CODEX_SUMMARY_HEADER_TEMPLATE.suffix}\n\nObserved synthetic storage facts.\n`);
const request = (callId: string, textSummary: Buffer | null = null) => {
  const ownPath = `calls/${callId}/records-summary.md`;
  return Buffer.from(`AutoPhysicist lightweight flow synthetic-1: stage 22 of 25, Manuscript Draft (${stageId})\n\nNext stage: Manuscript Review.\n\nCall ${callId}.\n\nTools: read_file and python.\n${textSummary ? `\n### Records summary of this task, generated locally for this request from the application's own records: ${ownPath} (text file, ${textSummary.length.toLocaleString("en-US")} bytes, 5 lines; complete)\n\n----- begin ${ownPath} -----\n${textSummary.toString()}----- end ${ownPath} -----\n\nA summary of them, generated for this request, is among the materials of this stage (${ownPath}).\n` : ""}Scientific text date 2026-10-04; historical identifier remains unchanged.\n`);
};
const inputs = (callId: string, textSummary: Buffer | null = null): Json => ({ schemaVersion: 1, callId, stageId, requestShape: "full", entries: textSummary ? [{ role: "records_summary", path: `calls/${callId}/records-summary.md`, delivery: "provided", level: 2, fileType: "text", bytes: textSummary.length, sha256: hash(textSummary) }] : [] });
// Flow 1.5.0 (F2, inputs.json requestLayout 2): the call line heads the last section "## This request"; the current records summary follows
// it, and the local-records paragraph names no path. Synthetic bytes in the producer's shape only.
const request2 = (callId: string, textSummary: Buffer | null = null) => {
  const ownPath = `calls/${callId}/records-summary.md`;
  return Buffer.from(`AutoPhysicist lightweight flow synthetic-1: stage 22 of 25, Manuscript Draft (${stageId})\n\nNext stage: Manuscript Review.\n\nTools: read_file and python.\n`
    + `${textSummary ? "\nThe records summary generated for this request is one of these level-two materials; it is given at the end of this request, in the section This request.\n\nA summary of them, generated for this request, is among the level-two materials of this stage: given at the end of this request when it is provided complete, otherwise named by path in the list of materials not provided complete.\n" : ""}`
    + `Scientific text date 2026-10-04; historical identifier remains unchanged.\n\n## This request\n\nCall ${callId}.\n\nSupplementary rounds used in this stage: 0 of 8.\n`
    + `${textSummary ? `\n### Records summary of this task, generated locally for this request from the application's own records: ${ownPath} (text file, ${textSummary.length.toLocaleString("en-US")} bytes, 5 lines; complete)\n\n----- begin ${ownPath} -----\n${textSummary.toString()}----- end ${ownPath} -----\n` : ""}`);
};
const inputs2 = (callId: string, textSummary: Buffer | null = null): Json => ({ ...inputs(callId, textSummary), requestLayout: 2 });
function comparison(withSummary = false, layout: 1 | 2 = 1): Json {
  const capturedSummary = withSummary ? summary(capturedCallId, atCapture) : null, actualSummary = withSummary ? summary(actualCallId, atActual) : null;
  const [text, inventory] = layout === 2 ? [request2, inputs2] : [request, inputs];
  return { capturedRequest: text(capturedCallId, capturedSummary), actualRequest: text(actualCallId, actualSummary), capturedCallId, actualCallId,
    capturedInputs: inventory(capturedCallId, capturedSummary), actualInputs: inventory(actualCallId, actualSummary), capturedMeta: meta(capturedCallId, atCapture), actualMeta: meta(actualCallId, atActual), capturedSummary, actualSummary, stageId };
}
test("first request comparison permits only the producer call header", () => {
  const value = binding.compareCodexFirstRequests(comparison());
  assert.equal(value.rawRequestByteEqual, false);
  assert.equal(value.captured.sha256, hash(request(capturedCallId)));
  assert.equal(value.mechanicalDifferences.actual.length, 1);
});
test("production request composer uses the explicitly pinned header layout without sending or executing", async t => {
  const task = await newTask(t), store = new FileRunStore(task.root), state = await store.readState();
  const context = { plan: { purpose: "stage" as const }, offeredTools: ["read_file", "python"] as const, withheld: null, roundsUsed: 0, roundCap: 8, answerSoFar: [], continuation: null, toolRounds: [] };
  const a = await composeRequest(store, state, capturedCallId, LIGHTWEIGHT_FLOW.version, context), b = await composeRequest(store, state, actualCallId, LIGHTWEIGHT_FLOW.version, context);
  const result = binding.compareCodexFirstRequests({ capturedRequest: Buffer.from(a.text), actualRequest: Buffer.from(b.text), capturedCallId, actualCallId, capturedInputs: a.inventory, actualInputs: b.inventory,
    capturedMeta: { ...meta(capturedCallId, atCapture), stageId: state.position.stageId }, actualMeta: { ...meta(actualCallId, atActual), stageId: state.position.stageId }, stageId: state.position.stageId });
  // Flow 1.5.0 (F2): the production composer records requestLayout 2 and writes the call line under the last section's heading.
  const lines = b.text.split("\n"), at = lines.indexOf(`Call ${actualCallId}.`);
  assert.equal(b.inventory.requestLayout, 2);
  assert.deepEqual([lines[at - 2], lines[at - 1]], ["## This request", ""]);
  assert.ok(!lines[4].startsWith("Call "));
  assert.deepEqual(result.mechanicalDifferences.actual, [{ kind: "current_call_header", line: at + 1, original: `Call ${actualCallId}.`, requestLayout: 2 }]);
});
test("F2 (flow 1.5.0): requestLayout 2 permits only the call line of the last section and the summary's producer fields; requestLayout absent keeps line 5", () => {
  for (const withSummary of [false, true]) {
    const input = comparison(withSummary, 2), line = input.actualRequest.toString().split("\n").indexOf(`Call ${actualCallId}.`) + 1;
    const value = binding.compareCodexFirstRequests(input);
    assert.equal(value.rawRequestByteEqual, false);
    assert.ok(line > 5);
    const header = value.mechanicalDifferences.actual.find((item: Json) => item.kind === "current_call_header");
    assert.deepEqual(header, { kind: "current_call_header", line, original: `Call ${actualCallId}.`, requestLayout: 2 }, JSON.stringify(value.mechanicalDifferences.actual));
    if (withSummary) assert.deepEqual(value.mechanicalDifferences.actual.map((item: Json) => item.kind).sort(),
      ["current_call_header", "current_summary_path", "current_summary_path", "current_summary_path", "summary_generated_header"]);
  }
  assert.deepEqual(binding.compareCodexFirstRequests(comparison()).mechanicalDifferences.actual, [{ kind: "current_call_header", line: 5, original: `Call ${actualCallId}.` }]);
});
const layoutNegatives: [string, (value: Json) => void][] = [
  ["a last-section request recorded without its layout", value => { delete value.capturedInputs.requestLayout; delete value.actualInputs.requestLayout; }],
  ["a line-5 request recorded as layout 2", value => { value.capturedRequest = request(capturedCallId, value.capturedSummary); value.actualRequest = request(actualCallId, value.actualSummary); }],
  ["an unknown layout", value => { value.capturedInputs.requestLayout = 3; value.actualInputs.requestLayout = 3; }],
  ["a layout recorded as text", value => { value.capturedInputs.requestLayout = "2"; value.actualInputs.requestLayout = "2"; }],
  ["layouts that differ", value => { value.actualRequest = request(actualCallId, value.actualSummary); delete value.actualInputs.requestLayout; }],
  ["the call line also on line 5", value => { for (const [side, callId] of [["captured", capturedCallId], ["actual", actualCallId]])
    value[`${side}Request`] = Buffer.from(value[`${side}Request`].toString().replace("\n\nTools:", `\n\nCall ${callId}.\n\nTools:`)); }],
  ["the call line not under the last section's heading", value => { value.actualRequest = Buffer.from(value.actualRequest.toString().replace("## This request\n\n", "## This request\n\nExtra.\n\n")); }],
  ["a later last-section heading", value => { for (const side of ["captured", "actual"]) value[`${side}Request`] = Buffer.concat([value[`${side}Request`], Buffer.from("\n## This request\n")]); }],
  ["the other call's line", value => { value.actualRequest = Buffer.from(value.actualRequest.toString().replace(`Call ${actualCallId}.`, `Call ${capturedCallId}.`)); }],
  ["a changed figure of the last section", value => { value.actualRequest = Buffer.from(value.actualRequest.toString().replace("0 of 8", "1 of 8")); }],
];
for (const [name, change] of layoutNegatives) for (const withSummary of [false, true]) test(`F2 (flow 1.5.0): layout 2 first request rejects ${name}${withSummary ? " (with summary)" : ""}`, () => {
  const value = comparison(withSummary, 2); change(value); assert.throws(() => binding.compareCodexFirstRequests(value));
});
test("F2 (flow 1.5.0): layout 2 refuses the earlier local-records sentence that names the summary path", () => {
  const value = comparison(true, 2);
  for (const [side, callId] of [["captured", capturedCallId], ["actual", actualCallId]]) value[`${side}Request`] = Buffer.from(value[`${side}Request`].toString()
    .replace("is among the level-two materials of this stage: given at the end of this request when it is provided complete, otherwise named by path in the list of materials not provided complete.", `is among the materials of this stage (calls/${callId}/records-summary.md).`));
  assert.throws(() => binding.compareCodexFirstRequests(value), { code: "CODEX_STAGE_BINDING_INVALID" });
});
test("production first-request engine preserves two real budget snapshot clocks before each preparation", async t => {
  const createdAt = "2026-10-05T00:59:00.000Z", task = await newTask(t, { clock: () => new Date(createdAt) });
  const parent = await tempDirectory(t), copied = path.join(parent, path.basename(task.root));
  await fs.cp(task.root, copied, { recursive: true });
  const first = async (root: string, start: string) => {
    let clock = Date.parse(start); const sent: ProviderRequest[] = [];
    const engine = await LightweightEngine.open(root, { modelId, clock: () => new Date(clock++), provider: { async send(value) {
      sent.push(value); throw new OutcomeUnknownError("Synthetic capture only: no model or network; no answer.", "");
    } } });
    await engine.advance(); assert.equal(sent.length, 1);
    const current = sent[0], directory = `calls/${current.callId}`;
    const inventory = await readJson<Json>(root, `${directory}/inputs.json`), prepared = await readJson<Json>(root, `${directory}/meta.json`);
    assert.equal(current.requestText, await readText(root, `${directory}/request.md`));
    assert.ok(Date.parse(inventory.budget.at) < Date.parse(prepared.preparedAt), "budget is read before compose/write, not faked equal to prepare time");
    assert.equal(await fs.stat(path.join(root, directory, "answer.txt")).then(() => true, () => false), false);
    return { request: Buffer.from(current.requestText), inputs: inventory, meta: prepared, callId: current.callId, stageId: current.stageId };
  };
  const captured = await first(task.root, atCapture), actual = await first(copied, atActual);
  assert.notEqual(captured.inputs.budget.at, actual.inputs.budget.at);
  const compared = binding.compareCodexFirstRequests({ capturedRequest: captured.request, actualRequest: actual.request, capturedCallId: captured.callId, actualCallId: actual.callId,
    capturedInputs: captured.inputs, actualInputs: actual.inputs, capturedMeta: captured.meta, actualMeta: actual.meta, stageId: captured.stageId, taskCreatedAt: createdAt });
  assert.equal(compared.rawRequestByteEqual, false);
  assert.equal(compared.mechanicalDifferences.captured.find((item: Json) => item.kind === "budget_snapshot_at").original, captured.inputs.budget.at);
  assert.equal(compared.mechanicalDifferences.actual.find((item: Json) => item.kind === "budget_snapshot_at").original, actual.inputs.budget.at);
});
async function budgetComparison(t: test.TestContext): Promise<Json> {
  const task = await newTask(t), usage = await readUsage(new FileRunStore(task.root), NO_DECLARED_PRICES), value = comparison(true);
  value.taskCreatedAt = atCreated;
  for (const [side, at] of [["captured", atCapture], ["actual", atActual]]) value[`${side}Inputs`].budget = budgetStatus({ control: defaultControl(atCreated), usage, stageId, releaseStages: [], at });
  return value;
}
test("complete production budget normalizes only its own witnessed snapshot time, preserving raw inputs", async t => {
  const value = await budgetComparison(t), before = clone(value.capturedInputs), after = clone(value.actualInputs);
  assert.equal(binding.compareCodexFirstRequests(value).rawRequestByteEqual, false);
  assert.deepEqual(value.capturedInputs, before); assert.deepEqual(value.actualInputs, after);
});
const budgetNegatives: [string, (value: Json) => void][] = [
  ["missing whole budget", value => { delete value.actualInputs.budget; }],
  ["missing both complete budgets", value => { delete value.capturedInputs.budget; delete value.actualInputs.budget; }],
  ["missing snapshot time", value => { delete value.actualInputs.budget.at; }],
  ["missing budget value", value => { delete value.actualInputs.budget.requests.knownUsed; }],
  ["missing reserve", value => { delete value.actualInputs.budget.requests.reserve; }],
  ["missing currency fact", value => { delete value.actualInputs.budget.costCurrency.budget.given; }],
  ["missing budget prose", value => { delete value.actualInputs.budget.text.remainingBudget; }],
  ["wrong budget schema", value => { value.actualInputs.budget.schemaVersion = 2; }],
  ["wrong budget stage", value => { value.actualInputs.budget.stageId = "final_report"; }],
  ["unknown budget field", value => { value.actualInputs.budget.extraTime = atActual; }],
  ["unknown item field", value => { value.actualInputs.budget.requests.extraTime = atActual; }],
  ["noncanonical snapshot time", value => { value.actualInputs.budget.at = "2026-10-05T01:01:00Z"; }],
  ["unparseable snapshot time", value => { value.actualInputs.budget.at = "2026-10-32T01:01:00.000Z"; }],
  ["snapshot before creation", value => { value.actualInputs.budget.at = "2026-10-05T00:58:59.999Z"; }],
  ["snapshot after own preparation", value => { value.actualInputs.budget.at = "2026-10-05T01:01:00.001Z"; }],
  ["snapshot after own summary", value => { value.actualMeta.preparedAt = "2026-10-05T01:01:01.000Z"; value.actualInputs.budget.at = "2026-10-05T01:01:00.001Z"; }],
  ["missing original creation time", value => { delete value.taskCreatedAt; }],
  ["negative budget value", value => { value.actualInputs.budget.requests.used = -1; }],
  ["changed budget value", value => { value.actualInputs.budget.requests.knownUsed += 1; }],
  ["changed budget prose date", value => { value.capturedInputs.budget.text.writingReserve = "scientific date 2026-10-04"; value.actualInputs.budget.text.writingReserve = "scientific date 2026-10-05"; }],
];
for (const [name, change] of budgetNegatives) test(`budget snapshot rejects ${name}`, async t => { const value = await budgetComparison(t); change(value); assert.throws(() => binding.compareCodexFirstRequests(value)); });
for (const requestShape of ["full", "paths"] as const) test(`production ${requestShape} review summary composer replays only measured current producer fields`, async t => {
  const task = await newTask(t), store = new FileRunStore(task.root), original = await store.readState();
  const reviewStageId = "computation_review";
  const state: RunState = { ...original, requestShape, position: { ...original.position, stageId: reviewStageId } };
  const aSummary = Buffer.from(await generateRecordsSummary({ root: task.root, callId: capturedCallId, stageId: reviewStageId, now: atCapture })), bSummary = Buffer.from(await generateRecordsSummary({ root: task.root, callId: actualCallId, stageId: reviewStageId, now: atActual }));
  await store.writeText(`calls/${capturedCallId}/records-summary.md`, aSummary.toString()); await store.writeText(`calls/${actualCallId}/records-summary.md`, bSummary.toString());
  const context = { plan: { purpose: "stage" as const }, offeredTools: ["read_file", "python"] as const, withheld: null, roundsUsed: 0, roundCap: 8, answerSoFar: [], continuation: null, toolRounds: [], declaredLimit: { modelId, inputTokens: 210000 } };
  const a = await composeRequest(store, state, capturedCallId, LIGHTWEIGHT_FLOW.version, { ...context, records: { summaryPath: `calls/${capturedCallId}/records-summary.md` } });
  const b = await composeRequest(store, state, actualCallId, LIGHTWEIGHT_FLOW.version, { ...context, records: { summaryPath: `calls/${actualCallId}/records-summary.md` } });
  const result = binding.compareCodexFirstRequests({ capturedRequest: Buffer.from(a.text), actualRequest: Buffer.from(b.text), capturedCallId, actualCallId, capturedInputs: a.inventory, actualInputs: b.inventory,
    capturedMeta: { ...meta(capturedCallId, atCapture), stageId: reviewStageId }, actualMeta: { ...meta(actualCallId, atActual), stageId: reviewStageId }, capturedSummary: aSummary, actualSummary: bSummary, stageId: reviewStageId, estimateTokens });
  assert.equal(result.rawRequestByteEqual, false);
  const currentSummary = a.inventory.entries.find(item => item.role === "records_summary");
  assert.equal(currentSummary?.delivery, "provided", "the bounded review summary is resident at both ordinary shapes");
  assert.ok(currentSummary?.note?.startsWith("bounded current records summary: "));
  assert.ok(a.text.includes(`source current-inventory sha256 ${hash(aSummary)}; this request provided`));
});
test("complete generated summary permits its exact header time/call and derived path/hash only", () => {
  const value = binding.compareCodexFirstRequests(comparison(true));
  assert.equal(value.rawRequestByteEqual, false);
  assert.notEqual(value.summary.captured.sha256, value.summary.actual.sha256);
  assert.equal(value.summary.producerTemplate.line, 3);
});
const requestNegatives: [string, (value: Json) => void][] = [
  ["scientific date elsewhere", value => { value.actualRequest = Buffer.from(value.actualRequest.toString().replace("date 2026-10-04", "date 2026-10-05")); }],
  ["scientific identifier elsewhere", value => { value.actualRequest = Buffer.from(value.actualRequest.toString().replace("identifier", actualCallId)); }],
  ["wrong call header", value => { value.actualRequest = Buffer.from(value.actualRequest.toString().replace(`Call ${actualCallId}.`, `Call ${capturedCallId}.`)); }],
  ["unknown arbitrary UUID context", value => { value.capturedRequest = Buffer.concat([value.capturedRequest, Buffer.from(capturedCallId)]); value.actualRequest = Buffer.concat([value.actualRequest, Buffer.from(actualCallId)]); }],
  ["model", value => { value.actualMeta.model.id = "wrong-model"; }],
  ["tool offering", value => { value.actualMeta.offeredTools = ["read_file"]; }],
  ["release", value => { value.actualMeta.releaseFingerprint = "c".repeat(64); }],
  ["sender release", value => { value.actualMeta.sentWith = { definitionVersion: "wrong", at: atActual }; }],
  ["input source", value => { value.actualInputs.entries.push({ role: "anchor", path: "new-file.md", sha256: "a".repeat(64), bytes: 1 }); }],
  ["budget", value => { value.actualInputs.budget = { roundCap: 1 }; }],
  ["unknown metadata", value => { value.actualMeta.unknownConfiguration = true; }],
];
for (const [name, change] of requestNegatives) test(`first request rejects ${name}`, () => { const value = comparison(); change(value); assert.throws(() => binding.compareCodexFirstRequests(value)); });
for (const [name, change] of [
  ["wrong generated header", (value: Json) => { value.actualSummary = Buffer.from(value.actualSummary.toString().replace("Generated locally", "Authored locally")); }],
  ["summary body one character", (value: Json) => { value.actualSummary = Buffer.from(value.actualSummary.toString().replace("storage", "st0rage")); }],
  ["fake derived SHA", (value: Json) => { value.actualInputs.entries[0].sha256 = "f".repeat(64); }],
  ["fake derived bytes", (value: Json) => { value.actualInputs.entries[0].bytes += 1; }],
  ["fake listing bytes", (value: Json) => { value.actualRequest = Buffer.from(value.actualRequest.toString().replace("text file, ", "text file, 999")); }],
] as [string, (value: Json) => void][]) test(`generated summary rejects ${name}`, () => { const value = comparison(true); change(value); assert.throws(() => binding.compareCodexFirstRequests(value)); });
test("local token estimate changes are allowed only after independently recomputing both requests", () => {
  const value = comparison(), estimateTokens = (text: string) => text.length;
  for (const [side, callId] of [["captured", capturedCallId], ["actual", actualCallId]]) value[`${side}Inputs`].limitWalk = { modelId, declaredInputTokens: 210000, estimatedTokens: estimateTokens(value[`${side}Request`].toString()), steps: [], stillOver: false, callId };
  // An unknown additional identity field is not normalized.
  assert.throws(() => binding.compareCodexFirstRequests({ ...value, estimateTokens }));
  delete value.capturedInputs.limitWalk.callId; delete value.actualInputs.limitWalk.callId;
  assert.equal(binding.compareCodexFirstRequests({ ...value, estimateTokens }).rawRequestByteEqual, false);
  value.actualInputs.limitWalk.estimatedTokens += 1;
  assert.throws(() => binding.compareCodexFirstRequests({ ...value, estimateTokens }));
});

async function fixture(t: test.TestContext, relativeRoot = "app-data/lightweight/tasks") {
  const root = await tempDirectory(t), target = path.join(root, "new-instance"), diagnostic = path.join(root, "new-diagnostic"), blindRun = path.join(root, "new-blind");
  const taskRelativePath = `${relativeRoot}/${taskId}`, task = path.join(target, ...taskRelativePath.split("/"));
  const write = async (file: string, value: Buffer | string | Json) => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, typeof value === "string" || Buffer.isBuffer(value) ? value : jsonBytes(value)); };
  const pin = async (directory: string, file: string) => { const value = await fs.readFile(path.join(directory, ...file.split("/"))); return { file, bytes: value.length, sha256: hash(value) }; };
  await fs.mkdir(blindRun); await fs.mkdir(diagnostic); await write(path.join(target, "package.json"), { type: "module" });
  await write(path.join(task, "task.json"), { taskId, flowId: "synthetic", createdReleaseFingerprint: "b".repeat(64), createdAt: atCreated });
  await write(path.join(task, "run/state.json"), { position: { stageId, delivered: [] }, openCall: null, machine: { kind: "waiting_user" } });
  await write(path.join(task, "control.json"), { schemaVersion: 1, auto: false, request: "none", updatedAt: atCapture, roundCap: 8, stopAfterStageId: null, modelId });
  const python = path.join(target, ".venv/Scripts/python.exe"); await write(python, "Synthetic placeholder, never launched.\n");
  await write(path.join(task, "service/execution-config.json"), { schemaVersion: 1, pythonExecutable: python });
  const profile = { file: path.join(root, "synthetic-profile.json"), sha256: "e".repeat(64) };
  const prepared: Json = { schemaVersion: "lightweight-blind-prepare-v1", target, blindRun, ports: { frontend: 5177, backend: 8791, relay: 9806 }, fingerprint: { current: "b".repeat(64) },
    engineDeadline: { callTimeoutMs: 5400000 }, serviceConfig: { file: path.join(target, ".lightweight-instance/blind-services.json") },
    run: { config: { authorChannel: "lightweight-codex-exec-channel-v1", codexStageBinding: binding.CODEX_CAPTURE_SCHEMA, relayModel: modelId, codexProfile: profile } } };
  if (relativeRoot !== "app-data/lightweight/tasks") prepared.run.config.tasksRoot = path.join(target, ...relativeRoot.split("/"));
  await write(path.join(target, ".lightweight-instance/blind-prepare-record.json"), prepared);
  const settingsFiles: Json[] = [];
  for (const file of binding.CODEX_CAPTURE_SETTINGS) { await write(path.join(target, file), { generic: file }); settingsFiles.push({ ...await pin(target, file), present: true }); }
  prepared.modelsOverride = { sha256: settingsFiles.find(item => item.file === "data/models.json")!.sha256 };
  prepared.serviceConfig.sha256 = settingsFiles.find(item => item.file === ".lightweight-instance/blind-services.json")!.sha256;
  prepared.deploy = { localRuntimeOverride: settingsFiles.find(item => item.file === "shared/local-runtime.json")!.sha256 };
  await write(path.join(target, ".lightweight-instance/blind-prepare-record.json"), prepared);
  const engineModules: Json[] = [];
  for (const file of binding.CODEX_CAPTURE_MODULES) {
    const code = file.endsWith("/toolRequests.js") ? "export const DEFAULT_TOOL_LIMITS = { synthetic: 1 }; export const toolCapabilityLists = () => ({ toolList: 'Tools: read_file and python.', rulePrompts: '' });\n"
      : file.endsWith("/tools/python.js") ? "export class PythonTools { async capabilityNotes() { return { python: 'Synthetic configured-only interpreter, never invoked.' }; } }\n" : "export {};\n";
    await write(path.join(target, file), code); engineModules.push(await pin(target, file));
  }
  await write(path.join(target, "server/dist/lightweight/modelLimits.js"), "export const estimateTokens = text => text.length;\n");
  const tree = { schemaVersion: "codex-first-request-inventory-v1", entries: await binding.inventoryCaptureTree(task) };
  for (const file of ["source-before.json", "source-after.json", "copy-before.json"]) await write(path.join(diagnostic, file), tree);
  const runtime = { schemaVersion: "codex-first-request-inventory-v1", entries: await binding.inventoryCaptureTree(path.join(target, "server/dist")) };
  for (const file of ["runtime-files.json", "runtime-after.json"]) await write(path.join(diagnostic, file), runtime);
  const source: Json = { instance: target, taskId, taskRelativePath, release: prepared.fingerprint.current, kind: "fresh", prepared: await pin(target, ".lightweight-instance/blind-prepare-record.json"),
    runtimeInventory: await pin(diagnostic, "runtime-files.json"), runtimeInventoryAfter: await pin(diagnostic, "runtime-after.json") };
  for (const [field, file, captureFile] of [["state", "run/state.json", "source-state.json"], ["control", "control.json", "source-control.json"], ["identity", "task.json", "source-task.json"]]) {
    source[field] = { ...await pin(task, file), captureFile }; await write(path.join(diagnostic, captureFile), await fs.readFile(path.join(task, file)));
  }
  const base = `${taskRelativePath}/calls/${capturedCallId}`;
  await write(path.join(diagnostic, "first.request.txt"), request(capturedCallId)); await write(path.join(diagnostic, `${base}/request.md`), request(capturedCallId));
  const capturedBudget = budgetStatus({ control: defaultControl(atCreated), usage: await readUsage(new FileRunStore(task), NO_DECLARED_PRICES), stageId, releaseStages: [], at: atCapture });
  await write(path.join(diagnostic, `${base}/inputs.json`), { ...inputs(capturedCallId), budget: capturedBudget }); await write(path.join(diagnostic, "captured-meta.json"), meta(capturedCallId, atCapture));
  const offline = { schemaVersion: "codex-capture-offline-v1", checkedAt: atCapture, platform: "win32", ports: [5177, 8791, 9806], listeners: [], instanceProcessIds: [], excludedProcessIds: [777] };
  const proof: Json = { schemaVersion: binding.CODEX_CAPTURE_SCHEMA, mode: "fresh_or_legacy_linked", capturedAt: atCapture, source,
    snapshot: { directory: diagnostic, taskRelativePath, before: await pin(diagnostic, "source-before.json"), after: await pin(diagnostic, "source-after.json"), copyBefore: await pin(diagnostic, "copy-before.json") },
    settings: { modelId, files: settingsFiles, profile: clone(profile), deadlineMs: 5400000, executionConfig: { ...await pin(task, "service/execution-config.json"), present: true } },
    capture: { callId: capturedCallId, stageId, modelId, request: await pin(diagnostic, "first.request.txt"), inputs: await pin(diagnostic, `${base}/inputs.json`), meta: await pin(diagnostic, "captured-meta.json"), recordsSummary: null,
      offeredTools: ["read_file", "python"], toolNotes: { python: "Synthetic configured-only interpreter, never invoked." }, toolLimits: { synthetic: 1 }, engineModules },
    guards: { offlineBefore: offline, offlineAfter: offline, sourceUnchanged: true, runtimeUnchanged: true, settingsUnchanged: true, publicControlUnchanged: true }, modelCalled: false, toolsExecuted: 0, researchAnswersPublished: 0 };
  const proofFile = path.join(diagnostic, "first-request-source.json");
  const persist = async () => {
    await write(proofFile, proof); const reference = { file: proofFile, sha256: hash(await fs.readFile(proofFile)) };
    await write(path.join(diagnostic, "capacity-result.json"), { schemaVersion: "codex-first-capacity-v2", sourceProofFile: "first-request-source.json", sourceProofSha256: reference.sha256,
      request: { callId: capturedCallId, stageId, bytes: proof.capture.request.bytes, sha256: proof.capture.request.sha256 }, modelCalled: false, toolsExecuted: 0, researchAnswersPublished: 0 });
    await write(path.join(diagnostic, "capture-completed.json"), { schemaVersion: "codex-first-request-capture-completion-v1", completedAt: atCapture, sourceProof: { file: "first-request-source.json", sha256: reference.sha256 },
      capacity: await pin(diagnostic, "capacity-result.json"), modelCalled: false, toolsExecuted: 0, researchAnswersPublished: 0 });
    return reference;
  };
  const replay = async () => binding.replayCodexStageBinding({ prepared, captureProof: await persist(), requestFile: path.join(diagnostic, "first.request.txt"), stageId });
  const first = async () => {
    const qualified = await replay(); await fs.mkdir(path.join(blindRun, "deployment"));
    await write(path.join(blindRun, "deployment/verify-codex-stage-selftest-001.json"), { passed: true, verifiedAt: "2026-10-05T01:00:30.000Z", profile, checks: { profilePinned: true, stagePacket: true, channelReplayed: true },
      bindingSchema: binding.CODEX_STAGE_BINDING_SCHEMA, binding: qualified, stageId, request: qualified.request });
    await write(path.join(task, `calls/${actualCallId}/request.md`), request(actualCallId)); await write(path.join(task, `calls/${actualCallId}/inputs.json`), { ...inputs(actualCallId), budget: { ...capturedBudget, at: atActual } });
    await write(path.join(task, `calls/${actualCallId}/meta.json`), meta(actualCallId, atActual)); await write(path.join(task, `service/timers/${actualCallId}.json`), { timeoutMs: 5400000 });
    return binding.replayCodexFirstCallBinding({ prepared, taskId, firstCall: { callId: actualCallId, stageId, timeoutMs: 5400000 } });
  };
  return { root, target, diagnostic, task, blindRun, prepared, proof, proofFile, write, pin, persist, replay, first };
}

async function refreshPreparedCapture(f: Awaited<ReturnType<typeof fixture>>) {
  await f.write(path.join(f.target, ".lightweight-instance/blind-prepare-record.json"), f.prepared);
  f.proof.source.prepared = await f.pin(f.target, ".lightweight-instance/blind-prepare-record.json");
}

test("prepared output/runs layout qualifies the unchanged complete at-rest capture", async t => {
  const f = await fixture(t, "output/runs"), result = await f.replay();
  assert.equal(f.proof.source.taskRelativePath, `output/runs/${taskId}`);
  assert.ok(Object.values(result.checks).every(Boolean));
  assert.equal(result.actual, null);
});

test("prepared output/runs layout binds the earliest real first call without a legacy task copy", async t => {
  const f = await fixture(t, "output/runs"), result = await f.first();
  assert.equal(result.passed, true); assert.equal(result.actual.callId, actualCallId);
  await assert.rejects(fs.lstat(path.join(f.target, "app-data/lightweight/tasks", taskId)), { code: "ENOENT" });
  assert.equal(result.stageVerification.sha256, hash(await fs.readFile(result.stageVerification.file)));
});

test("an explicit prepared legacy task root retains historical capture and first-call compatibility", async t => {
  const f = await fixture(t);
  f.prepared.run.config.tasksRoot = path.join(f.target, "app-data/lightweight/tasks");
  await refreshPreparedCapture(f);
  assert.equal((await f.first()).passed, true);
});

test("a legacy capture cannot override the prepared output/runs location", async t => {
  const f = await fixture(t);
  f.prepared.run.config.tasksRoot = path.join(f.target, "output/runs");
  await refreshPreparedCapture(f);
  await assert.rejects(f.replay(), { code: "CODEX_STAGE_BINDING_INVALID" });
});

test("an output/runs capture cannot override a prepared legacy location", async t => {
  const f = await fixture(t, "output/runs");
  f.prepared.run.config.tasksRoot = path.join(f.target, "app-data/lightweight/tasks");
  await refreshPreparedCapture(f);
  await assert.rejects(f.replay(), { code: "CODEX_STAGE_BINDING_INVALID" });
});

for (const kind of ["foreign-instance", "unsupported-layout", "null-root"] as const) test(`capture refuses an explicit ${kind} task root without legacy fallback`, async t => {
  const f = await fixture(t);
  f.prepared.run.config.tasksRoot = kind === "foreign-instance" ? path.join(f.root, "other-instance/output/runs")
    : kind === "unsupported-layout" ? path.join(f.target, "output/other") : null;
  await refreshPreparedCapture(f);
  await assert.rejects(f.replay(), { code: "INSTANCE_UNKNOWN" });
});

for (const relativeRoot of ["app-data/lightweight/tasks", "output/runs"]) test(`capture refuses the same task id in both layouts (${relativeRoot})`, async t => {
  const f = await fixture(t, relativeRoot), other = relativeRoot === "output/runs" ? "app-data/lightweight/tasks" : "output/runs";
  await f.write(path.join(f.target, other, taskId, "task.json"), { taskId });
  await assert.rejects(f.replay(), { code: "INSTANCE_UNKNOWN" });
});

test("prepared output/runs capture refuses a task-directory link outside the instance", async t => {
  const f = await fixture(t, "output/runs"), moved = path.join(f.root, "outside-task");
  await fs.rename(f.task, moved);
  await fs.symlink(moved, f.task, process.platform === "win32" ? "junction" : "dir");
  await assert.rejects(f.replay(), { code: "INSTANCE_UNKNOWN" });
});

async function refreshSourceInventory(f: Awaited<ReturnType<typeof fixture>>) {
  for (const [field, file, captureFile] of [["state", "run/state.json", "source-state.json"], ["control", "control.json", "source-control.json"], ["identity", "task.json", "source-task.json"]]) {
    f.proof.source[field] = { ...await f.pin(f.task, file), captureFile };
    await f.write(path.join(f.diagnostic, captureFile), await fs.readFile(path.join(f.task, file)));
  }
  const inventory = { schemaVersion: "codex-first-request-inventory-v1", entries: await binding.inventoryCaptureTree(f.task) };
  for (const [key, file] of [["before", "source-before.json"], ["after", "source-after.json"], ["copyBefore", "copy-before.json"]]) {
    await f.write(path.join(f.diagnostic, file), inventory); f.proof.snapshot[key] = await f.pin(f.diagnostic, file);
  }
}

// Synthetic bytes mirror the production createLinkedRun completed receipt, including
// its single creation clock. No source research, provider or engine advancement occurs.
async function completedLinkedFixture(t: test.TestContext) {
  const f = await fixture(t), createdAt = "2026-10-05T00:59:00.000Z", originTaskId = "wf-synthetic-legacy-origin";
  const inheritedStages = LIGHTWEIGHT_STAGES.slice(0, 21).map((stage, index) => ({ stageId: stage.id, stageNumber: index + 1 }));
  const boundaryStageId = inheritedStages.at(-1)!.stageId;
  const identity: Json = { taskId, flowId: "synthetic", createdReleaseFingerprint: f.prepared.fingerprint.current, createdAt,
    linkedFrom: { taskId: originTaskId, boundaryStageId } };
  const state: Json = { position: { stageId, delivered: [], inherited: inheritedStages.map(stage => stage.stageId) }, openCall: null, machine: { kind: "waiting_user" } };
  const inheritance: Json = { schemaVersion: 1, kind: "autophysicist-lightweight-inheritance", taskId, createdAt, origin: { taskId: originTaskId },
    boundary: { stageId: boundaryStageId, stageNumber: 21 }, inheritedStages };
  const intent: Json = { schemaVersion: 1, linkId: "00000000-0000-4000-8000-000000000003", status: "completed", taskId, originTaskId, boundaryStageId,
    requestedAt: createdAt, completedAt: createdAt };
  const synchronize = async () => {
    for (const [file, value] of [["task.json", identity], ["run/state.json", state], ["run/link-intent.json", intent], ["inherited/inheritance.json", inheritance]] as const) {
      await f.write(path.join(f.task, file), value); await f.write(path.join(f.diagnostic, f.proof.source.taskRelativePath, file), value);
    }
    f.proof.source.kind = "linked"; await refreshSourceInventory(f);
  };
  await synchronize();
  return { ...f, intent, inheritance, identity, state, synchronize };
}

test("completed production-shape linked21 receipt qualifies before capture and stays byte-bound at first-call", async t => {
  const f = await completedLinkedFixture(t), result = await f.first();
  assert.equal(result.passed, true); assert.equal(result.source.kind, "linked");
  const inventory = JSON.parse(await fs.readFile(path.join(f.diagnostic, "source-before.json"), "utf8"));
  const entry = inventory.entries.find((item: Json) => item.path === "run/link-intent.json");
  assert.equal(entry.sha256, hash(await fs.readFile(path.join(f.task, "run/link-intent.json"))));
});

for (const originTaskId of ["v4-Legacy-Source1", `v4-${"A".repeat(125)}`]) test(`completed receipt accepts non-UUID historical safe origin (${originTaskId.length} characters)`, async t => {
  const f = await completedLinkedFixture(t);
  f.intent.originTaskId = f.identity.linkedFrom.taskId = f.inheritance.origin.taskId = originTaskId;
  await f.synchronize(); assert.equal((await f.first()).passed, true);
});

const linkNegatives: [string, (f: Awaited<ReturnType<typeof completedLinkedFixture>>) => void][] = [
  ["pending status", f => { f.intent.status = "pending"; }],
  ["unknown schema", f => { f.intent.schemaVersion = 2; }],
  ["unknown receipt field", f => { f.intent.extra = true; }],
  ["missing completion time", f => { delete f.intent.completedAt; }],
  ["invalid link UUID", f => { f.intent.linkId = "not-a-uuid"; }],
  ["wrong task", f => { f.intent.taskId = "lw-00000000-0000-4000-8000-000000000099"; }],
  ["wrong origin", f => { f.intent.originTaskId = "wf-other-origin"; }],
  ["unsafe origin", f => { f.intent.originTaskId = f.identity.linkedFrom.taskId = f.inheritance.origin.taskId = "v4-other/path"; }],
  ["oversized origin", f => { f.intent.originTaskId = f.identity.linkedFrom.taskId = f.inheritance.origin.taskId = `v4-${"A".repeat(126)}`; }],
  ["reserved origin", f => { f.intent.originTaskId = f.identity.linkedFrom.taskId = f.inheritance.origin.taskId = "CON"; }],
  ["wrong boundary", f => { f.intent.boundaryStageId = "reference_intake"; }],
  ["different request time", f => { f.intent.requestedAt = atCapture; }],
  ["different completion time", f => { f.intent.completedAt = atCapture; }],
  ["noncanonical time", f => { f.intent.requestedAt = "2026-10-05T00:59:00Z"; }],
  ["wrong identity origin", f => { f.identity.linkedFrom.taskId = "wf-other-origin"; }],
  ["wrong identity boundary", f => { f.identity.linkedFrom.boundaryStageId = "reference_intake"; }],
  ["wrong identity time", f => { f.identity.createdAt = atCapture; }],
  ["wrong inheritance schema", f => { f.inheritance.schemaVersion = 2; }],
  ["wrong inheritance kind", f => { f.inheritance.kind = "other"; }],
  ["wrong inheritance task", f => { f.inheritance.taskId = "lw-00000000-0000-4000-8000-000000000099"; }],
  ["wrong inheritance origin", f => { f.inheritance.origin.taskId = "wf-other-origin"; }],
  ["wrong inheritance time", f => { f.inheritance.createdAt = atCapture; }],
  ["wrong inherited prefix", f => { f.inheritance.inheritedStages[0].stageId = "manuscript_draft"; }],
  ["wrong inherited stage number", f => { f.inheritance.inheritedStages[0].stageNumber = 21; }],
  ["wrong boundary number", f => { f.inheritance.boundary.stageNumber = 20; }],
  ["future creation time", f => { f.intent.requestedAt = f.intent.completedAt = f.identity.createdAt = f.inheritance.createdAt = atActual; }],
];
for (const [name, change] of linkNegatives) test(`completed receipt with intact inventories refuses ${name}`, async t => {
  const f = await completedLinkedFixture(t); change(f); await f.synchronize();
  await assert.rejects(f.replay(), { code: "CODEX_STAGE_BINDING_INVALID" });
});

for (const file of ["run/link-intent.json", "inherited/inheritance.json"]) test(`completed linked receipt first-call rejects changed original ${file}`, async t => {
  const f = await completedLinkedFixture(t), verified = await f.first();
  await f.write(path.join(f.task, file), file.startsWith("run/") ? { ...f.intent, linkId: "00000000-0000-4000-8000-000000000004" } : { ...f.inheritance, extra: true });
  await assert.rejects(binding.replayCodexFirstCallBinding({ prepared: f.prepared, taskId, firstCall: { callId: actualCallId, stageId, timeoutMs: 5400000 }, stageVerification: verified.stageVerification }),
    { code: "CODEX_STAGE_BINDING_CHANGED" });
});

for (const file of ["run/link-intent.json", "inherited/inheritance.json"]) test(`completed linked receipt rejects unbound diagnostic ${file}`, async t => {
  const f = await completedLinkedFixture(t); await f.write(path.join(f.diagnostic, f.proof.source.taskRelativePath, file), "{}\n");
  await assert.rejects(f.replay(), { code: "CODEX_STAGE_BINDING_CHANGED" });
});

for (const file of ["run/link-intent-copy.json", "run/redo-intent.json", "run/link-intent.json/extra", "inherited/link-intent.json"]) test(`completed receipt never exempts an alias or redo intent ${file}`, async t => {
  const f = await completedLinkedFixture(t);
  if (file.startsWith("run/link-intent.json/")) {
    await fs.unlink(path.join(f.task, "run/link-intent.json")); await fs.mkdir(path.join(f.task, "run/link-intent.json"));
  }
  await f.write(path.join(f.task, file), f.intent); await refreshSourceInventory(f);
  await assert.rejects(f.replay(), { code: "CODEX_STAGE_BINDING_INVALID" });
});
test("v2 capture independently binds complete at-rest task, raw snapshots, settings and runtime", async t => {
  const f = await fixture(t), result = await f.replay(); assert.ok(Object.values(result.checks).every(Boolean));
  assert.equal(result.source.stateSha256, f.proof.source.state.sha256);
  assert.equal(result.actual, null, "offline capture alone is not actual deployment qualification");
});
test("real first-call replay binds actual engine original request, metadata, inputs, timer and immutable qualification", async t => {
  const f = await fixture(t), result = await f.first(); assert.equal(result.passed, true); assert.equal(result.actual.callId, actualCallId); assert.equal(result.actual.rawRequestByteEqual, false);
  assert.equal(result.stageVerification.sha256, hash(await fs.readFile(result.stageVerification.file)));
});
for (const linked of [false, true]) test(`source-control structure permits ${linked ? "linked" : "fresh"} Auto-on key reordering without weakening raw snapshot pins`, async t => {
  const f = linked ? await completedLinkedFixture(t) : await fixture(t), verified = await f.first();
  const snapshot = path.join(f.diagnostic, "source-control.json"), snapshotBefore = await fs.readFile(snapshot);
  const timer = path.join(f.task, `service/timers/${actualCallId}.json`), timerBefore = await fs.readFile(timer);
  const file = path.join(f.task, "control.json"), control = JSON.parse(await fs.readFile(file, "utf8"));
  await f.write(file, Object.fromEntries(Object.entries({ ...control, auto: true, updatedAt: atActual }).reverse()));
  const controlBefore = await fs.readFile(file);
  const result = await binding.replayCodexFirstCallBinding({ prepared: f.prepared, taskId, firstCall: { callId: actualCallId, stageId, timeoutMs: 5400000 }, stageVerification: verified.stageVerification });
  assert.equal(result.passed, true); assert.equal(result.actual.callId, actualCallId);
  assert.deepEqual(await fs.readFile(snapshot), snapshotBefore); assert.equal(hash(snapshotBefore), f.proof.source.control.sha256);
  assert.deepEqual(await fs.readFile(file), controlBefore); assert.deepEqual(await fs.readFile(timer), timerBefore);
  // The at-rest phase still requires the exact original control bytes, not
  // merely an object with the same public settings.
  await assert.rejects(f.replay(), { code: "CODEX_STAGE_BINDING_CHANGED" });
});
for (const [name, change] of [
  ["budget value", (value: Json) => { value.roundCap += 1; }],
  ["extra public field", (value: Json) => { value.futureBudgetLimit = 1; }],
  ["missing public field", (value: Json) => { delete value.stopAfterStageId; }],
] as [string, (value: Json) => void][]) test(`source-control structure refuses ${name} despite key reordering`, async t => {
  const f = await completedLinkedFixture(t), verified = await f.first(), file = path.join(f.task, "control.json");
  const control = JSON.parse(await fs.readFile(file, "utf8")); change(control);
  await f.write(file, Object.fromEntries(Object.entries(control).reverse()));
  await assert.rejects(binding.replayCodexFirstCallBinding({ prepared: f.prepared, taskId, firstCall: { callId: actualCallId, stageId, timeoutMs: 5400000 }, stageVerification: verified.stageVerification }),
    { code: "CODEX_STAGE_BINDING_CHANGED" });
});
test("first-request object key order is structural while tool array order remains strict", () => {
  const value = comparison();
  value.actualInputs = Object.fromEntries(Object.entries(value.actualInputs).reverse());
  value.actualMeta = Object.fromEntries(Object.entries(value.actualMeta).reverse());
  assert.equal(binding.compareCodexFirstRequests(value).rawRequestByteEqual, false);
  value.actualMeta.offeredTools.reverse();
  assert.throws(() => binding.compareCodexFirstRequests(value), { code: "CODEX_FIRST_META_DIFFERS" });
});
for (const [name, field, relative, value] of [
  ["non-at-rest source state", "state", "run/state.json", { position: { stageId, delivered: [] }, openCall: null, machine: { kind: "active" } }],
  ["own delivered state", "state", "run/state.json", { position: { stageId, delivered: ["reference_intake"] }, openCall: null, machine: { kind: "waiting_user" } }],
  ["original Auto-on", "control", "control.json", { schemaVersion: 1, auto: true, request: "none", updatedAt: atCapture, roundCap: 8, stopAfterStageId: null, modelId }],
  ["old created release", "identity", "task.json", { taskId, flowId: "synthetic", createdReleaseFingerprint: "c".repeat(64) }],
] as [string, string, string, Json][]) test(`independently intact raw snapshot refuses ${name}`, async t => {
  const f = await fixture(t), captureFile = f.proof.source[field].captureFile;
  await f.write(path.join(f.task, relative), value); await f.write(path.join(f.diagnostic, captureFile), value);
  f.proof.source[field] = { ...await f.pin(f.task, relative), captureFile };
  const manifest = { schemaVersion: "codex-first-request-inventory-v1", entries: await binding.inventoryCaptureTree(f.task) };
  for (const [key, file] of [["before", "source-before.json"], ["after", "source-after.json"], ["copyBefore", "copy-before.json"]]) { await f.write(path.join(f.diagnostic, file), manifest); f.proof.snapshot[key] = await f.pin(f.diagnostic, file); }
  await assert.rejects(f.replay(), { code: "CODEX_STAGE_BINDING_INVALID" });
});
test("legacy inherited prefix remains a linked new task, not own scientific delivery", async t => {
  const f = await fixture(t), value = { position: { stageId, delivered: [], inherited: ["evidence_synthesis"] }, openCall: null, machine: { kind: "waiting_user" } };
  await f.write(path.join(f.task, "run/state.json"), value); await f.write(path.join(f.diagnostic, "source-state.json"), value);
  f.proof.source.state = { ...await f.pin(f.task, "run/state.json"), captureFile: "source-state.json" }; f.proof.source.kind = "linked";
  const manifest = { schemaVersion: "codex-first-request-inventory-v1", entries: await binding.inventoryCaptureTree(f.task) };
  for (const [key, file] of [["before", "source-before.json"], ["after", "source-after.json"], ["copyBefore", "copy-before.json"]]) { await f.write(path.join(f.diagnostic, file), manifest); f.proof.snapshot[key] = await f.pin(f.diagnostic, file); }
  assert.equal((await f.replay()).source.kind, "linked");
});
const proofNegatives: [string, (f: Awaited<ReturnType<typeof fixture>>) => Promise<void> | void][] = [
  ["old capture schema", f => { f.proof.schemaVersion = "codex-first-capacity-v1"; }],
  ["wrong task", f => { f.proof.source.taskId = "lw-00000000-0000-4000-8000-000000000099"; }],
  ["wrong source instance", f => { f.proof.source.instance = f.diagnostic; }],
  ["wrong release", f => { f.proof.source.release = "d".repeat(64); }],
  ["wrong source state hash", f => { f.proof.source.state.sha256 = "d".repeat(64); }],
  ["source state stage", async f => { await f.write(path.join(f.task, "run/state.json"), { position: { stageId: "reference_intake" }, openCall: null }); }],
  ["public settings changed", async f => { await f.write(path.join(f.task, "control.json"), { roundCap: 0 }); }],
  ["wrong profile", f => { f.proof.settings.profile.sha256 = "d".repeat(64); }],
  ["wrong deadline", f => { f.proof.settings.deadlineMs = 1; }],
  ["arbitrary configuration file", f => { f.proof.settings.files[0].file = "data/arbitrary.json"; }],
  ["model-limit changed", async f => { await f.write(path.join(f.target, "app-data/lightweight/model-limits.json"), { wrong: true }); }],
  ["runtime changed", async f => { await f.write(path.join(f.target, "server/dist/lightweight/extra.js"), "export {};\n"); }],
  ["tool offering absent", f => { f.proof.capture.offeredTools = ["read_file"]; }],
  ["tool limits", f => { f.proof.capture.toolLimits.synthetic = 999; }],
  ["tool notes", f => { f.proof.capture.toolNotes.python = "Wrong interpreter statement."; }],
  ["carried source", f => { f.prepared.carry = { manifest: {} }; }],
  ["online receipt", f => { f.proof.guards.offlineBefore.listeners = [8791]; }],
  ["wrong ports", f => { f.proof.guards.offlineBefore.ports = [1, 2, 3]; }],
  ["model was called", f => { f.proof.modelCalled = true; }],
  ["tool was executed", f => { f.proof.toolsExecuted = 1; }],
  ["request source not original engine bytes", async f => { await f.write(path.join(f.diagnostic, "first.request.txt"), "(manuscript_draft)\npython\n"); f.proof.capture.request = await f.pin(f.diagnostic, "first.request.txt"); }],
];
for (const [name, change] of proofNegatives) test(`v2 capture refuses ${name}`, async t => { const f = await fixture(t); await change(f); await assert.rejects(f.replay()); });
test("first-call replay rejects post-qualification control settings and original request mutation", async t => {
  const f = await fixture(t), first = await f.first();
  const control = JSON.parse(await fs.readFile(path.join(f.task, "control.json"), "utf8")); control.roundCap += 1;
  await f.write(path.join(f.task, "control.json"), control);
  await assert.rejects(binding.replayCodexFirstCallBinding({ prepared: f.prepared, taskId, firstCall: { callId: actualCallId, stageId, timeoutMs: 5400000 }, stageVerification: first.stageVerification }), { code: "CODEX_STAGE_BINDING_CHANGED" });
});
for (const [name, relative, value] of [
  ["request bytes", `calls/${actualCallId}/request.md`, "Unrelated same-stage python text.\n"],
  ["input inventory", `calls/${actualCallId}/inputs.json`, { ...inputs(actualCallId), entries: [{ role: "anchor", path: "changed.md", sha256: "f".repeat(64), bytes: 1 }] }],
  ["model", `calls/${actualCallId}/meta.json`, { ...meta(actualCallId, atActual), model: { id: "wrong-model" } }],
  ["timer", `service/timers/${actualCallId}.json`, { timeoutMs: 1 }],
] as [string, string, string | Json][]) test(`first-call replay refuses actual ${name} mutation after verification`, async t => {
  const f = await fixture(t), verified = await f.first(); await f.write(path.join(f.task, relative), value);
  await assert.rejects(binding.replayCodexFirstCallBinding({ prepared: f.prepared, taskId, firstCall: { callId: actualCallId, stageId, timeoutMs: 5400000 }, stageVerification: verified.stageVerification }));
});
test("capture failed sentinel and mutated completion are not hidden by a valid-looking proof", async t => {
  const f = await fixture(t), ref = await f.persist(); await f.write(path.join(f.diagnostic, "capture-failed.json"), { failed: true });
  await assert.rejects(binding.replayCodexStageBinding({ prepared: f.prepared, captureProof: ref, requestFile: path.join(f.diagnostic, "first.request.txt"), stageId }));
  const other = await fixture(t), second = await other.persist(); await other.write(path.join(other.diagnostic, "capture-completed.json"), { schemaVersion: "old-v1" });
  await assert.rejects(binding.replayCodexStageBinding({ prepared: other.prepared, captureProof: second, requestFile: path.join(other.diagnostic, "first.request.txt"), stageId }));
});
for (const initiallyPresent of [false, true]) test(`actual reviewer settings ${initiallyPresent ? "null to same relay model" : "absent to present"} are byte-pinned despite unchanged request/model`, async t => {
  const f = await fixture(t), file = path.join(f.task, "service/run-config.json");
  if (initiallyPresent) {
    await f.write(file, { schemaVersion: 1, reviewerModelId: null });
    const inventory = { schemaVersion: "codex-first-request-inventory-v1", entries: await binding.inventoryCaptureTree(f.task) };
    for (const [key, relative] of [["before", "source-before.json"], ["after", "source-after.json"], ["copyBefore", "copy-before.json"]]) { await f.write(path.join(f.diagnostic, relative), inventory); f.proof.snapshot[key] = await f.pin(f.diagnostic, relative); }
  }
  const first = await f.first(); await f.write(file, { schemaVersion: 1, reviewerModelId: modelId });
  await assert.rejects(binding.replayCodexFirstCallBinding({ prepared: f.prepared, taskId, firstCall: { callId: actualCallId, stageId, timeoutMs: 5400000 }, stageVerification: first.stageVerification }));
});
test("old self-attesting stage/python text cannot be a new stage verification", async t => {
  const root = await tempDirectory(t);
  await assert.rejects(prepare.verifyCodexStageSelftest({ target: root, evidence: path.join(root, "old-probe.json"), stage: stageId, "request-source": path.join(root, "same.txt") }), { code: "INVALID_OPTION" });
});
for (const [name, options] of [
  ["unsupported capture schema", { authorChannel: "lightweight-codex-exec-channel-v1", codexStageBinding: "old-v1" }],
  ["Claude capture discriminator", { codexStageBinding: binding.CODEX_CAPTURE_SCHEMA }],
] as [string, Json][]) test(`init refuses ${name} before profile or writes`, async t => {
  const root = await tempDirectory(t), run = path.join(root, "new-run");
  await assert.rejects(harness.initRun(run, options), { code: "INVALID_OPTION" });
  assert.equal(await fs.stat(path.join(run, "run.json")).then(() => true, () => false), false);
  assert.deepEqual(await fs.readdir(run), [], "historical init behavior may reserve an empty directory but must not write a configuration");
});
test("preparation and reinit explicitly preserve the v2 configuration, never rewrite historical runs", async () => {
  const source = await fs.readFile(path.join(rootModule, "prepare-run.mjs"), "utf8");
  assert.ok(source.includes("codexStageBinding: CODEX_CAPTURE_SCHEMA"));
  assert.ok(source.includes("...(c.codexStageBinding ? { codexStageBinding: c.codexStageBinding } : {})"));
  const run = await fs.readFile(path.join(rootModule, "run.mjs"), "utf8");
  assert.match(run, /codexStageBinding: options\.codexStageBinding/);
  assert.match(run, /config\.codexStageBinding === undefined \|\| config\.authorChannel === CODEX_CHANNEL/);
});
