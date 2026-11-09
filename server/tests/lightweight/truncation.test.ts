// The truncation chain (charter 7.1; implementation plan M3 item 8): a truncated or empty answer gets
// bounded continuations (default 2, not rounds), spliced in the body layer with every segment kept;
// then one wrap-up request without tools; then incomplete_after_wrapup. A truncated wrap-up gets its
// continuations and then pauses. Registering an incomplete delivery counts as delivered, with a note.
import assert from "node:assert/strict";
import test from "node:test";
import { callPaths } from "../../src/lightweight/calls.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import type { RoundsFile } from "../../src/lightweight/rounds.js";
import { LIGHTWEIGHT_STAGES } from "../../src/lightweight/stages.js";
import { ScriptedProvider, syntheticAnswer } from "./helpers/scriptedProvider.js";
import { ScriptedTools } from "./helpers/scriptedTools.js";
import { isPause, newTask, readDelivery, readJson, readMeta, readText } from "./helpers/taskFixture.js";

const [FIRST, SECOND] = LIGHTWEIGHT_STAGES.map(stage => stage.id);
const NO_TOOLS = "No tools are offered in this request.";

test("the chain: two continuations, one wrap-up without tools, two continuations of it, then incomplete_after_wrapup; nothing counts as a round", async t => {
  const { root } = await newTask(t);
  const provider = new ScriptedProvider((_request, number) => ({ text: `segment ${number} `, finishReason: "length" }));
  const result = await (await LightweightEngine.open(root, { provider, tools: new ScriptedTools() })).advance();
  assert.ok(isPause(result.view, "incomplete_after_wrapup"), JSON.stringify(result.view.machine));
  assert.equal(provider.count, 6);
  const metas = await Promise.all(provider.callIds.map(callId => readMeta(root, callId)));
  assert.deepEqual(metas.map(meta => meta.plan?.purpose), ["stage", "continuation", "continuation", "wrapup", "continuation", "continuation"]);
  assert.deepEqual(metas.map(meta => meta.plan?.continues ?? null), [null, provider.callIds[0], provider.callIds[1], null, provider.callIds[3], provider.callIds[4]]);
  const [, continuation, , wrapUp] = provider.requests.map(request => request.requestText);
  assert.ok(continuation.includes("## Continuation") && continuation.includes("This is continuation 1 of at most 2.") && continuation.includes("segment 1 "), "a continuation carries the answer so far");
  assert.ok(continuation.includes("## Tools offered in this request"), "a continuation offers what its answer's request offered");
  assert.ok(wrapUp.includes(NO_TOOLS) && wrapUp.includes("## Wrap-up") && wrapUp.includes("remained incomplete after 2 continuation requests"));
  assert.ok(wrapUp.includes("segment 1 segment 2 segment 3 "), "the wrap-up carries the incomplete answer, every segment");
  assert.equal(metas[3].wrapUp, "incomplete_after_continuations");
  assert.deepEqual((await readJson<RoundsFile>(root, "run/rounds.json")).byStage, {}, "no round");
  if (result.view.machine.kind === "technical_pause") {
    assert.deepEqual(result.view.machine.exits, ["retry_wrapup", "register_incomplete_delivery"]);
    for (const callId of provider.callIds.slice(3)) assert.ok(result.view.machine.detail.includes(callPaths(callId).answer), "the pause names the saved segments");
  }
});

test("a continuation completes the answer: segments are joined in order (a separator split across segments still counts), each is kept, and the splice is noted", async t => {
  const { root } = await newTask(t);
  const full = "Body part one.\nBody part two.\n=== AP:RESEARCH-NOTE ===\nNote text.\n";
  const cut = full.indexOf("RESEARCH") + 3;
  const provider = new ScriptedProvider((_request, number) => (number === 1 ? { text: full.slice(0, cut), finishReason: "max_tokens" } : { text: full.slice(cut), finishReason: "stop" }));
  const result = await (await LightweightEngine.open(root, { provider })).advance();
  assert.deepEqual(result.view.position?.delivered, [FIRST]);
  const record = await readDelivery(root, FIRST);
  assert.deepEqual(record.callIds, provider.callIds);
  assert.equal(await readText(root, record.bodyPath), "Body part one.\nBody part two.\n");
  assert.equal(await readText(root, "run/current-research.md"), "Note text.\n");
  assert.equal(await readText(root, record.splicedAnswerPath!), full);
  assert.equal(await readText(root, callPaths(provider.callIds[0]).answer), full.slice(0, cut), "segment one is kept as received");
  assert.equal(await readText(root, callPaths(provider.callIds[1]).answer), full.slice(cut));
  const splice = record.localNotes.find(note => note.checkId === "continuation-splice");
  assert.ok(splice && splice.text.includes(`${provider.callIds[0]} [0, ${cut})`) && splice.text.includes(`${provider.callIds[1]} [${cut}, ${full.length})`));
  assert.equal(record.pieces!.map(piece => full.slice(piece.start, piece.end)).join(""), full);
});

test("a truncated wrap-up request (rounds used up) gets its continuations and then pauses; no second wrap-up is sent", async t => {
  const { root } = await newTask(t, { roundCap: 0 });
  const provider = new ScriptedProvider(() => ({ text: "cut ", finishReason: "length" }));
  const result = await (await LightweightEngine.open(root, { provider, tools: new ScriptedTools() })).advance();
  assert.ok(isPause(result.view, "incomplete_after_wrapup"));
  assert.equal(provider.count, 3, "the wrap-up and two continuations");
  const metas = await Promise.all(provider.callIds.map(callId => readMeta(root, callId)));
  assert.deepEqual(metas.map(meta => meta.plan?.purpose), ["stage", "continuation", "continuation"]);
  assert.equal(metas[0].wrapUp, "rounds_exhausted");
  assert.ok(provider.requests[0].requestText.includes(NO_TOOLS));
});

test("register_incomplete_delivery: the incomplete answer is delivered (counts as delivered) with a note; the flow goes on; retry_wrapup sends the wrap-up again", async t => {
  for (const exit of ["register_incomplete_delivery", "retry_wrapup"] as const) {
    const { root } = await newTask(t);
    const provider = new ScriptedProvider((request, number) => (number <= 6 ? { text: `part ${number} `, finishReason: "length" } : syntheticAnswer(request)));
    const engine = await LightweightEngine.open(root, { provider });
    assert.ok(isPause((await engine.advance()).view, "incomplete_after_wrapup"));
    const result = await engine.executeExit(exit);
    assert.equal(result.rejection, undefined);
    assert.deepEqual(result.view.position?.delivered, [FIRST], exit);
    const record = await readDelivery(root, FIRST);
    if (exit === "register_incomplete_delivery") {
      assert.equal(record.incomplete, true);
      assert.equal(await readText(root, record.bodyPath), "part 4 part 5 part 6 ");
      assert.ok(record.localNotes.some(note => note.kind === "incomplete_delivery"));
      assert.ok(record.rawAnswerPaths.length === 6, "every segment of both answers is a registered raw answer");
      assert.equal(provider.count, 6);
      // The final report's local conclusions read these (review of M3): the registry and the revision record carry the mark.
      const registry = await readJson<{ deliveries: { stageId: string; incomplete: boolean }[] }>(root, "run/registry.json");
      assert.deepEqual(registry.deliveries.map(item => [item.stageId, item.incomplete]), [[FIRST, true]]);
      assert.match(await readText(root, "run/revision-record.md"), /## Stage 01 .+ \(reference_intake\), delivered .+, registered as an incomplete delivery/);
    } else {
      assert.equal(record.incomplete, false);
      assert.equal(provider.count, 7);
      const meta = await readMeta(root, provider.callIds[6]);
      assert.deepEqual([meta.plan?.purpose, meta.plan?.wrapUpReason, meta.wrapUp], ["wrapup", "retry_wrapup", "retry_wrapup"]);
      assert.ok(provider.requests[6].requestText.includes("part 4 part 5 part 6 "), "the retried wrap-up carries the incomplete answer");
    }
    assert.deepEqual((await engine.advance()).view.position?.delivered, [FIRST, SECOND], "the flow continues");
  }
});
