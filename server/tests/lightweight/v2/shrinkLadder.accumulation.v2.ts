// V2 layer, not in the quick layer (run with: npx tsx --test "tests/lightweight/v2/*.v2.ts"): about 2 MB requests composed
// several times. M11a part C (M10b defect F1; coordinator decision F1 of the M10b stop point): the declared input limit of the
// blind instance (800,000 tokens) and the accumulation of a stage's tool rounds stay as they are, and this test shows the shrink
// ladder actually running on an accumulated request, which no real run has reached (M10b req-0006 was 1,248,848 bytes, 74 % of the
// limit by the local estimate). The shape of req-0006 is reproduced: Novelty Context Check after Source 1-4 and Idea Generation,
// four tool rounds whose results come back with every later request of the stage, the fifth request a delivery, the section
// "Tool rounds of this stage" about 83.5 % of the request and the level-two and level-three materials about 8 %; the sizes are
// scaled by about 1.6 so that the fifth request is over the declared limit while the fourth is not. The real flow definition's
// materials of the stage are used. Engineering fixture only: synthetic text (TeX-like lines and search listings), no model call.
// Each round reads two other comparators (eight papers in all, each with its own text), as req-0006 read different papers whole.
// Since the M286 baseline (abf3e60) a completed read whose saved body is byte-identical to a later read of the same file is carried
// once, by path to the later copy (request.ts readBodyAliases); the earlier fixture reread the same two papers with the same bytes
// in every round, so only the last round's reads were carried and the request no longer had req-0006's shape (tool rounds 71.7 %).
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { callPaths, type InputInventory } from "../../../src/lightweight/calls.js";
import { LightweightEngine } from "../../../src/lightweight/engine.js";
import { estimateTokens, type ModelLimitsReading } from "../../../src/lightweight/modelLimits.js";
import { LIGHTWEIGHT_STAGES, stageDirectory, type StageId } from "../../../src/lightweight/stages.js";
import type { ProviderRequest } from "../../../src/lightweight/types.js";
import { ScriptedProvider } from "../helpers/scriptedProvider.js";
import { ScriptedTools, structuredAnswer, toolBlock } from "../helpers/scriptedTools.js";
import { assertRequestRecords, newTask, readDelivery, readJson } from "../helpers/taskFixture.js";

const FIXTURE = "SYNTHETIC ACCUMULATION FIXTURE - NOT RESEARCH";
const TARGET: StageId = "novelty_context_check";
const STAGES = LIGHTWEIGHT_STAGES.map(stage => stage.id);
const DECLARED = 800_000;
const MODEL = "declared-model";
/** M10b req-0006: the tool-rounds section 1,042,940 of 1,248,848 bytes (m10b-defects.md F1). */
const REQ_0006 = { total: 1_248_848, toolRounds: 1_042_940 };
const TOOL_SHARE = REQ_0006.toolRounds / REQ_0006.total;

/** A TeX-like line of a paper as read_file shows it (line number, "| ", symbols and digits, the paper's path), about 130 bytes. */
const texLine = (paper: string) => (number: number) => `${String(number).padStart(5, " ")}| \\begin{equation} F_{${number % 97}}(T,\\mu_B) = ${number}.${number % 13} \\, T^4 + \\chi_2 \\mu_B^2 / 2 \\end{equation} % ${paper} ${FIXTURE}\n`;
/** A record of a search listing (title, identifiers, authors, abstract), about 700 bytes. */
const record = (number: number) => `## ${number}. Synthetic record ${number} on a fixture topic\nrecord ${3_000_000 + number} · https://inspirehep.net/literature/${3_000_000 + number}\nAuthors: A. Fixture; B. Fixture and ${number % 7} more · Preprint date 2025-0${1 + number % 9}-1${number % 10}\nAbstract: ${`${FIXTURE} abstract sentence ${number} with <math><mi>T</mi><mo>=</mo><mn>${number}</mn></math> and symbols (x_${number}). `.repeat(3)}\n\n`;
const text = (make: (index: number) => string, bytes: number) => { let out = ""; for (let index = 1; out.length < bytes; index++) out += make(index); return out; };
const body = (stageId: StageId, bytes: number) => `${FIXTURE}\nBody of ${stageId}.\n${text(index => `Line ${index} of the ${stageId} body: a synthetic sentence with numbers ${index}.${index % 10} and symbols (a+b)^2.\n`, bytes)}`;

/** Level two and three of the target (definition 0.6.0): Idea Generation body and files, Literature Survey body; the Source Digest body (lines 1-80 on the ladder). */
const BODIES: Partial<Record<StageId, number>> = { idea_generation: 70_000, literature_survey: 60_000, source_resolution_digest: 40_000 };
/** A research note (level one, about 20 KB) and issues and revisions of each stage (the revision record, about 12 KB each), as long as M10b's. */
const NOTE_BYTES = 20_000, ISSUE_BYTES = 12_000;

function limits(inputTokens: number): ModelLimitsReading { return { limits: new Map([[MODEL, { modelId: MODEL, inputTokens }]]), problems: [] }; }

/** Stages 1-5 delivered, then Novelty Context Check with four tool rounds (read_file, read_file, search) and a delivery; sizes from the stage's first request. */
async function run(t: TestContext, modelLimits?: ModelLimitsReading) {
  const { root } = await newTask(t, { userGoal: { focusOrExclusions: `${FIXTURE}: no research.` } });
  const requests: ProviderRequest[] = [];
  let perRound = 0;
  const provider = new ScriptedProvider(request => {
    requests.push(request);
    if (request.stageId !== TARGET) {
      const size = BODIES[request.stageId] ?? 4_000;
      return { text: structuredAnswer({ body: body(request.stageId, size), note: `${FIXTURE}\nResearch note after ${request.stageId}.\n${text(index => `Note line ${index}: claim ${index} rests on source equation (${index}) within 0.${index % 10} of the value.\n`, NOTE_BYTES)}`,
        issues: [`${FIXTURE}: issues of ${request.stageId}.\n${text(index => `- Issue ${index}: a synthetic open point with a location (lines ${index}-${index + 3}).\n`, ISSUE_BYTES)}`],
        files: request.stageId === "idea_generation" ? [{ name: "candidates.csv", content: "candidate,test\n1,synthetic\n2,synthetic\n" }] : [] }), finishReason: "stop" };
    }
    const round = (request.requestText.match(/^### Tool round \d+ \(answer of call/gm) ?? []).length;
    if (round === 0) {
      // The rest of the request (everything but the tool rounds) is about the stage's first request; the four rounds' outputs
      // are sized so that the tool-rounds section of the fifth request is the share of req-0006.
      const other = Buffer.byteLength(request.requestText);
      perRound = Math.round(((TOOL_SHARE / (1 - TOOL_SHARE)) * other) / 4);
    }
    if (round < 4) return { text: toolBlock([{ tool: "read_file", path: `sources/paper-${round + 1}a.txt`, startLine: 1 }, { tool: "read_file", path: `sources/paper-${round + 1}b.txt`, startLine: 1 }, { tool: "search", provider: "inspire", query: `t fixture ${round}` }],
      `Round ${round + 1}: reading two comparators and screening citations.\n`), finishReason: "stop", usage: { inputTokens: 1, outputTokens: 1 } };
    return { text: structuredAnswer({ body: `${FIXTURE}\nDelivery of ${TARGET} after four tool rounds.\n`, note: `${FIXTURE}\nResearch note after ${TARGET}.\n` }), finishReason: "stop" };
  });
  const tools = new ScriptedTools(operation => {
    const share = operation.tool === "search" ? 0.34 : 0.33;
    const output = operation.tool === "search" ? text(record, perRound * share) : text(texLine(String(operation.params.path)), perRound * share);
    return { outcome: "completed", summary: `Scripted ${operation.tool}: ${output.length} bytes (synthetic).`, output };
  });
  const engine = await LightweightEngine.open(root, { provider, tools, modelId: MODEL, ...(modelLimits ? { modelLimits } : {}) });
  await engine.setStopBoundary(TARGET);
  for (let step = 0; step < 12 && !(await engine.getState()).position?.delivered.includes(TARGET); step++) assert.equal((await engine.advance()).rejection, undefined);
  assert.deepEqual((await engine.getState()).position?.delivered, STAGES.slice(0, 6));
  const stage = requests.filter(request => request.stageId === TARGET);
  assert.equal(stage.length, 5, "four tool rounds and a delivery, as in M10b novelty");
  return { root, stage };
}

/** The engine headings a request has after its materials, in order (search listings inside tool outputs have "## N." headings of their own). */
const LATER_HEADINGS = ["## Other materials (level three)", "## Local records of this task", "## Previous request of this stage", "## Tool rounds of this stage",
  "## The incomplete answer so far", "## Continuation", "## Materials not provided complete in this request"];
/** Bytes of an engine section of a request, from its heading to the next engine heading after it (or the end). */
function section(textOf: string, heading: string): number {
  const start = textOf.indexOf(`\n${heading}`);
  if (start < 0) return 0;
  const ends = LATER_HEADINGS.map(next => textOf.indexOf(`\n${next}`, start + heading.length + 1)).filter(index => index > start);
  return Buffer.byteLength(textOf.slice(start, ends.length ? Math.min(...ends) : undefined));
}

test("F1 (M10b): with the declared limit (800,000 tokens) and the accumulation unchanged, a request shaped like M10b req-0006 but over the limit walks the shrink ladder: level three to its range, older revision entries and level two to paths, then the oldest tool outputs to paths, until the estimate fits; nothing is cut silently and the stage is delivered", async t => {
  // Without a declared limit: the request as the accumulation makes it (the proportions of req-0006, over the limit by the estimate).
  const probe = await run(t);
  const full = probe.stage[4].requestText;
  const fullBytes = Buffer.byteLength(full);
  const toolBytes = section(full, "## Tool rounds of this stage");
  const materialBytes = section(full, "## Materials of this stage (level two)") + section(full, "## Other materials (level three)");
  assert.ok(Math.abs(toolBytes / fullBytes - TOOL_SHARE) < 0.02, `tool rounds ${toolBytes} of ${fullBytes} bytes (${(100 * toolBytes / fullBytes).toFixed(1)} %; req-0006 ${(100 * TOOL_SHARE).toFixed(1)} %)`);
  assert.ok(materialBytes / fullBytes > 0.05 && materialBytes / fullBytes < 0.14, `levels two and three ${materialBytes} bytes (${(100 * materialBytes / fullBytes).toFixed(1)} %; req-0006 about 8 %)`);
  const fullEstimate = estimateTokens(full);
  assert.ok(fullEstimate > DECLARED, `the fifth request (${fullBytes} bytes) is over the declared limit by the local estimate: ${fullEstimate} > ${DECLARED}`);
  assert.ok(estimateTokens(probe.stage[3].requestText) < DECLARED, "the fourth request is within it (the ladder starts only when the accumulation reaches the limit)");
  // Each request of the stage carries every earlier round in full (the accumulation is unchanged).
  for (const [index, request] of probe.stage.entries()) assert.equal((request.requestText.match(/^### Tool round \d+ \(answer of call/gm) ?? []).length, index);

  // With the limit declared: the walk.
  const { root, stage } = await run(t, limits(DECLARED));
  for (const request of stage.slice(0, 4)) assert.equal((await readJson<InputInventory>(root, callPaths(request.callId).inputs)).limitWalk?.steps.length ?? 0, 0, "no step while the requests fit");
  const last = stage[4];
  const inventory = await readJson<InputInventory>(root, callPaths(last.callId).inputs);
  const walk = inventory.limitWalk!;
  assert.equal(walk.declaredInputTokens, DECLARED);
  assert.equal(walk.stillOver, false, "the ladder brought the estimate under the limit");
  assert.ok(walk.estimatedTokens <= DECLARED && estimateTokens(last.requestText) === walk.estimatedTokens, `${walk.estimatedTokens} <= ${DECLARED}`);
  assert.equal(inventory.requestShape, "full", "the run state's shape is unchanged: the walk arranges this request only");
  // Charter order: level three first, then the older revision entries, then level two, then the tool outputs of the oldest round first.
  const kinds = walk.steps.map(step => step.split(":")[0]);
  const firstOf = (kind: string) => kinds.indexOf(kind);
  assert.ok(firstOf("level3") === 0, walk.steps.join(" | "));
  assert.ok(firstOf("level2") > firstOf("revision") && firstOf("revision") > firstOf("level3"), walk.steps.join(" | "));
  assert.ok(firstOf("tool") > firstOf("level2"), walk.steps.join(" | "));
  const toolSteps = walk.steps.filter(step => step.startsWith("tool:"));
  assert.ok(toolSteps.length >= 1, "the tool outputs are what bring it under the limit");
  const outputs = inventory.entries.filter(entry => entry.role === "tool_output");
  assert.equal(outputs.length, 12, "every output of the four rounds is carried: by path or complete");
  const byPath = outputs.filter(entry => entry.delivery === "path_only").map(entry => entry.path);
  assert.deepEqual(byPath, toolSteps.map(step => step.slice("tool:".length)), "the outputs by path are the ones the walk took");
  const rounds = [...new Set(outputs.map(entry => entry.path.split("/")[1]))];
  assert.deepEqual(byPath, outputs.slice(0, byPath.length).map(entry => entry.path), `the oldest outputs go first (${rounds.length} rounds)`);
  // Level two by path, and every material not complete listed with how to read it (read_file is offered).
  for (const relative of [`${stageDirectory("idea_generation")}/body.md`, `${stageDirectory("literature_survey")}/body.md`])
    assert.equal(inventory.entries.find(entry => entry.path === relative)?.delivery, "path_only", relative);
  const listing = last.requestText.slice(last.requestText.indexOf("## Materials not provided complete in this request"));
  assert.match(listing, /the local estimate of this request exceeded the input limit declared for model declared-model \(800000 tokens\)/);
  for (const relative of byPath) assert.ok(listing.includes(relative), `${relative} is listed`);
  assert.match(last.requestText, /Output: not included in this request \([\d,]+ bytes, [\d,]+ lines\); listed at the end\./);
  const delivery = await readDelivery(root, TARGET);
  assert.ok(delivery.localNotes.some(note => note.kind === "declared_limit" && new RegExp(`${walk.steps.length} shrink-ladder steps?`).test(note.text)), JSON.stringify(delivery.localNotes));
  await assertRequestRecords(root, stage);
  t.diagnostic(`probe: ${fullBytes} bytes, estimate ${fullEstimate}, tool rounds ${(100 * toolBytes / fullBytes).toFixed(1)} %, levels 2-3 ${(100 * materialBytes / fullBytes).toFixed(1)} %; walk: ${walk.steps.length} steps (${toolSteps.length} tool outputs), sent ${Buffer.byteLength(last.requestText)} bytes, estimate ${walk.estimatedTokens}`);
});
