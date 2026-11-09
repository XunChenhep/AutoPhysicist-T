// Flow 1.5.0 (F2, stable request prefix): what stays the same within a stage goes before what changes with every request, so
// consecutive requests of one stage share their bytes up to the first new tool round (a provider's prompt cache can reuse
// them). The call id, the supplementary rounds used and the budget figures go in a last section "This request" (common text
// request-status); the tool and budget blocks say that these figures are there, and the heading of the tool rounds carries no
// count. The records summary generated for each request of the stages that carry one is given after that section's figures,
// still a level-two material, and the local-records paragraph names no call. inputs.json records requestLayout 2 (absent: the
// earlier layout, the call id on line 5). Constructed with the real engine, the real local source tools (read_file, write_file,
// list_files; no network) and scripted answers (label: constructed); no research.
// Set LW_PREFIX_EVIDENCE to a file to keep the measured common prefixes there (JSON).
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { callPaths, type InputInventory } from "../../src/lightweight/calls.js";
import { fillCommon } from "../../src/lightweight/commonBlocks.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import { generateRecordsSummary } from "../../src/lightweight/recordsSummary.js";
import { blockValues, capabilitySection, type RequestContext } from "../../src/lightweight/request.js";
import { LIGHTWEIGHT_STAGES, stageIndex, type StageId } from "../../src/lightweight/stages.js";
import { SourceTools } from "../../src/lightweight/tools/sources.js";
import type { ProviderRequest } from "../../src/lightweight/types.js";
import { constructedAnswer } from "./helpers/constructed.js";
import { ScriptedProvider } from "./helpers/scriptedProvider.js";
import { ScriptedTools, toolBlock } from "./helpers/scriptedTools.js";
import { newTask, readJson } from "./helpers/taskFixture.js";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const ROUND_CAP = 3;
/** Stages answered with two tool rounds before their delivery: an ordinary stage and a review stage that carries the records summary. */
const MULTI_ROUND: readonly StageId[] = ["reference_intake", "derivation_review"];
/** Round 1 reads a task file (its output saved under calls/<call>/ops/); round 2 writes a file (a model-written registration) and lists a directory. */
const written = (stageId: StageId) => `working/f2-${stageId}.md`;
const rounds = (stageId: StageId) => [[{ tool: "read_file", path: "run/user-goal.md" }],
  [{ tool: "write_file", path: written(stageId), content: "Constructed note written in a tool round.\n" }, { tool: "list_files", path: "run" }]];
const STATUS_HEADING = "## This request";
const TOOL_ROUNDS = "\n## Tool rounds of this stage\n";

/** Bytes two texts share from their start. */
function commonPrefix(a: string, b: string): number {
  const x = Buffer.from(a), y = Buffer.from(b);
  let n = 0;
  while (n < x.length && n < y.length && x[n] === y[n]) n++;
  return n;
}
const byteOffset = (text: string, needle: string) => { const at = text.indexOf(needle); return at < 0 ? -1 : Buffer.byteLength(text.slice(0, at)); };
const lineAtByte = (text: string, byte: number) => Buffer.from(text).subarray(0, byte).toString("utf8").split("\n").length;

/** The last section of a request: from its "## This request" heading to the end. */
function statusSection(text: string): string {
  const at = text.lastIndexOf(`\n${STATUS_HEADING}\n`);
  assert.ok(at >= 0, "the request has a last section This request");
  return text.slice(at + 1);
}

test("F2 (flow 1.5.0, constructed): consecutive requests of a stage share every byte up to the first new tool round; the call id, the rounds used and the budget figures are in the last section This request; the records summary of a review stage follows them", async t => {
  const { root } = await newTask(t, { roundCap: ROUND_CAP });
  const perStage = new Map<StageId, number>();
  const provider = new ScriptedProvider(request => {
    const number = (perStage.get(request.stageId) ?? 0) + 1;
    perStage.set(request.stageId, number);
    return MULTI_ROUND.includes(request.stageId) && number <= 2 ? { text: toolBlock(rounds(request.stageId)[number - 1]), finishReason: "stop" } : constructedAnswer(request);
  });
  const tools = new SourceTools({ cacheRoot: null, fetch: async () => assert.fail("This constructed run cannot fetch") });
  const engine = await LightweightEngine.open(root, { provider, tools, recordsSummary: generateRecordsSummary });
  for (const stage of LIGHTWEIGHT_STAGES.slice(0, stageIndex("derivation_review") + 1)) {
    const result = await engine.advance();
    assert.equal(result.view.position?.delivered.at(-1), stage.id, `${stage.id} delivered: ${JSON.stringify(result.view.machine)}`);
  }

  const evidence: Record<string, unknown>[] = [];
  for (const stageId of MULTI_ROUND) {
    const requests: ProviderRequest[] = provider.requests.filter(request => request.stageId === stageId);
    assert.equal(requests.length, 3, `${stageId}: two tool rounds, then the delivery`);
    for (const [index, request] of requests.entries()) {
      const text = request.requestText, lines = text.split("\n"), where = `${stageId} request ${index + 1}`;
      const inventory = await readJson<InputInventory>(root, callPaths(request.callId).inputs);
      assert.equal(inventory.requestLayout, 2, `${where}: inputs.json records the layout (request.ts REQUEST_LAYOUT)`);
      // The head: the stage line, the next stage, then the stage task; no call id.
      assert.match(lines[0], new RegExp(`^AutoPhysicist lightweight flow [\\d.]+: stage \\d+ of 25, .* \\(${stageId}\\)$`));
      assert.equal(lines[1], ""); assert.match(lines[2], /^Next stage: /); assert.equal(lines[3], "");
      assert.equal(lines[4], `## Stage task: ${LIGHTWEIGHT_STAGES[stageIndex(stageId)].label}`, `${where}: line 5 is the stage task, not the call line`);
      // The call id first occurs after the materials, the local records and the tool rounds: in the listing, the saved-read directory or the last section.
      const tail = Math.min(...["\n## Materials not provided complete in this request\n", "\n## Saved read availability in this request\n", `\n${STATUS_HEADING}\n`]
        .map(heading => text.indexOf(heading)).filter(at => at >= 0));
      assert.ok(text.indexOf(request.callId) > tail && tail > text.lastIndexOf("\n## Local records of this task\n") && (index === 0 || tail > text.indexOf(TOOL_ROUNDS)),
        `${where}: the call id first occurs after the tool rounds`);
      // The last section: the call, the rounds used, the budget figures recorded with the request.
      const status = statusSection(text), budget = inventory.budget!;
      assert.ok(status.startsWith(`${STATUS_HEADING}\n\nCall ${request.callId}.\n\nSupplementary rounds used in this stage: ${index} of ${ROUND_CAP}.\n\n`
        + `Remaining budget before this request is sent: ${budget.text.remainingBudget}. Writing reserve for drafting, review and the Final Report: ${budget.text.writingReserve}.`), `${where}: ${status.slice(0, 400)}`);
      assert.equal(text.split(`\n${STATUS_HEADING}\n`).length - 1, 1, `${where}: one last section`);
      assert.doesNotMatch(text.slice(0, text.lastIndexOf(`\n${STATUS_HEADING}\n`)), /Supplementary rounds used in this stage: \d+ of \d+|Remaining budget before this request is sent: |^Call call-/m,
        `${where}: no figure before the last section`);
      assert.ok(text.includes(fillCommon("tools-offered", { toolRequests: "", toolList: "", rulePrompts: "" }).split("\n\n")[1].split(" To use tools")[0]), `${where}: the tool statement says where the rounds are`);
      if (index > 0) assert.ok(text.includes(`${TOOL_ROUNDS}\n### Tool round 1 (answer of call ${requests[0].callId})\n`), `${where}: the heading of the tool rounds has no count`);
      // What a tool round added (its saved output, the registration of the file it wrote) first occurs after the tool rounds begin.
      if (index > 0) assert.ok(byteOffset(text, `calls/${requests[0].callId}/ops/01.output.txt`) > byteOffset(text, TOOL_ROUNDS), `${where}: the read's saved output`);
      if (index > 1) assert.ok(byteOffset(text, written(stageId)) > byteOffset(text, TOOL_ROUNDS), `${where}: the written file is named only after the tool rounds begin`);
      // The records summary of the review stage: level two, given after the last section's figures; the local-records paragraph names no call.
      const summaryPath = `calls/${request.callId}/records-summary.md`;
      const entries = inventory.entries.filter(entry => entry.role === "records_summary");
      if (stageId === "derivation_review") {
        assert.deepEqual(entries.map(entry => [entry.path, entry.level, entry.delivery]), [[summaryPath, 2, "provided"]]);
        assert.ok(status.includes(`\n### Records summary of this task, generated locally for this request from the application's own records: ${summaryPath} (`), `${where}: the summary is in the last section`);
        assert.ok(status.includes(`----- begin ${summaryPath} -----\n# Records summary of this task\n`), `${where}: complete`);
        assert.ok(status.trimEnd().endsWith(`----- end ${summaryPath} -----`), `${where}: the summary ends the request`);
        const levelTwo = text.slice(text.indexOf("## Materials of this stage (level two)"), text.indexOf("## Other materials (level three)"));
        assert.ok(levelTwo.includes(fillCommon("records-summary-at-end")), `${where}: level two says where its records summary is`);
        assert.ok(!levelTwo.includes(summaryPath), `${where}: level two names no call`);
        const records = text.slice(text.indexOf("## Local records of this task"), text.indexOf("\n## ", text.indexOf("## Local records of this task") + 3));
        assert.ok(!records.includes(request.callId) && records.includes("A summary of them, generated for this request, is among the level-two materials of this stage: given at the end of this request when it is provided complete, otherwise named by path in the list of materials not provided complete."), `${where}: ${records.slice(-300)}`);
        assert.ok(text.indexOf(summaryPath) > tail, `${where}: the summary path first occurs after the tool rounds (the saved-read directory or the last section)`);
      } else assert.deepEqual(entries, []);
    }
    for (let index = 1; index < requests.length; index++) {
      const before = requests[index - 1].requestText, after = requests[index].requestText;
      const newRound = byteOffset(after, index === 1 ? TOOL_ROUNDS : `\n### Tool round ${index} (answer of call `) + 1;
      const prefix = commonPrefix(before, after);
      evidence.push({ stageId, pair: `${index}->${index + 1}`, prefixBytes: prefix, newRoundAtByte: newRound, reachesNewRound: prefix >= newRound,
        bytes: [Buffer.byteLength(before), Buffer.byteLength(after)], sharedOfLater: Number((prefix / Buffer.byteLength(after)).toFixed(4)),
        firstDifferenceLine: lineAtByte(after, prefix), firstDifferenceText: (after.split("\n")[lineAtByte(after, prefix) - 1] ?? "").slice(0, 100) });
      assert.ok(newRound > 0 && prefix >= newRound, `${stageId} request ${index} -> ${index + 1}: the common prefix (${prefix} bytes) reaches the first new tool round (byte ${newRound})`);
    }
  }
  if (process.env.LW_PREFIX_EVIDENCE) {
    await fs.mkdir(path.dirname(process.env.LW_PREFIX_EVIDENCE), { recursive: true });
    await fs.writeFile(process.env.LW_PREFIX_EVIDENCE, `${JSON.stringify({ label: "constructed (requestStablePrefix.test.ts)", rows: evidence }, null, 1)}\n`);
  }
});

test("F2 (flow 1.5.0): a continuation names the call it continues in the last section; the tool and budget blocks do not depend on the figures; the export describes the last section", async t => {
  const { root } = await newTask(t);
  const provider = new ScriptedProvider((request, number) => (number === 1 ? { text: "segment one ", finishReason: "length" } : constructedAnswer(request)));
  await (await LightweightEngine.open(root, { provider, tools: new ScriptedTools() })).advance();
  assert.equal(provider.count, 2);
  const [first, continuation] = provider.requests;
  assert.ok(statusSection(continuation.requestText).startsWith(`${STATUS_HEADING}\n\nCall ${continuation.callId}. This request continues the answer of call ${first.callId}.\n\n`));
  assert.ok(statusSection(first.requestText).startsWith(`${STATUS_HEADING}\n\nCall ${first.callId}.\n\n`));
  assert.ok(continuation.requestText.indexOf("## Continuation") < continuation.requestText.lastIndexOf(`\n${STATUS_HEADING}\n`), "the answer so far comes before the last section");
  // The head of the continuation is the head of the request it continues (the call line is no longer line 5).
  assert.deepEqual(continuation.requestText.split("\n").slice(0, 5), first.requestText.split("\n").slice(0, 5));
  const context = (roundsUsed: number, remaining: string): RequestContext => ({ plan: { purpose: "stage" }, offeredTools: ["read_file", "list_files"], withheld: null, roundsUsed, roundCap: 8,
    answerSoFar: [], continuation: null, toolRounds: [], budget: { text: { remainingBudget: remaining, writingReserve: remaining } } as unknown as RequestContext["budget"] });
  assert.equal(capabilitySection(context(0, "a")), capabilitySection(context(5, "b")), "the tool statement carries no count");
  assert.equal(fillCommon("budget", blockValues(context(0, "requests: 9 of 10 remain"), "reference_intake", "x")), fillCommon("budget", blockValues(context(3, "requests: 1 of 10 remain"), "reference_intake", "x")),
    "the budget block carries no figure");
  assert.ok(fillCommon("tools-offered", { toolRequests: "=== AP:TOOL-REQUESTS ===", toolList: "", rulePrompts: "" }).includes("in the section This request"), "the tool statement says where the rounds used are");
  assert.ok(fillCommon("budget").includes("in the section This request"), "the budget block says where the figures are");
  // The prompt export (build-flow) describes the last section with the composition.
  const prompts = (await fs.readFile(path.join(REPO, "docs/lightweight/flow-prompts.txt"), "utf8")).replace(/\n/g, " ");
  const composition = prompts.slice(prompts.indexOf("== Request composition per stage"), prompts.indexOf("Shrink ladder (runtimeDefaults.shrinkLadder)"));
  assert.ok(composition.includes("Every request ends with the section This request (request-status)"), composition.slice(0, 300));
});
