// M6 review, batch 3: GET /tasks/:id/events with the line counts a page holds (eventsFrom, activityFrom) answers
// only the complete lines appended since, so a poll's cost follows what was appended, not the length of the
// record. Without the counts the answer is the whole record, unchanged. A last line without its newline waits
// for a later read; a start beyond a file's lines (the file was replaced by a shorter one) reads it from its
// first line (restarted). Counts that are not whole numbers are refused with 400 and nothing is written (a GET
// is a pure read). The real service behind the M5 HTTP harness on 127.0.0.1; model calls go to its script.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { LW, startHarness } from "./helpers/lightweightHttp.js";
import { snapshotChanges, snapshotTask } from "./helpers/taskFixture.js";

type Range = { from: number; to: number; unreadableLines: number; restarted: boolean };
type EventsAnswer = { events: Array<Record<string, unknown>>; activity: Array<Record<string, unknown>>; unreadableLines: number; countsByClass: Record<string, number>;
  range?: { events: Range; activity: Range } };

const line = (index: number) => JSON.stringify({ at: `2026-09-25T10:00:${String(index).padStart(2, "0")}.000Z`, kind: "tool_round", stageId: "source_resolution_digest",
  detail: `synthetic tool round ${index}` });

test("GET events with line counts gives the complete lines from those counts on; without them the whole record, as before", async t => {
  const h = await startHarness(t);
  const taskId = (await h.call("POST", `${LW}/tasks`, {})).body.task.taskId as string;
  const root = path.join(h.appData, "lightweight", "tasks", taskId);
  const activityPath = path.join(root, "run", "activity.jsonl");
  // A delivered stage, a pause and a resume (user controls in events.jsonl), a refused operation (a rejection,
  // counted by class), and two tool rounds in activity.jsonl (appended as the engine appends them).
  assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/messages`, { content: "continue", modelId: "route-model" })).status, 202);
  await h.service.idle(taskId);
  for (const control of ["pause", "resume"]) await h.call("POST", `${LW}/tasks/${taskId}/${control}`, {});
  await h.service.idle(taskId);
  assert.equal((await h.call("PUT", `${LW}/tasks/${taskId}/run-config`, { roundCap: -1 })).status, 409);
  await fs.appendFile(activityPath, `${line(0)}\n${line(0)}\n`);
  const lines = async (name: string) => (await fs.readFile(path.join(root, "run", name), "utf8")).split("\n").length - 1;
  const read = async (query = ""): Promise<EventsAnswer> => {
    const answer = await h.call("GET", `${LW}/tasks/${taskId}/events${query}`);
    assert.equal(answer.status, 200, answer.raw.toString("utf8").slice(0, 300));
    return answer.body as EventsAnswer;
  };
  const [eventLines, activityLines] = [await lines("events.jsonl"), await lines("activity.jsonl")];
  assert.ok(eventLines >= 1 && activityLines >= 1, `${eventLines} event lines, ${activityLines} activity lines`);

  const whole = await read();
  assert.equal(whole.range, undefined, "without line counts the answer is the whole record, unchanged");
  const all = await read("?eventsFrom=0&activityFrom=0");
  assert.deepEqual([all.events, all.activity, all.unreadableLines, all.countsByClass], [whole.events, whole.activity, whole.unreadableLines, whole.countsByClass]);
  assert.ok(Object.values(all.countsByClass).some(count => count > 0), `the refusal is counted by class: ${JSON.stringify(all.countsByClass)}`);
  assert.deepEqual(all.range, { events: { from: 0, to: eventLines, unreadableLines: 0, restarted: false }, activity: { from: 0, to: activityLines, unreadableLines: 0, restarted: false } });

  // Nothing appended since: nothing is sent again.
  const none = await read(`?eventsFrom=${eventLines}&activityFrom=${activityLines}`);
  assert.deepEqual([none.events, none.activity, none.unreadableLines, none.countsByClass], [[], [], 0, {}]);
  assert.deepEqual(none.range, { events: { from: eventLines, to: eventLines, unreadableLines: 0, restarted: false },
    activity: { from: activityLines, to: activityLines, unreadableLines: 0, restarted: false } });

  // Two complete lines and a last line without its newline: the two arrive, the last waits.
  await fs.appendFile(activityPath, `${line(1)}\n${line(2)}\n{"at":"2026-09-25T10:00:03.000Z","kind":"tool_ro`);
  const appended = await read(`?eventsFrom=${eventLines}&activityFrom=${activityLines}`);
  assert.deepEqual(appended.activity.map(item => item.detail), ["synthetic tool round 1", "synthetic tool round 2"]);
  assert.deepEqual(appended.events, []);
  assert.deepEqual(appended.range!.activity, { from: activityLines, to: activityLines + 2, unreadableLines: 0, restarted: false });
  // The next append ends the torn line with a newline (FileRunStore.appendLine): it is then one unreadable line.
  await fs.appendFile(activityPath, `\n${line(4)}\n`);
  const completed = await read(`?eventsFrom=${eventLines}&activityFrom=${activityLines + 2}`);
  assert.deepEqual(completed.activity.map(item => item.detail), ["synthetic tool round 4"]);
  assert.deepEqual(completed.range!.activity, { from: activityLines + 2, to: activityLines + 4, unreadableLines: 1, restarted: false });
  assert.equal(completed.unreadableLines, 1);
  const wholeAfter = await read();
  assert.deepEqual(wholeAfter.activity, [...whole.activity, ...appended.activity, ...completed.activity], "the parts add up to the whole record");
  assert.equal(wholeAfter.unreadableLines, whole.unreadableLines + 1);

  // A start beyond the file's lines: the file was replaced by a shorter one, so it is read from its first line.
  const beyond = await read(`?eventsFrom=${eventLines + 5}&activityFrom=${activityLines + 4}`);
  assert.deepEqual(beyond.range!.events, { from: 0, to: eventLines, unreadableLines: 0, restarted: true });
  assert.deepEqual(beyond.events, whole.events);
  assert.deepEqual(beyond.countsByClass, whole.countsByClass);
  assert.equal(beyond.range!.activity.restarted, false);
});

test("GET events refuses line counts that are not whole numbers (400) and writes nothing; an unknown task is 404", async t => {
  const h = await startHarness(t);
  const taskId = (await h.call("POST", `${LW}/tasks`, {})).body.task.taskId as string;
  const lightweightRoot = path.join(h.appData, "lightweight");
  const before = await snapshotTask(lightweightRoot);
  for (const query of ["?eventsFrom=-1&activityFrom=0", "?eventsFrom=1.5&activityFrom=0", "?eventsFrom=abc&activityFrom=0", "?eventsFrom=0", "?activityFrom=0",
    "?eventsFrom=&activityFrom=0", "?eventsFrom=0&activityFrom=1e3", "?eventsFrom=0&activityFrom=0&activityFrom=1"]) {
    const answer = await h.call("GET", `${LW}/tasks/${taskId}/events${query}`);
    assert.equal(answer.status, 400, query);
    assert.match(answer.body.error, /eventsFrom and activityFrom are line counts/, query);
  }
  assert.equal((await h.call("GET", `${LW}/tasks/lw-00000000-0000-4000-8000-00000000abcd/events?eventsFrom=0&activityFrom=0`)).status, 404);
  assert.deepEqual(snapshotChanges(before, await snapshotTask(lightweightRoot)), [], "a refused read writes nothing");
});
