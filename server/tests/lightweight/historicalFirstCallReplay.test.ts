// Neutral temporary deployment only; never opens real research tasks or runs Python/model/API.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { tempDirectory } from "./helpers/taskFixture.js";
import { budgetStatus, NO_DECLARED_PRICES, readUsage } from "../../src/lightweight/budget.js";
import { defaultControl } from "../../src/lightweight/control.js";
import { FileRunStore } from "../../src/lightweight/store.js";
const binding = await import(pathToFileURL(path.join(import.meta.dirname, "../../../tools/lightweight/blind/codexStageBinding.mjs")).href);
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- malformed neutral DTOs intentionally test rejected evidence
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
// Flow 1.5.0 (F2): layout 1 (inputs.json without requestLayout, every request before 1.5.0) has the call line on line 5; layout 2
// (requestLayout 2) has it under the last section "## This request". Historical replays of either keep passing.
type Layout = 1 | 2;
const request = (callId: string, textSummary: Buffer | null = null, layout: Layout = 1) => {
  const ownPath = `calls/${callId}/records-summary.md`;
  if (layout === 2) return Buffer.from(`AutoPhysicist lightweight flow synthetic-1: stage 22 of 25, Manuscript Draft (${stageId})\n\nNext stage: Manuscript Review.\n\nTools: read_file and python.\n`
    + `Scientific text date 2026-10-04; historical identifier remains unchanged.\n\n## This request\n\nCall ${callId}.\n\nSupplementary rounds used in this stage: 0 of 8.\n`);
  return Buffer.from(`AutoPhysicist lightweight flow synthetic-1: stage 22 of 25, Manuscript Draft (${stageId})\n\nNext stage: Manuscript Review.\n\nCall ${callId}.\n\nTools: read_file and python.\n${textSummary ? `\n### Records summary of this task, generated locally for this request from the application's own records: ${ownPath} (text file, ${textSummary.length.toLocaleString("en-US")} bytes, 5 lines; complete)\n\n----- begin ${ownPath} -----\n${textSummary.toString()}----- end ${ownPath} -----\n\nA summary of them, generated for this request, is among the materials of this stage (${ownPath}).\n` : ""}Scientific text date 2026-10-04; historical identifier remains unchanged.\n`);
};
const inputs = (callId: string, textSummary: Buffer | null = null, layout: Layout = 1): Json => ({ schemaVersion: 1, callId, stageId, requestShape: "full", ...(layout === 2 ? { requestLayout: 2 } : {}),
  entries: textSummary ? [{ role: "records_summary", path: `calls/${callId}/records-summary.md`, delivery: "provided", level: 2, fileType: "text", bytes: textSummary.length, sha256: hash(textSummary) }] : [] });
async function fixture(t: test.TestContext, layout: Layout = 1) {
  const root = await tempDirectory(t), target = path.join(root, "new-instance"), diagnostic = path.join(root, "new-diagnostic"), blindRun = path.join(root, "new-blind");
  const taskRelativePath = `app-data/lightweight/tasks/${taskId}`, task = path.join(target, ...taskRelativePath.split("/"));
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
  await write(path.join(diagnostic, "first.request.txt"), request(capturedCallId, null, layout)); await write(path.join(diagnostic, `${base}/request.md`), request(capturedCallId, null, layout));
  const capturedBudget = budgetStatus({ control: defaultControl(atCreated), usage: await readUsage(new FileRunStore(task), NO_DECLARED_PRICES), stageId, releaseStages: [], at: atCapture });
  await write(path.join(diagnostic, `${base}/inputs.json`), { ...inputs(capturedCallId, null, layout), budget: capturedBudget }); await write(path.join(diagnostic, "captured-meta.json"), meta(capturedCallId, atCapture));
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
    await write(path.join(task, `calls/${actualCallId}/request.md`), request(actualCallId, null, layout)); await write(path.join(task, `calls/${actualCallId}/inputs.json`), { ...inputs(actualCallId, null, layout), budget: { ...capturedBudget, at: atActual } });
    await write(path.join(task, `calls/${actualCallId}/meta.json`), meta(actualCallId, atActual)); await write(path.join(task, `service/timers/${actualCallId}.json`), { timeoutMs: 5400000 });
    return binding.replayCodexFirstCallBinding({ prepared, taskId, firstCall: { callId: actualCallId, stageId, timeoutMs: 5400000 } });
  };
  return { root, target, diagnostic, task, blindRun, prepared, proof, proofFile, write, pin, persist, replay, first };
}


async function anchoredFixture(t: test.TestContext, layout: Layout = 1) {
  const f = await fixture(t, layout), original = await f.first();
  const firstCall = { callId: actualCallId, stageId, timeoutMs: 5400000, preparedAt: atActual, modelId, channel: "api", status: "sent" };
  const record = { schemaVersion: "lightweight-blind-verification-v1", kind: "first-call", task: taskId, target: f.target,
    passed: true, verifiedAt: "2026-10-05T01:01:01.000Z", checks: Object.fromEntries(["modelId","channel","sent","deadline","noProviderUnavailable",
      "everyCallBlindModel","executionInterpreterInInstance","codexFirstRequestBound"].map(k => [k, true])), first: firstCall, codexStageBinding: original };
  const file = path.join(f.blindRun, "deployment/verify-first-call-original.json"), raw = jsonBytes(record);
  await f.write(file, raw);
  const historicalBinding = { raw, reference: { file, sha256: hash(raw) }, chain: [{ seq: 5, sha256: "c".repeat(64), kind: "recovery",
    action: "codex_historical_first_binding_anchor", evidence: { "deployment/verify-first-call-original.json": hash(raw) } }] };
  const replay = () => binding.replayCodexFirstCallBinding({ prepared: f.prepared, taskId, firstCall, historicalBinding });
  return { ...f, record, original, firstCall, historicalBinding, historicalReplay: replay };
}
async function publicBudgetChange(f: Awaited<ReturnType<typeof anchoredFixture>>) {
  const control = JSON.parse(await fs.readFile(path.join(f.task, "control.json"), "utf8"));
  await f.write(path.join(f.task, "control.json"), { ...control, requestLimit: 40, stopAfterStageId: null });
  await f.write(path.join(f.task, "service/run-config.json"), { schemaVersion: 1, requestLimit: 40 });
}
test("initial first-call remains strict after public budget/run-config changes", async t => {
  const f = await anchoredFixture(t); await publicBudgetChange(f);
  await assert.rejects(binding.replayCodexFirstCallBinding({ prepared: f.prepared, taskId, firstCall: f.firstCall }));
});
for (const layout of [1, 2] as const) test(`anchored original first-call replays unchanged inputs despite later public allowance (request layout ${layout})`, async t => {
  const f = await anchoredFixture(t, layout); await publicBudgetChange(f);
  const before = await fs.readFile(f.historicalBinding.reference.file), result = await f.historicalReplay();
  assert.equal(result.passed, true); assert.equal(result.currentPublicSettingsQualified, false);
  assert.equal(result.replayScope, "historical-bound-first-call");
  assert.deepEqual(result.actual, f.original.actual); assert.deepEqual(result.request, f.original.request);
  assert.deepEqual(await fs.readFile(f.historicalBinding.reference.file), before);
  // Flow 1.5.0 (F2): the call line the replay normalized is where the recorded layout puts it.
  const header = result.actual.mechanicalDifferences.actual.find((item: Json) => item.kind === "current_call_header");
  assert.deepEqual(header, layout === 1 ? { kind: "current_call_header", line: 5, original: `Call ${actualCallId}.` }
    : { kind: "current_call_header", line: request(actualCallId, null, 2).toString().split("\n").indexOf(`Call ${actualCallId}.`) + 1, original: `Call ${actualCallId}.`, requestLayout: 2 });
});
test("F2 (flow 1.5.0): a layout-2 original first call does not replay once its recorded layout is removed, or its call line moved to line 5", async t => {
  for (const mutate of [
    async (f: Json) => { const file = path.join(f.task, `calls/${actualCallId}/inputs.json`), value = JSON.parse(await fs.readFile(file, "utf8")); delete value.requestLayout; await f.write(file, value); },
    async (f: Json) => { await f.write(path.join(f.task, `calls/${actualCallId}/request.md`), request(actualCallId, null, 1)); },
  ]) {
    const f = await anchoredFixture(t, 2); await publicBudgetChange(f); await mutate(f);
    await assert.rejects(f.historicalReplay());
  }
});
test("bare historical stage phase cannot bypass earliest-call proof with boolean or DTO", async t => {
  const f = await anchoredFixture(t); await publicBudgetChange(f);
  for (const historicalBinding of [null, true, f.historicalBinding]) await assert.rejects(binding.replayCodexStageBinding({
    prepared: f.prepared, captureProof: f.original.captureProof, requestFile: f.original.request.sourceFile, stageId,
    phase: "historical-first-call", firstCall: { ...f.firstCall, taskId }, historicalBinding }));
});
for (const [name, mutate] of [
  ["original verification bytes changed", async (f: Json) => { await f.write(f.historicalBinding.reference.file, { ...f.record, passed: false }); }],
  ["failed first verification, even if chain is retargeted", async (f: Json) => {
    const raw = jsonBytes({ ...f.record, passed: false }); await f.write(f.historicalBinding.reference.file, raw);
    f.historicalBinding.raw = raw; f.historicalBinding.reference.sha256 = hash(raw);
    f.historicalBinding.chain[0].evidence["deployment/verify-first-call-original.json"] = hash(raw);
  }],
  ["original request body changed", async (f: Json) => { await f.write(path.join(f.task, `calls/${actualCallId}/request.md`), request(actualCallId).toString() + "Changed neutral prose.\n"); }],
  ["original inputs changed", async (f: Json) => {
    const file = path.join(f.task, `calls/${actualCallId}/inputs.json`), value = JSON.parse(await fs.readFile(file, "utf8"));
    value.requestShape = "paths"; await f.write(file, value);
  }],
  ["original actual settings changed", async (f: Json) => {
    const file = path.join(f.task, `calls/${actualCallId}/meta.json`), value = JSON.parse(await fs.readFile(file, "utf8"));
    value.offeredTools = ["read_file"]; await f.write(file, value);
  }],
  ["deadline changed", async (f: Json) => { await f.write(path.join(f.task, `service/timers/${actualCallId}.json`), { timeoutMs: 60000 }); }],
  ["original source identity changed", async (f: Json) => {
    const file = path.join(f.task, "task.json"), value = JSON.parse(await fs.readFile(file, "utf8")); value.flowId = "different"; await f.write(file, value);
  }],
  ["producer runtime changed", async (f: Json) => { await f.write(path.join(f.target, "server/dist/lightweight/toolRequests.js"), "export {};\n"); }],
  ["deployment settings changed", async (f: Json) => { await f.write(path.join(f.target, "data/models.json"), { generic: "changed" }); }],
  ["stage qualification bytes changed", async (f: Json) => { await f.write(f.original.stageVerification.file, { passed: false }); }],
  ["anchor missing", async (f: Json) => { f.historicalBinding.chain = []; }],
  ["newfirst supplied", async (f: Json) => { f.firstCall.callId = capturedCallId; }],
  ["new earlier call", async (f: Json) => { await f.write(path.join(f.task, `calls/${capturedCallId}/meta.json`), meta(capturedCallId, atCapture)); }],
  ["original prepared timestamp changed", async (f: Json) => {
    const file = path.join(f.task, `calls/${actualCallId}/meta.json`), value = JSON.parse(await fs.readFile(file, "utf8")); value.preparedAt = "2026-10-05T01:01:00.001Z"; await f.write(file, value);
  }],
] as [string, (f: Json) => Promise<void>][]) for (const layout of [1, 2] as const) test(`historical replay still rejects ${name} (request layout ${layout})`, async t => {
  const f = await anchoredFixture(t, layout); await publicBudgetChange(f); await mutate(f); await assert.rejects(f.historicalReplay());
});
