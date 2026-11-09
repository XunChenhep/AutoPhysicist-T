// SYNTHETIC / NOT RESEARCH. Public producer, inheritance, SourceTools and provider
// boundaries only. FakePrograms replaces the interpreter; no model or network runs.
import "../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { LIGHTWEIGHT_FLOW } from "../../src/generated/lightweightFlow.generated.js";
import { callPaths, type InputInventory } from "../../src/lightweight/calls.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import type { ProgramRunRecord } from "../../src/lightweight/executionRecords.js";
import { createLinkedRun } from "../../src/lightweight/linkedRun.js";
import { sha256 } from "../../src/lightweight/materials.js";
import { READING_RECORD_PATH, type ReadingRecord } from "../../src/lightweight/provenance.js";
import { REVIEW_READ_RESIDENCY, type InputEntry } from "../../src/lightweight/request.js";
import { stageDirectory } from "../../src/lightweight/stages.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import { toolRoundPaths, type ToolOpRecord } from "../../src/lightweight/toolRounds.js";
import { CompositeTools } from "../../src/lightweight/tools/composite.js";
import { SourceTools } from "../../src/lightweight/tools/sources.js";
import type { ProviderAnswer } from "../../src/lightweight/types.js";
import { FakePrograms } from "./helpers/fakePrograms.js";
import { ScriptedProvider, syntheticAnswer } from "./helpers/scriptedProvider.js";
import { structuredAnswer, toolBlock } from "./helpers/scriptedTools.js";
import { assertRequestRecords, newTask, readJson, readMeta, restart, snapshotChanges, snapshotTree } from "./helpers/taskFixture.js";

const FIXTURE = "SYNTHETIC M280 REVIEW SCOPE / NOT RESEARCH";
const STAGE = "computation_review";
const FRAMES = ["research_target_contract", "data_contract", "programming_plan"] as const;
const reader = () => new SourceTools({ cacheRoot: null, fetch: async () => assert.fail("Offline scope fixture cannot fetch") });
const source = (name: string, statements: Record<number, string>) => Array.from({ length: 310 }, (_unused, n) =>
  statements[n + 1] ?? `# ${FIXTURE} ${name} line ${n + 1} ${"p".repeat(135)}`).join("\n") + "\n";
type ReadFact = { target: string; path: string; text: string; op: ToolOpRecord; row: ReadingRecord };

// These are declared author requests for two different neutral transformations,
// not the production selector's categories, scores or ordering reproduced in a test.
function neutralCase(seed: "character_transform" | "grouped_statistics") {
  const directory = `working/${seed}`, main = `${directory}/driver.py`;
  const first = `${directory}/${seed === "character_transform" ? "alphabet.py" : "buckets.py"}`;
  const second = `${directory}/${seed === "character_transform" ? "render.py" : "moments.py"}`;
  const output = `${directory}/${seed === "character_transform" ? "transformed.jsonl" : "groups.csv"}`;
  const statements: Record<number, string>[] = seed === "character_transform"
    ? [{ 4: "from alphabet import normalize", 5: "from render import transform", 41: "def calculate(rows):",
      42: "    return [transform(normalize(row)) for row in rows]" },
      { 51: "def normalize(value):", 52: "    return value.strip().lower()" },
      { 111: "def transform(value):", 112: "    return value.replace('a', 'z')" }]
    : [{ 4: "from buckets import bucket", 5: "from moments import summarize", 41: "def calculate(rows):",
      42: "    return summarize(bucket(rows))" },
      { 51: "def bucket(rows):", 52: "    result = {}", 53: "    for label, value in rows:",
        54: "        result.setdefault(label, []).append(value)", 55: "    return result" },
      { 111: "def summarize(groups):", 112: "    return {key: (len(values), sum(values)) for key, values in groups.items()}" }];
  const sources = new Map([main, first, second].map((file, n) => [file, source(file, statements[n]) ]));
  const outputBody = Array.from({ length: 390 }, (_unused, n) => seed === "character_transform"
    ? JSON.stringify({ row: n + 1, input: n === 15 ? " AbA " : `item${n}`, output: n === 15 ? "zbz" : `item${n}`, note: "r".repeat(110) })
    : `${n + 1},${n === 15 ? "red,3,12" : "blue,2,8"},${"s".repeat(155)}`).join("\n") + "\n";
  const criterion = seed === "character_transform" ? "trim then lowercase then replace a with z; AbA maps to zbz"
    : "group by the exact supplied label; preserve both group count and sum; red is count 3 and sum 12";
  return { seed, main, first, second, output, sources, outputBody, criterion };
}

function suppliedSaved(entries: readonly InputEntry[], text: string, fact: ReadFact): boolean {
  return entries.some(entry => entry.path === fact.path && entry.role === "tool_output" && entry.delivery === "provided"
    && entry.bytes === Buffer.byteLength(fact.text) && entry.sha256 === sha256(fact.text)) && text.includes(fact.text);
}

for (const [seed, natural] of [["character_transform", true], ["grouped_statistics", false]] as const) {
  test(`M280 ${seed}: scoped original reads reach one actual ${natural ? "natural" : "round-exhausted"} review request`, async t => {
    const c = neutralCase(seed), { root: originRoot, tasksRoot } = await newTask(t, { researchNote: FIXTURE, roundCap: 2 });
    const producer = new FakePrograms();
    producer.script = () => ({ exit: 0, stdout: `${FIXTURE} fake transformation produced its registered output\n`,
      stderr: `${FIXTURE} retained diagnostic; no scientific validation\n`, files: { [c.output.slice("working/".length)]: c.outputBody } });
    const frameBodies = new Map(FRAMES.map(stage => [stage, `${FIXTURE} ${seed} ${stage}\nOriginal criterion: ${c.criterion}.\n`
      + "The dependency definitions and the driver's calls both matter. Inspect the recorded output and original producer receipt.\n"]));
    const historicalNote = `${FIXTURE} historical author's summary: the intended transformation was reviewed; this is an older opinion, not original evidence.\n`;
    const upstream = new ScriptedProvider(request => {
      if (request.stageId === "program_data_preparation" && !request.requestText.includes("## Tool rounds of this stage"))
        return { text: toolBlock([...c.sources].map(([path, content]) => ({ tool: "write_file", path, content }))), finishReason: "stop" };
      if (request.stageId === "program_execution" && !request.requestText.includes("## Tool rounds of this stage"))
        return { text: toolBlock([{ tool: "python", entrypoint: c.main }]), finishReason: "stop" };
      const body = frameBodies.get(request.stageId as typeof FRAMES[number]) ?? `${FIXTURE} ${request.stageId}\n`;
      return { ...syntheticAnswer(request), text: request.stageId === "program_execution" ? structuredAnswer({ body, note: historicalNote }) : body };
    });
    const origin = await LightweightEngine.open(originRoot, { provider: upstream, tools: new CompositeTools([reader(), producer.tools()]) });
    await origin.setStopBoundary("program_execution"); await origin.setAuto(true);
    assert.deepEqual((await origin.runAuto(100)).view.machine, { kind: "waiting_user", reason: "stop_boundary" });
    assert.equal(producer.spawnCount, 1); assert.equal(producer.running.length, 0);
    const originalSnapshot = await snapshotTree(originRoot), modelId = `synthetic-m280-${seed}`;
    const linked = await createLinkedRun(originRoot, { boundaryStageId: "program_execution", modelId, roundCap: natural ? 5 : 3,
      requestLimit: 20, writingReserveRequests: 0, stopAfterStageId: STAGE }, { tasksRoot });
    assert.ok("taskId" in linked);
    const root = path.join(tasksRoot, linked.taskId), store = new FileRunStore(root);
    const run = linked.record.historicalExecutionEvidence!.runs.find(row => row.stageId === "program_execution")!;
    const archivedSource = run.files.find(row => row.role === "source")!, receipt = run.files.find(row => row.role === "receipt")!;
    const recordPath = run.files.find(row => row.role === "record")!.path;
    const record = await readJson<ProgramRunRecord>(root, recordPath);
    assert.equal(archivedSource.available, true); assert.equal(receipt.available, true);
    assert.equal(record.entrypoint, c.main); assert.equal(record.entrypointSha256, sha256(c.sources.get(c.main)!));
    assert.equal(record.produced!.find(row => row.path === c.output)?.sha256, sha256(c.outputBody));
    const frames = FRAMES.map(stage => `inherited/${stageDirectory(stage)}/body.md`);
    const targets = [archivedSource.path, `inherited/${c.first}`, `inherited/${c.second}`, `inherited/${c.output}`];
    const scopes = [
      { path: targets[0], startLine: 1, endLine: 48 },
      { path: targets[1], startLine: 51, endLine: 68 },
      { path: targets[2], startLine: 111, endLine: 128 },
      { path: targets[3], startLine: 10, endLine: 18 },
    ];
    assert.ok([...c.sources.values(), c.outputBody].reduce((sum, body) => sum + Buffer.byteLength(body), 0) > REVIEW_READ_RESIDENCY.totalBytes);
    // Global pressure is independent of file names and scientific conclusions.
    await store.writeText("run/current-research.md", `${FIXTURE} capacity fixture\n${"q".repeat(150_000)}\n`);
    const summary = `${FIXTURE} current mechanical records navigation; the older author's opinion is not a reading of the original files.\n`;
    const offeredTools = ["read_file", "write_file", "python"] as const;
    let providerFinalChecked = false;
    const provider: ScriptedProvider = new ScriptedProvider(async (request, number): Promise<ProviderAnswer> => {
      assert.equal(request.stageId, STAGE);
      const inventory = await readJson<InputInventory>(root, callPaths(request.callId).inputs);
      assert.equal(inventory.callId, request.callId); assert.equal(inventory.stageId, STAGE);
      assert.equal(await store.readText(callPaths(request.callId).request), request.requestText);
      assert.ok(request.requestText.includes(LIGHTWEIGHT_FLOW.stageTexts.computation_review.trimEnd()));
      assert.ok(!request.requestText.includes(LIGHTWEIGHT_FLOW.commonTexts["review-criteria"].trimEnd()),
        "the approved lightweight stage20 no longer requests the shared full scientific review");
      assert.ok(!request.requestText.includes("If read_file is still offered and further reading is needed for this review"),
        "the runtime must not silently restore the retired stage20 full-review instruction");
      if (number === 1) {
        assert.equal(await store.exists(READING_RECORD_PATH), false, "the author's proposed plan and the directory have not created original-file readings");
        return { text: toolBlock([
          { tool: "read_file", path: callPaths(request.callId).inputs, startLine: 1, endLine: 24 },
          { tool: "read_file", path: `calls/${request.callId}/records-summary.md` },
          ...targets.map(path => ({ tool: "read_file", path })),
        ], `${FIXTURE} author plan: locate the independent originals, then inspect only the needed definitions, calls and result rows with the original criterion and producer proof.\n`), finishReason: "stop" };
      }
      if (number === 2) return { text: toolBlock([
        ...frames.map(path => ({ tool: "read_file", path })),
        ...scopes.map(scope => ({ tool: "read_file", ...scope })), { tool: "read_file", path: receipt.path },
      ], `${FIXTURE} author-selected scopes; previous full retrieval and summary do not establish what this later request carries.\n`), finishReason: "stop" };
      if (number === 3) return { text: toolBlock([
        { tool: "read_file", ...scopes[0] }, { tool: "read_file", path: receipt.path },
      ], `${FIXTURE} independently save the same original range again; do not combine ranges into a whole-file reading.\n`), finishReason: "stop" };
      assert.equal(number, 4);
      assert.equal(inventory.limitWalk?.stillOver, false);
      assert.ok(inventory.limitWalk!.steps.length > 0, "the actual final request exercises declared-capacity pressure");
      const readings = (await store.readText(READING_RECORD_PATH)).trim().split("\n").map(line => JSON.parse(line) as ReadingRecord);
      const facts: ReadFact[] = [];
      for (const row of readings) {
        const op = await readJson<ToolOpRecord>(root, toolRoundPaths(row.opId.slice(0, row.opId.lastIndexOf("-op-"))).op(Number(row.opId.slice(row.opId.lastIndexOf("-") + 1))));
        assert.equal(op.tool, "read_file"); assert.equal(op.status, "result_saved"); assert.equal(op.result?.outcome, "completed");
        assert.equal(row.opId, op.opId); assert.equal(row.path, op.params.path); assert.equal(row.requestedBy, "model");
        assert.equal(readings.filter(other => other.opId === op.opId).length, 1);
        const text = await store.readText(op.result!.outputPath!);
        assert.equal(op.result!.outputBytes, Buffer.byteLength(text)); assert.equal(op.result!.outputSha256, sha256(text));
        assert.equal(row.bytes, (await store.readBytes(row.path)).length); assert.equal(row.sha256, sha256(await store.readBytes(row.path)));
        facts.push({ target: row.path, path: op.result!.outputPath!, text, op, row });
      }
      for (const scope of scopes) {
        const matching = facts.filter(fact => fact.target === scope.path && fact.row.startLine === scope.startLine && fact.row.endLine === scope.endLine);
        assert.ok(matching.length > 0);
        assert.ok(matching.some(fact => suppliedSaved(inventory.entries, request.requestText, fact)), `a genuine range is supplied in this one provider request: ${scope.path}`);
        for (const fact of matching) assert.ok(fact.row.endLine! < fact.row.totalLines!, "bounded source reading stays partial");
      }
      const receiptRead = facts.filter(fact => fact.target === receipt.path && fact.row.startLine === 1 && fact.row.endLine === fact.row.totalLines);
      assert.ok(receiptRead.some(fact => suppliedSaved(inventory.entries, request.requestText, fact)));
      for (const target of frames) {
        const originalBody = await store.readText(target);
        const direct = inventory.entries.some(entry => entry.path === target && entry.delivery === "provided"
          && entry.bytes === Buffer.byteLength(originalBody) && entry.sha256 === sha256(originalBody)) && request.requestText.includes(originalBody);
        assert.ok(direct || facts.filter(fact => fact.target === target && fact.row.startLine === 1 && fact.row.endLine === fact.row.totalLines)
          .some(fact => suppliedSaved(inventory.entries, request.requestText, fact)), `the independent contract/plan body is in the same request: ${target}`);
      }
      const fullReads = facts.filter(fact => targets.includes(fact.target) && fact.row.startLine === 1 && fact.row.endLine === fact.row.totalLines);
      assert.equal(fullReads.length, targets.length);
      assert.ok(fullReads.some(fact => !suppliedSaved(inventory.entries, request.requestText, fact)
        && !inventory.entries.some(entry => entry.path === fact.target && entry.delivery === "provided")),
      "an actual complete get can remain recorded while its whole original body is absent from this later request");
      const repeats = facts.filter(fact => fact.target === scopes[0].path && fact.row.startLine === scopes[0].startLine && fact.row.endLine === scopes[0].endLine);
      assert.equal(repeats.length, 2); assert.notEqual(repeats[0].path, repeats[1].path);
      assert.equal(repeats[0].text, repeats[1].text); assert.equal(repeats[0].row.sha256, repeats[1].row.sha256);
      assert.ok(repeats.some(fact => suppliedSaved(inventory.entries, request.requestText, fact)), "either independently saved identical original can carry the scope");
      const indexRead = facts.find(fact => fact.target === callPaths(provider.callIds[0]).inputs)!;
      const summaryRead = facts.find(fact => fact.target === `calls/${provider.callIds[0]}/records-summary.md`)!;
      assert.ok(indexRead); assert.ok(summaryRead); assert.equal(indexRead.row.endLine, 24);
      assert.ok(summaryRead.text.includes(summary));
      assert.notEqual(summaryRead.target, scopes[0].path, "summary reading remains its own target and cannot become a source reading");
      providerFinalChecked = true;
      t.diagnostic(JSON.stringify({ seed, natural, requests: number, realInterpreters: 0, modelCalls: 0, originalReads: fullReads.length,
        scopedReads: scopes.length, estimatedTokens: inventory.limitWalk?.estimatedTokens, capacitySteps: inventory.limitWalk?.steps.length }));
      return syntheticAnswer(request);
    });
    const engine = await restart(root, { provider, tools: new CompositeTools([reader(), producer.tools()]), offeredTools: [...offeredTools],
      recordsSummary: async () => summary, modelLimits: { limits: new Map([[modelId, { modelId, inputTokens: 100_000 }]]), problems: [] } });
    assert.deepEqual((await engine.advance()).view.machine, { kind: "waiting_user", reason: "stop_boundary" });
    assert.equal(providerFinalChecked, true); assert.equal(provider.count, 4);
    const final = provider.requests.at(-1)!, meta = await readMeta(root, final.callId);
    assert.equal(meta.wrapUp, natural ? null : "rounds_exhausted");
    assert.deepEqual(meta.offeredTools, natural ? [...offeredTools] : []);
    await assertRequestRecords(root, provider.requests);
    assert.equal(producer.spawnCount, 1, "review planning and retrieval add no execution"); assert.equal(producer.running.length, 0);
    assert.deepEqual(snapshotChanges(originalSnapshot, await snapshotTree(originRoot)), [], "the producer task and original outputs remain unchanged");
  });
}
