// M5 PDF queue (injected compiler; the real XeLaTeX run is in v2/render.xelatex.v2.ts): the reading
// version follows the stage body in the original page layout, compiles after the delivery, records its
// status separately, keeps TeX and body on failure, retries and regenerates without any model call, and
// keeps every earlier PDF. M13a B3: the manuscript PDF of a manuscript stage regenerates the same way (FP-D04), and failed compiles of
// reading versions and manuscript PDFs never keep the flow from completing (FP-D07, design V5). M13a part D: the local part of the Final
// Report lists the PDFs that are not available, and the characters missing from one that is (V5's D half).
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { renderMarkdownBody, renderMarkdownDocument } from "../../src/lightweight/render/markdown.js";
import { pdfInventory, readManuscriptPdfStatus } from "../../src/lightweight/render/queue.js";
import { readingVersionTex } from "../../src/lightweight/render/readingVersion.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import { sourceAuthorityDocumentPreamble } from "../../src/services/sourceAuthorityLatexRenderer.js";
import { deferred } from "./helpers/scriptedProvider.js";
import { FakeCompiler, LW, startHarness, type Harness } from "./helpers/lightweightHttp.js";
import { LOCAL_CONCLUSION_SECTIONS } from "../../src/lightweight/localConclusion.js";
import { copyServiceBase, indexOf, sectionOf, versionText } from "./helpers/localConclusion.js";
import { constructManuscriptDelivery, RecordingCompiler, serviceWithTask } from "./helpers/manuscriptPdf.js";
import { afterManuscriptReview } from "./helpers/manuscriptMatrix.js";
import { readJson, readJsonLines } from "./helpers/taskFixture.js";

const taskRoot = (h: Harness, taskId: string) => path.join(h.appData, "lightweight", "tasks", taskId);
async function until(condition: () => boolean, label: string, timeoutMs = 5000): Promise<void> {
  for (const start = Date.now(); !condition();) {
    if (Date.now() - start > timeoutMs) assert.fail(`timed out waiting: ${label}`);
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}
const attempts = (status: { attempts: { reason: string; status: string }[] }) => status.attempts.map(attempt => [attempt.reason, attempt.status]);
const pdfOf = async (h: Harness, taskId: string, stageId: string) => (await h.call("GET", `${LW}/tasks/${taskId}/pdf/${stageId}`)).body;
const serviceActivity = async (h: Harness, taskId: string) =>
  (await readJsonLines<{ kind: string; stageId: string | null; detail: string }>(taskRoot(h, taskId), "run/activity.jsonl")).filter(entry => entry.kind === "service_error");
const BODY = "# Reference Intake\n\n## Source\n\nThe coupling $g^2 = \\alpha$ and a display:\n\n$$E = mc^2$$\n\n| Quantity | Value |\n| --- | --- |\n| $\\beta$ | 0.5 |\n\n- item one\n- item two\n\nGreek text: αβγ.\n";

async function deliverFirstStage(h: Harness, content = BODY): Promise<string> {
  h.fetch.script = () => ({ content: `${content}=== AP:ISSUES-AND-REVISIONS ===\nOne open issue.\n` });
  const taskId = (await h.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string;
  await h.call("POST", `${LW}/tasks/${taskId}/advance`, {});
  await h.service.idle(taskId);
  return taskId;
}

test("FP-D01 a delivery renders a reading version in the original page layout, its content following the stage body", async t => {
  const h = await startHarness(t);
  const taskId = await deliverFirstStage(h);
  const status = (await h.call("GET", `${LW}/tasks/${taskId}/pdf/reference_intake`)).body.status;
  assert.equal(status.status, "available");
  assert.equal(h.compiler.inputs.length, 1);
  const tex = h.compiler.inputs[0].tex;
  for (const line of sourceAuthorityDocumentPreamble().filter(item => item !== "\\begin{document}")) assert.ok(tex.includes(line), `the original preamble: ${line}`);
  assert.match(tex, /\\section\*\{Stage 01: Reference Intake\}/);
  assert.match(tex, /\\section\*\{Reference Intake\}/, "the body's own headings give the structure");
  assert.match(tex, /\\section\*\{Source\}/);
  assert.match(tex, /\\begin\{longtable\}/);
  assert.match(tex, /\\section\*\{Issues and revisions\}[\s\S]*One open issue/);
  assert.match(tex, /\\textbf\{Delivery record\}/, "the complete delivery record uses the reading-only compact metadata label");
  assert.ok(!/[0-9a-f]{64}/.test(tex), "no checksum in the reading version");
  const root = taskRoot(h, taskId);
  const attempt = status.attempts[0];
  assert.equal(await fs.readFile(path.join(root, attempt.texPath), "utf8"), tex, "the TeX is kept beside the PDF");
  const pdf = await h.call("GET", `${LW}/tasks/${taskId}/pdf/reference_intake/${attempt.attemptId}/pdf`);
  assert.equal(pdf.status, 200);
  assert.equal(pdf.raw.subarray(0, 5).toString("ascii"), "%PDF-");
  // The delivery record is the commit point; its pdf field is the status at delivery and is never rewritten; it names the
  // status file that stays current (M9 F12).
  assert.deepEqual((await readJson<{ pdf: unknown }>(root, "stages/01-reference_intake/delivery.json")).pdf, { status: "pending", statusPath: "presentations/01-reference_intake/status.json" });
});

test("FP-D03 a compile failure keeps the delivery, the TeX and the body, is reported, and retry works without any model call", async t => {
  const compiler = new FakeCompiler();
  compiler.fail = true;
  const h = await startHarness(t, { compiler });
  const taskId = await deliverFirstStage(h);
  const root = taskRoot(h, taskId);
  const view = (await h.call("GET", `${LW}/tasks/${taskId}`)).body;
  assert.deepEqual(view.engine.position.delivered, ["reference_intake"], "the delivery is not affected");
  assert.equal(view.deliveries[0].pdf.status, "failed");
  assert.match(view.deliveries[0].pdf.latestError, /exit code 1[\s\S]*The stage body and .*reading\.tex are kept/);
  const failed = (await h.call("GET", `${LW}/tasks/${taskId}/pdf/reference_intake`)).body.status;
  assert.ok(await fs.stat(path.join(root, failed.attempts[0].texPath)).then(() => true));
  assert.equal(failed.attempts[0].pdfPath, null);
  assert.equal(await fs.readFile(path.join(root, "stages/01-reference_intake/body.md"), "utf8"), BODY);
  const calls = h.fetch.count;
  compiler.fail = false;
  assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/pdf/reference_intake/retry`)).status, 202);
  await h.service.idle(taskId);
  const retried = (await h.call("GET", `${LW}/tasks/${taskId}/pdf/reference_intake`)).body.status;
  assert.equal(retried.status, "available");
  assert.deepEqual(retried.attempts.map((attempt: { status: string; reason: string }) => [attempt.status, attempt.reason]), [["failed", "delivery"], ["available", "retry"]]);
  assert.equal(h.fetch.count, calls, "retry calls no model");
  assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/pdf/source_formula_ledger/retry`)).status, 404, "an undelivered stage has no PDF to retry");
});

test("FP-D04 regenerate creates a new version without model calls; FP-D05 earlier PDFs remain listed and openable", async t => {
  const h = await startHarness(t);
  const taskId = await deliverFirstStage(h);
  const calls = h.fetch.count;
  for (let index = 0; index < 2; index++) {
    assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/pdf/reference_intake/regenerate`)).status, 202);
    await h.service.idle(taskId);
  }
  assert.equal(h.fetch.count, calls, "regenerate calls no model");
  const status = (await h.call("GET", `${LW}/tasks/${taskId}/pdf/reference_intake`)).body.status;
  assert.deepEqual(status.attempts.map((attempt: { reason: string; status: string }) => [attempt.reason, attempt.status]), [["delivery", "available"], ["regenerate", "available"], ["regenerate", "available"]]);
  assert.equal(status.current.attemptId, status.attempts[2].attemptId);
  for (const attempt of status.attempts) {
    const pdf = await h.call("GET", `${LW}/tasks/${taskId}/pdf/reference_intake/${attempt.attemptId}/pdf`);
    assert.equal(pdf.status, 200, `the PDF of attempt ${attempt.number} is still served`);
    assert.equal((await h.call("GET", `${LW}/tasks/${taskId}/pdf/reference_intake/${attempt.attemptId}/log`)).status, 200);
  }
  assert.equal((await h.call("GET", `${LW}/tasks/${taskId}/pdf/reference_intake/attempt-nope/pdf`)).status, 404);
});

test("FP-D07 an incomplete delivery renders with its notice; gaps and adverse text are typeset like any other body", async t => {
  const h = await startHarness(t);
  h.fetch.script = () => ({ content: "Truncated adverse finding: the check failed and", finish: "length" });
  const taskId = (await h.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string;
  await h.call("POST", `${LW}/tasks/${taskId}/advance`, {});
  await h.service.idle(taskId);
  const paused = (await h.call("GET", `${LW}/tasks/${taskId}`)).body;
  assert.equal(paused.pause.cause, "incomplete_after_wrapup");
  await h.call("POST", `${LW}/tasks/${taskId}/exit`, { exitId: "register_incomplete_delivery" });
  await h.service.idle(taskId);
  const tex = h.compiler.inputs.at(-1)!.tex;
  assert.match(tex, /registered as an incomplete delivery/);
  assert.match(tex, /Truncated adverse finding: the check failed and/);
  assert.equal((await h.call("GET", `${LW}/tasks/${taskId}`)).body.deliveries[0].status, "delivered_incomplete");
});

test("FP-D03 a stage compiling while runner operations end is compiled once (no false resume attempt); a retry or regenerate meanwhile joins its job; a retry of an available PDF is refused, a regenerate is queued", async t => {
  const compiler = new FakeCompiler();
  const compileHeld = deferred<void>();
  compiler.hold = compileHeld.promise;
  const h = await startHarness(t, { compiler });
  const secondStage = deferred<void>();
  h.fetch.script = (_text, number) => number === 1 ? { content: `${BODY}=== AP:ISSUES-AND-REVISIONS ===\nOne open issue.\n` }
    : { content: "# Source Resolution Digest\n\nSecond stage.\n", wait: secondStage.promise };
  try {
    const taskId = (await h.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string;
    assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/advance`, {})).status, 202);
    await h.service.runner.idle(taskId);
    await until(() => h.compiler.inputs.length === 1, "stage 1 compiles");
    // While stage 1 compiles: a Continue runs stage 2 (its call waits), a third Continue is refused; both end while it compiles.
    assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/advance`, {})).status, 202);
    await until(() => h.fetch.count === 2, "stage 2 is sent");
    const refused = await h.call("POST", `${LW}/tasks/${taskId}/advance`, {});
    assert.equal(refused.status, 409);
    assert.equal(refused.body.rejection.checkId, "duplicate-advance");
    for (const reason of ["retry", "regenerate"]) {
      const joined = await h.call("POST", `${LW}/tasks/${taskId}/pdf/reference_intake/${reason}`);
      assert.equal(joined.status, 202);
      assert.deepEqual(joined.body.queued, { stageId: "reference_intake", requested: reason, reason: "delivery", state: "compiling", joined: true }, `${reason} joins the compiling job`);
    }
    secondStage.resolve();
    await h.service.runner.idle(taskId);
    const view = (await h.call("GET", `${LW}/tasks/${taskId}`)).body;
    assert.deepEqual(view.deliveries.map((item: { pdf: { status: string; job: unknown } }) => [item.pdf.status, item.pdf.job]),
      [["pending", { reason: "delivery", state: "compiling" }], ["pending", { reason: "delivery", state: "queued" }]], "the view shows the job of each stage");
    assert.deepEqual(h.service.pdf.size(), { queued: 1, compiling: 1 }, "stage 1 is not queued a second time");
    compileHeld.resolve();
    await h.service.idle(taskId);
    assert.deepEqual(attempts((await pdfOf(h, taskId, "reference_intake")).status), [["delivery", "available"]], "one attempt: no resume, retry or regenerate of its own");
    assert.deepEqual(attempts((await pdfOf(h, taskId, "source_resolution_digest")).status), [["delivery", "available"]]);
    assert.equal(h.compiler.inputs.length, 2, "each stage was compiled once");
    // Now the latest PDF is available: a retry is refused (nothing failed), a regenerate makes a new version.
    const retry = await h.call("POST", `${LW}/tasks/${taskId}/pdf/reference_intake/retry`);
    assert.equal(retry.status, 409);
    assert.equal(retry.body.rejection.checkId, "operation-input-invalid");
    assert.match(retry.body.rejection.acceptable, /regenerate/);
    const regenerate = await h.call("POST", `${LW}/tasks/${taskId}/pdf/reference_intake/regenerate`);
    assert.equal(regenerate.status, 202);
    assert.equal(regenerate.body.queued.joined, false);
    await h.service.idle(taskId);
    assert.deepEqual(attempts((await pdfOf(h, taskId, "reference_intake")).status), [["delivery", "available"], ["regenerate", "available"]]);
    assert.equal(h.fetch.count, 2, "no model call for any PDF");
  } finally {
    // Whatever failed, nothing stays held, and the released work ends before the test's directories are removed.
    secondStage.resolve();
    compileHeld.resolve();
    await h.service.idle();
  }
});

test("FP-D03 a PDF job that fails before its attempt is recorded (the stage body cannot be read) records a failed attempt; the earlier PDF stays current; the failure is in the view, GET /pdf and the task's activity", async t => {
  const h = await startHarness(t);
  const taskId = await deliverFirstStage(h);
  await fs.rm(path.join(taskRoot(h, taskId), "stages/01-reference_intake/body.md"));
  assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/pdf/reference_intake/regenerate`)).status, 202);
  await h.service.idle(taskId);
  const one = await pdfOf(h, taskId, "reference_intake");
  assert.equal(one.status.status, "failed", "not left available or pending: the failure is the latest attempt");
  assert.deepEqual(attempts(one.status), [["delivery", "available"], ["regenerate", "failed"]]);
  const failed = one.status.attempts[1];
  assert.equal(failed.texPath, null);
  assert.match(failed.error, /could not be made: .*body\.md.*No TeX was written; the stage body is unchanged/);
  assert.equal(one.status.current.attemptId, one.status.attempts[0].attemptId, "the earlier PDF stays available");
  assert.deepEqual(one.serviceErrors.map((item: { label: string; stageId: string; recorded: boolean }) => [item.label, item.stageId, item.recorded]), [["PDF job", "reference_intake", true]]);
  const view = (await h.call("GET", `${LW}/tasks/${taskId}`)).body;
  assert.equal(view.deliveries[0].pdf.status, "failed");
  assert.match(view.deliveries[0].pdf.latestError, /body\.md/);
  assert.equal(view.serviceErrors.length, 1);
  assert.equal((await h.call("GET", `${LW}/tasks/${taskId}/pdf`)).body[0].serviceErrors.length, 1);
  const activity = await serviceActivity(h, taskId);
  assert.equal(activity.length, 1);
  assert.equal(activity[0].stageId, "reference_intake");
  assert.match(activity[0].detail, /PDF job failed outside the engine: .*body\.md/);
});

test("FP-D03 a PDF job whose status cannot be written is never shown as pending without a reason: the view, GET /pdf and the activity carry its error; a retry compiles once the status can be written", async t => {
  let failing = true;
  const h = await startHarness(t, { pdfStore: { beforeWrite: relative => {
    if (failing && relative.startsWith("presentations/")) throw Object.assign(new Error("injected EIO on the PDF status"), { code: "EIO" });
  } } });
  const taskId = (await h.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string;
  await h.call("POST", `${LW}/tasks/${taskId}/advance`, {});
  await h.service.idle(taskId);
  const view = (await h.call("GET", `${LW}/tasks/${taskId}`)).body;
  assert.deepEqual(view.engine.position.delivered, ["reference_intake"], "the delivery is not affected");
  const pdf = view.deliveries[0].pdf;
  assert.deepEqual([pdf.status, pdf.job, pdf.attempts], ["pending", null, 0]);
  assert.match(pdf.latestError, /injected EIO on the PDF status/, "a pending PDF with no job says why it is not compiling");
  assert.equal(h.compiler.inputs.length, 0);
  const one = await pdfOf(h, taskId, "reference_intake");
  assert.equal(one.status, null);
  assert.match(one.serviceErrors[0].error, /injected EIO on the PDF status/);
  assert.match((await h.call("GET", `${LW}/tasks/${taskId}/pdf`)).body[0].serviceErrors[0].error, /injected EIO/);
  assert.match((await serviceActivity(h, taskId))[0].detail, /PDF job failed outside the engine: .*injected EIO on the PDF status/);
  failing = false;
  assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/pdf/reference_intake/retry`)).status, 202, "a stage whose PDF never finished can be retried");
  await h.service.idle(taskId);
  const retried = await pdfOf(h, taskId, "reference_intake");
  assert.deepEqual(attempts(retried.status), [["retry", "available"]]);
  assert.equal((await h.call("GET", `${LW}/tasks/${taskId}`)).body.deliveries[0].pdf.latestError, null, "the latest attempt succeeded");
});

test("FP-D03 an attempt this process left pending (its final status could not be written) is not resumed by the next operation as if the process had stopped; a retry compiles it and says how the attempt ended", async t => {
  let statusWrites = 0;
  const h = await startHarness(t, { pdfStore: { beforeWrite: (relative, mutation) => {
    if (relative !== "presentations/01-reference_intake/status.json" || mutation !== "write") return;
    // 1: the attempt (pending); 2: its final status; 3: the failed status written after that failure.
    if (++statusWrites === 2 || statusWrites === 3) throw Object.assign(new Error("injected EIO on the final PDF status"), { code: "EIO" });
  } } });
  const taskId = (await h.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string;
  await h.call("POST", `${LW}/tasks/${taskId}/advance`, {});
  await h.service.idle(taskId);
  assert.deepEqual(attempts((await pdfOf(h, taskId, "reference_intake")).status), [["delivery", "pending"]]);
  const pending = (await h.call("GET", `${LW}/tasks/${taskId}`)).body.deliveries[0].pdf;
  assert.deepEqual([pending.status, pending.job], ["pending", null]);
  assert.match(pending.latestError, /injected EIO on the final PDF status/);
  // The next operation (stage 2) ends: stage 1 is not resumed, since this process did not stop.
  await h.call("POST", `${LW}/tasks/${taskId}/advance`, {});
  await h.service.idle(taskId);
  assert.equal(h.compiler.inputs.length, 2, "stage 1 once, stage 2 once");
  assert.deepEqual(attempts((await pdfOf(h, taskId, "reference_intake")).status), [["delivery", "pending"]]);
  assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/pdf/reference_intake/retry`)).status, 202);
  await h.service.idle(taskId);
  const retried = (await pdfOf(h, taskId, "reference_intake")).status;
  assert.deepEqual(attempts(retried), [["delivery", "interrupted"], ["retry", "available"]]);
  assert.match(retried.attempts[0].error, /ended without its final status being saved/, "it does not claim that the process stopped");
});

test("Markdown to TeX keeps the closed math grammar: unsupported or executable TeX stays literal; nothing is dropped", () => {
  const tex = renderMarkdownBody("Safe $x^2$ and unsafe $\\input{secret}$ and \\write18{rm}.\n\n```python\nprint('x')\n```\n\n1. first\n2. second\n\n| a | b |\n| --- | --- |\n| 1 |\n");
  assert.match(tex, /\\APSourceFitMath\{\\textstyle\}\{x\^\{?2\}?\}/);
  assert.ok(!/\\input\{secret\}/.test(tex.replace(/\\textbackslash\{\}input/g, "")), "\\input never becomes a command");
  assert.match(tex, /textbackslash\{\}write18/);
  assert.match(tex, /Source code \(python, literal\)/);
  assert.match(tex, /\\begin\{enumerate\}/);
  assert.match(tex, /Table text \(literal: inconsistent column counts\)/, "a malformed table is kept literally");
  const document = renderMarkdownDocument({ title: "T", notices: ["N"], body: "", sections: [{ heading: "H", lines: ["a_b & c"] }] });
  assert.match(document, /a\\_b \\& c\\par/);
  assert.match(document, /\\end\{document\}\n$/);
  const reading = readingVersionTex({ stageId: "final_report", body: "Body", issues: null,
    delivery: { incomplete: false, deliveredAt: "2026-09-25T00:00:00.000Z", definitionVersion: "0.2.0", files: ["stages/25-final_report/files/a.md"], manuscriptFiles: [],
      issuesAndRevisions: { givenSeparately: false, path: null } } });
  assert.match(reading, /Stage 25: Final Report/);
  assert.match(reading, /Issues and revisions were not given separately/);
  assert.match(reading, /Files delivered with this stage: a\.md/);
});

test("FP-D04 regenerate creates a new version without model calls: a manuscript PDF too (M13a B3): each regenerate of a manuscript stage's manuscript PDF is a new attempt; earlier attempts stay listed and their PDF, TeX and log openable; no model call", async t => {
  const h = await startHarness(t);
  const taskId = (await h.call("POST", `${LW}/tasks`, {})).body.task.taskId as string;
  await constructManuscriptDelivery(taskRoot(h, taskId), { stageId: "manuscript_draft", body: "# A constructed draft\n\n## Abstract\n\nA fixture.\n\n## Results\n\nText.\n" });
  for (let index = 0; index < 3; index++) {
    assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/pdf/manuscript_draft/manuscript/regenerate`)).status, 202);
    await h.service.idle(taskId);
  }
  const status = (await h.call("GET", `${LW}/tasks/${taskId}/pdf/manuscript_draft/manuscript`)).body.status;
  assert.deepEqual(attempts(status), [["regenerate", "available"], ["regenerate", "available"], ["regenerate", "available"]]);
  assert.equal(status.current.attemptId, status.attempts[2].attemptId);
  for (const attempt of status.attempts)
    for (const kind of ["pdf", "tex", "log"]) assert.equal((await h.call("GET", `${LW}/tasks/${taskId}/pdf/manuscript_draft/manuscript/${attempt.attemptId}/${kind}`)).status, 200, `${kind} of attempt ${attempt.number}`);
  assert.equal(h.fetch.count, 0, "regenerate calls no model");
});

test("FP-D07 adverse delivery renders and compile failure is reported: with the reading versions of stage 19 and the Final Report and every manuscript PDF failing to compile, the flow completes all the same (flow_complete, 25 deliveries, no pause) and each failed PDF is reported with its error and log, in the view and in pdfInventory (M13a B3, design V5; the local conclusion that lists them is part D's)", async t => {
  const compiler = new RecordingCompiler();
  compiler.failWhen = input => input.main !== undefined || /\\section\*\{Stage (?:19: Program Execution|25: Final Report)\}/.test(input.tex);
  const { h, taskId, root } = await serviceWithTask(t, await afterManuscriptReview(), { compiler });
  h.fetch.script = () => ({ content: "Adverse finding of a synthetic stage: the check failed, and the gap is stated.\n" });
  assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/advance`, { modelId: "route-model" })).status, 202);
  await h.service.idle(taskId);
  assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/advance`, {})).status, 202);
  await h.service.idle(taskId);
  const view = (await h.call("GET", `${LW}/tasks/${taskId}`)).body;
  assert.equal(view.engine.machine.kind, "flow_complete");
  assert.equal(view.deliveries.length, 25);
  assert.equal(view.pause, null);
  const events = await readJsonLines<{ kind: string }>(root, "run/events.jsonl");
  assert.ok(!events.some(event => event.kind === "technical_pause"), "no pause");
  const failed = (await pdfInventory(new FileRunStore(root))).filter(entry => entry.status !== "available").map(entry => [entry.stageId, entry.kind, entry.status]);
  assert.deepEqual(failed, [["program_execution", "reading", "failed"], ["manuscript_draft", "manuscript", "failed"], ["manuscript_review", "manuscript", "failed"], ["final_report", "reading", "failed"]]);
  for (const stageId of ["program_execution", "final_report"]) {
    const item = view.deliveries.find((delivery: { stageId: string }) => delivery.stageId === stageId);
    assert.equal(item.pdf.status, "failed");
    assert.match(item.pdf.latestError, /XeLaTeX pass 1 ended with exit code 1\. The stage body and .* are kept; see .*compile\.log\./);
  }
  for (const stageId of ["manuscript_draft", "manuscript_review"] as const) {
    const item = view.deliveries.find((delivery: { stageId: string }) => delivery.stageId === stageId).manuscriptPdf;
    assert.equal(item.status, "failed");
    assert.match(item.latestError, /XeLaTeX pass 1 ended with exit code 1\. The manuscript files and .*\/source are kept; see .*compile\.log\./);
    const latest = (await readManuscriptPdfStatus(new FileRunStore(root), stageId))!.attempts.at(-1)!;
    assert.ok(await fs.stat(path.join(root, latest.logPath!)).then(() => true), "the log is kept");
  }
  // M13a part D (design V5): the local part of the Final Report, written once the last of these compiles ended, lists every PDF that is
  // not available with its status, error and log (section 4), and counts them in the checklist.
  const [version] = await indexOf(root);
  assert.equal((await indexOf(root)).length, 1);
  const text = await versionText(root, version.n);
  const section = sectionOf(text, LOCAL_CONCLUSION_SECTIONS.files);
  assert.match(section, /\(b\) Reading versions \(PDF\): 23 of 25 available\./);
  assert.match(section, /\(c\) Manuscript PDFs: 0 of 2 available\./);
  const names: Record<string, string> = { program_execution: "19 Program Execution", final_report: "25 Final Report", manuscript_draft: "22 Manuscript Draft", manuscript_review: "23 Manuscript Review" };
  for (const entry of (await pdfInventory(new FileRunStore(root))).filter(item => item.status !== "available")) {
    const row = section.split("\n").find(line => line.startsWith(`| ${names[entry.stageId]} |`) && line.includes(entry.latest!.logPath!));
    assert.ok(row && /\| failed \|/.test(row) && row.includes("XeLaTeX pass 1 ended with exit code 1."), `${entry.stageId} ${entry.kind}: ${row}`);
  }
  assert.match(text, /\(section 4: 4 of the task's PDFs not available now\)/);
  assert.equal(h.fetch.count, 2, "Journal-Fit Review and the Final Report; no PDF calls a model");
});

test("FP-D07 (M13a part D, design V5) characters missing from an available PDF are listed in the local part of the Final Report: a regenerate whose final pass reports a missing character gives a version that names it, with its code point and count; a manuscript PDF's in section 4 (c) the same way (review fix)", async t => {
  const copy = await copyServiceBase(t);
  const compiler = new RecordingCompiler();
  compiler.log = "Missing character: There is no ⁴ (U+2074) in font Latin Modern Roman 10 Regular!";
  const h = await startHarness(t, { appData: copy.appData, texCompiler: compiler.compile });
  await h.service.idle();
  assert.equal((await h.service.renderAgain(copy.taskId, "reference_intake", "regenerate")).ok, true);
  await h.service.idle();
  const lines = await indexOf(copy.root);
  assert.equal(lines.length, 2);
  const section = sectionOf(await versionText(copy.root, 2), LOCAL_CONCLUSION_SECTIONS.files);
  assert.match(section, /\(b\) Reading versions \(PDF\): 25 of 25 available\./);
  assert.match(section, /Available, with characters that no font of the reading version has \(missing from the PDF; the stage files keep them\):\n\n\| Stage \| Missing characters \|\n\| --- \| --- \|\n\| 01 Reference Intake \| ⁴ \(U\+2074\) ×1 \|/);
  assert.doesNotMatch(section, /no font of the manuscript PDF has/, "no manuscript PDF lacks a character yet");
  // Review fix (part D minor): a manuscript PDF whose latest attempt is available and lacks characters is listed in (c) the same way.
  compiler.log = "Missing character: There is no ⁵ (U+2075) in font Latin Modern Roman 10 Regular!\nMissing character: There is no ⁵ (U+2075) in font Latin Modern Roman 10 Regular!";
  assert.equal((await h.service.renderAgain(copy.taskId, "manuscript_review", "regenerate", "manuscript")).ok, true);
  await h.service.idle();
  assert.equal((await indexOf(copy.root)).length, 3);
  const third = sectionOf(await versionText(copy.root, 3), LOCAL_CONCLUSION_SECTIONS.files);
  assert.match(third, /\(c\) Manuscript PDFs: 2 of 2 available\./);
  const c = third.slice(third.indexOf("(c) "), third.indexOf("(d) "));
  assert.match(c, /\n\nAvailable, with characters that no font of the manuscript PDF has \(missing from the PDF; the manuscript files keep them\):\n\n\| Stage \| Missing characters \|\n\| --- \| --- \|\n\| 23 Manuscript Review \| ⁵ \(U\+2075\) ×2 \|\n\nThe source bundle of an attempt/);
  assert.doesNotMatch(c, /22 Manuscript Draft \| ⁵/, "only the manuscript PDF whose latest attempt lacks it");
  assert.equal(h.fetch.count, 0);
});
