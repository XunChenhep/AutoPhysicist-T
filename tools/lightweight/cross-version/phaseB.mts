// Cross-version test, phase B (M7: 0.2.0 -> 0.3.0; README.md in this directory): the NEW build (this working tree)
// opens the tasks phase A left (the previous commit), takes the exit of their pause and drives them to flow_complete.
// Run by run.mjs from <repo>/server: tsx phaseB.mts <repoRoot> <phaseA.json> <workRoot>. Engineering fixture only:
// synthetic text, no research, no model call, no network (the source tools get a transport that refuses).
// Checks: (a) task.json is never rewritten and only flowId is compared; (b) no identity pause; (c) every file of the old
// calls and deliveries is byte for byte as phase A left it (except the meta of the call resolved now), and the old file
// registry is kept as the prefix of run/files.jsonl; (d) old calls keep their version, new ones carry the current
// definition and its stage task text; a held old call is set aside as not sent (withheld) by exit adjust_budget and the first
// request is a new call of its stage composed by the new build, stating the adjusted budget (M12a part D, decision D15; before
// M12a it was sent as saved); a length-rejected call is recomposed with the
// old tool round, whose output (kept inside the record before M7) is given complete, or (an output file beside the record,
// from M7 on; M9 source-tools batch, run from a 0.3.0 commit) goes on the shrink ladder like any tool output: complete or
// listed by path; (e) deliveries keep their version;
// the old upload is a task source file (complete at level two of stage 03, by path from stage 04) that the real source
// tools list and read; (f) a copy with another created version continues, a copy with another flowId pauses as
// identity_mismatch and sends nothing. Stage numbers and the source-file checks are those of the 0.2.0 -> 0.3.0
// revision; a later revision adapts them (README.md). M10a part B (0.5.0): (g) the M9 shape (task M: Source 1-4 delivered by
// the old build, waiting at the stop boundary before idea_generation) continues under the new build through Research
// Contract: the old deliveries get a baseline checksum (not an edit), the Idea requests carry the new stage texts and the
// definition's level-two materials, and a linked run from the old deliveries is created and sends its first request.
// M10a review, batch 4: (g2) on a fresh copy of task M, a user edit of an old body (baseline, original, edit) and a redo of
// the old Literature Survey delivery, which the new build delivers again with its checksums.
// M11a part C (0.6.0): (h) the shape of the M10b task of run-02 (task N: stages 1-8 delivered, a call of Research Contract stopped
// in flight and taken up through retry_after_check, reading versions regenerated), copied into another tasks root, continues
// into Data-Need Check under the new build; its old calls, deliveries and reading versions stay byte for byte.
// M12a part D (0.7.0): (i) the shape of the M11b task of run-09 (task O: stages 1-16 delivered by a build with program execution,
// program runs in Derivation Execution and Derivation Review, control.json without the budget fields), copied into another tasks
// root, continues through Evidence Synthesis under the new build with runs in Program Data Preparation and Program Execution; its
// old calls, deliveries, execution records and reading versions stay byte for byte (no receipt or copy is written for an old
// run), Computation Review's level two has the new runs (not the old ones), Evidence Synthesis's level two has the Derivation Review
// body the old build delivered, and nothing pauses. Made only from a build with program execution (0.6.0 on). M287 part B (1.5.0): (h)
// reads each request's layout from its inputs.json (requestLayout 2: the call line under the last "## This request"), and (i) asserts
// Computation Review's level two as M282 made it (Program Execution, Programming Plan, the contracts), the new runs' receipts and
// scripts by path at level three, tagged with their runs.
// M13a part F (0.8.0): (j) the shape of the M12b task of run-10 (task Q: stages 1-21 delivered by a build that keeps execution receipts,
// program runs in Program Data Preparation, Program Execution and Computation Review), copied into another tasks root, continues through
// the Final Report to flow_complete under the new build (Manuscript Review with manuscript files, Journal-Fit Review without): its old
// calls, deliveries, execution records and reading versions stay byte for byte, the current manuscript is judged right and carried, the
// local part of the Final Report is generated (version 1, by an explicit syncLocalConclusion), the Final Report's body keeps its bytes, and
// nothing pauses. Made only from a build that keeps execution receipts (0.7.0 on).
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

type Json = Record<string, unknown>;
interface Machine { kind: string; cause?: string; exits?: string[] }
interface View { machine: Machine; position: { delivered: string[] } }
interface Engine {
  getState(): Promise<View>;
  advance(): Promise<{ rejection?: unknown; view: View }>;
  executeExit(exit: string, input?: Json): Promise<{ rejection?: { checkId?: string }; view: View }>;
  setStopBoundary(stageId: string | null): Promise<{ rejection?: unknown }>;
}
interface PhaseATask { root: string; taskId: string; delivered: string[]; calls: { callId: string }[]; openCall?: { callId: string; plan: { afterToolRound?: string } } | null; upload?: string; uploadSha256?: string }
interface PhaseA { label: string; definitionVersion: string; contentSha256: string; tasks: Record<string, PhaseATask> }
interface SentRequest { callId: string; stageId: string; requestText: string }
interface InventoryEntry { path: string; level: number; role: string; delivery: string }
interface CallRow { callId: string; stageId: string; old: boolean; status: unknown; definitionVersion: unknown; sentWith: unknown; hasStageText: boolean }

const [repoRoot, phaseAFile, workRoot] = process.argv.slice(2);
if (!repoRoot || !phaseAFile || !workRoot) throw new Error("usage: phaseB.mts <repoRoot> <phaseA.json> <workRoot>");
const mod = async (relative: string) => import(pathToFileURL(path.join(repoRoot, relative)).href);
const { LightweightEngine } = await mod("server/src/lightweight/engine.ts");
const { LIGHTWEIGHT_FLOW, LIGHTWEIGHT_FLOW_CONTENT_SHA256 } = await mod("server/src/generated/lightweightFlow.generated.ts");
const { constructedAnswer } = await mod("server/tests/lightweight/helpers/constructed.ts");
const { ScriptedTools, toolBlock } = await mod("server/tests/lightweight/helpers/scriptedTools.ts");
const { SourceTools } = await mod("server/src/lightweight/tools/sources.ts");
const { stageIndex, stageDirectory } = await mod("server/src/lightweight/stages.ts");
const { assertExecutionCorrespondence, assertInvariants, assertRequestRecords } = await mod("server/tests/lightweight/helpers/taskFixture.ts");
const { budgetValues } = await mod("server/src/lightweight/request.ts");

const phaseA = JSON.parse(await fs.readFile(phaseAFile, "utf8")) as PhaseA;
const NEW_TOOL_STAGES = new Set([9, 12, 19, 23]);
const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const readJson = async <T = Json>(root: string, relative: string): Promise<T> => JSON.parse(await fs.readFile(path.join(root, relative), "utf8")) as T;
const stageTexts = LIGHTWEIGHT_FLOW.stageTexts as Record<string, string>;
const refusingFetch = (async () => { throw new Error("cross-version fixture: no network"); }) as typeof fetch;
const escaped = (version: string) => version.replace(/\./g, "\\.");

async function snapshot(root: string, directory: string): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  const walk = async (relative: string) => {
    for (const entry of await fs.readdir(path.join(root, relative), { withFileTypes: true })) {
      const child = `${relative}/${entry.name}`;
      if (entry.isDirectory()) await walk(child);
      else files.set(child, sha(await fs.readFile(path.join(root, child))));
    }
  };
  await walk(directory);
  return files;
}

/** New-build provider: a tool round in stages 9, 12, 19 and 23 (and, for task S, list_files and read_file of the old upload in stage 3). */
function newProvider(extra: Map<number, unknown[]> = new Map()) {
  const requests: SentRequest[] = [];
  return {
    requests,
    async send(request: SentRequest) {
      requests.push(request);
      const number = stageIndex(request.stageId) + 1;
      const hasRound = request.requestText.includes("## Tool rounds of this stage");
      const toolsOffered = /\n- read_file: /.test(request.requestText);
      if (extra.has(number) && toolsOffered && !hasRound) return { text: toolBlock(extra.get(number)!), finishReason: "stop", usage: { inputTokens: 1, outputTokens: 1 } };
      if (NEW_TOOL_STAGES.has(number) && toolsOffered && !hasRound)
        return { text: toolBlock([{ tool: "read_file", path: "run/current-research.md" }]), finishReason: "stop", usage: { inputTokens: 1, outputTokens: 1 } };
      return constructedAnswer(request);
    },
  };
}

const report: { phaseA: string; phaseADefinition: string; phaseAContentSha256: string; newDefinition: string; newContentSha256: string; tasks: Record<string, unknown> } = {
  phaseA: phaseA.label, phaseADefinition: phaseA.definitionVersion, phaseAContentSha256: phaseA.contentSha256, newDefinition: LIGHTWEIGHT_FLOW.version, newContentSha256: LIGHTWEIGHT_FLOW_CONTENT_SHA256, tasks: {},
};
await fs.mkdir(workRoot, { recursive: true });
assert.notEqual(LIGHTWEIGHT_FLOW.version, phaseA.definitionVersion, "phase B runs a different definition version than phase A");

for (const [kind, task] of Object.entries(phaseA.tasks)) {
  if (kind === "m9Shape" || kind === "m10bShape" || kind === "run09Shape" || kind === "run10Shape") continue;
  const root = path.join(workRoot, task.taskId);
  await fs.rm(root, { recursive: true, force: true });
  await fs.cp(task.root, root, { recursive: true });
  const taskJson = await fs.readFile(path.join(root, "task.json"));
  const identity = JSON.parse(taskJson.toString("utf8")) as Json;
  const oldCalls = await snapshot(root, "calls");
  const oldStages = await snapshot(root, "stages");
  const oldCallIds = new Set(task.calls.map(call => call.callId));
  const oldRegistry = await fs.readFile(path.join(root, "run/files.jsonl")).catch(() => Buffer.alloc(0));
  const provider = kind === "sourceFiles" && task.upload ? newProvider(new Map([[3, [{ tool: "list_files", path: path.posix.dirname(task.upload) }, { tool: "read_file", path: task.upload }]]])) : newProvider();
  const tools = kind === "sourceFiles" ? new SourceTools({ cacheRoot: null, fetch: refusingFetch }) : new ScriptedTools();
  let engine: Engine = await LightweightEngine.open(root, { provider, tools });
  const opened = await engine.getState();
  assert.equal(opened.machine.kind, "technical_pause", `${kind}: phase A left a technical pause`);
  let result: { rejection?: unknown; view: View };
  const exit = opened.machine.cause === "hard_budget" ? "adjust_budget" : "retry";
  if (exit === "adjust_budget") result = await engine.executeExit("adjust_budget", { requestLimit: null });
  else { assert.equal(opened.machine.cause, "context_rejected"); assert.ok(opened.machine.exits?.includes("retry"), JSON.stringify(opened.machine.exits)); result = await engine.executeExit("retry"); }
  assert.equal(result.rejection, undefined, `${kind}: exit accepted`);
  for (let step = 0; step < 40 && result.view.machine.kind !== "flow_complete"; step++) {
    if (result.view.machine.kind === "technical_pause") throw new Error(`${kind}: unexpected pause ${JSON.stringify(result.view.machine)}`);
    engine = await LightweightEngine.open(root, { provider, tools });
    result = await engine.advance();
    assert.equal(result.rejection, undefined, `${kind}: advance accepted`);
  }
  assert.equal(result.view.machine.kind, "flow_complete", `${kind}: flow complete`);
  assert.equal(result.view.position.delivered.length, 25);

  // (a) identity: task.json is never rewritten; only flowId is compared.
  assert.deepEqual(await fs.readFile(path.join(root, "task.json")), taskJson, `${kind}: task.json unchanged`);
  assert.equal(identity.createdDefinitionVersion, phaseA.definitionVersion);
  // (b) no identity pause.
  const events = (await fs.readFile(path.join(root, "run/events.jsonl"), "utf8")).split("\n").filter(Boolean).map(line => JSON.parse(line) as Json);
  assert.ok(!events.some(event => event.kind === "technical_pause" && event.cause === "identity_mismatch"), `${kind}: no identity_mismatch`);
  // (c) every file of the old calls and old deliveries is byte for byte as phase A left it, except the meta of the call resolved now.
  const heldCall = task.openCall?.callId ?? null;
  for (const [file, digest] of oldCalls) {
    if (heldCall && file === `calls/${heldCall}/meta.json`) continue;
    assert.equal(sha(await fs.readFile(path.join(root, file))), digest, `${kind}: ${file} unchanged`);
  }
  for (const [file, digest] of oldStages) assert.equal(sha(await fs.readFile(path.join(root, file))), digest, `${kind}: ${file} unchanged`);
  // The old file registry is kept as its prefix: new lines are appended, none is rewritten.
  const registryNow = await fs.readFile(path.join(root, "run/files.jsonl")).catch(() => Buffer.alloc(0));
  assert.deepEqual(registryNow.subarray(0, oldRegistry.length), oldRegistry, `${kind}: run/files.jsonl of the old build kept as written`);
  // (d) calls: old ones keep their version; new ones carry the current definition and the stage task text.
  const callIds = (await fs.readdir(path.join(root, "calls"))).filter(name => name.startsWith("call-"));
  const rows: CallRow[] = [];
  for (const callId of callIds) {
    const meta = await readJson(root, `calls/${callId}/meta.json`);
    const request = await fs.readFile(path.join(root, `calls/${callId}/request.md`), "utf8");
    const old = oldCallIds.has(callId);
    const stageId = String(meta.stageId);
    const hasStageText = request.includes(stageTexts[stageId].trimEnd());
    rows.push({ callId, stageId, old, status: meta.status, definitionVersion: meta.definitionVersion, sentWith: (meta.sentWith as Json | undefined)?.definitionVersion ?? null, hasStageText });
    if (old) assert.equal(meta.definitionVersion, phaseA.definitionVersion, `${kind}: old call ${callId} keeps its version`);
    else {
      assert.equal(meta.definitionVersion, LIGHTWEIGHT_FLOW.version, `${kind}: new call ${callId} is composed by ${LIGHTWEIGHT_FLOW.version}`);
      assert.equal(meta.definitionContentSha256, LIGHTWEIGHT_FLOW_CONTENT_SHA256);
      assert.ok(hasStageText, `${kind}: new call ${callId} carries its stage task text`);
      assert.match(request, new RegExp(`^AutoPhysicist lightweight flow ${escaped(LIGHTWEIGHT_FLOW.version)}:`));
    }
  }
  const checks: Json = {};
  if (exit === "adjust_budget" && !oldCallIds.has(heldCall!)) {
    // M13a part F (a run from a 0.7.0 commit): a build of 0.7.0 on judges the hard budget before it prepares a call (M12a part B1, decisions
    // D10-D17: "No request was prepared"), so phase A leaves the open call without any file. Exit adjust_budget lets the new build prepare
    // that call and send it as the stage's first request, stating the adjusted budget; nothing is set aside.
    const first = provider.requests[0];
    assert.equal(first.callId, heldCall, "the open call the old build never prepared is the first request of phase B");
    const firstMeta = await readJson(root, `calls/${first.callId}/meta.json`);
    assert.equal(firstMeta.definitionVersion, LIGHTWEIGHT_FLOW.version, "prepared and composed by the new build");
    assert.equal(firstMeta.notSent, undefined, "and sent");
    assert.match(first.requestText, new RegExp(`^AutoPhysicist lightweight flow ${escaped(LIGHTWEIGHT_FLOW.version)}:`));
    const firstInputs = await readJson<{ budget?: { requests: { limit: number | null } } }>(root, `calls/${first.callId}/inputs.json`);
    assert.equal(firstInputs.budget?.requests.limit, null, "the budget it states is the adjusted one (no request budget)");
    assert.ok(first.requestText.includes(budgetValues(firstInputs.budget).remainingBudget), "and the request says so");
    checks.heldCall = { callId: heldCall, preparedInPhaseA: false, firstRequest: first.callId, firstRequestVersion: firstMeta.definitionVersion, firstRequestBudget: budgetValues(firstInputs.budget).remainingBudget };
  } else if (exit === "adjust_budget") {
    // M12a part D (decision D15): a call prepared and never sent when the hard budget was reached states the budget of its preparation;
    // exit adjust_budget sets it aside as withheld (not sent, not counted) and the stage continues with a new call composed by the new
    // build, which states the adjusted budget. The held call keeps its version and is never sent; its request.md stays as written.
    const meta = await readJson(root, `calls/${heldCall}/meta.json`);
    assert.equal(meta.definitionVersion, phaseA.definitionVersion, "the held call was composed by the old build");
    assert.deepEqual([meta.status, meta.notSent, (meta.confirmedFailure as Json | undefined)?.kind, meta.sentWith], ["no_response_confirmed", true, "withheld", undefined],
      "the held call is set aside as not sent (withheld), never sent by the new build");
    assert.ok(!provider.requests.some(request => request.callId === heldCall), "the held call is never sent");
    const first = provider.requests[0];
    const firstMeta = await readJson(root, `calls/${first.callId}/meta.json`);
    assert.equal(first.stageId, meta.stageId, "the first request of phase B is a new call of the held call's stage");
    assert.equal(firstMeta.definitionVersion, LIGHTWEIGHT_FLOW.version, "composed by the new build");
    assert.match(first.requestText, new RegExp(`^AutoPhysicist lightweight flow ${escaped(LIGHTWEIGHT_FLOW.version)}:`));
    const firstInputs = await readJson<{ budget?: { requests: { limit: number | null } } }>(root, `calls/${first.callId}/inputs.json`);
    assert.equal(firstInputs.budget?.requests.limit, null, "the budget it states is the adjusted one (no request budget)");
    assert.ok(first.requestText.includes(budgetValues(firstInputs.budget).remainingBudget), "and the request says so");
    const activity = (await fs.readFile(path.join(root, "run/activity.jsonl"), "utf8")).split("\n").filter(Boolean).map(line => JSON.parse(line) as Json);
    assert.ok(activity.some(entry => entry.kind === "budget_adjusted" && String(entry.detail).includes(heldCall!)), "the activity records the call set aside");
    checks.heldCall = { callId: heldCall, definitionVersion: meta.definitionVersion, status: meta.status, notSent: meta.notSent, firstRequest: first.callId, firstRequestVersion: firstMeta.definitionVersion,
      firstRequestBudget: budgetValues(firstInputs.budget).remainingBudget };
  } else {
    // The retry of a length-rejected call composes a new request of the same stage with the current definition; it carries the tool
    // round the old build executed, whose operation output is kept inside its record (before M7) and is given complete from there.
    const first = provider.requests[0];
    const meta = await readJson(root, `calls/${first.callId}/meta.json`);
    const inputs = await readJson<{ requestShape: string; entries: InventoryEntry[] }>(root, `calls/${first.callId}/inputs.json`);
    const oldRound = task.openCall?.plan.afterToolRound;
    assert.equal(first.stageId, "data_need_check");
    assert.equal(meta.definitionVersion, LIGHTWEIGHT_FLOW.version);
    assert.ok(first.requestText.includes("## Tool rounds of this stage") && first.requestText.includes(`answer of call ${oldRound}`), "the new build carries the tool round the old build executed");
    assert.ok(inputs.entries.some(entry => entry.role === "tool_round" && entry.path === `calls/${oldRound}/tool-round.json`), "the old tool round is inventoried");
    const oldOp = await readJson<{ result: { output?: string; outputPath?: string } }>(root, `calls/${oldRound}/ops/01.json`);
    // A build before M7 (0.2.0) kept the output inside the operation record; from M7 (0.3.0) on it is a file beside the record
    // (M9 source-tools batch: the check reads the record as the build that wrote it, so it also runs from a 0.3.0 commit).
    const inRecord = typeof oldOp.result.output === "string";
    if (inRecord) assert.equal(oldOp.result.outputPath, undefined, "the operation record of the old build holds its output");
    else assert.match(oldOp.result.outputPath ?? "", new RegExp(`^calls/${oldRound}/ops/01\\.output\\.txt$`), "the old build keeps the output beside the record");
    const oldOutput = inRecord ? oldOp.result.output! : await fs.readFile(path.join(root, oldOp.result.outputPath!), "utf8");
    // An output inside the record is given complete; an output file is on the shrink ladder like any tool output of the new
    // build: complete, or by path at the shape the retry of a length rejection chose (listed, and read_file reads it).
    const outputEntry = inRecord ? null : inputs.entries.find(entry => entry.role === "tool_output" && entry.path === oldOp.result.outputPath);
    if (inRecord || outputEntry?.delivery === "provided") assert.ok(first.requestText.includes(oldOutput.trimEnd()), "and that output is given complete (records are read by the version that wrote them)");
    else {
      assert.equal(outputEntry?.delivery, "path_only", `the old output file is inventoried (${JSON.stringify(outputEntry)})`);
      assert.ok(first.requestText.includes(oldOp.result.outputPath!), "and listed by its path");
    }
    checks.recomposed = { callId: first.callId, requestShape: inputs.requestShape, oldToolRound: oldRound, oldOutputInRecord: inRecord, oldOutputDelivery: inRecord ? "in_record" : outputEntry!.delivery };
  }
  if (kind === "sourceFiles" && task.upload) {
    // The upload registered by the old build is a task source file: complete at level two of stage 03, by path from stage 04.
    const ledgerCandidates = rows.filter(row => !row.old && row.stageId === "source_formula_ledger");
    const withRound = await Promise.all(ledgerCandidates.map(async row => ({ row, round: await fs.access(path.join(root, `calls/${row.callId}/tool-round.json`)).then(() => true, () => false) })));
    const ledger = withRound.find(item => item.round)!.row;
    const ledgerInputs = await readJson<{ entries: InventoryEntry[] }>(root, `calls/${ledger.callId}/inputs.json`);
    const entry = ledgerInputs.entries.find(item => item.path === task.upload);
    assert.ok(entry, "the old upload is in the stage 03 inventory");
    assert.deepEqual([entry.level, entry.role], [2, "user_file"]);
    assert.notEqual(entry.delivery, "path_only");
    assert.ok((await fs.readFile(path.join(root, `calls/${ledger.callId}/request.md`), "utf8")).includes("Cross-version fixture source: $E = mc^2$ (not research)."), "given complete");
    const survey = rows.find(row => !row.old && row.stageId === "literature_survey")!;
    const surveyEntry = (await readJson<{ entries: InventoryEntry[] }>(root, `calls/${survey.callId}/inputs.json`)).entries.find(item => item.path === task.upload)!;
    assert.deepEqual([surveyEntry.level, surveyEntry.delivery], [3, "path_only"]);
    // The real source tools list and read the old upload; the reading record names its range and sha256.
    const op2 = await readJson<{ result: { outcome: string; outputPath?: string } }>(root, `calls/${ledger.callId}/ops/02.json`);
    assert.equal(op2.result.outcome, "completed", JSON.stringify(op2.result));
    assert.match(op2.result.outputPath ?? "", /^calls\/call-[^/]+\/ops\/02\.output\.txt$/, "the new build keeps the output beside the record");
    const reading = (await fs.readFile(path.join(root, "run/reading.jsonl"), "utf8")).trim().split("\n").map(line => JSON.parse(line) as { path: string; sha256: string });
    // The first reading is the old upload (stage 03); the later ones are the research note read in the tool rounds of stages 9, 12, 19 and 23.
    assert.deepEqual([reading[0].path, reading[0].sha256], [task.upload, task.uploadSha256]);
    assert.deepEqual(reading.slice(1).map(line => line.path), Array(4).fill("run/current-research.md"));
    checks.sourceFiles = { upload: task.upload, ledgerLevel: entry.level, ledgerDelivery: entry.delivery, surveyDelivery: surveyEntry.delivery, readOutcome: op2.result.outcome, toolRoundCall: ledger.callId };
  }
  // (e) deliveries: phase A deliveries keep their version; the rest are the current definition's.
  const deliveries: Record<string, string> = {};
  for (const stageId of result.view.position.delivered) deliveries[stageId] = String((await readJson(root, `${stageDirectory(stageId)}/delivery.json`)).definitionVersion);
  for (const stageId of task.delivered) assert.equal(deliveries[stageId], phaseA.definitionVersion, `${kind}: ${stageId} delivered under the old build`);
  for (const [stageId, version] of Object.entries(deliveries)) if (!task.delivered.includes(stageId)) assert.equal(version, LIGHTWEIGHT_FLOW.version, `${kind}: ${stageId} delivered under the new build`);
  await assertInvariants(root);
  await assertRequestRecords(root, provider.requests);
  report.tasks[kind] = {
    taskId: task.taskId, pauseAtOpen: opened.machine.cause, exit,
    oldCalls: rows.filter(row => row.old).length, newCalls: rows.filter(row => !row.old).length, requestsSentInPhaseB: provider.requests.length,
    deliveredOld: task.delivered.length, deliveredNew: 25 - task.delivered.length, deliveries, checks,
    oldCallVersions: [...new Set(rows.filter(row => row.old).map(row => row.definitionVersion))], newCallVersions: [...new Set(rows.filter(row => !row.old).map(row => row.definitionVersion))],
  };
}

// (f) identity compares flowId only: a copy with another created version and fingerprint continues; a copy with another flowId pauses as identity_mismatch and sends nothing.
{
  const source = phaseA.tasks.prepared;
  const variants: [string, (identity: Json) => Json][] = [
    ["created-version-changed", identity => ({ ...identity, createdDefinitionVersion: "9.9.9", createdReleaseFingerprint: "f".repeat(64) })],
    ["flow-id-changed", identity => ({ ...identity, flowId: "another-flow" })],
  ];
  for (const [variant, change] of variants) {
    const root = path.join(workRoot, variant, source.taskId);
    await fs.rm(path.dirname(root), { recursive: true, force: true });
    await fs.mkdir(path.dirname(root), { recursive: true });
    await fs.cp(source.root, root, { recursive: true });
    const identity = await readJson(root, "task.json");
    await fs.writeFile(path.join(root, "task.json"), JSON.stringify(change(identity), null, 2));
    const provider = newProvider();
    const engine: Engine = await LightweightEngine.open(root, { provider, tools: new ScriptedTools() });
    const exit = await engine.executeExit("adjust_budget", { requestLimit: null });
    const view = exit.view;
    report.tasks[variant] = { machine: view.machine.kind, cause: view.machine.cause ?? null, requestsSent: provider.requests.length, delivered: view.position?.delivered?.length ?? null, rejection: exit.rejection?.checkId ?? null };
    if (variant === "flow-id-changed") {
      const state = await engine.getState();
      assert.equal(state.machine.kind, "technical_pause");
      assert.equal(state.machine.cause, "identity_mismatch");
      assert.equal(provider.requests.length, 0, "nothing is sent under another flowId");
    } else {
      // Versions are not compared: the stage continues (M12a part D, decision D15: the held call is set aside and a new call of the
      // stage, composed by the new build, is sent).
      assert.equal(provider.requests.length, 1, "one request: versions are not compared");
      // M13a part F: a held call the old build prepared is set aside, not sent; one it never prepared (0.7.0 on) is the request sent.
      const preparedInPhaseA = source.calls.some(call => call.callId === source.openCall?.callId);
      if (preparedInPhaseA) assert.notEqual(provider.requests[0].callId, source.openCall?.callId, "the held call is set aside, not sent");
      else assert.equal(provider.requests[0].callId, source.openCall?.callId, "the open call the old build never prepared is the request sent");
      assert.equal(view.position.delivered.length, 10);
    }
  }
}

// (g) The M9 shape (M10a part B): Source 1-4 delivered by the old build, waiting at the stop boundary before idea_generation.
if (phaseA.tasks.m9Shape) {
  const { createLinkedRun } = await mod("server/src/lightweight/linkedRun.ts");
  const task = phaseA.tasks.m9Shape;
  const root = path.join(workRoot, task.taskId);
  await fs.rm(root, { recursive: true, force: true });
  await fs.cp(task.root, root, { recursive: true });
  const taskJson = await fs.readFile(path.join(root, "task.json"));
  const oldCalls = await snapshot(root, "calls");
  const oldStages = await snapshot(root, "stages");
  const provider = newProvider();
  let engine: Engine = await LightweightEngine.open(root, { provider, tools: new ScriptedTools() });
  const opened = await engine.getState();
  assert.deepEqual([opened.machine.kind, (opened.machine as { reason?: string }).reason, opened.position.delivered.length], ["waiting_user", "stop_boundary", 4], "task M waits at the stop boundary after literature_survey");
  assert.equal((await engine.setStopBoundary("research_target_contract")).rejection, undefined);
  for (let step = 0; step < 12 && !(await engine.getState()).position.delivered.includes("research_target_contract"); step++) {
    engine = await LightweightEngine.open(root, { provider, tools: new ScriptedTools() });
    assert.equal((await engine.advance()).rejection, undefined, "task M: advance accepted");
  }
  const after = await engine.getState();
  assert.deepEqual([after.machine.kind, (after.machine as { reason?: string }).reason, after.position.delivered.length], ["waiting_user", "stop_boundary", 8], "task M stops after Research Contract");
  assert.deepEqual(await fs.readFile(path.join(root, "task.json")), taskJson, "task M: task.json unchanged");
  for (const [file, digest] of [...oldCalls, ...oldStages]) assert.equal(sha(await fs.readFile(path.join(root, file))), digest, `task M: ${file} unchanged`);
  const idea = provider.requests.filter(request => ["idea_generation", "novelty_context_check", "idea_confirmation", "research_target_contract"].includes(request.stageId));
  assert.deepEqual(idea.map(request => request.stageId), ["idea_generation", "novelty_context_check", "idea_confirmation", "research_target_contract"], "one request per Idea stage");
  for (const request of idea) {
    assert.ok(request.requestText.includes(stageTexts[request.stageId].trimEnd()), `task M: ${request.stageId} carries the new stage text`);
    assert.ok(request.requestText.includes("## Increment and result position"), `task M: ${request.stageId} carries the increment block`);
    const meta = await readJson(root, `calls/${request.callId}/meta.json`);
    assert.equal(meta.definitionVersion, LIGHTWEIGHT_FLOW.version);
  }
  const firstInputs = await readJson<{ entries: InventoryEntry[] }>(root, `calls/${idea[0].callId}/inputs.json`);
  for (const stageId of ["literature_survey", "source_resolution_digest"]) {
    const entry = firstInputs.entries.find(item => item.path === `${stageDirectory(stageId)}/body.md`);
    assert.deepEqual([entry?.level, entry?.delivery], [2, "provided"], `task M: the ${stageId} body at level two of idea_generation (delivered by the old build)`);
  }
  const edits = (await fs.readFile(path.join(root, "run/edits.jsonl"), "utf8").catch(() => "")).split("\n").filter(Boolean).map(line => JSON.parse(line) as { kind: string; path: string });
  // A build before 0.5.0 recorded no fileSha256 with a delivery: its deliveries get a baseline checksum at the first request. From
  // 0.5.0 on (M11a part C: a run from a 0.5.0 commit) the delivery records carry their checksums and need no baseline.
  const checksumsRecorded = (await readJson(root, `${stageDirectory("literature_survey")}/delivery.json`)).fileSha256 !== undefined;
  if (checksumsRecorded) assert.equal(edits.filter(line => line.kind === "baseline").length, 0, "task M: deliveries with their checksums need no baseline");
  else assert.ok(edits.filter(line => line.kind === "baseline").length >= 4, "task M: the old deliveries (no fileSha256) get a baseline checksum at the first request");
  assert.ok(!edits.some(line => line.kind === "external_edit"), "task M: nothing is taken for an edit outside the application");
  const events = (await fs.readFile(path.join(root, "run/events.jsonl"), "utf8").catch(() => "")).split("\n").filter(Boolean).map(line => JSON.parse(line) as Json);
  assert.ok(!events.some(event => event.kind === "external_edit" || event.kind === "technical_pause"), "task M: no external edit, no pause");
  const deliveries: Record<string, string> = {};
  for (const stageId of after.position.delivered) deliveries[stageId] = String((await readJson(root, `${stageDirectory(stageId)}/delivery.json`)).definitionVersion);
  for (const stageId of task.delivered) assert.equal(deliveries[stageId], phaseA.definitionVersion);
  await assertInvariants(root);
  await assertRequestRecords(root, provider.requests);
  // A linked run from the old build's deliveries (no fileSha256 recorded): created, no verification limit, its first request sent.
  const linkedRoot = path.join(workRoot, "linked");
  await fs.mkdir(linkedRoot, { recursive: true });
  const linked = await createLinkedRun(root, { boundaryStageId: "literature_survey" }, { tasksRoot: linkedRoot });
  assert.ok(!("problems" in linked), JSON.stringify(linked));
  const inheritance = await readJson<{ limits: { kind: string }[]; inheritedStages: { definitionVersion: string }[] }>(path.join(linkedRoot, linked.taskId), "inherited/inheritance.json");
  assert.ok(!inheritance.limits.some(limit => ["sha_mismatch", "broken_chain", "missing_file"].includes(limit.kind)), JSON.stringify(inheritance.limits));
  assert.deepEqual([...new Set(inheritance.inheritedStages.map(stage => stage.definitionVersion))], [phaseA.definitionVersion]);
  const linkedProvider = newProvider();
  const linkedEngine: Engine = await LightweightEngine.open(path.join(linkedRoot, linked.taskId), { provider: linkedProvider, tools: new ScriptedTools() });
  assert.equal((await linkedEngine.advance()).rejection, undefined);
  assert.equal(linkedProvider.requests[0].stageId, "idea_generation");
  assert.match(linkedProvider.requests[0].requestText, /^## Inheritance list \(inherited\/INHERITANCE\.md\)$/m);
  report.tasks.m9Shape = { taskId: task.taskId, atOpen: "stop_boundary before idea_generation", deliveredOld: task.delivered.length, deliveredNew: after.position.delivered.length - task.delivered.length,
    baselines: edits.filter(line => line.kind === "baseline").length, ideaRequests: idea.length, deliveries,
    linkedRun: { taskId: linked.taskId, limits: inheritance.limits.map(limit => limit.kind), firstRequestStage: linkedProvider.requests[0].stageId } };

  // (g2) M10a review, batch 4 (finding idx 26): the other M10b path at the same point. On a fresh copy of task M as phase A
  // left it (idea_generation has sent nothing), the user edits the body of Literature Survey delivered by the old build
  // (no fileSha256: baseline, then the replaced bytes kept as original, then the edit) and redoes that stage (its delivery
  // record without fileSha256, rounds.json without redone); the new build delivers it again, with its checksums.
  interface EditingEngine extends Engine {
    editFile(input: { path: string; content: string }): Promise<{ rejection?: unknown; edit?: { kind: string } }>;
    redoStage(stageId: string): Promise<{ rejection?: { value?: string }; redo?: { status: string; detail: string } }>;
  }
  const copy = path.join(workRoot, "m9Shape-edit-redo", task.taskId);
  await fs.rm(path.dirname(copy), { recursive: true, force: true });
  await fs.mkdir(path.dirname(copy), { recursive: true });
  await fs.cp(task.root, copy, { recursive: true });
  const survey = "literature_survey";
  const surveyDir = stageDirectory(survey) as string;
  const surveyBody = `${surveyDir}/body.md`;
  const oldSurvey = await snapshot(copy, surveyDir);
  const earlierStages = new Map<string, string>();
  for (const stageId of task.delivered.filter(stageId => stageId !== survey)) for (const [file, digest] of await snapshot(copy, stageDirectory(stageId))) earlierStages.set(file, digest);
  // Before 0.5.0 the old build recorded no fileSha256 (the chain begins with a baseline); from 0.5.0 on it did (M11a part C).
  const oldChecksums = (await readJson(copy, `${surveyDir}/delivery.json`)).fileSha256 !== undefined;
  assert.equal(oldChecksums, !["0.2.0", "0.3.0", "0.4.0"].includes(phaseA.definitionVersion), "(g2): fileSha256 is recorded from 0.5.0 on");
  assert.equal(((await readJson(copy, "run/rounds.json")).byStage as Record<string, Json | undefined>)[survey]?.redone, undefined, "(g2): rounds.json has no redone list");
  const oldBody = await fs.readFile(path.join(copy, surveyBody));
  const editProvider = newProvider();
  const editing: EditingEngine = await LightweightEngine.open(copy, { provider: editProvider, tools: new ScriptedTools() });
  const edited = await editing.editFile({ path: surveyBody, content: "Edited by the user under the new build.\n" });
  assert.deepEqual([edited.rejection, edited.edit?.kind], [undefined, "saved"], "(g2): the edit of an old body is saved");
  const chain = (await fs.readFile(path.join(copy, "run/edits.jsonl"), "utf8")).split("\n").filter(Boolean).map(line => JSON.parse(line) as { kind: string; path: string; versionPath: string | null })
    .filter(line => line.path === surveyBody);
  assert.deepEqual(chain.map(line => line.kind), oldChecksums ? ["original", "edit"] : ["baseline", "original", "edit"], "(g2): the old body's chain");
  assert.deepEqual(await fs.readFile(path.join(copy, chain.find(line => line.kind === "original")!.versionPath!)), oldBody, "(g2): the bytes the edit replaced are kept");
  const redo = await editing.redoStage(survey);
  assert.equal(redo.rejection, undefined, redo.rejection?.value);
  assert.equal(redo.redo?.status, "completed", redo.redo?.detail);
  const intent = await readJson<{ historyDirectory: string; researchNote: { restoreFrom: string; restoreSha256: string } }>(copy, "run/redo-intent.json");
  assert.equal(sha(await fs.readFile(path.join(copy, "run/current-research.md"))), intent.researchNote.restoreSha256, "(g2): the research note is the version before the old delivery");
  assert.equal(await fs.readFile(path.join(copy, `${intent.historyDirectory}/${surveyBody}`), "utf8"), "Edited by the user under the new build.\n", "(g2): the edited delivery is kept as history");
  for (const [file, digest] of oldSurvey) if (!file.startsWith(`${surveyDir}/versions/`) && file !== surveyBody)
    assert.equal(sha(await fs.readFile(path.join(copy, `${intent.historyDirectory}/${file}`))), digest, `(g2): ${file} kept as history byte for byte`);
  for (let step = 0; step < 4 && !(await editing.getState()).position.delivered.includes(survey); step++) assert.equal((await editing.advance()).rejection, undefined, "(g2): advance accepted");
  const again = await editing.getState();
  assert.deepEqual([again.machine.kind, (again.machine as { reason?: string }).reason, again.position.delivered.length], ["waiting_user", "stop_boundary", 4], "(g2): delivered again at the stop boundary");
  assert.deepEqual(editProvider.requests.map(request => request.stageId), [survey], "(g2): one request, the stage again");
  const redelivered = await readJson(copy, `${surveyDir}/delivery.json`);
  assert.equal(redelivered.definitionVersion, LIGHTWEIGHT_FLOW.version);
  assert.ok((redelivered.fileSha256 as Record<string, string> | undefined)?.[surveyBody], "(g2): the delivery made now records its checksums");
  assert.equal((((await readJson(copy, "run/rounds.json")).byStage as Record<string, Json>)[survey].redone as unknown[]).length, 1, "(g2): the earlier rounds are kept as redone");
  for (const [file, digest] of earlierStages) assert.equal(sha(await fs.readFile(path.join(copy, file))), digest, `(g2): ${file} unchanged`);
  const editLines = (await fs.readFile(path.join(copy, "run/edits.jsonl"), "utf8")).split("\n").filter(Boolean).map(line => JSON.parse(line) as { kind: string });
  assert.ok(!editLines.some(line => line.kind === "external_edit"), "(g2): nothing is taken for an edit outside the application");
  const editEvents = (await fs.readFile(path.join(copy, "run/events.jsonl"), "utf8").catch(() => "")).split("\n").filter(Boolean).map(line => JSON.parse(line) as Json);
  assert.ok(!editEvents.some(event => event.kind === "external_edit" || event.kind === "technical_pause"), "(g2): no external edit, no pause");
  await assertInvariants(copy);
  await assertRequestRecords(copy, editProvider.requests);
  report.tasks.m9ShapeEditRedo = { taskId: task.taskId, editChain: chain.map(line => line.kind), redo: redo.redo?.status, restoreFrom: intent.researchNote.restoreFrom,
    historyDirectory: intent.historyDirectory, requests: editProvider.requests.map(request => request.stageId), redeliveredVersion: redelivered.definitionVersion };
}

// (h) M11a part C (definition 0.6.0): the shape of the M10b task of run-02 (task N of phase A), copied into another tasks root as a
// carry does, continues under the new build into Data-Need Check: it opens waiting at the stop boundary after Research Contract;
// the call stopped in flight keeps its status sent_after_stop and its resolution retry_after_check and is never sent again; every
// file of the old calls, deliveries and reading versions (those of stages 2-4 regenerated) stays byte for byte; the requests of
// Data-Need Check are composed by the new build (its stage text, the next stage named, the anchor research note, the Research
// Contract body at level two); nothing pauses and nothing is taken for an edit outside the application.
if (phaseA.tasks.m10bShape) {
  const task = phaseA.tasks.m10bShape as PhaseATask & { closedCall: string; presentations: Record<string, number> };
  const root = path.join(workRoot, "carried-instance", "tasks", task.taskId);
  await fs.rm(path.dirname(path.dirname(root)), { recursive: true, force: true });
  await fs.mkdir(path.dirname(root), { recursive: true });
  await fs.cp(task.root, root, { recursive: true });
  const taskJson = await fs.readFile(path.join(root, "task.json"));
  const oldFiles = new Map([...await snapshot(root, "calls"), ...await snapshot(root, "stages"), ...await snapshot(root, "presentations")]);
  assert.ok([...oldFiles.keys()].some(file => file.startsWith("presentations/")), "N: phase A left reading versions");
  for (const stageId of ["source_resolution_digest", "source_formula_ledger", "literature_survey"]) assert.equal(task.presentations[stageId], 2, `N: ${stageId} was regenerated once`);
  const closedBefore = await readJson(root, `calls/${task.closedCall}/meta.json`);
  assert.equal(closedBefore.status, "sent_after_stop");
  assert.equal((closedBefore.resolution as Json | undefined)?.exit, "retry_after_check");
  const provider = newProvider();
  let engine: Engine = await LightweightEngine.open(root, { provider, tools: new ScriptedTools() });
  const opened = await engine.getState() as View & { position: { delivered: string[]; stageId?: string } };
  assert.deepEqual([opened.machine.kind, (opened.machine as { reason?: string }).reason, opened.position.delivered.length, opened.position.stageId], ["waiting_user", "stop_boundary", 8, "data_need_check"],
    "N waits at the stop boundary after Research Contract");
  assert.equal((await engine.setStopBoundary("data_need_check")).rejection, undefined);
  for (let step = 0; step < 6 && !(await engine.getState()).position.delivered.includes("data_need_check"); step++) {
    engine = await LightweightEngine.open(root, { provider, tools: new ScriptedTools() });
    assert.equal((await engine.advance()).rejection, undefined, "N: advance accepted");
  }
  const after = await engine.getState();
  assert.deepEqual([after.machine.kind, (after.machine as { reason?: string }).reason, after.position.delivered.length], ["waiting_user", "stop_boundary", 9], "N: Data-Need Check delivered under the new build");
  assert.deepEqual(await fs.readFile(path.join(root, "task.json")), taskJson, "N: task.json unchanged");
  for (const [file, digest] of oldFiles) assert.equal(sha(await fs.readFile(path.join(root, file))), digest, `N: ${file} unchanged`);
  assert.ok(!provider.requests.some(request => request.callId === task.closedCall), "N: the stopped call is never sent again");
  const closedAfter = await readJson(root, `calls/${task.closedCall}/meta.json`);
  assert.equal(closedAfter.status, "sent_after_stop");
  await assert.rejects(fs.access(path.join(root, `calls/${task.closedCall}/answer.txt`)), "N: no answer was saved for the stopped call");
  const dnc = provider.requests.filter(request => request.stageId === "data_need_check");
  assert.equal(dnc.length, 2, "N: a tool round and the delivery of Data-Need Check");
  for (const request of dnc) {
    const meta = await readJson(root, `calls/${request.callId}/meta.json`);
    assert.equal(meta.definitionVersion, LIGHTWEIGHT_FLOW.version);
    // M287 part B (flow 1.5.0, F2): the request's inputs.json says its layout, as codexStageBinding.mjs reads it: without requestLayout (until
    // 1.4.18) the call line is line 5, right after the next-stage line; with requestLayout 2 it is the first line under the last heading
    // "## This request", and line 5 is the next section's heading.
    const layout = (await readJson<{ requestLayout?: number }>(root, `calls/${request.callId}/inputs.json`)).requestLayout;
    const head = `AutoPhysicist lightweight flow ${LIGHTWEIGHT_FLOW.version}: stage 9 of 25, Data-Need Check (data_need_check)\n\nNext stage: stage 10 of 25, Data Contract (data_contract).\n\n`;
    assert.ok(layout === undefined || layout === 2, `N: requestLayout absent or 2 (${layout})`);
    assert.ok(request.requestText.startsWith(`${head}${layout === 2 ? "## " : "Call "}`), "N: the first lines name the stage and the next stage (M10b P1)");
    if (layout === 2) {
      const status = request.requestText.slice(request.requestText.lastIndexOf("\n## This request\n"));
      assert.ok(status.startsWith(`\n## This request\n\nCall ${request.callId}.`) && request.requestText.split(`Call ${request.callId}.`).length === 2, "N: the call line, once, under the last This request heading");
    }
    assert.ok(request.requestText.includes(stageTexts.data_need_check.trimEnd()), "N: the new stage text");
    assert.ok(request.requestText.includes("\n## Anchor research note (run/anchor-research-note.md)"), "N: the anchor after Research Contract");
    const inputs = await readJson<{ entries: InventoryEntry[] }>(root, `calls/${request.callId}/inputs.json`);
    const contract = inputs.entries.find(entry => entry.path === `${stageDirectory("research_target_contract")}/body.md`);
    assert.deepEqual([contract?.level, contract?.delivery], [2, "provided"], "N: the Research Contract body at level two");
  }
  const eventLines = async (at: string) => (await fs.readFile(path.join(at, "run/events.jsonl"), "utf8").catch(() => "")).split("\n").filter(Boolean);
  const phaseBEvents = (await eventLines(root)).slice((await eventLines(task.root)).length).map(line => JSON.parse(line) as Json);
  assert.ok(!phaseBEvents.some(event => event.kind === "technical_pause" || event.kind === "external_edit"), `N: no pause and no outside edit under the new build: ${JSON.stringify(phaseBEvents.map(event => event.kind))}`);
  const edits = (await fs.readFile(path.join(root, "run/edits.jsonl"), "utf8").catch(() => "")).split("\n").filter(Boolean).map(line => JSON.parse(line) as { kind: string });
  assert.ok(!edits.some(line => line.kind === "external_edit"), "N: nothing is taken for an edit outside the application");
  const deliveries: Record<string, string> = {};
  for (const stageId of after.position.delivered) deliveries[stageId] = String((await readJson(root, `${stageDirectory(stageId)}/delivery.json`)).definitionVersion);
  for (const stageId of task.delivered) assert.equal(deliveries[stageId], phaseA.definitionVersion, `N: ${stageId} keeps its version`);
  assert.equal(deliveries.data_need_check, LIGHTWEIGHT_FLOW.version);
  await assertInvariants(root);
  await assertRequestRecords(root, provider.requests);
  report.tasks.m10bShape = { taskId: task.taskId, atOpen: "stop_boundary after research_target_contract (position data_need_check)",
    closedCall: { callId: task.closedCall, status: closedAfter.status, resolution: (closedAfter.resolution as Json | undefined)?.exit, sentAgain: false },
    presentations: task.presentations, oldFilesUnchanged: oldFiles.size, dataNeedCheckRequests: dnc.length, baselines: edits.filter(line => line.kind === "baseline").length, deliveries };
}

// (i) M12a part D (definition 0.7.0): the shape of the M11b task of run-09 (task O of phase A), copied into another tasks root as a
// carry does, continues through Evidence Synthesis under the new build: it opens waiting at the stop boundary after Calculation-Need
// Check; Program Data Preparation and Program Execution run programs (the new build's executor, fake processes); every file of the
// old calls, deliveries, execution records (records made before copies and receipts: none is written for them) and reading versions
// stays byte for byte; Computation Review's level two has the runs of Program Data Preparation and Program Execution, each with its
// receipt, and not the old runs of Derivation Execution and Derivation Review; Evidence Synthesis's level two has the body of
// Computation Review and the body of Derivation Review delivered by the old build, both verbatim; nothing pauses and nothing is
// taken for an edit outside the application.
const run09Shape = phaseA.tasks.run09Shape as (PhaseATask & { executions: { execId: string; stageId: string; entrypoint: string; hasReceipt: boolean }[]; controlKeys: string[] }) | (PhaseATask & { notMade: string }) | undefined;
if (run09Shape && "notMade" in run09Shape) report.tasks.run09Shape = { notMade: run09Shape.notMade };
else if (run09Shape) {
  const task = run09Shape;
  const { FakePrograms } = await mod("server/tests/lightweight/helpers/fakePrograms.ts");
  const { CompositeTools } = await mod("server/src/lightweight/tools/composite.ts");
  const { generateRecordsSummary } = await mod("server/src/lightweight/recordsSummary.ts");
  const { forgetProgramRuntime } = await mod("server/src/lightweight/tools/python.ts");
  forgetProgramRuntime();
  const root = path.join(workRoot, "carried-run09", "tasks", task.taskId);
  await fs.rm(path.dirname(path.dirname(root)), { recursive: true, force: true });
  await fs.mkdir(path.dirname(root), { recursive: true });
  await fs.cp(task.root, root, { recursive: true });
  const taskJson = await fs.readFile(path.join(root, "task.json"));
  const oldFiles = new Map([...await snapshot(root, "calls"), ...await snapshot(root, "stages"), ...await snapshot(root, "presentations"), ...await snapshot(root, "run/executions")]);
  // M13a part F (a run from a 0.7.0 commit): a build of 0.7.0 on keeps receipts and writes the budget fields of M12a, so its runs of task O
  // have receipts and its control.json has those fields; the checks below (nothing added to an old run, the old files byte for byte) hold alike.
  const receiptsKept = !["0.2.0", "0.3.0", "0.4.0", "0.5.0", "0.6.0"].includes(phaseA.definitionVersion);
  assert.ok(task.executions.length >= 3 && task.executions.every(item => item.hasReceipt === receiptsKept), `O: phase A left program runs ${receiptsKept ? "with" : "recorded before"} receipts`);
  assert.deepEqual([...new Set(task.executions.map(item => item.stageId))].sort(), ["derivation_execution", "derivation_review"]);
  assert.equal(task.controlKeys.some(key => ["costLimit", "timeLimitMs", "writingReserveCost", "writingReserveTimeMs"].includes(key)), receiptsKept,
    `O: control.json of the old build has the budget fields of M12a exactly when the build is 0.7.0 or later (${task.controlKeys.join(", ")})`);
  const programs = new FakePrograms();
  programs.script = (entrypoint: string) => (entrypoint.endsWith("prep.py") ? { stdout: "prepared\n", files: { "prep.csv": "k,v\nprep,1\n" }, exit: 0 }
    : { stdout: "main ran\n", stderr: "a warning\n", files: { "result.csv": "k,v\nmain,1\n" }, exit: 0 });
  const tools = new CompositeTools([new SourceTools({ cacheRoot: null, fetch: refusingFetch, retryDelaysMs: [] }), programs.tools()]);
  const rounds: Record<string, unknown[]> = {
    program_data_preparation: [{ tool: "write_file", path: "working/prep.py", content: "print('prep')\n" }, { tool: "python", entrypoint: "working/prep.py" }],
    program_execution: [{ tool: "write_file", path: "working/main.py", content: "print('main')\n" }, { tool: "python", entrypoint: "working/main.py" }],
  };
  const requests: SentRequest[] = [];
  const provider = {
    requests,
    async send(request: SentRequest) {
      requests.push(request);
      const round = rounds[request.stageId];
      if (round && /\n- python: /.test(request.requestText) && !request.requestText.includes("## Tool rounds of this stage")) return { text: toolBlock(round), finishReason: "stop", usage: { inputTokens: 1, outputTokens: 1 } };
      return constructedAnswer(request);
    },
  };
  let engine: Engine = await LightweightEngine.open(root, { provider, tools, recordsSummary: generateRecordsSummary });
  const opened = await engine.getState() as View & { position: { delivered: string[]; stageId?: string } };
  assert.deepEqual([opened.machine.kind, (opened.machine as { reason?: string }).reason, opened.position.delivered.length, opened.position.stageId], ["waiting_user", "stop_boundary", 16, "programming_plan"],
    "O waits at the stop boundary after Calculation-Need Check");
  assert.equal((await engine.setStopBoundary("evidence_synthesis")).rejection, undefined);
  for (let step = 0; step < 12 && !(await engine.getState()).position.delivered.includes("evidence_synthesis"); step++) {
    engine = await LightweightEngine.open(root, { provider, tools, recordsSummary: generateRecordsSummary });
    const result = await engine.advance();
    assert.equal(result.rejection, undefined, "O: advance accepted");
    assert.notEqual(result.view.machine.kind, "technical_pause", `O: no pause (${JSON.stringify(result.view.machine)})`);
  }
  const after = await engine.getState();
  assert.deepEqual([after.machine.kind, (after.machine as { reason?: string }).reason, after.position.delivered.length], ["waiting_user", "stop_boundary", 21], "O: delivered through Evidence Synthesis");
  assert.deepEqual(await fs.readFile(path.join(root, "task.json")), taskJson, "O: task.json unchanged");
  for (const [file, digest] of oldFiles) assert.equal(sha(await fs.readFile(path.join(root, file))), digest, `O: ${file} unchanged`);
  for (const old of task.executions) {
    const now = (await snapshot(root, `run/executions/${old.execId}`));
    assert.deepEqual([...now.keys()].filter(file => !oldFiles.has(file)), [], `O: nothing was added to the old run ${old.execId} (no receipt, no copy)`);
  }
  const newCalls = requests.map(request => request.callId);
  for (const callId of newCalls) assert.equal((await readJson(root, `calls/${callId}/meta.json`)).definitionVersion, LIGHTWEIGHT_FLOW.version);
  // Computation Review: since M282 (1.4.17) its level two is the Program Execution body, the Programming Plan and the contracts (and the records
  // summary); the new runs' receipts and scripts are level-three paths, each tagged with its run and named literally in the request (read
  // with read_file). Until M282 they were complete at level two, which (i) asserted, failing on tasks made by 1.4.14 too (M287 part B review
  // fix, from the release step's evidence); the old runs are other stages' and are at neither level as a run of this review.
  const records = new Map<string, Json>();
  for (const execId of (await fs.readdir(path.join(root, "run/executions")))) records.set(execId, await readJson(root, `run/executions/${execId}/record.json`));
  const newRuns = [...records.entries()].filter(([execId]) => !task.executions.some(item => item.execId === execId));
  assert.deepEqual(newRuns.map(([, record]) => (record.operation as Json).stageId).sort(), ["program_data_preparation", "program_execution"]);
  const review = requests.filter(request => request.stageId === "computation_review");
  assert.equal(review.length, 1, "O: one Computation Review request (no tool round)");
  const reviewInputs = await readJson<{ entries: (InventoryEntry & { execution?: string })[] }>(root, `calls/${review[0].callId}/inputs.json`);
  assert.deepEqual(reviewInputs.entries.filter(item => item.level === 2 && item.role !== "records_summary").map(item => [item.path, item.delivery]),
    [[`${stageDirectory("program_execution")}/body.md`, "provided"], [`${stageDirectory("programming_plan")}/body.md`, "provided"], [`${stageDirectory("data_contract")}/body.md`, "provided"],
      [`${stageDirectory("research_target_contract")}/body.md`, "provided"]], "O: Computation Review's level two (M282)");
  for (const [execId, record] of newRuns) {
    const receipt = record.receipt as string;
    assert.ok((await fs.stat(path.join(root, ...receipt.split("/")))).size > 0, `O: the new run ${execId} has its receipt`);
    for (const [file, role] of [[receipt, "program_receipt"], [record.entrypoint as string, "program_source"]] as const) {
      const entries = reviewInputs.entries.filter(item => item.path === file && item.role === role);
      assert.deepEqual(entries.map(entry => [entry.level, entry.delivery, entry.execution]), [[3, "path_only", execId]], `O: the ${role} of the new run ${execId}, by path at level three`);
      assert.ok(review[0].requestText.includes(file), `O: ${file} named in the request`);
    }
  }
  for (const old of task.executions) {
    assert.ok(!review[0].requestText.includes(`run as ${old.execId}`), `O: the old run ${old.execId} (${old.stageId}) is not Computation Review's level two`);
    assert.equal(reviewInputs.entries.find(item => item.execution === old.execId && item.level === 2), undefined);
  }
  // Evidence Synthesis: the body of Computation Review and the body of Derivation Review (delivered by the old build), verbatim.
  const synthesis = requests.filter(request => request.stageId === "evidence_synthesis");
  assert.ok(synthesis.length >= 1);
  const synthesisInputs = await readJson<{ entries: InventoryEntry[] }>(root, `calls/${synthesis[0].callId}/inputs.json`);
  for (const [stageId, role] of [["computation_review", "previous_stage_body"], ["derivation_review", "stage_material"]] as const) {
    const body = `${stageDirectory(stageId)}/body.md`;
    const entry = synthesisInputs.entries.find(item => item.path === body);
    assert.deepEqual([entry?.level, entry?.role, entry?.delivery], [2, role, "provided"], `O: the ${stageId} body at level two of Evidence Synthesis`);
    assert.ok(synthesis[0].requestText.includes(await fs.readFile(path.join(root, ...body.split("/")), "utf8")), `O: the ${stageId} body verbatim`);
  }
  assert.equal((await readJson(root, `${stageDirectory("derivation_review")}/delivery.json`)).definitionVersion, phaseA.definitionVersion, "O: Derivation Review keeps the old build's version");
  const eventLines = async (at: string) => (await fs.readFile(path.join(at, "run/events.jsonl"), "utf8").catch(() => "")).split("\n").filter(Boolean);
  const phaseBEvents = (await eventLines(root)).slice((await eventLines(task.root)).length).map(line => JSON.parse(line) as Json);
  assert.ok(!phaseBEvents.some(event => event.kind === "technical_pause" || event.kind === "external_edit"), `O: no pause and no outside edit: ${JSON.stringify(phaseBEvents.map(event => event.kind))}`);
  const edits = (await fs.readFile(path.join(root, "run/edits.jsonl"), "utf8").catch(() => "")).split("\n").filter(Boolean).map(line => JSON.parse(line) as { kind: string });
  assert.ok(!edits.some(line => line.kind === "external_edit"), "O: nothing is taken for an edit outside the application");
  await assertInvariants(root);
  await assertExecutionCorrespondence(root);
  await assertRequestRecords(root, requests);
  report.tasks.run09Shape = { taskId: task.taskId, atOpen: "stop_boundary after calculation_need_check (position programming_plan)", oldRuns: task.executions.length,
    newRuns: newRuns.map(([execId, record]) => ({ execId, stageId: (record.operation as Json).stageId, receipt: record.receipt })), oldFilesUnchanged: oldFiles.size,
    requests: requests.map(request => request.stageId), controlKeysAtOpen: task.controlKeys };
}

// (j) M13a part F (definition 0.8.0): the shape of the M12b task of run-10 (task Q of phase A), copied into another tasks root as a carry
// does, continues through the Final Report to flow_complete under the new build: it opens waiting at the stop boundary after Evidence
// Synthesis; Manuscript Draft delivers its body as the manuscript, Manuscript Review delivers manuscript files (paper.tex, refs.bib),
// Journal-Fit Review none; every file of the old calls, deliveries, execution records and reading versions stays byte for byte (phase B
// runs the engine only, so no reading version is compiled again); the current manuscript is Manuscript Review's, and the requests of
// Journal-Fit Review and the Final Report carry it at level two; the local part of the Final Report is generated by an explicit call of
// syncLocalConclusion (the service calls it; phase B runs the engine only, as it gives the records summary to the engine), version 1,
// naming both definition versions; the Final Report's body keeps the bytes its delivery recorded; nothing pauses and nothing is taken for
// an edit outside the application. Made only from a build that keeps execution receipts (0.7.0 on).
const run10Shape = phaseA.tasks.run10Shape as (PhaseATask & { executions: { execId: string; stageId: string; hasReceipt: boolean }[]; presentations: Record<string, string | null> }) | (PhaseATask & { notMade: string }) | undefined;
if (run10Shape && "notMade" in run10Shape) report.tasks.run10Shape = { notMade: run10Shape.notMade };
else if (run10Shape) {
  const task = run10Shape;
  const { generateRecordsSummary } = await mod("server/src/lightweight/recordsSummary.ts");
  const { syncLocalConclusion } = await mod("server/src/lightweight/localConclusion.ts");
  const { readLocalConclusionIndex } = await mod("server/src/lightweight/localConclusionIndex.ts");
  const { currentManuscriptOf } = await mod("server/src/lightweight/researchRecords.ts");
  const { FileRunStore } = await mod("server/src/lightweight/store.ts");
  const { structuredAnswer } = await mod("server/tests/lightweight/helpers/scriptedTools.ts");
  const root = path.join(workRoot, "carried-run10", "tasks", task.taskId);
  await fs.rm(path.dirname(path.dirname(root)), { recursive: true, force: true });
  await fs.mkdir(path.dirname(root), { recursive: true });
  await fs.cp(task.root, root, { recursive: true });
  const taskJson = await fs.readFile(path.join(root, "task.json"));
  const oldFiles = new Map([...await snapshot(root, "calls"), ...await snapshot(root, "stages"), ...await snapshot(root, "presentations"), ...await snapshot(root, "run/executions")]);
  assert.ok(task.executions.length >= 3 && task.executions.every(item => item.hasReceipt), "Q: phase A left program runs with receipts");
  assert.deepEqual([...new Set(task.executions.map(item => item.stageId))].sort(), ["computation_review", "program_data_preparation", "program_execution"]);
  assert.ok(Object.values(task.presentations).every(renderer => typeof renderer === "string"), "Q: phase A left a reading version of every delivered stage");
  const FIXTURE = "SYNTHETIC CROSS-VERSION MANUSCRIPT FIXTURE - NOT RESEARCH";
  const paperTex = `% ${FIXTURE}\n\\documentclass[aps,prd,reprint]{revtex4-2}\n\\begin{document}\nConstructed text \\cite{fixture}.\n\\bibliography{refs}\n\\end{document}\n`;
  const requests: SentRequest[] = [];
  const provider = {
    requests,
    async send(request: SentRequest) {
      requests.push(request);
      const note = `${FIXTURE}\nResearch note after ${request.stageId}.\n`;
      if (request.stageId === "manuscript_draft") return { text: structuredAnswer({ body: `${FIXTURE}\n\n# A constructed draft\n\n## Abstract\n\nConstructed.\n`, note }), finishReason: "stop" };
      if (request.stageId === "manuscript_review") return { text: structuredAnswer({ body: `${FIXTURE}\nThe review revises the draft as REVTeX.\n`, note,
        files: [{ name: "paper.tex", content: paperTex, manuscript: true }, { name: "refs.bib", content: `% ${FIXTURE}\n@misc{fixture, title = {Fixture}}\n`, manuscript: true }] }), finishReason: "stop" };
      if (["journal_fit_review", "final_report"].includes(request.stageId)) return { text: structuredAnswer({ body: `${FIXTURE}\nThe ${request.stageId} of the carried task, without manuscript files.\n`, note }), finishReason: "stop" };
      return constructedAnswer(request);
    },
  };
  let engine: Engine = await LightweightEngine.open(root, { provider, tools: new ScriptedTools(), recordsSummary: generateRecordsSummary });
  const opened = await engine.getState() as View & { position: { delivered: string[]; stageId?: string } };
  assert.deepEqual([opened.machine.kind, (opened.machine as { reason?: string }).reason, opened.position.delivered.length, opened.position.stageId], ["waiting_user", "stop_boundary", 21, "manuscript_draft"],
    "Q waits at the stop boundary after Evidence Synthesis");
  assert.equal((await engine.setStopBoundary(null)).rejection, undefined);
  for (let step = 0; step < 12 && (await engine.getState()).machine.kind !== "flow_complete"; step++) {
    engine = await LightweightEngine.open(root, { provider, tools: new ScriptedTools(), recordsSummary: generateRecordsSummary });
    const result = await engine.advance();
    assert.equal(result.rejection, undefined, "Q: advance accepted");
    assert.notEqual(result.view.machine.kind, "technical_pause", `Q: no pause (${JSON.stringify(result.view.machine)})`);
  }
  const after = await engine.getState();
  assert.deepEqual([after.machine.kind, after.position.delivered.length], ["flow_complete", 25], "Q: flow_complete under the new build");
  assert.deepEqual(await fs.readFile(path.join(root, "task.json")), taskJson, "Q: task.json unchanged");
  for (const [file, digest] of oldFiles) assert.equal(sha(await fs.readFile(path.join(root, file))), digest, `Q: ${file} unchanged`);
  for (const old of task.executions)
    assert.deepEqual([...(await snapshot(root, `run/executions/${old.execId}`)).keys()].filter(file => !oldFiles.has(file)), [], `Q: nothing was added to the old run ${old.execId}`);
  assert.deepEqual(requests.map(request => request.stageId), ["manuscript_draft", "manuscript_review", "journal_fit_review", "final_report"], "Q: one request per stage, composed by the new build");
  for (const request of requests) {
    assert.equal((await readJson(root, `calls/${request.callId}/meta.json`)).definitionVersion, LIGHTWEIGHT_FLOW.version);
    assert.ok(request.requestText.includes(stageTexts[request.stageId].trimEnd()), `Q: ${request.stageId} carries the new stage text`);
  }
  // The current manuscript: Manuscript Review's files (Journal-Fit Review gave none); the requests of Journal-Fit Review and the Final Report carry them.
  const state = await readJson<{ position: { delivered: string[]; inherited?: string[] } }>(root, "run/state.json");
  const manuscript = await currentManuscriptOf(new FileRunStore(root), state.position.delivered, state.position.inherited ?? []) as { kind: string; stageId?: string; files?: { path: string }[] };
  const reviewFiles = [`${stageDirectory("manuscript_review")}/files/paper.tex`, `${stageDirectory("manuscript_review")}/files/refs.bib`];
  assert.deepEqual([manuscript.kind, manuscript.stageId, manuscript.files?.map(file => file.path)], ["determined", "manuscript_review", reviewFiles], "Q: the current manuscript is Manuscript Review's");
  for (const request of requests.filter(item => ["journal_fit_review", "final_report"].includes(item.stageId))) {
    const entries = (await readJson<{ entries: InventoryEntry[] }>(root, `calls/${request.callId}/inputs.json`)).entries.filter(entry => entry.role === "manuscript_file");
    assert.deepEqual(entries.map(entry => [entry.path, entry.level, entry.delivery]), reviewFiles.map(file => [file, 2, "provided"]), `Q: ${request.stageId} carries the current manuscript`);
    assert.ok(request.requestText.includes(`### Current manuscript (Stage 23 Manuscript Review, registered `), `Q: ${request.stageId} labels it`);
  }
  // The local part of the Final Report, generated by the call the service makes (phase B runs the engine only).
  const synced = await syncLocalConclusion(root, { now: new Date().toISOString(), trigger: "direct" }) as { kind: string; n?: number; path?: string };
  assert.deepEqual([synced.kind, synced.n, synced.path], ["written", 1, "final/local-conclusion-1.md"], `Q: the local part, version 1 (${JSON.stringify(synced)})`);
  const index = await readLocalConclusionIndex(new FileRunStore(root)) as { lines: { n: number; definitionVersion: string }[]; unreadableLines: number };
  assert.deepEqual([index.lines.map(line => [line.n, line.definitionVersion]), index.unreadableLines], [[[1, LIGHTWEIGHT_FLOW.version]], 0], "Q: one line in final/local-conclusions.jsonl");
  const localPart = await fs.readFile(path.join(root, "final", "local-conclusion-1.md"), "utf8");
  assert.ok(localPart.startsWith("# Final Report — local part (本地生成 / generated locally)"), "Q: marked as locally generated");
  assert.ok(localPart.includes(phaseA.definitionVersion) && localPart.includes(LIGHTWEIGHT_FLOW.version), "Q: the local part names both definition versions (deliveries made by each build)");
  assert.equal((await syncLocalConclusion(root, { now: new Date().toISOString(), trigger: "direct" }) as { kind: string }).kind, "unchanged", "Q: a second sync with the same facts writes nothing");
  // The Final Report's body keeps the bytes its delivery recorded.
  const fr = await readJson<{ bodyPath: string; fileSha256: Record<string, string> }>(root, `${stageDirectory("final_report")}/delivery.json`);
  assert.equal(sha(await fs.readFile(path.join(root, ...fr.bodyPath.split("/")))), fr.fileSha256[fr.bodyPath], "Q: the Final Report's body as delivered");
  const eventLines = async (at: string) => (await fs.readFile(path.join(at, "run/events.jsonl"), "utf8").catch(() => "")).split("\n").filter(Boolean);
  const phaseBEvents = (await eventLines(root)).slice((await eventLines(task.root)).length).map(line => JSON.parse(line) as Json);
  assert.ok(!phaseBEvents.some(event => event.kind === "technical_pause" || event.kind === "external_edit"), `Q: no pause and no outside edit: ${JSON.stringify(phaseBEvents.map(event => event.kind))}`);
  const edits = (await fs.readFile(path.join(root, "run/edits.jsonl"), "utf8").catch(() => "")).split("\n").filter(Boolean).map(line => JSON.parse(line) as { kind: string });
  assert.ok(!edits.some(line => line.kind === "external_edit"), "Q: nothing is taken for an edit outside the application");
  const deliveries: Record<string, string> = {};
  for (const stageId of after.position.delivered) deliveries[stageId] = String((await readJson(root, `${stageDirectory(stageId)}/delivery.json`)).definitionVersion);
  for (const stageId of task.delivered) assert.equal(deliveries[stageId], phaseA.definitionVersion, `Q: ${stageId} keeps its version`);
  await assertInvariants(root);
  await assertExecutionCorrespondence(root);
  await assertRequestRecords(root, requests);
  report.tasks.run10Shape = { taskId: task.taskId, atOpen: "stop_boundary after evidence_synthesis (position manuscript_draft)", oldRuns: task.executions.length, oldFilesUnchanged: oldFiles.size,
    requests: requests.map(request => request.stageId), currentManuscript: { stageId: manuscript.stageId, files: manuscript.files?.map(file => file.path) },
    localConclusion: { n: synced.n, path: synced.path, bytes: Buffer.byteLength(localPart) }, deliveries };
}

await fs.writeFile(path.join(workRoot, `phaseB-${phaseA.label}.json`), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report, null, 2));
