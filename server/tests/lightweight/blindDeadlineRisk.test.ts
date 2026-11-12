// M287 part A (owner decision H2 of 2026-10-29; implementation-log "M287 part A"; blind-procedure.md section 4): deadline awareness of claim,
// redispatch and next. run-14-blind stopped by rule D8: req-0024's engine call was sent at 11:29:48Z with the 90-min deadline (12:59:48Z), its
// first author ended with an API error, and the coordinator redispatched it at 12:46:02Z, 13.8 min before the deadline; the new author was still
// working when the deadline passed, the call became unknown and the request's close could never meet passedExceptClosed (call_not_in_flight).
// Now claim and redispatch refuse (CLAIM_DEADLINE_RISK, REDISPATCH_DEADLINE_RISK), writing nothing, when the time left before the request's
// engine call deadline (the engine's service/timers/<callId>.json; else meta.history's sent time plus the prepared call deadline) is less than
// the budget max(p90 of the run's published authors' own times, the previous same-stage author's x 1.25, 20 min) + 3 min, unless
// --accept-deadline-risk "<why>" is given (recorded as deadlineRisk in the claim file and the chain record); next shows each queued and
// dispatched request's deadline and turns wait_or_redispatch, abandon_or_close and claim of a request at risk into close_keep_acceptance with
// the standard close order. Runs whose records give no deadline behave and print as before. Offline; the engine's calls and timers are fixture
// files; authors are scripted transcripts with synthetic text; no model is called.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import {
  BLIND_CLI, BLIND_MODEL, blindUrl, cleanAuthor, loadBlind, offlineRun, type OfflineRun, packetOf, readAllParts, subagentsOf, writeTranscript,
} from "./helpers/blindHarness.js";
import { tempDirectory } from "./helpers/taskFixture.js";

/* eslint-disable @typescript-eslint/no-explicit-any -- the harness is plain ESM; its results are JSON of many shapes */
type Json = any;
interface DeadlineModule {
  STOP_GATES: { contamination: boolean; acceptanceLost: boolean };
  DEADLINE_BUDGET: { floorMs: number; marginMs: number; sameStageFactor: number; percentile: number };
  STANDARD_CLOSE_ORDER: readonly string[];
  callDeadline(input: { timer?: Json; meta?: Json; callTimeoutMs?: number | null; now?: number | string | Date }): { deadlineAt: string | null; remainingMs: number | null; source: string | null };
  redispatchBudget(input: { authorSeconds?: number[]; sameStageSeconds?: number | null }): Json;
  requestDeadline(run: Json, label: string, options?: { now?: number }): Promise<Json>;
  loadRun(dir: string): Promise<Json>;
  claim(dir: string, options: { epoch: number; req: string; acceptDeadlineRisk?: string | null }): Promise<Json>;
  redispatch(dir: string, options: { epoch: number; req: string; reason: string; acceptDeadlineRisk?: string | null }): Promise<Json>;
}
/* eslint-enable @typescript-eslint/no-explicit-any */
const { run: harness } = await loadBlind();
const blind = await import(blindUrl("run.mjs")) as unknown as DeadlineModule;
const STAGE = "data_contract";
const MINUTE = 60_000;
const readJson = async (file: string) => JSON.parse(await fs.readFile(file, "utf8")) as Json;
const iso = (ms: number) => new Date(ms).toISOString();

/** The outcome of a command that may be refused: its value, or { code, message, details }. */
async function outcome(command: () => Promise<Json>): Promise<Json> {
  try { return { value: await command() }; } catch (error) { const { code, message, details } = error as Json; return { code, message, details }; }
}

/**
 * An offline run with one engine call per request under a fixture tasks root (request.md is the request's bytes, so intake binds each request
 * to its call; every call of the stage STAGE, sent), all three requests taken in; with stopGates unless plain. instance: the tasks root is
 * <instance>/output/runs, so that a preparation record there (H2's fallback) can name the run. setTimer writes the engine's timer record of a
 * call as handoff.ts writes it, with the deadline remainingMs from now.
 */
async function deadlineRun(t: TestContext, { plain = false, instance = false, redispatchGraceMs = 0 }: { plain?: boolean; instance?: boolean; redispatchGraceMs?: number } = {}) {
  const requests = ["The stage's first request (fixture).\nSecond line.\n", "The stage asked again (fixture).\nSecond line.\n", "The next stage's request (fixture).\nSecond line.\n"];
  const base = await tempDirectory(t);
  const target = path.join(base, "instance");
  const tasks = instance ? path.join(target, "output", "runs") : path.join(base, "tasks");
  const taskId = `lw-${randomUUID()}`;
  const calls = requests.map(() => `call-${randomUUID()}`);
  const callDir = (index: number) => path.join(tasks, taskId, "calls", calls[index]);
  const setCall = async (index: number, status: string, { sentAt = iso(Date.now()), extra = {} }: { sentAt?: string; extra?: Record<string, unknown> } = {}) => {
    await fs.writeFile(path.join(callDir(index), "meta.json"), JSON.stringify({ callId: calls[index], stageId: STAGE, channel: "api", status, model: { id: BLIND_MODEL }, preparedAt: sentAt,
      history: [{ status: "prepared", at: sentAt }, { status: "sent", at: sentAt }, ...(status === "sent" ? [] : [{ status, at: iso(Date.now()) }])], ...extra }));
  };
  const timerFile = (index: number) => path.join(tasks, taskId, "service", "timers", `${calls[index]}.json`);
  const setTimer = async (index: number, remainingMs: number, { ended = null }: { ended?: string | null } = {}) => {
    const now = Date.now();
    await fs.mkdir(path.dirname(timerFile(index)), { recursive: true });
    await fs.writeFile(timerFile(index), JSON.stringify({ schemaVersion: 1, callId: calls[index], startedAt: iso(now + remainingMs - 90 * MINUTE), deadlineAt: iso(now + remainingMs),
      timeoutMs: 90 * MINUTE, extensions: [], endedAt: ended ? iso(now) : null, ended }));
  };
  for (const [index, text] of requests.entries()) {
    await fs.mkdir(callDir(index), { recursive: true });
    await fs.writeFile(path.join(callDir(index), "request.md"), text);
    await fs.writeFile(path.join(callDir(index), "inputs.json"), "{}");
    await setCall(index, "sent");
  }
  const run = await offlineRun(t, requests, { tasksRoot: tasks, redispatchGraceMs, ...(plain ? {} : { stopGates: blind.STOP_GATES }) });
  await harness.beginEpoch(run.runDir, { label: "coordinator-1" });
  assert.equal((await harness.intake(run.runDir, { epoch: 1 })).queued.length, 3);
  return { run, target, tasks, taskId, calls, callDir, setCall, setTimer, timerFile };
}
type Fixture = Awaited<ReturnType<typeof deadlineRun>>;
const claim = (e: Fixture, req: string, acceptDeadlineRisk: string | null = null) => blind.claim(e.run.runDir, { epoch: 1, req, ...(acceptDeadlineRisk ? { acceptDeadlineRisk } : {}) });
const redispatch = (e: Fixture, req: string, acceptDeadlineRisk: string | null = null) =>
  blind.redispatch(e.run.runDir, { epoch: 1, req, reason: "a new author after the abandoned attempt (fixture)", ...(acceptDeadlineRisk ? { acceptDeadlineRisk } : {}) });
/** run-14 req-0024's first author: Claude Code wrote its last message itself (an API error, ENOTFOUND during a network outage). */
const apiErrorAuthor = async (run: OfflineRun, req: string, prompt: string) => writeTranscript({ subagents: subagentsOf(run), firstUser: prompt, tools: await readAllParts(packetOf(run, req)),
  finalText: "", apiErrorFinal: "API Error: Unable to connect to API (ENOTFOUND) (fixture)" });
const abandon = (e: Fixture, req: string, transcript: string) => harness.abandonAuthor(e.run.runDir, { epoch: 1, req, transcript, reason: "API error, no answer (fixture)" });
const chainFiles = async (run: OfflineRun) => (await fs.readdir(path.join(run.runDir, "chain"))).filter(name => !name.startsWith(".")).sort();
const lastChained = async (run: OfflineRun) => readJson(path.join(run.runDir, "chain", (await chainFiles(run)).at(-1)!));
/** Every file of the run directory and the packets root, by path and size (what "nothing written" is checked against). */
async function listing(run: OfflineRun): Promise<string[]> {
  const out: string[] = [];
  const walk = async (root: string, prefix: string) => {
    for (const entry of (await fs.readdir(root, { withFileTypes: true }).catch(() => [])).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(root, entry.name);
      if (entry.isDirectory()) await walk(full, `${prefix}${entry.name}/`);
      else out.push(`${prefix}${entry.name} ${(await fs.stat(full)).size}`);
    }
  };
  await walk(run.runDir, "run/");
  await walk(run.packetsRoot, "packets/");
  return out;
}
const actionsOf = async (run: OfflineRun) => (await harness.next(run.runDir)).actions.map((item: Json) => `${item.action}${item.req ? ` ${item.req}` : ""}`);

test("M287 part A (H2): the pure parts — callDeadline's sources (the engine's timer; else meta.history's sent time plus the prepared call deadline; else none, also for a call not in flight or a timer that ended), redispatchBudget's formula (nearest-rank p90, the previous same-stage author x 1.25, the 20-min floor, the 3-min margin) and the standard close order; and the run-14 req-0024 replay: sent 11:29:48Z, deadline 12:59:48Z, the redispatch at 12:46:02Z is at risk, the claim at 11:29:56Z was not", () => {
  assert.deepEqual(blind.DEADLINE_BUDGET, { floorMs: 20 * MINUTE, marginMs: 3 * MINUTE, sameStageFactor: 1.25, percentile: 90 });
  // run-14's records of req-0024's call (output/lightweight-validation/run-14/output/runs/lw-514b351a…/service/timers/call-f40db5ed….json and its
  // meta.json), as they stood before the deadline (the timer ended "deadline" at 12:59:48.239Z, the call became unknown at 12:59:48.243Z).
  const timer = { schemaVersion: 1, callId: "call-f40db5ed-a292-4c9c-b518-9f5e62775d62", startedAt: "2026-10-29T11:29:48.230Z", deadlineAt: "2026-10-29T12:59:48.230Z",
    timeoutMs: 90 * MINUTE, extensions: [], endedAt: null, ended: null };
  const meta = { status: "sent", history: [{ status: "prepared", at: "2026-10-29T11:29:48.222Z" }, { status: "sent", at: "2026-10-29T11:29:48.226Z" }] };
  const redispatchedAt = "2026-10-29T12:46:02.204Z"; // run-14-blind chain record 000107 (recovery redispatch of req-0024)
  assert.deepEqual(blind.callDeadline({ timer, meta, now: redispatchedAt }), { deadlineAt: "2026-10-29T12:59:48.230Z", remainingMs: 826_026, source: "timer" });
  // Without the timer: the sent time and the 90-min call deadline the preparation recorded (blind-prepare-record.json engineDeadline.callTimeoutMs).
  assert.deepEqual(blind.callDeadline({ meta, callTimeoutMs: 90 * MINUTE, now: redispatchedAt }), { deadlineAt: "2026-10-29T12:59:48.226Z", remainingMs: 826_022, source: "meta_history" });
  // run-14-blind's 22 published authors before req-0024 (audit.json timing.authorSeconds of req-0001 to req-0023; req-0006 has none), and the
  // previous data_contract author, req-0023 (976.4 s).
  const run14 = [397.7, 243.3, 839.4, 1605.2, 852.8, 936.2, 120.5, 145.9, 242.6, 757.3, 1298.6, 1043.3, 2160.1, 298, 305.7, 1031.6, 1418.1, 1125.9, 123.7, 940.1, 779.9, 976.4];
  const budget = blind.redispatchBudget({ authorSeconds: run14, sameStageSeconds: 976.4 });
  assert.deepEqual(budget, { budgetMs: 1_598_100, basis: "p90", p90Ms: 1_418_100, sameStageMs: 1_220_500, floorMs: 20 * MINUTE, marginMs: 3 * MINUTE, authors: 22 });
  assert.ok(826_026 < budget.budgetMs, "13.8 min left, less than the 26.6-min budget: the redispatch at 12:46:02Z is refused");
  assert.ok(826_026 < 23 * MINUTE, "and less than the floor alone (23 min), whatever the run's authors took");
  const claimedAt = blind.callDeadline({ timer, meta, now: "2026-10-29T11:29:56.168Z" }); // the claim, chain record 000105
  assert.ok(claimedAt.remainingMs! >= budget.budgetMs, `the claim had ${claimedAt.remainingMs} ms left: not at risk`);
  // The last moment that redispatch would not have been refused: the deadline less the budget.
  assert.equal(blind.callDeadline({ timer, meta, now: "2026-10-29T12:33:10.130Z" }).remainingMs, budget.budgetMs);

  // The budget: no published author yet gives the floor; each term can be the largest; p90 is the nearest rank (the 27th of 30, in integers);
  // entries that are not times are left out.
  assert.deepEqual(blind.redispatchBudget({}), { budgetMs: 23 * MINUTE, basis: "floor", p90Ms: null, sameStageMs: null, floorMs: 20 * MINUTE, marginMs: 3 * MINUTE, authors: 0 });
  assert.deepEqual([blind.redispatchBudget({ authorSeconds: [1199] }).budgetMs, blind.redispatchBudget({ authorSeconds: [1199] }).basis], [23 * MINUTE, "floor"]);
  assert.deepEqual([blind.redispatchBudget({ authorSeconds: [600, 900], sameStageSeconds: 1200 }).budgetMs, blind.redispatchBudget({ authorSeconds: [600, 900], sameStageSeconds: 1200 }).basis],
    [25 * MINUTE + 3 * MINUTE, "same_stage"]);
  const thirty = Array.from({ length: 30 }, (_, index) => (index + 1) * 60);
  assert.deepEqual([blind.redispatchBudget({ authorSeconds: thirty }).p90Ms, blind.redispatchBudget({ authorSeconds: thirty }).budgetMs], [27 * MINUTE, 30 * MINUTE]);
  assert.deepEqual([blind.redispatchBudget({ authorSeconds: [Number.NaN, -1, Number.POSITIVE_INFINITY, 1500] }).authors, blind.redispatchBudget({ authorSeconds: [Number.NaN, -1, 1500] }).p90Ms],
    [1, 1_500_000]);

  // No deadline: a call not in flight (stopped, unknown, received), a timer that ended, a call only prepared without a timer, and records that
  // give neither (no timer, no prepared call deadline; a timer without deadlineAt, as other tests' fixtures write it).
  const none = { deadlineAt: null, remainingMs: null, source: null };
  for (const status of ["sent_after_stop", "unknown", "received", "no_response_confirmed"])
    assert.deepEqual(blind.callDeadline({ timer, meta: { ...meta, status }, callTimeoutMs: 90 * MINUTE, now: redispatchedAt }), none, status);
  for (const ended of ["answered", "failed", "deadline", "process_stopped"])
    assert.deepEqual(blind.callDeadline({ timer: { ...timer, ended, endedAt: "2026-10-29T12:59:48.239Z" }, meta, callTimeoutMs: 90 * MINUTE, now: redispatchedAt }), none, ended);
  assert.deepEqual(blind.callDeadline({ meta: { ...meta, status: "prepared" }, callTimeoutMs: 90 * MINUTE, now: redispatchedAt }), none, "prepared, not sent: no deadline runs yet");
  assert.deepEqual(blind.callDeadline({ meta, now: redispatchedAt }), none);
  assert.deepEqual(blind.callDeadline({ timer: { callId: timer.callId, timeoutMs: 90 * MINUTE }, meta, now: redispatchedAt }), none);
  assert.deepEqual(blind.callDeadline({}), none);
  // A deadline passed while the timer has not ended yet (a machine asleep): negative, still from the timer.
  assert.deepEqual(blind.callDeadline({ timer, meta, now: "2026-10-29T13:00:00.230Z" }), { deadlineAt: "2026-10-29T12:59:48.230Z", remainingMs: -12_000, source: "timer" });

  // The standard close order of blind-procedure.md section 4: close, stop, resume, auto-on, exit retry_after_check.
  assert.ok(Object.isFrozen(blind.STANDARD_CLOSE_ORDER));
  assert.deepEqual(blind.STANDARD_CLOSE_ORDER.map(step => step.replace(/ --(?:run|epoch|req|task|note|reason) (?:<[^>]+>|"\.\.\.")/g, "").split(" (")[0]),
    ["close", "control --action stop", "control --action resume", "control --action auto-on", "control --action exit --exit retry_after_check"]);
  assert.match(blind.STANDARD_CLOSE_ORDER[1], /before the call's deadline/);
});

/** The three shapes of records that give no deadline: no timer record (and no preparation record naming the run), a timer without deadlineAt (as other tests' fixtures write it), no tasks root. */
async function undatedRun(t: TestContext, shape: "no timer" | "timer without deadlineAt" | "no tasks root") {
  const e = shape === "no tasks root" ? null : await deadlineRun(t);
  const run = e ? e.run : await offlineRun(t, ["A request (fixture).\nSecond line.\n", "Another (fixture).\nSecond line.\n"], { stopGates: blind.STOP_GATES });
  if (!e) { await harness.beginEpoch(run.runDir, { label: "coordinator-1" }); await harness.intake(run.runDir, { epoch: 1 }); }
  if (shape === "timer without deadlineAt") {
    await fs.mkdir(path.dirname(e!.timerFile(0)), { recursive: true });
    await fs.writeFile(e!.timerFile(0), JSON.stringify({ callId: e!.calls[0], timeoutMs: 90 * MINUTE }));
  }
  return run;
}
const UNDATED = ["no timer", "timer without deadlineAt", "no tasks root"] as const;

// This test uses no new interface: it passes on the harness of eb3134d too (AP_BLIND_HARNESS_UNDER_TEST), which shows that such runs print as before.
test("M287 part A (H2): a run whose records give no deadline (no timer record and no preparation record naming the run; a timer without deadlineAt; no tasks root) claims, redispatches and prints next exactly as before — no deadline field, no close_keep_acceptance, nothing recorded", async t => {
  for (const shape of UNDATED) {
    const run = await undatedRun(t, shape);
    const claimed = await blind.claim(run.runDir, { epoch: 1, req: "req-0001" });
    assert.deepEqual(Object.keys(claimed), ["claimed", "label", "epoch", "spawn", "dispatchedInEpoch", "rotation"], shape);
    assert.equal(Object.hasOwn(await readJson(path.join(run.runDir, "state", "req-0001", "dispatch.claim.json")), "deadlineRisk"), false);
    assert.equal(Object.hasOwn(await lastChained(run), "deadlineRisk"), false);
    const nextText = JSON.stringify(await harness.next(run.runDir));
    assert.ok(!/deadline|close_keep_acceptance/.test(nextText), `${shape}: ${nextText}`);
    assert.deepEqual(await actionsOf(run), ["wait_or_redispatch req-0001", "claim req-0002"], shape);
    const attempt = await apiErrorAuthor(run, "req-0001", claimed.spawn.prompt);
    assert.deepEqual(await actionsOf(run), ["abandon_or_close req-0001", "claim req-0002"], shape);
    assert.ok(!/deadline|close_keep_acceptance/.test(JSON.stringify(await harness.next(run.runDir))), shape);
    await harness.abandonAuthor(run.runDir, { epoch: 1, req: "req-0001", transcript: attempt, reason: "API error (fixture)" });
    const again = await blind.redispatch(run.runDir, { epoch: 1, req: "req-0001", reason: "a new author (fixture)" });
    assert.deepEqual(Object.keys(again), ["redispatched", "label", "spawn"], shape);
    assert.equal(Object.hasOwn(await readJson(path.join(run.runDir, "state", "req-0001", "dispatch.claim-2.json")), "deadlineRisk"), false);
    assert.equal(Object.hasOwn(await lastChained(run), "deadlineRisk"), false);
  }
});

test("M287 part A (H2): in those runs requestDeadline gives none, and a reason given to --accept-deadline-risk is not recorded (a notice says so)", async t => {
  for (const shape of UNDATED) {
    const run = await undatedRun(t, shape);
    assert.equal(await blind.requestDeadline(await blind.loadRun(run.runDir), "req-0001"), null, shape);
    const claimed = await blind.claim(run.runDir, { epoch: 1, req: "req-0001", acceptDeadlineRisk: "no risk to accept (fixture)" });
    assert.deepEqual(Object.keys(claimed), ["claimed", "label", "epoch", "spawn", "dispatchedInEpoch", "rotation", "notices"], shape);
    assert.match(claimed.notices[0], /^--accept-deadline-risk was given, but no deadline of the request's engine call can be read: there is no deadline risk, and nothing of it was recorded\.$/);
    assert.equal(Object.hasOwn(await readJson(path.join(run.runDir, "state", "req-0001", "dispatch.claim.json")), "deadlineRisk"), false);
    assert.equal(Object.hasOwn(await lastChained(run), "deadlineRisk"), false);
    await harness.abandonAuthor(run.runDir, { epoch: 1, req: "req-0001", transcript: await apiErrorAuthor(run, "req-0001", claimed.spawn.prompt), reason: "API error (fixture)" });
    const again = await blind.redispatch(run.runDir, { epoch: 1, req: "req-0001", reason: "a new author (fixture)", acceptDeadlineRisk: "no risk to accept (fixture)" });
    assert.deepEqual([Object.keys(again), Object.hasOwn(await lastChained(run), "deadlineRisk")], [["redispatched", "label", "spawn", "notices"], false], shape);
  }
  // With time enough the notice names the time left and the budget.
  const e = await deadlineRun(t);
  await e.setTimer(0, 60 * MINUTE);
  const claimed = await claim(e, "req-0001", "no risk to accept (fixture)");
  assert.match(claimed.notices[0], /^--accept-deadline-risk was given, but (?:59\.\d|60) min are left before the engine call's deadline, not less than the 23 min budget: there is no deadline risk, and nothing of it was recorded\.$/);
  assert.equal(Object.hasOwn(claimed, "deadlineRisk"), false);
});

test("M287 part A (H2): with enough time left the run goes on as before — claim and redispatch return the deadline (atRisk false) and record nothing of it, next shows it with each queued and dispatched request's action and converts nothing; the budget takes the run's published authors and the previous author of the same stage", async t => {
  const e = await deadlineRun(t);
  await e.setTimer(0, 60 * MINUTE);
  const claimed = await claim(e, "req-0001");
  assert.equal(claimed.claimed, true);
  assert.deepEqual([claimed.deadline.source, claimed.deadline.atRisk, claimed.deadline.budgetMs, claimed.deadline.budgetMinutes], ["timer", false, 23 * MINUTE, 23]);
  assert.ok(claimed.deadline.remainingMs > 59 * MINUTE && claimed.deadline.remainingMinutes <= 60, JSON.stringify(claimed.deadline));
  assert.deepEqual([Object.hasOwn(claimed, "deadlineRisk"), Object.hasOwn(claimed, "notices")], [false, false]);
  assert.equal(Object.hasOwn(await readJson(path.join(e.run.runDir, "state", "req-0001", "dispatch.claim.json")), "deadlineRisk"), false);
  assert.equal(Object.hasOwn(await lastChained(e.run), "deadlineRisk"), false);
  // next: the dispatched request's wait_or_redispatch shows the deadline; req-0002 (claim) has no timer, so no deadline.
  const shown = (await harness.next(e.run.runDir)).actions;
  assert.deepEqual(shown.map((item: Json) => [item.action, item.req, item.deadline?.atRisk ?? null]), [["wait_or_redispatch", "req-0001", false], ["claim", "req-0002", null]]);
  const attempt = await apiErrorAuthor(e.run, "req-0001", claimed.spawn.prompt);
  assert.deepEqual((await harness.next(e.run.runDir)).actions[0].action, "abandon_or_close");
  await abandon(e, "req-0001", attempt);
  const again = await redispatch(e, "req-0001");
  assert.deepEqual([again.redispatched, again.deadline.atRisk, Object.hasOwn(again, "deadlineRisk")], [true, false, false]);
  assert.equal(Object.hasOwn(await readJson(path.join(e.run.runDir, "state", "req-0001", "dispatch.claim-2.json")), "deadlineRisk"), false);
  // The budget's inputs: req-0001 answered, published and audited (its author's own time, a few ms), then req-0002 of the same stage is claimed.
  await cleanAuthor(e.run, "req-0001", claimed.spawn.prompt, "The stage's answer (fixture).\n");
  await harness.publish(e.run.runDir, { epoch: 1, req: "req-0001" });
  await harness.audit(e.run.runDir, { epoch: 1, req: "req-0001" });
  await e.setTimer(1, 45 * MINUTE);
  const deadline = await blind.requestDeadline(await blind.loadRun(e.run.runDir), "req-0002");
  assert.deepEqual([deadline.label, deadline.callId, deadline.stageId, deadline.source, deadline.atRisk, deadline.budget.authors, deadline.budget.sameStage, deadline.budget.basis, deadline.budget.budgetMs],
    ["req-0002", e.calls[1], STAGE, "timer", false, 1, "req-0001", "floor", 23 * MINUTE]);
  assert.equal((await claim(e, "req-0002")).claimed, true);
});

test("M287 part A (H2): with too little time left claim and redispatch refuse (CLAIM_DEADLINE_RISK, REDISPATCH_DEADLINE_RISK) and write nothing, the redispatch before its grace; next turns claim, abandon_or_close and wait_or_redispatch into close_keep_acceptance with the standard close order, a wait for an author still working only shows the time; closing by that order keeps the acceptance", async t => {
  const e = await deadlineRun(t, { redispatchGraceMs: 10 * MINUTE });
  await e.setTimer(0, 10 * MINUTE);
  const before = { chain: await chainFiles(e.run), files: await listing(e.run) };
  const refused = await outcome(() => claim(e, "req-0001"));
  assert.equal(refused.code, "CLAIM_DEADLINE_RISK", JSON.stringify(refused));
  assert.match(refused.message, /^claim refused: for req-0001 (?:9\.\d|10) min are left before its engine call's deadline \S+ \(the engine's timer record\), less than the 23 min a new author is given \(the largest of the 90th percentile of this run's published authors' own times \(none yet\), 1\.25 times the previous data_contract author's \(none\) and 20 min, plus 3 min\): a new author would likely not answer in time.* Nothing was written or chained\. Close the request now, while its call is in flight, by the standard close order: \(1\) close .*\(5\) control --run <R> --action exit --exit retry_after_check .*; or, to claim anyway, run claim again with --accept-deadline-risk "<why>" \(recorded with the claim as deadlineRisk\)\.$/s);
  assert.deepEqual([refused.details.label, refused.details.callId, refused.details.source, refused.details.budgetMs, refused.details.budget.basis, refused.details.steps],
    ["req-0001", e.calls[0], "timer", 23 * MINUTE, "floor", [...blind.STANDARD_CLOSE_ORDER]]);
  assert.ok(refused.details.remainingMs > 9 * MINUTE && refused.details.remainingMs <= 10 * MINUTE);
  assert.deepEqual({ chain: await chainFiles(e.run), files: await listing(e.run) }, before, "nothing written, nothing chained");
  // next: the queued request at risk is closed instead of claimed.
  const queued = (await harness.next(e.run.runDir)).actions[0];
  assert.deepEqual([queued.action, queued.req, queued.insteadOf, queued.deadline.atRisk, queued.steps], ["close_keep_acceptance", "req-0001", "claim", true, [...blind.STANDARD_CLOSE_ORDER]]);
  assert.match(queued.why, /^the request is queued; .* Close it now, while its call is in flight, by the standard close order .*; claim --accept-deadline-risk "<why>" dispatches anyway \(recorded\), and without it claim refuses \(CLAIM_DEADLINE_RISK\)$/s);

  // A claim made in time (60 min left); its author has not started when 10 min are left.
  await e.setTimer(0, 60 * MINUTE);
  const claimed = await claim(e, "req-0001");
  await e.setTimer(0, 10 * MINUTE);
  const unstarted = (await harness.next(e.run.runDir)).actions.find((item: Json) => item.req === "req-0001");
  assert.deepEqual([unstarted.action, unstarted.insteadOf, Object.hasOwn(unstarted, "redispatchAfterMs")], ["close_keep_acceptance", "wait_or_redispatch", false]);
  // The deadline check comes before the grace (10 min after the claim, which was just made): waiting for it would only shorten the time left.
  const early = { chain: await chainFiles(e.run), files: await listing(e.run) };
  const second = await outcome(() => redispatch(e, "req-0001"));
  assert.equal(second.code, "REDISPATCH_DEADLINE_RISK", JSON.stringify(second));
  assert.match(second.message, /^redispatch refused: for req-0001 .* or, to redispatch anyway, run redispatch again with --accept-deadline-risk "<why>" \(recorded with the claim as deadlineRisk\)\.$/s);
  assert.deepEqual({ chain: await chainFiles(e.run), files: await listing(e.run) }, early, "nothing written, nothing chained");
  // With the time back (the timer extended), the grace refuses as before.
  await e.setTimer(0, 60 * MINUTE);
  assert.equal((await outcome(() => redispatch(e, "req-0001"))).code, "REDISPATCH_TOO_EARLY");
  // Its author's API error with 10 min left: abandon_or_close becomes close_keep_acceptance; after the abandonment, wait_or_redispatch does.
  await e.setTimer(0, 10 * MINUTE);
  const attempt = await apiErrorAuthor(e.run, "req-0001", claimed.spawn.prompt);
  const failed = (await harness.next(e.run.runDir)).actions.find((item: Json) => item.req === "req-0001");
  assert.deepEqual([failed.action, failed.insteadOf, path.resolve(failed.transcript), failed.kind, failed.deadline.atRisk],
    ["close_keep_acceptance", "abandon_or_close", path.resolve(attempt), "api_error", true]);
  assert.match(failed.why, /accepted when that author is clean and forced the close\); abandon-author, then redispatch --accept-deadline-risk "<why>" dispatches anyway \(recorded\), and without it redispatch refuses \(REDISPATCH_DEADLINE_RISK\)$/);
  assert.ok(!/: abandon-author --transcript/.test(failed.why));
  await abandon(e, "req-0001", attempt);
  const waiting = (await harness.next(e.run.runDir)).actions.find((item: Json) => item.req === "req-0001");
  assert.deepEqual([waiting.action, waiting.insteadOf, Object.hasOwn(waiting, "redispatchAfterMs")], ["close_keep_acceptance", "wait_or_redispatch", false]);
  const abandoned = { chain: await chainFiles(e.run), files: await listing(e.run) };
  assert.equal((await outcome(() => redispatch(e, "req-0001"))).code, "REDISPATCH_DEADLINE_RISK");
  assert.deepEqual({ chain: await chainFiles(e.run), files: await listing(e.run) }, abandoned, "nothing written, nothing chained");

  // An author still working (written just now): wait stays wait, with the deadline shown.
  const other = await deadlineRun(t);
  await other.setTimer(0, 60 * MINUTE);
  const working = await claim(other, "req-0001");
  await writeTranscript({ subagents: subagentsOf(other.run), firstUser: working.spawn.prompt, tools: await readAllParts(packetOf(other.run, "req-0001")), finalText: "", noFinal: true });
  await other.setTimer(0, 5 * MINUTE);
  const wait = (await harness.next(other.run.runDir)).actions.find((item: Json) => item.req === "req-0001");
  assert.deepEqual([wait.action, wait.deadline.atRisk, wait.deadline.source], ["wait", true, "timer"]);

  // Following close_keep_acceptance: the close while the call is in flight keeps its acceptance (D8 does not stop the run); the stop and the
  // exit retry_after_check keep it acceptable (stopGates' check at each later gate).
  const closed = await harness.closeRequest(e.run.runDir, { epoch: 1, req: "req-0001", reason: "close_keep_acceptance: 10 min left before the call's deadline (fixture)" });
  assert.deepEqual([closed.acceptanceLost.lost, closed.acceptanceLost.reasons, closed.acceptanceLost.call.status], [false, [], "sent"]);
  await e.setCall(0, "sent_after_stop", { extra: { resolution: { exit: "retry_after_check", at: iso(Date.now()) } } });
  await e.setTimer(0, 10 * MINUTE, { ended: "failed" });
  const after = await harness.next(e.run.runDir);
  assert.deepEqual([after.stopGates.stopped, after.actions.map((item: Json) => `${item.action} ${item.req}`)], [false, ["claim req-0002"]]);
});

test("M287 part A (H2): --accept-deadline-risk lets claim and redispatch go on at risk and records deadlineRisk { evaluatedAt, deadlineAt, source, remainingMs, budgetMs, accepted } in the claim file and the chain record; a later claim of the request does not inherit it; a blank reason is refused before anything is written", async t => {
  const e = await deadlineRun(t);
  await e.setTimer(0, 10 * MINUTE);
  const before = { chain: await chainFiles(e.run), files: await listing(e.run) };
  for (const blank of ["", "   "]) assert.equal((await outcome(() => blind.claim(e.run.runDir, { epoch: 1, req: "req-0001", acceptDeadlineRisk: blank }))).code, "INVALID_OPTION");
  assert.deepEqual({ chain: await chainFiles(e.run), files: await listing(e.run) }, before);
  const why = "the owner asked to try this stage once more (fixture)";
  const claimed = await claim(e, "req-0001", `  ${why} `);
  assert.deepEqual([claimed.claimed, claimed.deadline.atRisk, claimed.deadlineRisk.accepted, claimed.deadlineRisk.source, claimed.deadlineRisk.budgetMs, Object.keys(claimed.deadlineRisk)],
    [true, true, why, "timer", 23 * MINUTE, ["evaluatedAt", "deadlineAt", "source", "remainingMs", "budgetMs", "accepted"]]);
  assert.deepEqual((await readJson(path.join(e.run.runDir, "state", "req-0001", "dispatch.claim.json"))).deadlineRisk, claimed.deadlineRisk);
  const dispatched = await lastChained(e.run);
  assert.deepEqual([dispatched.to, dispatched.deadlineRisk], ["dispatched", claimed.deadlineRisk]);
  assert.ok(Object.hasOwn(dispatched.evidence, "state/req-0001/dispatch.claim.json"), "the claim file that records it is chain evidence");
  await harness.loadRun(e.run.runDir); // the chain with the new field loads

  const attempt = await apiErrorAuthor(e.run, "req-0001", claimed.spawn.prompt);
  await abandon(e, "req-0001", attempt);
  const again = await redispatch(e, "req-0001", "the stage's last chance before the boundary (fixture)");
  assert.deepEqual([again.redispatched, again.deadlineRisk.accepted], [true, "the stage's last chance before the boundary (fixture)"]);
  assert.deepEqual((await readJson(path.join(e.run.runDir, "state", "req-0001", "dispatch.claim-2.json"))).deadlineRisk, again.deadlineRisk);
  const recovery = await lastChained(e.run);
  assert.deepEqual([recovery.kind, recovery.action, recovery.deadlineRisk], ["recovery", "redispatch", again.deadlineRisk]);
  // A third claim with time enough (the timer extended) does not carry the earlier acceptance.
  const third = await apiErrorAuthor(e.run, "req-0001", claimed.spawn.prompt);
  await abandon(e, "req-0001", third);
  await e.setTimer(0, 80 * MINUTE);
  const fresh = await redispatch(e, "req-0001");
  assert.deepEqual([fresh.deadline.atRisk, Object.hasOwn(fresh, "deadlineRisk")], [false, false]);
  const claimFile = await readJson(path.join(e.run.runDir, "state", "req-0001", "dispatch.claim-3.json"));
  assert.deepEqual([Object.hasOwn(claimFile, "deadlineRisk"), claimFile.redispatchOf], [false, (await readJson(path.join(e.run.runDir, "state", "req-0001", "dispatch.claim-2.json"))).token]);
  assert.equal(Object.hasOwn(await lastChained(e.run), "deadlineRisk"), false);
});

test("M287 part A (H2): the run-14 req-0024 replay against the harness — a request whose first author ended with an API error and was abandoned, its engine call with 826,026 ms (13.8 min) left: redispatch refuses with REDISPATCH_DEADLINE_RISK and writes nothing, next gives close_keep_acceptance instead of wait_or_redispatch", async t => {
  const e = await deadlineRun(t);
  await e.setTimer(0, 76 * MINUTE + 14_000); // 11:29:56Z claim: 89.9 min left in run-14; here only the remaining time matters
  const claimed = await claim(e, "req-0001");
  const attempt = await apiErrorAuthor(e.run, "req-0001", claimed.spawn.prompt);
  await abandon(e, "req-0001", attempt);
  await e.setTimer(0, 826_026);
  const before = { chain: await chainFiles(e.run), files: await listing(e.run) };
  const refused = await outcome(() => redispatch(e, "req-0001"));
  assert.equal(refused.code, "REDISPATCH_DEADLINE_RISK", JSON.stringify(refused));
  assert.ok(refused.details.remainingMs <= 826_026 && refused.details.remainingMs > 826_026 - MINUTE, String(refused.details.remainingMs));
  assert.ok(refused.details.remainingMs < refused.details.budgetMs);
  assert.deepEqual({ chain: await chainFiles(e.run), files: await listing(e.run) }, before, "nothing written, nothing chained");
  const shown = (await harness.next(e.run.runDir)).actions.find((item: Json) => item.req === "req-0001");
  assert.deepEqual([shown.action, shown.insteadOf, shown.deadline.remainingMinutes <= 13.8, shown.deadline.atRisk], ["close_keep_acceptance", "wait_or_redispatch", true, true]);
  assert.match(shown.why, /^no transcript names the packet .*; 13\.\d min are left before its engine call's deadline /s);
});

test("M287 part A (H2): in a stopped run the stop's steps stay as they are — claim refuses with the stop first, next keeps wait_or_close (no close_keep_acceptance) and shows the deadline; a call not in flight shows none", async t => {
  const e = await deadlineRun(t);
  await e.setTimer(0, 60 * MINUTE);
  await claim(e, "req-0001");
  await e.setTimer(0, 5 * MINUTE);
  await e.setTimer(2, 5 * MINUTE);
  await e.setCall(1, "unknown"); // req-0002's call can take no answer any more: D8 (call_not_in_flight) stops the run
  const refused = await outcome(() => claim(e, "req-0003"));
  assert.equal(refused.code, "ACCEPTANCE_LOST", "the stop is refused first, before the deadline check");
  const next = await harness.next(e.run.runDir);
  assert.equal(next.actions[0].action, "acceptance_lost_stop");
  const rows = next.actions.slice(1).map((item: Json) => [item.action, item.req, item.deadline?.atRisk ?? null]).sort();
  assert.deepEqual(rows, [["close", "req-0002", null], ["close", "req-0003", true], ["wait_or_close", "req-0001", true]]);
});

test("M287 part A (H2): without a timer the deadline is meta.history's sent time plus the call deadline the run's preparation recorded (blind-prepare-record.json engineDeadline.callTimeoutMs); a record that names another run, or a timer that ended, gives none", async t => {
  const e = await deadlineRun(t, { instance: true });
  const record = path.join(e.target, ".lightweight-instance", "blind-prepare-record.json");
  await fs.mkdir(path.dirname(record), { recursive: true });
  await e.setCall(0, "sent", { sentAt: iso(Date.now() - 80 * MINUTE) });
  await fs.writeFile(record, JSON.stringify({ schemaVersion: "lightweight-blind-prepare-v1", target: e.target, blindRun: path.join(e.target, "another-run"), engineDeadline: { callTimeoutMs: 90 * MINUTE } }));
  assert.equal(await blind.requestDeadline(await blind.loadRun(e.run.runDir), "req-0001"), null, "a preparation record of another run is not this run's");
  await fs.writeFile(record, JSON.stringify({ schemaVersion: "lightweight-blind-prepare-v1", target: e.target, blindRun: e.run.runDir, engineDeadline: { callTimeoutMs: 90 * MINUTE } }));
  const deadline = await blind.requestDeadline(await blind.loadRun(e.run.runDir), "req-0001");
  assert.deepEqual([deadline.source, deadline.atRisk, deadline.remainingMs > 9 * MINUTE && deadline.remainingMs <= 10 * MINUTE], ["meta_history", true, true]);
  const refused = await outcome(() => claim(e, "req-0001"));
  assert.equal(refused.code, "CLAIM_DEADLINE_RISK");
  assert.match(refused.message, /\(its sent time and the prepared call deadline\)/);
  // The engine's timer, when there is one, is the source (it counts the extensions); one that ended means the call is not in flight.
  await e.setTimer(0, 50 * MINUTE);
  assert.deepEqual([(await blind.requestDeadline(await blind.loadRun(e.run.runDir), "req-0001")).source, (await claim(e, "req-0001")).deadline.source], ["timer", "timer"]);
  await e.setTimer(1, 5 * MINUTE, { ended: "deadline" });
  assert.equal(await blind.requestDeadline(await blind.loadRun(e.run.runDir), "req-0002"), null, "a timer that ended: no fallback either");
});

test("M287 part A (H2): blind.mjs claim and redispatch take --accept-deadline-risk TEXT (a value is required); a refusal prints its code on standard error and exits 1", async t => {
  const e = await deadlineRun(t);
  await e.setTimer(0, 10 * MINUTE);
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const cli = (...args: string[]) => spawnSync(process.execPath, [BLIND_CLI, ...args], { encoding: "utf8", env, windowsHide: true });
  const base = ["--run", e.run.runDir, "--epoch", "1", "--req", "req-0001"];
  const refused = cli("claim", ...base);
  assert.deepEqual([refused.status, JSON.parse(refused.stderr).code, JSON.parse(refused.stderr).details.steps.length], [1, "CLAIM_DEADLINE_RISK", 5]);
  const empty = cli("claim", ...base, "--accept-deadline-risk=");
  assert.deepEqual([empty.status, JSON.parse(empty.stderr).code], [1, "INVALID_OPTION"]);
  const accepted = cli("claim", ...base, "--accept-deadline-risk", "a reason given on the command line (fixture)");
  assert.equal(accepted.status, 0, accepted.stderr);
  assert.deepEqual([JSON.parse(accepted.stdout).claimed, JSON.parse(accepted.stdout).deadlineRisk.accepted], [true, "a reason given on the command line (fixture)"]);
  const claimed = JSON.parse(accepted.stdout);
  await abandon(e, "req-0001", await apiErrorAuthor(e.run, "req-0001", claimed.spawn.prompt));
  const again = cli("redispatch", ...base, "--reason", "a new author (fixture)");
  assert.deepEqual([again.status, JSON.parse(again.stderr).code], [1, "REDISPATCH_DEADLINE_RISK"]);
  const forced = cli("redispatch", ...base, "--reason", "a new author (fixture)", "--accept-deadline-risk", "once more (fixture)");
  assert.equal(forced.status, 0, forced.stderr);
  assert.equal(JSON.parse(forced.stdout).deadlineRisk.accepted, "once more (fixture)");
});

test("M287 part A review: when the budget is not less than the call's whole time limit (here a 10-min call deadline against the 23-min floor), a close by the standard order cannot help — next keeps claim and wait_or_redispatch with deadline.closeWouldNotHelp and says only --accept-deadline-risk dispatches, claim's refusal offers no close, and with a reason the claim goes on", async t => {
  const e = await deadlineRun(t);
  const tenMinutes = async (index: number, remainingMs: number) => {
    const now = Date.now();
    await fs.mkdir(path.dirname(e.timerFile(index)), { recursive: true });
    await fs.writeFile(e.timerFile(index), JSON.stringify({ schemaVersion: 1, callId: e.calls[index], startedAt: iso(now + remainingMs - 10 * MINUTE), deadlineAt: iso(now + remainingMs),
      timeoutMs: 10 * MINUTE, extensions: [], endedAt: null, ended: null }));
  };
  await tenMinutes(0, 9 * MINUTE);
  let shown = (await harness.next(e.run.runDir)).actions.find((item: Json) => item.req === "req-0001");
  assert.deepEqual([shown.action, shown.deadline.atRisk, shown.deadline.closeWouldNotHelp, shown.deadline.callTimeoutMs, shown.deadline.budgetMinutes], ["claim", true, true, 10 * MINUTE, 23]);
  assert.match(shown.why, /min are left before its engine call's deadline .*; closing would not help: a new call of the stage \(the standard close order's exit retry_after_check\) has the same 10-min time limit, not more than the 23-min budget, so it would be at risk from the moment it is sent: only claim --accept-deadline-risk "<why>" dispatches \(recorded\), and without it it refuses \(CLAIM_DEADLINE_RISK\)$/s);
  const refused = await outcome(() => claim(e, "req-0001"));
  assert.deepEqual([refused.code, refused.details.closeWouldNotHelp, refused.details.callTimeoutMs], ["CLAIM_DEADLINE_RISK", true, 10 * MINUTE]);
  assert.match(refused.message, /Nothing was written or chained\. No close is offered \(M287 part A review\): closing would not help: .* 10-min time limit, not more than the 23-min budget, .*\. To claim anyway, run claim again with --accept-deadline-risk "<why>"/s);
  assert.doesNotMatch(refused.message, /Close the request now/);
  // With a reason the claim goes on; its author ends without an answer and is abandoned: next keeps wait_or_redispatch (no close_keep_acceptance).
  const claimed = await claim(e, "req-0001", "the call deadline of this instance is shorter than any budget (fixture)");
  assert.equal(claimed.deadlineRisk.accepted, "the call deadline of this instance is shorter than any budget (fixture)");
  await abandon(e, "req-0001", await apiErrorAuthor(e.run, "req-0001", claimed.spawn.prompt));
  shown = (await harness.next(e.run.runDir)).actions.find((item: Json) => item.req === "req-0001");
  assert.deepEqual([shown.action, shown.deadline.closeWouldNotHelp], ["wait_or_redispatch", true]);
  assert.match(shown.why, /only redispatch --accept-deadline-risk "<why>" dispatches \(recorded\), and without it it refuses \(REDISPATCH_DEADLINE_RISK\)$/);
  // A 90-min call with the same time left: a new call would have time, so next recommends the close as before.
  await e.setTimer(0, 9 * MINUTE);
  shown = (await harness.next(e.run.runDir)).actions.find((item: Json) => item.req === "req-0001");
  assert.deepEqual([shown.action, shown.insteadOf, Object.hasOwn(shown.deadline, "closeWouldNotHelp")], ["close_keep_acceptance", "wait_or_redispatch", false]);
});
