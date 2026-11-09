// V2 layer, not in the quick layer (run with: npx tsx --test "tests/lightweight/v2/*.v2.ts"). Plan M3
// acceptance "1000 个任意回答全部交付、拼回逐字节等于原答、拒收为 0" through the whole delivery path
// (review of M3: the quick layer runs 1000 answers through the splitter and 50 through the engine):
// 40 runs of 25 stages with arbitrary answers (file blocks with arbitrary names included) are driven to
// flow_complete; every delivered file equals the section it came from (helpers/splitOracle.ts), every
// file stays inside its stage's files/, invariants hold, and nothing is rejected or paused.
import assert from "node:assert/strict";
import test from "node:test";
import { callPaths } from "../../../src/lightweight/calls.js";
import { LightweightEngine } from "../../../src/lightweight/engine.js";
import type { RunEvent } from "../../../src/lightweight/events.js";
import { isManuscriptStage } from "../../../src/lightweight/researchRecords.js";
import { LIGHTWEIGHT_STAGES, stageDirectory } from "../../../src/lightweight/stages.js";
import { arbitraryAnswer, fuzzSeed, random } from "../helpers/random.js";
import { ScriptedProvider } from "../helpers/scriptedProvider.js";
import { expectedDelivery } from "../helpers/splitOracle.js";
import { assertInvariants, newTask, readDelivery, readJsonLines, readText } from "../helpers/taskFixture.js";

const toLf = (text: string) => text.replace(/\r\n?/g, "\n");

test("1000 arbitrary answers delivered through the engine (40 runs of 25 stages): zero rejections, zero pauses, every product as written", async t => {
  const started = Date.now();
  let delivered = 0, fileBlocks = 0;
  for (let run = 0; run < 40; run++) {
    const seed = fuzzSeed(5000 + run);
    const next = random(seed);
    const answers = new Map<string, string>();
    const { root } = await newTask(t);
    const provider = new ScriptedProvider(request => {
      const text = arbitraryAnswer(next);
      answers.set(request.callId, text);
      return { text, finishReason: "stop" };
    });
    const engine = await LightweightEngine.open(root, { provider });
    await engine.setAuto(true);
    const done = await engine.runAuto();
    assert.deepEqual(done.view.machine, { kind: "flow_complete" }, `seed ${seed}`);
    await assertInvariants(root);
    let previousNote = await readText(root, "run/versions/research-note-00-initial.md");
    for (const stage of LIGHTWEIGHT_STAGES) {
      const label = `seed ${seed}, ${stage.id}`;
      const record = await readDelivery(root, stage.id);
      assert.equal(record.stageId, stage.id, label);
      const raw = await readText(root, callPaths(record.callIds[0]).answer);
      assert.equal(raw, answers.get(record.callIds[0]), label);
      assert.equal(record.pieces!.map(piece => raw.slice(piece.start, piece.end)).join(""), raw, `${label}: pieces rebuild the answer`);
      const expected = expectedDelivery(raw, isManuscriptStage(stage.id));
      assert.equal(await readText(root, record.bodyPath), toLf(expected.body), `${label}: body`);
      const note = await readText(root, record.researchNote.path);
      assert.equal(note, expected.researchNote === null ? previousNote : toLf(expected.researchNote), `${label}: research note`);
      previousNote = note;
      assert.equal(record.fileBlocks!.length, expected.files.length, `${label}: file blocks`);
      for (const [index, block] of record.fileBlocks!.entries()) {
        assert.ok(block.path.startsWith(`${stageDirectory(stage.id)}/files/`), `${label}: ${block.path}`);
        assert.equal(await readText(root, block.path), expected.files[index].content, `${label}: ${block.givenName}`);
      }
      delivered++;
      fileBlocks += record.fileBlocks!.length;
    }
    const events = await readJsonLines<RunEvent>(root, "run/events.jsonl");
    assert.deepEqual(events.filter(event => event.kind === "rejection" || event.kind === "technical_pause"), [], `seed ${seed}: no rejection, no pause`);
  }
  assert.equal(delivered, 1000);
  t.diagnostic(`delivered ${delivered} answers with ${fileBlocks} file blocks in ${((Date.now() - started) / 1000).toFixed(1)} s`);
});
