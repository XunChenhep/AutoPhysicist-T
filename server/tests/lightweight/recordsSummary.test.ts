// The records summary (implementation plan M11a item 3; charter 7, 8): the requests of Derivation Review, Computation Review,
// Evidence Synthesis, the three manuscript stages and Final Report carry a summary of the task's local records (each call's
// model and author kind and the materials its request carried, the retrieval results, the program runs actually executed,
// the origin class of every file), generated locally for the request and inventoried as level two; every other request names
// the records by path. The summary is never a condition for advancing: when it cannot be generated, the request says so and
// the run continues. (The import graph that keeps it out of the advance and branch modules is in importRules.test.ts.)
// M13a part C (design R13; decisions D19-D22): the section on the references of the current manuscript and their access in the task's
// records goes with every request prepared with a current manuscript; the matching itself is tested in referenceMatch.test.ts.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { callPaths, type InputInventory } from "../../src/lightweight/calls.js";
import { fillCommon } from "../../src/lightweight/commonBlocks.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import { registerFiles } from "../../src/lightweight/provenance.js";
import { estimateTokens } from "../../src/lightweight/modelLimits.js";
import { generateRecordsSummary, REFERENCES_SECTION_HEADING } from "../../src/lightweight/recordsSummary.js";
import { NO_REFERENCE_LIST, REFERENCE_ACCESS_EXPLANATION } from "../../src/lightweight/referenceMatch.js";
import { composeRequest } from "../../src/lightweight/request.js";
import { carriesRecordsSummary, LIGHTWEIGHT_STAGES, RECORDS_SUMMARY_STAGES, stageDirectory, stageIndex } from "../../src/lightweight/stages.js";
import { initialRunState } from "../../src/lightweight/state.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import { CompositeTools } from "../../src/lightweight/tools/composite.js";
import { forgetProgramRuntime } from "../../src/lightweight/tools/python.js";
import type { ToolName } from "../../src/lightweight/toolRequests.js";
import type { ToolExecutor } from "../../src/lightweight/toolRounds.js";
import type { ProviderRequest, RequestShape } from "../../src/lightweight/types.js";
import { FakePrograms } from "./helpers/fakePrograms.js";
import { constructedManuscriptTask, constructManuscriptDelivery } from "./helpers/manuscriptPdf.js";
import { ScriptedProvider } from "./helpers/scriptedProvider.js";
import { structuredAnswer, toolBlock } from "./helpers/scriptedTools.js";
import { exists, newTask, readJson, readJsonLines, readText, restart } from "./helpers/taskFixture.js";

test("the records summary goes with the requests of exactly seven stages (Derivation Review, Computation Review, Evidence Synthesis, the manuscript stages, Final Report), at level two, as the file written beside the request; every other request names the local records by path", async t => {
  assert.deepEqual([...RECORDS_SUMMARY_STAGES], ["derivation_review", "computation_review", "evidence_synthesis", "manuscript_draft", "manuscript_review", "journal_fit_review", "final_report"]);
  const { root } = await newTask(t);
  const provider = new ScriptedProvider();
  const engine = await LightweightEngine.open(root, { provider, recordsSummary: generateRecordsSummary });
  await engine.setAuto(true);
  assert.deepEqual((await engine.runAuto(80)).view.machine, { kind: "flow_complete" });
  assert.equal(provider.count, LIGHTWEIGHT_STAGES.length);
  const carried: string[] = [];
  for (const request of provider.requests) {
    const summaryPath = `${callPaths(request.callId).dir}/records-summary.md`;
    const inventory = await readJson<InputInventory>(root, callPaths(request.callId).inputs);
    const entries = inventory.entries.filter(entry => entry.role === "records_summary");
    assert.match(request.requestText, /## Local records of this task/, request.stageId);
    if (carriesRecordsSummary(request.stageId)) {
      carried.push(request.stageId);
      const bytes = await fs.readFile(path.join(root, summaryPath));
      // Flow 1.5.0 (F2): the paragraph names no call; the summary, inventoried at level two, is given after the last section This request
      // (here, provided; the paragraph also names the listing for a summary that goes by path, review fix, test below).
      assert.ok(request.requestText.includes("A summary of them, generated for this request, is among the level-two materials of this stage: given at the end of this request when it is provided complete, otherwise named by path in the list of materials not provided complete."), request.stageId);
      assert.ok(request.requestText.includes(`### Records summary of this task, generated locally for this request from the application's own records: ${summaryPath}`), request.stageId);
      assert.ok(request.requestText.indexOf(`### Records summary of this task, generated locally for this request from the application's own records: ${summaryPath}`)
        > request.requestText.lastIndexOf("\n## This request\n\nCall "), `${request.stageId}: the summary follows the last section's figures`);
      assert.ok(request.requestText.includes(bytes.toString("utf8").trim()), "the summary goes complete");
      assert.deepEqual(entries.map(entry => [entry.path, entry.delivery, entry.level, entry.sha256]), [[summaryPath, "provided", 2, createHash("sha256").update(bytes).digest("hex")]]);
      assert.match(bytes.toString("utf8"), new RegExp(`^# Records summary of this task\\n\\nGenerated locally by the application for call ${request.callId}`));
      // M13a part C (decision D19): the section on the references of the current manuscript goes with a request prepared with a current
      // manuscript (here the draft's body, from Manuscript Review on), and with no other: none for DR, CR, ES and the draft's own request.
      const withManuscript = stageIndex(request.stageId) > stageIndex("manuscript_draft");
      assert.equal(bytes.toString("utf8").includes(`\n${REFERENCES_SECTION_HEADING}\n`), withManuscript, request.stageId);
      if (withManuscript) assert.ok(bytes.toString("utf8").includes(`${REFERENCES_SECTION_HEADING}\n\nThe current manuscript, as the labels of this request's materials name it:\n- stages/22-manuscript_draft/body.md: Current manuscript (Stage 22 Manuscript Draft, registered `)
        && bytes.toString("utf8").includes(`\n\n${NO_REFERENCE_LIST}\n`), request.stageId);
    } else {
      assert.match(request.requestText, /They are named here by path; a summary of them goes with the requests of Derivation Review, Computation Review, Evidence Synthesis, the three manuscript stages and Final Report\./);
      assert.doesNotMatch(request.requestText, /# Records summary of this task/);
      assert.deepEqual(entries, []);
      assert.equal(await exists(root, summaryPath), false);
    }
  }
  assert.deepEqual(carried, [...RECORDS_SUMMARY_STAGES]);
});

test("the summary states the recorded facts: each call's model, channel and author kind (API recorded, manual declared), the materials each request carried, the retrieval results, the program runs actually executed with their files, and every file's origin class", async t => {
  forgetProgramRuntime();
  const { root } = await newTask(t);
  await fs.mkdir(path.join(root, "working"), { recursive: true });
  await fs.writeFile(path.join(root, "working", "fit.py"), "print('fit')\n");
  await registerFiles(new FileRunStore(root), [{ path: "working/fit.py", origin: "model_written", requestedBy: "model", bytes: Buffer.from("print('fit')\n") }], "2026-09-29T09:00:00.000Z");
  const programs = new FakePrograms();
  programs.script = () => ({ stdout: "chi2 = 1.3\n", files: { "fit.csv": "a,b\n1,2\n" }, exit: 0 });
  const search: ToolExecutor = { tools: ["search"], execute: async () => ({ outcome: "not_obtained", summary: "Not obtained: the service stayed unavailable after the bounded backoff (synthetic)." }) };
  const entries = [{ tool: "search", query: "all:synthetic" }, { tool: "python", entrypoint: "working/fit.py" }];
  const provider = new ScriptedProvider((request: ProviderRequest) => ({ finishReason: "stop",
    text: request.requestText.includes("## Tool rounds of this stage") ? structuredAnswer({ body: "Stage one body.\n" }) : toolBlock(entries) }));
  const engine = await LightweightEngine.open(root, { provider, modelId: "summary-model", tools: new CompositeTools([search, programs.tools()]) });
  assert.deepEqual((await engine.advance()).view.position?.delivered, [LIGHTWEIGHT_STAGES[0].id]);
  // The second stage goes to a manual author, who declares the author kind.
  const manual = await LightweightEngine.open(root, { modelId: "manual" });
  const waiting = await manual.advance();
  const callId = waiting.view.openCall!.callId;
  await manual.importManualAnswer({ callId, text: "Stage two body.\n", declaredAuthorKind: "human-test" });
  const summary = await generateRecordsSummary({ root, callId: "call-00000000-0000-4000-8000-00000000abcd", stageId: "derivation_review", now: "2026-09-29T12:00:00.000Z" });
  assert.match(summary, /^# Records summary of this task\n\nGenerated locally by the application for call call-00000000-0000-4000-8000-00000000abcd \(stage 15 Derivation Review\) at 2026-09-29T12:00:00\.000Z/);
  assert.match(summary, /No model wrote it\./);
  assert.match(summary, /3 call records \(3 answered: 2 through the API as recorded by the application, 1 imported by hand with the author kind declared by the importer as human-test\)/);
  assert.match(summary, /\| 01 Reference Intake \| call-[0-9a-f-]+ \| summary-model \(author\) \| API \(recorded by the application\) \| received \| \d+ complete \(\d[\d,]* bytes\), 0 in part, \d+ by path; shape full \|/);
  assert.match(summary, /\| 02 Source Resolution \/ Source Digest \| call-[0-9a-f-]+ \| manual \(author\) \| manual, declared by the importer as human-test \| received \|/);
  assert.match(summary, /## Retrieval \(search, acquire, extract_source\)\n\n1 operation \(model requests by outcome: not_obtained 1; user requests: 0\)/);
  assert.match(summary, /\| 01 Reference Intake \| call-[0-9a-f-]+-op-01 \(model request\) \| search \| \{"query":"all:synthetic"\} \| not_obtained \| Not obtained: the service stayed unavailable/);
  assert.match(summary, /## Program runs\n\n1 execution record \(1 started a process; by status: completed 1\)/);
  assert.match(summary, /Use each execution ID to join its record, named source snapshot, receipt and output copies/);
  assert.match(summary, /Arguments and directory inventories are not a complete manifest of files the program actually read/);
  assert.match(summary, /completed file-reading tool may still be supplied only by path or as an excerpt/);
  assert.match(summary, /lockfile absent from these task materials does not establish.*environment lacked a separately recorded version lock/);
  assert.match(summary, /\| 01 Reference Intake \| call-[0-9a-f-]+-op-02 \(model request\) \| working\/fit\.py \| completed \| 0 \| [\d.]+ s \| working\/fit\.csv \| run\/executions\/call-[0-9a-f-]+-op-02\/record\.json \|/);
  assert.match(summary, /\| produced by a program run \| 1 \| 0 \|/);
  assert.match(summary, /\| written by a model \(write_file\) \| 1 \| 0 \|/);
  assert.match(summary, /- working\/fit\.csv \(8 bytes, sha256 [0-9a-f]{16}; requested by the model; run run\/executions\/call-[0-9a-f-]+-op-02\/record\.json\)/);
  assert.match(summary, /## Review mode of the review stages delivered so far\n\nNo review stage has been delivered yet\./);
  assert.doesNotMatch(summary, /## Records that could not be read/);
});

test("a summary that cannot be generated is named as unavailable in the request (with why) and in the activity record; the request is sent and the stage delivered; nothing pauses", async t => {
  const { root } = await newTask(t);
  const provider = new ScriptedProvider();
  const engine = await LightweightEngine.open(root, { provider, recordsSummary: async () => { throw new Error("synthetic generator failure"); } });
  await engine.setStopBoundary("derivation_review");
  await engine.setAuto(true);
  const done = await engine.runAuto(40);
  assert.deepEqual(done.view.machine, { kind: "waiting_user", reason: "stop_boundary" });
  const review = provider.requests.at(-1)!;
  assert.equal(review.stageId, "derivation_review");
  assert.match(review.requestText, /A summary of them could not be generated for this request \(Error: synthetic generator failure\); the records themselves are named above by path\./);
  const activity = await readJsonLines<{ kind: string; detail: string }>(root, "run/activity.jsonl");
  assert.ok(activity.some(entry => entry.kind === "records_summary" && /synthetic generator failure/.test(entry.detail)));
  assert.equal((await readJsonLines<{ kind: string }>(root, "run/events.jsonl")).filter(event => event.kind === "technical_pause").length, 0);
  assert.equal(await readText(root, "run/state.json").then(text => JSON.parse(text).position.delivered.includes("derivation_review")), true);
});

// M287 part B review fix (major): flow 1.5.0 (F2) wrote the Local records sentence "... is among the materials of this stage, at the end of
// this request." before any provision decision. A summary the shape or the ladder sends by path (the paths shape after a length rejection,
// a declared-limit walk, which releases it first, a review summary over its residency bound) is then not at the end: the end holds the
// figures of This request only, and the summary is a "by path" line of the listing. The sentence now holds for both provisions and is the
// same in every request of a stage (no call id); the records-summary-at-end note, emitted only when the text is at the end, says it is there.
test("flow 1.5.0 (F2, review fix): the Local records sentence on the records summary is true whether the summary is given at the end or goes by path, and is the same in both", async t => {
  const NOW = "2026-10-30T00:00:00.000Z", CALL = "call-00000000-0000-4000-8000-0000000000aa", SOURCE_CALL = "call-00000000-0000-4000-8000-0000000000bb", STAGE = "manuscript_draft" as const;
  const SUMMARY = `${callPaths(CALL).dir}/records-summary.md`, DIR = stageDirectory("program_execution");
  const { root } = await newTask(t);
  const store = new FileRunStore(root);
  await store.writeText(`${DIR}/body.md`, "Synthetic delivered body; no finding.\n".repeat(50));
  await store.writeJson(`${DIR}/delivery.json`, { bodyPath: `${DIR}/body.md`, files: [], manuscriptFiles: [], callIds: [SOURCE_CALL], stageCallIds: [SOURCE_CALL] });
  await store.writeText(SUMMARY, `# Records summary of this task\n\n${"Synthetic summary line with a few more words.\n".repeat(2000)}`);
  // A stage request (read_file offered) or a finishing request (no tool: the rounds are used up); limit: a declared input limit.
  const compose = (shape: RequestShape, offeredTools: ToolName[], limit?: number) => composeRequest(store, { ...initialRunState(NOW), requestShape: shape, position: { stageId: STAGE, delivered: ["program_execution"] } },
    CALL, "synthetic-model", { plan: { purpose: "stage" }, offeredTools, withheld: offeredTools.length ? null : { reason: "rounds_exhausted" }, roundsUsed: offeredTools.length ? 0 : 3, roundCap: 3,
      toolRounds: [], answerSoFar: [], continuation: null, records: { summaryPath: SUMMARY }, ...limit ? { declaredLimit: { modelId: "synthetic-model", inputTokens: limit } } : {},
      materialOverrides: { [STAGE]: { level2: [{ stage: "program_execution", parts: ["body"] }], level3: [] } } }, { tolerateMissingInputs: false });
  // The finishing request under a declared limit of half its estimate: the walk releases the records summary first, to its path.
  const finishingLimit = Math.floor(estimateTokens((await compose("full", [])).text) / 2);
  const sentences = new Set<string>();
  for (const [shape, offered, limit, delivery] of [["paths", ["read_file"], undefined, "path_only"], ["full", [], finishingLimit, "path_only"], ["full", ["read_file"], undefined, "provided"]] as const) {
    const where = `${shape} shape, ${offered.length ? "read_file offered" : "no tool"}${limit ? `, declared limit ${limit}` : ""}`;
    const composed = await compose(shape, [...offered], limit);
    const text = composed.text, status = text.lastIndexOf("\n## This request\n");
    assert.deepEqual(composed.inventory.entries.filter(entry => entry.role === "records_summary").map(entry => [entry.path, entry.level, entry.delivery]), [[SUMMARY, 2, delivery]], where);
    const local = text.slice(text.indexOf("\n## Local records of this task\n"));
    const sentence = local.slice(local.indexOf("A summary of them"), local.indexOf("\n", local.indexOf("A summary of them")));
    sentences.add(sentence);
    const atEnd = text.slice(status).includes("Synthetic summary line with a few more words.");
    assert.equal(atEnd, delivery === "provided", `${where}: the summary text follows the last section only when provided`);
    assert.equal(text.includes(fillCommon("records-summary-at-end")), atEnd, `${where}: the note that it is at the end only when it is`);
    // The old unconditional claim is never made; the sentence names both places, and the place it names for this request holds.
    assert.ok(!sentence.includes("is among the materials of this stage, at the end of this request."), `${where}: ${sentence}`);
    assert.ok(sentence.includes("given at the end of this request when it is provided complete") && sentence.includes("otherwise named by path in the list of materials not provided complete"), `${where}: ${sentence}`);
    assert.ok(!sentence.includes(CALL), `${where}: the sentence names no call`);
    if (!atEnd) assert.match(text.slice(text.indexOf("\n## Materials not provided complete in this request\n"), status), new RegExp(`\\n- ${SUMMARY.replaceAll(".", "\\.")} \\(Records summary[^\\n]*level two, by path`), `${where}: named by path in the list`);
  }
  assert.equal(sentences.size, 1, "the same sentence in every shape");
});

/** A synthetic execution record (the fields the summary reads; the executor writes the whole record). */
function syntheticExecution(execId: string, index: number, produced: string[]): Record<string, unknown> {
  const at = (seconds: number) => new Date(Date.UTC(2026, 8, 29, 8, 0, 0) + seconds * 1000).toISOString();
  return { schemaVersion: 1, execId, tool: "python", requestedBy: "model", operation: { opId: execId, stageId: "derivation_execution" }, entrypoint: "working/run.py", args: [],
    status: "completed", registeredAt: at(index * 10), launchedAt: at(index * 10 + 1), endedAt: at(index * 10 + 2), exitCode: 0, exitSignal: null,
    produced: produced.map(file => ({ path: file, bytes: 8, sha256: "0".repeat(64), registered: true, change: "created" })), summary: "Python ran working/run.py and exited with code 0.", notes: [] };
}

test("M86 summary recovery: legacy small records without stream metadata accept unknown fields and non-ISO timestamps", async t => {
  const { root } = await newTask(t);
  const store = new FileRunStore(root), execId = "exec-m86-small-legacy";
  const record = syntheticExecution(execId, 1, ["working/legacy-output.csv"]);
  assert.equal(record.stdout, undefined);
  assert.equal(record.stderr, undefined);
  record.registeredAt = "legacy registration sequence";
  record.launchedAt = "legacy launch notation";
  record.endedAt = "legacy completion notation";
  record.futureMetadata = { arbitrary: "retained as originally recorded" };
  (record.produced as Record<string, unknown>[])[0].futureMetadata = { arbitrary: true };
  const recordPath = `run/executions/${execId}/record.json`;
  await store.writeJson(recordPath, record);
  const original = await store.readText(recordPath);

  const summary = await generateRecordsSummary({ root, callId: "call-00000000-0000-4000-8000-00000000abcd", stageId: "manuscript_draft", now: "2026-10-11T12:00:00.000Z" });
  const row = summary.split("\n").find(line => line.includes(`| ${execId} (`)) ?? "";
  assert.match(row, /working\/legacy-output\.csv/);
  assert.ok(row.includes(recordPath));
  assert.ok(summary.includes(`#### ${execId} (`), "the legacy run retains its recorded launch-settings entry");
  assert.doesNotMatch(summary, /## Records that could not be read/);
  assert.equal(await store.readText(recordPath), original, "summary generation does not reinterpret or rewrite legacy metadata");
});

for (const absent of [true, false]) {
  test(`M86 summary recovery: ${absent ? "omitted" : "null"} produced means output inventory not recorded, without none or uncomputed claims`, async t => {
    const { root } = await newTask(t);
    const store = new FileRunStore(root), execId = "exec-m86-unknown-outputs";
    const record = syntheticExecution(execId, 1, []);
    if (absent) delete record.produced;
    else record.produced = null;
    const recordPath = `run/executions/${execId}/record.json`;
    await store.writeJson(recordPath, record);
    const original = await store.readText(recordPath);

    const summary = await generateRecordsSummary({ root, callId: "call-00000000-0000-4000-8000-00000000abcd", stageId: "evidence_synthesis", now: "2026-10-11T12:00:00.000Z" });
    const section = summary.slice(summary.indexOf("## Program runs"), summary.indexOf("## Task files by origin class"));
    const row = section.split("\n").find(line => line.includes(`| ${execId} (`)) ?? "";
    assert.ok(row.includes(recordPath), "the run stays listed even though its produced-file inventory was not recorded");
    assert.match(row, /not recorded|unknown/, "absent output metadata is explicitly unknown");
    assert.doesNotMatch(row, /\| none \|/);
    assert.doesNotMatch(section, /was not computed by this task's programs/, "unknown output inventory cannot establish that a result was uncomputed");
    assert.ok(section.includes(`#### ${execId} (`));
    assert.doesNotMatch(summary, /## Records that could not be read/, "omitted legacy output inventory is not record corruption");
    assert.equal(await store.readText(recordPath), original);
  });
}

const malformedSummaryExecutions: [string, ((record: Record<string, unknown>) => void) | null | "absent"][] = [
  ["produced object", record => { record.produced = {}; }],
  ["numeric registration time", record => { record.registeredAt = 42; }],
  ["string arguments", record => { record.args = "bad"; }],
  ["non-string argument", record => { record.args = [42]; }],
  ["null operation", record => { record.operation = null; }],
  ["numeric operation call id", record => { record.operation = { opId: record.execId, callId: 42, stageId: "derivation_execution" }; }],
  ["numeric interpreter path", record => { record.interpreter = { path: 42 }; }],
  ["null JSON record", null],
  ["listed execution folder with absent record", "absent"],
];

for (const [description, corrupt] of malformedSummaryExecutions) {
  test(`M86 summary recovery: ${description} is isolated to its record while the valid neighbor and launch settings survive`, async t => {
    const { root } = await newTask(t);
    const store = new FileRunStore(root), goodId = "exec-m86-valid-neighbor", badId = "exec-m86-malformed-neighbor";
    const good = syntheticExecution(goodId, 1, ["working/valid-neighbor.csv"]);
    good.args = ["--fixture", "VALID_RECORDED_LAUNCH_ARGUMENT"];
    good.workingDirectory = "working";
    good.command = { flags: ["-u"], wrapper: "runpy", wrapperSha256: "1".repeat(64), shell: false };
    good.environment = { inherited: ["PATH"], set: ["TMPDIR"], blanked: [], localDirectories: "working/.runtime" };
    good.limits = { timeoutMs: 10_000, requestedTimeoutMs: null, configuredTimeoutMs: 10_000, outputBytes: 1_024 };
    const bad = syntheticExecution(badId, 2, ["working/malformed-neighbor.csv"]);
    if (typeof corrupt === "function") corrupt(bad);
    const goodPath = `run/executions/${goodId}/record.json`, badPath = `run/executions/${badId}/record.json`;
    await store.writeJson(goodPath, good);
    if (corrupt === "absent") await fs.mkdir(path.join(root, "run", "executions", badId), { recursive: true });
    else await store.writeJson(badPath, corrupt === null ? null : bad);
    const badBytes = () => store.exists(badPath).then(present => present ? store.readText(badPath) : null);
    const originals = await Promise.all([store.readText(goodPath), badBytes()]);

    const summary = await generateRecordsSummary({ root, callId: "call-00000000-0000-4000-8000-00000000abcd", stageId: "manuscript_draft", now: "2026-10-11T12:00:00.000Z" });
    const row = summary.split("\n").find(line => line.includes(`| ${goodId} (`)) ?? "";
    assert.match(row, /working\/valid-neighbor\.csv/);
    assert.ok(row.includes(goodPath));
    assert.ok(!summary.split("\n").some(line => line.includes(`| ${badId} (`)), "only the malformed record's row is left out");
    assert.match(summary, /1 execution record \(1 started a process;/);
    assert.match(summary, /1 execution record not read/);
    assert.match(summary, /## Records that could not be read/);
    const unreadable = summary.slice(summary.indexOf("## Records that could not be read"));
    assert.ok(unreadable.includes(badPath), "the exact failed record is explicitly discoverable");
    assert.ok(!unreadable.includes(goodPath), "the valid neighbor is not mislabeled unreadable");
    assert.ok(summary.includes(`#### ${goodId} (`) && !summary.includes(`#### ${badId} (`));
    assert.match(summary, /Recorded entrypoint and argument list: working\/run\.py; \["--fixture","VALID_RECORDED_LAUNCH_ARGUMENT"\]/);
    assert.match(summary, /Recorded launch components .*flags \["-u"\]/);
    assert.match(summary, /## Task files by origin class/);
    assert.deepEqual(await Promise.all([store.readText(goodPath), badBytes()]), originals, "summary recovery changes no original execution records and invents no absent record");
  });
}

for (const [field, malformed] of [["command", 42], ["environment", "bad"], ["limits", 42]] as const) {
  test(`M86 summary recovery: malformed optional ${field} withholds only launch settings and retains the execution and produced-file rows`, async t => {
    const { root } = await newTask(t);
    const store = new FileRunStore(root), goodId = "exec-m86-valid-settings", badId = "exec-m86-unavailable-settings";
    const good = syntheticExecution(goodId, 1, ["working/valid-settings.csv"]);
    good.args = ["VALID_LAUNCH_SETTINGS_NEIGHBOR"];
    const record = syntheticExecution(badId, 2, ["working/retained-result.csv"]);
    record[field] = malformed;
    const recordPath = `run/executions/${badId}/record.json`;
    await store.writeJson(`run/executions/${goodId}/record.json`, good);
    await store.writeJson(recordPath, record);
    const original = await store.readText(recordPath);

    const summary = await generateRecordsSummary({ root, callId: "call-00000000-0000-4000-8000-00000000abcd", stageId: "manuscript_review", now: "2026-10-11T12:00:00.000Z" });
    const row = summary.split("\n").find(line => line.includes(`| ${badId} (`)) ?? "";
    assert.match(row, /working\/retained-result\.csv/);
    assert.ok(row.includes(recordPath), "invalid optional settings do not erase the independently readable execution facts");
    assert.match(summary, /2 execution records \(2 started a process;/);
    assert.doesNotMatch(summary, /\d+ execution records? not read/, "the execution remains usable even if its optional settings have a diagnostic");
    assert.ok(summary.includes(`#### ${goodId} (`) && summary.includes("VALID_LAUNCH_SETTINGS_NEIGHBOR"));
    const heading = `#### ${badId} (`;
    const start = summary.indexOf(heading);
    assert.ok(start >= 0, "the affected settings keep their exact execution identity");
    const next = summary.indexOf("\n## ", start + heading.length);
    const settings = summary.slice(start, next < 0 ? undefined : next);
    assert.match(settings, /not available|unavailable|could not/i, "the optional settings subsection explicitly states that it could not be presented");
    assert.ok(settings.includes(recordPath));
    assert.doesNotMatch(settings, /flags undefined|wrapper undefined|inherited undefined|applied undefined|configured undefined/, "malformed settings must not be presented as complete undefined values");
    assert.equal(await store.readText(recordPath), original);
  });
}

test("M11a review: the program-runs sentence says that a result no run below produced was not computed by this task's programs only when the table lists every run; with runs beyond the bound or records not read it names what is left out and points to run/executions/", async t => {
  const { root } = await newTask(t);
  const write = async (execId: string, text: string) => {
    await fs.mkdir(path.join(root, "run", "executions", execId), { recursive: true });
    await fs.writeFile(path.join(root, "run", "executions", execId, "record.json"), text);
  };
  const generate = () => generateRecordsSummary({ root, callId: "call-00000000-0000-4000-8000-00000000abcd", stageId: "manuscript_review", now: "2026-09-29T12:00:00.000Z" });
  const complete = "a result, number or figure that no run below produced was not computed by this task's programs.";
  const section = (summary: string) => summary.slice(summary.indexOf("## Program runs"), summary.indexOf("## Task files by origin class"));

  // Every run listed: the sentence stands as it is.
  for (let index = 1; index <= 3; index++) await write(`exec-${String(index).padStart(4, "0")}`, JSON.stringify(syntheticExecution(`exec-${String(index).padStart(4, "0")}`, index, index === 3 ? ["working/core_value.csv"] : [])));
  const listed = section(await generate());
  assert.ok(listed.includes(complete), listed);
  assert.match(listed, /working\/core_value\.csv/);

  // 203 runs: the three earliest (one of them produced the core value) are beyond the bound of 200 rows.
  for (let index = 4; index <= 203; index++) await write(`exec-${String(index).padStart(4, "0")}`, JSON.stringify(syntheticExecution(`exec-${String(index).padStart(4, "0")}`, index, [])));
  const bounded = section(await generate());
  assert.equal(bounded.includes(complete), false, "no claim that a result no run below produced was not computed, while runs are left out");
  assert.doesNotMatch(bounded, /exec-0003|core_value/, "the early run is beyond the bound");
  assert.match(bounded, /the table below does not list the 3 earlier runs beyond the 200 listed, so a result, number or figure that no run below produced may still come from one of those; one that no run recorded in run\/executions\/ produced was not computed by this task's programs\./);
  assert.match(bounded, /The 3 earlier runs are not listed here; their records are in run\/executions\/\./);

  // A record that cannot be read (and one of a format the summary does not read): named, never taken as "no such run".
  await write("exec-0300", "{ not json");
  await write("exec-0301", JSON.stringify({ ...syntheticExecution("exec-0301", 301, []), schemaVersion: 2 }));
  const notRead = await generate();
  assert.match(section(notRead), /203 execution records \(203 started a process; by status: completed 203\), 2 execution records not read\./);
  assert.match(section(notRead), /the table below does not list the 3 earlier runs beyond the 200 listed, 2 runs whose record could not be read \(exec-0300, exec-0301\), so a result/);
  assert.match(notRead, /## Records that could not be read\n\nThese records could not be read when the summary was generated, so what they hold is missing above: run\/executions\/exec-0300\/record\.json, run\/executions\/exec-0301\/record\.json \(a record format this summary does not read\)\./);
});

// M12a part A (implementation plan M12a item 1; design R2): a file a run registered and a later registration replaced says where the
// copy of the run's bytes is (outputs/ beside its record) or that its record names none (a record made before copies were kept);
// a model's run whose call belongs to a pass a redo replaced (run/redo-history.jsonl) is marked "from a redone pass".
test("M12a part A: the program runs table says, for a file replaced later, that a copy of the run's bytes is beside its record (or that its record names none), and marks the runs of a pass a redo replaced", async t => {
  const { root } = await newTask(t);
  const store = new FileRunStore(root);
  const sha = (text: string) => createHash("sha256").update(text).digest("hex");
  const runs = [
    { execId: "call-00000000-0000-4000-8000-0000000000e1-op-01", callId: "call-00000000-0000-4000-8000-0000000000e1", file: "working/a.csv", kept: true },
    { execId: "call-00000000-0000-4000-8000-0000000000e2-op-01", callId: "call-00000000-0000-4000-8000-0000000000e2", file: "working/b.csv", kept: false },
  ];
  for (const [index, run] of runs.entries()) {
    const record = syntheticExecution(run.execId, index + 1, []);
    const recordPath = `run/executions/${run.execId}/record.json`;
    record.operation = { opId: run.execId, callId: run.callId, stageId: "program_execution" };
    record.produced = [{ path: run.file, bytes: 4, sha256: sha("old\n"), registered: true, change: "created", ...(run.kept ? { keptAt: `run/executions/${run.execId}/outputs/${run.file}` } : {}) }];
    await store.writeJson(recordPath, record);
    // The copy the record names is on disk (M12a review, finding 18: the summary says it is in outputs/ only then).
    if (run.kept) await store.writeText(`run/executions/${run.execId}/outputs/${run.file}`, "old\n");
    await registerFiles(store, [{ path: run.file, origin: "program_output", requestedBy: "model", bytes: Buffer.from("old\n"), execution: { recordPath } }], "2026-10-02T08:00:00.000Z");
    // A later write replaced it.
    await registerFiles(store, [{ path: run.file, origin: "model_written", requestedBy: "model", bytes: Buffer.from("new\n") }], "2026-10-02T09:00:00.000Z");
  }
  await store.appendLine("run/redo-history.jsonl", JSON.stringify({ schemaVersion: 1, redoId: "redo-1", stageId: "program_execution", requestedAt: "2026-10-02T10:00:00.000Z", completedAt: "2026-10-02T10:00:01.000Z",
    historyDirectory: "history/redo-01", deliveryPath: "history/redo-01/delivery.json", deliveredAt: null, supersededCallIds: [runs[0].callId],
    researchNote: { restoredFrom: "run/current-research.md", restoredSha256: "0".repeat(64), keptAtRedo: null }, anchorKeptAs: null }));
  const summary = await generateRecordsSummary({ root, callId: "call-00000000-0000-4000-8000-00000000abcd", stageId: "computation_review", now: "2026-10-02T12:00:00.000Z" });
  const rowOf = (execId: string) => summary.split("\n").find(line => line.includes(`| ${execId} (`)) ?? "";
  assert.match(rowOf(runs[0].execId), /\(model request, from a redone pass\)/);
  assert.match(rowOf(runs[0].execId), /working\/a\.csv \(replaced later: its content now is not this run's; a copy of this run's bytes is in outputs\/ beside its record\)/);
  assert.match(rowOf(runs[1].execId), /\(model request\) \|/, "a run of the current pass is not marked");
  assert.match(rowOf(runs[1].execId), /working\/b\.csv \(replaced later: its content now is not this run's; its record names no copy\)/);
  assert.match(summary, /A run marked "from a redone pass" was made in a pass of its stage that a redo replaced; its results belong to that earlier pass\./);
  assert.match(summary, /Beside a record that names them are the run's receipt \(receipt\.md\), the copy of its script as it started \(source\/\) and copies of the bytes it left in the files it registered \(outputs\/\)/);
});

// M12a review (finding 18): the table said "a copy of this run's bytes is in outputs/ beside its record" whenever the record names a copy
// (keptAt), never looking at the disk, while the replacement notes of a run (tools/python.ts whereKept) and level two of the same request
// say of a copy deleted since that it is not on disk now (the rule of the part A second review, finding 6: only what is known now).
test("M12a review (finding 18): for a file replaced later, the program runs table says that the copy its record names is in outputs/ only when it is on disk now; a copy deleted since is said to be not on disk now, one that cannot be looked up now to be not checked", async t => {
  const { root } = await newTask(t);
  const store = new FileRunStore(root);
  const sha = (text: string) => createHash("sha256").update(text).digest("hex");
  const runs = [
    { execId: "call-00000000-0000-4000-8000-0000000000f1-op-01", file: "working/kept.csv", copy: "on disk" },
    { execId: "call-00000000-0000-4000-8000-0000000000f2-op-01", file: "working/gone.csv", copy: "deleted" },
    { execId: "call-00000000-0000-4000-8000-0000000000f3-op-01", file: "working/unchecked.csv", copy: "not looked up" },
  ] as const;
  for (const [index, run] of runs.entries()) {
    const record = syntheticExecution(run.execId, index + 1, []);
    const recordPath = `run/executions/${run.execId}/record.json`;
    const keptAt = `run/executions/${run.execId}/outputs/${run.file}`;
    record.produced = [{ path: run.file, bytes: 4, sha256: sha("old\n"), registered: true, change: "created", keptAt }];
    await store.writeJson(recordPath, record);
    await store.writeText(keptAt, "old\n");
    // Deleted since (outside the application); or its outputs/ is a file now, so the copy cannot be looked up (a parent that is not a directory).
    if (run.copy === "deleted") await fs.rm(path.join(root, ...keptAt.split("/")));
    if (run.copy === "not looked up") {
      await fs.rm(path.join(root, "run", "executions", run.execId, "outputs"), { recursive: true });
      await fs.writeFile(path.join(root, "run", "executions", run.execId, "outputs"), "not a directory\n");
    }
    await registerFiles(store, [{ path: run.file, origin: "program_output", requestedBy: "model", bytes: Buffer.from("old\n"), execution: { recordPath } }], "2026-10-02T08:00:00.000Z");
    await registerFiles(store, [{ path: run.file, origin: "model_written", requestedBy: "model", bytes: Buffer.from("new\n") }], "2026-10-02T09:00:00.000Z");
  }
  const summary = await generateRecordsSummary({ root, callId: "call-00000000-0000-4000-8000-00000000abcd", stageId: "computation_review", now: "2026-10-02T12:00:00.000Z" });
  const rowOf = (execId: string) => summary.split("\n").find(line => line.includes(`| ${execId} (`)) ?? "";
  const replaced = "(replaced later: its content now is not this run's; ";
  assert.ok(rowOf(runs[0].execId).includes(`working/kept.csv ${replaced}a copy of this run's bytes is in outputs/ beside its record)`), rowOf(runs[0].execId));
  assert.ok(rowOf(runs[1].execId).includes(`working/gone.csv ${replaced}its record names a copy in outputs/, not on disk now)`), rowOf(runs[1].execId));
  assert.ok(rowOf(runs[2].execId).includes(`working/unchecked.csv ${replaced}its record names a copy in outputs/; whether it is on disk could not be checked now)`), rowOf(runs[2].execId));
  for (const execId of [runs[1].execId, runs[2].execId]) assert.ok(!rowOf(execId).includes("is in outputs/"), rowOf(execId));
  assert.doesNotMatch(summary, /\[cut here/, "each cell is shown whole");
});

// M12a review fix batch 10 (recheck of findings 4 and 19): in a linked run, the paragraph on the inherited stages' program runs speaks of
// "the table below" only when this task's table of runs follows; with no run of its own it names this section (the next table in the
// summary is the files by origin class). One inherited stage is said as one.
test("M12a review fix batch 10 (recheck of findings 4 and 19): a linked run's paragraph on inherited program runs points to the table below only when this task's runs table follows, and says one inherited stage as one", async t => {
  const { root } = await newTask(t);
  const statePath = path.join(root, "run", "state.json");
  const inherit = async (stages: string[]) => {
    const state = JSON.parse(await fs.readFile(statePath, "utf8")) as { position: Record<string, unknown> };
    state.position = { ...state.position, stageId: LIGHTWEIGHT_STAGES[stages.length].id, delivered: [], inherited: stages };
    await fs.writeFile(statePath, JSON.stringify(state));
  };
  const generate = () => generateRecordsSummary({ root, callId: "call-00000000-0000-4000-8000-00000000abcd", stageId: "computation_review", now: "2026-10-03T12:00:00.000Z" });
  const section = (summary: string) => summary.slice(summary.indexOf("## Program runs"), summary.indexOf("## Task files by origin class"));
  // One inherited stage, no run of its own: no table follows. M12a review fix batch 11: the inherited call records hold a program request
  // of the model in that stage, and the clause on it says "that stage" too (before: "in those stages").
  await inherit(["reference_intake"]);
  const inheritedCall = "call-00000000-0000-4000-8000-0000000000c1";
  const callDir = path.join(root, "inherited", "calls", inheritedCall);
  await fs.mkdir(path.join(callDir, "ops"), { recursive: true });
  await fs.writeFile(path.join(callDir, "tool-round.json"), JSON.stringify({ schemaVersion: 1, callId: inheritedCall, stageId: "reference_intake", segments: [], at: "2026-10-03T11:00:00.000Z",
    blockForms: ["json"], entries: [{ position: 1, tool: "python", executable: true, params: { entrypoint: "working/main.py" }, problems: [], adjustments: [], defects: [] }],
    outsidePath: `calls/${inheritedCall}/outside-text.md`, offeredTools: ["python"], notes: [] }));
  await fs.writeFile(path.join(callDir, "ops", "01.json"), JSON.stringify({ schemaVersion: 1, callId: inheritedCall, position: 1, status: "result_saved",
    history: [{ status: "result_saved", at: "2026-10-03T11:00:01.000Z" }], result: { outcome: "completed", summary: "Synthetic fixture; no program ran." } }));
  const one = section(await generate());
  assert.ok(one.includes("This task is a linked run: its first stage, 01 Reference Intake, was inherited from the origin task named in the inheritance list. "
    + "Program runs of that stage (requested by the model or by the user) were made in the task that delivered it and are recorded there: execution records are not inherited, "
    + "so this section lists only this task's own runs, and no result of an inherited stage is shown to be uncomputed by its runs not being listed here. "
    + "The inherited call records (inherited/calls/) hold 1 program request of the model in that stage (by stage: 01 Reference Intake 1; by outcome: completed 1)."), one);
  assert.ok(!one.includes("those stages"), "one inherited stage is never 'those stages'");
  assert.ok(!one.includes("the table below") && !one.includes("| Stage | Execution |"), "no table is spoken of, and none follows");
  assert.ok(one.includes("This linked run itself has requested or executed no program run since it was created."));
  // Two inherited stages and a run of its own: the table follows, and the paragraph points to it.
  await inherit(["reference_intake", "source_resolution_digest"]);
  await fs.mkdir(path.join(root, "run", "executions", "exec-0001"), { recursive: true });
  await fs.writeFile(path.join(root, "run", "executions", "exec-0001", "record.json"), JSON.stringify(syntheticExecution("exec-0001", 1, [])));
  const two = section(await generate());
  assert.ok(two.includes("This task is a linked run: its first 2 stages, up to 02 Source Resolution / Source Digest, were inherited from the origin task named in the inheritance list. "
    + "Program runs of those stages (requested by the model or by the user) were made in the task that delivered each stage and are recorded there: execution records are not inherited, "
    + "so the table below lists only this task's own runs, and no result of an inherited stage is shown to be uncomputed by its absence from it. "
    + "The inherited call records (inherited/calls/) hold 1 program request of the model in those stages (by stage: 01 Reference Intake 1; by outcome: completed 1)."), two);
  assert.ok(two.includes("| Stage | Execution |"), "the table follows");
});

// M13a part C (implementation plan M13a item 3; design R13, V4; decisions D19, D20, D22): the section on the references of the current
// manuscript. Constructed deliveries (helpers/manuscriptPdf.ts): the draft's body as the manuscript, then Manuscript Review with
// paper.tex and refs.bib; a search the task recorded; a user's edit of the .bib through the engine.
test("M13a part C (decision D19): the section on the references of the current manuscript and their access in this task's records goes with the requests prepared with a current manuscript (not before it), after the retrieval section; it names the manuscript's files with the labels of the request, follows a user's edit of the .bib, gives the same bytes for the same records, never begins a row with \"[\", and when it cannot be made it is one sentence and the rest of the summary is as before", async t => {
  const paper = "\\documentclass{revtex4-2}\n\\begin{document}\nSee \\cite{fixture}.\n\\bibliography{refs}\n\\end{document}\n";
  const { root } = await constructedManuscriptTask(t, { stageId: "manuscript_draft", deliveredAt: "2026-10-04T09:00:00.000Z", body: "# A constructed draft\n\nNo reference list.\n" });
  await constructManuscriptDelivery(root, { stageId: "manuscript_review", files: [{ givenName: "paper.tex", content: paper }, { givenName: "refs.bib", content: "@misc{fixture, title = {A fixture}}\n" }] });
  const at = "2026-10-04T12:00:00.000Z";
  const generate = (stageId: string, options?: Parameters<typeof generateRecordsSummary>[1]) => generateRecordsSummary({ root, callId: "call-00000000-0000-4000-8000-00000000abcd", stageId, now: at }, options);
  const section = (summary: string): string | null => {
    const start = summary.indexOf(`${REFERENCES_SECTION_HEADING}\n`);
    return start < 0 ? null : summary.slice(start, summary.indexOf("\n## ", start + 1));
  };
  for (const stageId of ["derivation_review", "computation_review", "evidence_synthesis", "manuscript_draft"]) assert.equal(section(await generate(stageId)), null, `no current manuscript before ${stageId}`);
  assert.equal(section(await generate("manuscript_review")), `${REFERENCES_SECTION_HEADING}\n\nThe current manuscript, as the labels of this request's materials name it:\n`
    + `- stages/22-manuscript_draft/body.md: Current manuscript (Stage 22 Manuscript Draft, registered 2026-10-04T09:00:00.000Z), file\n\n${REFERENCE_ACCESS_EXPLANATION}\n\n${NO_REFERENCE_LIST}\n`,
  "Manuscript Review's request: the draft's body, which has no reference list");
  const files = (edit: string) => `- stages/23-manuscript_review/files/paper.tex: Current manuscript (Stage 23 Manuscript Review, registered 2026-10-04T10:00:00.000Z), file\n`
    + `- stages/23-manuscript_review/files/refs.bib: Current manuscript (Stage 23 Manuscript Review, registered 2026-10-04T10:00:00.000Z${edit}), file\n`;
  const journal = await generate("journal_fit_review");
  const first = section(journal)!;
  assert.ok(first.startsWith(`${REFERENCES_SECTION_HEADING}\n\nThe current manuscript, as the labels of this request's materials name it:\n${files("")}\n${REFERENCE_ACCESS_EXPLANATION}\n\n`), first);
  assert.match(first, /\n\| fixture \| A fixture \| — \| not matched \| the entry writes no arXiv identifier or DOI \|\n/);
  assert.ok(journal.indexOf("## Retrieval (search, acquire, extract_source)") < journal.indexOf(REFERENCES_SECTION_HEADING) && journal.indexOf(REFERENCES_SECTION_HEADING) < journal.indexOf("## Program runs"));
  assert.equal(await generate("journal_fit_review"), journal, "the same records give the same bytes");
  assert.equal(section(await generate("final_report")), first, "the Final Report's request too");

  // A search the task recorded, and the user's edit of the .bib: the next request's section names the edit and the new entry with its level.
  const listing = "sources/search-arxiv-s1/results.md";
  const text = "# arXiv search results\n\nQuery: synthetic\n\n## 1. Found\narXiv 2101.00161v1 · https://arxiv.org/abs/2101.00161v1\nAbstract: Synthetic.\n";
  await fs.mkdir(path.join(root, path.dirname(listing)), { recursive: true });
  await fs.writeFile(path.join(root, listing), text);
  await registerFiles(new FileRunStore(root), [{ path: listing, origin: "retrieved", requestedBy: "model", bytes: Buffer.from(text),
    retrieval: { mode: "injected_test", url: "https://export.arxiv.org/api/query?search_query=synthetic", obtainedAt: at, representation: "search results (metadata and abstracts)" } }], at);
  const engine = await restart(root);
  const edited = "@misc{fixture, title = {A fixture}}\n\n@article{[found, title = {Found}, eprint = {2101.00161}}\n";
  assert.equal((await engine.editFile({ path: "stages/23-manuscript_review/files/refs.bib", content: edited })).edit?.kind, "saved");
  const changed = section(await generate("journal_fit_review"))!;
  assert.ok(changed.includes(files("; user edit version 2 saved ").replace(/saved \), file\n$/, "saved ")), changed);
  assert.match(changed, /refs\.bib: Current manuscript \(Stage 23 Manuscript Review, registered 2026-10-04T10:00:00\.000Z; user edit version 2 saved [^)]+\), file\n/);
  assert.ok(changed.includes(`\n| key [found | Found | arXiv 2101.00161 | search record with abstract | 1 search record (1 with abstract): ${listing} |\n`), changed);
  assert.ok(changed.split("\n").filter(line => line.startsWith("| ")).every(line => !/^\| [[*]/.test(line)), "no row begins with [ or *");
  assert.doesNotMatch(changed, /<br/i);

  // The matching fails: one sentence (no absolute path of this machine), and every other part of the summary as it is without the failure.
  const whole = await generate("journal_fit_review");
  const failed = await generate("journal_fit_review", { matchReferences: async () => { throw new Error(`synthetic failure reading ${path.join(root, "x.bib")}`); } });
  assert.equal(section(failed), `${REFERENCES_SECTION_HEADING}\n\nThe references of the current manuscript could not be matched (synthetic failure reading x.bib); the rest of this summary is not affected.\n`);
  assert.equal(failed.replace(section(failed)!, ""), whole.replace(section(whole)!, ""));
  // The delivery record that decides the current manuscript cannot be read: not determined, said so (decision D4), nothing matched.
  await fs.writeFile(path.join(root, "stages/23-manuscript_review/delivery.json"), "{ not json");
  const undetermined = section(await generate("journal_fit_review"))!;
  assert.ok(undetermined.startsWith(`${REFERENCES_SECTION_HEADING}\n\nThe current manuscript cannot be determined: stages/23-manuscript_review/delivery.json could not be read (it is not JSON (`), undetermined);
  assert.ok(undetermined.endsWith("), so no reference is matched.\n"), undetermined);
});
