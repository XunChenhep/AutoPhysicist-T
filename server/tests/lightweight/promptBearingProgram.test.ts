// Prompt bearing of the Program and Evidence stages 17-21 under the current definition (implementation plan M12a item 4 and the
// revision procedure's prompt-bearing check, group Program; definition 0.7.0, decisions D2, D3, D4, D5, D7; charter 3.1, 5, 7,
// 8, 8.1). The real engine drives Programming Plan to Evidence Synthesis after a constructed upstream (stages 1-16), with the M7
// source tools (an injected transport that refuses every request) and program execution (tools/python.ts over fake program
// processes, helpers/fakePrograms.ts), each stage with one tool round and then a delivery (constructed). Every actual request is
// checked for: the line naming the next stage; the stage task text verbatim, naming the capability as running Python programs
// (never the older "running programs"); the duty blocks wired to each stage (Computation Review uses its explicit lightweight scope); the tools
// offered with the definition's catalogue text and the task's note for python; the capability block; the budget block with the
// values recorded in the request's inputs.json (the budget judged when the request was prepared); no absolute path of the machine.
// The lightweight Computation Review receives the execution account and applicable plan/contracts at level two.
// Preparation, original scripts, outputs, receipts and copies stay at level three by path, never claimed as read.
// Underlying execution/version correspondence stays checked. The linked fixture deliberately requests original
// program evidence at level two to keep all five historical-tampering rejection checks active; this is not the default.
// - Evidence Synthesis: the bodies of Computation Review and Derivation Review, provided complete and verbatim, and the records
//   summary.
// The records, registrations, copies, receipts and request entries of the runs correspond (assertExecutionCorrespondence; acceptance
// A6). Linked strict-provision fixtures from the Program Execution and Program Data Preparation boundaries distinguish original
// historical copies from this task's own execution records. Original execution records are not inherited; the body label says
// where they are recorded, the records summary says what the inherited call records hold (never that no program ran), and the
// level-three label of a program output the linked run inherited names its execution record in the origin task. Set
// LW_PROMPT_EVIDENCE to keep every request (program-NN-<id>-<k>.md, program-linked-<boundary>-20-computation_review-1.md).
import "../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { LIGHTWEIGHT_FLOW } from "../../src/generated/lightweightFlow.generated.js";
import type { BudgetStatus } from "../../src/lightweight/budget.js";
import { callPaths, type InputInventory } from "../../src/lightweight/calls.js";
import type { DeliveryRecord } from "../../src/lightweight/commit.js";
import { fillCommon, stageBlocks } from "../../src/lightweight/commonBlocks.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import { createLinkedRun } from "../../src/lightweight/linkedRun.js";
import { generateRecordsSummary } from "../../src/lightweight/recordsSummary.js";
import { budgetValues } from "../../src/lightweight/request.js";
import { LIGHTWEIGHT_STAGES, stageDirectory, stageIndex, stageLabel, type StageId } from "../../src/lightweight/stages.js";
import { CompositeTools } from "../../src/lightweight/tools/composite.js";
import { executionPaths, forgetProgramRuntime, type ExecutionRecord } from "../../src/lightweight/tools/python.js";
import { SourceTools } from "../../src/lightweight/tools/sources.js";
import type { ToolName } from "../../src/lightweight/toolRequests.js";
import { constructedAnswer } from "./helpers/constructed.js";
import { FakePrograms, type FakeScript } from "./helpers/fakePrograms.js";
import { ScriptedProvider } from "./helpers/scriptedProvider.js";
import { structuredAnswer, toolBlock } from "./helpers/scriptedTools.js";
import { assertExecutionCorrespondence, assertInvariants, assertRequestRecords, exists, newTask, readJson, readText } from "./helpers/taskFixture.js";

const PROGRAM_STAGES: readonly StageId[] = ["programming_plan", "program_data_preparation", "program_execution", "computation_review", "evidence_synthesis"];
const FIXTURE = "SYNTHETIC PROGRAM-STAGE FIXTURE - NOT RESEARCH";
const PLANNED_OUTPUT_MARKER = "SYNTHETIC PLAN-TO-OUTPUT MARKER: required table and planned figure remain planned, not executed.";
const REQUEST_LIMIT = 500;
const TIME_LIMIT_MS = 36_000_000;
const WRITING_RESERVE = 4;
const refusingFetch = (async () => { throw new Error("prompt-bearing fixture: no network"); }) as typeof fetch;
type Definition = { version: string; stageTexts: Record<string, string>; commonTexts: Record<string, string>;
  tools: { catalogue: { name: string; description: string; params: { key: string; required: boolean; description: string }[]; example: unknown }[] } };
const NOTES = `${Array.from({ length: 100 }, (_, index) => `note line ${index + 1}`).join("\n")}\n`;
const FIGURE_HANDOFF = "The constructed diagnostic working/plot.png uses the kept first-run copy of working/result.csv. Its pixels were not inspected.";

/** Each stage's tool round: what it writes and runs. */
function roundOf(stageId: StageId): unknown[] {
  switch (stageId) {
    // A feasibility prototype (another stage's run: not Computation Review's level two).
    case "programming_plan": return [{ tool: "write_file", path: "working/proto.py", content: "print('prototype')\n" }, { tool: "python", entrypoint: "working/proto.py" }];
    // The prepared program run once (a smoke check), and a run of a script that does not exist (never started).
    case "program_data_preparation": return [{ tool: "write_file", path: "working/prep.py", content: "print('prep')\n" }, { tool: "python", entrypoint: "working/prep.py" },
      { tool: "python", entrypoint: "working/never-written.py" }];
    // The main program run, rewritten and run again (the first run's script and result are then given as the copies it kept), and a
    // script run and removed after the stage.
    case "program_execution": return [{ tool: "write_file", path: "working/main.py", content: "print('main, first version')\n" }, { tool: "python", entrypoint: "working/main.py" },
      { tool: "write_file", path: "working/main.py", content: "print('main, second version')\n" }, { tool: "python", entrypoint: "working/main.py" },
      { tool: "write_file", path: "working/gone.py", content: "print('gone')\n" }, { tool: "python", entrypoint: "working/gone.py" }];
    // Computation Review's own rerun replaces working/result.csv.
    case "computation_review": return [{ tool: "python", entrypoint: "working/main.py" }];
    default: return [{ tool: "read_file", path: "run/current-research.md", find: "research" }];
  }
}

test("Program and Evidence stages 17-21 under the current definition with the real source tools and program execution: the next stage, stage texts naming running Python programs, duty blocks, catalogue with python, the budget of each request, Computation Review's lightweight account and path-only original execution evidence (scripts, outputs, receipts, kept copies) and Evidence Synthesis's level two with the Derivation Review and Computation Review bodies; linked runs from the Program Data Preparation and Program Execution boundaries: no inherited run at Computation Review's level two, the inherited body's label saying where its runs are recorded, the records summary and the labels of inherited program output (constructed)", async t => {
  forgetProgramRuntime();
  // Content only since M13a part F (as M12a part D's W2): the version, 0.8.0 now, is pinned by flowDefinition.test.ts and promptBearingManuscript.test.ts.
  const definition = LIGHTWEIGHT_FLOW as unknown as Definition;
  const { tasksRoot, root } = await newTask(t, { userGoal: { focusOrExclusions: `${FIXTURE}: no research.` } });
  // Stages 1-16, constructed.
  const first = await LightweightEngine.open(root, { provider: new ScriptedProvider(constructedAnswer) });
  await first.setStopBoundary("calculation_need_check");
  for (let step = 0; step < 20 && !(await first.getState()).position?.delivered.includes("calculation_need_check"); step++) assert.equal((await first.advance()).rejection, undefined);
  assert.equal((await first.getState()).position?.delivered.length, 16);

  const programs = new FakePrograms();
  let mainRuns = 0;
  programs.script = (entrypoint): FakeScript => {
    if (entrypoint.endsWith("proto.py")) return { stdout: "prototype ran\n", files: { "proto.csv": "k,v\nproto,1\n" }, exit: 0 };
    if (entrypoint.endsWith("prep.py")) return { stdout: "prepared\n", stderr: "prep warning on standard error\n", files: { "prep.csv": "k,v\nprep,1\n", "prep-notes.txt": "prepared notes\n" }, exit: 0 };
    if (entrypoint.endsWith("user.py")) return { stdout: "the user's run\n", files: { "user.csv": "k,v\nuser,1\n" }, exit: 0 };
    if (entrypoint.endsWith("gone.py")) return { stdout: "output of a script removed later\n", exit: 2 };
    if (entrypoint.endsWith("main.py")) {
      mainRuns++;
      return { stdout: `main run ${mainRuns}\n`, stderr: mainRuns === 1 ? "a warning\n" : "", exit: 0,
        files: { "result.csv": `run,${mainRuns}\n`, ...(mainRuns === 1 ? { "notes.txt": NOTES, "plot.png": `PNG${"\u0001".repeat(300)}` } : {}) } };
    }
    return { stdout: "unexpected\n", exit: 1 };
  };
  const executor = programs.tools();
  const tools = new CompositeTools([new SourceTools({ cacheRoot: null, fetch: refusingFetch, retryDelaysMs: [] }), executor]);
  const requests: { callId: string; stageId: StageId; requestText: string }[] = [];
  const author = new ScriptedProvider(request => {
    requests.push(request);
    if (!request.requestText.includes("## Tool rounds of this stage")) return { text: toolBlock(roundOf(request.stageId)), finishReason: "stop", usage: { inputTokens: 1, outputTokens: 1 } };
    if (request.stageId === "computation_review")
      return { text: structuredAnswer({ body: `${FIXTURE}\nThe computation review: each output read in full or in part.\n${FIGURE_HANDOFF}\n`, note: `${FIXTURE}\nNote after the computation review.\n` }), finishReason: "stop" };
    if (request.stageId === "programming_plan")
      return { text: structuredAnswer({ body: `${FIXTURE}\n${PLANNED_OUTPUT_MARKER}\n`, note: `${FIXTURE}\nNote after programming plan.\n` }), finishReason: "stop" };
    return constructedAnswer(request);
  });
  const engine = await LightweightEngine.open(root, { provider: author, tools, recordsSummary: generateRecordsSummary });
  assert.equal((await engine.setRunSettings({ requestLimit: REQUEST_LIMIT, timeLimitMs: TIME_LIMIT_MS, writingReserveRequests: WRITING_RESERVE })).rejection, undefined);
  const advanceThrough = async (stageId: StageId) => {
    assert.equal((await engine.setStopBoundary(stageId)).rejection, undefined);
    for (let step = 0; step < 10 && !(await engine.getState()).position?.delivered.includes(stageId); step++) assert.equal((await engine.advance()).rejection, undefined);
    assert.ok((await engine.getState()).position?.delivered.includes(stageId), `${stageId} delivered`);
  };
  await advanceThrough("program_data_preparation");
  // A run the user requests while the run is at Program Execution (as the service's tools route runs it: an operation of its own).
  await fs.writeFile(path.join(root, "working", "user.py"), "print('user')\n");
  const userOp = `op-user-${randomUUID()}`;
  const userResult = await executor.execute({ opId: userOp, callId: userOp, stageId: "program_execution", position: 1, tool: "python", params: { entrypoint: "working/user.py" },
    taskRoot: root, signal: new AbortController().signal, requestedBy: "user" });
  assert.equal(userResult.outcome, "completed", JSON.stringify(userResult));
  await advanceThrough("program_execution");
  // A program can remove files of working/: the script of a run of Program Execution is gone before Computation Review.
  await fs.rm(path.join(root, "working", "gone.py"));
  await advanceThrough("evidence_synthesis");
  const state = await engine.getState();
  assert.deepEqual(state.position?.delivered.slice(16), [...PROGRAM_STAGES]);
  assert.deepEqual(state.machine, { kind: "waiting_user", reason: "stop_boundary" }, "nothing paused");
  const offered = tools.tools as readonly ToolName[];
  assert.ok(offered.includes("python"));

  // Every request of stages 17-21.
  const evidence = process.env.LW_PROMPT_EVIDENCE;
  if (evidence) await fs.mkdir(evidence, { recursive: true });
  const counts = new Map<StageId, number>();
  const realRoot = await fs.realpath(root);
  for (const request of requests) {
    const k = (counts.get(request.stageId) ?? 0) + 1;
    counts.set(request.stageId, k);
    if (evidence) await fs.writeFile(path.join(evidence, `program-${String(stageIndex(request.stageId) + 1).padStart(2, "0")}-${request.stageId}-${k}.md`), request.requestText);
    const text = request.requestText;
    const where = `${request.stageId} request ${k}`;
    const [line1, line2] = text.split("\n\n");
    assert.equal(line1, `AutoPhysicist lightweight flow ${definition.version}: stage ${stageIndex(request.stageId) + 1} of 25, ${stageLabel(request.stageId)} (${request.stageId})`, where);
    const next = LIGHTWEIGHT_STAGES[stageIndex(request.stageId) + 1];
    assert.equal(line2, `Next stage: stage ${stageIndex(next.id) + 1} of 25, ${stageLabel(next.id)} (${next.id}).`, `${where}: the next stage`);
    const stageText = definition.stageTexts[request.stageId];
    assert.ok(text.includes(stageText.trimEnd()), `${where}: its stage task text, verbatim`);
    // M12a part D (R18): the five stages name the capability as running Python programs, never in the older words.
    assert.match(stageText, /running Python programs (is|are) offered/, `${where}: the capability is named as running Python programs`);
    assert.doesNotMatch(stageText, /running programs/, `${where}: no older wording`);
    for (const block of stageBlocks(request.stageId).filter(name => !["capabilities", "budget", "format"].includes(name)))
      assert.ok(text.includes(definition.commonTexts[block].trimEnd().split("\n")[0]), `${where}: block ${block}`);
    if (request.stageId === "computation_review") {
      assert.ok(!stageBlocks(request.stageId).includes("increment"), "light review does not start a contribution search");
      assert.ok(!stageBlocks(request.stageId).includes("review-criteria"), "light review does not inherit the strict independent review duty");
      assert.ok(!text.includes("## Increment and result position") && !text.includes("## Review criteria"));
      assert.match(stageText, /Perform a lightweight check of the computation deliverables/);
      assert.match(stageText, /This stage does not perform the strict independent scientific review/);
      assert.match(stageText, /an inherited computation belongs to the task that performed it/);
      assert.match(stageText, /absence of that run.*does not show that it never ran/);
      assert.match(stageText, /State which original files or ranges you actually inspected/);
      assert.match(stageText, /any optional check keeps its own actual output and receipt/);
      assert.match(stageText, /Preserve earlier programs, outputs and failure records/);
    } else assert.ok(text.includes("## Increment and result position"), where + ": the increment block");
    if (request.stageId === "program_execution") {
      assert.ok(text.includes("When the actual outputs support a useful figure and plotting is feasible with the available tools, produce it from the saved results."), `${where}: plot from executed results when useful`);
      assert.ok(stageText.includes("a repaired program is written under a new name, so that the earlier program and its output stay as they are"), `${where}: 19:5 unchanged`);
    }
    if (request.stageId === "programming_plan") {
      assert.ok(text.includes("For numerical or data-based work, plan figures that clarify the principal findings, comparisons or limits."), `${where}: plan useful numerical figures`);
      assert.ok(text.includes("Hand off a smallest runnable decisive experiment with its blocking prerequisites and control."), `${where}: decisive runnable handoff`);
      assert.ok(text.includes("unused total model calls do not replenish exhausted stage rounds."), `${where}: stage rounds remain separate from total calls`);
      assert.match(stageText, /trace actual inputs through the claim-critical method to the required scientific output/i, `${where}: core-method feasibility is not only a solver check`);
      assert.match(stageText, /Use existing evidence or, when necessary and offered, a bounded representative prototype/, `${where}: no compulsory feasibility call`);
      assert.match(stageText, /without relaxing the original criteria or treating execution alone as validation of the dependent claim/, `${where}: diagnostic implementation is not scientific validation`);
      assert.match(stageText, /rather than repeatedly refining a prerequisite without progress/, `${where}: no unbounded implementation loop`);
    }
    if (request.stageId === "program_data_preparation") {
      assert.ok(text.includes("An unimplemented step is unfinished work, not evidence of unavailable inputs or infeasibility."), `${where}: unfinished implementation is not missing evidence`);
      assert.ok(text.includes("name the actual blocker or stopping decision and the next bounded action; keep conditional extensions conditional."), `${where}: honest partial delivery remains possible`);
    }
    if (request.stageId === "program_execution") {
      assert.ok(text.includes("Group independent, already-identified reads by useful paths or ranges in one tool round when possible"), `${where}: bounded read grouping`);
      assert.ok(text.includes("Do not batch work that depends on unseen results or omit necessary checks."), `${where}: dependent work and necessary checks remain protected`);
      assert.ok(text.includes("Compare the planned calculations, outputs and figures with the actual files and execution records."), `${where}: planned work is compared with actual records`);
      assert.ok(text.includes("For planned work not produced, say what remains, why and which claims it affects."), `${where}: missing outputs remain visible without a pass gate`);
    }
    assert.ok(text.includes("code written in your answer or in a file block is saved as written and runs only through the python tool (Python programs), when it is offered."), `${where}: capabilities`);
    for (const spec of definition.tools.catalogue) {
      const listed = `- ${spec.name}: ${spec.description} Parameters: ${spec.params.map(param => `${param.key} (${param.required ? "required" : "optional"}: ${param.description})`).join("; ")}. Example: ${JSON.stringify(spec.example)}`;
      assert.equal(text.includes(listed), offered.includes(spec.name as ToolName), `${where}: ${spec.name}`);
    }
    assert.match(text, /- python: [^\n]+\n {2}In this task: the interpreter detected in the settings \(none is configured for this task\); working directory working\/; program time limit 3,600,000 ms; output limit 1,048,576 bytes/, `${where}: the python note`);
    if (k === 2) assert.match(text, /### Tool round 1 \(answer of call/, `${where}: the tool round comes back`);
    // The budget block states the budget recorded in the request's inputs.json (judged when the request was prepared).
    const inventory = await readJson<InputInventory & { budget?: BudgetStatus }>(root, callPaths(request.callId).inputs);
    const snapshot = inventory.budget;
    assert.ok(snapshot, `${where}: inputs.json records the budget the request states`);
    assert.deepEqual([snapshot.stageId, snapshot.requests.limit, snapshot.time.limit, snapshot.cost.limit], [request.stageId, REQUEST_LIMIT, TIME_LIMIT_MS, null], `${where}: the budget judged for this request`);
    // Flow 1.5.0 (F2): the budget block has no figures; they are in the last section This request (request-status), with the call (M287 part B
    // review fix: before, this compared the figure-free block only, so a wrong or stale figure there passed).
    assert.ok(text.includes(fillCommon("budget")), `${where}: the budget block`);
    const status = text.slice(text.lastIndexOf("\n## This request\n"));
    const figures = fillCommon("request-status", { callId: request.callId, continues: "", roundsUsed: 0, roundCap: 0, ...budgetValues(snapshot) }).split("\n").at(-1)!;
    assert.ok(status.startsWith(`\n## This request\n\nCall ${request.callId}.`) && status.includes(`\n\n${figures}`), `${where}: the last section with the recorded values (${status.slice(0, 600)})`);
    assert.ok(budgetValues(snapshot).remainingBudget.startsWith(`requests: ${REQUEST_LIMIT - snapshot.requests.used!} of ${REQUEST_LIMIT} remain`), `${where}: ${budgetValues(snapshot).remainingBudget}`);
    // No absolute path of the machine in any request.
    for (const absolute of new Set([root, realRoot, root.replaceAll("\\", "/"), realRoot.replaceAll("\\", "/")]))
      assert.ok(!text.toLowerCase().includes(absolute.toLowerCase()), `${where}: no ${absolute} in the request`);
    assert.doesNotMatch(text, /(?:^|[\s('"`])[A-Za-z]:[\\/]/m, `${where}: no drive-letter path in the request`);
  }
  assert.deepEqual([...counts.entries()], PROGRAM_STAGES.map(stageId => [stageId, 2]), "one tool round and one delivery per stage");

  // The runs.
  const records = new Map<string, ExecutionRecord>();
  for (const name of await fs.readdir(path.join(root, "run", "executions"))) records.set(name, await readJson<ExecutionRecord>(root, executionPaths(name).record));
  const runs = (stageId: StageId, entrypoint: string) => [...records.values()].filter(record => record.operation.stageId === stageId && record.entrypoint === entrypoint && record.requestedBy !== "user")
    .sort((a, b) => a.registeredAt.localeCompare(b.registeredAt));
  const [proto] = runs("programming_plan", "working/proto.py");
  const [prep] = runs("program_data_preparation", "working/prep.py");
  const [never] = runs("program_data_preparation", "working/never-written.py");
  const [main1, main2] = runs("program_execution", "working/main.py");
  const [gone] = runs("program_execution", "working/gone.py");
  const [review] = runs("computation_review", "working/main.py");
  const user = [...records.values()].find(record => record.requestedBy === "user");
  assert.ok(proto && prep && never && main1 && main2 && gone && review && user, "every run is recorded");
  assert.equal(never.launchedAt, null, "a script that does not exist never starts");
  assert.equal(user.entrypoint, "working/user.py");

  // Lightweight default: execution account at level two, original preparation/run evidence by path at level three.
  const reviewRequests = requests.filter(request => request.stageId === "computation_review");
  for (const [index, request] of reviewRequests.entries()) {
    const inventory = await readJson<InputInventory>(root, callPaths(request.callId).inputs);
    const at = (relative: string) => inventory.entries.find(entry => entry.path === relative);
    const facts = (relative: string) => [at(relative)?.level, at(relative)?.role, at(relative)?.delivery, at(relative)?.execution];
    const text = request.requestText;
    const where = `computation_review request ${index + 1}`;
    // Execution stays complete; the preparation account is reachable without being claimed as read.
    assert.deepEqual([at(stageDirectory("program_execution") + "/body.md")?.level, at(stageDirectory("program_execution") + "/body.md")?.role], [2, "previous_stage_body"], where);
    assert.deepEqual([at(stageDirectory("program_data_preparation") + "/body.md")?.level, at(stageDirectory("program_data_preparation") + "/body.md")?.role, at(stageDirectory("program_data_preparation") + "/body.md")?.delivery], [3, "other_material", "path_only"], where);
    assert.deepEqual(facts("working/prep.py"), [3, "program_source", "path_only", prep.execId], where);
    assert.deepEqual(facts(prep.stdout.path), [3, "program_log", "path_only", prep.execId]);
    assert.deepEqual(facts(prep.stderr.path), [3, "program_log", "path_only", prep.execId], "nonempty stderr remains reachable");
    assert.equal(await readText(root, prep.stdout.path), "prepared\n");
    assert.equal(await readText(root, prep.stderr.path), "prep warning on standard error\n");
    assert.deepEqual(facts(prep.receipt!), [3, "program_receipt", "path_only", prep.execId]);
    assert.ok(text.includes(prep.receipt!) && !text.includes(await readText(root, prep.receipt!)), "receipt path is not a full original receipt");
    assert.deepEqual(facts("working/prep.csv"), [3, "program_file", "path_only", prep.execId]);
    assert.deepEqual(facts("working/prep-notes.txt"), [3, "program_file", "path_only", prep.execId]);
    // Path-only copies are not authenticated as supplied original bytes; their saved bytes remain unchanged.
    assert.deepEqual(facts("working/main.py"), [3, "program_source", "path_only", main2.execId]);
    assert.deepEqual(facts(main1.entrypointCopy!.path), [3, "program_source", "path_only", undefined]);
    assert.equal(await readText(root, main1.entrypointCopy!.path), "print('main, first version')\n");
    assert.equal(await readText(root, "working/main.py"), "print('main, second version')\n");
    assert.ok(!text.includes("print('main, first version')"), "unread source is not claimed as provided");
    assert.deepEqual(facts(gone.entrypointCopy!.path), [3, "program_source", "path_only", undefined]);
    assert.equal(await readText(root, gone.entrypointCopy!.path), "print('gone')\n");
    assert.deepEqual(facts("working/gone.py"), [3, "program_source", "path_only", undefined]);
    assert.match(text, /working\/gone\.py[^\n]*not found on disk: the file does not exist now/);
    assert.equal(gone.exitCode, 2, "the removed script's failed execution stays failed");
    assert.equal(await readText(root, gone.stdout.path), "output of a script removed later\n");
    for (const run of [main1, main2, gone]) assert.deepEqual(facts(run.stdout.path), [3, "program_log", "path_only", run.execId]);
    assert.deepEqual(facts(main1.stderr.path), [3, "program_log", "path_only", main1.execId]);
    assert.equal(at(main2.stderr.path), undefined, "empty stderr stays omitted");
    for (const run of [main1, main2, gone]) {
      assert.deepEqual(facts(run.receipt!), [3, "program_receipt", "path_only", run.execId], "original receipt remains reachable");
      assert.ok(text.includes(run.receipt!) && !text.includes(await readText(root, run.receipt!)), "path-only is not a complete receipt");
    }
    const firstCopy = main1.produced.find(file => file.path === "working/result.csv")!.keptAt!;
    assert.deepEqual(facts(firstCopy), [3, "program_file", "path_only", undefined]);
    assert.equal(await readText(root, firstCopy), "run,1\n", "the first run's copy retains its own bytes");
    assert.deepEqual(facts("working/notes.txt"), [3, "program_file", "path_only", main1.execId]);
    assert.equal(await readText(root, "working/notes.txt"), NOTES);
    assert.ok(!text.includes("note line 50\n"), "path-only notes are not claimed as read");
    assert.deepEqual([...facts("working/plot.png"), at("working/plot.png")?.fileType], [3, "program_file", "path_only", main1.execId, "binary"]);
    const secondResult = main2.produced.find(file => file.path === "working/result.csv")!;
    if (index === 0) {
      assert.deepEqual(facts("working/result.csv"), [3, "program_file", "path_only", main2.execId], "the second run's current output is named");
    } else {
      assert.deepEqual(facts(secondResult.keptAt!), [3, "program_file", "path_only", undefined]);
      assert.equal(await readText(root, secondResult.keptAt!), "run,2\n", "optional rerun does not replace earlier saved bytes");
      assert.equal(at(review.stdout.path), undefined, "the review's own run is not prior-stage material");
      assert.ok(!text.includes("run as " + review.execId));
    }
    // Not at level two: a run that never started, the user's run, and Programming Plan's prototype run (another stage).
    assert.ok(!text.includes(`run as ${never.execId}`) && at(never.stdout.path) === undefined, "a run never started is not there");
    assert.ok(!text.includes(`run as ${user.execId}`) && at(user.stdout.path) === undefined && at(user.receipt ?? "-") === undefined, "a run the user requested is not there");
    assert.deepEqual(facts("working/user.csv").slice(0, 3), [3, "program_file", "path_only"], "the user's run's file is a registered task file (level three)");
    assert.ok(!text.includes(`run as ${proto.execId}`) && at(proto.stdout.path) === undefined, "Programming Plan's run is not there");
    assert.deepEqual(facts("working/proto.py").slice(0, 3), [3, "model_file", "path_only"], "another stage's script stays at level three");
  }
  // Review mode records level-two contents; path-only run items cannot masquerade as read originals.
  const reviewRecord = await readJson<DeliveryRecord>(root, `${stageDirectory("computation_review")}/delivery.json`);
  const received = (reviewRecord.reviewMode as { calls: { received: { path: string; role: string; sha256: string | null }[] }[] }).calls.flatMap(call => call.received);
  for (const [relative, role] of [[main1.receipt!, "program_receipt"], [prep.receipt!, "program_receipt"], [main1.entrypointCopy!.path, "program_source"], [prep.stdout.path, "program_log"], ["working/prep.csv", "program_file"]] as const)
    assert.ok(!received.some(item => item.path === relative && item.role === role), `review mode does not claim path-only ${relative} (${role}) was read`);

  // Evidence Synthesis (decision D7): the bodies of Computation Review (its previous stage) and Derivation Review, complete and
  // verbatim, and the records summary, at level two.
  const synthesis = requests.filter(request => request.stageId === "evidence_synthesis");
  const reviewBody = `${stageDirectory("computation_review")}/body.md`, derivationBody = `${stageDirectory("derivation_review")}/body.md`;
  const contractBody = `${stageDirectory("research_target_contract")}/body.md`, planBody = `${stageDirectory("programming_plan")}/body.md`;
  const comparisonBody = `${stageDirectory("novelty_context_check")}/body.md`;
  assert.deepEqual(JSON.parse(JSON.stringify(LIGHTWEIGHT_FLOW.materials.evidence_synthesis.level2)), [
    { stage: "computation_review" }, { stage: "derivation_review", parts: ["body"] }, { stage: "novelty_context_check", parts: ["body"] }, { stage: "research_target_contract", parts: ["body"] },
  ], "1.4.8 retains the original reviews/contract and directly supplies the source-located comparison at level two");
  for (const request of synthesis) {
    const inventory = await readJson<InputInventory>(root, callPaths(request.callId).inputs);
    const at = (relative: string) => inventory.entries.find(entry => entry.path === relative);
    assert.deepEqual([at(reviewBody)?.level, at(reviewBody)?.role, at(reviewBody)?.delivery], [2, "previous_stage_body", "provided"]);
    assert.deepEqual([at(derivationBody)?.level, at(derivationBody)?.role, at(derivationBody)?.delivery], [2, "stage_material", "provided"]);
    assert.deepEqual([at(contractBody)?.level, at(contractBody)?.role, at(contractBody)?.delivery], [2, "stage_material", "provided"]);
    assert.deepEqual([at(comparisonBody)?.level, at(comparisonBody)?.role, at(comparisonBody)?.delivery], [2, "stage_material", "provided"]);
    assert.ok(request.requestText.includes(await readText(root, comparisonBody)), "the original contribution comparison reaches the actual synthesis request verbatim");
    assert.deepEqual([at(planBody)?.level, at(planBody)?.role, at(planBody)?.delivery], [3, "other_material", "provided"], "the actual plan body is offered at level three, not promoted to level two");
    assert.ok(request.requestText.includes(await readText(root, planBody)) && request.requestText.includes(PLANNED_OUTPUT_MARKER), "the delivered plan's marker reaches the actual synthesis request verbatim");
    assert.ok(request.requestText.includes("Reconcile the Research Contract evidence plan and the Programming Plan's required calculations, outputs and figures with the actual records."), "the reconciliation instruction is present in the actual request");
    assert.ok(request.requestText.includes("Distinguish completed, revised, unperformed and genuinely inapplicable work with reasons"), "unfinished work remains distinct from inapplicable work without blocking delivery");
    for (const body of [reviewBody, derivationBody]) assert.ok(request.requestText.includes(await fs.readFile(path.join(root, ...body.split("/")), "utf8")), `evidence_synthesis: ${body} verbatim`);
    assert.ok(request.requestText.includes("The computation review: each output read in full or in part."));
    assert.ok(request.requestText.includes(FIGURE_HANDOFF), "the exact plot path, same-run backing data and unperformed pixel check reach synthesis");
    assert.ok(request.requestText.includes("Carry a compact mapping of useful figures to their exact task paths, source outputs, plotting records and limitations"), "synthesis hands traceable figures onward to the manuscript");
    const summary = inventory.entries.find(entry => entry.role === "records_summary");
    assert.deepEqual([summary?.level, summary?.delivery], [2, "provided"], "the records summary");
    assert.match(request.requestText, /working\/main\.py \| completed \|/, "the summary names the program runs");
    // Evidence Synthesis gives no program run at level two (the part programs is Computation Review's).
    assert.equal(inventory.entries.filter(entry => entry.level === 2 && entry.role.startsWith("program_")).length, 0);
  }

  // Records, registrations, copies, receipts and request entries correspond (acceptance A6); the invariants hold.
  await assertExecutionCorrespondence(root);
  await assertInvariants(root);
  // The request records: from Computation Review's second request on, with the files as they are; before it, with working/result.csv
  // as the second run of Program Execution left it (Computation Review's own run rewrote it since) and the removed script back.
  const secondReview = requests.indexOf(reviewRequests[1]);
  await assertRequestRecords(root, requests.slice(secondReview));
  await fs.writeFile(path.join(root, "working", "result.csv"), "run,2\n");
  await fs.writeFile(path.join(root, "working", "gone.py"), "print('gone')\n");
  await assertRequestRecords(root, requests.slice(0, secondReview));

  // M12a review (findings 4, 19, 7, 21): linked runs from the Program Execution and Program Data Preparation boundaries (the origin's
  // working/result.csv and gone.py hold again what they held at Program Execution). The linked run from the Program Data Preparation
  // boundary does Program Execution itself (the same tool round: its own runs).
  const originId = path.basename(root);
  const originRuns = [...records.keys()];
  const runsNote = `; any program runs started in this stage were made in the origin task ${originId}, not executed by this linked run; optional original historical record, receipt and entrypoint copies are named under inherited/auditable-history/ when retained, with their export SHA and missing-evidence limitations; they are not this task's execution history; registered output files remain named under inherited/ with their original provenance`;
  for (const boundary of ["program_execution", "program_data_preparation"] as const) {
    const where = `linked run from ${boundary}`;
    // Budgets of their own: by default a linked run gets what the origin leaves after the linked runs made before it (decision D18).
    const created = await createLinkedRun(root, { boundaryStageId: boundary, requestLimit: 50, timeLimitMs: 3_600_000 }, { tasksRoot });
    assert.ok(!("problems" in created), `${where}: ${JSON.stringify(created)}`);
    const linkedRoot = path.join(tasksRoot, created.taskId);
    const linkedPrograms = new FakePrograms();
    linkedPrograms.script = programs.script;
    const linkedTools = new CompositeTools([new SourceTools({ cacheRoot: null, fetch: refusingFetch, retryDelaysMs: [] }), linkedPrograms.tools()]);
    const linkedRequests: { callId: string; stageId: StageId; requestText: string }[] = [];
    const linkedAuthor = new ScriptedProvider(request => {
      linkedRequests.push(request);
      if (request.stageId === "program_execution" && !request.requestText.includes("## Tool rounds of this stage"))
        return { text: toolBlock(roundOf("program_execution")), finishReason: "stop", usage: { inputTokens: 1, outputTokens: 1 } };
      if (request.stageId === "computation_review") return { text: structuredAnswer({ body: `${FIXTURE}\nThe computation review of the linked run.\n`, note: `${FIXTURE}\nNote of the linked run.\n` }), finishReason: "stop" };
      return constructedAnswer(request);
    });
    // Deliberate stronger-provision fixture for all five original historical-tampering rejection checks below.
    // This existing test-only override does not restore a strict-science duty or change the lightweight default.
    const linkedEngine = await LightweightEngine.open(linkedRoot, { provider: linkedAuthor, tools: linkedTools, recordsSummary: generateRecordsSummary,
      materials: { computation_review: { level2: [{ stage: "previous", parts: ["body", "files", "programs"] },
        { stage: "program_data_preparation", parts: ["body", "files", "programs"] }, { stage: "programming_plan", parts: ["body"] },
        { stage: "calculation_need_check", parts: ["body"] }, { stage: "data_contract", parts: ["body"] },
        { stage: "derivation_review", parts: ["body"] }, { stage: "derivation_execution", parts: ["body"] },
        { stage: "research_target_contract", parts: ["body"] }], level3: [{ stage: "data_intake_validation", parts: ["body"] }] } } });
    assert.equal((await linkedEngine.setStopBoundary("computation_review")).rejection, undefined);
    for (let step = 0; step < 10 && !(await linkedEngine.getState()).position?.delivered.includes("computation_review"); step++) assert.equal((await linkedEngine.advance()).rejection, undefined);
    assert.ok((await linkedEngine.getState()).position?.delivered.includes("computation_review"), `${where}: Computation Review delivered (${JSON.stringify((await linkedEngine.getState()).machine)})`);
    const review = linkedRequests.filter(request => request.stageId === "computation_review");
    assert.equal(review.length, 1, `${where}: one Computation Review request`);
    const text = review[0].requestText;
    if (evidence) await fs.writeFile(path.join(evidence, `program-linked-${boundary}-20-computation_review-1.md`), text);
    const inventory = await readJson<InputInventory>(linkedRoot, callPaths(review[0].callId).inputs);
    const at = (relative: string) => inventory.entries.find(entry => entry.path === relative);
    assert.ok(text.includes(definition.stageTexts.computation_review.trimEnd()), `${where}: the stage task text`);
    // The body of each inherited source stage says where its runs are recorded; this task's own Program Execution does not.
    const inheritedSources: StageId[] = boundary === "program_execution" ? ["program_execution", "program_data_preparation"] : ["program_data_preparation"];
    for (const stageId of inheritedSources) {
      const body = `inherited/${stageDirectory(stageId)}/body.md`;
      assert.equal(at(body)?.level, 2, `${where}: ${body} at level two`);
      assert.ok(text.includes(`### Stage ${stageIndex(stageId) + 1} ${stageLabel(stageId)} (${stageId}), inherited (historical judgement, to be re-checked), body${runsNote}: ${body} (`), `${where}: the label of ${body}`);
    }
    // Original historical copies may be at level two, but are not own runs or own execution records.
    for (const execId of originRuns) {
      assert.ok(!text.includes(`run as ${execId}`) && !text.includes(`standard output of program run ${execId}`), `${where}: ${execId} is not given`);
      assert.equal(await exists(linkedRoot, executionPaths(execId).record), false, `${where}: the record of ${execId} is not in the linked task`);
    }
    const levelTwoRuns = inventory.entries.filter(entry => entry.level === 2 && entry.role.startsWith("program_"));
    assert.ok(levelTwoRuns.every(entry => entry.execution === undefined || !originRuns.includes(entry.execution)), `${where}: no level-two entry names a run of the origin`);
    // The level-three label of a program output the linked run inherited names its record in the origin task (findings 7, 21).
    const output = boundary === "program_execution" ? { path: "inherited/working/result.csv", run: main2, by: "model" } : { path: "inherited/working/prep.csv", run: prep, by: "model" };
    assert.deepEqual([at(output.path)?.level, at(output.path)?.role, at(output.path)?.delivery], [3, "program_file", "path_only"], `${where}: ${output.path}`);
    for (const { path: relative, run, by } of [output, ...(boundary === "program_execution" ? [{ path: "inherited/working/user.csv", run: user, by: "user" }] : [])])
      assert.ok(text.includes(`- ${relative} (Program output of program run ${run.execId} (requested by the ${by}; record ${executionPaths(run.execId).record} in task ${originId}, not in this task; registered `),
        `${where}: the label of ${relative} names its record in the origin task`);
    assert.doesNotMatch(text, /; record run\/executions\/[^;]+\/record\.json; registered [^)]+\); inherited from /, `${where}: no inherited output's record is named as a path of this task`);
    // The records summary: what the inherited call records hold, and never that no program ran.
    const summary = inventory.entries.find(entry => entry.role === "records_summary");
    assert.deepEqual([summary?.level, summary?.delivery], [2, "provided"], `${where}: the records summary`);
    const summaryText = await readText(linkedRoot, summary!.path);
    assert.ok(!summaryText.includes("No program run was requested or executed."), `${where}: the summary does not say that no program ran`);
    const number = stageIndex(boundary) + 1;
    assert.ok(summaryText.includes(`This task is a linked run: its first ${number} stages, up to ${number} ${stageLabel(boundary)}, were inherited from the origin task ${originId}. `
      + "Program runs of those stages (requested by the model or by the user) were made in the task that delivered each stage and are recorded there"), `${where}: ${summaryText}`);
    if (boundary === "program_execution") {
      assert.ok(summaryText.includes("The inherited call records (inherited/calls/) hold 6 program requests of the model in those stages (by stage: 17 Programming Plan 1, "
        + "18 Program Data Preparation 2, 19 Program Execution 3; by outcome: completed 4, failed 2)."), `${where}: ${summaryText}`);
      assert.ok(summaryText.includes("This linked run itself has requested or executed no program run since it was created."));
      // M12a review fix batch 10 (recheck of findings 4 and 19): no runs table follows here, so the paragraph names this section.
      assert.ok(summaryText.includes("execution records are not inherited, so this section lists only this task's own runs, and no result of an inherited stage is shown to be uncomputed by its runs not being listed here. "), `${where}: ${summaryText}`);
      assert.ok(!summaryText.includes("the table below lists only"), `${where}: no table below is spoken of`);
      assert.equal(levelTwoRuns.filter(entry => !entry.path.startsWith("inherited/auditable-history/")).length, 0, `${where}: no own program item at level two`);
      assert.ok(levelTwoRuns.some(entry => entry.role === "program_source") && levelTwoRuns.some(entry => entry.role === "program_receipt"), `${where}: auditable original source and receipt copies are supplied`);
      assert.ok(levelTwoRuns.every(entry => entry.execution === undefined && entry.path.startsWith("inherited/auditable-history/")), `${where}: historical copies never become this task's execution identity`);
    } else {
      assert.ok(summaryText.includes("The inherited call records (inherited/calls/) hold 3 program requests of the model in those stages (by stage: 17 Programming Plan 1, "
        + "18 Program Data Preparation 2; by outcome: completed 2, failed 1)."), `${where}: ${summaryText}`);
      assert.match(summaryText, /working\/main\.py \| completed \|/, `${where}: this task's own runs are listed`);
      assert.ok(summaryText.includes("execution records are not inherited, so the table below lists only this task's own runs"), `${where}: the table below is this task's`);
      // This task's Program Execution: its body (no note) and its runs at level two.
      assert.equal(at(`${stageDirectory("program_execution")}/body.md`)?.role, "previous_stage_body");
      assert.ok(text.includes(`### Stage 19 Program Execution (program_execution), body: ${stageDirectory("program_execution")}/body.md (`), `${where}: this task's own body, no note`);
      assert.ok(levelTwoRuns.some(entry => entry.role === "program_source" && entry.path === "working/main.py") && levelTwoRuns.some(entry => entry.role === "program_receipt"), `${where}: its own runs at level two`);
    }
    // No absolute path of the machine in any request of the linked run.
    const realTasks = await fs.realpath(tasksRoot);
    for (const request of linkedRequests) {
      for (const absolute of new Set([tasksRoot, realTasks, tasksRoot.replaceAll("\\", "/"), realTasks.replaceAll("\\", "/")]))
        assert.ok(!request.requestText.toLowerCase().includes(absolute.toLowerCase()), `${where}: no ${absolute} in the request`);
      assert.doesNotMatch(request.requestText, /(?:^|[\s('"`])[A-Za-z]:[\\/]/m, `${where}: no drive-letter path in the request`);
    }
    await assertExecutionCorrespondence(linkedRoot);
    if (boundary === "program_execution") {
      // Negative checks of the test invariant itself: a historical namespace is not a bypass
      // for missing catalogue/manifest, changed bytes, own identity or source equivalence.
      const sourceEntry = levelTwoRuns.find(entry => entry.role === "program_source" && entry.delivery === "provided")!;
      assert.ok(sourceEntry, "synthetic historical source supplied for invariant fault injection");
      const fault = async (relative: string, change: (bytes: Buffer) => Buffer, expected: RegExp) => {
        const absolute = path.join(linkedRoot, ...relative.split("/"));
        const original = await fs.readFile(absolute);
        try {
          await fs.writeFile(absolute, change(original));
          await assert.rejects(assertExecutionCorrespondence(linkedRoot), expected);
        } finally { await fs.writeFile(absolute, original); }
      };
      await fault("inherited/inheritance.json", bytes => {
        const record = JSON.parse(bytes.toString("utf8")); delete record.historicalExecutionEvidence;
        return Buffer.from(JSON.stringify(record));
      }, /exact historical file identity/);
      await fault("inherited/manifest.json", bytes => {
        const manifest = JSON.parse(bytes.toString("utf8"));
        manifest.files = manifest.files.filter((file: { path: string }) => file.path !== sourceEntry.path);
        return Buffer.from(JSON.stringify(manifest));
      }, /immutable export entry/);
      await fault(sourceEntry.path, bytes => {
        const damaged = Buffer.from(bytes); damaged[0] ^= 1; return damaged;
      }, /original export bytes/);
      await fault(callPaths(review[0].callId).inputs, bytes => {
        const input = JSON.parse(bytes.toString("utf8"));
        input.entries.find((entry: { path: string }) => entry.path === sourceEntry.path).execution = originRuns[0];
        return Buffer.from(JSON.stringify(input));
      }, /not this task's execution identity/);
      await fault("inherited/inheritance.json", bytes => {
        const record = JSON.parse(bytes.toString("utf8"));
        for (const run of record.historicalExecutionEvidence.runs)
          for (const file of run.files) if (file.path === sourceEntry.path) file.recordedSha256 = "0".repeat(64);
        return Buffer.from(JSON.stringify(record));
      }, /original execution-source equivalence/);
      await assertExecutionCorrespondence(linkedRoot);
    }
    await assertInvariants(linkedRoot);
    await assertRequestRecords(linkedRoot, review);
  }
});
