// M6 review, batch 4: the reads of the stages' derived JSON behind the Artifact Actions of a lightweight task
// (src/lightweight/stagePresentations.ts; the component LightweightArtifacts holds the cache and sends the reads).
// - A failed read keeps what was read before for that stage and is sent again at the next poll of the task,
//   never in a loop within one poll; the card says that the stage's current files could not be read.
// - When one stage's delivery signature changes (a PDF compiled, a Regenerate), only that stage is read again.
// The presentations come from the real service (the M5 HTTP harness on 127.0.0.1; fake PDF compiler; no model call).
import assert from "node:assert/strict";
import test from "node:test";
import { projectLightweightSession } from "../../../../src/lightweight/projection.js";
import {
  lightweightPresentationProblem, lightweightPresentationsDue, lightweightPresentationSignature, mergeLightweightPresentationRead,
  type LightweightPresentationCache, type LightweightPresentationRead,
} from "../../../../src/lightweight/stagePresentations.js";
import type { LightweightStagePresentation, LightweightTaskView } from "../../../../src/lightweight/types.js";
import { LW, startHarness } from "../helpers/lightweightHttp.js";

/** Sends the due reads of one poll as the component does, with a read function that may fail; returns the new cache and what was sent. */
async function poll(cache: LightweightPresentationCache, wanted: LightweightPresentationRead[], at: number, read: (stageId: string) => Promise<LightweightStagePresentation>,
  counter: { request: number }): Promise<{ cache: LightweightPresentationCache; sent: string[] }> {
  const due = lightweightPresentationsDue(wanted, cache, at);
  let next = cache;
  for (const item of due) {
    const request = ++counter.request;
    const outcome = await read(item.stageId).then(value => ({ ok: true as const, value }), (failure: unknown) => ({ ok: false as const, message: String(failure instanceof Error ? failure.message : failure) }));
    next = mergeLightweightPresentationRead(next, { ...item, request, poll: at, outcome });
  }
  return { cache: next, sent: due.map(item => item.stageId) };
}

test("a failed stage read keeps the earlier files, is retried at the next poll (not within the same poll), and only changed stages are read again", async t => {
  const h = await startHarness(t);
  const taskId = (await h.call("POST", `${LW}/tasks`, {})).body.task.taskId as string;
  for (let stage = 0; stage < 3; stage++) {
    assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/advance`, { modelId: "route-model" })).status, 202);
    await h.service.idle(taskId);
  }
  const viewNow = async () => (await h.call("GET", `${LW}/tasks/${taskId}`)).body as LightweightTaskView;
  const wantedOf = (view: LightweightTaskView) => projectLightweightSession(view, null, { displayOrder: 1 }).lwProjection.deliveries
    .map(item => ({ stageId: item.stageId, signature: lightweightPresentationSignature(item) }));
  let view = await viewNow();
  for (let waited = 0; view.deliveries.some(item => item.pdf.status !== "available"); waited += 20) {
    assert.ok(waited < 20_000, "the three PDFs compile (fake compiler)");
    await new Promise(resolve => setTimeout(resolve, 20));
    view = await viewNow();
  }
  const stages = view.deliveries.map(item => item.stageId);
  assert.equal(stages.length, 3);
  const [first, second] = stages;
  const counter = { request: 0 };
  const failing = new Set<string>();
  const sent: string[][] = [];
  const read = async (stageId: string) => {
    if (failing.has(stageId)) throw new Error("HTTP 500");
    return (await h.call("GET", `${LW}/tasks/${taskId}/stages/${stageId}`)).body as LightweightStagePresentation;
  };

  // Poll 1: every delivered stage is read once.
  let wanted = wantedOf(view);
  let step = await poll({}, wanted, 1, read, counter);
  let cache = step.cache; sent.push(step.sent);
  assert.deepEqual(step.sent, stages);
  assert.ok(stages.every(stageId => cache[stageId].value?.formats.tex), "TEX of every stage");
  // Nothing changed: nothing is read at the next polls.
  step = await poll(cache, wanted, 2, read, counter); sent.push(step.sent);
  assert.deepEqual(step.sent, [], "an unchanged task reads no stage again");

  // The second stage's PDF is regenerated: only that stage is read again; its read fails once.
  assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/pdf/${second}/regenerate`, {})).status < 300, true);
  for (let waited = 0; ; waited += 20) {
    view = await viewNow();
    const pdf = view.deliveries.find(item => item.stageId === second)!.pdf;
    if (pdf.attempts === 2 && pdf.status === "available") break;
    assert.ok(waited < 20_000, "the regenerated PDF compiles");
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  wanted = wantedOf(view);
  const earlier = cache[second].value!;
  failing.add(second);
  step = await poll(cache, wanted, 3, read, counter); cache = step.cache; sent.push(step.sent);
  assert.deepEqual(step.sent, [second], "only the changed stage is read");
  assert.equal(cache[second].value, earlier, "the failed read keeps the files read before");
  assert.ok(cache[first].value?.formats.tex, "the other stages keep theirs");
  const signature = wanted.find(item => item.stageId === second)!.signature;
  assert.match(lightweightPresentationProblem(cache[second], signature)!, /^The stage's files could not be read again \(HTTP 500\); the files listed are from the previous read\./);
  // Within the same poll the failed read is not sent again (no loop); at the next poll it is.
  assert.deepEqual(lightweightPresentationsDue(wanted, cache, 3), []);
  failing.delete(second);
  step = await poll(cache, wanted, 4, read, counter); cache = step.cache; sent.push(step.sent);
  assert.deepEqual(step.sent, [second], "retried at the next poll");
  assert.equal(cache[second].value!.pdf.attempts.length, 2, "the new read has both PDF attempts (the earlier one is offered)");
  assert.equal(lightweightPresentationProblem(cache[second], signature), null);
  step = await poll(cache, wanted, 5, read, counter); sent.push(step.sent);
  assert.deepEqual(step.sent, []);
  assert.deepEqual(sent, [stages, [], [second], [second], []]);
});

test("a first read that fails shows a line on the card; answers that arrive out of order never replace a later read", () => {
  const presentation = (tag: string) => ({ tag }) as unknown as LightweightStagePresentation;
  const read = (request: number, signature: string, outcome: { ok: true; value: LightweightStagePresentation } | { ok: false; message: string }, at = 1) =>
    ({ stageId: "s", signature, request, poll: at, outcome });
  // First read fails: no value, a line that names what is missing; it is due again only at a later poll.
  let cache = mergeLightweightPresentationRead({}, read(1, "A", { ok: false, message: "HTTP 503" }));
  assert.equal(cache.s.value, null);
  assert.match(lightweightPresentationProblem(cache.s, "A")!, /^The stage's files could not be read \(HTTP 503\); TEX, earlier PDFs and supporting files appear once they are read\./);
  assert.deepEqual(lightweightPresentationsDue([{ stageId: "s", signature: "A" }], cache, 1), []);
  assert.deepEqual(lightweightPresentationsDue([{ stageId: "s", signature: "A" }], cache, 2), [{ stageId: "s", signature: "A" }]);
  // A failure recorded for another signature does not hold back the current one.
  assert.deepEqual(lightweightPresentationsDue([{ stageId: "s", signature: "B" }], cache, 1), [{ stageId: "s", signature: "B" }]);
  assert.equal(lightweightPresentationProblem(cache.s, "B"), null, "no line for a signature whose read did not fail");
  // Two reads in flight (signature A, then B after a new PDF): B answers first, A late; A never replaces B.
  cache = mergeLightweightPresentationRead(cache, read(3, "B", { ok: true, value: presentation("B") }));
  cache = mergeLightweightPresentationRead(cache, read(2, "A", { ok: true, value: presentation("A") }));
  assert.equal((cache.s.value as unknown as { tag: string }).tag, "B");
  assert.equal(cache.s.valueSignature, "B");
  assert.equal(cache.s.failure, null, "the earlier failure is cleared by the later read");
  // A late failure of an earlier request neither removes nor flags the later value.
  const before = cache;
  cache = mergeLightweightPresentationRead(cache, read(2, "A", { ok: false, message: "late" }));
  assert.equal(cache, before);
  assert.deepEqual(lightweightPresentationsDue([{ stageId: "s", signature: "B" }], cache, 9), []);
});
