// PRIVATE PROPOSAL ONLY. Intended destination after review and before-capture:
// server/tests/lightweight/m127ReviewGrounding.test.ts
// SYNTHETIC / NOT RESEARCH. This checks sent guidance, byte-preserving transport and
// forward delivery, not scientific correctness, source-reading or model reasoning.
// The two proposed common bullets must be applied and generated normally first.
import "../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { LIGHTWEIGHT_FLOW } from "../../src/generated/lightweightFlow.generated.js";
import { callPaths, type InputInventory } from "../../src/lightweight/calls.js";
import type { RunEvent } from "../../src/lightweight/events.js";
import { sha256 } from "../../src/lightweight/materials.js";
import { generateRecordsSummary } from "../../src/lightweight/recordsSummary.js";
import { LIGHTWEIGHT_STAGES, stageDirectory, stageIndex, type StageId } from "../../src/lightweight/stages.js";
import type { ProviderRequest } from "../../src/lightweight/types.js";
import { ScriptedProvider } from "./helpers/scriptedProvider.js";
import { ScriptedTools } from "./helpers/scriptedTools.js";
import { assertInvariants, assertRequestRecords, copyTask, exists, newTask, readBytes, readDelivery,
  readJson, readJsonLines, readState, readText, restart } from "./helpers/taskFixture.js";

const LABEL = "SYNTHETIC M127 REVIEW-GROUNDING FIXTURE - NOT RESEARCH";
const priorStages = LIGHTWEIGHT_STAGES.slice(0, stageIndex("derivation_review"));
const forwardStages = LIGHTWEIGHT_STAGES.slice(stageIndex("derivation_review"));
const priorRecord = "An earlier toy check is reported unsuccessful in this fixture record. Its record remains as written; this prose is not an execution receipt.";

// These are ordinary prose responses, not scientific verdict fields or a parser.
// A case first enters the delivered record at stage 15; its actual downstream
// provision is checked at 20, 21, 23, 24 and 25, using the stage routing below.
const cases = [
  {
    name: "analytical result needs no numerical or statistical campaign",
    text: "For real x, the toy identity 3(x+1)=3x+3 follows directly by distributivity. The complete hand argument is supplied here. This supports only that analytical statement. No computational implementation, numerical certification or statistical experiment is required or performed, and no journal novelty is established.",
  },
  {
    name: "a directly supported adverse assessment stays an ordinary delivery",
    text: "The supplied toy version A defines g(x)=2x. Its proposed identity g(x)=x for every real x is contradicted by direct substitution at x=1. This adverse assessment concerns that recorded expression and proposition, not every possible version or route. No execution or statistical result is claimed.",
  },
  {
    name: "complete fitted and conditioned quantities are distinguished",
    text: "The supplied toy version A uses the ordered tuple (s,t). The full reference tuple is (s0,t0); only s is fitted and t is fixed at t1, with t1 different from t0. Agreement of fitted s with s0 therefore does not establish equality of the complete tuples. The earlier broader inference is narrowed using this newly examined existing record, without restoring a withdrawn claim or claiming a rerun.",
  },
  {
    name: "forward clarification does not erase an earlier reported failure",
    text: "The original reported unsuccessful toy check remains unsuccessful and unchanged. A newly examined recorded hand argument, a+0=a, corrects a separate interpretation that no identity was supplied at all. That clarification is not repair or rerun of the earlier check, does not restore a withdrawn scientific claim, and leaves all previously unexecuted obligations unexecuted.",
  },
  {
    name: "unexamined favourable and adverse reports retain attribution",
    text: "An upstream summary reports both a favourable assessment and an adverse implementation allegation. Their cited implementation is not supplied here; a partial report or a path alone does not show its content. Neither assessment is promoted to a directly checked fact. Both remain attributed, with their basis unexamined and the relevant claims unresolved. No reading, tool use or replacement evidence is invented.",
  },
  {
    name: "a revised version neither upgrades old outputs nor inherits every old allegation",
    text: "The supplied toy expressions are version A: r+1 and version B: r+2. The reported old output belongs to A; B has not been executed or consumed by a new downstream calculation. B does not validate the old output. An allegation about A is not automatically evidence about B either: the version-specific basis must be stated, with any unexamined part unresolved. Old failures and unexecuted work remain recorded.",
  },
] as const;

// The real definition already routes these bodies at level two. Do not add a
// source-reading tool, a synthetic receipt or a new scientific gate to this test.
const downstreamSource: Partial<Record<StageId, StageId>> = {
  computation_review: "program_execution",
  evidence_synthesis: "computation_review",
  manuscript_review: "evidence_synthesis",
  journal_fit_review: "manuscript_review",
  final_report: "journal_fit_review",
};

function assertCommonGuidance(request: ProviderRequest): void {
  assert.ok(request.requestText.includes(LIGHTWEIGHT_FLOW.stageTexts[request.stageId].trimEnd()),
    `${request.stageId}: actual request carries its stage task`);
  for (const block of ["honesty", "revisions"] as const)
    assert.ok(request.requestText.includes(LIGHTWEIGHT_FLOW.commonTexts[block].trimEnd()),
      `${request.stageId}: actual request carries the current ${block} block`);
}

test("M127 grounded favourable/adverse review prose travels forward unchanged without added work (SYNTHETIC)", async t => {
  // Assert common guidance, not a scientific answer format. Newly examined old
  // material may ground clarification; the withdrawn-claim rule stays intact.
  const honesty = LIGHTWEIGHT_FLOW.commonTexts.honesty;
  assert.match(honesty, /same evidential scrutiny to favourable and adverse assessments/);
  assert.match(honesty, /relevant recorded version and inputs/);
  assert.match(honesty, /complete parameter sets from fitted variables and fixed or conditioned quantities/);
  assert.match(honesty, /Upstream review wording is an attributed assessment, not direct evidence/);
  assert.match(honesty, /when its basis was not examined, retain that attribution and uncertainty/);
  const revisions = LIGHTWEIGHT_FLOW.commonTexts.revisions;
  assert.match(revisions, /positive or negative inference using directly examined evidence, including newly examined existing records/);
  assert.match(revisions, /Keep actual failed tests and unexecuted work as recorded: clarification is not their repair or rerun/);
  assert.match(revisions, /Restoring it takes new actual evidence obtained afterwards/);
  assert.match(revisions, /Earlier files stay as they are/);

  // Initialise through 14 only once. Every branch copies this at-rest task,
  // rather than rerunning the first fourteen stages for each prose variant.
  const { root } = await newTask(t, { researchNote: `${LABEL}\nOnly synthetic fixture prose is supplied.\n` });
  const setupProvider = new ScriptedProvider(request => ({
    text: `${LABEL}\nPreparation for ${request.stageId}; no scientific execution or tools.\n${priorRecord}\n`,
    finishReason: "stop",
  }));
  const setupTools = new ScriptedTools();
  const setup = await restart(root, { provider: setupProvider, tools: setupTools, offeredTools: [] });
  for (const stage of priorStages)
    assert.equal((await setup.advance()).rejection, undefined, stage.id);
  assert.deepEqual(setupProvider.requests.map(request => request.stageId), priorStages.map(stage => stage.id));
  assert.equal(setupTools.count, 0);
  assert.equal((await readState(root)).position.stageId, "derivation_review");
  const baselineState = await readBytes(root, "run/state.json");

  // Preserve all accepted baseline bodies/deliveries and their original call
  // records, including request, inventory, metadata and unmodified raw answer.
  const preservedPaths = new Set<string>();
  for (const stage of priorStages) {
    preservedPaths.add(`${stageDirectory(stage.id)}/body.md`);
    preservedPaths.add(`${stageDirectory(stage.id)}/delivery.json`);
    for (const callId of (await readDelivery(root, stage.id)).callIds) {
      const paths = callPaths(callId);
      for (const relative of [paths.request, paths.inputs, paths.meta, paths.answer]) preservedPaths.add(relative);
    }
  }
  const baseline = await Promise.all([...preservedPaths].map(async relative =>
    [relative, await readBytes(root, relative)] as const));

  for (const scenario of cases) await t.test(scenario.name, async subtest => {
    const branch = await copyTask(subtest, { root });
    const body = `${LABEL}\n${scenario.text}\n`;
    const provider = new ScriptedProvider(() => ({ text: body, finishReason: "stop" }));
    const tools = new ScriptedTools();
    const engine = await restart(branch, { provider, tools, offeredTools: [], recordsSummary: generateRecordsSummary });
    for (const stage of forwardStages) {
      assert.equal((await engine.advance()).rejection, undefined, `${scenario.name}/${stage.id}: no scientific prose gate`);
      const delivery = await readDelivery(branch, stage.id);
      assert.equal(delivery.incomplete, false);
      assert.equal(delivery.callIds.length, 1, "no forced re-ask, source read, computation or additional review call");
      assert.deepEqual(delivery.toolRoundCallIds, []);
      assert.deepEqual(delivery.files, [], "no implicit source, receipt, output or certificate");
      assert.equal(await readText(branch, `${stageDirectory(stage.id)}/body.md`), body);
      assert.equal(await readText(branch, callPaths(delivery.callIds[0]).answer), body, "scripted response bytes stay unchanged");
      const request = provider.requests.at(-1)!;
      assertCommonGuidance(request);
      const sourceStage = downstreamSource[stage.id];
      if (sourceStage) {
        const relative = `${stageDirectory(sourceStage)}/body.md`;
        const inventory = await readJson<InputInventory>(branch, callPaths(request.callId).inputs);
        const supplied = inventory.entries.filter(entry => entry.path === relative);
        assert.equal(supplied.length, 1, `${stage.id}: one actual source identity, not a reconstructed verdict`);
        assert.deepEqual([supplied[0].level, supplied[0].delivery, supplied[0].bytes, supplied[0].sha256],
          [2, "provided", Buffer.byteLength(body), sha256(body)]);
        assert.ok(request.requestText.includes(body), `${stage.id}: actual scenario body supplied, not only a path`);
      }
    }
    assert.equal(provider.count, forwardStages.length);
    assert.deepEqual(provider.requests.map(request => request.stageId), forwardStages.map(stage => stage.id));
    assert.equal(tools.count, 0, "analytical, partial and unexecuted accounts do not silently trigger tools");
    assert.equal(await exists(branch, "run/executions"), false, "no scientific execution is manufactured from prose");
    const state = await readState(branch);
    assert.deepEqual(state.machine, { kind: "flow_complete" });
    assert.deepEqual(state.position.delivered, LIGHTWEIGHT_STAGES.map(stage => stage.id));
    assert.deepEqual((await readJsonLines<RunEvent>(branch, "run/events.jsonl"))
      .filter(event => ["rejection", "technical_pause", "local_defect"].includes(event.kind)), []);
    for (const [relative, bytes] of baseline)
      assert.deepEqual(await readBytes(branch, relative), bytes, `${scenario.name}: original record unchanged: ${relative}`);
    await assertInvariants(branch);
    await assertRequestRecords(branch, [...setupProvider.requests, ...provider.requests]);
  });

  assert.deepEqual(await readBytes(root, "run/state.json"), baselineState, "the shared at-rest baseline never advances");
  for (const [relative, bytes] of baseline)
    assert.deepEqual(await readBytes(root, relative), bytes, `the shared baseline is unchanged: ${relative}`);
});
