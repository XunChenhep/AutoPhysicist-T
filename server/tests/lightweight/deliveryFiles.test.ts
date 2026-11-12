// File blocks, research note versions, issues and revisions, line endings (implementation plan M3
// items 1, 2, 5, 9, 10). Every answer below is delivered; nothing is overwritten; names given are noted.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { callPaths } from "../../src/lightweight/calls.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import type { RunEvent } from "../../src/lightweight/events.js";
import { planFileNames, sanitizeFileName } from "../../src/lightweight/fileBlocks.js";
import type { RegistryFile } from "../../src/lightweight/researchRecords.js";
import { LIGHTWEIGHT_STAGES, stageDirectory } from "../../src/lightweight/stages.js";
import { ScriptedProvider, syntheticAnswer } from "./helpers/scriptedProvider.js";
import { structuredAnswer } from "./helpers/scriptedTools.js";
import { CRASHED_PID, exists, isPause, newTask, readBytes, readDelivery, readJson, readJsonLines, readText, restart, restartedStore } from "./helpers/taskFixture.js";

const FIRST = LIGHTWEIGHT_STAGES[0].id;
const MANUSCRIPT_DRAFT = "manuscript_draft";

test("file names: unsafe names are made safe inside files/, repeated and engine names are numbered, directories never collide with files", () => {
  assert.equal(sanitizeFileName("../../etc/passwd").name, "etc/passwd");
  assert.equal(sanitizeFileName("C:\\Users\\x\\data.csv").name, "Users/x/data.csv");
  assert.equal(sanitizeFileName("/abs/path.txt").name, "abs/path.txt");
  assert.equal(sanitizeFileName("a<b>:c?.txt").name, "a_b__c_.txt");
  assert.equal(sanitizeFileName("CON.txt").name, "_CON.txt");
  assert.equal(sanitizeFileName("trailing. ").name, "trailing");
  assert.equal(sanitizeFileName("`quoted.md`").name, "quoted.md");
  assert.equal(sanitizeFileName("").name, "unnamed-file");
  assert.equal(sanitizeFileName("..").name, "unnamed-file");
  const planned = planFileNames([
    { givenName: "notes.md", manuscript: false }, { givenName: "NOTES.md", manuscript: false }, { givenName: "delivery.json", manuscript: false },
    { givenName: "a", manuscript: false }, { givenName: "a/b.txt", manuscript: false }, { givenName: "notes.md", manuscript: true },
  ]);
  assert.deepEqual(planned.map(file => file.name), ["notes.md", "NOTES-2.md", "delivery-2.json", "a", "a-2/b.txt", "notes-3.md"],
    "case-insensitive repeats and engine names are numbered; a file and a directory never share a path");
  assert.ok(planned[1].changes.some(change => change.includes("number")) && planned[0].changes.length === 0);
  assert.deepEqual(planFileNames([{ givenName: "t.csv", manuscript: false }], name => name === "t.csv").map(file => file.name), ["t-2.csv"], "a name taken on disk by other bytes is numbered");
});

test("a delivery with unsafe, repeated and engine-named file blocks and a missing END-FILE is delivered whole; nothing is overwritten and each given name is noted", async t => {
  const answer = structuredAnswer({
    body: "# Body\n\nText.\n",
    files: [
      { name: "../../outside.txt", content: "escape attempt\n" },
      { name: "result.csv", content: "x,y\n1,2\n" },
      { name: "result.csv", content: "x,y\n3,4\n" },
      { name: "delivery.json", content: "{\"not\": \"the engine record\"}\n" },
      { name: "paper.tex", content: "\\documentclass{article}\n", manuscript: true },
      { name: "open.md", content: "runs to the end\n", end: false },
    ],
  });
  const { root } = await newTask(t);
  const provider = new ScriptedProvider(() => ({ text: answer, finishReason: "stop" }));
  const engine = await LightweightEngine.open(root, { provider });
  const result = await engine.advance();
  assert.deepEqual(result.view.position?.delivered, [FIRST]);
  const record = await readDelivery(root, FIRST);
  const files = `${stageDirectory(FIRST)}/files`;
  assert.deepEqual(record.files, [`${files}/outside.txt`, `${files}/result.csv`, `${files}/result-2.csv`, `${files}/delivery-2.json`, `${files}/paper.tex`, `${files}/open.md`]);
  assert.equal(await readText(root, `${files}/result.csv`), "x,y\n1,2\n");
  assert.equal(await readText(root, `${files}/result-2.csv`), "x,y\n3,4\n");
  assert.equal(await readText(root, `${files}/open.md`), "runs to the end\n");
  assert.equal(JSON.parse(await readText(root, `${stageDirectory(FIRST)}/delivery.json`)).stageId, FIRST, "the engine record is not overwritten");
  assert.equal(await exists(root, "outside.txt"), false);
  assert.equal(await exists(path.dirname(root), "outside.txt"), false, "nothing is written outside the task");
  assert.deepEqual(record.manuscriptFiles, [], "a manuscript file outside the manuscript stages is an ordinary file");
  const notes = record.localNotes.map(note => `${note.kind}|${note.checkId ?? ""}|${note.text}`).join("\n");
  for (const given of ["../../outside.txt", "delivery.json"]) assert.ok(notes.includes(`File block "${given}" was saved as`), `the given name ${given} is noted`);
  assert.ok(notes.includes("rewrite|file-name-normalization|File block \"result.csv\" was saved as"), "the repeated name is noted through the registry");
  assert.ok(notes.includes("file_block_unterminated"));
  assert.ok(notes.includes("manuscript_file_outside_manuscript_stage"));
  assert.equal(await readText(root, record.bodyPath), "# Body\n\nText.\n");
  assert.equal((await readJsonLines<RunEvent>(root, "run/events.jsonl")).filter(event => event.kind === "rejection").length, 0, "no rejection");
});

test("a file already saved under a planned name with other bytes is never overwritten: the block gets a number", async t => {
  const { root } = await newTask(t);
  await fs.mkdir(path.join(root, stageDirectory(FIRST), "files"), { recursive: true });
  await fs.writeFile(path.join(root, stageDirectory(FIRST), "files", "table.csv"), "bytes saved earlier\n");
  const provider = new ScriptedProvider(() => ({ text: structuredAnswer({ body: "Body\n", files: [{ name: "table.csv", content: "new bytes\n" }] }), finishReason: "stop" }));
  await (await LightweightEngine.open(root, { provider })).advance();
  const record = await readDelivery(root, FIRST);
  assert.deepEqual(record.files, [`${stageDirectory(FIRST)}/files/table-2.csv`]);
  assert.equal(await readText(root, `${stageDirectory(FIRST)}/files/table.csv`), "bytes saved earlier\n");
  assert.equal(await readText(root, `${stageDirectory(FIRST)}/files/table-2.csv`), "new bytes\n");
});

test("research note: a given note becomes a new version and the current note; a missing one is carried forward; issues are appended to the revision record verbatim", async t => {
  const { root } = await newTask(t, { researchNote: "Initial note.\n" });
  const answers = [
    structuredAnswer({ body: "Stage one body.\n", note: "Note after stage one.\n", issues: ["Issue A.\n", "Issue B.\n"] }),
    "Stage two body without separators.\n",
  ];
  const provider = new ScriptedProvider((_request, number) => ({ text: answers[number - 1], finishReason: "stop" }));
  const engine = await LightweightEngine.open(root, { provider });
  await engine.advance();
  await engine.advance();
  const one = await readDelivery(root, FIRST);
  assert.equal(one.researchNote.givenSeparately, true);
  assert.equal(one.researchNote.versionPath, "run/versions/research-note-01-reference_intake.md");
  assert.equal(await readText(root, one.researchNote.versionPath!), "Note after stage one.\n");
  assert.equal(await readText(root, "run/versions/research-note-00-initial.md"), "Initial note.\n");
  assert.equal(one.issuesAndRevisions.sections, 2);
  const two = await readDelivery(root, LIGHTWEIGHT_STAGES[1].id);
  assert.equal(two.researchNote.givenSeparately, false);
  assert.equal(two.researchNote.versionPath, one.researchNote.versionPath, "the carried note keeps its version");
  assert.equal(await readText(root, "run/current-research.md"), "Note after stage one.\n");
  const record = await readText(root, "run/revision-record.md");
  assert.ok(record.includes("Issue A.\n\nIssue B.") || record.includes("Issue A.\nIssue B."), "both issue sections are appended verbatim");
  assert.ok(record.includes(`Issues and revisions were not given separately (未单独给出). Raw answer: ${callPaths(two.callIds[0]).answer}.`), "without a section only the raw answer path is registered");
  assert.match(record, /Registered by path and version: body stages\/02-source_resolution_digest\/body\.md \(sha256 [0-9a-f]{16}\)/);
  const registry = await readJson<RegistryFile>(root, "run/registry.json");
  assert.deepEqual(registry.position.delivered, [FIRST, LIGHTWEIGHT_STAGES[1].id]);
  assert.equal(registry.researchNote.version, one.researchNote.versionPath);
  assert.equal(registry.deliveries.length, 2);
  assert.equal(registry.userGoal.path, "run/user-goal.md");
  // The request for stage three carries the research note by its immutable version and the revision record by range.
  provider.script = request => syntheticAnswer(request);
  await engine.advance();
  const three = await readDelivery(root, LIGHTWEIGHT_STAGES[2].id);
  const inputs = await readJson<{ entries: { role: string; path: string; range?: { start: number; end: number } }[] }>(root, callPaths(three.callIds[0]).inputs);
  assert.equal(inputs.entries.find(entry => entry.role === "research_note")?.path, one.researchNote.versionPath);
  assert.ok(inputs.entries.some(entry => entry.role === "revision_record" && entry.range && entry.range.end > 0));
});

test("line endings: CRLF and CR in the body, note and issues are saved as LF with a registered note; the raw answer keeps its bytes", async t => {
  const { root } = await newTask(t);
  const raw = "Body line 1\r\nBody line 2\rEnd\r\n=== AP:RESEARCH-NOTE ===\r\nNote\r\n=== AP:ISSUES-AND-REVISIONS ===\r\nIssue\r\n";
  const provider = new ScriptedProvider(() => ({ text: raw, finishReason: "stop" }));
  await (await LightweightEngine.open(root, { provider })).advance();
  const record = await readDelivery(root, FIRST);
  assert.equal(await readText(root, record.bodyPath), "Body line 1\nBody line 2\nEnd\n");
  assert.equal(await readText(root, "run/current-research.md"), "Note\n");
  assert.ok((await readBytes(root, callPaths(record.callIds[0]).answer)).equals(Buffer.from(raw, "utf8")), "the raw answer is kept as received");
  assert.ok(record.localNotes.some(note => note.checkId === "line-ending-normalization" && note.text.includes("stage body")));
});

test("manuscript stages register MANUSCRIPT-FILE blocks as manuscript files; the registry names the current manuscript", async t => {
  const { root } = await newTask(t);
  const provider = new ScriptedProvider(request => (request.stageId === MANUSCRIPT_DRAFT
    ? { text: structuredAnswer({ body: "Draft notes.\n", files: [{ name: "paper.tex", content: "\\documentclass{revtex4-2}\n", manuscript: true }, { name: "refs.bib", content: "@article{x}\n" }] }), finishReason: "stop" }
    : syntheticAnswer(request)));
  const engine = await LightweightEngine.open(root, { provider });
  await engine.setStopBoundary(MANUSCRIPT_DRAFT);
  await engine.setAuto(true);
  await engine.runAuto();
  const record = await readDelivery(root, MANUSCRIPT_DRAFT);
  assert.deepEqual(record.manuscriptFiles, [`${stageDirectory(MANUSCRIPT_DRAFT)}/files/paper.tex`]);
  const registry = await readJson<RegistryFile>(root, "run/registry.json");
  assert.deepEqual(registry.currentManuscript, { stageId: MANUSCRIPT_DRAFT, files: [`${stageDirectory(MANUSCRIPT_DRAFT)}/files/paper.tex`] });
  assert.match(await readText(root, "run/revision-record.md"), /manuscript file stages\/22-manuscript_draft\/files\/paper\.tex \(sha256 [0-9a-f]{16}\)/);
});

test("Manuscript Draft without manuscript files: its stage body is the current manuscript and the next manuscript stages carry it as such; a revision written only in a later body does not replace it, manuscript files do (M4 review: the stage text says so); M13a part A: a manuscript-file block in Final Report is an ordinary file and leaves the current manuscript as it was", async t => {
  const { root } = await newTask(t);
  const MANUSCRIPT_REVIEW = "manuscript_review";
  const JOURNAL_FIT = "journal_fit_review";
  const FINAL_REPORT = "final_report";
  const draftBody = "SYNTHETIC MANUSCRIPT IN THE BODY - NOT RESEARCH\n\n# Title\n\nAbstract and sections of the fixture.\n";
  const provider = new ScriptedProvider(request => {
    if (request.stageId === MANUSCRIPT_DRAFT) return { text: draftBody, finishReason: "stop" };
    if (request.stageId === MANUSCRIPT_REVIEW) return { text: structuredAnswer({ body: "Review, with a revised draft written only in this body.\n" }), finishReason: "stop" };
    if (request.stageId === JOURNAL_FIT) return { text: structuredAnswer({ body: "Fit review.\n", files: [{ name: "paper.tex", content: "\\documentclass{revtex4-2}\n", manuscript: true }] }), finishReason: "stop" };
    if (request.stageId === FINAL_REPORT) return { text: structuredAnswer({ body: "Final report.\n", files: [{ name: "paper.tex", content: "% a later draft given in Final Report\n", manuscript: true }] }), finishReason: "stop" };
    return syntheticAnswer(request);
  });
  const engine = await LightweightEngine.open(root, { provider });
  await engine.setStopBoundary(JOURNAL_FIT);
  await engine.setAuto(true);
  await engine.runAuto();
  const draft = await readDelivery(root, MANUSCRIPT_DRAFT);
  assert.deepEqual(draft.manuscriptFiles, []);
  // M13a part A (design R4): the label names the stage and when its delivery registered the manuscript.
  const current = `### Current manuscript (Stage 22 Manuscript Draft, registered ${draft.deliveredAt}), file: ${draft.bodyPath}`;
  const review = provider.requests.find(request => request.stageId === MANUSCRIPT_REVIEW)!;
  assert.ok(review.requestText.includes(current), "Manuscript Review carries the draft body as the current manuscript");
  assert.equal(review.requestText.split(draftBody).length, 2, "the draft body goes once");
  const fit = provider.requests.find(request => request.stageId === JOURNAL_FIT)!;
  assert.ok(fit.requestText.includes(current), "a revision only in the review body does not replace the current manuscript");
  const registry = await readJson<RegistryFile>(root, "run/registry.json");
  assert.deepEqual(registry.currentManuscript, { stageId: JOURNAL_FIT, files: [`${stageDirectory(JOURNAL_FIT)}/files/paper.tex`] }, "manuscript files of a later manuscript stage become the current manuscript");
  // M13a part A (design R2): the revision record says that the draft's body was registered as the manuscript; no other body is said to be.
  const revision = await readText(root, "run/revision-record.md");
  assert.match(revision, /Registered by path and version: body stages\/22-manuscript_draft\/body\.md \(sha256 [0-9a-f]{16}\), stage body registered as the manuscript\./);
  assert.equal(revision.split("stage body registered as the manuscript").length, 2, "only the draft's body is registered as the manuscript");

  // M13a part A (design R3): Final Report carries the current manuscript of Journal-Fit Review; its own manuscript-file block is saved as an ordinary file with a note and registers nothing.
  await engine.setStopBoundary(null);
  assert.deepEqual((await engine.advance()).view.machine, { kind: "flow_complete" });
  const fitDelivery = await readDelivery(root, JOURNAL_FIT);
  const final = provider.requests.find(request => request.stageId === FINAL_REPORT)!;
  assert.ok(final.requestText.includes(`### Current manuscript (Stage 24 Journal-Fit Review, registered ${fitDelivery.deliveredAt}), file: ${stageDirectory(JOURNAL_FIT)}/files/paper.tex`));
  const finalDelivery = await readDelivery(root, FINAL_REPORT);
  assert.deepEqual([finalDelivery.files, finalDelivery.manuscriptFiles], [[`${stageDirectory(FINAL_REPORT)}/files/paper.tex`], []]);
  assert.ok(finalDelivery.localNotes.some(note => note.kind === "manuscript_file_outside_manuscript_stage"));
  assert.deepEqual((await readJson<RegistryFile>(root, "run/registry.json")).currentManuscript, { stageId: JOURNAL_FIT, files: [`${stageDirectory(JOURNAL_FIT)}/files/paper.tex`] },
    "Final Report registers no manuscript");
});

test("a name part cut at 100 characters that would end with a space or dot is cleaned, so the delivery is saved (review of M3: such a name held the stage in local_exception)", async t => {
  const long = `${"a".repeat(99)} tail`;
  const withExtension = `${"x".repeat(90)}.abcdefghijklmnopqr stuff here`;
  assert.ok(!/[. ]$/.test(sanitizeFileName(long).name) && !/[. ]$/.test(sanitizeFileName(withExtension).name));
  const { root } = await newTask(t);
  const provider = new ScriptedProvider(() => ({ text: structuredAnswer({ body: "Body.\n", files: [{ name: long, content: "one\n" }, { name: long, content: "two\n" }, { name: withExtension, content: "three\n" }] }), finishReason: "stop" }));
  const result = await (await LightweightEngine.open(root, { provider })).advance();
  assert.deepEqual(result.view.position?.delivered, [FIRST], JSON.stringify(result.view.machine));
  const record = await readDelivery(root, FIRST);
  assert.equal(record.files.length, 3);
  for (const [index, content] of ["one\n", "two\n", "three\n"].entries()) assert.equal(await readText(root, record.files[index]), content);
});

test("files already on disk are never overwritten, however many share a name family; a directory where a file is planned, or a file where a directory is planned, gets a number instead of a storage pause (review of M3)", async t => {
  const files = path.join(stageDirectory(FIRST), "files");
  for (const existing of [3, 5]) {
    const { root } = await newTask(t);
    await fs.mkdir(path.join(root, files), { recursive: true });
    const names = Array.from({ length: existing }, (_, index) => (index === 0 ? "t.csv" : `t-${index + 1}.csv`));
    for (const name of names) await fs.writeFile(path.join(root, files, name), `old ${name}\n`);
    const provider = new ScriptedProvider(() => ({ text: structuredAnswer({ body: "Body\n", files: [{ name: "t.csv", content: "NEW\n" }, { name: "t.csv", content: "NEWER\n" }] }), finishReason: "stop" }));
    assert.deepEqual((await (await LightweightEngine.open(root, { provider })).advance()).view.position?.delivered, [FIRST]);
    for (const name of names) assert.equal(await readText(root, `${files}/${name}`.replaceAll("\\", "/")), `old ${name}\n`, `${existing}: ${name} kept its bytes`);
    const record = await readDelivery(root, FIRST);
    assert.deepEqual(record.files, [`${stageDirectory(FIRST)}/files/t-${existing + 1}.csv`, `${stageDirectory(FIRST)}/files/t-${existing + 2}.csv`]);
    assert.deepEqual([await readText(root, record.files[0]), await readText(root, record.files[1])], ["NEW\n", "NEWER\n"]);
  }
  for (const [label, prepare, block, expected] of [
    ["a directory where a file is planned", async (root: string) => fs.mkdir(path.join(root, files, "a"), { recursive: true }), "a", "a-2"],
    ["a file where a directory is planned", async (root: string) => { await fs.mkdir(path.join(root, files), { recursive: true }); await fs.writeFile(path.join(root, files, "a"), "a file\n"); }, "a/b.txt", "a-2/b.txt"],
  ] as const) {
    const { root } = await newTask(t);
    await prepare(root);
    const provider = new ScriptedProvider(() => ({ text: structuredAnswer({ body: "Body\n", files: [{ name: block, content: "content\n" }] }), finishReason: "stop" }));
    const result = await (await LightweightEngine.open(root, { provider })).advance();
    assert.deepEqual(result.view.position?.delivered, [FIRST], `${label}: ${JSON.stringify(result.view.machine)}`);
    assert.deepEqual((await readDelivery(root, FIRST)).files, [`${stageDirectory(FIRST)}/files/${expected}`], label);
  }
});

test("a research note version file is never overwritten: a stage delivered again by a new call gets a new version file, so earlier requests still match what they sent (review of M3)", async t => {
  const { root } = await newTask(t);
  const provider = new ScriptedProvider(request => ({ text: structuredAnswer({ body: `Body of ${request.stageId}.\n`, note: `Note of ${request.stageId} by ${request.callId}.\n` }), finishReason: "stop" }));
  const engine = await LightweightEngine.open(root, { provider });
  for (let index = 0; index < 3; index++) await engine.advance();
  const second = LIGHTWEIGHT_STAGES[1].id;
  const version = "run/versions/research-note-02-source_resolution_digest.md";
  const before = await readText(root, version);
  // run/state.json is lost and stage two's body with it: the position is rebuilt and stage two is delivered again by a new call.
  await fs.writeFile(path.join(root, "run/state.json"), "{ lost");
  await fs.rm(path.join(root, stageDirectory(second), "body.md"));
  const continued = await (async () => { await engine.advance(); return engine.executeExit("continue_with_limitation"); })();
  assert.equal(continued.rejection, undefined);
  assert.deepEqual(continued.view.position?.delivered, [FIRST, second]);
  assert.equal(await readText(root, version), before, "the version the stage three request named is unchanged");
  const redelivered = await readDelivery(root, second);
  assert.equal(redelivered.researchNote.versionPath, "run/versions/research-note-02-source_resolution_digest-2.md");
  assert.match(await readText(root, redelivered.researchNote.versionPath!), /Note of source_resolution_digest by call-/);
  const third = provider.requests[2];
  const inputs = await readJson<{ entries: { role: string; path: string; sha256: string | null }[] }>(root, callPaths(third.callId).inputs);
  const note = inputs.entries.find(entry => entry.role === "research_note")!;
  assert.equal(note.path, version);
  assert.equal(note.sha256, createHash("sha256").update(await readBytes(root, version)).digest("hex"), "the recorded sha still matches");
});

const STAGE_TWO_VERSION = "run/versions/research-note-02-source_resolution_digest.md";

/**
 * Sweep 2026-09-27 (M2-M4-7): the process crashes after stage two's new research note and its version file were written and
 * before run/registry.json; the crashed call is set aside and a new call, after a restart, delivers the stage again.
 * `beforeRestart` may add files first. Returns the note's bytes and the research-note entry of the new call's inputs.json.
 */
async function crashBeforeRegistry(t: TestContext, beforeRestart: (root: string, note: Buffer) => Promise<void> = async () => undefined) {
  const { root } = await newTask(t);
  const second = LIGHTWEIGHT_STAGES[1].id;
  const provider = new ScriptedProvider(request => ({ text: structuredAnswer({ body: `Body of ${request.stageId}.\n`, note: `Note of ${request.stageId} by ${request.callId}.\n` }), finishReason: "stop" }));
  await (await LightweightEngine.open(root, { provider })).advance();
  let dead = false;
  const crashing = new LightweightEngine(root, { provider, store: { lockOwnerPid: CRASHED_PID, isProcessAlive: pid => pid !== CRASHED_PID, beforeWrite: relative => {
    if (dead) throw new Error("simulated crash: the process is gone");
    if (relative === "run/registry.json") { dead = true; throw new Error("simulated crash before run/registry.json is written"); }
  } } });
  await crashing.advance().catch(() => undefined);
  assert.ok(dead, "the crash was reached");
  const crashedCall = provider.callIds[1];
  const note = await readBytes(root, STAGE_TWO_VERSION);
  assert.ok((await readBytes(root, "run/current-research.md")).equals(note), "the crash left the new note current, with its version file");
  assert.equal((await readJson<RegistryFile>(root, "run/registry.json")).researchNote.version, "run/versions/research-note-01-reference_intake.md", "the registry still names the previous version");
  // The saved delivery and the call record of the crashed call cannot be read: the call is set aside and a new call delivers the stage again.
  await fs.writeFile(path.join(root, stageDirectory(second), "delivery.json"), "{ not json");
  await fs.writeFile(path.join(root, callPaths(crashedCall).meta), "{ not json");
  await beforeRestart(root, note);
  const engine = await restart(root, { provider, store: restartedStore() });
  let view = (await engine.advance()).view;
  for (let step = 0; step < 4 && isPause(view, "storage_io"); step++) view = (await engine.executeExit("continue_with_limitation")).view;
  assert.deepEqual(view.position?.delivered, [FIRST, second], JSON.stringify(view.machine));
  const newCall = provider.requests.find(request => request.stageId === second && request.callId !== crashedCall)!;
  const inputs = await readJson<{ entries: { role: string; path: string; sha256: string | null }[] }>(root, callPaths(newCall.callId).inputs);
  return { root, note, entry: inputs.entries.find(item => item.role === "research_note")! };
}
const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

test("a crash after the new research note was written and before run/registry.json: the stage's new call names the version file with the note's bytes, not the mutable current note, so its recorded sha still matches after the stage is delivered again (sweep 2026-09-27, M2-M4-7)", async t => {
  const { root, note, entry } = await crashBeforeRegistry(t);
  assert.equal(entry.path, STAGE_TWO_VERSION, "the immutable version file with the note's bytes");
  assert.equal(entry.sha256, sha256(note));
  assert.equal(sha256(await readBytes(root, entry.path)), entry.sha256, "the recorded sha matches the named file after the stage was delivered again");
  assert.notEqual(sha256(await readBytes(root, "run/current-research.md")), entry.sha256, "the current note has changed since (the new call's note)");
});

test("the version file named after such a crash is the last in name order that holds the note's bytes, and never bytes kept aside as .unreadable- (post-M8 review, second block)", async t => {
  // Two more files with the note's bytes: bytes kept aside under the name store.moveAside gives them (commit.ts applyDelivery keeps a
  // version file's other bytes so), which sorts after the version file, and a version file whose name sorts before it.
  const keptAside = "run/versions/research-note-02-source_resolution_digest.unreadable-2026-09-27T01-02-03-004Z.md";
  const earlier = "run/versions/research-note-01-reference_intake-2.md";
  const { root, note, entry } = await crashBeforeRegistry(t, async (root, note) => {
    await fs.writeFile(path.join(root, keptAside), note);
    await fs.writeFile(path.join(root, earlier), note);
  });
  assert.notEqual(entry.path, keptAside, "bytes kept aside are never named");
  assert.notEqual(entry.path, earlier, "not the first in name order");
  assert.equal(entry.path, STAGE_TWO_VERSION, "the last in name order of the version files with the note's bytes");
  assert.equal(entry.sha256, sha256(note));
  assert.equal(sha256(await readBytes(root, entry.path)), entry.sha256);
});
