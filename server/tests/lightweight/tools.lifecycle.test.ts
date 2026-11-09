// The real source tools behind the engine's tool rounds (implementation plan M7; charter 5, 6, 7.1, 7.2):
// outputs saved as files and returned complete (or by path on the shrink ladder), per-entry rejection
// (one of three rejected, the answer one round, the rejection naming location, value and accepted form;
// unknown keys, out-of-range values and aliases never reject), rate limits and missing sources returned as
// "not obtained" without a pause, and a restart in the middle of a search returned as interrupted without
// counting the round twice or sending the search again. Offline: deny-network shim, injected bytes.
import "../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { registryEntry } from "../../src/lightweight/checkRegistry.js";
import { callPaths, type InputInventory } from "../../src/lightweight/calls.js";
import { discardTaskRuntime } from "../../src/lightweight/control.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import type { RunEvent } from "../../src/lightweight/events.js";
import type { RoundsFile } from "../../src/lightweight/rounds.js";
import { LIGHTWEIGHT_STAGES } from "../../src/lightweight/stages.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import { SourceTools } from "../../src/lightweight/tools/sources.js";
import { RequestSpacing } from "../../src/lightweight/tools/spacing.js";
import { toolRoundPaths, type ToolOpRecord } from "../../src/lightweight/toolRounds.js";
import { ProviderFailure, type ProviderRequest } from "../../src/lightweight/types.js";
import { readFileRegistry } from "../../src/lightweight/userFiles.js";
import { ScriptedProvider } from "./helpers/scriptedProvider.js";
import { toolBlock } from "./helpers/scriptedTools.js";
import { atomFeed, FIXTURE, FixtureTransport, sourceArchive, VirtualClock, type Answer } from "./helpers/sourceFixtures.js";
import { CRASHED_PID, isPause, newTask, readJson, readJsonLines, restart, restartedStore, tempDirectory } from "./helpers/taskFixture.js";

const FIRST = LIGHTWEIGHT_STAGES[0].id;
const DELIVERY = `${FIXTURE}\n# Reference Intake\n\nDelivered after the tool round.\n`;
const answers = async (root: string) => (await readJson<RoundsFile>(root, "run/rounds.json")).byStage[FIRST]?.answers ?? [];

function sourceTools(script: (url: string, number: number) => Answer, options: { cacheRoot?: string | null; beforeWrite?: (relative: string) => void } = {}) {
  const clock = new VirtualClock();
  const transport = new FixtureTransport(clock, script);
  const tools = new SourceTools({ cacheRoot: options.cacheRoot ?? null, fetch: transport.fetch, clock, arxivSpacing: new RequestSpacing(3000, clock),
    ...(options.beforeWrite ? { store: { beforeWrite: options.beforeWrite, lockOwnerPid: CRASHED_PID, isProcessAlive: (pid: number) => pid !== CRASHED_PID } } : {}) });
  return { tools, transport, clock };
}

/** A provider that asks for the given tool entries first, then delivers once the request returns tool results. */
const author = (entries: unknown[]) => new ScriptedProvider((request: ProviderRequest) => ({
  text: request.requestText.includes("## Tool rounds of this stage") ? DELIVERY : toolBlock(entries, "Text outside the block.\n"), finishReason: "stop" }));

test("a tool round with the real source tools: outputs are saved beside the records and returned complete; files are registered as requested by the model; one round", async t => {
  const { root } = await newTask(t);
  const { tools, transport } = sourceTools(url => (url.includes("export.arxiv.org") ? { body: atomFeed([{ id: "2512.01836v2", title: "Synthetic", summary: `${FIXTURE} abstract text` }]) } : { body: sourceArchive() }));
  const provider = author([{ tool: "search", query: "all:synthetic" }, { tool: "acquire", url: "2512.01836v2" }, { tool: "list_files", path: "sources" }]);
  const engine = await LightweightEngine.open(root, { provider, tools });
  assert.deepEqual((await engine.advance()).view.position?.delivered, [FIRST]);
  assert.equal(transport.count, 2);
  const round = provider.callIds[0];
  for (const position of [1, 2, 3]) {
    const op = await readJson<ToolOpRecord>(root, toolRoundPaths(round).op(position));
    assert.equal(op.result?.outcome, "completed", op.result?.summary);
    assert.equal(op.result?.output, undefined, "the output is not kept inside the record");
    assert.equal(op.result?.outputPath, `calls/${round}/ops/0${position}.output.txt`);
    const bytes = await fs.readFile(path.join(root, op.result!.outputPath!));
    assert.equal(op.result?.outputBytes, bytes.length);
  }
  const second = provider.requests[1].requestText;
  assert.match(second, /Output \(output of entry 1 \(search\) of tool round 1, saved as calls\/call-[0-9a-f-]+\/ops\/01\.output\.txt\):\n\n# arXiv search results/);
  assert.match(second, /SYNTHETIC SOURCE-TOOL FIXTURE - NOT RESEARCH abstract text/);
  const inventory = await readJson<InputInventory>(root, callPaths(provider.callIds[1]).inputs);
  assert.deepEqual(inventory.entries.filter(entry => entry.role === "tool_output").map(entry => entry.delivery), ["provided", "provided", "provided"]);
  const files = await readFileRegistry(new FileRunStore(root));
  assert.ok(files.length >= 4);
  assert.ok(files.every(file => file.requestedBy === "model" && file.operation?.callId === round && file.operation.stageId === FIRST));
  assert.equal((await answers(root)).length, 1);
});

test("one of three entries cannot be executed: the other two run, the one is rejected with its location, value and accepted form; unknown keys, out-of-range values and aliases never reject; the answer counts one round", async t => {
  const { root } = await newTask(t);
  await new FileRunStore(root).writeText("service/authors/authors-0001.json", "{\"email\":\"author@example.invalid\"}");
  const { tools, transport } = sourceTools(() => ({ body: atomFeed([]) }));
  const provider = author([
    { name: "search", q: "all:synthetic", maxResults: 500, colour: "blue" },
    { tool: "read_file", path: "service/authors/authors-0001.json" },
    { tool: "list_files", arguments: { dir: "run" } },
  ]);
  const engine = await LightweightEngine.open(root, { provider, tools });
  assert.deepEqual((await engine.advance()).view.position?.delivered, [FIRST]);
  assert.equal(transport.count, 1);
  assert.equal(new URL(transport.calls[0].url).searchParams.get("max_results"), "50", "500 was clamped to 50");
  const round = provider.callIds[0];
  const ops = await Promise.all([1, 3].map(position => readJson<ToolOpRecord>(root, toolRoundPaths(round).op(position))));
  assert.deepEqual(ops.map(op => [op.tool, op.result?.outcome]), [["search", "completed"], ["list_files", "completed"]]);
  await assert.rejects(fs.access(path.join(root, toolRoundPaths(round).op(2))), "the rejected entry never runs");
  const second = provider.requests[1].requestText;
  assert.match(second, /Entry 2 \(read_file\): not executed\.\n {2}- tool request entry 2 \(read_file\), key path: received "service\/authors\/authors-0001\.json"\. Accepted: a relative path of a file in this task, for example sources\/paper\.txt, outside service\//);
  assert.ok(second.includes(registryEntry("tool-path-outside-task").promptText), "the rule is written in the request");
  assert.match(second, /key maxResults: received 500; maxResults 500 is outside 1\.\.50; 50 was used/);
  assert.match(second, /key q: received "all:synthetic"; q was read as query/);
  assert.match(second, /key colour: received "blue"; unknown key colour was not used/);
  assert.match(second, /arguments\.dir: received "run"; arguments\.dir was read as path/);
  assert.doesNotMatch(second, /author@example\.invalid/, "the service records never reach a request");
  const rounds = await answers(root);
  assert.deepEqual([rounds.length, rounds[0].entries, rounds[0].executable, rounds[0].rejected], [1, 3, 2, 1]);
  const events = await readJsonLines<RunEvent>(root, "run/events.jsonl");
  assert.deepEqual(events.filter(event => event.kind === "rejection").map(event => [event.checkId, event.class]), [["tool-path-outside-task", "format_or_representation"]]);
});

test("a rate limit and a missing source come back as not obtained; the stage is delivered and nothing pauses", async t => {
  const { root } = await newTask(t);
  const { tools, transport } = sourceTools(url => (url.includes("export.arxiv.org") ? { status: 429, body: "rate limited" } : { status: 404, body: "not found" }));
  const provider = author([{ tool: "search", query: "all:synthetic" }, { tool: "acquire", url: "2512.01836" }]);
  const engine = await LightweightEngine.open(root, { provider, tools });
  const result = await engine.advance();
  assert.deepEqual(result.view.position?.delivered, [FIRST]);
  // M11a (definition 0.6.0; M10b F9): an identifier without a version is first looked up once (a 429 is not tried again), then downloaded without a version.
  assert.equal(transport.count, 3 + 1 + 2, "3 bounded attempts of the search; the version lookup once; TeX 404 then PDF 404");
  const second = provider.requests[1].requestText;
  assert.match(second, /Entry 1 \(search\): not_obtained\. Not obtained: .*HTTP 429 \(rate limited\) after 3 attempts/);
  assert.match(second, /Entry 2 \(acquire\): not_obtained\. Not obtained: arXiv 2512\.01836 \(PDF\): HTTP 404/);
  assert.match(second, /The identifier lookup sent before the download to learn the version arXiv serves now \(https:\/\/export\.arxiv\.org\/api\/query\?id_list=2512\.01836&max_results=1\) named none \(HTTP 429\), so the identifier was requested without a version\./);
  assert.match(second, /The user can upload the original file to this task \(Upload Source\)/);
  assert.equal((await readJsonLines<RunEvent>(root, "run/events.jsonl")).filter(event => event.kind === "technical_pause").length, 0, "no pause");
});

test("a restart in the middle of a search: the operation comes back as interrupted, the search is not sent again, the round is not counted twice and no partial result is cached or registered", async t => {
  const { root } = await newTask(t);
  const cacheRoot = path.join(await tempDirectory(t), "cache");
  let dead = false;
  const beforeWrite = (relative: string) => { if (dead) throw Object.assign(new Error(`simulated crash: the process is gone (${relative})`), { code: "EIO" }); };
  // The process dies while the search is in flight: the response arrives to a dead process (every later write fails).
  const crashed = sourceTools(() => { dead = true; return { body: atomFeed([{ id: "2512.01836", title: "Synthetic" }]) }; }, { cacheRoot, beforeWrite });
  const provider = author([{ tool: "search", query: "all:synthetic" }]);
  const crashing = new LightweightEngine(root, { provider, tools: crashed.tools, store: { beforeWrite, lockOwnerPid: CRASHED_PID, isProcessAlive: pid => pid !== CRASHED_PID } });
  await crashing.advance().catch(() => undefined);
  assert.ok(dead);
  const round = provider.callIds[0];
  assert.equal((await readJson<ToolOpRecord>(root, toolRoundPaths(round).op(1))).status, "running");
  discardTaskRuntime(root);
  const healthy = sourceTools(() => ({ body: atomFeed([]) }), { cacheRoot });
  const engine = await restart(root, { provider, tools: healthy.tools, store: restartedStore() });
  assert.deepEqual((await engine.advance()).view.position?.delivered, [FIRST]);
  const op = await readJson<ToolOpRecord>(root, toolRoundPaths(round).op(1));
  assert.equal(op.result?.outcome, "interrupted");
  assert.equal(crashed.transport.count + healthy.transport.count, 1, "the search is not sent again");
  assert.equal((await answers(root)).length, 1, "the round is counted once");
  assert.match(provider.requests.at(-1)!.requestText, /Entry 1 \(search\): interrupted\. The operation was running when the engine stopped/);
  assert.deepEqual(await readFileRegistry(new FileRunStore(root)), [], "nothing registered from the interrupted search");
  assert.deepEqual(await fs.readdir(path.join(cacheRoot, "search")).catch(() => []), [], "no cache entry from the interrupted search");
});

test("tool outputs go on the shrink ladder: at the paths shape with read_file offered they go by path and are listed; the model can read them back; without read_file they stay complete", async t => {
  const { root } = await newTask(t);
  const store = new FileRunStore(root);
  await store.writeText("working/large.txt", `${FIXTURE}\n${"A synthetic line of a large working file.\n".repeat(3000)}`);
  const { tools } = sourceTools(() => ({ body: "" }));
  let rejected = 0;
  const provider = new ScriptedProvider((request: ProviderRequest) => {
    if (!request.requestText.includes("## Tool rounds of this stage")) return { text: toolBlock([{ tool: "read_file", path: "working/large.txt" }]), finishReason: "stop" };
    if (rejected++ === 0) throw new ProviderFailure("context_rejected", "HTTP 413: request too large", 413);
    return { text: DELIVERY, finishReason: "stop" };
  });
  const engine = await LightweightEngine.open(root, { provider, tools });
  const view = (await engine.advance()).view;
  assert.ok(!isPause(view), JSON.stringify(view.machine));
  assert.deepEqual(view.position?.delivered, [FIRST], "the length rejection was met by giving the tool output by path, not by a pause");
  const last = provider.requests.at(-1)!;
  const inventory = await readJson<InputInventory>(root, callPaths(last.callId).inputs);
  const output = inventory.entries.find(entry => entry.role === "tool_output")!;
  assert.deepEqual([output.delivery, inventory.requestShape], ["path_only", "paths"]);
  assert.match(last.requestText, /Output: not included in this request \([\d,]+ bytes, [\d,]+ lines\); listed at the end\./);
  assert.match(last.requestText, new RegExp(`- ${output.path.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")} \\(output of entry 1 \\(read_file\\) of tool round 1; by path \\(the request of call`));
  // The listed output is readable with read_file: the lines supplied are those of the saved output, under the digest the
  // request listed (post-M8 sweep, M7-32: FP-A05's "tool outputs verified once M7 wires the executor").
  const readBack = await tools.execute({ opId: "check-op", callId: "check", stageId: FIRST, position: 1, tool: "read_file", params: { path: output.path, startLine: 1, endLine: 2 }, taskRoot: root, signal: new AbortController().signal });
  assert.equal(readBack.outcome, "completed", readBack.summary);
  const saved = await fs.readFile(path.join(root, output.path), "utf8");
  // From definition 0.5.0 (M9 F9) each line supplied is shown after its line number.
  assert.ok(readBack.output!.includes(`of ${output.path} (sha256 ${output.sha256!.slice(0, 16)}; line numbers added) -----\n${saved.split("\n").slice(0, 2).map((line, index) => `${index + 1}| ${line}`).join("\n")}\n----- end lines 1-2 of ${output.path} -----`),
    `the first two lines of the saved output, with the listed digest: ${readBack.output!.slice(0, 400)}`);
});
