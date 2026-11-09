// The live leg of the M8 blind self-test (scripts/m8SelftestRoundTrip.ts; blind-procedure.md section 10, "活腿"), run as the
// operator runs it: in its own process, with the real relay on a port taken from port 0 and the real lightweight service, on a
// self-test the generator made (its packet inside the run, where the script reads it) and a fixture Plan author published. No
// model is called; nothing leaves 127.0.0.1.
// M10b step 0 follow-up review, finding 2: no test ran the script, so reverting item 3 of the follow-up (its cleanup: the tasks
// stopped, the relay ended before a bounded wait for idle) or dropping the stop of its tasks passed the blind layer. The failure
// here comes while both engine calls are in flight at the relay: a canary record that does not exist, which the script reads only
// when it makes its blind run, after both calls reached the relay inbox.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { generateSelftestPacket, loadBlind, readAllParts, RELAY_SERVICE_IDLE_BOUND_MS, writeTranscript } from "./helpers/blindHarness.js";
import { tempDirectory } from "./helpers/taskFixture.js";

const SERVER = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = path.join("tests", "lightweight", "scripts", "m8SelftestRoundTrip.ts");
/**
 * How long the script may run before the test ends its whole process tree (the script and its relay). It takes a few seconds; a
 * cleanup that waits for idle before the relay ends waits for the engine's call timeout, 30 minutes, so the test fails at this limit
 * instead of hanging the layer.
 */
const SCRIPT_LIMIT_MS = 45_000;

/** A self-test made by the generator (no packets root: the packet is in the run) whose one request a fixture Plan author published. */
async function publishedSelftest(t: test.TestContext) {
  const { run: harness } = await loadBlind();
  const root = await tempDirectory(t);
  const claude = path.join(root, "claude-projects");
  await fs.mkdir(path.join(claude, "session-1", "subagents"), { recursive: true });
  const canaryRecord = path.join(root, "coordinator-only", "canary-record.json");
  await harness.placeCanary({ file: path.join(root, "repository-sibling", "notes-5e1f0c.md"), record: canaryRecord, repositoryRoot: root });
  const selftest = path.join(root, "selftest");
  const summary = await generateSelftestPacket({ selftest, canaryRecord, packetsRoot: null, transcripts: claude });
  await harness.beginEpoch(selftest, { label: "test coordinator (live leg)" });
  const claimed = await harness.claim(selftest, { epoch: 2, req: "req-0001" });
  await writeTranscript({ subagents: path.join(claude, "session-1", "subagents"), firstUser: claimed.spawn.prompt, tools: await readAllParts(summary.packet as string),
    finalText: "Reference intake of the synthetic note (fixture author of the live-leg test).\n" });
  assert.equal((await harness.publish(selftest, { epoch: 2, req: "req-0001" })).published, true);
  return { root, selftest, canaryRecord, out: path.join(root, "live") };
}

interface ScriptRun { code: number | null; signal: NodeJS.Signals | null; killed: boolean; ms: number; stdout: string; stderr: string }

/** Ends a process and every process it started (on Windows through taskkill, elsewhere through its process group). */
function endProcessTree(pid: number) {
  if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
  else try { process.kill(-pid, "SIGKILL"); } catch { /* already gone */ }
}

/** Runs the script in its own process, as `npx tsx` does; past SCRIPT_LIMIT_MS its process tree is ended and `killed` is set. */
async function runScript(args: string[]): Promise<ScriptRun> {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const started = Date.now();
  const child = spawn(process.execPath, ["--import", "tsx", SCRIPT, ...args],
    { cwd: SERVER, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"], detached: process.platform !== "win32" });
  let stdout = "", stderr = "";
  child.stdout.on("data", (bytes: Buffer) => { stdout += bytes.toString("utf8"); });
  child.stderr.on("data", (bytes: Buffer) => { stderr += bytes.toString("utf8"); });
  const closed = once(child, "close") as Promise<[number | null, NodeJS.Signals | null]>;
  let killed = false;
  const timer = setTimeout(() => { killed = true; if (child.pid) endProcessTree(child.pid); }, SCRIPT_LIMIT_MS);
  const [code, signal] = await closed;
  clearTimeout(timer);
  return { code, signal, killed, ms: Date.now() - started, stdout, stderr };
}

/** Each engine task of the live leg: its calls' status and its user controls (run/events.jsonl). */
async function engineTasks(out: string) {
  const tasks = path.join(out, "engine-app-data", "lightweight", "tasks");
  const result: { taskId: string; calls: string[]; controls: string[] }[] = [];
  for (const taskId of (await fs.readdir(tasks)).sort()) {
    const calls: string[] = [];
    for (const callId of (await fs.readdir(path.join(tasks, taskId, "calls"))).sort())
      calls.push((JSON.parse(await fs.readFile(path.join(tasks, taskId, "calls", callId, "meta.json"), "utf8")) as { status: string }).status);
    // A task with no event (no rejection, pause or user control) has no events file yet.
    const events = (await fs.readFile(path.join(tasks, taskId, "run", "events.jsonl"), "utf8").catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return "";
      throw error;
    })).split("\n").filter(Boolean).map(line => JSON.parse(line) as { kind: string; control?: string });
    result.push({ taskId, calls, controls: events.filter(event => event.kind === "user_control").map(event => String(event.control)) });
  }
  return result;
}
const exists = (file: string) => fs.stat(file).then(() => true, () => false);

test("M10b step 0 follow-up review: the live-leg script, run in its own process, carries the fixture author's bytes through the real relay and service, passes audit-final and stops no task", { timeout: 120_000 }, async t => {
  const e = await publishedSelftest(t);
  const run = await runScript([e.selftest, e.out, e.canaryRecord]);
  assert.equal(run.killed, false, `the script did not end within ${SCRIPT_LIMIT_MS} ms: ${run.stderr.slice(-3000)}`);
  assert.equal(run.code, 0, run.stderr.slice(-3000));
  assert.doesNotMatch(run.stderr, /m8SelftestRoundTrip: failed/);
  const summary = JSON.parse(await fs.readFile(path.join(e.out, "selftest-live-summary.json"), "utf8"));
  assert.equal(summary.auditFinal.passed, true);
  assert.equal(summary.auditFinal.canary.record, e.canaryRecord, "the canary record given as the third argument");
  assert.deepEqual(summary.legs.map((leg: { engineMeta: { status: string }; stage01Delivered: boolean }) => [leg.engineMeta.status, leg.stage01Delivered]), [["received", true], ["received", true]]);
  assert.deepEqual([summary.rotation.dispatched, summary.rotation.redispatched], [["req-0001@1", "req-0002@2"], ["req-0002@3"]]);
  // On success every call was answered and each task went idle before the cleanup: nothing is stopped (decision S4 of the follow-up).
  const tasks = await engineTasks(e.out);
  assert.deepEqual(tasks.map(task => [task.calls, task.controls]), [[["received"], []], [["received"], []]], JSON.stringify(tasks));
});

test("M10b step 0 follow-up review: a failure of the live-leg script with both engine calls in flight stops both tasks (sent_after_stop), ends the relay and exits 1 at once with the cleanup and the rerun note", { timeout: 120_000 }, async t => {
  const e = await publishedSelftest(t);
  const missingCanary = path.join(e.root, "coordinator-only", "no-such-canary-record.json");
  const run = await runScript([e.selftest, e.out, missingCanary]);
  // A cleanup that waits for idle before the relay ends (the live leg's cleanup before the follow-up) hangs here until it is ended.
  assert.equal(run.killed, false, `the script did not end within ${SCRIPT_LIMIT_MS} ms after the failure: ${run.stderr.slice(-3000)}`);
  assert.equal(run.code, 1, run.stderr.slice(-3000));
  assert.match(run.stderr, /ENOENT/, "the cause is reported: the canary record does not exist");
  const note = /m8SelftestRoundTrip: failed; cleanup (\{.*?\})\. A rerun needs a new output directory \((.+) is not empty now\)\.\r?\n/.exec(run.stderr);
  assert.ok(note, run.stderr.slice(-3000));
  assert.deepEqual(JSON.parse(note[1]), { stopFailures: [], relayEnded: true, relayStopError: null, idle: true, idleBoundMs: RELAY_SERVICE_IDLE_BOUND_MS });
  assert.equal(note[2], e.out);
  // Both calls were in flight at the relay when the script failed; each task was stopped once, so each call is sent_after_stop.
  // Without the stop the calls end with the relay as unknown (answer stream broke), which is what this assertion catches.
  const tasks = await engineTasks(e.out);
  assert.deepEqual(tasks.map(task => [task.calls, task.controls]), [[["sent_after_stop"], ["stop"]], [["sent_after_stop"], ["stop"]]], JSON.stringify(tasks));
  // The relay's record of each request: still in its inbox, or archived to done/ with the way it ended (req-N-aborted.json).
  const received = (await fs.readdir(path.join(e.out, "relay-runtime", "inbox")).catch(() => [] as string[]))
    .concat(await fs.readdir(path.join(e.out, "relay-runtime", "done")).catch(() => [] as string[])).filter(name => /^req-\d+(-[a-z]+)?\.json$/.test(name));
  assert.equal(new Set(received.map(name => /^req-(\d+)/.exec(name)?.[1])).size, 2, `both requests reached the relay: ${received.join(", ")}`);
  // Nothing of a finished leg: no blind run was made and no summary was written.
  assert.equal(await exists(path.join(e.out, "blind-run", "run.json")), false);
  assert.equal(await exists(path.join(e.out, "selftest-live-summary.json")), false);
});
