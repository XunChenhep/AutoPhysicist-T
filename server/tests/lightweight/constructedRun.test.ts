// Constructed 25-stage run (label: 构造 / constructed) with the scripted raw-text author and no tools,
// plus the user goal record and the anchor (implementation plan M3 items 10 and 12). Engineering
// fixture only: no scientific content, no model call.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { callPaths, type InputInventory } from "../../src/lightweight/calls.js";
import { fillCommon } from "../../src/lightweight/commonBlocks.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import type { RunEvent } from "../../src/lightweight/events.js";
import { ANCHOR_PATH, VERSIONS_DIRECTORY, writeAnchorIfDue, type RegistryFile } from "../../src/lightweight/researchRecords.js";
import { readRevisionIndex } from "../../src/lightweight/revisionRecord.js";
import { LIGHTWEIGHT_STAGES, stageDirectory, stageIndex } from "../../src/lightweight/stages.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import { constructedAnswer, constructedNote } from "./helpers/constructed.js";
import { ScriptedProvider } from "./helpers/scriptedProvider.js";
import { assertInvariants, assertRequestRecords, exists, newTask, readBytes, readDelivery, readJson, readJsonLines, readText } from "./helpers/taskFixture.js";

const RC = "research_target_contract";
const RC_INDEX = stageIndex(RC);

test("constructed run: the scripted raw-text author (no tools) takes a task through 25 stages to flow_complete; goal, anchor, revision record and registry hold", async t => {
  const { root } = await newTask(t, { userGoal: { focusOrExclusions: "Focus on the constructed fixture only." } });
  const unresolved = "SYNTHETIC FIXTURE: originality and journal suitability remain unresolved; this is not a scientific assessment.";
  const provider = new ScriptedProvider(request => {
    const answer = constructedAnswer(request);
    return request.stageId === "journal_fit_review" ? { ...answer, text: `${unresolved}\n\n${answer.text}` } : answer;
  });
  const engine = await LightweightEngine.open(root, { provider });
  const goalAtCreation = await readText(root, "run/user-goal.md");
  assert.ok(goalAtCreation.includes("seek an independent scientific addition with journal-submission potential; complete an honest, reviewable draft; actual contribution and suitability remain to be assessed; explicit reproduction or verification aims take precedence (not given by the user; the default is recorded)"));
  assert.deepEqual(await readJson(root, "run/user-goal.json"), {
    schemaVersion: 1, createdAt: (await readJson<{ createdAt: string }>(root, "run/user-goal.json")).createdAt,
    researchQuestionGiven: false, submissionPotential: "seek an independent scientific addition with journal-submission potential; complete an honest, reviewable draft; actual contribution and suitability remain to be assessed; explicit reproduction or verification aims take precedence", submissionPotentialDefaulted: true,
  });
  assert.ok(goalAtCreation.includes("Focus on the constructed fixture only."));
  assert.ok(goalAtCreation.includes("Not given by the user. The research question is the one stated in the research note in effect when Research Contract is delivered"));
  await engine.advance();
  await engine.advance();
  assert.equal((await engine.appendUserGoal("Addition: keep the run short.")).rejection, undefined);
  assert.equal((await engine.appendUserGoal("   ")).rejection?.checkId, "operation-input-invalid");
  await engine.setAuto(true);
  const done = await engine.runAuto();
  assert.deepEqual(done.view.machine, { kind: "flow_complete" });
  assert.equal(provider.count, 25);
  assert.ok((await readText(root, `${stageDirectory("journal_fit_review")}/body.md`)).includes(unresolved));
  assert.ok(provider.requests[24].requestText.includes(unresolved), "the unresolved assessment reaches Final Report without a scientific pass flag");
  await assertInvariants(root);
  await assertRequestRecords(root, provider.requests);

  // User goal: created once, only appended to, attached verbatim to every request.
  const goal = await readText(root, "run/user-goal.md");
  assert.ok(goal.startsWith(goalAtCreation), "the record is only appended to");
  assert.match(goal, /## Addition by the user \(.+\)\n\nAddition: keep the run short\.\n$/);
  // Charter 9.3: the model says whether it follows the user's additions and why. The requirement is
  // carried by the revisions block, which every request carries together with the record holding the addition.
  const revisions = fillCommon("revisions");
  assert.match(revisions, /additions by the user .* say under issues and revisions whether you follow each and why/);
  for (const [index, request] of provider.requests.entries()) {
    const expected = index < 2 ? goalAtCreation : goal;
    assert.ok(request.requestText.includes(`## User goal record (run/user-goal.md)\n\n${expected}`), `request ${index + 1} carries the goal record verbatim`);
    assert.ok(request.requestText.includes(revisions), `request ${index + 1} carries the revisions block with the duty to answer the user's additions`);
  }

  // Anchor: the research note in effect after Research Contract, kept unchanged by later revisions.
  assert.equal(await readText(root, ANCHOR_PATH), constructedNote(RC));
  for (const [index, request] of provider.requests.entries()) {
    const carries = request.requestText.includes("## Anchor research note (run/anchor-research-note.md)");
    assert.equal(carries, index > RC_INDEX, `request ${index + 1}: the anchor goes with every request after Research Contract`);
    if (carries) assert.ok(request.requestText.includes(constructedNote(RC)));
  }
  assert.notEqual(await readText(root, "run/current-research.md"), constructedNote(RC), "the research note moved on; the anchor did not");
  assert.ok(provider.requests[24].requestText.includes(constructedNote(RC)), "the Final Report request carries the anchor");

  // Revision record: one entry per delivery, in order; the registry names the current manuscript.
  const index = await readRevisionIndex(new FileRunStore(root));
  assert.deepEqual(index.map(entry => entry.stageId), LIGHTWEIGHT_STAGES.map(stage => stage.id));
  const record = await readText(root, "run/revision-record.md");
  assert.ok(record.includes("Stage 1: no scientific content; fixture issue 1."));
  assert.ok(record.includes(`Raw answer: ${callPaths((await readDelivery(root, "source_formula_ledger")).callIds[0]).answer}`), "stage 3 gave no issues section: its raw answer is registered");
  const registry = await readJson<RegistryFile>(root, "run/registry.json");
  assert.equal(registry.deliveries.length, 25);
  assert.deepEqual(registry.currentManuscript, { stageId: "journal_fit_review", files: [`${stageDirectory("journal_fit_review")}/files/manuscript.tex`] });
  assert.equal(registry.anchor, ANCHOR_PATH);
  assert.equal(registry.userGoal.researchQuestionGiven, false);

  const events = await readJsonLines<RunEvent>(root, "run/events.jsonl");
  assert.equal(events.filter(event => event.kind === "technical_pause").length, 0);
  assert.deepEqual(events.filter(event => event.kind === "rejection").map(event => event.kind === "rejection" && event.checkId), ["operation-input-invalid"], "only the rejected blank goal addition");
});

test("anchor: a user research question means no anchor; a new delivery of Research Contract (redo) replaces it and keeps the old one; the same delivery again changes nothing", async t => {
  const { root } = await newTask(t, { userGoal: { researchQuestion: "Does the fixture reach Research Contract?", submissionPotential: "仅适合预印本" } });
  const provider = new ScriptedProvider(request => constructedAnswer(request));
  const engine = await LightweightEngine.open(root, { provider });
  await engine.setStopBoundary(RC);
  await engine.setAuto(true);
  await engine.runAuto();
  assert.equal((await readDelivery(root, RC)).stageId, RC);
  assert.equal(await exists(root, ANCHOR_PATH), false, "the user's research question is the question; no anchor is kept");
  const goal = await readText(root, "run/user-goal.md");
  assert.ok(goal.includes("Does the fixture reach Research Contract?") && goal.includes("仅适合预印本") && !goal.includes("default is recorded"));

  const other = await newTask(t);
  const store = new FileRunStore(other.root);
  assert.equal(await writeAnchorIfDue(store, "idea_confirmation", "not the contract\n", "t0"), false, "only Research Contract anchors");
  assert.equal(await writeAnchorIfDue(store, RC, "first contract note\n", "2026-09-24T01:00:00.000Z"), true);
  const first = await readBytes(other.root, ANCHOR_PATH);
  assert.equal(await writeAnchorIfDue(store, RC, "first contract note\n", "2026-09-24T01:00:00.000Z"), false, "applying the same delivery again changes nothing");
  assert.deepEqual(await readBytes(other.root, ANCHOR_PATH), first);
  assert.equal(await writeAnchorIfDue(store, RC, "redone contract note\n", "2026-09-24T02:00:00.000Z"), true, "a redone Research Contract replaces the anchor");
  assert.equal(await readText(other.root, ANCHOR_PATH), "redone contract note\n");
  assert.equal(await readText(other.root, `${VERSIONS_DIRECTORY}/anchor-research-note-before-2026-09-24T02-00-00-000Z.md`), "first contract note\n", "the previous anchor is kept");
});

test("anchor: a Research Contract answer without a research note section anchors the research note carried forward, and later requests carry it (review of M3)", async t => {
  const { root } = await newTask(t);
  const provider = new ScriptedProvider(request => (request.stageId === RC ? { text: "Research Contract body only, no separators.\n", finishReason: "stop" } : constructedAnswer(request)));
  const engine = await LightweightEngine.open(root, { provider });
  await engine.setStopBoundary("data_need_check");
  await engine.setAuto(true);
  await engine.runAuto();
  const contract = await readDelivery(root, RC);
  assert.equal(contract.researchNote.givenSeparately, false);
  const carried = constructedNote(LIGHTWEIGHT_STAGES[RC_INDEX - 1].id);
  assert.equal(await readText(root, contract.researchNote.path), carried, "Research Contract carried the previous note forward");
  assert.equal(await readText(root, ANCHOR_PATH), carried, "the anchor is the note in effect after Research Contract: the one carried forward");
  const next = provider.requests.find(request => request.stageId === "data_need_check")!;
  // The anchor has the same bytes as the current research note here: the request carries them once (M4: the research note is sent once).
  assert.ok(next.requestText.includes("## Anchor research note (run/anchor-research-note.md): the research note in effect when Research Contract was delivered\n\nIt has the same content as the current research note"));
  assert.equal(next.requestText.split(carried).length, 2, "the note carried forward is in the request exactly once");
  assert.ok(next.requestText.includes(`## Current research note (run/current-research.md)\n\n${carried}`));
  const inputs = await readJson<InputInventory>(root, callPaths(next.callId).inputs);
  assert.match(inputs.entries.find(entry => entry.role === "anchor")?.note ?? "", /carried once/);
});

test("user goal additions are written whole: a failed write leaves the record unchanged (never half an addition); additions made at the same time are all kept, each once; a request composed meanwhile carries a whole record (review of M3)", async t => {
  const { root } = await newTask(t);
  const before = await readText(root, "run/user-goal.md");
  let failNext = true;
  const mutations: string[] = [];
  const failing = await LightweightEngine.open(root, { provider: new ScriptedProvider(), store: { beforeWrite: (relative, mutation) => {
    if (relative === "run/user-goal.md") mutations.push(mutation);
    if (relative === "run/user-goal.md" && failNext) { failNext = false; throw Object.assign(new Error("disk full"), { code: "ENOSPC" }); }
  } } });
  await assert.rejects(failing.appendUserGoal("An addition that meets a full disk."));
  assert.equal(await readText(root, "run/user-goal.md"), before, "the record is unchanged");
  assert.ok((await fs.readdir(path.join(root, "run"))).every(name => !name.endsWith(".tmp")), "no temporary file is left");
  await failing.appendUserGoal("An addition that meets a full disk.");
  // A write torn inside one system call (a crash or a full disk in the middle of an append) cannot be
  // injected here, so the mechanism is checked: every addition replaces the whole record through a
  // temporary file and an atomic rename, never an append in place that could stop half way.
  assert.deepEqual(mutations, ["write", "write"], "each addition replaces the whole record; nothing is appended in place");
  const base = await readText(root, "run/user-goal.md");
  const provider = new ScriptedProvider();
  const engine = await LightweightEngine.open(root, { provider });
  const additions = ["Second addition.", "Third addition.", "Fourth addition."];
  await Promise.all([...additions.map(text => engine.appendUserGoal(text)), engine.advance()]);
  const goal = await readText(root, "run/user-goal.md");
  for (const text of ["An addition that meets a full disk.", ...additions]) assert.equal(goal.split(text).length, 2, `${text} is in the record once`);
  // The record a request carries is the whole file at one moment: before the three additions, or after one, two or three whole ones.
  const parts = goal.slice(base.length).split(/(?=\n## Addition by the user)/);
  const records = parts.map((_, index) => base + parts.slice(0, index + 1).join(""));
  records.unshift(base);
  assert.ok(records.some(record => provider.requests[0].requestText.includes(`## User goal record (run/user-goal.md)\n\n${record}\n\n## Current research note`)), "never half an addition");
});
