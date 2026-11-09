// Prompt bearing of the Data & Derivation stages 09-16 under the current definition (implementation plan M11a item 6 and the
// revision procedure's prompt-bearing check "含第 9–16 段"; charter 3.1, 5, 7, 8.1). The real engine drives Data-Need Check to
// Calculation-Need Check after a constructed Source and Idea segment, with the M7 source tools (an injected transport that refuses
// every request) and program execution (tools/python.ts over fake program processes, helpers/fakePrograms.ts), each stage with one
// tool round and then a delivery (constructed). Every actual request is checked for: the line naming the next stage (M10b P1);
// the stage task text, with its sentence on mechanical checks by program where the stage has one and the capability of running
// Python programs; the duty blocks wired to the stage; the tools offered with the definition's catalogue text and the task's note
// for python; the capability block naming the python tool. The level-two materials of the definition: Data Intake Validation
// gives the data files the stage starts from by path, size and labelled head and tail lines (M11a item 2), not a text file and
// not a data file its own tool round wrote; Derivation Review gives the body and the files of Derivation Execution and the
// records summary (M11a items 2 and 3), and (M11a review fix, batch 2: definition parts "programs"; charter 5, level two
// "程序源码及其输出", and 8.1) the program runs of Derivation Execution that started a process: the script each ran (saying whether
// it still has the bytes the run started from, and listed as not found when it is gone), its standard output and, when not
// empty, its standard error as logs, and the data files it wrote; a text file a run wrote, a run that never started and the
// runs of another stage stay out of level two. M12a part A (decisions D3, D4, D5, D7): a script the file no longer holds (rewritten
// or removed) is given as the copy its run kept when it started; every file a run registered is at level two (a text file as head
// and tail, complete when they cover it); each run's receipt goes complete; every item names its run; a run recorded before copies
// and receipts were kept (here a record rewritten to that form) is given as the file is now, saying that write_file keeps the
// versions it replaced, with its record listed by path. Part A review (findings 1-3): a removed script is listed at level two as not
// found (no absolute path reaches the request), the script file names a run only when one started from its bytes as they are now, and
// a file whose registration the user marked unused is given as its run's copy (or, with none, as the file while it holds the run's
// bytes), saying so. Set LW_PROMPT_EVIDENCE to keep every request (data-NN-<id>-<k>.md).
import "../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { LIGHTWEIGHT_FLOW } from "../../src/generated/lightweightFlow.generated.js";
import { callPaths, type InputInventory } from "../../src/lightweight/calls.js";
import type { DeliveryRecord } from "../../src/lightweight/commit.js";
import { stageBlocks } from "../../src/lightweight/commonBlocks.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import { createLinkedRun } from "../../src/lightweight/linkedRun.js";
import { readReadingRecords, registerFiles } from "../../src/lightweight/provenance.js";
import { generateRecordsSummary } from "../../src/lightweight/recordsSummary.js";
import { programRunText, sha256 } from "../../src/lightweight/materials.js";
import { nextStageLine } from "../../src/lightweight/request.js";
import { LIGHTWEIGHT_STAGES, stageDirectory, stageIndex, stageLabel, type StageId } from "../../src/lightweight/stages.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import { CompositeTools } from "../../src/lightweight/tools/composite.js";
import { executionPaths, forgetProgramRuntime, type ExecutionRecord } from "../../src/lightweight/tools/python.js";
import { SourceTools } from "../../src/lightweight/tools/sources.js";
import type { ToolName } from "../../src/lightweight/toolRequests.js";
import { constructedAnswer } from "./helpers/constructed.js";
import { FakePrograms, type FakeScript } from "./helpers/fakePrograms.js";
import { ScriptedProvider } from "./helpers/scriptedProvider.js";
import { structuredAnswer, toolBlock } from "./helpers/scriptedTools.js";
import { assertExecutionCorrespondence, assertInvariants, assertRequestRecords, callIdsOnDisk, exists, markRegistrationUnused, newTask, readBytes, readDelivery, readJson, readText, restart, snapshotChanges, snapshotTree } from "./helpers/taskFixture.js";

const DATA_STAGES: readonly StageId[] = ["data_need_check", "data_contract", "data_auto_acquisition", "data_intake_validation", "derivation_plan", "derivation_execution", "derivation_review", "calculation_need_check"];
const FIXTURE = "SYNTHETIC DATA-STAGE FIXTURE - NOT RESEARCH";
const refusingFetch = (async () => { throw new Error("prompt-bearing fixture: no network"); }) as typeof fetch;
type Definition = { version: string; stageTexts: Record<string, string>; commonTexts: Record<string, string>;
  tools: { catalogue: { name: string; description: string; params: { key: string; required: boolean; description: string }[]; example: unknown }[] } };
/** The stages whose text names mechanical checks by program (M11a item 6), and the words of each. */
const MECHANICAL: Partial<Record<StageId, RegExp>> = {
  data_need_check: /what can be checked mechanically, .* is preferably checked by actually running a short program/,
  // M11a review fix, batch 8 (finding idx 7): Data Contract too; a conversion or normalization it fixes is a step checked by program.
  data_contract: /when running Python programs is offered, what can be checked mechanically, for example a conversion or normalization fixed here, is preferably checked by actually running a short program/,
  data_intake_validation: /Checks that can be done mechanically \(units, ranges, totals, internal consistency, agreement with values quoted in the source\) are preferably done by actually running a program when running Python programs is offered/,
  derivation_plan: /a step that can be checked mechanically is best planned to be checked by running a program/,
  derivation_execution: /Steps that can be checked mechanically \(simplification, expansion, change of variables, limits, special cases\) are best checked by actually running a program when running Python programs is offered/,
  derivation_review: /Steps that can be checked mechanically are preferably checked by actually running a program when running Python programs is offered/,
};

/** Each stage's tool round: what it reads, writes and runs. */
function roundOf(stageId: StageId): unknown[] {
  switch (stageId) {
    case "data_auto_acquisition": return [{ tool: "write_file", path: "working/obtained.csv", content: `x,y\n${Array.from({ length: 120 }, (_, index) => `${index},${index * index}`).join("\n")}\n` },
      { tool: "write_file", path: "working/acquisition-notes.txt", content: `${FIXTURE}: notes, not a data file.\n` }];
    case "data_intake_validation": return [{ tool: "write_file", path: "working/check.py", content: "print('checked')\n" }, { tool: "python", entrypoint: "working/check.py" }];
    // Review fix, batch 2: a script run and kept, a script rewritten after its run, a script run and then removed, and a run that never starts.
    case "derivation_execution": return [{ tool: "write_file", path: "working/limit.py", content: "print('limit')\n" }, { tool: "python", entrypoint: "working/limit.py" },
      { tool: "write_file", path: "working/series.py", content: "print('series, first version')\n" }, { tool: "python", entrypoint: "working/series.py" },
      { tool: "write_file", path: "working/series.py", content: "print('series, second version')\n" },
      { tool: "write_file", path: "working/gone.py", content: "print('gone')\n" }, { tool: "python", entrypoint: "working/gone.py" },
      { tool: "python", entrypoint: "working/never-written.py" },
      // M12a part A: a script whose record is rewritten below to the form of a record made before copies and receipts were kept.
      { tool: "write_file", path: "working/legacy.py", content: "print('legacy, first version')\n" }, { tool: "python", entrypoint: "working/legacy.py" },
      { tool: "write_file", path: "working/legacy.py", content: "print('legacy, second version')\n" }];
    default: return [{ tool: "read_file", path: "run/current-research.md", find: "research" }];
  }
}

test("Data & Derivation stages 09-16 under the current definition with the real source tools and program execution: the next stage, stage texts with mechanical checks by program, duty blocks, catalogue with python, and the level-two materials of Data Intake Validation (data files by head and tail) and Derivation Review (the derivation, its files and the records summary) (constructed)", async t => {
  forgetProgramRuntime();
  const definition = LIGHTWEIGHT_FLOW as unknown as Definition;
  const { root, tasksRoot } = await newTask(t, { userGoal: { focusOrExclusions: `${FIXTURE}: no research.` } });
  const before = new ScriptedProvider(constructedAnswer);
  const first = await LightweightEngine.open(root, { provider: before });
  await first.setStopBoundary("research_target_contract");
  for (let step = 0; step < 8; step++) assert.equal((await first.advance()).rejection, undefined);
  // A data file the user added (a data file the stages start from) and a text file (not a data file).
  const store = new FileRunStore(root);
  const upload = "uploads/file-00000000-0000-4000-8000-0000000000d1/user-table.csv";
  const uploadBytes = Buffer.from(`a,b\n${Array.from({ length: 200 }, (_, index) => `${index},${2 * index}`).join("\n")}\n`);
  await store.writeText(upload, uploadBytes);
  await registerFiles(store, [{ path: upload, origin: "user_provided", requestedBy: "user", bytes: uploadBytes, originalName: "user-table.csv", note: "Fixture upload." }], "2026-09-29T10:00:00.000Z");
  const programs = new FakePrograms();
  programs.script = (entrypoint): FakeScript => (entrypoint.endsWith("limit.py")
    ? { stdout: "limit holds\n", stderr: "synthetic warning on standard error\n", files: { "limit.csv": "n,value\n1,0.5\n", "limit-notes.txt": "a text result\n", "limit-draft.txt": "a draft marked unused later\n" }, exit: 0 }
    : entrypoint.endsWith("series.py") ? { stdout: "series output of the first version\n", exit: 0 }
      : entrypoint.endsWith("gone.py") ? { stdout: "output of a script removed later\n", exit: 2 }
        : entrypoint.endsWith("legacy.py") ? { stdout: "legacy output\n", files: { "legacy.csv": "k,v\nlegacy,1\n" }, exit: 0 }
        : { stdout: "checked\n", files: { "checked.csv": "column,status\nx,ok\n" }, exit: 0 });
  const tools = new CompositeTools([new SourceTools({ cacheRoot: null, fetch: refusingFetch, retryDelaysMs: [] }), programs.tools()]);
  const requests: { callId: string; stageId: StageId; requestText: string }[] = [];
  const author = new ScriptedProvider(request => {
    requests.push(request);
    if (!request.requestText.includes("## Tool rounds of this stage")) return { text: toolBlock(roundOf(request.stageId)), finishReason: "stop", usage: { inputTokens: 1, outputTokens: 1 } };
    if (request.stageId === "derivation_execution")
      return { text: structuredAnswer({ body: `${FIXTURE}\nThe derivation, step by step.\n`, note: `${FIXTURE}\nNote after the derivation.\n`, files: [{ name: "derivation.tex", content: "% synthetic derivation attachment\n" }] }), finishReason: "stop" };
    return constructedAnswer(request);
  });
  const engine = await LightweightEngine.open(root, { provider: author, tools, recordsSummary: generateRecordsSummary });
  // Stop after Derivation Execution to remove one of its scripts (a program can remove files of working/), then go on.
  await engine.setStopBoundary("derivation_execution");
  for (let step = 0; step < 20 && !(await engine.getState()).position?.delivered.includes("derivation_execution"); step++) assert.equal((await engine.advance()).rejection, undefined);
  await fs.rm(path.join(root, "working", "gone.py"));
  // M12a part A (decision D7's fallback): the legacy.py run's record as one made before copies and receipts were kept.
  for (const name of await fs.readdir(path.join(root, "run", "executions"))) {
    const legacy = await readJson<ExecutionRecord>(root, executionPaths(name).record);
    if (legacy.entrypoint !== "working/legacy.py") continue;
    delete legacy.entrypointCopy;
    delete legacy.receipt;
    for (const file of legacy.produced) delete file.keptAt;
    await new FileRunStore(root).writeJson(executionPaths(name).record, legacy);
    for (const kept of [executionPaths(name).source, executionPaths(name).outputs, executionPaths(name).receipt]) await fs.rm(path.join(root, ...kept.split("/")), { recursive: true, force: true });
  }
  // M12a part A review (finding 1): the user marks two files a run registered unused (their bytes stay): one whose run kept a copy,
  // one whose (rewritten, older) record names none.
  await markRegistrationUnused(root, "working/limit-draft.txt", "2026-09-29T11:00:00.000Z");
  await markRegistrationUnused(root, "working/legacy.csv", "2026-09-29T11:00:01.000Z");
  await engine.setStopBoundary("calculation_need_check");
  for (let step = 0; step < 20 && !(await engine.getState()).position?.delivered.includes("calculation_need_check"); step++) assert.equal((await engine.advance()).rejection, undefined);
  assert.deepEqual((await engine.getState()).position?.delivered.slice(8), [...DATA_STAGES]);
  const offered = tools.tools as readonly ToolName[];
  assert.ok(offered.includes("python"));
  const evidence = process.env.LW_PROMPT_EVIDENCE;
  if (evidence) await fs.mkdir(evidence, { recursive: true });
  const counts = new Map<StageId, number>();
  const realRoot = await fs.realpath(root);
  for (const request of requests) {
    const k = (counts.get(request.stageId) ?? 0) + 1;
    counts.set(request.stageId, k);
    if (evidence) await fs.writeFile(path.join(evidence, `data-${String(stageIndex(request.stageId) + 1).padStart(2, "0")}-${request.stageId}-${k}.md`), request.requestText);
    const text = request.requestText;
    const where = `${request.stageId} request ${k}`;
    const [line1, line2] = text.split("\n\n");
    assert.equal(line1, `AutoPhysicist lightweight flow ${definition.version}: stage ${stageIndex(request.stageId) + 1} of 25, ${stageLabel(request.stageId)} (${request.stageId})`, where);
    const next = LIGHTWEIGHT_STAGES[stageIndex(request.stageId) + 1];
    assert.equal(line2, `Next stage: stage ${stageIndex(next.id) + 1} of 25, ${stageLabel(next.id)} (${next.id}).`, `${where}: M10b P1`);
    assert.ok(text.includes(definition.stageTexts[request.stageId].trimEnd()), `${where}: its stage task text`);
    const mechanical = MECHANICAL[request.stageId];
    if (mechanical) assert.match(definition.stageTexts[request.stageId], mechanical, `${where}: mechanical checks by program`);
    // Plan M11a item 6 (review fix, batch 8, finding idx 7): every stage 09-16 names the capability as running Python programs.
    assert.match(definition.stageTexts[request.stageId], /running Python programs is offered/, `${where}: the capability is named as running Python programs`);
    assert.doesNotMatch(definition.stageTexts[request.stageId], /running programs is offered/, `${where}: no older wording`);
    for (const block of stageBlocks(request.stageId).filter(name => !["capabilities", "budget", "format"].includes(name)))
      assert.ok(text.includes(definition.commonTexts[block].trimEnd().split("\n")[0]), `${where}: block ${block}`);
    assert.ok(text.includes("## Increment and result position"), `${where}: the increment block`);
    assert.ok(text.includes("Keep the validity of a result, its useful addition over the closest work and the evidence for that addition separate"), `${where}: correctness is not a contribution verdict`);
    if (request.stageId === "derivation_review") {
      assert.ok(text.includes("## Review criteria") && text.includes("when running Python programs is offered;"), `${where}: review criteria name the capability`);
      assert.match(text, /reconstruct the factors connecting source conventions to the adopted ones before using reduced units/);
      assert.match(text, /Where applicable, check a source and its conjugate observable together through their coupling or work term/);
      assert.match(text, /setting constants to one must not hide a mismatch/);
    }
    assert.ok(text.includes("code written in your answer or in a file block is saved as written and runs only through the python tool (Python programs), when it is offered."), `${where}: capabilities`);
    for (const spec of definition.tools.catalogue) {
      const listed = `- ${spec.name}: ${spec.description} Parameters: ${spec.params.map(param => `${param.key} (${param.required ? "required" : "optional"}: ${param.description})`).join("; ")}. Example: ${JSON.stringify(spec.example)}`;
      assert.equal(text.includes(listed), offered.includes(spec.name as ToolName), `${where}: ${spec.name}`);
    }
    assert.match(text, /- python: [^\n]+\n {2}In this task: the interpreter detected in the settings \(none is configured for this task\); working directory working\/; program time limit 3,600,000 ms; output limit 1,048,576 bytes/, `${where}: the python note`);
    if (k === 2) assert.match(text, /### Tool round 1 \(answer of call/, `${where}: the tool round comes back`);
    // M12a part A review (finding 2): no absolute path of the machine in any request. The removed working/gone.py (registered by
    // write_file) was listed by Derivation Review and Calculation-Need Check with the operating system's error text, which named it.
    for (const absolute of new Set([root, realRoot, root.replaceAll("\\", "/"), realRoot.replaceAll("\\", "/")]))
      assert.ok(!text.toLowerCase().includes(absolute.toLowerCase()), `${where}: no ${absolute} in the request`);
    assert.doesNotMatch(text, /(?:^|[\s('"`])[A-Za-z]:[\\/]/m, `${where}: no drive-letter path in the request`);
  }
  assert.deepEqual([...counts.values()], Array(8).fill(2), "one tool round and one delivery per stage");

  // Data Intake Validation (M11a item 2): the data files the stage starts from at level two by path, size and labelled head and tail lines.
  const intake = requests.filter(request => request.stageId === "data_intake_validation");
  for (const [index, request] of intake.entries()) {
    const inventory = await readJson<InputInventory>(root, callPaths(request.callId).inputs);
    const at = (relative: string) => inventory.entries.find(entry => entry.path === relative);
    assert.deepEqual([at(`${stageDirectory("data_auto_acquisition")}/body.md`)?.level, at(`${stageDirectory("data_auto_acquisition")}/body.md`)?.delivery], [2, "provided"], "the previous stage's body");
    for (const [relative, rows] of [["working/obtained.csv", 121], [upload, 201]] as const) {
      assert.deepEqual([at(relative)?.level, at(relative)?.fileType, at(relative)?.delivery], [2, "data", "partial"], `${relative}: a data file at level two, head and tail`);
      assert.ok(request.requestText.includes(`: ${relative} (data file, `) && request.requestText.includes(`head lines 1-40 and tail lines ${rows - 39}-${rows} of ${rows})`), `${relative}: path, size and the labelled ranges`);
      assert.ok(request.requestText.includes(`----- begin lines 1-40 of ${relative}`) && request.requestText.includes(`----- end lines ${rows - 39}-${rows} of ${relative} -----`));
    }
    assert.deepEqual([at("working/acquisition-notes.txt")?.level, at("working/acquisition-notes.txt")?.delivery], [3, "path_only"], "a text file is not a data file");
    if (index === 1) assert.deepEqual([at("working/checked.csv")?.level, at("working/checked.csv")?.delivery], [3, "path_only"], "a data file the stage's own round wrote stays at level three");
  }
  // Derivation Review (M11a items 2, 3): the body and the files of Derivation Execution, and the records summary, at level two.
  // Review fix, batch 2 (definition parts "programs"): the program runs of Derivation Execution that started a process, each with
  // its script, its standard output and (when not empty) standard error, and the data files it wrote, at level two.
  const executions = new Map<string, ExecutionRecord>();
  for (const name of await fs.readdir(path.join(root, "run", "executions"))) {
    const record = await readJson<ExecutionRecord>(root, executionPaths(name).record);
    executions.set(record.entrypoint, record);
  }
  const runOf = (entrypoint: string) => { const record = executions.get(entrypoint); assert.ok(record, `a run of ${entrypoint}`); return record; };
  assert.equal(runOf("working/never-written.py").launchedAt, null, "the run of a script that does not exist never started");
  assert.equal(runOf("working/limit.py").entrypointSha256?.length, 64, "the record keeps the sha256 of the script it started");
  const reviewRequests = requests.filter(item => item.stageId === "derivation_review");
  for (const request of reviewRequests) {
    const inventory = await readJson<InputInventory>(root, callPaths(request.callId).inputs);
    const at = (relative: string) => inventory.entries.find(entry => entry.path === relative);
    const facts = (relative: string) => [at(relative)?.level, at(relative)?.role, at(relative)?.delivery];
    const text = request.requestText;
    const execution = stageDirectory("derivation_execution");
    assert.deepEqual([at(`${execution}/body.md`)?.level, at(`${execution}/body.md`)?.role, at(`${execution}/body.md`)?.delivery], [2, "previous_stage_body", "provided"]);
    assert.deepEqual([at(`${execution}/files/derivation.tex`)?.level, at(`${execution}/files/derivation.tex`)?.role], [2, "previous_stage_file"]);
    const summary = inventory.entries.find(entry => entry.role === "records_summary");
    assert.deepEqual([summary?.level, summary?.delivery], [2, "provided"]);
    assert.match(text, /working\/limit\.py \| completed \|/, "the summary names the program run");
    const limit = runOf("working/limit.py"), series = runOf("working/series.py"), gone = runOf("working/gone.py");
    const title = "Stage 14 Derivation Execution (derivation_execution)";
    // The script that ran, complete, saying that it has the bytes the run started from.
    assert.deepEqual(facts("working/limit.py"), [2, "program_source", "provided"], "the script of a run at level two");
    assert.ok(text.includes(`### ${title}, program script run as ${limit.execId} (the bytes this run started from): working/limit.py (text file, `) && text.includes("print('limit')"), "the script and what it is");
    // Its standard output and standard error as logs, labelled with the run's facts.
    const runFacts = (record: ExecutionRecord) => `program run ${record.execId} (${record.entrypoint}; ${record.status}, exit code ${record.exitCode}, `;
    assert.deepEqual(facts(limit.stdout.path), [2, "program_log", "provided"], "standard output at level two");
    assert.ok(text.includes(`### ${title}, standard output of ${runFacts(limit)}`) && text.includes(`record ${executionPaths(limit.execId).record}): ${limit.stdout.path} (log file, `) && text.includes("limit holds"), "standard output and the run's facts");
    assert.deepEqual(facts(limit.stderr.path), [2, "program_log", "provided"], "standard error that is not empty at level two");
    assert.ok(text.includes(`### ${title}, standard error of ${runFacts(limit)}`) && text.includes("synthetic warning on standard error"));
    assert.equal(at(series.stderr.path), undefined, "an empty standard error is left out");
    // The files a run wrote and registered, at level two (M12a part A, decision D3): a data file as head and tail (here complete), and
    // a text file too (as head and tail; here complete since they cover it; it stayed at level three before M12a), each naming its run.
    assert.deepEqual([...facts("working/limit.csv"), at("working/limit.csv")?.fileType, at("working/limit.csv")?.execution], [2, "program_file", "provided", "data", limit.execId], "the data file the run wrote");
    assert.ok(text.includes(`### ${title}, file written by program run ${limit.execId} (the bytes the run left in it): working/limit.csv`), "the data file names its run");
    assert.deepEqual([...facts("working/limit-notes.txt"), at("working/limit-notes.txt")?.execution], [2, "program_file", "provided", limit.execId], "a text file the run wrote is at level two");
    // Part A review (finding 1): a file whose registration was marked unused is given as the copy its run kept, saying so and nothing
    // of the file's bytes; with no copy (an older record), the file itself while it holds the run's bytes, saying so too.
    const draftCopy = limit.produced.find(file => file.path === "working/limit-draft.txt")!.keptAt!;
    assert.deepEqual([...facts(draftCopy), at(draftCopy)?.execution], [2, "program_file", "provided", limit.execId]);
    assert.ok(text.includes(`### ${title}, copy of working/limit-draft.txt kept by program run ${limit.execId} (the bytes the run left in it; its registration by this run is no longer in use): ${draftCopy}`));
    assert.ok(!text.includes("working/limit-draft.txt does not hold them now") && at("working/limit-draft.txt") === undefined);
    // Each run's receipt, complete (M12a part A, decision D4).
    for (const run of [limit, series, gone]) {
      assert.deepEqual([...facts(run.receipt!), at(run.receipt!)?.execution], [2, "program_receipt", "provided", run.execId], `the receipt of ${run.entrypoint}`);
      assert.ok(text.includes(`### ${title}, receipt of program run ${run.execId} (`) && text.includes(await fs.readFile(path.join(root, ...run.receipt!.split("/")), "utf8")));
    }
    // A script rewritten after its run (M12a part A, decision D5; it said "which are not kept" before): the copy the run kept when it
    // started; the file as it is now (bytes no run started from) stays at level three like any file write_file wrote.
    assert.deepEqual([...facts(series.entrypointCopy!.path), at(series.entrypointCopy!.path)?.execution], [2, "program_source", "provided", series.execId]);
    assert.ok(text.includes(`### ${title}, copy of the program script working/series.py kept when ${series.execId} started (the bytes this run started from, sha256 ${series.entrypointSha256!.slice(0, 16)}; working/series.py has other bytes now): ${series.entrypointCopy!.path}`)
      && text.includes("print('series, first version')") && !text.includes("print('series, second version')"), "the rewritten script: the bytes the run started from");
    assert.deepEqual(facts("working/series.py"), [3, "model_file", "path_only"]);
    assert.ok(!text.includes("which are not kept"), "no claim that earlier bytes are lost");
    assert.ok(text.includes("series output of the first version"), "the run's own output is there");
    // A script removed after its run: the copy its run kept; its output is there; nothing pauses. The file itself is listed at level
    // two as not found, naming no run (part A review, findings 2 and 3: it had dropped out of level two, and the listing of registered
    // files then gave the operating system's error text with the absolute path of the task).
    assert.deepEqual(facts(gone.entrypointCopy!.path), [2, "program_source", "provided"]);
    assert.ok(text.includes(`copy of the program script working/gone.py kept when ${gone.execId} started (the bytes this run started from, sha256 ${gone.entrypointSha256!.slice(0, 16)}; working/gone.py is not on disk now)`) && text.includes("print('gone')"));
    assert.ok(text.includes(`standard output of program run ${gone.execId} (working/gone.py; failed, exit code 2, `) && text.includes("output of a script removed later"));
    assert.deepEqual([...facts("working/gone.py"), at("working/gone.py")?.execution], [2, "program_source", "path_only", undefined]);
    assert.match(text, /\n- working\/gone\.py \([^\n]*; level two, listed by path; not found on disk: the file does not exist now\)\n/);
    // A run recorded before copies and receipts were kept (decision D7): the file as it is now, saying that write_file keeps the versions it
    // replaced (not that the bytes are lost), and the record listed by path in place of the receipt.
    const legacy = runOf("working/legacy.py");
    // No run started from the file's bytes as they are now, so it names none (part A review, finding 3); its label names the run.
    assert.deepEqual([...facts("working/legacy.py"), at("working/legacy.py")?.execution], [2, "program_source", "provided", undefined]);
    assert.deepEqual([...facts("working/legacy.csv"), at("working/legacy.csv")?.execution], [2, "program_file", "provided", legacy.execId]);
    assert.ok(text.includes(`### ${title}, file written by program run ${legacy.execId} (the bytes the run left in it; its registration by this run is no longer in use): working/legacy.csv`));
    assert.ok(text.includes(`### ${title}, program script run as ${legacy.execId} (the file as it is now; ${legacy.execId} started from other bytes (sha256 ${legacy.entrypointSha256!.slice(0, 16)}), recorded before copies were kept; write_file keeps the versions it replaced under history/working/): working/legacy.py`)
      && text.includes("print('legacy, second version')"), "the fallback for a record made before copies were kept");
    assert.deepEqual(facts(executionPaths(legacy.execId).record), [2, "program_receipt", "path_only"]);
    assert.ok(text.includes(`- ${executionPaths(legacy.execId).record} (${title}, execution record of ${programRunText(legacy)} (recorded before receipts were written; its facts are in the headings above); level two, listed by path;`), "its record by path");
    // A run that never started, and the runs of another stage (Data Intake Validation's check.py), are not level two.
    const never = runOf("working/never-written.py");
    assert.equal(at(never.stdout.path), undefined, "no output of a run that never started");
    assert.ok(!text.includes(`run as ${never.execId}`));
    assert.deepEqual(facts("working/check.py"), [3, "model_file", "path_only"], "another stage's script stays at level three");
    assert.deepEqual(facts("working/checked.csv"), [3, "program_file", "path_only"], "another stage's program output stays at level three");
    assert.equal(at(runOf("working/check.py").stdout.path), undefined, "another stage's program output is not level two");
  }
  // The review mode of Derivation Review records the versions of the scripts and outputs it received (charter 8.1).
  const reviewRecord = await readJson<DeliveryRecord>(root, `${stageDirectory("derivation_review")}/delivery.json`);
  const received = (reviewRecord.reviewMode as { calls: { received: { path: string; role: string; sha256: string | null }[] }[] }).calls.flatMap(call => call.received);
  for (const [relative, role] of [["working/limit.py", "program_source"], [runOf("working/limit.py").stdout.path, "program_log"], ["working/limit.csv", "program_file"],
    [runOf("working/limit.py").receipt!, "program_receipt"]] as const)
    assert.ok(received.some(item => item.path === relative && item.role === role && item.sha256?.length === 64), `review mode: received ${relative}`);
  // The last stage names no next stage.
  assert.equal(nextStageLine("final_report"), "Next stage: none; this is the last stage of the flow.");
  // M12a part A (acceptance A6): records, registrations, copies, receipts and the request entries of the runs correspond.
  await assertExecutionCorrespondence(root);
  // The removed script back as write_file wrote it, so that the inventories of Derivation Execution's requests (composed while it
  // was there) can be checked against the files; the Derivation Review requests carried its copy (checked above).
  await fs.writeFile(path.join(root, "working", "gone.py"), "print('gone')\n");
  await assertInvariants(root);
  await assertRequestRecords(root, requests as never);

  await t.test("a fresh after12 warehouse-convention checkpoint preserves missing evidence, reopens and stops before17 (offline engineering only)", async () => {
    // The origin above was delivered by the real engine. Reuse it rather than fabricating a state or rebuilding a full flow.
    // These deliberately scripted statuses exercise transport and permissive delivery, not scientific reasoning.
    const originBefore = await snapshotTree(root);
    const boundary = await readDelivery(root, "data_intake_validation");
    const branch = await createLinkedRun(root, {
      boundaryStageId: "data_intake_validation", boundaryDeliveredAt: boundary.deliveredAt, stopAfterStageId: "calculation_need_check",
      userGoalAddition: "SYNTHETIC WAREHOUSE DOMAIN: compare deterministic stock-ledger conventions; no scientific data or desired theorem is supplied.",
    }, { tasksRoot, originStore: new FileRunStore(root, { beforeWrite: () => { throw new Error("the warehouse checkpoint origin is read-only"); } }) });
    assert.ok(!("problems" in branch));
    const branchRoot = path.join(tasksRoot, branch.taskId), branchStore = new FileRunStore(branchRoot);
    assert.notEqual(branch.taskId, path.basename(root));
    assert.deepEqual(branch.record.inheritedStages.map(stage => [stage.stageId, stage.deliveredInTask]),
      LIGHTWEIGHT_STAGES.slice(0, 12).map(stage => [stage.id, path.basename(root)]));
    assert.deepEqual(await callIdsOnDisk(branchRoot), [], "creation starts no own request");
    const inheritedContract = await readBytes(branchRoot, `inherited/${stageDirectory("research_target_contract")}/body.md`);
    const missingPath = "working/warehouse-prior-not-supplied.txt";
    const outcomes = {
      derivation_plan: "WAREHOUSE-UNRESOLVED: the source passage is unavailable; the required comparison is planned, not completed.",
      derivation_execution: "WAREHOUSE-KNOWN: the provisional ledger convention is an attributed application; no new result is asserted.",
      derivation_review: "WAREHOUSE-UNASSESSED: without the source passage the independent contribution remains unresolved; correctness is a separate question.",
      calculation_need_check: "WAREHOUSE-NEGATIVE: no supported new contribution or calculation claim is retained in this fixture; an unexecuted comparison is not a measured failure.",
    } as const;
    const warehouseAuthor = new ScriptedProvider(async request => {
      if (evidence) await fs.writeFile(path.join(evidence, `warehouse-checkpoint-${request.stageId}-${request.callId}.md`), request.requestText);
      assert.ok(Object.hasOwn(outcomes, request.stageId), "only13-16 are sent");
      assert.ok(request.requestText.includes(LIGHTWEIGHT_FLOW.stageTexts[request.stageId]), "the complete current stage text is actually sent");
      assert.ok(request.requestText.includes(LIGHTWEIGHT_FLOW.commonTexts.increment.trimEnd()), "the full generic contribution block is actually sent");
      assert.match(request.requestText, /SYNTHETIC WAREHOUSE DOMAIN/);
      if (request.stageId === "derivation_review") {
        assert.ok(request.requestText.includes("central conclusion and minimum evidence planned in Research Contract"));
        assert.ok(request.requestText.includes("reconstruct the decisive argument or witness and check the cases its quantifiers cover"));
        assert.ok(request.requestText.includes("A verified result can still be an attributed application"));
        assert.match(request.requestText, /Where dimensions or normalization matter/);
        assert.match(request.requestText, /Where applicable, check a source and its conjugate observable/);
      }
      if (request.stageId === "derivation_plan" && !request.requestText.includes("## Tool rounds of this stage"))
        return { text: toolBlock([{ tool: "read_file", path: missingPath, startLine: 1, endLine: 2 }]), finishReason: "stop" };
      return { text: `${outcomes[request.stageId as keyof typeof outcomes]}\n`, finishReason: "stop" };
    });
    const readingTools = new SourceTools({ cacheRoot: null, fetch: refusingFetch, retryDelaysMs: [] });
    let warehouse = await LightweightEngine.open(branchRoot, { provider: warehouseAuthor, tools: readingTools });
    const initial = await warehouse.getState();
    assert.deepEqual(initial.position, { stageId: "derivation_plan", delivered: [], inherited: LIGHTWEIGHT_STAGES.slice(0, 12).map(stage => stage.id) });
    assert.equal(initial.control.auto, false);
    for (let step = 0; step < 4 && !(await warehouse.getState()).position?.delivered.includes("derivation_execution"); step++)
      assert.equal((await warehouse.advance()).rejection, undefined);
    assert.deepEqual(warehouseAuthor.requests.map(request => request.stageId), ["derivation_plan", "derivation_plan", "derivation_execution"]);
    assert.match(warehouseAuthor.requests[1].requestText, /warehouse-prior-not-supplied\.txt does not exist in this task/);
    assert.equal((await readReadingRecords(branchStore)).filter(record => record.path === missingPath).length, 0, "a failed read is not a reading certificate");
    const saved = await readBytes(branchRoot, `${stageDirectory("derivation_execution")}/delivery.json`);
    warehouse = await restart(branchRoot, { provider: warehouseAuthor, tools: readingTools });
    assert.equal(warehouseAuthor.count, 3, "reopening starts no request or retry");
    assert.equal((await warehouse.getState()).control.auto, false);
    assert.deepEqual(await readBytes(branchRoot, `${stageDirectory("derivation_execution")}/delivery.json`), saved);
    for (let step = 0; step < 3 && !(await warehouse.getState()).position?.delivered.includes("calculation_need_check"); step++)
      assert.equal((await warehouse.advance()).rejection, undefined);
    assert.deepEqual(warehouseAuthor.requests.map(request => request.stageId), ["derivation_plan", "derivation_plan", "derivation_execution", "derivation_review", "calculation_need_check"]);
    for (const [stageId, body] of Object.entries(outcomes)) {
      const delivery = await readDelivery(branchRoot, stageId as keyof typeof outcomes);
      assert.equal(await readText(branchRoot, delivery.bodyPath), `${body}\n`, "unresolved, known and negative bodies stay verbatim");
      assert.equal(delivery.fileSha256?.[delivery.bodyPath], sha256(`${body}\n`));
      assert.equal(delivery.incomplete, false, "missing scientific evidence is not a technical delivery failure");
    }
    const final = await warehouse.getState();
    assert.deepEqual(final.position?.inherited, LIGHTWEIGHT_STAGES.slice(0, 12).map(stage => stage.id));
    assert.deepEqual(final.position?.delivered, ["derivation_plan", "derivation_execution", "derivation_review", "calculation_need_check"]);
    assert.equal(final.position?.stageId, "programming_plan");
    assert.deepEqual(final.machine, { kind: "waiting_user", reason: "stop_boundary" });
    assert.equal(final.openCall, null);
    assert.equal(await exists(branchRoot, "run/executions"), false, "unrelated ledger conventions and unavailable Python do not require an invented physical-unit program");
    assert.deepEqual(await readBytes(branchRoot, `inherited/${stageDirectory("research_target_contract")}/body.md`), inheritedContract);
    assert.deepEqual(snapshotChanges(originBefore, await snapshotTree(root)), [], "the origin, including its later13-16 records, is untouched");
    await assertInvariants(branchRoot);
    await assertRequestRecords(branchRoot, warehouseAuthor.requests);
  });

  await t.test("after14 convention review transports source factors and a scripted mechanical mismatch as an ordinary adverse delivery (offline engineering only)", async () => {
    // FakePrograms proves tool transport and provenance, not dimensional correctness or a physical calculation.
    const originBefore = await snapshotTree(root), boundary = await readDelivery(root, "derivation_execution");
    const branch = await createLinkedRun(root, {
      boundaryStageId: "derivation_execution", boundaryDeliveredAt: boundary.deliveredAt,
      stopAfterStageId: "calculation_need_check", requestLimit: 3, roundCap: 1, writingReserveRequests: 0,
      userGoalAddition: "SYNTHETIC COUPLING-CONVENTION DOMAIN: inspect a proposed source/response rescaling; no physical formula or desired scientific answer is supplied.",
    }, { tasksRoot, originStore: new FileRunStore(root, { beforeWrite: () => { throw new Error("the convention-check origin is read-only"); } }) });
    assert.ok(!("problems" in branch));
    const branchRoot = path.join(tasksRoot, branch.taskId), branchStore = new FileRunStore(branchRoot);
    const sourcePath = "uploads/file-00000000-0000-4000-8000-000000000314/conventions.txt";
    const sourceLines = ["SYNTHETIC CONVENTION INPUT - NOT RESEARCH",
      "SOURCE-FACTORS: retain the declared source and response scales when comparing their coupling term.",
      "SOURCE-STATUS: the proposed conversion has not been independently checked; reduced units do not remove that question.",
      "SOURCE-OUTSIDE-READ: this line was not requested."];
    const sourceBytes = Buffer.from(`${sourceLines.join("\n")}\n`);
    await branchStore.writeText(sourcePath, sourceBytes);
    await registerFiles(branchStore, [{ path: sourcePath, origin: "user_provided", requestedBy: "user", bytes: sourceBytes,
      originalName: "conventions.txt", note: "Synthetic convention input, not physical evidence." }], new Date().toISOString());
    const scriptPath = "working/convention-check.py", script = "print('synthetic convention transport only')\n";
    const output = "SYNTHETIC-MISMATCH: the fixture reports an unresolved normalization mismatch; no physical calculation was performed.\n";
    const mismatch = "CONVENTION-ADVERSE: the scripted output reports a mismatch; the conversion remains unresolved and no scientific conclusion is certified.\n";
    const nextBody = "CONVENTION-FOLLOWUP: preserve the reported mismatch and original convention inputs; no additional calculation is claimed.\n";
    const mechanical = new FakePrograms();
    mechanical.script = () => ({ stdout: output, exit: 0 });
    const provider = new ScriptedProvider(request => {
      assert.ok(["derivation_review", "calculation_need_check"].includes(request.stageId));
      if (request.stageId === "derivation_review" && !request.requestText.includes("## Tool rounds of this stage"))
        return { text: toolBlock([{ tool: "read_file", path: sourcePath, startLine: 2, endLine: 3 },
          { tool: "write_file", path: scriptPath, content: script }, { tool: "python", entrypoint: scriptPath }]), finishReason: "stop" };
      return { text: request.stageId === "derivation_review" ? mismatch : nextBody, finishReason: "stop" };
    });
    const conventionTools = new CompositeTools([new SourceTools({ cacheRoot: null, fetch: refusingFetch, retryDelaysMs: [] }), mechanical.tools()]);
    const review = await LightweightEngine.open(branchRoot, { provider, tools: conventionTools });
    assert.deepEqual(await callIdsOnDisk(branchRoot), [], "branch creation and configuration make no call");
    assert.equal((await review.continueFromChat()).rejection, undefined);
    assert.equal((await review.getState()).position?.delivered.at(-1), "derivation_review");
    const [first, checked] = provider.requests;
    assert.ok(first.requestText.includes(LIGHTWEIGHT_FLOW.stageTexts.derivation_review.trimEnd()));
    assert.match(first.requestText, /Where applicable, check a source and its conjugate observable together through their coupling or work term/);
    assert.ok(!first.requestText.includes(sourceLines[1]), "a listed source is not supplied source text");
    assert.ok(checked.requestText.includes(`2| ${sourceLines[1]}`) && checked.requestText.includes(`3| ${sourceLines[2]}`));
    assert.ok(!checked.requestText.includes(sourceLines[3]), "the unrequested source line is not presented as read");
    assert.ok(checked.requestText.includes(JSON.stringify(script)), "the actual subsequent request carries the executed write_file request with the exact serialized script");
    assert.ok(checked.requestText.includes(output.trimEnd()), "the actual subsequent request carries the mechanical output");
    assert.equal(await readText(branchRoot, scriptPath), script, "the script bytes are preserved separately from their request serialization");
    const executionNames = await fs.readdir(path.join(branchRoot, "run", "executions"));
    assert.equal(executionNames.length, 1);
    const execution = await readJson<ExecutionRecord>(branchRoot, executionPaths(executionNames[0]).record);
    assert.equal(execution.entrypointSha256, sha256(script));
    assert.equal(await readText(branchRoot, execution.stdout.path), output);
    assert.ok(checked.requestText.includes(executionPaths(execution.execId).record), "the output names its own persisted execution record");
    assert.ok(execution.receipt && await exists(branchRoot, execution.receipt), "the executor preserves its receipt separately from the scientific verdict");
    const delivered = await readDelivery(branchRoot, "derivation_review");
    assert.equal(delivered.incomplete, false);
    assert.equal(await readText(branchRoot, delivered.bodyPath), mismatch, "an adverse normalization report is saved unchanged without a science gate");
    assert.equal((await review.continueFromChat()).rejection, undefined);
    assert.ok(provider.requests[2].requestText.includes(mismatch.trimEnd()), "the following actual request retains the adverse review");
    assert.deepEqual(provider.requests.map(request => request.stageId), ["derivation_review", "derivation_review", "calculation_need_check"]);
    assert.equal(mechanical.spawnCount, 1, "there is no automatic corrective execution or replay");
    assert.deepEqual((await review.getState()).machine, { kind: "waiting_user", reason: "stop_boundary" });
    assert.deepEqual(snapshotChanges(originBefore, await snapshotTree(root)), [], "all original derivation and later review records stay unchanged");
    await assertExecutionCorrespondence(branchRoot);
    await assertInvariants(branchRoot);
    await assertRequestRecords(branchRoot, provider.requests);
  });
});
