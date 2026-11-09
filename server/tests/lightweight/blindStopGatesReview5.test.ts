// M11b attempt 3 preparation, review fixes chunk 5 (implementation-log "M11b 第 3 次尝试准备 复核修复", 第 5 批): two findings on the
// deployment of run-05 and run-06 (blind-procedure.md sections 4, 12 and 16):
//   - finding idx 12: run-02's packets root E:\qa\879cb561 (carry-source evidence) was listed in each segment's step 1 together with the
//     repository .venv and without --expect, as "this segment's new baseline": a change to it between attempts (or between run-05's step 14
//     and run-06's step 1) could never be reported. Each segment now lists it alone, pinned by its known value a9d8e235 (attempts 1 and 2),
//     and compares it in step 14; the env list keeps only the repository .venv;
//   - finding idx 13: a chained audit with a finding that is not contamination dooms audit-final (noFindings) without stopping the run, and
//     the procedure said nothing of an audit that is not clean. D8 now also counts engine_answer_differs and engine_finish_reason_differs
//     (the engine never replaces a saved answer and writes its receipt once: calls.ts saveAnswer) and a published request whose engine call
//     can take no answer any more and saved none (call_answer_never_saved); section 16 step 12 says what the coordinator does with the rest
//     (record, brief the owner, audit-final decides). A finding that can still clear (engine_answer_missing) still does not stop the run.
// Only tightening: no audit judgement changes (audit rules stay v13). Offline; the engine's calls are fixture call directories; authors are
// scripted transcripts with synthetic text; no model is called.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { pathToFileURL } from "node:url";
import { BLIND_DIR, blindUrl, cleanAuthor, loadBlind, offlineRun, type OfflineRun, PREPARE_CLI } from "./helpers/blindHarness.js";
import { tempDirectory } from "./helpers/taskFixture.js";

/* eslint-disable @typescript-eslint/no-explicit-any -- the harness is plain ESM; its results are JSON of many shapes */
type Json = any;
/* eslint-enable @typescript-eslint/no-explicit-any */
const { run: harness } = await loadBlind();
const gates = await import(blindUrl("run.mjs")) as unknown as {
  STOP_GATES: { contamination: boolean; acceptanceLost: boolean };
  PERMANENT_AUDIT_FINDINGS?: readonly string[];
  permanentAuditFindings?: (audit: unknown) => string[];
  publishedCallLoss?: (call: unknown) => Json[];
  openCallLoss: (call: unknown) => Json[];
};
const { AUDIT_RULES_VERSION } = await import(blindUrl("audit.mjs")) as unknown as { AUDIT_RULES_VERSION: string };
/** The procedure of the harness under test (its repository's docs/lightweight/blind-procedure.md, as common.mjs REPOSITORY names it). */
const PROCEDURE = path.join(BLIND_DIR, "..", "..", "..", "docs", "lightweight", "blind-procedure.md");
const STAGE = "data_intake_validation";
const at = (seconds: number) => new Date(Date.UTC(2026, 9, 1, 9, 0, 0) + seconds * 1000).toISOString();
const codes = (reasons: Json[]) => reasons.map((item: Json) => item.code);
const pairs = (actions: Json[]) => actions.map((item: Json) => [item.action, item.req ?? null]);

async function outcome(command: () => Promise<Json>): Promise<Json> {
  try { return { value: await command() }; } catch (error) { const { code, message, details } = error as Json; return { code, message, details }; }
}

/** A copy of the harness under test with each text of run.mjs replaced exactly once (a mutant, imported as the harness is; as blindStopGatesReview2.test.ts). */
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

// ---- finding idx 13: what D8 counts for a published request -------------------------------------------------------------------------

/** An offline run with one fixture engine call per request (as blindStopGatesReview.test.ts), all three requests taken in; with stopGates unless plain. */
async function gatedRun(t: TestContext, { plain = false }: { plain?: boolean } = {}) {
  const requests = ["The stage's first request (fixture).\nSecond line.\n", "The stage asked again (fixture).\nSecond line.\n", "The next stage's request (fixture).\nSecond line.\n"];
  const tasks = await tempDirectory(t);
  const taskId = `lw-${randomUUID()}`;
  const calls = requests.map(() => `call-${randomUUID()}`);
  const callDir = (index: number) => path.join(tasks, taskId, "calls", calls[index]);
  const setCall = async (index: number, status: string, extra: Record<string, unknown> = {}) => {
    await fs.writeFile(path.join(callDir(index), "meta.json"), JSON.stringify({ callId: calls[index], stageId: STAGE, channel: "api", status, model: { id: "blind-relay/claude-opus-5-5-plan" },
      preparedAt: at(index * 100), history: [{ status: "prepared", at: at(index * 100) }, { status: "sent", at: at(index * 100) }, ...(status === "sent" ? [] : [{ status, at: at(index * 100 + 50) }])], ...extra }));
  };
  for (const [index, text] of requests.entries()) {
    await fs.mkdir(callDir(index), { recursive: true });
    await fs.writeFile(path.join(callDir(index), "request.md"), text);
    await fs.writeFile(path.join(callDir(index), "inputs.json"), "{}");
    await setCall(index, "sent");
  }
  const run = await offlineRun(t, requests, { tasksRoot: tasks, ...(plain ? {} : { stopGates: gates.STOP_GATES }) });
  await harness.beginEpoch(run.runDir, { label: "coordinator-1" });
  assert.equal((await harness.intake(run.runDir, { epoch: 1 })).queued.length, 3);
  return { run, callDir, setCall };
}
type Gated = Awaited<ReturnType<typeof gatedRun>>;
const claim = (e: Gated, req: string) => harness.claim(e.run.runDir, { epoch: 1, req });
const ANSWER = "The answer of the first request (fixture).\n";
/** req-0001 and req-0002 claimed, req-0001's clean author written and published (not audited). */
async function publishFirst(e: Gated) {
  const one = await claim(e, "req-0001");
  assert.equal((await claim(e, "req-0002")).claimed, true);
  await cleanAuthor(e.run, "req-0001", one.spawn.prompt, ANSWER);
  assert.equal((await harness.publish(e.run.runDir, { epoch: 1, req: "req-0001" })).published, true);
}
const auditFirst = (e: Gated) => harness.audit(e.run.runDir, { epoch: 1, req: "req-0001" });
/** The engine took the answer: status received with a receipt, answer.txt with these bytes. */
async function engineSaved(e: Gated, bytes: string | Buffer, finishReason = "stop") {
  await e.setCall(0, "received", { receipt: { finishReason, receivedAt: at(20) } });
  await fs.writeFile(path.join(e.callDir(0), "answer.txt"), bytes);
}
const publishedBytes = (e: Gated) => fs.readFile(path.join(e.run.runDir, "state", "req-0001", "answer.txt"));

test("review chunk 5, finding idx 13 (K2): a published request whose engine call can take no answer any more and saved none — unknown (a deadline that passed while the machine slept, after the publication) or no_response_confirmed — stops a run with stopGates under D8 (call_answer_never_saved): next, status, claim and redispatch (nothing written); audit-final finds engine_answer_missing for good. Before: the audit, made while the call was sent, had only engine_answer_missing, which can clear, and the run claimed on", async t => {
  for (const status of ["unknown", "no_response_confirmed"]) {
    const e = await gatedRun(t);
    await publishFirst(e);
    const audited = await auditFirst(e);
    assert.deepEqual([audited.verdict.contaminated, audited.findingCodes], [false, ["engine_answer_missing"]], "the audit, while the call is sent");
    assert.deepEqual(pairs((await harness.next(e.run.runDir)).actions), [["wait_or_redispatch", "req-0002"], ["claim", "req-0003"]], "not stopped while the call can still take the answer");
    await e.setCall(0, status);
    const next = await harness.next(e.run.runDir);
    assert.equal(next.actions[0].action, "acceptance_lost_stop", `${status}: ${JSON.stringify(next.actions)}`);
    assert.deepEqual(next.actions[0].requests.map((item: Json) => [item.label, item.closed, codes(item.reasons), item.reasons[0].status]), [["req-0001", false, ["call_answer_never_saved"], status]]);
    assert.match(next.actions[0].why, /req-0001 \(call_answer_never_saved\) can never be accepted: it is published but its engine call can take no answer any more and saved none/);
    assert.deepEqual(pairs(next.actions).slice(1), [["wait_or_close", "req-0002"], ["close", "req-0003"]]);
    assert.deepEqual((await harness.status(e.run.runDir)).stopGates.acceptanceLost, { enforced: true, stopped: true, requests: [{ label: "req-0001", closed: false, reasons: ["call_answer_never_saved"] }] });
    const before = await listing(e.run);
    const claimed = await outcome(() => claim(e, "req-0003"));
    assert.equal(claimed.code, "ACCEPTANCE_LOST", `${status}: ${JSON.stringify(claimed)}`);
    assert.match(claimed.message, /^claim refused: this run is stopped by rule D8 .*Nothing was written or chained\./);
    assert.equal((await outcome(() => harness.redispatch(e.run.runDir, { epoch: 1, req: "req-0002", reason: "its author never started (fixture)" }))).code, "ACCEPTANCE_LOST");
    assert.deepEqual(await listing(e.run), before, "nothing written");
    const final = await harness.auditFinal(e.run.runDir, { write: false });
    assert.deepEqual([final.conditions.noFindings, final.passed, final.passedExceptClosed, final.perRequest[0].findingCodes], [false, false, false, ["engine_answer_missing"]], `${status}: audit-final agrees`);
  }
  // Published, not yet audited, when the call goes unknown: the stop comes first (ACCEPTANCE_LOST, not AUDIT_PENDING); the audit still runs.
  const early = await gatedRun(t);
  await publishFirst(early);
  await early.setCall(0, "unknown");
  const refused = await outcome(() => claim(early, "req-0003"));
  assert.deepEqual([refused.code, refused.details.acceptanceLost.requests.map((item: Json) => [item.label, codes(item.reasons)])], ["ACCEPTANCE_LOST", [["req-0001", ["call_answer_never_saved"]]]]);
  assert.deepEqual((await auditFirst(early)).findingCodes, ["engine_answer_missing"], "the pre-written steps still audit it");
});

test("review chunk 5, finding idx 13 (K2, controls): a published request whose call can still take the answer (sent, sent_after_stop), took it (received with answer.txt: audit-final then has no finding), or has an answer.txt whatever its status does not stop the run; a run without stopGates claims on as before", async t => {
  const cases: [string, (e: Gated) => Promise<void>][] = [
    ["sent", async () => {}],
    ["sent_after_stop", async e => { await e.setCall(0, "sent_after_stop"); }],
    ["received", async e => { await engineSaved(e, await publishedBytes(e)); }],
    ["unknown with answer.txt", async e => { await e.setCall(0, "unknown", { receipt: { finishReason: "stop", receivedAt: at(20) } }); await fs.writeFile(path.join(e.callDir(0), "answer.txt"), await publishedBytes(e)); }],
  ];
  for (const [name, change] of cases) {
    const e = await gatedRun(t);
    await publishFirst(e);
    await auditFirst(e);
    await change(e);
    const next = await harness.next(e.run.runDir);
    assert.equal(next.stopGates.stopped, false, `${name}: ${JSON.stringify(next.stopGates)}`);
    assert.equal((await claim(e, "req-0003")).claimed, true, name);
    if (name === "received") assert.deepEqual((await harness.auditFinal(e.run.runDir, { write: false })).perRequest[0].findingCodes, [], "the engine took the answer: nothing left");
  }
  const plain = await gatedRun(t, { plain: true });
  await publishFirst(plain);
  await auditFirst(plain);
  await plain.setCall(0, "unknown");
  assert.equal((await claim(plain, "req-0003")).claimed, true);
  assert.equal((await harness.next(plain.run.runDir)).stopGates, undefined);
});

test("review chunk 5, finding idx 13 (K1): a published request whose audit found the engine's saved answer or finish reason differing from the published one (engine_answer_differs, engine_finish_reason_differs) stops a run with stopGates under D8 (audit_findings_permanent); audit-final finds the same; before, both were left out and the run claimed on", async t => {
  const cases: [string, (e: Gated) => Promise<void>][] = [
    ["engine_answer_differs", async e => { await engineSaved(e, "Another answer the engine saved (fixture).\n"); }],
    ["engine_finish_reason_differs", async e => { await engineSaved(e, await publishedBytes(e), "length"); }],
  ];
  for (const [code, saved] of cases) {
    const e = await gatedRun(t);
    await publishFirst(e);
    await saved(e);
    const audited = await auditFirst(e);
    assert.deepEqual([audited.verdict.contaminated, audited.findingCodes], [false, [code]], `${code}: ${JSON.stringify(audited.findings)}`);
    const next = await harness.next(e.run.runDir);
    assert.equal(next.actions[0].action, "acceptance_lost_stop", `${code}: ${JSON.stringify(next.actions)}`);
    assert.deepEqual(next.actions[0].requests.map((item: Json) => [item.label, codes(item.reasons), item.reasons[0].findings]), [["req-0001", ["audit_findings_permanent"], [code]]]);
    const before = await listing(e.run);
    assert.equal((await outcome(() => claim(e, "req-0003"))).code, "ACCEPTANCE_LOST", code);
    assert.deepEqual(await listing(e.run), before, "nothing written");
    const final = await harness.auditFinal(e.run.runDir, { write: false });
    assert.deepEqual([final.conditions.noFindings, final.passed, final.passedExceptClosed, final.perRequest[0].findingCodes], [false, false, false, [code]], `${code}: audit-final agrees`);
  }
});

test("review chunk 5, finding idx 13: publishedCallLoss (pure) counts only a call with no answer.txt whose status is unknown or no_response_confirmed; permanentAuditFindings now takes engine_answer_differs and engine_finish_reason_differs and still not engine_answer_missing, the relay's delivery findings, model_identity or instruction_version", () => {
  const loss = gates.publishedCallLoss;
  assert.equal(typeof loss, "function", "run.mjs exports publishedCallLoss");
  const call = (status: string, files: string[] = ["inputs.json", "meta.json", "request.md"]) => ({ taskId: "lw-x", callId: "call-x", status, files, receipt: false, resolution: null });
  for (const status of ["unknown", "no_response_confirmed"]) {
    assert.deepEqual(codes(loss!(call(status))), ["call_answer_never_saved"], status);
    assert.deepEqual(codes(loss!(call(status, ["meta.json", "partial-answer.txt"]))), ["call_answer_never_saved"], `${status}: a partial answer is no answer.txt`);
    assert.deepEqual(loss!(call(status, ["answer.txt", "meta.json"])), [], `${status} with answer.txt`);
  }
  for (const status of ["prepared", "sent", "sent_after_stop", "received", null]) assert.deepEqual(loss!(call(status as string)), [], String(status));
  assert.deepEqual(loss!(null), [], "no readable call: nothing to judge (the audit has no delivery to check)");
  // openCallLoss (chunk 1) is unchanged: it counts the status alone.
  assert.deepEqual(codes(gates.openCallLoss(call("unknown", ["answer.txt"]))), ["call_not_in_flight"]);

  const permanent = gates.permanentAuditFindings!;
  const of = (findingCodes: string[]) => permanent({ auditRulesVersion: AUDIT_RULES_VERSION, findingCodes });
  assert.deepEqual(of(["engine_answer_missing", "engine_answer_differs", "engine_finish_reason_differs"]), ["engine_answer_differs", "engine_finish_reason_differs"]);
  assert.deepEqual(of(["engine_answer_missing", "relay_response_differs", "finish_sidecar_differs", "relay_record_missing", "prompt_sha_inconsistent", "model_identity", "instruction_version"]), []);
  assert.deepEqual(permanent({ auditRulesVersion: "lightweight-blind-audit-rules-v12", findingCodes: ["engine_answer_differs"] }), [], "an audit of other rules: audit-final recomputes it");
});

test("review chunk 5, finding idx 13, mutations: a copy of the harness that does not read a published request's call claims past an unknown call; one without the two engine codes claims past engine_answer_differs", async t => {
  const lost = await gatedRun(t);
  await publishFirst(lost);
  await auditFirst(lost);
  await lost.setCall(0, "unknown");
  const noCall = await harnessCopy(t, "no-published-call", [["      : answered ? publishedCallLoss(await requestCallFacts(run, request.label)) : [])];", "      : [])];"]]);
  assert.equal((await noCall.claim(lost.run.runDir, { epoch: 1, req: "req-0003" })).claimed, true, "the mutant is caught: it claims past a published request whose call can take no answer");

  const differs = await gatedRun(t);
  await publishFirst(differs);
  await engineSaved(differs, "Another answer the engine saved (fixture).\n");
  await auditFirst(differs);
  const noCodes = await harnessCopy(t, "no-engine-codes", [["  \"engine_answer_differs\", \"engine_finish_reason_differs\",\n", ""]]);
  assert.equal((await noCodes.claim(differs.run.runDir, { epoch: 1, req: "req-0003" })).claimed, true, "the mutant is caught: it claims past engine_answer_differs");
  assert.equal((await outcome(() => claim(differs, "req-0003"))).code, "ACCEPTANCE_LOST", "the harness under test stops");
});

// ---- the procedure (sections 4, 12 and 16) ------------------------------------------------------------------------------------------

/** The procedure's section from its heading "## <number> " to the next "## ". */
async function section(number: number): Promise<string> {
  const text = await fs.readFile(PROCEDURE, "utf8");
  const start = text.indexOf(`\n## ${number} `);
  assert.ok(start >= 0, `section ${number} of ${PROCEDURE}`);
  const end = text.indexOf("\n## ", start + 1);
  return text.slice(start + 1, end < 0 ? undefined : end);
}
/** Section 16's part for a segment: "### run-05" to "### run-06", "### run-06" to "### 第 15 步". */
async function segment(name: "run-05" | "run-06"): Promise<string> {
  const sixteen = await section(16);
  const start = sixteen.indexOf(`\n### ${name}\n`);
  const end = sixteen.indexOf(name === "run-05" ? "\n### run-06\n" : "\n### 第 15 步", start + 1);
  assert.ok(start >= 0 && end > start, `section 16 has ${name}`);
  return sixteen.slice(start + 1, end);
}
/** The fenced blocks of a text, each as its lines without their indentation. */
function blocks(text: string): string[][] {
  const out: string[][] = [];
  let current: string[] | null = null;
  for (const line of text.split("\n")) {
    if (/^\s*```/.test(line)) { if (current) { out.push(current); current = null; } else current = []; continue; }
    if (current) current.push(line.trim());
  }
  return out;
}
/** A command line's words, single-quoted values unquoted (the writing convention of section 16). */
const words = (line: string) => [...line.matchAll(/'([^']*)'|(\S+)/g)].map(match => match[1] ?? match[2]);
const optionValues = (list: string[], name: string) => list.flatMap((word, index) => (word === `--${name}` ? [list[index + 1]] : []));
const BP = "E:\\qa\\879cb561";
const VENV = "E:\\示例\\autophysicistv4\\.venv";
const EVIDENCE = (name: string) => `E:\\示例\\autophysicistv4\\output\\lightweight-impl\\M11b\\attempt3\\evidence\\${name}\\`;
const ZH = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九"];
/** The evidence commands of a segment: step 1's block (the one making frozen-before.json) and step 14's (the one comparing it). */
async function evidenceBlocks(name: "run-05" | "run-06") {
  const found = blocks(await segment(name));
  const E = EVIDENCE(name);
  const step1 = found.find(block => block.some(line => line.includes(`--out '${E}frozen-before.json'`)));
  const step14 = found.find(block => block.some(line => line.includes(`--snapshot '${E}frozen-before.json'`)));
  assert.ok(step1 && step14, `${name}: steps 1 and 14`);
  return { E, step1: step1.filter(line => line.startsWith("node ")).map(words), step14: step14.filter(line => line.startsWith("node ")).map(words) };
}

test("review chunk 5, finding idx 12: in each segment's step 1, E:\\qa\\879cb561 is listed alone and pinned by its known value (--expect a9d8e235), the env list holds only the repository .venv, and step 14 compares each on its own list with the same roots; the notes name the pinned list by its place. Before: 879cb561 and .venv were one unpinned list, the segment's new baseline", async () => {
  for (const name of ["run-05", "run-06"] as const) {
    const { E, step1, step14 } = await evidenceBlocks(name);
    const problems: string[] = [];
    const all = [...step1, ...step14];
    for (const list of all) if (optionValues(list, "root").includes(BP) && optionValues(list, "root").length !== 1) problems.push(`${list[2]} lists ${BP} with ${JSON.stringify(optionValues(list, "root"))}`);
    const pinned = step1.filter(list => list[2] === "evidence-snapshot" && optionValues(list, "root").includes(BP));
    if (pinned.length !== 1) problems.push(`${pinned.length} step-1 lists of ${BP}`);
    else {
      if (optionValues(pinned[0], "out")[0] !== `${E}bp879-before.json`) problems.push(`the list is written to ${optionValues(pinned[0], "out")[0]}`);
      if (JSON.stringify(optionValues(pinned[0], "expect")) !== JSON.stringify(["a9d8e235"])) problems.push(`its --expect is ${JSON.stringify(optionValues(pinned[0], "expect"))}`);
    }
    const env = step1.filter(list => optionValues(list, "out")[0] === `${E}env-before.json`);
    if (env.length !== 1 || JSON.stringify(optionValues(env[0], "root")) !== JSON.stringify([VENV]) || optionValues(env[0], "expect").length) problems.push(`the env list: ${JSON.stringify(env)}`);
    for (const [list, root] of [["bp879", BP], ["env", VENV]] as const) {
      const compared = step14.filter(words => words[2] === "evidence-compare" && optionValues(words, "snapshot")[0] === `${E}${list}-before.json`);
      if (compared.length !== 1) problems.push(`${compared.length} step-14 comparisons of ${list}-before.json`);
      else if (optionValues(compared[0], "out")[0] !== `${E}${list}-after.json` || JSON.stringify(optionValues(compared[0], "root")) !== JSON.stringify([root]))
        problems.push(`${list}: ${JSON.stringify(compared[0].slice(2))}`);
    }
    assert.deepEqual(problems, [], name);
    // The notes count the lists: the pinned list's place in step 1 and step 14 is the one they name.
    const text = await segment(name);
    const place1 = ZH[step1.findIndex(list => optionValues(list, "root").includes(BP)) + 1];
    const place14 = ZH[step14.findIndex(list => optionValues(list, "root").includes(BP)) + 1];
    if (name === "run-05") {
      assert.ok(text.includes(`第${place1}条须通过：run-02-blind 的 packets 根 \`E:\\qa\\879cb561\``), `run-05 step 1 names the pinned list as the ${place1}th`);
      assert.ok(text.includes(`第${place14}条即 \`E:\\qa\\879cb561\` 仍为第 1 步钉住的值`), `run-05 step 14 names it as the ${place14}th`);
      assert.ok(!text.includes("第二条是 `E:\\qa\\879cb561` 与仓库 `.venv` 在本段的新基准"));
    } else {
      assert.ok(text.includes(`第${place1}条为 \`E:\\qa\\879cb561\`，仍须是 \`a9d8e235…\``), `run-06 step 1 names the pinned list as the ${place1}th`);
      assert.ok(text.includes("除第四条（run-06 自己的环境，报告内容）之外都须通过"), "run-06 step 14: every comparison but the fourth must pass");
      // run-06 step 8 names the comparison of run-05's trees by its file (it is not the sixth: the count was wrong before this chunk).
      assert.ok(!text.includes("第 14 步的第六条会报出") && text.includes("`run05-after.json`，会报出"));
      const run05 = step14.findIndex(list => optionValues(list, "snapshot")[0] === `${E}run05-before.json`);
      assert.equal(run05, 6, "run-05's trees are compared by the seventh line of run-06's step 14");
    }
  }
  assert.ok((await section(16)).includes("run-02 的 packets 根 `E:\\qa\\879cb561` 同样另列一份、以已知的 `a9d8e235…` 作 `--expect`"), "the differences from section 15 say so");
});

/**
 * A procedure command a test runs must name no real path once its words are replaced (M11b attempt-3 gate: run with an older copy of
 * the procedure, an unreplaced --out of this test wrote output\lightweight-impl\M11b\attempt3\evidence\run-05\env-before.json, which
 * would have stopped run-05 at step 1). Throws before anything runs when a word still names the repository's output\ or .venv, or E:\qa\.
 */
function noRealPaths(args: string[]): string[] {
  const real = args.filter(word => /^E:\\qa(?:\\|$)/i.test(word) || /\\autophysicistv4\\(?:output|\.venv)(?:\\|$)/i.test(word));
  assert.deepEqual(real, [], `the command as run still names real paths: ${JSON.stringify(real)}`);
  return args;
}

/** prepare-run.mjs run as a command line (its JSON on standard output, its exit code). */
function prepareCli(args: string[]): Promise<{ code: number | null; json: Json }> {
  return new Promise(resolve => execFile(process.execPath, [PREPARE_CLI, ...args], { windowsHide: true }, (error, stdout) => {
    let json: Json;
    try { json = JSON.parse(stdout); } catch { json = null; }
    resolve({ code: error ? (typeof error.code === "number" ? error.code : 1) : 0, json });
  }));
}

test("review chunk 5, finding idx 12: run-05 step 1's command for E:\\qa\\879cb561, run as written with only its root, list and known value replaced by a fixture tree's, passes while the tree is unchanged and fails (exit 1, expect.matches false) after a file is written into it between attempts; the list without --expect, the earlier form, takes the change as its baseline", async t => {
  const { E, step1 } = await evidenceBlocks("run-05");
  const command = step1.find(list => optionValues(list, "root").includes(BP));
  assert.ok(command, "run-05 step 1 lists E:\\qa\\879cb561");
  const root = await tempDirectory(t);
  const tree = path.join(root, "bp", "879cb561");
  await fs.mkdir(path.join(tree, "req-0001", "parts"), { recursive: true });
  await fs.writeFile(path.join(tree, "req-0001", "request.txt"), "A request (fixture).\n");
  await fs.writeFile(path.join(tree, "req-0001", "parts", "part-01.txt"), "Part one (fixture).\n");
  const records = path.join(root, "records");
  // The known value: the tree as an earlier attempt listed it.
  const earlier = await prepareCli(["evidence-snapshot", "--out", path.join(records, "attempt2.json"), "--root", tree]);
  assert.equal(earlier.code, 0);
  const known = String(earlier.json.listingSha256).slice(0, 8);
  // words: node, the script, then the command and its options.
  const asWritten = (out: string) => noRealPaths(command.slice(2).map(word => (word === BP ? tree : word === `${E}bp879-before.json` ? path.join(records, out) : word === "a9d8e235" ? known : word)));
  assert.deepEqual(asWritten("x.json").slice(0, 2), ["evidence-snapshot", "--out"]);
  const unchanged = await prepareCli(asWritten("unchanged.json"));
  assert.deepEqual([unchanged.code, unchanged.json?.passed, unchanged.json?.expect?.matches], [0, true, true]);
  // A write between the attempts (a program or tool writing into the carry source's packets root).
  await fs.writeFile(path.join(tree, "req-0001", "stray.py"), "print('fixture')\n");
  const changed = await prepareCli(asWritten("changed.json"));
  assert.deepEqual([changed.code, changed.json?.passed, changed.json?.expect?.matches], [1, false, false], JSON.stringify(changed.json));
  const unpinned = await prepareCli(["evidence-snapshot", "--out", path.join(records, "unpinned.json"), "--root", tree]);
  assert.deepEqual([unpinned.code, unpinned.json?.passed], [0, true], "the earlier, unpinned list passes and becomes the new baseline");
});

test("review chunk 5, finding idx 13: the procedure says what the coordinator does with an audit that is not clean and not contaminated (section 16 step 12: next decides; otherwise record, brief the owner, audit-final decides), and section 4 names every code D8 counts for a published request, the call state and the owner's question", async () => {
  const run05 = await segment("run-05");
  const step12 = run05.slice(run05.indexOf("**第 12 步：运行**"), run05.indexOf("**停止时**"));
  assert.match(step12, /每个发布的请求先 `audit`，读它的 `verdict\.contaminated`，再按 `next` 认领下一个/, "the chunk-4 pinned sentence stays");
  assert.match(step12, /审计不干净而不受污染时（`verdict\.contaminated` 为假、`verdict\.clean` 为假、`findingCodes` 非空/);
  assert.match(step12, /第一个动作为 `acceptance_lost_stop` 的.*按下文“停止时”/);
  assert.match(step12, /协调者不按自己的判断停止，照 `next` 继续/);
  assert.match(step12, /`logs\\findings-not-stopping\.txt`/);
  assert.match(step12, /只有 `engine_answer_missing` 时不必简报.*`call_answer_never_saved`/);
  assert.match(step12, /即刻简报所有者.*不是操作者输入.*不另立停止规则/);
  assert.match(step12, /第 13 步的 audit-final 定论/);
  assert.match(await segment("run-06"), /\*\*第 12 步\*\*：同 run-05 第 12 步/, "run-06 follows run-05's step 12");
  assert.match(await section(16), /闸门不停的发现（各段 `logs\\findings-not-stopping\.txt`，第 12 步）逐条列出/, "the report lists them");

  const four = await section(4);
  for (const code of gates.PERMANENT_AUDIT_FINDINGS ?? []) assert.ok(four.includes(`\`${code}\``), `section 4 names ${code}, a code D8 counts`);
  assert.match(four, /另计交付一类中比对引擎已保存内容的两项 `engine_answer_differs`、`engine_finish_reason_differs`/);
  assert.match(four, /已发布请求的调用再也收不下回答.*`call_answer_never_saved`.*`publishedCallLoss`/);
  assert.match(four, /\*\*闸门不停的发现（复核修复第 5 批，发现 idx 13，决定 K3）\*\*/);
  assert.match(await section(6), /复核修复第 5 批起这些码另含 `engine_answer_differs`、`engine_finish_reason_differs`/);
  assert.match(await section(12), /闸门不停的发现（复核修复第 5 批，发现 idx 13）.*是否把 D7 或 D8 扩展到一切 `verdict\.clean` 为假的审计由所有者决定/);
});
