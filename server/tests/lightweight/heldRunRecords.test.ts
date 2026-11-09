// Run records written best effort (sweep of 2026-09-27, M2-M4-5; plan M2 item 11, charter 12). A rejected
// user, driver or Auto operation is answered, and a technical pause, a user control or an exit is applied,
// whatever happens to its record; a line of run/events.jsonl or run/activity.jsonl that cannot be appended
// is held in this process and appended, in its original order, before the next append to that record. A
// restart forgets the lines held, like the records a source tool holds (M7). Post-M8 review: a line lost otherwise
// (not a storage error) is logged every time; a line written before its append was reported failed (a failed close)
// is written again (known limit).
import assert from "node:assert/strict";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { discardTaskRuntime, tryLease } from "../../src/lightweight/control.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import { ACTIVITY_PATH, EVENTS_PATH, RunLog, type ActivityEntry, type RunEvent } from "../../src/lightweight/events.js";
import { LIGHTWEIGHT_STAGES } from "../../src/lightweight/stages.js";
import { FileRunStore, StorageIoError, type StoreMutation, type StoreOptions } from "../../src/lightweight/store.js";
import { ScriptedProvider } from "./helpers/scriptedProvider.js";
import { isPause, newTask, readJsonLines, tempDirectory } from "./helpers/taskFixture.js";

const FIRST = LIGHTWEIGHT_STAGES[0].id;
type Logged = { at: string } & Record<string, unknown>;

/** Appends to the two run records fail (EBUSY, as when another program holds the file) while `fails` says so. */
function recordHook() {
  const state: { fails: (relative: string, index: number) => boolean; appends: number } = { fails: () => true, appends: 0 };
  return {
    state,
    beforeWrite: (relative: string, mutation: StoreMutation) => {
      if (mutation !== "append" || (relative !== EVENTS_PATH && relative !== ACTIVITY_PATH)) return;
      if (state.fails(relative, state.appends++)) throw Object.assign(new Error(`injected EBUSY: ${relative} is open in another program`), { code: "EBUSY" });
    },
  };
}

/** A clock one second further at every reading, so that each record's time says when it was made. */
function tickingClock(): () => Date {
  let tick = 0;
  return () => new Date(Date.UTC(2026, 8, 27) + 1000 * tick++);
}

const lines = async (root: string, relative: string, from = 0) => (await readJsonLines<Logged>(root, relative)).slice(from);
const describe = (record: Logged) => (record.kind === "rejection" ? `rejection:${String(record.checkId)}:${String(record.origin)}`
  : record.kind === "technical_pause" ? `technical_pause:${String(record.cause)}` : record.kind === "user_control" ? `user_control:${String(record.control)}`
    : record.kind === "exit" ? `exit:${String(record.exitId)}` : String(record.kind));
const inOrder = (records: Logged[]) => records.every((record, index) => index === 0 || records[index - 1].at < record.at);

test("a rejected user or driver operation is answered 409 while run/events.jsonl cannot be appended; the rejections are held and appended once, in their order, before the next append (none is missing from the counts by class)", async t => {
  const warn = t.mock.method(console, "warn", () => undefined);
  const { root } = await newTask(t);
  const hook = recordHook();
  const engine = await LightweightEngine.open(root, { store: { beforeWrite: hook.beforeWrite }, clock: tickingClock() });
  const from = (await lines(root, EVENTS_PATH)).length;
  const answers = [await engine.executeExit("retry"), await engine.advance("user", { modelId: "" }), await engine.executeExit("retry", {}, "driver")];
  // duplicate-advance is recorded without the task lock (another operation holds the task).
  const release = tryLease(root)!;
  answers.push(await engine.advance("auto"));
  release();
  assert.deepEqual(answers.map(answer => [answer.rejection?.checkId, answer.rejection?.httpStatus]),
    [["exit-not-offered", 409], ["operation-input-invalid", 409], ["exit-not-offered", 409], ["duplicate-advance", 409]], "each operation is answered as before");
  assert.deepEqual(await lines(root, EVENTS_PATH, from), [], "nothing could be appended");
  hook.state.fails = () => false;
  answers.push(await engine.executeExit("retry"));
  const events = await lines(root, EVENTS_PATH, from);
  assert.deepEqual(events.map(describe), ["rejection:exit-not-offered:user", "rejection:operation-input-invalid:user", "rejection:exit-not-offered:driver",
    "rejection:duplicate-advance:auto", "rejection:exit-not-offered:user"], "every rejection, once, in the order it happened");
  assert.ok(inOrder(events), "each line keeps the time it was made");
  assert.equal(events.filter(event => event.class === "user_action").length, 5, "counted by class");
  // The service log says so: the first line of a stretch of held lines is always logged, for each task and record.
  assert.ok(warn.mock.calls.some(call => /run\/events\.jsonl could not be appended .*held in this process/.test(String(call.arguments[0]))), "the service log says that lines are held");
});

test("a technical pause, the exit chosen and a user control are applied while the run records cannot be appended; each record's held lines are appended in their order before its next append", async t => {
  const warn = t.mock.method(console, "warn", () => undefined);
  const { root } = await newTask(t);
  const hook = recordHook();
  let answerFailures = 1;
  const provider = new ScriptedProvider();
  const engine = await LightweightEngine.open(root, { provider, clock: tickingClock(), store: { beforeWrite: (relative, mutation) => {
    hook.beforeWrite(relative, mutation);
    if (answerFailures > 0 && relative.endsWith("/answer.txt")) { answerFailures--; throw Object.assign(new Error("injected ENOSPC: disk full"), { code: "ENOSPC" }); }
  } } });
  const fromEvents = (await lines(root, EVENTS_PATH)).length, fromActivity = (await lines(root, ACTIVITY_PATH)).length;
  assert.ok(isPause((await engine.advance()).view, "storage_io"), "the pause is applied");
  assert.deepEqual((await engine.executeExit("retry")).view.position?.delivered, [FIRST], "the exit is carried out");
  assert.equal((await engine.pause()).machine.kind, "waiting_user", "the pause control is applied");
  assert.deepEqual([await lines(root, EVENTS_PATH, fromEvents), await lines(root, ACTIVITY_PATH, fromActivity)], [[], []], "nothing could be appended");
  hook.state.fails = () => false;
  assert.equal((await engine.executeExit("retry")).rejection?.checkId, "exit-not-offered");
  const heldActivity = await lines(root, ACTIVITY_PATH, fromActivity);
  assert.deepEqual(heldActivity, [], "an append to run/events.jsonl writes the lines held for that record only");
  // The next stage fails the same way: its technical pause is the next append to both records.
  answerFailures = 1;
  assert.ok(isPause((await engine.resume()).view, "storage_io"));
  const events = await lines(root, EVENTS_PATH, fromEvents);
  assert.deepEqual(events.map(describe), ["technical_pause:storage_io", "exit:retry", "user_control:pause", "rejection:exit-not-offered:user", "user_control:resume", "technical_pause:storage_io"]);
  assert.ok(inOrder(events), JSON.stringify(events.map(event => event.at)));
  const activity = await lines(root, ACTIVITY_PATH, fromActivity);
  assert.deepEqual(activity.filter(entry => entry.kind === "technical_pause" || entry.kind === "exit").map(entry => `${String(entry.kind)} ${String(entry.detail).split(":")[0]}`),
    ["technical_pause storage_io", "exit storage_io", "technical_pause storage_io"]);
  assert.ok(inOrder(activity), JSON.stringify(activity.map(entry => [entry.kind, entry.at])));
  assert.ok(warn.mock.callCount() <= 2, "at most one service-log line per record, not one per line");
});

async function logFixture(t: TestContext, makeStore = (root: string, options: StoreOptions): FileRunStore => new FileRunStore(root, options), name = "lw-log") {
  const root = path.join(await tempDirectory(t), name);
  t.after(() => discardTaskRuntime(root));
  const hook = recordHook();
  let tick = 0;
  const log = new RunLog(makeStore(root, { beforeWrite: hook.beforeWrite }), () => new Date(Date.UTC(2026, 8, 27) + 1000 * tick++).toISOString());
  const event = (detail: string): RunEvent => ({ kind: "rejection", class: "user_action", checkId: "exit-not-offered", origin: "user", stageId: null, detail });
  const entry = (detail: string): ActivityEntry => ({ kind: "limitation", stageId: null, detail });
  const details = async (relative: string) => (await readJsonLines<Logged>(root, relative)).map(record => String(record.detail));
  return { root, hook, log, event, entry, details };
}

test("RunLog: held lines go before the next append to the same record, strict or best effort; a strict append that cannot write them fails and keeps them held; a partly written backlog resumes where it stopped", async t => {
  const warn = t.mock.method(console, "warn", () => undefined);
  const { hook, log, event, entry, details } = await logFixture(t);
  await log.eventBestEffort(event("a"));
  await log.activityBestEffort(entry("x"));
  await log.eventBestEffort(event("b"));
  await assert.rejects(log.event(event("strict")), StorageIoError, "a strict append still reports its failure");
  assert.deepEqual([await details(EVENTS_PATH), await details(ACTIVITY_PATH)], [[], []]);
  // The service log, by record: one line where each stretch of held lines begins, none for the other lines held within the minute
  // (Date.now is not mocked here: the whole test takes far less than a minute). Post-M8 review: the count was read once, after the
  // first stretch, and compared at the end, so the lines of the second stretch were never checked.
  const notices = () => ({ events: warn.mock.calls.filter(call => /run\/events\.jsonl could not be appended/.test(String(call.arguments[0]))).length,
    activity: warn.mock.calls.filter(call => /run\/activity\.jsonl could not be appended/.test(String(call.arguments[0]))).length, all: warn.mock.callCount() });
  assert.deepEqual(notices(), { events: 1, activity: 1, all: 2 }, "a and x each begin a stretch; b is held within the minute of a's notice");
  hook.state.fails = () => false;
  await log.event(event("c"));
  assert.deepEqual(await details(EVENTS_PATH), ["a", "b", "c"], "the strict line that failed is its caller's to repeat; the held lines are written once");
  assert.deepEqual(await details(ACTIVITY_PATH), [], "run/activity.jsonl keeps its held line until its own next append");
  await log.activity(entry("y"));
  assert.deepEqual(await details(ACTIVITY_PATH), ["x", "y"]);
  // Two lines held; the backlog is written until an append fails again: the rest stays held, first in line.
  hook.state.fails = () => true;
  await log.eventBestEffort(event("d"));
  await log.eventBestEffort(event("e"));
  let failed = 0;
  hook.state.fails = relative => relative === EVENTS_PATH && failed++ === 1;
  await log.eventBestEffort(event("f"));
  assert.deepEqual(await details(EVENTS_PATH), ["a", "b", "c", "d"]);
  hook.state.fails = () => false;
  await log.eventBestEffort(event("g"));
  assert.deepEqual(await details(EVENTS_PATH), ["a", "b", "c", "d", "e", "f", "g"], "every line once, in its order");
  assert.deepEqual(notices(), { events: 2, activity: 1, all: 3 }, "d begins a second stretch (one more line); e and f, held within the minute, add none");
});

test("RunLog: concurrent appends while lines are held write every line once, in the order the appends were made; a restart forgets held lines (known limit)", async t => {
  t.mock.method(console, "warn", () => undefined);
  const { root, hook, log, event, details } = await logFixture(t);
  await Promise.all([0, 1, 2, 3, 4].map(index => log.eventBestEffort(event(`p${index}`))));
  assert.deepEqual(await details(EVENTS_PATH), []);
  hook.state.fails = () => false;
  await Promise.all([5, 6, 7].map(index => log.eventBestEffort(event(`p${index}`))));
  assert.deepEqual(await details(EVENTS_PATH), ["p0", "p1", "p2", "p3", "p4", "p5", "p6", "p7"]);
  hook.state.fails = () => true;
  await log.eventBestEffort(event("lost"));
  discardTaskRuntime(root);
  hook.state.fails = () => false;
  await log.eventBestEffort(event("after restart"));
  assert.deepEqual((await details(EVENTS_PATH)).slice(8), ["after restart"], "a line held by a process that ended is not written by the next one");
});

/** A store whose appends fail with an error that is not a storage error (FileRunStore reports every I/O failure as StorageIoError; this is a programming error). */
class NotStorageErrorStore extends FileRunStore {
  override async appendLine(): Promise<void> { throw new TypeError("injected: not a storage error"); }
}

test("RunLog: a best-effort line that fails otherwise than by a storage error is not held, and the service log says so every time, even within a minute of a held-line notice for another task (post-M8 review)", async t => {
  const warn = t.mock.method(console, "warn", () => undefined);
  // Task A holds a line of run/events.jsonl, and the service log says so less than a minute before the lines of the other task
  // are lost (until the second block of the post-M8 review, the notice was rate-limited per record name for every task together).
  const held = await logFixture(t);
  await held.log.eventBestEffort(held.event("held"));
  const dropped = await logFixture(t, (root, options) => new NotStorageErrorStore(root, options));
  await dropped.log.eventBestEffort(dropped.event("lost 1"));
  await dropped.log.eventBestEffort(dropped.event("lost 2"));
  const notRecorded = warn.mock.calls.map(call => String(call.arguments[0])).filter(text => /a line of run\/events\.jsonl was not recorded/.test(text));
  assert.equal(notRecorded.length, 2, "one service-log line for each line that is lost; the rate limit of the held-line notices does not apply");
  assert.ok(notRecorded.every(text => /injected: not a storage error.*it is not held/.test(text)), notRecorded.join("\n"));
  assert.deepEqual(await dropped.details(EVENTS_PATH), [], "the lost lines are not held and not written later");
  held.hook.state.fails = () => false;
  await held.log.eventBestEffort(held.event("next"));
  assert.deepEqual(await held.details(EVENTS_PATH), ["held", "next"], "the other task's held line is written as before");
});

test("RunLog: every stretch of held lines of every task has a service-log line at its first line, whatever another task logged; while lines stay held, at most one more a minute per task and record, with their number (post-M8 review, second block)", async t => {
  const warn = t.mock.method(console, "warn", () => undefined);
  const a = await logFixture(t, undefined, "lw-notice-a"), b = await logFixture(t, undefined, "lw-notice-b");
  let now = Date.UTC(2026, 8, 27, 12);
  t.mock.method(Date, "now", () => now);
  const notices = (task: string) => warn.mock.calls.map(call => String(call.arguments[0])).filter(text => text.includes(`task ${task}: run/events.jsonl could not be appended`));
  await a.log.eventBestEffort(a.event("a0"));
  assert.equal(notices("lw-notice-a").length, 1);
  // Ten seconds later another task begins a stretch of held lines: it has its own line, although task a was noted just before.
  now += 10_000;
  await b.log.eventBestEffort(b.event("b1"));
  assert.equal(notices("lw-notice-b").length, 1, "the first held line of task b is logged");
  assert.match(notices("lw-notice-b")[0], /1 line of it is held in this process/);
  now += 10_000;
  await b.log.eventBestEffort(b.event("b2"));
  assert.equal(notices("lw-notice-b").length, 1, "within the minute, the same stretch is not logged again");
  // The stretch lasts: it is logged again once the minute has passed, and again later, each time with the number of lines held.
  now += 10 * 60_000;
  await b.log.eventBestEffort(b.event("b3"));
  now += 60 * 60_000;
  await b.log.eventBestEffort(b.event("b4"));
  assert.deepEqual(notices("lw-notice-b").map(text => /(\d+) lines? of it (?:is|are) held/.exec(text)?.[1]), ["1", "3", "4"]);
  // The record is written again; five seconds later a new stretch begins, and its first line is logged although the last notice is recent.
  b.hook.state.fails = () => false;
  await b.log.eventBestEffort(b.event("b5"));
  assert.deepEqual(await b.details(EVENTS_PATH), ["b1", "b2", "b3", "b4", "b5"]);
  b.hook.state.fails = () => true;
  now += 5_000;
  await b.log.eventBestEffort(b.event("b6"));
  assert.equal(notices("lw-notice-b").length, 4, "the new stretch has its line");
  assert.equal(notices("lw-notice-a").length, 1, "task a's stretch was logged once");
});

/** Appends that reach the file and are then reported failed, as when the close of the file fails (store.ts appendLine reports it as StorageIoError). */
class CloseFailsAfterWriteStore extends FileRunStore {
  closeFailures = 0;
  override async appendLine(relative: string, line: string): Promise<void> {
    await super.appendLine(relative, line);
    if (this.closeFailures > 0) {
      this.closeFailures--;
      throw new StorageIoError("append", relative, Object.assign(new Error("injected EIO at close"), { code: "EIO" }));
    }
  }
}

test("RunLog: a line whose bytes reached the file before the append was reported failed (its close failed) is held and written again, so it appears twice, or more when the rewrite fails the same way (known limit, file-handoff section 9)", async t => {
  t.mock.method(console, "warn", () => undefined);
  let store!: CloseFailsAfterWriteStore;
  const { hook, log, event, details } = await logFixture(t, (root, options) => (store = new CloseFailsAfterWriteStore(root, options)));
  hook.state.fails = () => false;
  store.closeFailures = 1;
  await log.eventBestEffort(event("a"));
  assert.deepEqual(await details(EVENTS_PATH), ["a"], "the line is in the file although its append was reported failed");
  await log.eventBestEffort(event("b"));
  assert.deepEqual(await details(EVENTS_PATH), ["a", "a", "b"], "the held line is written again before the next line");
  // The rewrite of the held line fails the same way: it stays held, first in line, and is written once more by the next append.
  store.closeFailures = 2;
  await log.eventBestEffort(event("c"));
  await log.eventBestEffort(event("d"));
  assert.deepEqual(await details(EVENTS_PATH), ["a", "a", "b", "c", "c"], "c and d are held");
  await log.eventBestEffort(event("f"));
  assert.deepEqual(await details(EVENTS_PATH), ["a", "a", "b", "c", "c", "c", "d", "f"]);
  // A strict append the same way: the caller is told it failed although its line is in the file; repeating the step writes it again.
  store.closeFailures = 1;
  await assert.rejects(log.event(event("e")), StorageIoError);
  await log.event(event("e"));
  assert.deepEqual((await details(EVENTS_PATH)).slice(8), ["e", "e"]);
});
