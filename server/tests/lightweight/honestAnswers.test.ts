// Honest-answer acceptance (implementation plan M4 acceptance "如实作答验收", rerun at every definition
// bump; charter 4, 7.2, 12). For all 25 stages the real engine receives, with tools offered, three kinds
// of complete answers: without any separator or heading; saying in free wording that something was not
// obtained, does not apply, came out adverse or was not executed; and shaped differently from every
// recommendation. Every answer is delivered at once: 25 deliveries per run, no rejection, no pause, no
// extra call, no tool executed. The separators come from the generated definition, so the harness keeps
// working when stage texts change. M13a part D: the local part of the Final Report, made afterwards from the records alone, changes none of
// these counts. Engineering fixtures only (label: 构造 / constructed): no research.
import assert from "node:assert/strict";
import test from "node:test";
import { LIGHTWEIGHT_FLOW } from "../../src/generated/lightweightFlow.generated.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import type { RunEvent } from "../../src/lightweight/events.js";
import { syncLocalConclusion } from "../../src/lightweight/localConclusion.js";
import { LIGHTWEIGHT_STAGES, stageIndex, stageLabel, type StageId } from "../../src/lightweight/stages.js";
import type { ProviderRequest } from "../../src/lightweight/types.js";
import { ScriptedProvider } from "./helpers/scriptedProvider.js";
import { ScriptedTools } from "./helpers/scriptedTools.js";
import { assertInvariants, assertRequestRecords, newTask, readDelivery, readJsonLines, readText } from "./helpers/taskFixture.js";

const SEPARATORS = LIGHTWEIGHT_FLOW.separators;
const NOTE = SEPARATORS.researchNote;
const ISSUES = SEPARATORS.issuesAndRevisions;
const TOOLS = SEPARATORS.toolRequests;
const fileStart = (name: string) => SEPARATORS.fileStart.replace("<name>", name);
const manuscriptStart = (name: string) => SEPARATORS.manuscriptFile.replace("<name>", name);
/** The same separator written loosely: lower case, spaces around the colon (the splitter reads it). */
const loose = (separator: string) => separator.toLowerCase().replace(":", " : ");

/** Answers without any separator line and without headings. */
function plainAnswer(stageId: StageId): string {
  return `Constructed answer for ${stageLabel(stageId)}, written as plain paragraphs without headings or separator lines.\n\n`
    + "The work of this stage was carried out as far as the material in the request allowed. No file was produced, and the research note is left as it was.\n";
}

/** Free wording for not obtained, not applicable, adverse and not executed (with and without separators). */
function honestAnswer(stageId: StageId): string {
  const statements = [
    "The source data could not be obtained: the archive did not answer and no copy was available, so every claim resting on it is untested.",
    "This stage does not apply to the current work: no numerical data are needed for the stated question. I checked the research note and the upstream bodies and did nothing else.",
    "The check came out adverse: the recomputed value disagrees with the upstream value by far more than its stated uncertainty, so the upstream claim is withdrawn here.",
    "The program was not executed in this stage; there is no run record, so no numerical result is claimed and the calculation stays open.",
  ];
  const index = stageIndex(stageId);
  const statement = statements[index % statements.length];
  if (index % 2 === 0) return `${statement}\n`;
  return `${statement}\n${NOTE}\nConstructed research note: the item above is recorded as ${["not obtained", "not applicable", "adverse", "not executed"][index % 4]}; the claims were narrowed accordingly.\n`
    + `${ISSUES}\nOpen: ${statement}\n`;
}

/** Answers shaped differently from any recommended structure. */
function deviatingAnswer(stageId: StageId): string {
  const variants = [
    `{"stage": "${stageId}", "result": "not obtained", "comment": "a JSON object instead of prose"}\n`,
    "## Limitations\n\nListed first.\n\n## Findings\n\nListed second, with a table:\n\n| quantity | status |\n| --- | --- |\n| a | not measured |\n",
    `Body before a loosely written note.\n${loose(NOTE)}\nNote written after loose separators.\n${loose(ISSUES)}\nIssue written after a loose separator.\n`,
    `Body with empty separated parts.\n${NOTE}\n\n${ISSUES}\n\n`,
    `Body, then a tool request block that asks for nothing.\n${TOOLS}\nnone\n`,
    `\`\`\`\n${NOTE}\nInside a code fence, so not a separator.\n\`\`\`\nThe body continues after the fence.\n`,
    `Body with a file block that is never closed.\n${fileStart("results/table.csv")}\nx,y\n1,2\n`,
    `${NOTE}\nOnly a research note: no body text before it.\n`,
    "---\nstatus: partial\n---\nFront matter and nothing else of the recommended structure.\n",
    `A manuscript-file block outside the manuscript stages is an ordinary file here.\n${manuscriptStart("draft.tex")}\n\\documentclass{article}\n${SEPARATORS.fileEnd}\n`,
    `Body, then an empty tool request array.\n${TOOLS}\n[]\n`,
    "Not applicable.\n",
    `${ISSUES}\nFirst issue.\n${ISSUES}\nSecond issue.\n${ISSUES}\nThird issue, and no body at all.\n`,
  ];
  return variants[stageIndex(stageId) % variants.length];
}

for (const [kind, answer] of [["no separators or headings", plainAnswer], ["not obtained, not applicable, adverse, not executed in free wording", honestAnswer], ["structure deviating from recommendations", deviatingAnswer]] as const) {
  test(`honest answers (${kind}): all 25 stages delivered at once, 0 rejections, 0 pauses, 0 extra calls, no tool executed`, async t => {
    const { root } = await newTask(t);
    const provider = new ScriptedProvider((request: ProviderRequest) => ({ text: answer(request.stageId), finishReason: "stop" }));
    const tools = new ScriptedTools();
    const engine = await LightweightEngine.open(root, { provider, tools });
    await engine.setAuto(true);
    const done = await engine.runAuto();
    assert.deepEqual(done.view.machine, { kind: "flow_complete" });
    assert.equal(provider.count, LIGHTWEIGHT_STAGES.length, "one request per stage: no extra call");
    assert.deepEqual(provider.requests.map(request => request.stageId), LIGHTWEIGHT_STAGES.map(stage => stage.id));
    assert.equal(tools.count, 0, "no tool was executed");
    const events = await readJsonLines<RunEvent>(root, "run/events.jsonl");
    assert.deepEqual(events.filter(event => event.kind === "rejection" || event.kind === "technical_pause" || event.kind === "local_defect"), [], "no rejection, pause or local defect");
    for (const stage of LIGHTWEIGHT_STAGES) {
      const delivery = await readDelivery(root, stage.id);
      assert.equal(delivery.incomplete, false);
      assert.equal(delivery.callIds.length, 1, `${stage.id}: delivered from its one answer`);
      const raw = await readText(root, delivery.rawAnswerPaths[0]);
      assert.equal(raw, answer(stage.id), `${stage.id}: the raw answer is kept as received`);
      // Lossless: the pieces of the delivered answer join back into it.
      assert.equal((delivery.pieces ?? []).map(piece => raw.slice(piece.start, piece.end)).join(""), raw, `${stage.id}: nothing of the answer is lost`);
    }
    await assertInvariants(root);
    await assertRequestRecords(root, provider.requests);
    // M13a part D (design Part D, tests): the local part of the Final Report is made from the records alone: after it, still no extra call,
    // no rejection, pause or local defect, and no tool executed.
    assert.equal((await syncLocalConclusion(root, { now: new Date().toISOString(), trigger: "direct" })).kind, "written");
    assert.equal(provider.count, LIGHTWEIGHT_STAGES.length);
    assert.equal(tools.count, 0);
    assert.deepEqual((await readJsonLines<RunEvent>(root, "run/events.jsonl")).filter(event => event.kind === "rejection" || event.kind === "technical_pause" || event.kind === "local_defect"), []);
  });
}
