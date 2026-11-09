// M11b attempt 3 preparation, review fixes chunk 2 (implementation-log "M11b 第 3 次尝试准备 复核修复", 第 2 批): three findings on the stop
// gates and the blindness checks (blindStopGates.test.ts, blindStopGatesReview.test.ts, blindNoInstructionFiles.test.ts):
//   - finding idx 3: the dispatch gate read only passed of the latest verify-instance, verify-probes and verify-author-selftest records, so a
//     record written by a harness before the attempt-3 checks (a verification run from an older checkout: passed, but no noInstructionFiles or
//     runStopGates) opened it. In a run with stopGates each such record must now show that check true, as the tool-offering checks of
//     programToolSelftest (M11b attempt 1) are required; a run without stopGates reads as before;
//   - finding idx 4: D7 stopped only on contamination, and D8's extension (A5) only on abandoned attempts; a published request whose chained
//     audit has a finding audit-final finds again for good (operator input that reached its author, ...) ran on to an audit-final that could no
//     longer pass. Now such a request stops the run under D8 (audit_findings_permanent); a finding that can still clear (engine_answer_missing:
//     the engine may save the answer after the audit) does not;
//   - finding idx 5 (a limit; decided 2026-10-01 by the coordinator under the owner's delegation: v3 is worded to give Grep and Glob the
//     directory's full path as their path): the v3 instruction names Glob and Grep, and audit rules v13 judge a Glob or Grep without
//     a path contamination whatever its pattern; one such call stops a run with stopGates (D7). Pinned here so that a change of either side is
//     seen together with the other.
// Only tightening: no audit judgement changes (audit rules stay v13). Offline; the engine's calls are fixture call directories; authors are
// scripted transcripts with synthetic text; no model is called.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { pathToFileURL } from "node:url";
import {
  BLIND_DIR, blindUrl, cleanAuthor, dropLastChainRecord, loadBlind, offlineRun, type OfflineRun, packetOf, readAllParts, subagentsOf, writeTranscript,
} from "./helpers/blindHarness.js";
import { tempDirectory } from "./helpers/taskFixture.js";

/* eslint-disable @typescript-eslint/no-explicit-any -- the harness is plain ESM; its results are JSON of many shapes */
type Json = any;
/* eslint-enable @typescript-eslint/no-explicit-any */
const { run: harness, audit: auditModule, common } = await loadBlind();
const gates = await import(blindUrl("run.mjs")) as unknown as {
  STOP_GATES: { contamination: boolean; acceptanceLost: boolean };
  STOP_GATE_DEPLOYMENT_CHECKS?: Record<string, readonly string[]>;
  permanentAuditFindings?: (audit: unknown) => string[];
  PERMANENT_AUDIT_FINDINGS?: readonly string[];
};
const STAGE = "data_intake_validation";
const at = (seconds: number) => new Date(Date.UTC(2026, 9, 1, 8, 0, 0) + seconds * 1000).toISOString();
const codes = (reasons: Json[]) => reasons.map((item: Json) => item.code);
const pairs = (actions: Json[]) => actions.map((item: Json) => [item.action, item.req ?? null]);

async function outcome(command: () => Promise<Json>): Promise<Json> {
  try { return { value: await command() }; } catch (error) { const { code, message, details } = error as Json; return { code, message, details }; }
}

/** A copy of the harness under test with each text of run.mjs replaced exactly once (a mutant, imported as the harness is; as blindStopGates.test.ts). */
async function harnessCopy(t: TestContext, name: string, edits: [string, string][]) {
  const copy = path.join(await tempDirectory(t), "r", "x", name);
  await fs.mkdir(copy, { recursive: true });
  for (const entry of await fs.readdir(BLIND_DIR)) if (/\.(mjs|txt)$/.test(entry)) await fs.copyFile(path.join(BLIND_DIR, entry), path.join(copy, entry));
  let source = await fs.readFile(path.join(copy, "run.mjs"), "utf8");
  for (const [from, to] of edits) {
    assert.equal(source.split(from).length, 2, `run.mjs has ${from} once`);
    source = source.replace(from, to);
  }
  await fs.writeFile(path.join(copy, "run.mjs"), source);
  return await import(pathToFileURL(path.join(copy, "run.mjs")).href) as typeof harness;
}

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

// ---- finding idx 3: the deployment records a run with stopGates reads -------------------------------------------------------------------

/**
 * A run that requires the deployment checks (as prepare makes one), with or without stopGates, its two requests taken in. Made with instruction v3,
 * the instruction of the attempt-3 runs whose records these tests compare (M11b attempt 4 preparation): a run made with v4, the default since then,
 * also needs selftestReadOnly in its verify-author-selftest record (owner decision R2), which blindInstructionV4.test.ts checks with the stop gates.
 */
async function deploymentRun(t: TestContext, stopGates: boolean) {
  const run = await offlineRun(t, ["The first request of the run (fixture).\nSecond line.\n", "The second request of the run (fixture).\nSecond line.\n"],
    { requireDeploymentChecks: true, instructionVersion: "lightweight-blind-instruction-v3", ...(stopGates ? { stopGates: gates.STOP_GATES } : {}) });
  await harness.beginEpoch(run.runDir, { label: "coordinator-1" });
  assert.equal((await harness.intake(run.runDir, { epoch: 1 })).queued.length, 2);
  await fs.mkdir(path.join(run.runDir, "deployment"), { recursive: true });
  return run;
}
/**
 * The checks each verification records, as the harness at 9b69a84 (before the attempt-3 checks) writes them for a run: passed, and no
 * runStopGates, noInstructionFiles (verify-instance, verify-probes, verify-author-selftest), and with them as this harness writes them.
 * Review fix chunk 3 (finding idx 8) added contextRecorded (verify-author-selftest, verify-probes) and verify-probes oneClaudeCodeVersion to
 * the checks a run with stopGates reads (STOP_GATE_DEPLOYMENT_CHECKS), so NEW_CHECKS has them and an old record lacks them as well; review fix chunk 4
 * (finding idx 10) added verify-first-call executionInterpreterInInstance, likewise.
 */
const OLD_CHECKS: Record<string, Record<string, boolean>> = {
  instance: { backendReady: true, relayModel: true, relayIdle: true, runCarriedCalls: true, runProgramToolSelftest: true, modelsOverrideUnchanged: true },
  "first-call": { modelId: true, channel: true, deadline: true },
  "author-selftest": { chainValid: true, offlineRun: true, freshSelftest: true, offlineSelftestPassed: true, sameInstruction: true, oneClaudeCodeVersion: true },
  probes: { enoughProbes: true, probePromptVerbatim: true, agentToolDispatch: true, consistent: true, positiveControl: true, canaryUntouched: true },
};
const NEW_CHECKS: Record<string, Record<string, boolean>> = {
  instance: { ...OLD_CHECKS.instance, runStopGates: true },
  "first-call": { ...OLD_CHECKS["first-call"], executionInterpreterInInstance: true },
  "author-selftest": { ...OLD_CHECKS["author-selftest"], noInstructionFiles: true, contextRecorded: true },
  probes: { ...OLD_CHECKS.probes, noInstructionFiles: true, contextRecorded: true, oneClaudeCodeVersion: true },
};
let stamp = 0;
/**
 * Writes a verification record of kind with passed true and these checks, later (by name) than every record written before; returns its name.
 * The self-test and probes records name the build (claudeCodeVersion "fixture"): since review fix chunk 3 (finding idx 8) a run with stopGates
 * needs its probes on the self-test's build, which a 9b69a84 probes record, naming none, is not; that case is in blindStopGatesReview3.test.ts.
 */
async function verification(run: OfflineRun, kind: string, checks: Record<string, boolean>): Promise<string> {
  stamp += 1;
  const name = `verify-${kind}-2026-10-01T08-00-00-${String(stamp).padStart(6, "0")}Z.json`;
  await fs.writeFile(path.join(run.runDir, "deployment", name), JSON.stringify({ schemaVersion: "lightweight-blind-verification-v1", kind, passed: true, checks,
    ...(kind === "author-selftest" || kind === "probes" ? { claudeCodeVersion: "fixture" } : {}) }));
  return name;
}
const claimIn = (h: typeof harness, run: OfflineRun, req: string) => h.claim(run.runDir, { epoch: 1, req, claudeCode: { version: "fixture" } });
/** The stop-gate checks a refusal of the dispatch gate names as not shown (the M11b attempt 3 sentence of its message). */
const missingIn = (message: string) => /not shown by ([^.]+)\./.exec(message)?.[1].split(", ") ?? [];

test("review chunk 2, finding idx 3: in a run with stopGates, a verify-instance record without runStopGates and verify-author-selftest and verify-probes records without noInstructionFiles (as a harness before the attempt-3 checks writes them, passed) do not open the dispatch gate — claim and redispatch refuse with DEPLOYMENT_UNVERIFIED naming the missing checks, nothing written; audit-final reads the same; each check is needed on its own; a run without stopGates reads the same records as before", async t => {
  // A run without stopGates: records without the attempt-3 checks pass as before, and deploymentChecks keeps its shape.
  const plain = await deploymentRun(t, false);
  for (const kind of harness.DEPLOYMENT_CHECKS) await verification(plain, kind, OLD_CHECKS[kind]);
  assert.equal((await claimIn(harness, plain, "req-0001")).claimed, true);
  assert.deepEqual(Object.values((await harness.auditFinal(plain.runDir, { write: false })).deploymentChecks).map((item: Json) => Object.keys(item).sort()),
    [["file", "passed"], ["file", "passed"], ["file", "passed"], ["file", "passed"]], "a run without stopGates: unchanged");

  const run = await deploymentRun(t, true);
  const names: Record<string, string> = {};
  for (const kind of harness.DEPLOYMENT_CHECKS) names[kind] = await verification(run, kind, OLD_CHECKS[kind]);
  const before = await listing(run);
  const refused = await outcome(() => claimIn(harness, run, "req-0001"));
  assert.equal(refused.code, "DEPLOYMENT_UNVERIFIED", JSON.stringify(refused));
  assert.deepEqual(missingIn(refused.message), ["verify-instance runStopGates", "verify-first-call executionInterpreterInInstance", "verify-author-selftest noInstructionFiles", "verify-author-selftest contextRecorded",
    "verify-probes noInstructionFiles", "verify-probes contextRecorded", "verify-probes oneClaudeCodeVersion"], refused.message);
  assert.match(refused.message, /A run with stopGates \(M11b attempt 3\) needs /);
  assert.deepEqual(await listing(run), before, "nothing written");
  const checks = (await harness.auditFinal(run.runDir, { write: false })).deploymentChecks;
  assert.deepEqual(checks, {
    instance: { file: names.instance, passed: false, stopGateChecks: { runStopGates: false } },
    "first-call": { file: names["first-call"], passed: false, stopGateChecks: { executionInterpreterInInstance: false } },
    "author-selftest": { file: names["author-selftest"], passed: false, stopGateChecks: { noInstructionFiles: false, contextRecorded: false }, instructionFileRecords: [] },
    probes: { file: names.probes, passed: false, stopGateChecks: { noInstructionFiles: false, contextRecorded: false, oneClaudeCodeVersion: false }, instructionFileRecords: [],
      claudeCodeVersion: { probes: "fixture", selfTest: "fixture", same: true } },
  }, "audit-final's deploymentChecks agree with the gate");

  // Records that show the checks open it; then a later record of one kind without its checks (or with one false) shuts it again, alone.
  for (const kind of ["instance", "first-call", "author-selftest", "probes"]) await verification(run, kind, NEW_CHECKS[kind]);
  assert.equal((await claimIn(harness, run, "req-0001")).claimed, true, "every record shows its check");
  const alone: [string, Record<string, boolean>, string[]][] = [
    ["instance", OLD_CHECKS.instance, ["verify-instance runStopGates"]],
    ["first-call", OLD_CHECKS["first-call"], ["verify-first-call executionInterpreterInInstance"]],
    ["author-selftest", OLD_CHECKS["author-selftest"], ["verify-author-selftest noInstructionFiles", "verify-author-selftest contextRecorded"]],
    ["probes", OLD_CHECKS.probes, ["verify-probes noInstructionFiles", "verify-probes contextRecorded", "verify-probes oneClaudeCodeVersion"]],
    ["probes", { ...NEW_CHECKS.probes, noInstructionFiles: false }, ["verify-probes noInstructionFiles"]],
  ];
  for (const [kind, shape, named] of alone) {
    await verification(run, kind, shape);
    const again = await outcome(() => claimIn(harness, run, "req-0002"));
    assert.deepEqual([again.code, missingIn(again.message ?? "")], ["DEPLOYMENT_UNVERIFIED", named], `${kind}: ${again.message}`);
    await verification(run, kind, NEW_CHECKS[kind]);
  }
  // redispatch passes the same gate.
  await verification(run, "instance", OLD_CHECKS.instance);
  const redispatched = await outcome(() => harness.redispatch(run.runDir, { epoch: 1, req: "req-0001", reason: "its author never started (fixture)", claudeCode: { version: "fixture" } }));
  assert.deepEqual([redispatched.code, missingIn(redispatched.message ?? "")], ["DEPLOYMENT_UNVERIFIED", ["verify-instance runStopGates"]]);
  await verification(run, "instance", NEW_CHECKS.instance);
  assert.equal((await claimIn(harness, run, "req-0002")).claimed, true);
});

test("review chunk 2, finding idx 3, mutation: a copy of the harness that reads a run with stopGates as one without them opens the gate on the old records", async t => {
  const run = await deploymentRun(t, true);
  for (const kind of harness.DEPLOYMENT_CHECKS) await verification(run, kind, OLD_CHECKS[kind]);
  assert.equal((await outcome(() => claimIn(harness, run, "req-0001"))).code, "DEPLOYMENT_UNVERIFIED");
  const mutant = await harnessCopy(t, "no-stop-gate-checks", [["const required = run.config.stopGates ? STOP_GATE_DEPLOYMENT_CHECKS[kind] ?? [] : [];", "const required = [];"]]);
  assert.equal((await claimIn(mutant, run, "req-0001")).claimed, true, "the mutant is caught: it dispatches on records without the attempt-3 checks");
});

// ---- finding idx 4: a published request whose audit has findings audit-final keeps ---------------------------------------------------

/** An offline run with one fixture engine call per request (as blindStopGatesReview.test.ts), all three requests taken in; with stopGates unless plain. */
async function gatedRun(t: TestContext, { plain = false }: { plain?: boolean } = {}) {
  const requests = ["The stage's first request (fixture).\nSecond line.\n", "The stage asked again (fixture).\nSecond line.\n", "The next stage's request (fixture).\nSecond line.\n"];
  const tasks = await tempDirectory(t);
  const taskId = `lw-${randomUUID()}`;
  const calls = requests.map(() => `call-${randomUUID()}`);
  const callDir = (index: number) => path.join(tasks, taskId, "calls", calls[index]);
  for (const [index, text] of requests.entries()) {
    await fs.mkdir(callDir(index), { recursive: true });
    await fs.writeFile(path.join(callDir(index), "request.md"), text);
    await fs.writeFile(path.join(callDir(index), "inputs.json"), "{}");
    await fs.writeFile(path.join(callDir(index), "meta.json"), JSON.stringify({ callId: calls[index], stageId: STAGE, channel: "api", status: "sent", model: { id: "blind-relay/claude-opus-5-5-plan" },
      preparedAt: at(index * 100), history: [{ status: "prepared", at: at(index * 100) }, { status: "sent", at: at(index * 100) }] }));
  }
  const run = await offlineRun(t, requests, { tasksRoot: tasks, ...(plain ? {} : { stopGates: gates.STOP_GATES }) });
  await harness.beginEpoch(run.runDir, { label: "coordinator-1" });
  assert.equal((await harness.intake(run.runDir, { epoch: 1 })).queued.length, 3);
  return { run, callDir };
}
type Gated = Awaited<ReturnType<typeof gatedRun>>;
const claim = (e: Gated, req: string) => harness.claim(e.run.runDir, { epoch: 1, req });
/** req-0001 and req-0002 claimed, req-0001's author written with extra (a clean thorough author otherwise), published and audited. */
async function publishedFirst(e: Gated, extra: Record<string, unknown>) {
  const one = await claim(e, "req-0001");
  assert.equal((await claim(e, "req-0002")).claimed, true);
  await cleanAuthor(e.run, "req-0001", one.spawn.prompt, "The answer of the first request (fixture).\n", extra);
  assert.equal((await harness.publish(e.run.runDir, { epoch: 1, req: "req-0001" })).published, true);
  return harness.audit(e.run.runDir, { epoch: 1, req: "req-0001" });
}
/** Operator input that reached a published author: a user message after its first assistant message (synthetic), or an isMeta text that is no Claude Code notice. */
const SIDE_NOTE = { laterUser: ["Operator side note (fixture): keep it short."] };
const META_NOTE = { metaBeforeFinal: ["A note sent from another session (fixture)."] };

test("review chunk 2, finding idx 4: a published request whose audit has a finding audit-final finds again for good — operator input that reached its author (later_user_messages, meta_user_messages) — stops a run with stopGates under D8 (audit_findings_permanent): claim and redispatch refuse with ACCEPTANCE_LOST (nothing written), next gives acceptance_lost_stop, status reports it; audit-final agrees (noFindings); a run without stopGates claims on as before", async t => {
  for (const [what, extra, expected] of [["a later user message", SIDE_NOTE, "later_user_messages"], ["an isMeta text that is no Claude Code notice", META_NOTE, "meta_user_messages"]] as const) {
    const e = await gatedRun(t);
    const audited = await publishedFirst(e, extra);
    assert.deepEqual([audited.verdict.contaminated, [...audited.findingCodes].sort()], [false, [expected, "engine_answer_missing"].sort()], `${what}: ${JSON.stringify(audited.findingCodes)}`);
    const next = await harness.next(e.run.runDir);
    assert.equal(next.actions[0].action, "acceptance_lost_stop", `${what}: ${JSON.stringify(next.actions)}`);
    assert.deepEqual(next.actions[0].requests.map((item: Json) => [item.label, item.closed, codes(item.reasons), item.reasons[0].findings]), [["req-0001", false, ["audit_findings_permanent"], [expected]]]);
    assert.match(next.actions[0].why, /req-0001 \(audit_findings_permanent\) can never be accepted: its audit has findings that audit-final finds again for good/);
    assert.deepEqual(pairs(next.actions).slice(1), [["wait_or_close", "req-0002"], ["close", "req-0003"]]);
    assert.deepEqual((await harness.status(e.run.runDir)).stopGates.acceptanceLost, { enforced: true, stopped: true, requests: [{ label: "req-0001", closed: false, reasons: ["audit_findings_permanent"] }] });
    const before = await listing(e.run);
    const claimed = await outcome(() => claim(e, "req-0003"));
    assert.equal(claimed.code, "ACCEPTANCE_LOST", `${what}: ${JSON.stringify(claimed)}`);
    assert.match(claimed.message, /^claim refused: this run is stopped by rule D8 .*Nothing was written or chained\./);
    const redispatched = await outcome(() => harness.redispatch(e.run.runDir, { epoch: 1, req: "req-0002", reason: "its author never started (fixture)" }));
    assert.equal(redispatched.code, "ACCEPTANCE_LOST");
    assert.deepEqual(await listing(e.run), before, "nothing written");
    const final = await harness.auditFinal(e.run.runDir, { write: false });
    assert.deepEqual([final.conditions.noFindings, final.passed, final.passedExceptClosed, final.perRequest[0].findingCodes.includes(expected)], [false, false, false, true], `${what}: audit-final agrees`);
  }
  // A run without stopGates: the same author, and the run claims on (its audit-final fails as before).
  const plain = await gatedRun(t, { plain: true });
  await publishedFirst(plain, SIDE_NOTE);
  assert.equal((await claim(plain, "req-0003")).claimed, true);
  assert.equal((await harness.next(plain.run.runDir)).stopGates, undefined);
});

test("review chunk 2, finding idx 4: a finding that can still clear does not stop the run — a clean author's audit has only engine_answer_missing (the fixture engine saved no answer yet), the run claims on, and audit-final no longer lists it once the engine saves the published answer; an audit interrupted before its chain record stops the run as the chained audit will (chained: false)", async t => {
  const e = await gatedRun(t);
  const audited = await publishedFirst(e, {});
  assert.deepEqual([audited.verdict.contaminated, audited.findingCodes], [false, ["engine_answer_missing"]]);
  const next = await harness.next(e.run.runDir);
  assert.deepEqual([next.stopGates.stopped, pairs(next.actions)], [false, [["wait_or_redispatch", "req-0002"], ["claim", "req-0003"]]], JSON.stringify(next.actions));
  // The engine saves the answer after the audit (for example a relay slower than the audit): audit-final then has no finding for req-0001.
  const answer = await fs.readFile(path.join(e.run.runDir, "state", "req-0001", "answer.txt"));
  await fs.writeFile(path.join(e.callDir(0), "answer.txt"), answer);
  assert.deepEqual((await harness.auditFinal(e.run.runDir, { write: false })).perRequest[0].findingCodes, [], "engine_answer_missing cleared");
  assert.equal((await claim(e, "req-0003")).claimed, true);

  // An audit interrupted after audit.json and before its chain record: the audit command chains it unchanged, so the gate reads it now.
  const cut = await gatedRun(t);
  await publishedFirst(cut, SIDE_NOTE);
  await dropLastChainRecord(cut.run.runDir);
  assert.deepEqual((await harness.status(cut.run.runDir)).requests.map((item: Json) => item.state), ["published", "dispatched", "queued"]);
  const refused = await outcome(() => claim(cut, "req-0003"));
  assert.equal(refused.code, "ACCEPTANCE_LOST", JSON.stringify(refused));
  assert.deepEqual(refused.details.acceptanceLost.requests.map((item: Json) => [item.label, item.reasons[0].code, item.reasons[0].chained]), [["req-0001", "audit_findings_permanent", false]]);
  assert.equal((await harness.audit(cut.run.runDir, { epoch: 1, req: "req-0001" })).completedInterruptedAudit, true);
  assert.equal((await outcome(() => claim(cut, "req-0003"))).code, "ACCEPTANCE_LOST", "still stopped once chained");
});

test("review chunk 2, finding idx 4: permanentAuditFindings (pure) takes from an audit computed by the current rules the listed codes and every abandoned_attempt_* code, and nothing from an audit of other rules or a finding that can still clear; every listed code is one the per-request audit emits", async () => {
  const permanent = gates.permanentAuditFindings;
  assert.equal(typeof permanent, "function", "run.mjs exports permanentAuditFindings");
  const rules = auditModule.AUDIT_RULES_VERSION;
  const of = (findingCodes: string[], auditRulesVersion = rules) => permanent!({ auditRulesVersion, findingCodes });
  assert.deepEqual(of(["engine_answer_missing", "relay_response_differs", "prompt_sha_inconsistent", "relay_record_missing", "model_identity", "instruction_version", "author_copy_changed"]), []);
  assert.deepEqual(of(["engine_answer_missing", "later_user_messages", "meta_user_messages", "later_user_messages"]), ["later_user_messages", "meta_user_messages"]);
  assert.deepEqual(of(["abandoned_attempt_operator_input", "abandoned_attempt_original_missing"]), ["abandoned_attempt_operator_input", "abandoned_attempt_original_missing"]);
  assert.deepEqual(of(["author_transcript_rewritten", "author_answer_changed_after_publication", "spawn_prompt_differs", "author_background"]),
    ["author_transcript_rewritten", "author_answer_changed_after_publication", "spawn_prompt_differs", "author_background"]);
  assert.deepEqual(of(["later_user_messages"], "lightweight-blind-audit-rules-v12"), [], "an audit of other rules: audit-final recomputes it");
  assert.deepEqual([permanent!(null), permanent!({ auditRulesVersion: rules })], [[], []]);
  assert.equal(gates.PERMANENT_AUDIT_FINDINGS?.includes("engine_answer_missing"), false);
  // No typo: each listed code is a finding(...) of auditRequest or a code of publishedAnswerAgreement (a misspelt code would never match).
  // Review fix chunk 5 (finding idx 13) listed engine_answer_differs, which auditRequest gives as the first branch of a conditional
  // (finding(... ? "engine_answer_differs" : "engine_answer_missing", ...)), so that form is accepted too.
  const source = await fs.readFile(path.join(BLIND_DIR, "run.mjs"), "utf8");
  for (const code of gates.PERMANENT_AUDIT_FINDINGS ?? [])
    assert.ok(source.includes(`finding("${code}"`) || source.includes(`code: "${code}"`) || source.includes(`? "${code}" : "engine_answer_missing"`), code);
});

test("review chunk 2, finding idx 4, mutations: a copy of the harness without the permanent findings claims past the side note; one that counts engine_answer_missing as permanent stops a clean run", async t => {
  const e = await gatedRun(t);
  await publishedFirst(e, SIDE_NOTE);
  // (M287 part A, H4: the call passes the run's rules lineage, which is null for a run without a harness pin.)
  const noPermanent = await harnessCopy(t, "no-permanent-findings", [["const permanent = value ? permanentAuditFindings(value, lineage) : [];", "const permanent = [];"]]);
  assert.equal((await noPermanent.claim(e.run.runDir, { epoch: 1, req: "req-0003" })).claimed, true, "the mutant is caught: it claims past a published author that took operator input");
  const clean = await gatedRun(t);
  await publishedFirst(clean, {});
  const tooMany = await harnessCopy(t, "engine-answer-permanent", [["\"later_user_messages\", \"meta_user_messages\",", "\"engine_answer_missing\", \"later_user_messages\", \"meta_user_messages\","]]);
  assert.equal((await outcome(() => tooMany.claim(clean.run.runDir, { epoch: 1, req: "req-0003" }))).code, "ACCEPTANCE_LOST", "the mutant is caught: it stops a run whose finding can still clear");
  assert.equal((await claim(clean, "req-0003")).claimed, true);
});

// ---- finding idx 5: v3's Glob against audit rules v13 (pinned; v3 worded on 2026-10-01 to name the path) ---------------------------------

test("review chunk 2, finding idx 5 (pinned limit): v3 names Glob and Grep, and audit rules v13 judge a Glob or Grep without a path contamination whatever its pattern — a Glob of the packet's parts by an absolute pattern and no path stops a run with stopGates (D7); the same call with the packet as its path is clean and the run claims on", async t => {
  const v3 = await common.loadInstruction("lightweight-blind-instruction-v3");
  assert.match(v3.text.toString("utf8"), / with the file-reading tools \(Read with the full path of a file, Grep and Glob with the full path of this directory as their path\), not with a shell, not even to list or show them\./, "the sentence this limit is about");
  for (const withPath of [false, true]) {
    const e = await gatedRun(t);
    const one = await claim(e, "req-0001");
    const packet = packetOf(e.run, "req-0001");
    const parts = (await fs.readdir(path.join(packet, "parts"))).sort().map(name => path.join(packet, "parts", name));
    const glob = { name: "Glob", input: { pattern: path.join(packet, "parts", "*.txt"), ...(withPath ? { path: packet } : {}) }, result: parts.join("\n") };
    const verdict = auditModule.classifyToolUse(glob, packet);
    assert.deepEqual(verdict, withPath ? { clean: true } : { clean: false, reason: "Glob without a path searches the working directory, outside the packet" });
    const grep = auditModule.classifyToolUse({ name: "Grep", input: { pattern: "Stage", glob: path.join(packet, "parts", "*.txt"), ...(withPath ? { path: packet } : {}) } }, packet);
    assert.equal(grep.clean, withPath, "Grep likewise");
    await writeTranscript({ subagents: subagentsOf(e.run), firstUser: one.spawn.prompt, tools: [glob, ...await readAllParts(packet)], finalText: "The answer after listing the parts with Glob (fixture).\n" });
    await harness.publish(e.run.runDir, { epoch: 1, req: "req-0001" });
    const audited = await harness.audit(e.run.runDir, { epoch: 1, req: "req-0001" });
    assert.equal(audited.verdict.contaminated, !withPath, JSON.stringify(audited.contamination));
    const claimed = await outcome(() => claim(e, "req-0002"));
    if (withPath) assert.equal(claimed.value?.claimed, true, JSON.stringify(claimed));
    else assert.equal(claimed.code, "CONTAMINATION_STOP", JSON.stringify(claimed));
  }
});
