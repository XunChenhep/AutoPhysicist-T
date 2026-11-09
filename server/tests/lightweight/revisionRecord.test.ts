// The revision record (charter 6; implementation plan M3 item 9): only appended to, indexed by byte
// range, never parsed; an external edit is kept, registered and followed by a new file without any
// pause or rejection; bytes appended before a crash and not yet indexed are registered, never truncated.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { callPaths } from "../../src/lightweight/calls.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import { RunLog, type RunEvent } from "../../src/lightweight/events.js";
import { appendRevisionEntry, readRevisionIndex, REVISION_INDEX_PATH, REVISION_RECORD_PATH, revisionMaterial } from "../../src/lightweight/revisionRecord.js";
import { LIGHTWEIGHT_STAGES } from "../../src/lightweight/stages.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import { ScriptedProvider, syntheticAnswer } from "./helpers/scriptedProvider.js";
import { structuredAnswer } from "./helpers/scriptedTools.js";
import { readJson, readJsonLines, readText, tempDirectory, newTask } from "./helpers/taskFixture.js";
import { random } from "./helpers/random.js";

const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const [FIRST, SECOND, THIRD] = LIGHTWEIGHT_STAGES.map(stage => stage.id);

function entryText(next: () => number, index: number): string {
  const words = ["issue", "revision", "修订", "问题", "claim narrowed", "α ≠ β", "$x^2$", "file", "\\frac{a}{b}"];
  const lines = Array.from({ length: 1 + Math.floor(next() * 5) }, () => Array.from({ length: 1 + Math.floor(next() * 8) }, () => words[Math.floor(next() * words.length)]).join(" "));
  return next() < 0.3
    ? `## Stage ${index}, delivered\n\nIssues and revisions were not given separately (未单独给出). Raw answer: calls/x/answer.txt.\n\n`
    : `## Stage ${index}, delivered\n\n${lines.join("\n")}\n\nRegistered by path and version: body b.md (sha256 0123456789abcdef).\n\n`;
}

test("100 random delivery sequences: appended bytes never change earlier bytes, every range matches its text, repeats and crash tails are registered once", async t => {
  const base = await tempDirectory(t);
  const next = random(9);
  for (let sequence = 0; sequence < 100; sequence++) {
    const store = new FileRunStore(path.join(base, `task-${sequence}`));
    const log = new RunLog(store, () => "2026-09-24T00:00:00.000Z");
    const texts: string[] = [];
    let previous: Buffer = Buffer.alloc(0);
    const count = 1 + Math.floor(next() * 5);
    for (let index = 0; index < count; index++) {
      const text = entryText(next, index);
      texts.push(text);
      const key = `stage-${index}`;
      if (next() < 0.2) await store.appendText(REVISION_RECORD_PATH, text); // a crash after the append and before the index line
      await appendRevisionEntry(store, log, { key, stageId: null, text, now: "t" });
      if (next() < 0.2) await appendRevisionEntry(store, log, { key, stageId: null, text, now: "t" }); // a repeated application
      const bytes = await store.readBytes(REVISION_RECORD_PATH);
      assert.ok(bytes.subarray(0, previous.length).equals(previous), `sequence ${sequence}, entry ${index}: earlier bytes unchanged`);
      previous = bytes;
    }
    assert.equal(previous.toString("utf8"), texts.join(""), `sequence ${sequence}: each entry exactly once, in order`);
    const index = await readRevisionIndex(store);
    assert.equal(index.length, count);
    for (const [position, entry] of index.entries()) {
      assert.equal(entry.kind, "entry");
      assert.equal(previous.subarray(entry.start, entry.end).toString("utf8"), texts[position]);
      assert.equal(entry.prefixSha256, sha256(previous.subarray(0, entry.end)));
    }
  }
});

test("a partial append left by a crash is registered as an unindexed tail and never truncated; the entry is appended after it", async t => {
  const store = new FileRunStore(await tempDirectory(t));
  const log = new RunLog(store, () => "t");
  await appendRevisionEntry(store, log, { key: "a", stageId: null, text: "first entry\n", now: "t" });
  await store.appendText(REVISION_RECORD_PATH, "second en");
  await appendRevisionEntry(store, log, { key: "b", stageId: null, text: "second entry\n", now: "t" });
  assert.equal(await store.readText(REVISION_RECORD_PATH), "first entry\nsecond ensecond entry\n");
  const index = await readRevisionIndex(store);
  assert.deepEqual(index.map(entry => [entry.kind, entry.start, entry.end]), [["entry", 0, 12], ["unindexed_tail", 12, 21], ["entry", 21, 34]]);
});

test("an external edit of revision-record.md: its bytes are kept and registered, the record continues in a new file, the event is a user action, and nothing pauses or is rejected", async t => {
  const { root } = await newTask(t);
  const answers = [structuredAnswer({ body: "Body one.\n", issues: ["Issue from stage one.\n"] }), structuredAnswer({ body: "Body two.\n", issues: ["Issue from stage two.\n"] })];
  const provider = new ScriptedProvider((request, number) => (number <= 2 ? { text: answers[number - 1], finishReason: "stop" } : syntheticAnswer(request)));
  const engine = await LightweightEngine.open(root, { provider });
  await engine.advance();
  const original = await readText(root, REVISION_RECORD_PATH);
  const edited = original.replace("Issue from stage one.", "Issue edited by the user.");
  await fs.writeFile(path.join(root, REVISION_RECORD_PATH), edited);
  const result = await engine.advance();
  assert.deepEqual(result.view.position?.delivered, [FIRST, SECOND]);
  const events = await readJsonLines<RunEvent>(root, "run/events.jsonl");
  const external = events.filter(event => event.kind === "external_edit");
  assert.equal(external.length, 1);
  assert.equal(external[0].class, "user_action");
  assert.equal(events.filter(event => event.kind === "technical_pause" || event.kind === "rejection").length, 0, "no pause, no rejection");
  assert.equal(await readText(root, "run/revision-record-external-edit-1.md"), edited, "the edited bytes are kept");
  assert.equal(await readText(root, REVISION_RECORD_PATH), edited, "the edited file itself is left as the user left it");
  const continued = await readText(root, "run/revision-record-2.md");
  assert.ok(continued.startsWith(`This revision record continues ${REVISION_RECORD_PATH}`));
  assert.ok(continued.includes("Issue from stage two."));
  const index = await readRevisionIndex(new FileRunStore(root));
  assert.deepEqual(index.map(entry => entry.kind), ["entry", "external_edit", "file_started", "entry"]);
  assert.deepEqual(revisionMaterial(index).map(item => item.path), ["run/revision-record-external-edit-1.md", "run/revision-record-2.md"]);
  // The next request carries the kept copy and the new file; the registry names both.
  await engine.advance();
  const third = provider.requests[2].requestText;
  assert.ok(third.includes("Issue edited by the user.") && third.includes("Issue from stage two."));
  const registry = await readJson<{ revisionRecord: { files: string[]; index: string } }>(root, "run/registry.json");
  assert.deepEqual(registry.revisionRecord, { index: REVISION_INDEX_PATH, files: ["run/revision-record-external-edit-1.md", "run/revision-record-2.md"] });
  const inputs = await readJson<{ entries: { role: string; path: string }[] }>(root, callPaths(provider.callIds[2]).inputs);
  assert.deepEqual(inputs.entries.filter(entry => entry.role === "revision_record").map(entry => entry.path), ["run/revision-record-external-edit-1.md", "run/revision-record-2.md"]);
  assert.equal((await engine.getState()).position?.delivered.at(-1), THIRD);
});

test("a revision record deleted or shortened outside the engine is registered as an external edit too; the run continues", async t => {
  const { root } = await newTask(t);
  const provider = new ScriptedProvider(() => ({ text: structuredAnswer({ body: "Body.\n", issues: ["An issue.\n"] }), finishReason: "stop" }));
  const engine = await LightweightEngine.open(root, { provider });
  await engine.advance();
  await fs.rm(path.join(root, REVISION_RECORD_PATH));
  const result = await engine.advance();
  assert.deepEqual(result.view.position?.delivered, [FIRST, SECOND]);
  const index = await readRevisionIndex(new FileRunStore(root));
  assert.ok(index.some(entry => entry.kind === "external_edit" && entry.originalPath === REVISION_RECORD_PATH));
  assert.equal((await readJsonLines<RunEvent>(root, "run/events.jsonl")).filter(event => event.kind === "technical_pause").length, 0);
});

test("text appended at the end of revision-record.md outside the engine is an external edit (user action): it is registered at once and goes with the very next request; it is never taken for a crash tail (review of M3)", async t => {
  const { root } = await newTask(t);
  const provider = new ScriptedProvider((request, number) => (number === 1 ? { text: structuredAnswer({ body: "Body one.\n", issues: ["Issue one.\n"] }), finishReason: "stop" } : syntheticAnswer(request)));
  const engine = await LightweightEngine.open(root, { provider });
  await engine.advance();
  const before = await readText(root, REVISION_RECORD_PATH);
  const appended = "\nUSER APPENDED NOTE: please revisit claim 2.\n";
  await fs.appendFile(path.join(root, REVISION_RECORD_PATH), appended);
  await engine.advance();
  const second = provider.requests[1].requestText;
  assert.ok(second.includes("USER APPENDED NOTE: please revisit claim 2."), "the very next request carries the user's text");
  const inputs = await readJson<{ entries: { role: string; path: string; range?: { start: number; end: number } }[] }>(root, callPaths(provider.callIds[1]).inputs);
  const range = inputs.entries.find(entry => entry.role === "revision_record")!.range!;
  assert.deepEqual(range, { start: 0, end: Buffer.byteLength(before + appended) });
  const index = await readRevisionIndex(new FileRunStore(root));
  assert.deepEqual(index.map(entry => entry.kind), ["entry", "external_append", "entry"]);
  const external = (await readJsonLines<RunEvent>(root, "run/events.jsonl")).filter(event => event.kind === "external_edit");
  assert.equal(external.length, 1);
  assert.equal(external[0].class, "user_action");
  assert.equal((await readJsonLines<RunEvent>(root, "run/events.jsonl")).filter(event => event.kind === "technical_pause").length, 0);
  assert.ok((await readText(root, REVISION_RECORD_PATH)).startsWith(before + appended), "nothing the user wrote is moved or truncated");
});

test("a revision record shortened to a prefix outside the engine is an external edit: the shortened bytes are kept and the record continues in a new file (review of M3)", async t => {
  const { root } = await newTask(t);
  const provider = new ScriptedProvider(() => ({ text: structuredAnswer({ body: "Body.\n", issues: ["An issue that is long enough to be cut in half.\n"] }), finishReason: "stop" }));
  const engine = await LightweightEngine.open(root, { provider });
  await engine.advance();
  const whole = await readText(root, REVISION_RECORD_PATH);
  const prefix = whole.slice(0, Math.floor(whole.length / 2));
  await fs.writeFile(path.join(root, REVISION_RECORD_PATH), prefix);
  assert.deepEqual((await engine.advance()).view.position?.delivered, [FIRST, SECOND]);
  const index = await readRevisionIndex(new FileRunStore(root));
  assert.deepEqual(index.map(entry => entry.kind), ["entry", "external_edit", "file_started", "entry"]);
  assert.equal(await readText(root, "run/revision-record-external-edit-1.md"), prefix);
  assert.ok(provider.requests[1].requestText.includes(prefix) && !provider.requests[1].requestText.includes(whole.slice(prefix.length)), "the request carries the record as the user left it");
});

test("after the record continues in a new file, later edits of the earlier file, or of its kept copy, are registered and carried by the next request (review of M3)", async t => {
  const { root } = await newTask(t);
  const provider = new ScriptedProvider((_request, number) => ({ text: structuredAnswer({ body: `Body ${number}.\n`, issues: [`Issue from call ${number}.\n`] }), finishReason: "stop" }));
  const engine = await LightweightEngine.open(root, { provider });
  await engine.advance();
  await fs.writeFile(path.join(root, REVISION_RECORD_PATH), "FIRST USER EDIT.\n");
  await engine.advance();
  assert.ok(provider.requests[1].requestText.includes("FIRST USER EDIT."));
  await fs.writeFile(path.join(root, REVISION_RECORD_PATH), "SECOND USER EDIT.\n");
  await engine.advance();
  const third = provider.requests[2].requestText;
  assert.ok(third.includes("SECOND USER EDIT.") && !third.includes("FIRST USER EDIT."), "the next request carries the earlier file as the user left it");
  const material = revisionMaterial(await readRevisionIndex(new FileRunStore(root)));
  assert.deepEqual(material.map(item => item.path), ["run/revision-record-external-edit-2.md", "run/revision-record-2.md"]);
  await fs.writeFile(path.join(root, "run/revision-record-external-edit-2.md"), "EDITED KEPT COPY.\n");
  await engine.advance();
  const fourth = provider.requests[3].requestText;
  assert.ok(fourth.includes("EDITED KEPT COPY."), "an edit of the kept copy is carried too");
  const events = (await readJsonLines<RunEvent>(root, "run/events.jsonl")).filter(event => event.kind === "external_edit");
  assert.equal(events.length, 3, "each change is one user-action event");
  assert.ok(events.every(event => event.class === "user_action"));
  assert.equal((await readJsonLines<RunEvent>(root, "run/events.jsonl")).filter(event => event.kind === "technical_pause").length, 0);
});

test("text appended outside the engine between a request and its delivery is registered as an external append, not as a crash tail (unit, review of M3)", async t => {
  const store = new FileRunStore(await tempDirectory(t));
  const log = new RunLog(store, () => "t");
  await appendRevisionEntry(store, log, { key: "a", stageId: null, text: "first entry\n", now: "t" });
  await store.appendText(REVISION_RECORD_PATH, "user note\n");
  const outcome = await appendRevisionEntry(store, log, { key: "b", stageId: null, text: "second entry\n", now: "t" });
  assert.deepEqual([outcome.externalAppend, outcome.unindexedTail], [{ path: REVISION_RECORD_PATH, start: 12, end: 22 }, null]);
  assert.deepEqual((await readRevisionIndex(store)).map(entry => [entry.kind, entry.start, entry.end]), [["entry", 0, 12], ["external_append", 12, 22], ["entry", 22, 35]]);
  assert.equal(await store.readText(REVISION_RECORD_PATH), "first entry\nuser note\nsecond entry\n");
});
