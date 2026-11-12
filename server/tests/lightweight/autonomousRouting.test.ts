// Offline engineering transport, not scientific routing or validation: the deterministic provider
// chooses each branch only after checking an actual result in its next engine-composed request.
// SourceTools, its injected HTTP transport, file operations, round budgets and restart are real.
import "../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { callPaths } from "../../src/lightweight/calls.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import type { RunEvent } from "../../src/lightweight/events.js";
import type { RoundsFile } from "../../src/lightweight/rounds.js";
import { LIGHTWEIGHT_STAGES } from "../../src/lightweight/stages.js";
import { toolRoundPaths, type ToolExecutor, type ToolOperation, type ToolOpRecord } from "../../src/lightweight/toolRounds.js";
import { ScriptedProvider } from "./helpers/scriptedProvider.js";
import { structuredAnswer, toolBlock } from "./helpers/scriptedTools.js";
import { atomFeed, toolsFixture } from "./helpers/sourceFixtures.js";
import { assertInvariants, assertRequestRecords, beforeRemoval, exists, newTask, readBytes, readDelivery, readJson, readJsonLines, readMeta, readState, readText, restart } from "./helpers/taskFixture.js";

const FIRST = LIGHTWEIGHT_STAGES[0].id;
const NO_TOOLS = "No tools are offered in this request.";

function keepRequests(root: string, label: string, provider: ScriptedProvider): void {
  const destination = process.env.LW_PROMPT_EVIDENCE;
  if (!destination) return;
  beforeRemoval(root, async () => {
    await fs.mkdir(destination, { recursive: true });
    for (const request of provider.requests) {
      const stem = path.join(destination, `${label}-${request.callId}`);
      await fs.writeFile(`${stem}.md`, request.requestText, { flag: "wx" });
      for (const [extension, relative] of [["inputs.json", callPaths(request.callId).inputs], ["meta.json", callPaths(request.callId).meta]] as const)
        if (await exists(root, relative)) await fs.writeFile(`${stem}.${extension}`, await readBytes(root, relative), { flag: "wx" });
    }
  });
}

async function countedRounds(root: string): Promise<number> {
  if (!await exists(root, "run/rounds.json")) return 0;
  const rounds = await readJson<RoundsFile>(root, "run/rounds.json");
  return (rounds.byStage[FIRST]?.answers ?? []).filter(round => !round.refunded).length;
}

for (const scenario of [
  { name: "directed-graph", id: "2511.00001v1", title: "SYNTHETIC directed-graph catalogue", abstract: "SYNTHETIC GRAPH METADATA ONLY: catalogue labels are not a reachability proof." },
  { name: "warehouse", id: "2511.00002v1", title: "SYNTHETIC warehouse ledger", abstract: "SYNTHETIC WAREHOUSE METADATA ONLY: a ledger description is not a scheduling measurement." },
]) {
  test(`${scenario.name}: unavailable source -> observed failure -> metadata-only alternative -> actual file tools -> limited delivery in one advance`, async t => {
    const { root } = await newTask(t, { roundCap: 3, userGoal: { focusOrExclusions: `SYNTHETIC input identifier only: arXiv:${scenario.id}. No research.` } });
    const fixture = await toolsFixture(t, url => {
      if (url === `https://arxiv.org/src/${scenario.id}` || url === `https://arxiv.org/pdf/${scenario.id}`)
        return { status: 404, body: "SYNTHETIC missing full source" };
      assert.ok(url.startsWith("https://export.arxiv.org/api/query?"), `only the injected arXiv lookup is permitted: ${url}`);
      return { body: atomFeed([{ id: scenario.id, title: scenario.title, summary: scenario.abstract }]) };
    });
    const memoPath = `working/${scenario.name}-scope.txt`;
    const memo = `SYNTHETIC ${scenario.name}: retain a metadata-only audit, not original-code reproduction.\n${scenario.abstract}\nNo full source, scientific execution or result acceptance is claimed.\n`;
    const finalBody = `SYNTHETIC ${scenario.name} restricted report. Source unavailable; the bounded alternative used metadata and a local scope memo only. No scientific result was validated.\n`;
    const provider = new ScriptedProvider((request, number) => {
      assert.equal(request.stageId, FIRST, "all feedback and alternatives stay in the same stage");
      if (number === 1) return { text: toolBlock([{ tool: "acquire", url: scenario.id }], "Attempt the supplied identifier with the offered tool.\n"), finishReason: "stop" };
      if (number === 2) {
        assert.match(request.requestText, /Entry 1 \(acquire\): not_obtained\./);
        assert.ok(request.requestText.includes("404"), "the actual failed retrieval, not a guessed absence, is visible");
        assert.ok(!request.requestText.includes(NO_TOOLS));
        return { text: toolBlock([{ tool: "search", query: `arxiv:${scenario.id}` }], "The observed retrieval failed; choose the bounded metadata-only alternative without asking the operator for files.\n"), finishReason: "stop" };
      }
      if (number === 3) {
        assert.match(request.requestText, /Entry 1 \(search\): completed\./);
        assert.ok(request.requestText.includes(scenario.abstract), "the alternative's actual returned abstract reaches the next request");
        return { text: toolBlock([{ tool: "write_file", path: memoPath, content: memo }, { tool: "read_file", path: memoPath }], "Keep and read back a scope memo; do not promote metadata to full-text or implementation evidence.\n"), finishReason: "stop" };
      }
      assert.equal(number, 4, "there is no unbounded retry or extra routing request");
      assert.match(request.requestText, /Entry 1 \(write_file\): completed\./);
      assert.match(request.requestText, /Entry 2 \(read_file\): completed\./);
      assert.ok(request.requestText.includes(scenario.abstract));
      assert.ok(request.requestText.includes("No full source, scientific execution or result acceptance is claimed."));
      assert.ok(request.requestText.includes(NO_TOOLS), "the persistent three-round cap is exhausted");
      return { text: structuredAnswer({ body: finalBody, note: `SYNTHETIC bounded alternative only; ${scenario.id} full source remains unavailable.\n`, issues: ["Original implementation and scientific conclusions remain unassessed.\n"] }), finishReason: "stop" };
    });
    keepRequests(root, scenario.name, provider);
    const engine = await LightweightEngine.open(root, { provider, tools: fixture.tools });
    const result = await engine.advance(); // One operation executes the complete feedback chain; no extra Continue.
    assert.equal(result.rejection, undefined);
    assert.deepEqual(result.view.position?.delivered, [FIRST]);
    assert.equal(provider.count, 4);
    assert.equal(await countedRounds(root), 3);
    assert.equal(await readText(root, memoPath), memo, "real write_file bytes, read back by the real read_file tool");
    assert.equal(await readText(root, (await readDelivery(root, FIRST)).bodyPath), finalBody);
    const failed = await readJson<ToolOpRecord>(root, toolRoundPaths(provider.callIds[0]).op(1));
    assert.equal(failed.result?.outcome, "not_obtained");
    assert.equal(failed.status, "result_saved");
    const searched = await readJson<ToolOpRecord>(root, toolRoundPaths(provider.callIds[1]).op(1));
    assert.equal(searched.result?.outcome, "completed");
    const readBack = await readJson<ToolOpRecord>(root, toolRoundPaths(provider.callIds[2]).op(2));
    assert.equal(readBack.result?.outcome, "completed");
    assert.ok(readBack.result?.outputSha256 && readBack.result.outputBytes, "the actual read output has engine-recorded byte evidence");
    assert.equal((await readMeta(root, provider.callIds[3])).wrapUp, "rounds_exhausted");
    assert.equal((await readJsonLines<RunEvent>(root, "run/events.jsonl")).filter(event => event.kind === "technical_pause").length, 0);
    await assertRequestRecords(root, provider.requests);
    await assertInvariants(root);
  });
}

test("roundCap ends the alternative-tool loop with an ordinary limited delivery, even if another tool is requested", async t => {
  const { root } = await newTask(t, { roundCap: 1 });
  const fixture = await toolsFixture(t, () => { throw new Error("No network operation is needed by this fixture."); });
  const provider = new ScriptedProvider((request, number) => {
    if (number === 1) return { text: toolBlock([{ tool: "write_file", path: "working/available.txt", content: "SYNTHETIC available local scope only.\n" }]), finishReason: "stop" };
    assert.equal(number, 2);
    assert.ok(request.requestText.includes(NO_TOOLS));
    assert.match(request.requestText, /Entry 1 \(write_file\): completed\./);
    return { text: toolBlock([{ tool: "write_file", path: "working/not-executed.txt", content: "must not exist" }], "SYNTHETIC limited delivery: round budget exhausted; no validation claim.\n"), finishReason: "stop" };
  });
  keepRequests(root, "round-cap", provider);
  const result = await (await LightweightEngine.open(root, { provider, tools: fixture.tools })).advance();
  assert.equal(result.rejection, undefined);
  assert.deepEqual(result.view.position?.delivered, [FIRST]);
  assert.equal(provider.count, 2);
  assert.equal(await countedRounds(root), 1);
  assert.equal(await exists(root, "working/not-executed.txt"), false);
  assert.equal(fixture.transport.count, 0);
  assert.equal((await readMeta(root, provider.callIds[1])).wrapUp, "rounds_exhausted");
  assert.ok((await readDelivery(root, FIRST)).localNotes.some(note => note.kind === "tool_block_not_executed"));
  await assertRequestRecords(root, provider.requests);
  await assertInvariants(root);
});

test("writing reserve independently withholds tools and permits an honest delivery without asking for material or running the offered-looking block", async t => {
  const { root } = await newTask(t);
  const fixture = await toolsFixture(t, () => { throw new Error("The writing reserve must prevent any retrieval."); });
  const provider = new ScriptedProvider((request, number) => {
    assert.equal(number, 1);
    assert.ok(request.requestText.includes(NO_TOOLS));
    assert.ok(request.requestText.includes("5 remain, 6 kept"));
    return { text: toolBlock([{ tool: "acquire", url: "2511.00003v1" }], "SYNTHETIC restricted report: the writing reserve prevents further retrieval; source and science remain unverified.\n"), finishReason: "stop" };
  });
  keepRequests(root, "writing-reserve", provider);
  const engine = await LightweightEngine.open(root, { provider, tools: fixture.tools });
  await engine.setRequestLimit(5);
  await engine.setRunConfig({ writingReserveRequests: 6 });
  const result = await engine.advance();
  assert.equal(result.rejection, undefined);
  assert.deepEqual(result.view.position?.delivered, [FIRST]);
  assert.equal(provider.count, 1);
  assert.equal(fixture.transport.count, 0);
  assert.equal(await countedRounds(root), 0);
  assert.equal((await readMeta(root, provider.callIds[0])).wrapUp, "budget_reserve");
  assert.ok((await readDelivery(root, FIRST)).localNotes.some(note => note.kind === "tool_block_not_executed"));
  await assertRequestRecords(root, provider.requests);
  await assertInvariants(root);
});

test("reopen midway through a round preserves a saved real file operation and resumes only the unsent operation, without resetting the round", async t => {
  const { root } = await newTask(t, { roundCap: 1 });
  const fixture = await toolsFixture(t, () => { throw new Error("No network operation is needed by this fixture."); });
  const operations: ToolOperation[] = [];
  const holder: { engine?: LightweightEngine } = {};
  const tools: ToolExecutor = {
    tools: fixture.tools.tools,
    execute: async operation => {
      operations.push(operation);
      const result = await fixture.tools.execute(operation);
      if (operations.length === 1) await holder.engine!.pause(); // A deliberate recovery checkpoint, not an autonomous failure retry.
      return result;
    },
  };
  const provider = new ScriptedProvider((request, number) => {
    if (number === 1) return { text: toolBlock([{ tool: "write_file", path: "working/saved.txt", content: "SYNTHETIC saved before reopen.\n" }, { tool: "read_file", path: "working/saved.txt" }]), finishReason: "stop" };
    assert.equal(number, 2);
    assert.match(request.requestText, /Entry 1 \(write_file\): completed\./);
    assert.match(request.requestText, /Entry 2 \(read_file\): completed\./);
    assert.ok(request.requestText.includes("SYNTHETIC saved before reopen."));
    assert.ok(request.requestText.includes(NO_TOOLS));
    return { text: "SYNTHETIC recovered limited delivery; this checks record transport, not scientific success.\n", finishReason: "stop" };
  });
  keepRequests(root, "reopen", provider);
  holder.engine = await LightweightEngine.open(root, { provider, tools });
  const paused = await holder.engine.advance();
  assert.deepEqual(paused.view.machine, { kind: "waiting_user", reason: "user_paused" });
  assert.equal(provider.count, 1);
  assert.equal(operations.length, 1);
  const savedPath = toolRoundPaths(provider.callIds[0]).op(1);
  assert.equal((await readJson<ToolOpRecord>(root, savedPath)).status, "result_saved");
  const savedBytes = await readBytes(root, savedPath);
  const roundsBytes = await readBytes(root, "run/rounds.json");
  const contentBytes = await readBytes(root, "working/saved.txt");
  holder.engine = await restart(root, { provider, tools });
  assert.equal(provider.count, 1, "opening the task sends no request");
  assert.equal(operations.length, 1, "opening the task executes no operation");
  const resumed = await holder.engine.resume();
  assert.deepEqual(resumed.view.position?.delivered, [FIRST]);
  assert.equal(provider.count, 2);
  assert.deepEqual(operations.map(operation => operation.tool), ["write_file", "read_file"]);
  assert.equal(new Set(operations.map(operation => operation.opId)).size, 2, "no cached SourceTools result can hide repeated execute() calls");
  assert.deepEqual(await readBytes(root, savedPath), savedBytes, "the already-saved operation receipt is unchanged");
  assert.deepEqual(await readBytes(root, "run/rounds.json"), roundsBytes, "reopen/resume never recounts the round");
  assert.deepEqual(await readBytes(root, "working/saved.txt"), contentBytes);
  assert.equal(await countedRounds(root), 1);
  assert.equal((await readState(root)).openCall, null);
  await assertRequestRecords(root, provider.requests);
  await assertInvariants(root);
});
