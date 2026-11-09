// Splitter fuzz and tool-round classification (implementation plan M3 items 1 and 3; acceptance:
// "拆分模糊测试分两种模式"). The splitter never rejects: every answer is delivered or is a tool round,
// and the pieces joined in order are the answer, byte for byte. What is delivered is compared with an
// independent reading of the pieces (helpers/splitOracle.ts), and the tool-round decision with the
// classification rule applied to the blocks as written.
import assert from "node:assert/strict";
import test from "node:test";
import { interpretAnswer, markerOf, reassemble, splitAnswer, type InterpretedAnswer } from "../../src/lightweight/splitter.js";
import { isNoneLike, parseToolBlock } from "../../src/lightweight/toolRequests.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import { callPaths } from "../../src/lightweight/calls.js";
import { planFileNames, sanitizeFileName } from "../../src/lightweight/fileBlocks.js";
import { LIGHTWEIGHT_STAGES, stageDirectory } from "../../src/lightweight/stages.js";
import { normalizeTaskPath } from "../../src/lightweight/store.js";
import type { RunEvent } from "../../src/lightweight/events.js";
import { ScriptedProvider } from "./helpers/scriptedProvider.js";
import { arbitraryAnswer, arbitraryFileName, fuzzSeed, random } from "./helpers/random.js";
import { deliveredProducts, expectedDelivery } from "./helpers/splitOracle.js";
import { assertInvariants, newTask, readDelivery, readJsonLines, readText } from "./helpers/taskFixture.js";

function assertLossless(text: string, label: string): void {
  const split = splitAnswer(text);
  assert.equal(reassemble(split), text, `${label}: pieces joined are the answer`);
  assert.ok(Buffer.from(reassemble(split), "utf8").equals(Buffer.from(text, "utf8")), `${label}: byte-exact`);
  let offset = 0;
  for (const piece of split.pieces) {
    assert.equal(piece.start, offset, `${label}: pieces are contiguous`);
    assert.ok(piece.end > piece.start, `${label}: no empty piece`);
    offset = piece.end;
  }
  assert.equal(offset, text.length, `${label}: pieces cover the answer`);
}

const toLf = (text: string) => text.replace(/\r\n?/g, "\n");

test("fuzz, toolsAvailable=false: 1000 arbitrary non-empty answers are all deliveries, split losslessly (byte-exact); what is delivered equals an independent reading of the pieces; nothing is rejected", () => {
  const seed = fuzzSeed(20260924);
  const next = random(seed);
  const kinds = new Map<string, number>();
  for (let index = 0; index < 1000; index++) {
    const text = arbitraryAnswer(next);
    const label = `seed ${seed}, case ${index}`;
    assertLossless(text, label);
    for (const wrapUp of [false, true]) {
      const manuscriptStage = index % 7 === 0;
      const answer = interpretAnswer(text, { toolsOffered: false, wrapUp, manuscriptStage });
      assert.equal(answer.kind, "delivery", `${label}: without tools every answer is a delivery`);
      if (answer.kind !== "delivery") continue;
      assert.ok(answer.body.length > 0, `${label}: the body is never empty`);
      assert.deepEqual(deliveredProducts(answer), expectedDelivery(text, manuscriptStage), `${label}: body, research note, issues and files are the sections as written`);
      kinds.set(answer.structured ? "structured" : "whole", (kinds.get(answer.structured ? "structured" : "whole") ?? 0) + 1);
    }
  }
  assert.ok((kinds.get("structured") ?? 0) > 100 && (kinds.get("whole") ?? 0) > 100, `the fuzz covers both kinds: ${JSON.stringify([...kinds])}`);
});

test("fuzz through the engine: 50 arbitrary answers across two 25-stage runs are all delivered; the delivered files are the sections as written, inside the stage's files/; invariants hold; zero rejections and zero pauses", async t => {
  for (const base of [11, 12]) {
    const seed = fuzzSeed(base);
    const next = random(seed);
    const answers = new Map<string, string>();
    const { root } = await newTask(t);
    const provider = new ScriptedProvider(request => {
      const text = arbitraryAnswer(next);
      answers.set(request.callId, text);
      return { text, finishReason: "stop" };
    });
    const engine = await LightweightEngine.open(root, { provider });
    await engine.setAuto(true);
    const done = await engine.runAuto();
    assert.deepEqual(done.view.machine, { kind: "flow_complete" }, `seed ${seed}`);
    assert.equal(provider.count, 25);
    await assertInvariants(root);
    let previousNote = await readText(root, "run/versions/research-note-00-initial.md");
    for (const stage of LIGHTWEIGHT_STAGES) {
      const label = `seed ${seed}, ${stage.id}`;
      const record = await readDelivery(root, stage.id);
      assert.equal(record.stageId, stage.id, `${label}: the engine's delivery record was not overwritten`);
      const raw = await readText(root, callPaths(record.callIds[0]).answer);
      assert.equal(raw, answers.get(record.callIds[0]));
      assert.equal(record.pieces!.map(piece => raw.slice(piece.start, piece.end)).join(""), raw, `${label}: the recorded pieces rebuild the raw answer`);
      const expected = expectedDelivery(raw, ["manuscript_draft", "manuscript_review", "journal_fit_review"].includes(stage.id));
      assert.equal(await readText(root, record.bodyPath), toLf(expected.body), `${label}: body.md`);
      const note = await readText(root, record.researchNote.path);
      assert.equal(note, expected.researchNote === null ? previousNote : toLf(expected.researchNote), `${label}: research note (given, or carried forward)`);
      previousNote = note;
      if (expected.issues.length) assert.equal(await readText(root, record.issuesAndRevisions.path!), expected.issues.map(toLf).join("\n"), `${label}: issues and revisions`);
      else assert.equal(record.issuesAndRevisions.path, null, `${label}: no issues file`);
      assert.equal(record.fileBlocks!.length, expected.files.length, `${label}: one saved file per block`);
      for (const [index, block] of record.fileBlocks!.entries()) {
        assert.ok(block.path.startsWith(`${stageDirectory(stage.id)}/files/`), `${label}: ${block.path} is inside the stage's files/`);
        assert.equal(block.givenName, expected.files[index].givenName);
        assert.equal(await readText(root, block.path), expected.files[index].content, `${label}: file ${block.givenName} holds its section as written`);
      }
    }
    const events = await readJsonLines<RunEvent>(root, "run/events.jsonl");
    assert.deepEqual(events.filter(event => event.kind === "rejection" || event.kind === "technical_pause"), [], `seed ${seed}: no rejection, no pause`);
  }
});

test("separator lines: own line only, case and spacing tolerated, never inside a code fence", () => {
  assert.deepEqual(markerOf("=== AP:RESEARCH-NOTE ==="), { kind: "research_note" });
  assert.deepEqual(markerOf("   ===ap: research note ===   "), { kind: "research_note" });
  assert.deepEqual(markerOf("===== AP : ISSUES AND REVISIONS ====="), { kind: "issues" });
  assert.deepEqual(markerOf("=== ap:tool_requests ==="), { kind: "tool_requests" });
  assert.deepEqual(markerOf("=== AP:FILE  src/model.py ==="), { kind: "file", name: "src/model.py" });
  assert.deepEqual(markerOf("=== AP:Manuscript-File paper.tex ==="), { kind: "manuscript_file", name: "paper.tex" });
  assert.deepEqual(markerOf("=== AP:END-FILE ==="), { kind: "end_file" });
  assert.deepEqual(markerOf("\t===\tAP\t:\tEND-FILE\t===\t"), { kind: "end_file" });
  assert.equal(markerOf("see === AP:RESEARCH-NOTE === here"), null, "not on its own line");
  assert.equal(markerOf("== AP:RESEARCH-NOTE =="), null, "two equals signs are text");
  assert.equal(markerOf("=== AP:SOMETHING ELSE ==="), null);
  assert.equal(markerOf("=== AP: ==="), null);
  assert.equal(markerOf("=== AP ==="), null);
  assert.equal(markerOf("===AP:END-FILE"), null, "the closing run of = is required");
  const fenced = "Body\n```\n=== AP:RESEARCH-NOTE ===\nnot a note\n```\nmore\n";
  const answer = interpretAnswer(fenced, { toolsOffered: true, wrapUp: false, manuscriptStage: false });
  assert.equal(answer.kind, "delivery");
  assert.equal(answer.kind === "delivery" && answer.structured, false, "the fenced separator is text");
  assert.equal(answer.kind === "delivery" && answer.body, fenced);
  const tilde = interpretAnswer("~~~\n=== AP:FILE x ===\n~~~\n=== AP:RESEARCH-NOTE ===\nnote\n", { toolsOffered: false, wrapUp: false, manuscriptStage: false });
  assert.equal(tilde.kind === "delivery" && tilde.files.length, 0);
  assert.equal(tilde.kind === "delivery" && tilde.researchNote, "note\n");
});

test("a code fence line opened inside a file block and never closed there (LaTeX ~~~, an unclosed ```) does not swallow END-FILE and the later separators; a closed fence in a Markdown file still quotes a separator (review of M3)", () => {
  for (const line of ["~~~\\quad $x=1$", "~~~~Indented line", "```python"]) {
    const text = `Body.\n=== AP:MANUSCRIPT-FILE main.tex ===\n\\section{A}\n${line}\nMore LaTeX.\n=== AP:END-FILE ===\nBody after file.\n=== AP:RESEARCH-NOTE ===\nNew note v2\n=== AP:ISSUES-AND-REVISIONS ===\nFixed eq. 3\n`;
    assertLossless(text, line);
    const answer = interpretAnswer(text, { toolsOffered: false, wrapUp: false, manuscriptStage: true });
    assert.equal(answer.kind, "delivery");
    if (answer.kind !== "delivery") continue;
    assert.deepEqual(answer.files, [{ givenName: "main.tex", content: `\\section{A}\n${line}\nMore LaTeX.\n`, manuscript: true, terminated: true }], line);
    assert.equal(answer.researchNote, "New note v2\n", `${line}: the research note is read`);
    assert.deepEqual(answer.issues, ["Fixed eq. 3\n"], `${line}: the issues are read`);
    assert.equal(answer.body, "Body.\nBody after file.\n");
    assert.ok(answer.notes.some(note => note.kind === "file_block_fence_ignored"), `${line}: the reading is noted`);
  }
  const markdown = "=== AP:FILE notes.md ===\nHow to write a file block:\n```\n=== AP:END-FILE ===\n```\nDone.\n=== AP:END-FILE ===\nBody.\n";
  const quoted = interpretAnswer(markdown, { toolsOffered: false, wrapUp: false, manuscriptStage: false });
  assert.equal(quoted.kind === "delivery" && quoted.files[0].content, "How to write a file block:\n```\n=== AP:END-FILE ===\n```\nDone.\n", "a closed fence inside a Markdown file still quotes END-FILE");
  assert.ok(quoted.kind === "delivery" && !quoted.notes.some(note => note.kind === "file_block_fence_ignored"));
});

test("a structured answer: body, research note, several issues sections (all kept), files; missing parts are noted, never asked for", () => {
  const text = "# Stage body\n\nResult.\n=== AP:RESEARCH-NOTE ===\nNew note.\n=== AP:ISSUES-AND-REVISIONS ===\nFirst issue.\n"
    + "=== AP:FILE data/table.csv ===\na,b\n1,2\n=== AP:END-FILE ===\nMore body after the file.\n=== AP:ISSUES-AND-REVISIONS ===\nSecond issue.\n";
  const answer = interpretAnswer(text, { toolsOffered: true, wrapUp: false, manuscriptStage: false });
  assert.equal(answer.kind, "delivery");
  if (answer.kind !== "delivery") return;
  assert.equal(answer.body, "# Stage body\n\nResult.\nMore body after the file.\n");
  assert.equal(answer.researchNote, "New note.\n");
  assert.deepEqual(answer.issues, ["First issue.\n", "Second issue.\n"]);
  assert.deepEqual(answer.files, [{ givenName: "data/table.csv", content: "a,b\n1,2\n", manuscript: false, terminated: true }]);
  const bare = interpretAnswer("Only a body.\n", { toolsOffered: true, wrapUp: false, manuscriptStage: false });
  assert.equal(bare.kind === "delivery" && bare.body, "Only a body.\n");
  assert.equal(bare.kind === "delivery" && bare.researchNote, null);
  assert.ok(bare.notes.some(note => note.kind === "whole_answer_as_body" && note.text.includes("carried forward") && note.text.includes("not given separately")));
  const noIssues = interpretAnswer("Body\n=== AP:RESEARCH-NOTE ===\nnote\n", { toolsOffered: false, wrapUp: false, manuscriptStage: false });
  assert.ok(noIssues.notes.some(note => note.kind === "issues_not_given" && note.text.includes("未单独给出")));
});

/** Classification cases with tools offered (acceptance: fenced marker, [], none, all delivered). */
const CLASSIFICATION: { name: string; text: string; wrapUp?: boolean; toolsOffered?: boolean; expected: InterpretedAnswer["kind"]; entries?: number }[] = [
  { name: "no separator", text: "Just a report.\n", expected: "delivery" },
  { name: "marker inside a code fence", text: "Example:\n```\n=== AP:TOOL-REQUESTS ===\n[{\"tool\":\"read_file\",\"path\":\"a\"}]\n```\n", expected: "delivery" },
  { name: "empty array", text: "Body\n=== AP:TOOL-REQUESTS ===\n[]\n", expected: "delivery" },
  { name: "none", text: "Body\n=== AP:TOOL-REQUESTS ===\nnone\n", expected: "delivery" },
  { name: "None. with a fence", text: "Body\n=== AP:TOOL-REQUESTS ===\n```\nNone.\n```\n", expected: "delivery" },
  { name: "[none]", text: "Complete body.\n=== AP:TOOL-REQUESTS ===\n[none]\n", expected: "delivery" },
  { name: "{none}", text: "Complete body.\n=== AP:TOOL-REQUESTS ===\n{none}\n", expected: "delivery" },
  { name: "[N/A]", text: "Complete body.\n=== AP:TOOL-REQUESTS ===\n[N/A]\n", expected: "delivery" },
  { name: "[None needed]", text: "Complete body.\n=== AP:TOOL-REQUESTS ===\n[None needed]\n", expected: "delivery" },
  { name: "[\"none\"]", text: "Complete body.\n=== AP:TOOL-REQUESTS ===\n[\"none\"]\n", expected: "delivery" },
  { name: "[ 'none' ]", text: "Complete body.\n=== AP:TOOL-REQUESTS ===\n[ 'none' ]\n", expected: "delivery" },
  { name: "[] (no tools needed)", text: "Complete body.\n=== AP:TOOL-REQUESTS ===\n[] (no tools needed)\n", expected: "delivery" },
  { name: "prose in brackets", text: "Complete body.\n=== AP:TOOL-REQUESTS ===\n[see the discussion above]\n", expected: "delivery" },
  { name: "empty block", text: "Body\n=== AP:TOOL-REQUESTS ===\n\n", expected: "delivery" },
  { name: "empty block at the end", text: "Body\n=== AP:TOOL-REQUESTS ===", expected: "delivery" },
  { name: "prose only", text: "Body\n=== AP:TOOL-REQUESTS ===\nI do not need tools for this stage.\n", expected: "delivery" },
  { name: "null", text: "=== AP:TOOL-REQUESTS ===\nnull\n", expected: "delivery" },
  { name: "empty object", text: "=== AP:TOOL-REQUESTS ===\n{}\n", expected: "delivery" },
  { name: "one valid entry", text: "Why.\n=== AP:TOOL-REQUESTS ===\n[{\"tool\":\"read_file\",\"path\":\"a.txt\"}]\n", expected: "tool_round", entries: 1 },
  { name: "a lone object", text: "=== AP:TOOL-REQUESTS ===\n{\"tool\":\"read_file\",\"path\":\"a.txt\"}\n", expected: "tool_round", entries: 1 },
  { name: "fenced json array", text: "=== AP:TOOL-REQUESTS ===\n```json\n[{\"tool\":\"search\",\"query\":\"x\"},{\"tool\":\"list_files\"}]\n```\n", expected: "tool_round", entries: 2 },
  { name: "invalid entries only (still a round)", text: "=== AP:TOOL-REQUESTS ===\n[\"read everything\", 42]\n", expected: "tool_round", entries: 2 },
  { name: "unreadable JSON (one unexecutable entry)", text: "=== AP:TOOL-REQUESTS ===\n[{\"tool\": \"read_file\", \"path\": }\n", expected: "tool_round", entries: 1 },
  { name: "trailing comma read leniently", text: "=== AP:TOOL-REQUESTS ===\n[{\"tool\":\"read_file\",\"path\":\"a\"},]\n", expected: "tool_round", entries: 1 },
  { name: "JSON followed by text", text: "=== AP:TOOL-REQUESTS ===\n[{\"tool\":\"read_file\",\"path\":\"a\"}]\nThen I continue.\n", expected: "tool_round", entries: 1 },
  { name: "JSON lines", text: "=== AP:TOOL-REQUESTS ===\n{\"tool\":\"read_file\",\"path\":\"a\"}\n{\"tool\":\"read_file\",\"path\":\"b\"}\n", expected: "tool_round", entries: 2 },
  { name: "JSON lines followed by text (every request is read)", text: "=== AP:TOOL-REQUESTS ===\n{\"tool\":\"list_files\"}\n{\"tool\":\"read_file\",\"path\":\"task.json\"}\nTRAILING-MODEL-TEXT\n", expected: "tool_round", entries: 2 },
  { name: "prose around a fenced JSON block", text: "=== AP:TOOL-REQUESTS ===\nPlease run:\n```json\n[{\"tool\":\"read_file\",\"path\":\"a\"}]\n```\n", expected: "tool_round", entries: 1 },
  { name: "requests, then a data example that is not a request", text: "=== AP:TOOL-REQUESTS ===\n[{\"tool\":\"read_file\",\"path\":\"a\"}]\nThe table will look like:\n[1, 2, 3]\n", expected: "tool_round", entries: 1 },
  { name: "two blocks taken together", text: "=== AP:TOOL-REQUESTS ===\n[{\"tool\":\"read_file\",\"path\":\"a\"}]\n=== AP:TOOL-REQUESTS ===\n[{\"tool\":\"read_file\",\"path\":\"b\"}]\n", expected: "tool_round", entries: 2 },
  { name: "case and spacing of the marker", text: "  === ap : tool requests ===\n[{\"tool\":\"read_file\",\"path\":\"a\"}]\n", expected: "tool_round", entries: 1 },
  { name: "entries in a wrap-up answer", text: "Body\n=== AP:TOOL-REQUESTS ===\n[{\"tool\":\"read_file\",\"path\":\"a\"}]\n", wrapUp: true, expected: "delivery" },
  { name: "entries when no tools were offered", text: "Body\n=== AP:TOOL-REQUESTS ===\n[{\"tool\":\"read_file\",\"path\":\"a\"}]\n", toolsOffered: false, expected: "delivery" },
];

/** The tool-round rule of plan M3 item 3 applied to the blocks as written (independent of interpretAnswer). */
function expectedKind(text: string, toolsOffered: boolean, wrapUp: boolean): { kind: InterpretedAnswer["kind"]; entries: number } {
  const split = splitAnswer(text);
  const blocks = split.pieces.filter(piece => piece.marker === "tool_requests")
    .map(marker => split.pieces.filter(piece => piece.kind === "tool_block" && piece.section === marker.section).map(piece => text.slice(piece.start, piece.end)).join(""));
  const entries = blocks.reduce((sum, block) => sum + parseToolBlock(block).entries.length, 0);
  return { kind: blocks.length && entries > 0 && toolsOffered && !wrapUp ? "tool_round" : "delivery", entries };
}

test("fuzz, toolsAvailable=true: the classification of each case (fenced marker, [], none-like words, prose, entries, wrap-up) and of 400 random answers follows the rule; losslessness everywhere", () => {
  for (const item of CLASSIFICATION) {
    assertLossless(item.text, item.name);
    const answer = interpretAnswer(item.text, { toolsOffered: item.toolsOffered ?? true, wrapUp: item.wrapUp ?? false, manuscriptStage: false });
    assert.equal(answer.kind, item.expected, item.name);
    if (answer.kind === "tool_round") {
      assert.equal(answer.entries.length, item.entries, `${item.name}: entries`);
      assert.equal(answer.split.pieces.filter(piece => piece.kind !== "tool_block" && piece.marker !== "tool_requests").map(piece => item.text.slice(piece.start, piece.end)).join(""), answer.outsideText);
    } else if (item.text.includes("=== AP:TOOL-REQUESTS ===") && !item.text.includes("```\n=== AP:TOOL")) {
      assert.ok(answer.body.includes("=== AP:TOOL-REQUESTS ==="), `${item.name}: the unexecuted block stays in the body`);
      assert.ok(answer.notes.some(note => note.kind === "tool_block_not_executed"), `${item.name}: noted`);
    }
  }
  const seed = fuzzSeed(7);
  const next = random(seed);
  let rounds = 0;
  for (let index = 0; index < 400; index++) {
    const text = arbitraryAnswer(next);
    const wrapUp = index % 5 === 0;
    const answer = interpretAnswer(text, { toolsOffered: true, wrapUp, manuscriptStage: false });
    const expected = expectedKind(text, true, wrapUp);
    assert.equal(answer.kind, expected.kind, `seed ${seed}, tools case ${index}: classification`);
    if (answer.kind === "tool_round") {
      rounds++;
      assert.equal(answer.entries.length, expected.entries, `seed ${seed}, tools case ${index}: every entry of every block`);
      assert.equal(answer.outsideText, answer.split.pieces.filter(piece => piece.kind !== "tool_block" && piece.marker !== "tool_requests").map(piece => text.slice(piece.start, piece.end)).join(""));
    } else assert.deepEqual(deliveredProducts(answer), expectedDelivery(text, false), `seed ${seed}, tools case ${index}: delivery products`);
    assertLossless(text, `tools case ${index}`);
  }
  assert.ok(rounds > 0, "some random answers are tool rounds");
});

test("tool block parsing is lenient, keeps string values as written, reports other text, and never invents an entry: forms and entries", () => {
  assert.equal(parseToolBlock("").form, "empty");
  assert.equal(parseToolBlock(" none ").form, "none");
  assert.equal(parseToolBlock("No tool requests needed.").form, "none");
  for (const none of ["[none]", "{none}", "[N/A]", "[None needed]", "[\"none\"]", "['none']", "[ none ]", "(none)", "[no tools]", "“none”"]) {
    assert.ok(isNoneLike(none), none);
    assert.deepEqual([parseToolBlock(none).form, parseToolBlock(none).entries.length], ["none", 0], none);
  }
  assert.deepEqual(parseToolBlock("[\"none\", null]").entries, [], "none-like strings and null inside an array are not requests");
  const prose = parseToolBlock("I only explain here.");
  assert.deepEqual([prose.form, prose.otherText], ["prose", true]);
  assert.equal(parseToolBlock("[]").entries.length, 0);
  const repaired = parseToolBlock("[{\"a\":1},]");
  assert.deepEqual([repaired.form, repaired.repaired, repaired.otherText], ["json", true, false]);
  const withText = parseToolBlock("[{\"tool\":\"list_files\"}] and then text");
  assert.deepEqual([withText.form, withText.otherText, withText.entries.length], ["json_with_text", true, 1]);
  const lines = parseToolBlock("{\"a\":1}\n{\"b\":2}");
  assert.deepEqual([lines.form, lines.entries.length], ["json_lines", 2]);
  const both = parseToolBlock("{\"tool\":\"list_files\"}\n{\"tool\":\"read_file\",\"path\":\"task.json\"}\nTRAILING text");
  assert.deepEqual([both.form, both.otherText, both.entries], ["json_with_text", true, [{ tool: "list_files" }, { tool: "read_file", path: "task.json" }]]);
  const unreadable = parseToolBlock("[{\"tool\": oops}");
  assert.equal(unreadable.form, "unreadable");
  assert.equal(unreadable.entries.length, 1, "JSON-like text with a request intent that cannot be read is one entry that cannot be executed");
  const bracketProse = parseToolBlock("[see above]");
  assert.deepEqual([bracketProse.form, bracketProse.entries.length], ["prose", 0], "text in brackets without a request intent is not an entry");
  // Nothing inside a string value is changed (the trailing-comma and quote reading applies outside strings only).
  const content = "xs = [1, 2, ]\nprint({1: 2, })\nhe said “net”, ok";
  const kept = parseToolBlock(`[{"tool":"write_file","path":"working/a.py","content":${JSON.stringify(content)}},]`);
  assert.deepEqual([kept.form, kept.repaired, kept.entries], ["json", true, [{ tool: "write_file", path: "working/a.py", content }]]);
  const typographic = parseToolBlock("[{“tool”: “python”, “entrypoint”: “working/a.py”, “args”: [“x, }”, “y”]},]");
  assert.deepEqual(typographic.entries, [{ tool: "python", entrypoint: "working/a.py", args: ["x, }", "y"] }]);
  assert.equal(typographic.repaired, true);
  assert.deepEqual(parseToolBlock("[{\"tool\":\"write_file\",\"path\":\"working/a.py\",\"content\":\"xs = [1, 2, ]\"}]").entries[0], { tool: "write_file", path: "working/a.py", content: "xs = [1, 2, ]" });
});

test("scale: long separator-like lines, thousands of sections and file blocks, and a 1 MiB answer are split in linear time; planning thousands of equal file names is linear and every name is unique (review of M3)", () => {
  const timed = <T>(label: string, run: () => T, limitMs = 2_000): T => {
    const started = performance.now();
    const value = run();
    const elapsed = performance.now() - started;
    assert.ok(elapsed < limitMs, `${label} took ${elapsed.toFixed(0)} ms (limit ${limitMs} ms)`);
    return value;
  };
  timed("a separator-like line of 100000 '=' and one more character", () => assert.equal(markerOf(`=== AP:${"=".repeat(100_000)}x`), null));
  timed("a separator-like line of 100000 spaces and one more character", () => assert.equal(markerOf(`=== AP:${" ".repeat(100_000)}x`), null));
  timed("a research note separator with 100000 trailing spaces", () => assert.equal(markerOf(`=== AP:RESEARCH-NOTE${" ".repeat(100_000)}x`), null));
  const issues = "=== AP:ISSUES-AND-REVISIONS ===\nx\n".repeat(20_000);
  const many = timed("20000 issues sections", () => interpretAnswer(`Body.\n${issues}`, { toolsOffered: false, wrapUp: false, manuscriptStage: false }));
  assert.equal(many.kind === "delivery" && many.issues.length, 20_000);
  const files = "=== AP:FILE a.txt ===\nx\n=== AP:END-FILE ===\n".repeat(16_000);
  const blocks = timed("16000 file blocks with the same name", () => interpretAnswer(`Body.\n${files}`, { toolsOffered: false, wrapUp: false, manuscriptStage: false }));
  assert.equal(blocks.kind === "delivery" && blocks.files.length, 16_000);
  const planned = timed("planning 10005 equal file names", () => planFileNames(Array.from({ length: 10_005 }, () => ({ givenName: "a.txt", manuscript: false }))));
  assert.equal(new Set(planned.map(file => file.name.toLowerCase())).size, 10_005, "no two blocks share a name, also beyond 10000");
  const plain = "Plain text of an answer. ".repeat(44_000);
  timed("a 1 MiB answer", () => assertLossless(plain, "1 MiB"));
});

test("file names: whatever the name given, the planned names are safe for the task store, unique (also case-insensitively), never an engine file, and never a file where another needs a directory (review of M3)", () => {
  const seed = fuzzSeed(20260925);
  const next = random(seed);
  const chars = [..." .\\/:*?\"<>|\t\u0001abcXYZ-_研究é~`'"];
  for (let batch = 0; batch < 200; batch++) {
    const names: string[] = [];
    for (let index = 0; index < 25; index++) {
      if (next() < 0.7) names.push(arbitraryFileName(next));
      else { let name = ""; for (let char = Math.floor(next() * 130); char > 0; char--) name += chars[Math.floor(next() * chars.length)]; names.push(name); }
    }
    for (const name of names) {
      const safe = sanitizeFileName(name).name;
      assert.doesNotThrow(() => normalizeTaskPath(`stages/01-reference_intake/files/${safe}`), `seed ${seed}: ${JSON.stringify(name)} -> ${JSON.stringify(safe)}`);
    }
    const planned = planFileNames(names.map(givenName => ({ givenName, manuscript: false })));
    const lower = planned.map(file => file.name.toLowerCase());
    assert.equal(new Set(lower).size, lower.length, `seed ${seed}, batch ${batch}: unique names`);
    for (const file of planned) {
      assert.doesNotThrow(() => normalizeTaskPath(`stages/01-reference_intake/files/${file.name}`), `seed ${seed}: planned ${JSON.stringify(file.name)}`);
      assert.ok(!["delivery.json", "body.md", "request.md", "meta.json"].includes(file.name.split("/").at(-1)!.toLowerCase()), `seed ${seed}: ${file.name} is not an engine file name`);
      assert.ok(!lower.some(other => other.startsWith(`${file.name.toLowerCase()}/`)), `seed ${seed}: ${file.name} is not a directory of another block`);
    }
  }
  const cut = sanitizeFileName(`${"a".repeat(99)} tail`);
  assert.ok(!/[. ]$/.test(cut.name), "a part cut at 100 characters never ends with a space or dot");
  assert.ok(!/[. ]$/.test(sanitizeFileName(`${"x".repeat(90)}.abcdefghijklmnopqr stuff here`).name));
});
