// M13a part D: the local part of the Final Report (localConclusion.ts; implementation plan M13a item 4; design Part D, R14-R17, R19, V2,
// V3; decisions D22-D26). The engine layer (syncLocalConclusion on a task written directly, no queue: written at once; the lists of
// sections 2-4 row by row; a failed append of a version's line leaves no gap), then the service
// (the static rule, the versions a regenerate, a retry, an edit and a change outside the application give, the restart paths, a redo of the
// Final Report, the view and the file route). The fixed texts: the plan's Chinese labels verbatim, decision D17's sentence on author-written
// TeX verbatim and in section 4 (c) of every version, no wording that calls the work ready to submit. Every case checks that the Final Report the model wrote keeps its bytes. Engineering fixtures only: synthetic text, no model call
// unless a stage is delivered on purpose (scripted).
import assert from "node:assert/strict";
import { existsSync, promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { LIGHTWEIGHT_FLOW } from "../../src/generated/lightweightFlow.generated.js";
import { callPaths } from "../../src/lightweight/calls.js";
import type { DeliveryRecord } from "../../src/lightweight/commit.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import { currentBuildIdentity } from "../../src/lightweight/identity.js";
import { createLinkedRun } from "../../src/lightweight/linkedRun.js";
import {
  AFTER_REVIEW_NOTE, AUTHOR_TEX_NOT_A_BOUNDARY, collectLocalFacts, COMPLETE_FINISH_REASONS, FinalDirectoryWriter, LOCAL_CONCLUSION_PREAMBLE, LOCAL_CONCLUSION_SECTIONS,
  LOCAL_CONCLUSION_TITLE, localConclusionMarkdown, NOT_LISTED_AFTER_REVIEW, NOT_PEER_REVIEW, OUTSIDE_TRUNCATION, PRE_SUBMISSION_CHECKLIST, syncLocalConclusion,
  TRUNCATED_FINISH_REASONS,
} from "../../src/lightweight/localConclusion.js";
import { finalReportDeliveryOf, LOCAL_CONCLUSION_RENDERER, LOCAL_CONCLUSIONS_INDEX } from "../../src/lightweight/localConclusionIndex.js";
import { REDO_HISTORY_PATH, REDO_INTENT_PATH } from "../../src/lightweight/redoHistory.js";
import { LightweightTasks } from "../../src/lightweight/service/tasks.js";
import { stageDirectory, type StageId } from "../../src/lightweight/stages.js";
import { FileRunStore, type StoreMutation } from "../../src/lightweight/store.js";
import type { CallMeta, RunState } from "../../src/lightweight/types.js";
import {
  assertVersions, constructedFlow, copyServiceBase, finalFiles, indexOf, LOCAL_FIXTURE, minute, sectionOf, serviceBase, versionText,
} from "./helpers/localConclusion.js";
import { LW, startHarness } from "./helpers/lightweightHttp.js";
import { afterFinalReport, RecordingCompiler, serviceWithTask, sha256 } from "./helpers/manuscriptPdf.js";
import { afterManuscriptReview, FR, JFR, manuscriptAnswer, paperPath } from "./helpers/manuscriptMatrix.js";
import { deferred, ScriptedProvider, waitFor } from "./helpers/scriptedProvider.js";
import { structuredAnswer } from "./helpers/scriptedTools.js";
import { CRASHED_PID, readDelivery, readJsonLines, readState, restart, snapshotChanges, snapshotTree, tempDirectory } from "./helpers/taskFixture.js";

const ENGINE_SOURCE = fileURLToPath(new URL("../../src/lightweight/engine.ts", import.meta.url));
const sync = (root: string, now = minute(50)) => syncLocalConclusion(root, { now, trigger: "direct" });
const frFiles = async (root: string) => {
  const record = JSON.parse(await fs.readFile(path.join(root, stageDirectory(FR), "delivery.json"), "utf8")) as { bodyPath: string; rawAnswerPaths: string[]; fileSha256: Record<string, string> };
  const out: Record<string, string> = {};
  for (const relative of [record.bodyPath, `${stageDirectory(FR)}/delivery.json`, ...record.rawAnswerPaths]) out[relative] = sha256(await fs.readFile(path.join(root, ...relative.split("/"))));
  assert.equal(out[record.bodyPath], record.fileSha256[record.bodyPath], "the Final Report's body is the bytes its delivery recorded");
  return out;
};
/** Phrases that would call the work ready to submit (charter 3): none may appear, except the preamble's negated sentence. */
const READINESS = [/ready (?:for|to) (?:submit|submission|publication|publish)/i, /submission[- ]ready/i, /publishable/i, /\bacceptance probability\b/i, /可投稿/, /可以投稿/];

test("M13a part D (design R19, D22): the writer refuses every path outside final/ before writing; the plan's Chinese labels stand verbatim; the finish-reason sets are engine.ts's; the fixed texts call nothing ready to submit", async t => {
  const root = await constructedFlow(t);
  const before = await snapshotTree(root);
  const writer = new FinalDirectoryWriter(new FileRunStore(root));
  for (const refused of ["stages/25-final_report/body.md", "final", "final/../run/state.json", "Final/x.md", "run/activity.jsonl", "presentations/25-final_report/status.json", "./final/x.md", "final//x.md"])
    await assert.rejects(writer.writeText(refused, "x"), /writes only inside final\//, refused);
  await assert.rejects(writer.appendLine("run/events.jsonl", "{}"), /writes only inside final\//);
  await assert.rejects(writer.remove(`${stageDirectory(FR)}/body.md`), /writes only inside final\//);
  assert.deepEqual(snapshotChanges(before, await snapshotTree(root)), [], "nothing was written");
  await writer.writeText("final/probe.md", "x");
  assert.equal(await fs.readFile(path.join(root, "final", "probe.md"), "utf8"), "x");

  assert.equal(LOCAL_CONCLUSION_TITLE, "# Final Report — local part (本地生成 / generated locally)");
  assert.ok(AFTER_REVIEW_NOTE.startsWith("按登记时间机械列出，不代表内容判断 "), "the plan's wording of the list, verbatim");
  assert.equal(NOT_PEER_REVIEW, "An automated review is not external or independent peer review.");
  assert.match(OUTSIDE_TRUNCATION, /not visible to the application/);
  // Decision D17 as the coordinator ruled it (the local part is one of the three places that say it), verbatim; its last sentences as
  // the ruling on N21 left the tools (the file tools do not open a manuscript PDF attempt, tools.sources.test.ts; the python tool is not
  // sandboxed, so nothing says that what TeX reads can never reach a model).
  assert.equal(AUTHOR_TEX_NOT_A_BOUNDARY, "A REVTeX manuscript is compiled as its author wrote it. Before a compile the application scans the manuscript "
    + "files, and the files they `\\input` or `\\include`, for the file names given to `\\input`, `\\include`, `\\includegraphics` and `\\bibliography`; "
    + "a name written as an absolute path, beginning with `~`, holding a `$` or with a `..` part fails the attempt, and nothing is compiled. This "
    + "mechanical scan is not a security boundary: TeX written by an author can read other files of this computer (a name built by a macro, for "
    + "example, is not seen by the scan). What TeX reads goes into the local PDF and its compile log in this task. The application puts neither "
    + "into a model's request, and the file tools a model is offered (list_files, read_file, extract_source) neither list nor open them; a program "
    + "run with the python tool, though, is not sandboxed and can read any file the application can, these among them.");
  const source = await fs.readFile(ENGINE_SOURCE, "utf8");
  const setOf = (name: string) => JSON.parse(`[${new RegExp(`const ${name} = new Set\\(\\[([^\\]]*)\\]\\)`).exec(source)![1]}]`) as string[];
  assert.deepEqual([...COMPLETE_FINISH_REASONS], setOf("COMPLETE_FINISH_REASONS"));
  assert.deepEqual([...TRUNCATED_FINISH_REASONS], setOf("TRUNCATED_FINISH_REASONS"));
  for (const text of [LOCAL_CONCLUSION_PREAMBLE, NOT_LISTED_AFTER_REVIEW, OUTSIDE_TRUNCATION, AUTHOR_TEX_NOT_A_BOUNDARY, ...PRE_SUBMISSION_CHECKLIST])
    for (const pattern of READINESS) assert.ok(!pattern.test(text), `${pattern} in ${text}`);
});

test("M13a part D (design R14, R16, R19, V2; decisions D23, D25): with the Final Report delivered and no redo pending, a sync writes version 1 (the file, its line, one activity entry) and nothing else; the same facts write nothing again, whatever the clock; the bytes follow from the facts alone; the Final Report keeps its bytes", async t => {
  const before24 = await constructedFlow(t, { delivered: 24 });
  const untouched = await snapshotTree(before24);
  assert.deepEqual(await sync(before24), { kind: "not_due", reason: "the Final Report is not delivered" });
  assert.deepEqual(snapshotChanges(untouched, await snapshotTree(before24)), [], "nothing before the Final Report");

  const root = await constructedFlow(t);
  const store = new FileRunStore(root);
  await store.writeJson("run/redo-intent.json", { status: "pending", stageId: "final_report", redoId: "redo-fixture" });
  const redo = await sync(root);
  assert.equal(redo.kind, "not_due");
  assert.match((redo as { reason: string }).reason, /the redo of 25 Final Report is pending/);
  await fs.rm(path.join(root, "run", "redo-intent.json"));

  const fr = await frFiles(root);
  const tree = await snapshotTree(root);
  const written = await sync(root, minute(50));
  assert.equal(written.kind, "written");
  const changed = snapshotChanges(tree, await snapshotTree(root));
  assert.deepEqual(changed.filter(name => !name.startsWith("final/") && name !== "run/activity.jsonl" && name !== "run/"), [], `only final/ and the activity entry: ${changed.join(", ")}`);
  assert.deepEqual(await frFiles(root), fr, "the Final Report's body, delivery record and raw answer are unchanged");
  const [line] = await assertVersions(root, 1);
  const build = currentBuildIdentity();
  assert.deepEqual({ ...line, sha256: undefined, factsSha256: undefined }, { schemaVersion: 1, n: 1, path: "final/local-conclusion-1.md", sha256: undefined, factsSha256: undefined,
    frDelivery: { deliveredAt: minute(25), callIds: ["call-00000000-0000-4000-8000-000000000025"], bodyPath: `${stageDirectory(FR)}/body.md`, inherited: false },
    trigger: "direct", generatedAt: minute(50), renderer: LOCAL_CONCLUSION_RENDERER, definitionVersion: build.definitionVersion, releaseFingerprint: build.releaseFingerprint });
  assert.match(line.factsSha256, /^[0-9a-f]{64}$/);
  const activity = (await readJsonLines<{ kind: string; detail: string }>(root, "run/activity.jsonl")).filter(entry => entry.kind === "local_conclusion");
  assert.equal(activity.length, 1);
  assert.match(activity[0].detail, /version 1, was written to final\/local-conclusion-1\.md .*no model was called; trigger direct/);

  // The same facts: nothing is written, at any time.
  const quiet = await snapshotTree(root);
  assert.deepEqual(await sync(root, minute(59)), { kind: "unchanged", n: 1, path: "final/local-conclusion-1.md" });
  assert.deepEqual(snapshotChanges(quiet, await snapshotTree(root)), []);

  // The Markdown: the sections in order, "records as of" the latest fact (never the clock), no wording of readiness; another task with
  // the same records, synced at another time, has the same bytes.
  const text = await versionText(root, 1);
  let at = -1;
  for (const heading of Object.values(LOCAL_CONCLUSION_SECTIONS)) { const next = text.indexOf(`\n${heading}\n`); assert.ok(next > at, heading); at = next; }
  assert.ok(text.startsWith(`${LOCAL_CONCLUSION_TITLE}\n\n${LOCAL_CONCLUSION_PREAMBLE}`));
  assert.match(text, new RegExp(`Records as of ${minute(25).replaceAll(".", "\\.")}\\. Version 1 of this local part`));
  assert.ok(!text.includes(minute(50)), "the wall clock is not in the text");
  for (const pattern of READINESS) assert.ok(!pattern.test(text), String(pattern));
  assert.equal(text.match(/can be submitted/g)?.length, 1, "only the preamble's negated sentence");
  assert.match(text, /- Delivered: 25 of 25 stages \(25 in this run\)\. The run state is flow_complete\./);
  assert.match(text, /\(b\) Reading versions \(PDF\): 0 of 25 available\./, "an engine-layer task has no PDF: each is listed as not available");
  assert.ok(text.includes(NOT_PEER_REVIEW) && text.includes(OUTSIDE_TRUNCATION));
  // Decision D17's sentence closes section 4 (c) of every version: here after a manuscript PDF that is pending, and (the same facts
  // without the manuscript PDF) in a task that registered no manuscript.
  const fourC = (markdown: string) => { const files = sectionOf(markdown, LOCAL_CONCLUSION_SECTIONS.files); return files.slice(files.indexOf("(c) "), files.indexOf("(d) ")); };
  assert.ok(fourC(text).startsWith("(c) Manuscript PDFs: 0 of 1 available.") && fourC(text).endsWith(`it is not kept in the task.\n\n${AUTHOR_TEX_NOT_A_BOUNDARY}\n\n`), fourC(text));
  const facts = await collectLocalFacts(store, { state: await readState(root), frDelivery: finalReportDeliveryOf(await store.readJson(`${stageDirectory(FR)}/delivery.json`), false)! },
    { now: minute(50) });
  assert.equal(fourC(localConclusionMarkdown({ ...facts, pdfs: facts.pdfs.filter(pdf => pdf.kind !== "manuscript") }, { n: 1, earlier: [] })),
    `(c) Manuscript PDFs: none (no delivery registered a manuscript).\n\n${AUTHOR_TEX_NOT_A_BOUNDARY}\n\n`);
  assert.match(text, /- 24 Journal-Fit Review: Review mode \(constructed\): journal_fit_review answered by fixture-model/);
  const other = await constructedFlow(t);
  assert.equal((await sync(other, minute(58))).kind, "written");
  assert.equal(await versionText(other, 1), text, "the same records give the same bytes (the task id and the clock are not in them)");

  // A rejection recorded after the Final Report (a page's click on a finished task) is not among the facts: nothing new.
  await store.appendLine("run/events.jsonl", JSON.stringify({ at: minute(55), kind: "rejection", class: "format_or_representation", checkId: "operation-input-invalid", origin: "user",
    stageId: null, detail: "A constructed rejection after the Final Report." }));
  assert.equal((await sync(root, minute(56))).kind, "unchanged");
  // A file at the next number holding other bytes (left by a sync that stopped while the facts were others) is never overwritten: the new
  // version takes the next free number.
  await fs.writeFile(path.join(root, "final", "local-conclusion-2.md"), "Other bytes.\n");
  await store.appendLine("run/files.jsonl", JSON.stringify({ schemaVersion: 1, event: "registered", fileId: "file-00000000-0000-4000-8000-000000000009", path: "uploads/after.txt",
    origin: "user_provided", requestedBy: "user", originalName: "after.txt", mediaType: "text/plain", bytes: 1, sha256: "c".repeat(64), at: minute(57) }));
  const third = await sync(root, minute(58));
  assert.deepEqual({ kind: third.kind, n: (third as { n: number }).n }, { kind: "written", n: 3 });
  assert.equal(await fs.readFile(path.join(root, "final", "local-conclusion-2.md"), "utf8"), "Other bytes.\n");
  assert.deepEqual((await indexOf(root)).map(line => line.n), [1, 3]);
  assert.equal(await versionText(root, 1), text, "version 1 is unchanged");
});

test("M13a part D (design R15, the versions run on; review fix): when the append of a version's line fails, the file the same sync wrote is removed, so the next version, with other facts, takes its number; when the line got in before the append was reported failed, the file stays", async t => {
  const root = await constructedFlow(t);
  const store = new FileRunStore(root);
  assert.equal((await sync(root)).kind, "written");
  const register = (n: number, at: string) => store.appendLine("run/files.jsonl", JSON.stringify({ schemaVersion: 1, event: "registered", fileId: `file-00000000-0000-4000-8000-00000000001${n}`,
    path: `uploads/after-${n}.txt`, origin: "user_provided", requestedBy: "user", originalName: `after-${n}.txt`, mediaType: "text/plain", bytes: 1, sha256: "c".repeat(64), at }));
  await register(1, minute(51));
  const failing = { beforeWrite: (relative: string, mutation: StoreMutation) => {
    if (relative === LOCAL_CONCLUSIONS_INDEX && mutation === "append") throw Object.assign(new Error("injected failure of the index append"), { code: "EIO" });
  } };
  await assert.rejects(syncLocalConclusion(root, { now: minute(52), trigger: "direct", store: failing }), /injected failure of the index append/);
  assert.deepEqual(await finalFiles(root), ["local-conclusion-1.md", "local-conclusions.jsonl"], "the file of the version whose line failed is removed");
  // The facts change before the next sync: it takes number 2 (no gap, no file outside the index).
  await register(2, minute(53));
  const next = await sync(root, minute(54));
  assert.deepEqual({ kind: next.kind, n: (next as { n: number }).n, reused: (next as { reused: boolean }).reused }, { kind: "written", n: 2, reused: false });
  await assertVersions(root, 2);
  assert.match(await versionText(root, 2), /uploads\/after-2\.txt/);

  // The line got in and the append was reported failed after it (store.ts openForAppend): its version is indexed, so its file stays.
  await register(3, minute(55));
  const appendLine = FileRunStore.prototype.appendLine;
  FileRunStore.prototype.appendLine = async function (this: FileRunStore, relative: string, line: string, options?: { durable?: boolean }) {
    await appendLine.call(this, relative, line, options);
    if (relative === LOCAL_CONCLUSIONS_INDEX) throw new Error("injected failure after the line got in");
  };
  try { await assert.rejects(sync(root, minute(56)), /injected failure after the line got in/); }
  finally { FileRunStore.prototype.appendLine = appendLine; }
  await assertVersions(root, 3);
  assert.equal((await sync(root, minute(57))).kind, "unchanged");
});

test("M13a part D (design R14; plan item 4): the technical pauses and exits, whether the run is paused now, the incomplete deliveries, the answers joined from continuations, the wrap-up requests, the truncated and unrecognised finish reasons, the files a delivery record lists that are missing on disk and the unterminated file blocks are listed row by row; a task with none of them says so", async t => {
  const notes = `${stageDirectory("literature_survey")}/files/notes.md`;
  const table = `${stageDirectory("data_intake_validation")}/files/table.csv`;
  const root = await constructedFlow(t, { files: {
    literature_survey: [{ name: "notes.md", content: `${LOCAL_FIXTURE}\nA block the answer did not close.\n`, terminated: false }],
    data_intake_validation: [{ name: "table.csv", content: "a,b\n1,2\n" }],
  } });
  const clean = await constructedFlow(t);
  const store = new FileRunStore(root);
  const exec = stageDirectory("derivation_execution");
  const first = "call-00000000-0000-4000-8000-000000000014", second = "call-00000000-0000-4000-8000-000000000114", program = "call-00000000-0000-4000-8000-000000000019";
  // A technical pause of stage 14 and the exit taken from it.
  const pauseAt = "2026-10-04T10:13:30.000Z", exitAt = "2026-10-04T10:13:40.000Z";
  await store.appendLine("run/events.jsonl", JSON.stringify({ at: pauseAt, kind: "technical_pause", class: "technical_condition", cause: "provider_unavailable",
    stageId: "derivation_execution", detail: "A constructed pause: the provider did not answer." }));
  await store.appendLine("run/events.jsonl", JSON.stringify({ at: exitAt, kind: "exit", class: "user_action", exitId: "retry", cause: "provider_unavailable",
    stageId: "derivation_execution", detail: "A constructed exit." }));
  // Stage 14 delivered as incomplete from two segments: the first truncated, the second a wrap-up request, truncated too.
  const meta = await store.readJson<CallMeta>(callPaths(first).meta);
  await store.writeJson(callPaths(first).meta, { ...meta, receipt: { ...meta.receipt!, finishReason: "length" } });
  await store.writeJson(callPaths(second).meta, { ...meta, callId: second, wrapUp: "incomplete_after_continuations",
    receipt: { ...meta.receipt!, finishReason: "length", providerFinishReason: "max_output_tokens" } });
  await store.writeJson(callPaths(second).inputs, { schemaVersion: 1, callId: second, stageId: "derivation_execution", requestShape: "full", entries: [] });
  await store.writeText(callPaths(second).answer, `${LOCAL_FIXTURE}\nThe second segment.\n`);
  await store.writeText(`${exec}/answer-spliced.txt`, `${LOCAL_FIXTURE}\nThe joined answer.\n`);
  const record = await store.readJson<DeliveryRecord>(`${exec}/delivery.json`);
  await store.writeJson(`${exec}/delivery.json`, { ...record, incomplete: true, callIds: [first, second], stageCallIds: [first, second],
    rawAnswerPaths: [callPaths(first).answer, callPaths(second).answer], splicedAnswerPath: `${exec}/answer-spliced.txt` });
  // A finish reason the engine does not recognize (stage 19).
  const programMeta = await store.readJson<CallMeta>(callPaths(program).meta);
  await store.writeJson(callPaths(program).meta, { ...programMeta, receipt: { ...programMeta.receipt!, finishReason: "content_filter", providerFinishReason: "SAFETY" } });
  // A delivered file gone from disk.
  await fs.rm(path.join(root, ...table.split("/")));
  for (const task of [root, clean]) assert.equal((await sync(task)).kind, "written");
  const text = await versionText(root, 1);

  assert.match(sectionOf(text, LOCAL_CONCLUSION_SECTIONS.flow), /^- Delivered as incomplete: 14 Derivation Execution\.$/m);
  assert.equal(sectionOf(text, LOCAL_CONCLUSION_SECTIONS.pauses), [LOCAL_CONCLUSION_SECTIONS.pauses, "",
    "| Time | Record | Stage | Cause or exit | Detail |", "| --- | --- | --- | --- | --- |",
    `| ${pauseAt} | technical_pause | 14 Derivation Execution | provider_unavailable | A constructed pause: the provider did not answer. |`,
    `| ${exitAt} | exit | 14 Derivation Execution | exit retry (provider_unavailable) | A constructed exit. |`, "",
    "The run is not paused now (flow_complete).", "", ""].join("\n"));
  assert.equal(sectionOf(text, LOCAL_CONCLUSION_SECTIONS.incomplete), [LOCAL_CONCLUSION_SECTIONS.incomplete, "",
    "- Deliveries recorded as incomplete: 14 Derivation Execution.",
    `- Answers joined from continuations: 14 Derivation Execution (2 segments, ${exec}/answer-spliced.txt).`,
    `- Wrap-up requests: 14 Derivation Execution ${second} (incomplete_after_continuations).`, "",
    "Calls whose finish reason reports a truncated answer, or is not one the engine recognizes:", "",
    "| Stage | Call | Status | Finish reason | As the provider reported it | Reading |", "| --- | --- | --- | --- | --- | --- |",
    `| 14 Derivation Execution | ${first} | received | length | - | truncated |`,
    `| 14 Derivation Execution | ${second} | received | length | max_output_tokens | truncated |`,
    `| 19 Program Execution | ${program} | received | content_filter | SAFETY | not recognized |`, "",
    OUTSIDE_TRUNCATION, "", ""].join("\n"));
  const part = (markdown: string, from: string, to?: string) => {
    const files = sectionOf(markdown, LOCAL_CONCLUSION_SECTIONS.files);
    return files.slice(files.indexOf(from), to === undefined ? undefined : files.indexOf(to));
  };
  assert.equal(part(text, "(a) ", "(b) "), ["(a) Files a delivery record of this run lists that are not on disk now:", "",
    "| Stage | File |", "| --- | --- |", `| 12 Data Intake Validation | ${table} |`, "", ""].join("\n"));
  assert.equal(part(text, "(d) "), ["(d) File blocks not terminated (registered as given):", "",
    "| Stage | File | Block |", "| --- | --- | --- |", `| 04 Literature Survey | ${notes} | file |`, "", ""].join("\n"));

  // A task with none of them: each list says so.
  const none = await versionText(clean, 1);
  assert.match(sectionOf(none, LOCAL_CONCLUSION_SECTIONS.flow), /^- Delivered as incomplete: none\.$/m);
  assert.ok(sectionOf(none, LOCAL_CONCLUSION_SECTIONS.pauses).includes("No technical pause or exit is recorded in run/events.jsonl.\n\nThe run is not paused now (flow_complete)."));
  assert.equal(sectionOf(none, LOCAL_CONCLUSION_SECTIONS.incomplete), [LOCAL_CONCLUSION_SECTIONS.incomplete, "",
    "- Deliveries recorded as incomplete: none.", "- Answers joined from continuations: none.", "- Wrap-up requests: none.", "",
    "No call's finish reason reports a truncated answer or is one the engine does not recognize.", "", OUTSIDE_TRUNCATION, "", ""].join("\n"));
  assert.equal(part(none, "(a) ", "(b) "), "(a) Files a delivery record of this run lists that are not on disk now:\n\nNone.\n\n");
  assert.equal(part(none, "(d) "), "(d) File blocks not terminated (registered as given):\n\nNone.\n\n");
});

test("M13a part D (decision D22; part C): appendix A.8 of a service-built version is part C's table with the plan's label 未能匹配 before \"not matched\", and the checklist counts its rows not matched", async () => {
  const base = await serviceBase();
  const text = await versionText(path.join(base.appData, "lightweight", "tasks", base.taskId), 1);
  const a8 = text.slice(text.indexOf("### A.8 "), text.indexOf("### A.9 "));
  const rows = a8.split("\n").filter(line => line.startsWith("| ") && !line.startsWith("| Reference |") && !line.startsWith("| --- |"));
  const notMatched = rows.filter(line => line.includes(" | 未能匹配 (not matched) | "));
  assert.ok(notMatched.length > 0 && rows.length >= notMatched.length, a8);
  assert.ok(!/\| not matched \|/.test(a8), "never the English label alone");
  assert.match(text, new RegExp(`appendix A\\.8: ${notMatched.length} of ${rows.length} rows not matched to this task's records`));
});

test("M13a part D (decision D17, the coordinator's ruling): a version of a task that compiled a REVTeX manuscript says in section 4 (c), once, that it was compiled as written and that the scan of author-written TeX is not a security boundary", async () => {
  const base = await serviceBase();
  const text = await versionText(path.join(base.appData, "lightweight", "tasks", base.taskId), 1);
  const files = sectionOf(text, LOCAL_CONCLUSION_SECTIONS.files);
  const c = files.slice(files.indexOf("(c) "), files.indexOf("(d) "));
  assert.match(c, /^\| 23 Manuscript Review \| available \| revtex, stages\/23-manuscript_review\/files\/paper\.tex \|/m, c);
  assert.ok(c.includes(`it is not kept in the task.\n\n${AUTHOR_TEX_NOT_A_BOUNDARY}\n\n`), c);
  assert.equal(text.split(AUTHOR_TEX_NOT_A_BOUNDARY).length, 2, "once in the version");
  assert.match(AUTHOR_TEX_NOT_A_BOUNDARY, /This mechanical scan is not a security boundary: TeX written by an author can read other files of this computer/);
});

test("M13a part D (V3; decision D24): what section 6 lists depends on registration times only: two tasks that differ only in the text of the revision record and the issues files list the same bytes; a change of those texts after the Final Report gives no new version", async t => {
  const one = await constructedFlow(t, { issues: `${LOCAL_FIXTURE}\nIssue one.\n`, revisionRecord: `${LOCAL_FIXTURE}\nRevision record one.\n` });
  const two = await constructedFlow(t, { issues: `${LOCAL_FIXTURE}\nA longer and entirely different issue text of the second task.\n`, revisionRecord: `${LOCAL_FIXTURE}\nRevision record two, longer.\n` });
  for (const root of [one, two]) assert.equal((await sync(root)).kind, "written");
  const listOf = async (root: string) => sectionOf(await versionText(root, 1), LOCAL_CONCLUSION_SECTIONS.afterReview);
  assert.equal(await listOf(one), await listOf(two));
  // The texts change after the Final Report: nothing new.
  await fs.writeFile(path.join(one, "run", "revision-record.md"), `${LOCAL_FIXTURE}\nRewritten after the Final Report.\n`);
  for (const stageId of ["manuscript_review", "journal_fit_review", "final_report"] as StageId[]) await fs.writeFile(path.join(one, stageDirectory(stageId), "issues-and-revisions.md"), "Rewritten.\n");
  assert.equal((await sync(one)).kind, "unchanged");
  assert.equal(await listOf(one), await listOf(two));
});

test("M13a part D (V3 through the engine): the revision record and an issues file changed before the Final Report is delivered and again after it: section 6 is the same bytes as a control run's, and the change after it gives no new version", async t => {
  // The shared fixture delivered the Manuscript Review at the wall clock of the process that built it, so the two later deliveries take
  // fixed times after that one (second review fix: fixed times of a set day, minute(40) and minute(41), came before it once the wall clock
  // had passed them, and the cutoff then fell on the Manuscript Review).
  const base = await afterManuscriptReview();
  const jfrAt = new Date(Date.parse((await readDelivery(base, "manuscript_review")).deliveredAt) + 60_000).toISOString();
  const frAt = new Date(Date.parse(jfrAt) + 60_000).toISOString();
  const runs: string[] = [];
  for (const changed of [true, false]) {
    const parent = await tempDirectory(t);
    const root = path.join(parent, path.basename(base));
    await fs.cp(base, root, { recursive: true });
    let now = jfrAt;
    const provider = new ScriptedProvider(request => ({ finishReason: "stop", text: request.stageId === JFR
      ? structuredAnswer({ body: `${LOCAL_FIXTURE}\nJournal-fit review.\n`, issues: [`${LOCAL_FIXTURE}\nAn issue of the review.\n`] })
      : `${LOCAL_FIXTURE}\nThe Final Report.\n` }));
    const engine = await restart(root, { provider, clock: () => new Date(now) });
    assert.equal((await engine.advance()).rejection, undefined);
    if (changed) {
      await fs.appendFile(path.join(root, "run", "revision-record.md"), "\nA line added outside the application before the Final Report.\n");
      await fs.writeFile(path.join(root, stageDirectory(JFR), "issues-and-revisions.md"), "Rewritten before the Final Report.\n");
    }
    now = frAt;
    assert.equal((await engine.advance()).rejection, undefined);
    assert.equal((await readState(root)).machine.kind, "flow_complete");
    assert.equal((await sync(root)).kind, "written");
    runs.push(root);
  }
  const [changed, control] = runs;
  const listOf = async (root: string) => sectionOf(await versionText(root, 1), LOCAL_CONCLUSION_SECTIONS.afterReview);
  assert.equal(await listOf(changed), await listOf(control));
  assert.match(await listOf(changed), new RegExp(`Cutoff: ${jfrAt.replaceAll(".", "\\.")}, the delivery of 24 Journal-Fit Review`));
  await fs.appendFile(path.join(changed, "run", "revision-record.md"), "\nAnother line, after the Final Report.\n");
  await fs.writeFile(path.join(changed, stageDirectory(JFR), "issues-and-revisions.md"), "Rewritten after the Final Report.\n");
  assert.equal((await sync(changed)).kind, "unchanged");
});

test("M13a part D (decision D24): the cutoff is the latest delivered review stage; its own delivery is listed and marked; changes and registrations after it are listed, those before it and other kinds are not; marks of no longer used apart; the fixed notes verbatim; with no review stage's time readable there is no cutoff and everything is listed", async t => {
  const root = await constructedFlow(t, { files: { manuscript_review: [{ name: "paper.tex", content: "% fixture\n", manuscript: true }] } });
  const store = new FileRunStore(root);
  const after = "2026-10-04T10:24:30.000Z";
  const edit = (kind: string, file: string, at: string, version: number | null, scope: string) => store.appendLine("run/edits.jsonl", JSON.stringify({ schemaVersion: 1, editId: `edit-${kind}-${at}`, kind,
    path: file, scope, stageId: null, version, versionPath: version ? `${file}.v${version}` : null, sha256: "a".repeat(64), bytes: 1, editor: kind === "edit" ? "user" : kind === "external_edit" ? "external" : "engine", at, previousSha256: null }));
  await edit("edit", `${stageDirectory("manuscript_draft")}/body.md`, minute(20), 2, `manuscript_draft@${minute(22)}`);
  await edit("external_edit", `${stageDirectory("manuscript_review")}/files/paper.tex`, after, 2, `manuscript_review@${minute(23)}`);
  await edit("redo_restore", "run/current-research.md", minute(26), 3, "research-note@x");
  await edit("baseline", `${stageDirectory("final_report")}/body.md`, minute(26), null, `final_report@${minute(25)}`);
  await edit("original", `${stageDirectory("journal_fit_review")}/body.md`, minute(26), 1, `journal_fit_review@${minute(24)}`);
  const register = (fileId: string, file: string, at: string) => store.appendLine("run/files.jsonl", JSON.stringify({ schemaVersion: 1, event: "registered", fileId, path: file, origin: "user_provided",
    requestedBy: "user", originalName: path.basename(file), mediaType: "text/plain", bytes: 1, sha256: "b".repeat(64), at }));
  await register("file-00000000-0000-4000-8000-000000000001", "uploads/early.txt", minute(10));
  await register("file-00000000-0000-4000-8000-000000000002", "uploads/late.txt", after);
  await store.appendLine("run/files.jsonl", JSON.stringify({ schemaVersion: 1, event: "unused", fileId: "file-00000000-0000-4000-8000-000000000001", path: "uploads/early.txt", requestedBy: "user", at: minute(26) }));
  assert.equal((await sync(root)).kind, "written");
  const list = sectionOf(await versionText(root, 1), LOCAL_CONCLUSION_SECTIONS.afterReview);
  assert.ok(list.startsWith(`${LOCAL_CONCLUSION_SECTIONS.afterReview}\n\n${AFTER_REVIEW_NOTE}\n`));
  assert.match(list, new RegExp(`Cutoff: ${minute(24).replaceAll(".", "\\.")}, the delivery of 24 Journal-Fit Review, the latest delivered of the review stages 15 Derivation Review, 20 Computation Review, 23 Manuscript Review, 24 Journal-Fit Review\\.`));
  assert.ok(list.includes(`| ${minute(24)} | 24 Journal-Fit Review (the last review stage's own delivery) | ${stageDirectory("journal_fit_review")}/body.md | 1 (as delivered) |`));
  assert.ok(list.includes(`| ${minute(25)} | 25 Final Report | ${stageDirectory("final_report")}/body.md | 1 (as delivered) |`));
  assert.ok(!list.includes("23 Manuscript Review |"), "a delivery before the cutoff is not listed");
  assert.ok(list.includes(`| ${after} | ${stageDirectory("manuscript_review")}/files/paper.tex | changed outside the application | 2 |`));
  assert.ok(list.includes(`| ${minute(26)} | run/current-research.md | restored by a redo | 3 |`));
  assert.ok(!list.includes(`${stageDirectory("manuscript_draft")}/body.md`) && !list.includes("| original") && !/\| baseline/.test(list), "an edit before the cutoff, a baseline and an original are not listed");
  assert.ok(list.includes(`| ${after} | uploads/late.txt | user_provided | user |`) && !list.includes(`| ${minute(10)} | uploads/early.txt`), "a registration before the cutoff is not listed");
  assert.ok(list.includes("Task files marked as no longer used (run/files.jsonl):") && list.includes(`| ${minute(26)} | uploads/early.txt | user_provided |`));
  assert.ok(list.trimEnd().endsWith(NOT_LISTED_AFTER_REVIEW));
  assert.ok(!/\.pdf|\.tex \|.*TeX|events\.jsonl \||activity\.jsonl \|/.test(list.replace(NOT_LISTED_AFTER_REVIEW, "")), "no derived file or local record is listed");
  assert.match(await versionText(root, 1), /Look at what section 6 lists as registered after the last review \(5 in all\)/, "the checklist's count: two deliveries, two changes, one registration");

  // No review stage's delivery time can be read: no cutoff, everything listed, and the four are named.
  const unreadable = await constructedFlow(t);
  for (const stageId of ["derivation_review", "computation_review", "manuscript_review", "journal_fit_review"] as StageId[])
    await fs.writeFile(path.join(unreadable, stageDirectory(stageId), "delivery.json"), "{");
  assert.equal((await sync(unreadable)).kind, "written");
  const text = await versionText(unreadable, 1);
  const none = sectionOf(text, LOCAL_CONCLUSION_SECTIONS.afterReview);
  assert.match(none, /Cutoff: none\. No delivery of a review stage .* has a delivery time that could be read, so everything registered is listed\./);
  assert.match(none, /The delivery time of 15 Derivation Review, 20 Computation Review, 23 Manuscript Review, 24 Journal-Fit Review could not be read/);
  assert.ok(none.includes(`| ${minute(1)} | 01 Reference Intake | ${stageDirectory("reference_intake")}/body.md |`), "from the first delivery on");
  assert.match(sectionOf(text, "### A.9 Records that could not be read").replace(/\n## [\s\S]*$/, ""), /stages\/15-derivation_review\/delivery\.json: it is not JSON/);
  assert.ok(!text.includes(path.dirname(unreadable)), "no absolute path of this machine");
});

test("M13a part D (decision D24, charter 11): in a linked run the cutoff may be an inherited review stage's delivery, marked as such, and the inherited stages are listed with the task that delivered them; final/ is never inherited", async t => {
  const origin = path.join(await tempDirectory(t), path.basename(await afterFinalReport()));
  await fs.cp(await afterFinalReport(), origin, { recursive: true });
  assert.equal((await sync(origin)).kind, "written", "the origin's own local part");
  const tasksRoot = await tempDirectory(t);
  const created = await createLinkedRun(origin, { boundaryStageId: JFR }, { tasksRoot });
  assert.ok(!("problems" in created));
  const root = path.join(tasksRoot, created.taskId);
  assert.ok(!existsSync(path.join(root, "final")) && !existsSync(path.join(root, "inherited", "final")), "final/ is not inherited");
  assert.deepEqual(await sync(root), { kind: "not_due", reason: "the Final Report is not delivered" });
  const engine = await LightweightEngine.open(root, { provider: new ScriptedProvider(manuscriptAnswer) });
  for (let step = 0; step < 4 && (await readState(root)).machine.kind !== "flow_complete"; step++) assert.equal((await engine.advance()).rejection, undefined);
  assert.equal((await readState(root)).machine.kind, "flow_complete");
  assert.equal((await sync(root)).kind, "written");
  const text = await versionText(root, 1);
  const originId = path.basename(origin);
  assert.match(text, new RegExp(`- Delivered: 25 of 25 stages \\(1 in this run, 24 inherited from ${originId}\\)`));
  assert.match(sectionOf(text, LOCAL_CONCLUSION_SECTIONS.afterReview), /Cutoff: [^,]+, the delivery of 24 Journal-Fit Review \(inherited\),/);
  assert.match(sectionOf(text, LOCAL_CONCLUSION_SECTIONS.afterReview), /\| 24 Journal-Fit Review \(the last review stage's own delivery\) \(inherited\) \| inherited\/stages\/24-journal_fit_review\/body\.md \|/);
  assert.ok(text.includes(`(as its delivery record names it; delivered in ${originId})`));
  assert.match(text, new RegExp(`Origin ${originId}, boundary 24 Journal-Fit Review`));
  assert.match(text, /- 24 Journal-Fit Review \(inherited\): Review mode \(recorded locally from the call records\)/);
  assert.equal((await indexOf(root))[0].frDelivery.inherited, false);
});

test("M13a part D (design Part D, the static rule; decision D25): through the service the Final Report's delivery queues its reading version, and the local part waits for every PDF job of the task: none is written while they compile, then exactly one, which lists every PDF as available (never a version with a pending PDF followed by another); the view says why it waits, and, once a version exists, that a newer one may follow while a PDF compiles", async t => {
  const compiler = new RecordingCompiler();
  const { h, taskId, root } = await serviceWithTask(t, await afterManuscriptReview(), { compiler });
  const release = deferred<void>();
  compiler.hold = release.promise;
  h.fetch.script = () => ({ content: `${LOCAL_FIXTURE}\nSynthetic stage answer.\n` });
  // Released however the checks below end, so that a failing check never leaves the harness waiting on a held compile.
  try {
    assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/advance`, { modelId: "route-model" })).status, 202);
    await h.service.runner.idle(taskId);
    assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/advance`, {})).status, 202);
    await h.service.runner.idle(taskId);
    await waitFor(async () => (await readState(root)).machine.kind === "flow_complete");
    assert.ok(h.service.pdf.busyWith(root), "the Final Report's reading version is queued or compiling");
    assert.deepEqual(await finalFiles(root), [], "nothing is written while a PDF of the task compiles");
    const waiting = (await h.call("GET", `${LW}/tasks/${taskId}`)).body.localConclusion;
    assert.deepEqual({ current: waiting.current, versions: waiting.versions, unreadable: waiting.unreadable }, { current: null, versions: [], unreadable: null });
    assert.match(waiting.pendingReason, /a PDF of this task is compiling/);
  } finally { release.resolve(); }
  await h.service.idle();
  const [line] = await assertVersions(root, 1);
  assert.equal(line.trigger, "pdf", "written by the end of the last job");
  const text = await versionText(root, 1);
  assert.match(text, /\(b\) Reading versions \(PDF\): 25 of 25 available\./);
  assert.match(text, /\(c\) Manuscript PDFs: 2 of 2 available\./);
  assert.ok(!/pending \(no attempt recorded yet\)/.test(text));
  const view = (await h.call("GET", `${LW}/tasks/${taskId}`)).body.localConclusion;
  assert.deepEqual(view.current, { n: 1, path: "final/local-conclusion-1.md", generatedAt: line.generatedAt, trigger: "pdf" });
  assert.equal(view.pendingReason, null);
  // The file route serves its bytes as they are.
  const served = await fetch(`${h.base}${LW}/tasks/${taskId}/files/content?path=${encodeURIComponent("final/local-conclusion-1.md")}`);
  assert.equal(served.status, 200);
  assert.ok(Buffer.from(await served.arrayBuffer()).equals(await fs.readFile(path.join(root, "final", "local-conclusion-1.md"))));
  // Review fix: with a version written, a PDF of the task compiling again (a regenerate) keeps it current and the view says a newer one
  // may follow; once the compile has ended the next version is current and nothing is pending (M13b reads current and pendingReason together).
  const again = deferred<void>();
  compiler.hold = again.promise;
  try {
    assert.equal((await h.service.renderAgain(taskId, "reference_intake", "regenerate")).ok, true);
    await waitFor(() => h.service.pdf.busyWith(root));
    const refreshing = (await h.call("GET", `${LW}/tasks/${taskId}`)).body.localConclusion;
    assert.equal(refreshing.current.n, 1);
    assert.match(refreshing.pendingReason, /^a PDF of this task is compiling; version 1 may be followed by a newer one/);
  } finally { again.resolve(); }
  await h.service.idle();
  await assertVersions(root, 2);
  const settled = (await h.call("GET", `${LW}/tasks/${taskId}`)).body.localConclusion;
  assert.deepEqual({ n: settled.current.n, pendingReason: settled.pendingReason }, { n: 2, pendingReason: null });
  assert.equal(h.fetch.count, 2, "Journal-Fit Review and the Final Report; the local part calls no model");
});

test("M13a part D (design R15, V2; decision D25): a regenerate, a failed and a retried compile, a user edit and a change made outside the application each give one new version; a restart with nothing changed gives none; earlier versions, the Final Report's files and its reading version keep their bytes; the file index lists the earlier versions", async t => {
  const copy = await copyServiceBase(t);
  const compiler = new RecordingCompiler();
  let h = await startHarness(t, { appData: copy.appData, texCompiler: compiler.compile });
  await h.service.idle();
  const fr = await frFiles(copy.root);
  const frStatus = await fs.readFile(path.join(copy.root, "presentations", "25-final_report", "status.json"));
  const kept = new Map<number, string>([[1, await versionText(copy.root, 1)]]);
  const step = async (label: string, count: number, trigger: string) => {
    await h.service.idle();
    const lines = await assertVersions(copy.root, count);
    assert.equal(lines.at(-1)!.trigger, trigger, label);
    kept.set(count, await versionText(copy.root, count));
    for (const [n, text] of kept) assert.equal(await versionText(copy.root, n), text, `version ${n} is unchanged after ${label}`);
    return kept.get(count)!;
  };
  assert.equal((await h.service.renderAgain(copy.taskId, "reference_intake", "regenerate")).ok, true);
  // The definition version each delivery was made under (the current one here; M13a part F: no longer pinned to 0.7.0).
  assert.match(await step("a regenerate", 2, "pdf"), new RegExp(`\\| 01 Reference Intake \\| [^|]+ \\| ${LIGHTWEIGHT_FLOW.version.replace(/\./g, "\\.")} \\|`));
  compiler.failWhen = input => /\\section\*\{Stage 02: /.test(input.tex);
  assert.equal((await h.service.renderAgain(copy.taskId, "source_resolution_digest", "regenerate")).ok, true);
  assert.match(await step("a failed compile", 3, "pdf"), /\(b\) Reading versions \(PDF\): 24 of 25 available\.\n\n\| Stage \| Status \| Error \| Log \|\n\| --- \| --- \| --- \| --- \|\n\| 02 Source Resolution \/ Source Digest \| failed \| XeLaTeX pass 1 ended with exit code 1\./);
  compiler.failWhen = () => false;
  assert.equal((await h.service.renderAgain(copy.taskId, "source_resolution_digest", "retry")).ok, true);
  assert.match(await step("a retry", 4, "pdf"), /\(b\) Reading versions \(PDF\): 25 of 25 available\./);
  assert.equal((await h.service.edit(copy.taskId, { path: "run/current-research.md", content: `${LOCAL_FIXTURE}\nEdited after the Final Report.\n` })).ok, true);
  assert.match(await step("a user edit", 5, "edit"), /\| run\/current-research\.md \| user edit \| 2 \|/);
  // An edit of the draft's body, a manuscript Manuscript Review replaced (decision D2): its PDFs are compiled again, then the version lists it
  // apart in the file index, as not the current manuscript.
  assert.equal((await h.service.edit(copy.taskId, { path: `${stageDirectory("manuscript_draft")}/body.md`, content: `${LOCAL_FIXTURE}\nThe replaced draft, edited.\n` })).ok, true);
  assert.match(await step("an edit of a replaced manuscript", 6, "pdf"), new RegExp("Files of a manuscript that a later delivery replaced, changed after it was replaced \\(not the current manuscript\\):\\n"
    + `- ${stageDirectory("manuscript_draft").replaceAll("/", "\\/")}\\/body\\.md: version 2 registered [^;]+; replaced by the delivery of 23 Manuscript Review at `));
  // A change outside the application while the service is stopped: registered at the startup scan, its manuscript PDF compiled again first.
  await h.close();
  await fs.writeFile(path.join(copy.root, ...paperPath.split("/")), "% changed outside the application after the Final Report\n\\documentclass{revtex4-2}\n\\begin{document}\nx\n\\end{document}\n");
  h = await startHarness(t, { appData: copy.appData, texCompiler: compiler.compile });
  const seventh = await step("a change made outside the application", 7, "pdf");
  assert.match(seventh, new RegExp(`\\| ${paperPath.replaceAll("/", "\\/").replaceAll(".", "\\.")} \\| changed outside the application \\| 2 \\|`));
  assert.match(seventh, /stages\/23-manuscript_review\/files\/paper\.tex: Current manuscript \(Stage 23 Manuscript Review, registered [^;]+; changed outside the application, version 2 registered /);
  const status = JSON.parse(await fs.readFile(path.join(copy.root, "presentations", "23-manuscript_review", "manuscript", "status.json"), "utf8")) as { attempts: { reason: string; manuscriptFiles: { version: number }[] }[] };
  assert.equal(status.attempts.at(-1)!.reason, "edit", "the manuscript PDF was compiled again from the change (part B J17)");
  assert.match(seventh, /### B\.5 Versions of this local part\n\n- Version 1: final\/local-conclusion-1\.md \(sha256 [0-9a-f]{16}\), for the Final Report delivered at [^\n]+\.\n(?:- Version \d[^\n]+\n){5}/);
  await h.close();
  h = await startHarness(t, { appData: copy.appData, texCompiler: compiler.compile });
  await step("a restart with nothing changed", 7, "pdf");
  assert.deepEqual(await frFiles(copy.root), fr, "the Final Report's files are unchanged");
  assert.ok((await fs.readFile(path.join(copy.root, "presentations", "25-final_report", "status.json"))).equals(frStatus), "its reading version is unchanged");
  assert.equal(h.fetch.count, 0);
});

test("M13a part D (design Part D, restart paths): a process stopped after the Final Report's delivery record and before its position, and one stopped after its commit and before its sync, each get exactly one version at the next start", async t => {
  // Stopped between the record and the position: the restart applies the saved delivery without a model call, then writes version 1.
  const parent = await tempDirectory(t);
  const appData = path.join(parent, "app-data");
  const root = path.join(appData, "lightweight", "tasks", path.basename(await afterManuscriptReview()));
  await fs.mkdir(path.dirname(root), { recursive: true });
  await fs.cp(await afterManuscriptReview(), root, { recursive: true });
  const provider = new ScriptedProvider(manuscriptAnswer);
  await (await restart(root, { provider })).advance();
  let dead = false;
  const crashing = { lockOwnerPid: CRASHED_PID, isProcessAlive: (pid: number) => pid !== CRASHED_PID, beforeWrite: (relative: string) => {
    if (dead) throw new Error("simulated crash: the process is gone");
    if (relative === "run/state.json" && existsSync(path.join(root, stageDirectory(FR), "delivery.json"))) { dead = true; throw Object.assign(new Error("injected crash before the position"), { code: "EIO" }); }
  } };
  await (await restart(root, { provider, store: crashing })).advance().catch(() => undefined);
  assert.ok(dead && existsSync(path.join(root, stageDirectory(FR), "delivery.json")));
  assert.ok(!(await readState(root)).position.delivered.includes(FR), "the position was not updated");
  await new FileRunStore(root).writeJson("service/authors/authors-0001.json", { schemaVersion: 1, version: 1, savedAt: minute(0), source: "defaults_at_creation", authors: [] });
  const h = await startHarness(t, { appData, texCompiler: new RecordingCompiler().compile });
  await h.service.idle();
  assert.ok((await readState(root)).position.delivered.includes(FR));
  await assertVersions(root, 1);
  assert.equal(provider.count, 2, "Journal-Fit Review and the Final Report's one call");
  // Stopped after the commit and before the sync (the engine alone delivered it): the startup scan's PDFs, then exactly one version.
  const { h: second, root: other } = await serviceWithTask(t, await afterFinalReport());
  await second.service.idle();
  await assertVersions(other, 1);
  assert.equal(second.fetch.count + h.fetch.count, 0);
});

test("M13a part D (design Part D; FR redo): a redo of the Final Report writes nothing while its delivery is gone and leaves final/ in place; the next delivery gets a new version that lists the earlier one as belonging to the earlier delivery; the view marks it so", async t => {
  const copy = await copyServiceBase(t);
  const h = await startHarness(t, { appData: copy.appData, texCompiler: new RecordingCompiler().compile });
  await h.service.idle();
  const first = await versionText(copy.root, 1);
  const redo = await h.call("POST", `${LW}/tasks/${copy.taskId}/redo`, { stageId: FR });
  assert.equal(redo.status, 200, JSON.stringify(redo.body));
  await h.service.idle();
  assert.deepEqual(await finalFiles(copy.root), ["local-conclusion-1.md", "local-conclusions.jsonl"], "final/ stays where it is");
  let view = (await h.call("GET", `${LW}/tasks/${copy.taskId}`)).body.localConclusion;
  assert.equal(view.current, null);
  assert.equal(view.pendingReason, "the Final Report is not delivered");
  assert.equal(view.versions[0].earlierDelivery, true);
  assert.match(view.versions[0].note, /belongs to an earlier delivery of the Final Report/);
  h.fetch.script = () => ({ content: `${LOCAL_FIXTURE}\nThe Final Report delivered again.\n` });
  assert.equal((await h.call("POST", `${LW}/tasks/${copy.taskId}/advance`, { modelId: "route-model" })).status, 202);
  await h.service.idle();
  const lines = await assertVersions(copy.root, 2);
  assert.notEqual(lines[1].frDelivery.deliveredAt, lines[0].frDelivery.deliveredAt);
  assert.equal(await versionText(copy.root, 1), first);
  assert.match(await versionText(copy.root, 2), /- Version 1: final\/local-conclusion-1\.md \(sha256 [0-9a-f]{16}\), for the Final Report delivered at [^\n]+ \(an earlier delivery of it; redone\)\./);
  view = (await h.call("GET", `${LW}/tasks/${copy.taskId}`)).body.localConclusion;
  assert.equal(view.current.n, 2);
  assert.deepEqual(view.versions.map((version: { earlierDelivery: boolean }) => version.earlierDelivery), [true, false]);
  assert.equal(h.fetch.count, 1, "the Final Report's one call");
});

test("M13a part D (review fix, the view; design Part D, decision D25): a version is said to belong to an earlier Final Report delivery only when the records show it, a readable delivery record that names another delivery or a Final Report no longer delivered after a completed redo; with the record unreadable, a redo pending, or the run state, the redo intent or the redo history unreadable, whether it does is not known (earlierDelivery null, a note that says why)", async t => {
  const root = await constructedFlow(t);
  const store = new FileRunStore(root);
  assert.equal((await sync(root)).kind, "written");
  const [line] = await indexOf(root);
  // A second line, for an earlier delivery of the Final Report (another delivery time), beside the one for the delivery now.
  await store.appendLine(LOCAL_CONCLUSIONS_INDEX, JSON.stringify({ ...line, n: 2, path: "final/local-conclusion-2.md", frDelivery: { ...line.frDelivery, deliveredAt: minute(24) } }));
  const tasks = new LightweightTasks(path.dirname(root));
  const { position } = await readState(root);
  const withoutFr = { ...position, delivered: position.delivered.filter(stageId => stageId !== FR) };
  const view = (at: RunState["position"] | null = position) => tasks.localConclusionView(path.basename(root), { position: at });
  const marks = async (at?: RunState["position"] | null) => (await view(at)).versions.map(version => [version.earlierDelivery, version.note]);
  const earlier = (n: 1 | 2) => `belongs to an earlier delivery of the Final Report (delivered ${n === 1 ? minute(25) : minute(24)}; it was redone since)`;
  const unknown = (why: string) => [null, `whether it belongs to the Final Report delivery the task has now is not known: ${why}`];
  // The record readable: the version of the delivery now is current; the other names another delivery, so it is an earlier one.
  let seen = await view();
  assert.deepEqual([seen.current?.n, seen.pendingReason], [1, null]);
  assert.deepEqual(await marks(), [[false, null], [true, earlier(2)]]);
  // The record cannot be read: neither is said to be earlier.
  const record = path.join(root, stageDirectory(FR), "delivery.json");
  const recordBytes = await fs.readFile(record);
  await fs.writeFile(record, "{ not json");
  seen = await view();
  assert.deepEqual([seen.current, seen.pendingReason], [null, "the Final Report's delivery record cannot be read"]);
  assert.deepEqual(seen.versions.map(version => [version.earlierDelivery, version.note]), [unknown("the Final Report's delivery record cannot be read"), unknown("the Final Report's delivery record cannot be read")]);
  // A redo of the Final Report pending, its delivery record moved already (the stage still listed as delivered): not known either.
  await fs.rm(record);
  await store.writeJson(REDO_INTENT_PATH, { status: "pending", stageId: FR, redoId: "redo-fixture" });
  seen = await view();
  assert.equal(seen.pendingReason, "the redo of Final Report is pending");
  assert.deepEqual(seen.versions.map(version => [version.earlierDelivery, version.note]), [unknown("the redo of Final Report is pending"), unknown("the redo of Final Report is pending")]);
  // The same pending redo with the record back (it may still be rolled back): the readable record decides, as before.
  await fs.writeFile(record, recordBytes);
  assert.deepEqual(await marks(), [[false, null], [true, earlier(2)]]);
  // The Final Report no longer delivered: with a redo pending, or a redo intent that cannot be read, not known.
  assert.deepEqual(await marks(withoutFr), [unknown("the redo of Final Report is pending"), unknown("the redo of Final Report is pending")]);
  await fs.writeFile(path.join(root, REDO_INTENT_PATH), "{ not json");
  assert.deepEqual(await marks(withoutFr), [unknown(`${REDO_INTENT_PATH} cannot be read`), unknown(`${REDO_INTENT_PATH} cannot be read`)]);
  await fs.rm(path.join(root, REDO_INTENT_PATH));
  // No redo pending, but no completed redo of the Final Report recorded (nor a history that can be read): not known.
  assert.deepEqual(await marks(withoutFr), [unknown("the Final Report is not delivered, and no completed redo of it is recorded"), unknown("the Final Report is not delivered, and no completed redo of it is recorded")]);
  await fs.mkdir(path.join(root, REDO_HISTORY_PATH));
  assert.deepEqual(await marks(withoutFr), [unknown(`${REDO_HISTORY_PATH} cannot be read`), unknown(`${REDO_HISTORY_PATH} cannot be read`)]);
  await fs.rm(path.join(root, REDO_HISTORY_PATH), { recursive: true });
  // A completed redo of the Final Report recorded: both versions belong to earlier deliveries.
  await store.appendLine(REDO_HISTORY_PATH, JSON.stringify({ schemaVersion: 1, redoId: "redo-fixture", stageId: FR, requestedAt: minute(30), completedAt: minute(31),
    historyDirectory: "history/redo-25-final_report-fixture", deliveryPath: "history/redo-25-final_report-fixture/stages/25-final_report/delivery.json", deliveredAt: minute(25),
    supersededCallIds: [], researchNote: { restoredFrom: "x", restoredSha256: "0".repeat(64), keptAtRedo: null }, anchorKeptAs: null }));
  seen = await view(withoutFr);
  assert.deepEqual([seen.current, seen.pendingReason], [null, "the Final Report is not delivered"]);
  assert.deepEqual(seen.versions.map(version => [version.earlierDelivery, version.note]), [[true, earlier(1)], [true, earlier(2)]]);
  // While another redo is pending (of the stage delivered last now), nothing is claimed even so; once it is no longer pending, it is.
  await store.writeJson(REDO_INTENT_PATH, { status: "pending", stageId: "journal_fit_review", redoId: "redo-fixture-2" });
  assert.deepEqual(await marks(withoutFr), [unknown("the redo of Journal-Fit Review is pending"), unknown("the redo of Journal-Fit Review is pending")]);
  await fs.rm(path.join(root, REDO_INTENT_PATH));
  assert.deepEqual(await marks(withoutFr), [[true, earlier(1)], [true, earlier(2)]]);
  // The run state cannot be read: nothing is claimed, whatever the redo history holds.
  seen = await view(null);
  assert.equal(seen.pendingReason, "run/state.json cannot be read, so whether the Final Report is delivered is not known");
  assert.deepEqual(seen.versions.map(version => [version.earlierDelivery, version.note]), [unknown("run/state.json cannot be read"), unknown("run/state.json cannot be read")]);
});
