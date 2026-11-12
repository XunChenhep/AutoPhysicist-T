// SYNTHETIC / NOT RESEARCH. Native producer registration and saved read ranges;
// FakePrograms replaces only the interpreter. No provider, network or science runs.
import "../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { callPaths, type InputInventory } from "../../src/lightweight/calls.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import type { ProgramRunRecord } from "../../src/lightweight/executionRecords.js";
import { createLinkedRun } from "../../src/lightweight/linkedRun.js";
import { decodeMaterialDirectory, encodeMaterialDirectory, renderMaterialDirectory, type DirectoryListingLine } from "../../src/lightweight/materialDirectory.js";
import { sha256 } from "../../src/lightweight/materials.js";
import { estimateTokens } from "../../src/lightweight/modelLimits.js";
import { READING_RECORD_PATH, type ReadingRecord } from "../../src/lightweight/provenance.js";
import { composeRequest, REVIEW_READ_RESIDENCY, SHORT_READ_RESIDENCY, type InputEntry, type RequestContext } from "../../src/lightweight/request.js";
import { RESEARCH_NOTE_PATH } from "../../src/lightweight/researchRecords.js";
import { stageDirectory } from "../../src/lightweight/stages.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import { toolRoundPaths, type ToolOpRecord } from "../../src/lightweight/toolRounds.js";
import { CompositeTools } from "../../src/lightweight/tools/composite.js";
import { SourceTools, SOURCE_TOOL_NAMES } from "../../src/lightweight/tools/sources.js";
import { FakePrograms } from "./helpers/fakePrograms.js";
import { ScriptedProvider, syntheticAnswer } from "./helpers/scriptedProvider.js";
import { structuredAnswer, toolBlock } from "./helpers/scriptedTools.js";
import { assertRequestRecords, newTask, readJson, readMeta, restart, snapshotChanges, snapshotTree } from "./helpers/taskFixture.js";

const FIXTURE = "SYNTHETIC M279 DEPENDENCY BUDGET / NOT RESEARCH", STAGE = "computation_review";
// This explicit strict fixture keeps shared retention/identity coverage independent of20 defaults.
const STRICT_REVIEW_MATERIALS = { computation_review: {
  level2: [{ stage: "previous", parts: ["body", "files", "programs"] },
    { stage: "program_data_preparation", parts: ["body", "files", "programs"] },
    ...["programming_plan", "calculation_need_check", "data_contract", "derivation_review", "derivation_execution", "research_target_contract"].map(stage => ({ stage, parts: ["body"] }))],
  level3: [{ stage: "data_intake_validation", parts: ["body"] }],
} };
const FRAMES = ["research_target_contract", "data_contract", "derivation_execution", "programming_plan", "program_data_preparation", "program_execution"] as const;
const reader = () => new SourceTools({ cacheRoot: null, fetch: async () => assert.fail("Neutral local reads cannot fetch") });
const body = (seed: string, label: string, count: number, width = 88) => `# ${FIXTURE} ${seed} ${label} BEGIN\n`
  + Array.from({ length: count }, (_, index) => `# ${seed} ${label} row ${index + 1}; adverse and unknown facts are preserved; ${"x".repeat(width)}\n`).join("")
  + `# ${FIXTURE} ${seed} ${label} END\n`;
type SavedRead = { target: string; text: string; path: string; op: ToolOpRecord; row: ReadingRecord };

async function fixture(t: TestContext, seed: string, nested: boolean) {
  const { root: originRoot, tasksRoot } = await newTask(t, { researchNote: `${FIXTURE} original plan\n`, roundCap: 2 });
  const programs = new FakePrograms(), bulk = `working/${seed}/catalogue_writer.py`, failed = `working/${seed}/failed_probe.py`;
  const main = `working/${seed}/${nested ? "pipeline/transform.py" : "fit_driver.py"}`;
  const modules = Array.from({ length: nested ? 4 : 3 }, (_unused, n) => `working/${seed}/${nested ? "pipeline/rules" : "basis"}/module_${n}.py`);
  const source = body(seed, "CURRENT_ENTRYPOINT", 120), dependencies = new Map(modules.map((file, n) => [file, body(seed, `DEPENDENCY_${n}`, 220)]));
  const output = `working/${seed}/${nested ? "documents/transformed_report.json" : "tables/fit_observations.csv"}`;
  const outputBody = body(seed, nested ? "DOCUMENT_REPORT" : "TABLE_REPORT", 300), check = `working/${seed}/controls/control_observations.txt`;
  const checkBody = body(seed, "CONTROL_OBSERVATIONS", 25), boundaryNote = body(seed, "HISTORICAL_NAVIGATION", 20, 70);
  const summary = `${FIXTURE}: mechanical current record summary; no new computation; prior programs remain historical.\n` + body(seed, "RECORD_FACTS", 6, 60);
  const catalog = Array.from({ length: 360 }, (_unused, n) => `${seed}/catalogue/retained-original-entry-with-a-long-independent-location-${String(n).padStart(4, "0")}/unrelated_fact_${n}.txt`);
  programs.script = entrypoint => entrypoint === "catalogue_writer.py"
    ? { exit: 0, stdout: `${FIXTURE} bulk catalogue only\n`, files: Object.fromEntries(catalog.map((file, n) => [file, `unrelated neutral identity ${n}; no scientific conclusion\n`])) }
    : entrypoint === "failed_probe.py" ? { exit: 9, stdout: `${FIXTURE} failed probe\n`, stderr: "Failure retained; never substitute for current execution\n" }
      : { exit: 0, stdout: `${FIXTURE} current completed producer\n`, stderr: `${FIXTURE} adverse diagnostic retained\n`,
        files: { [output.slice("working/".length)]: outputBody, [check.slice("working/".length)]: checkBody } };
  const upstream = new ScriptedProvider(request => {
    if (!request.requestText.includes("## Tool rounds of this stage")) {
      if (request.stageId === "derivation_execution") return { text: toolBlock([
        { tool: "write_file", path: bulk, content: `# ${FIXTURE} catalogue producer\n` },
        { tool: "write_file", path: failed, content: `# ${FIXTURE} failed producer\n` },
        { tool: "python", entrypoint: bulk }, { tool: "python", entrypoint: failed },
      ]), finishReason: "stop" };
      if (request.stageId === "program_data_preparation") return { text: toolBlock([
        { tool: "write_file", path: main, content: source }, ...[...dependencies].map(([path, content]) => ({ tool: "write_file", path, content })),
      ]), finishReason: "stop" };
      if (request.stageId === "program_execution") return { text: toolBlock([{ tool: "python", entrypoint: main }]), finishReason: "stop" };
    }
    const text = body(seed, request.stageId, FRAMES.includes(request.stageId as typeof FRAMES[number]) ? 65 : 2, 70);
    return { ...syntheticAnswer(request), text: request.stageId === "program_execution" ? structuredAnswer({ body: text, note: boundaryNote }) : text };
  });
  const origin = await LightweightEngine.open(originRoot, { provider: upstream, tools: new CompositeTools([reader(), programs.tools()]) });
  await origin.setStopBoundary("program_execution"); await origin.setAuto(true);
  assert.deepEqual((await origin.runAuto(100)).view.machine, { kind: "waiting_user", reason: "stop_boundary" });
  assert.equal(programs.spawnCount, 3); assert.equal(programs.running.length, 0);
  const originBefore = await snapshotTree(originRoot), modelId = `synthetic-m279-${seed}`;
  const linked = await createLinkedRun(originRoot, { boundaryStageId: "program_execution", modelId, roundCap: 8, requestLimit: 20,
    writingReserveRequests: 0, stopAfterStageId: STAGE }, { tasksRoot }); assert.ok("taskId" in linked);
  const root = path.join(tasksRoot, linked.taskId), store = new FileRunStore(root), runs = linked.record.historicalExecutionEvidence!.runs;
  const run = runs.find(row => row.stageId === "program_execution")!, recordFile = run.files.find(row => row.role === "record")!, receipt = run.files.find(row => row.role === "receipt")!;
  const archivedSource = run.files.find(row => row.role === "source")!, record = await readJson<ProgramRunRecord>(root, recordFile.path);
  assert.equal(record.entrypoint, main); assert.equal(record.entrypointSha256, sha256(source)); assert.equal(record.entrypointCopy?.sha256, archivedSource.sha256);
  for (const row of [recordFile, receipt, archivedSource]) assert.equal(row.available, true);
  const omitted = runs.find(row => row.files.some(file => file.role === "record" && !file.available))!;
  assert.ok(omitted, "a separate large catalogue run retains the declared optional-original omission");
  const omittedRecord = omitted.files.find(file => file.role === "record")!; assert.ok(omittedRecord.bytes! > 65_536); assert.equal(omittedRecord.available, false);
  const failedRun = runs.find(row => row.status === "failed")!; assert.ok(failedRun); const failedRecord = failedRun.files.find(row => row.role === "record")!; assert.equal(failedRecord.available, true);
  const frames = FRAMES.map(stage => `inherited/${stageDirectory(stage)}/body.md`), targets = modules.map(file => `inherited/${file}`), result = `inherited/${output}`, control = `inherited/${check}`;
  const boundary = linked.record.researchNoteAtBoundary!; assert.equal(await store.readText(RESEARCH_NOTE_PATH), ""); assert.equal(await store.readText(boundary), boundaryNote);
  const first = [...frames, archivedSource.path, ...targets, result, control, recordFile.path, receipt.path, failedRecord.path];
  const proper = [{ path: archivedSource.path, startLine: 31, endLine: 54 }, ...targets.map((path, n) => ({ path, startLine: 42 + n * 7, endLine: 65 + n * 7 })),
    { path: result, startLine: 61, endLine: 90 }];
  const rounds = nested ? 4 : 3;
  const provider = new ScriptedProvider((request, number) => {
    const ops: unknown[] = number === 1 ? first.map(path => ({ tool: "read_file", path }))
      : number === 2 ? [...proper.map(row => ({ tool: "read_file", ...row })), ...frames.slice(-2).map(path => ({ tool: "read_file", path })), { tool: "read_file", path: receipt.path }]
        : number === 3 ? [{ tool: "read_file", path: result }, ...proper.slice(0, -1).map(row => ({ tool: "read_file", ...row })),
          { tool: "read_file", path: recordFile.path }, { tool: "read_file", path: `calls/${request.callId}/records-summary.md` }]
          : number === 4 && nested ? [...proper.map(row => ({ tool: "read_file", ...row })), { tool: "read_file", path: control },
            { tool: "read_file", path: failedRecord.path }, ...frames.slice(-2).map(path => ({ tool: "read_file", path }))] : [];
    // The lighter20 prompt must not remove this fixture's real 250k pressure precondition.
    if (number <= rounds) return { text: toolBlock(ops, `${FIXTURE} retrieval round ${number}; old opinions are not present evidence.\n${"h".repeat(nested ? 24_000 : 36_000)}\n`), finishReason: "stop" };
    assert.equal(number, rounds + 1); return syntheticAnswer(request);
  });
  const offeredTools = [...SOURCE_TOOL_NAMES, "python" as const], engine = await restart(root, { provider, tools: new CompositeTools([reader(), programs.tools()]), offeredTools, materials: STRICT_REVIEW_MATERIALS,
    recordsSummary: async () => summary, modelLimits: { limits: new Map([[modelId, { modelId, inputTokens: 250_000 }]]), problems: [] } });
  assert.deepEqual((await engine.advance()).view.machine, { kind: "waiting_user", reason: "stop_boundary" });
  assert.equal(provider.count, rounds + 1); assert.equal(programs.spawnCount, 3); assert.equal(programs.running.length, 0);
  const final = provider.requests.at(-1)!, meta = await readMeta(root, final.callId), inventory = await readJson<InputInventory>(root, callPaths(final.callId).inputs);
  assert.equal(meta.wrapUp, null); assert.deepEqual(meta.offeredTools, offeredTools); assert.equal(inventory.limitWalk?.stillOver, false);
  t.diagnostic(JSON.stringify({ phase: "global-pressure-precondition", seed, rawBytes: Buffer.byteLength(final.requestText), estimatedTokens: inventory.limitWalk!.estimatedTokens,
    steps: inventory.limitWalk!.steps.length, inventoryEntries: inventory.entries.length }));
  assert.ok(inventory.limitWalk!.steps.length > 0, "this is actual declared-global-capacity pressure, not a one-token fallback");
  const rows = (await store.readText(READING_RECORD_PATH)).trim().split("\n").map(line => JSON.parse(line) as ReadingRecord), reads: SavedRead[] = [];
  for (const callId of provider.callIds.slice(0, rounds)) for (const row of rows.filter(row => row.opId.startsWith(`${callId}-op-`))) {
    const op = await readJson<ToolOpRecord>(root, toolRoundPaths(callId).op(Number(row.opId.slice(row.opId.lastIndexOf("-") + 1))));
    assert.equal(op.result?.outcome, "completed"); assert.equal(op.params.path, row.path); assert.equal(op.tool, "read_file");
    const text = await store.readText(op.result!.outputPath!); assert.equal(op.result!.outputSha256, sha256(text)); assert.equal(op.result!.outputBytes, Buffer.byteLength(text));
    assert.equal(row.sha256, sha256(await store.readBytes(row.path))); assert.equal(rows.filter(other => other.opId === op.opId).length, 1);
    reads.push({ target: row.path, path: op.result!.outputPath!, text, op, row });
  }
  assert.ok(reads.length < 64, "long small availability directories exercise the optional cost-based caller preference");
  const selected = proper.map(range => reads.find(read => read.target === range.path && read.row.startLine === range.startLine && read.row.endLine === range.endLine)!);
  for (const read of selected) { assert.ok(read); assert.ok(read.row.startLine! > 1 && read.row.endLine! < read.row.totalLines!); }
  const fullRecord = reads.find(read => read.target === recordFile.path && read.row.startLine === 1 && read.row.endLine === read.row.totalLines)!;
  const fullReceipt = reads.find(read => read.target === receipt.path && read.row.startLine === 1 && read.row.endLine === read.row.totalLines)!;
  assert.ok(fullRecord); assert.ok(fullReceipt);
  const minimum = [...selected, fullReceipt], minimumRawBytes = minimum.reduce((sum, read) => sum + Buffer.byteLength(read.text), 0);
  assert.ok(minimumRawBytes < REVIEW_READ_RESIDENCY.totalBytes); assert.ok(minimum.length + 2 <= REVIEW_READ_RESIDENCY.items);
  // A compact navigable packet of the actually requested snippets, full stage handoffs,
  // original proof and mandatory note is possible at the declared capacity. This is
  // a sizing precondition, not a claim that a hypothetical rendering was supplied.
  const minimumBodies = [...minimum.map(read => read.text), ...await Promise.all(frames.map(target => store.readText(target))), boundaryNote, summary];
  const minimumLiteralTokens = estimateTokens(minimumBodies.join("\n") + first.map(target => `${target}\n`).join(""));
  const minimumAllBodyBytes = Buffer.byteLength(minimumBodies.join("\n")), minimumAllUnits = minimum.length + frames.length + 2;
  assert.ok(minimumAllBodyBytes < REVIEW_READ_RESIDENCY.totalBytes); assert.ok(minimumAllUnits <= REVIEW_READ_RESIDENCY.items);
  assert.ok(minimumLiteralTokens < 100_000, "the selected literal demand is small relative to the unchanged global allowance");
  await assertRequestRecords(root, provider.requests); assert.deepEqual(snapshotChanges(originBefore, await snapshotTree(originRoot)), []);
  const state = await store.readState(), context: RequestContext = { materialOverrides: STRICT_REVIEW_MATERIALS, plan: { purpose: "stage" }, offeredTools, withheld: null, roundsUsed: rounds, roundCap: 8,
    toolRounds: provider.callIds.slice(0, rounds), answerSoFar: [], continuation: null, records: { summaryPath: `calls/${final.callId}/records-summary.md` }, declaredLimit: { modelId, inputTokens: 250_000 } };
  const compose = (change: Partial<RequestContext>) => composeRequest(store, { ...state, position: { ...state.position, stageId: STAGE, delivered: [] } },
    final.callId, "synthetic-m279-independent-consumer", { ...context, ...change });
  return { root, store, final, inventory, frames, targets, source, archivedSource, result, outputBody, recordFile, receipt, record, failedRecord,
    omitted, omittedRecord, boundary, boundaryNote, summary, reads, selected, fullRecord, fullReceipt, minimumRawBytes, minimumAllBodyBytes, minimumAllUnits, minimumLiteralTokens, compose };
}

function hasRead(entries: readonly InputEntry[], text: string, read: SavedRead, verifiedReads: readonly SavedRead[] = []): boolean {
  const supplied = (candidate: SavedRead) => entries.some(entry => entry.path === candidate.path && entry.role === "tool_output" && entry.delivery === "provided"
    && entry.bytes === Buffer.byteLength(candidate.text) && entry.sha256 === sha256(candidate.text)) && text.includes(candidate.text);
  if (supplied(read)) return true;
  // fixture() has already checked every original op/output and unique current-source reading
  // row. A newer independently saved rendering can carry identical bytes; this never marks the
  // older locator provided or transfers a reading claim between targets or source versions.
  const original = (candidate: SavedRead) => candidate.op.tool === "read_file" && candidate.op.status === "result_saved"
    && candidate.op.stageId === STAGE && candidate.op.opId === candidate.row.opId
    && candidate.op.opId === `${candidate.op.callId}-op-${String(candidate.op.position).padStart(2, "0")}`
    && candidate.op.params.path === candidate.target && candidate.row.path === candidate.target
    && candidate.path === toolRoundPaths(candidate.op.callId).op(candidate.op.position).replace(/\.json$/, ".output.txt")
    && candidate.op.result?.outcome === "completed" && candidate.op.result.outputPath === candidate.path
    && candidate.op.result.outputBytes === Buffer.byteLength(candidate.text) && candidate.op.result.outputSha256 === sha256(candidate.text)
    && candidate.row.requestedBy === "model" && candidate.row.suppliedBy === undefined && candidate.row.find === undefined
    && candidate.row.representation === "text" && candidate.row.totalLines !== null && candidate.row.totalLines > 0
    && (candidate.op.params.startLine ?? 1) === candidate.row.startLine
    && (typeof candidate.op.params.endLine === "number" && candidate.op.params.endLine > 0
      ? Math.min(candidate.op.params.endLine, candidate.row.totalLines) : candidate.row.totalLines) === candidate.row.endLine;
  return original(read) && verifiedReads.some(candidate => original(candidate) && candidate.target === read.target
    && candidate.row.sha256 === read.row.sha256 && candidate.row.bytes === read.row.bytes && candidate.row.representation === read.row.representation
    && candidate.row.startLine === read.row.startLine && candidate.row.endLine === read.row.endLine && candidate.row.totalLines === read.row.totalLines
    && candidate.text === read.text && candidate.op.result!.outputSha256 === read.op.result!.outputSha256 && supplied(candidate));
}
function hasBody(entries: readonly InputEntry[], text: string, target: string, bytes: string, reads: readonly SavedRead[]): boolean {
  return entries.some(entry => entry.path === target && entry.delivery === "provided" && entry.sha256 === sha256(bytes) && entry.bytes === Buffer.byteLength(bytes)) && text.includes(bytes)
    || reads.some(read => read.target === target && read.row.startLine === 1 && read.row.endLine === read.row.totalLines && hasRead(entries, text, read, reads));
}

for (const [seed, nested] of [["copper_table", false], ["plum_document", true]] as const) {
  test(`M279 ${seed}: ordinary pressured review retains genuine dependency ranges and stage handoffs with original producer proof`, async t => {
    const f = await fixture(t, seed, nested), entries = f.inventory.entries, text = f.final.requestText;
    const required = await Promise.all(f.selected.map(async read => ({ target: read.target, rangeSupplied: hasRead(entries, text, read, f.reads),
      fullOriginalSupplied: hasBody(entries, text, read.target, await f.store.readText(read.target), f.reads) })));
    const frames = await Promise.all(f.frames.map(async target => ({ target, supplied: hasBody(entries, text, target, await f.store.readText(target), f.reads) })));
    const producerProof = { record: hasBody(entries, text, f.recordFile.path, await f.store.readText(f.recordFile.path), f.reads),
      receipt: hasBody(entries, text, f.receipt.path, await f.store.readText(f.receipt.path), f.reads) };
    t.diagnostic(JSON.stringify({ seed, actualTokens: f.inventory.limitWalk!.estimatedTokens, capacitySteps: f.inventory.limitWalk!.steps.length,
      minimumRawBytes: f.minimumRawBytes, minimumAllBodyBytes: f.minimumAllBodyBytes, minimumAllUnits: f.minimumAllUnits,
      minimumLiteralTokens: f.minimumLiteralTokens, reads: f.reads.length, required, frames, producerProof,
      wholeOutputStillPresent: hasBody(entries, text, f.result, f.outputBody, f.reads) }));
    await t.test("all requested dependency passages and both handoff bodies are in this exact request", async () => {
      for (const row of required) assert.ok(row.rangeSupplied || row.fullOriginalSupplied, `actual original dependency/output range or complete original body must remain: ${row.target}`);
      for (const row of frames) assert.equal(row.supplied, true, `actual stage body must remain: ${row.target}`);
      assert.ok(producerProof.record || producerProof.receipt, "one matching ORIGINAL producer record/receipt is retained as genuine full material or saved rendering");
      assert.equal(f.record.entrypointSha256, sha256(f.source)); assert.equal(f.record.produced!.find(row => `inherited/${row.path}` === f.result)?.sha256, sha256(f.outputBody));
    });
    await t.test("existing summaries navigate without rewriting ownership, missing originals or partial reading", async () => {
      assert.equal(await f.store.readText(RESEARCH_NOTE_PATH), ""); assert.equal(await f.store.readText(f.boundary), f.boundaryNote);
      for (const [target, original] of [[f.boundary, f.boundaryNote], [`calls/${f.final.callId}/records-summary.md`, f.summary]]) {
        const material = entries.find(entry => entry.path === target)!; assert.ok(material);
        if (material.delivery === "provided") { assert.equal(material.sha256, sha256(original)); assert.ok(text.includes(original)); }
        else assert.ok(material.delivery === "path_only" || material.delivery === "missing", "optional navigation is not a permanent minimum");
      }
      for (const target of f.targets) assert.ok(entries.filter(entry => entry.path === target).every(entry => entry.execution === undefined));
      assert.equal(f.omittedRecord.available, false); assert.ok(f.omittedRecord.bytes! > 65_536);
      assert.ok(entries.filter(entry => entry.path === f.omittedRecord.path).every(entry => entry.delivery !== "provided" && entry.delivery !== "partial"));
      const failed = await readJson<ProgramRunRecord>(f.root, f.failedRecord.path); assert.equal(failed.status, "failed"); assert.notEqual(failed.execId, f.record.execId);
      for (const read of f.selected) assert.ok(read.row.startLine! > 1 && read.row.endLine! < read.row.totalLines!, "range provenance never becomes a whole-file read");
      if (nested) {
        const alias = f.selected.find(read => !hasRead(entries, text, read) && hasRead(entries, text, read, f.reads))!;
        assert.ok(alias, "an independently verified newer rendering carries an identical requested range");
        for (const change of [{ sha256: "0".repeat(64) }, { bytes: alias.row.bytes + 1 }, { representation: "hex" as const },
          { startLine: alias.row.startLine! + 1 }, { endLine: alias.row.endLine! - 1 }, { totalLines: alias.row.totalLines! + 1 }])
          assert.equal(hasRead(entries, text, { ...alias, row: { ...alias.row, ...change } }, f.reads), false, "different original source/range identity cannot borrow the newer body");
        const foreign = "working/neutral-foreign-target.py";
        assert.equal(hasRead(entries, text, { ...alias, target: foreign, row: { ...alias.row, path: foreign },
          op: { ...alias.op, params: { ...alias.op.params, path: foreign } } }, f.reads), false, "same saved SHA at another target is not equivalent");
        assert.equal(hasRead(entries, text, { ...alias, text: alias.text + "different original bytes" }, f.reads), false);
        assert.equal(hasRead(entries, text, { ...alias, op: { ...alias.op, result: { ...alias.op.result!, outputSha256: "0".repeat(64) } } }, f.reads), false);
        assert.equal(hasRead(entries, text, { ...alias, op: { ...alias.op, params: { ...alias.op.params, startLine: alias.row.startLine! + 1 } } }, f.reads), false);
        assert.equal(hasRead(entries.map(entry => entry.role === "tool_output" ? { ...entry, delivery: "path_only" as const } : entry), text, alias, f.reads), false);
        assert.equal(hasRead(entries, "", alias, f.reads), false, "a provided inventory entry without current literal bytes is insufficient");
      }
      assert.deepEqual(REVIEW_READ_RESIDENCY, { itemBytes: 65536, totalBytes: 196608, items: 16 });
      assert.deepEqual(SHORT_READ_RESIDENCY, { itemBytes: 8192, totalBytes: 32768, items: 16 });
    });
    await t.test("tiny capacity and explicit retained-read release permit every retained body to yield", async () => {
      const tiny = await f.compose({ declaredLimit: { modelId: `synthetic-m279-${seed}`, inputTokens: 1 } });
      assert.equal(tiny.limitWalk?.stillOver, true); assert.equal(tiny.limitWalk?.declaredInputTokens, 1);
      const released = await f.compose({ plan: { purpose: "stage", releaseReadRetention: true },
        declaredLimit: { modelId: `synthetic-m279-${seed}`, inputTokens: 1 } });
      assert.equal(released.limitWalk?.stillOver, true);
      for (const read of f.selected) assert.ok(!hasRead(released.inventory.entries, released.text, read, f.reads));
    });
  });
}

test("M279 the existing lossless directory may compact long small callers while legacy defaults remain literal", () => {
  const lines: DirectoryListingLine[] = Array.from({ length: 24 }, (_unused, n) => {
    const path = `calls/call-00000000-0000-4000-8000-000000000279/ops/${String(n + 1).padStart(2, "0")}.output.txt`;
    const label = `Saved original read, distinct registered identity ${n}`;
    return { path, label, text: `- ${path} (${label}; complete registration remains unknown where unknown; same task-relative path preserved; `
      + `original source reading range ${n + 1}-${n + 10}; provenance suffix shared without semantic selection; ${"q".repeat(220)})` };
  });
  const literal = lines.map(line => line.text).join("\n"), encoded = encodeMaterialDirectory(lines);
  assert.deepEqual(decodeMaterialDirectory(encoded), lines.map(line => line.text)); assert.equal(renderMaterialDirectory(lines), literal);
  const compact = renderMaterialDirectory(lines, { compactShort: true });
  assert.ok(Buffer.byteLength(compact) < Buffer.byteLength(literal)); assert.ok(estimateTokens(compact) < estimateTokens(literal));
  for (const line of lines) assert.ok(compact.includes(JSON.stringify(line.path)));
  assert.equal(renderMaterialDirectory([{ text: "- a (b)", path: "a", label: "b" }], { compactShort: true }), "- a (b)");
  const adversarial: DirectoryListingLine[] = [{ path: "working/Ω (literal).txt", label: "L0 DP0 literal", text: "- working/Ω (literal).txt (L0 DP0 literal; not_recorded stays unknown)" },
    { text: "not a regular listing; quote \" and newline\nremain literal" }];
  assert.deepEqual(decodeMaterialDirectory(encodeMaterialDirectory(adversarial)), adversarial.map(line => line.text));
});


// The official call-record producer and real local reader meet at the provider boundary.
// This is a third neutral input, independent of the unchanged table/document fixtures.
import { CallRecords } from "../../src/lightweight/calls.js";

function literalDirectoryRows(text: string): string[] {
  const dictionary = new Map<string, string>(), rows: string[] = [];
  for (const line of text.split("\n")) {
    const definition = /^(L|LP|LS|D|DP|DS)(\d+) = (".*")$/.exec(line);
    if (definition) dictionary.set(definition[1] + definition[2], JSON.parse(definition[3]) as string);
    const encoded = /^- ("(?:\\.|[^"\\])*") \| (.*?) \| (.*)$/.exec(line);
    if (encoded) {
      const fragment = (value: string) => [...value.matchAll(/"(?:\\.|[^"\\])*"|(?:LP|LS|DP|DS|L|D)\d+/g)]
        .map(match => match[0].startsWith('"') ? JSON.parse(match[0]) as string : dictionary.get(match[0]) ?? assert.fail("unknown directory dictionary key")).join("");
      rows.push("- " + (JSON.parse(encoded[1]) as string) + " (" + fragment(encoded[2]) + fragment(encoded[3]) + ")");
    } else if (line.startsWith("- inherited/")) rows.push(line);
  }
  return rows;
}

test("M279 provider-time current inventory preserves focused descriptors and genuine local-read semantics", async t => {
  const f = await fixture(t, "cedar_inventory", false), state = await f.store.readState();
  const stageState: typeof state = { ...state, position: { ...state.position, stageId: STAGE, delivered: [] } };
  const priorCalls = [...new Set(f.reads.map(read => read.op.callId))];
  const callId = "call-00000000-0000-4000-8000-0000000002e5", paths = callPaths(callId), oldMeta = await readMeta(f.root, f.final.callId);
  const context: RequestContext = { materialOverrides: STRICT_REVIEW_MATERIALS, plan: { purpose: "stage" }, offeredTools: [...SOURCE_TOOL_NAMES, "python"], withheld: null,
    roundsUsed: priorCalls.length, roundCap: 8, toolRounds: priorCalls, answerSoFar: [], continuation: null,
    records: { summaryPath: "calls/" + f.final.callId + "/records-summary.md" }, declaredLimit: { modelId: "synthetic-m279-cedar_inventory", inputTokens: 250_000 } };
  assert.equal(await f.store.exists(paths.inputs), false, "composition cannot consume a not-yet-written inventory");
  const before = await snapshotTree(f.root);
  const first = await composeRequest(f.store, stageState, callId, oldMeta.definitionVersion, context);
  const second = await composeRequest(f.store, stageState, callId, oldMeta.definitionVersion, context);
  assert.equal(second.text, first.text); assert.deepEqual(second.inventory, first.inventory);
  assert.deepEqual(snapshotChanges(before, await snapshotTree(f.root)), [], "repeat composition is pure, including notes");
  const unfocused = await composeRequest(f.store, stageState, callId, oldMeta.definitionVersion,
    { ...context, declaredLimit: { modelId: "synthetic-m279-cedar_inventory", inputTokens: 1_000_000 } });
  const originalRows = new Set(literalDirectoryRows(unfocused.text));
  const prefix = "Mechanical directory descriptor, not individually described in this request; the literal path remains listed; inventory metadata only, no file body or reading: ";
  const focused = first.inventory.entries.filter(entry => entry.note?.startsWith(prefix));
  assert.ok(focused.length > 0, "ordinary declared pressure uses the current inventory for unrequested L3 prose");
  for (const entry of focused) {
    assert.equal(entry.level, 3); assert.equal(entry.delivery, "path_only");
    assert.ok(first.text.includes("- " + entry.path), "the complete literal locator remains usable without another read");
    assert.ok(originalRows.has(entry.note!.slice(prefix.length)), "exact original mechanical descriptor remains verbatim in its existing note");
    assert.equal(entry.bytes, (await f.store.readBytes(entry.path)).length);
    const original = unfocused.inventory.entries.find(row => row.path === entry.path)!;
    assert.equal(entry.sha256, original.sha256, "unknown SHA stays unknown rather than being fabricated by focus");
    if (entry.sha256 !== null) assert.equal(entry.sha256, sha256(await f.store.readBytes(entry.path)));
    assert.ok(!first.text.includes(entry.note!.slice(prefix.length)), "omission is explicitly disclosed rather than claimed inline");
  }
  const calls = new CallRecords(f.store, () => "2026-10-28T00:00:00.000Z");
  await calls.prepare({ callId, state: stageState, channel: "api", model: oldMeta.model,
    stamp: { definitionVersion: oldMeta.definitionVersion, definitionContentSha256: oldMeta.definitionContentSha256, releaseFingerprint: oldMeta.releaseFingerprint }, context });
  const immutableIndex = await f.store.readBytes(paths.inputs), immutableRequest = await f.store.readText(paths.request);
  const provider = new ScriptedProvider(async request => {
    const current = await readJson<InputInventory>(f.root, paths.inputs), meta = await readMeta(f.root, callId);
    assert.equal(request.callId, callId); assert.equal(request.stageId, STAGE);
    assert.equal(current.callId, request.callId); assert.equal(current.stageId, request.stageId);
    assert.equal(meta.callId, callId); assert.equal(meta.status, "prepared");
    assert.equal(request.requestText, immutableRequest); assert.equal(request.requestText, first.text);
    assert.ok(request.requestText.includes("existing input inventory saved alongside this request at " + paths.inputs));
    assert.ok(request.requestText.includes("No self-entry or inventory SHA is claimed."));
    assert.ok(current.entries.every(entry => entry.path !== paths.inputs), "the inventory has no self-entry or invented self digest");
    assert.deepEqual(current, first.inventory);
    const tools = reader(), controller = new AbortController();
    const operation = (position: number, target: string, extra: Record<string, unknown>) => ({ opId: callId + "-op-" + String(position).padStart(2, "0"),
      callId, stageId: "computation_review" as const, position, tool: "read_file" as const, params: { path: target, ...extra }, taskRoot: f.root, signal: controller.signal });
    const indexRead = await tools.execute(operation(1, paths.inputs, { startLine: 1, endLine: 20 }));
    assert.equal(indexRead.outcome, "completed"); assert.ok(indexRead.output?.includes('"callId": "' + callId + '"'));
    const target = focused.find(entry => entry.path.includes("/catalogue/"))!; assert.ok(target);
    const found = await tools.execute(operation(2, target.path, { find: "absent-neutral-marker" }));
    assert.equal(found.outcome, "completed"); assert.match(found.summary, /nothing of the file is shown/);
    const readings = (await f.store.readText(READING_RECORD_PATH)).trim().split("\n").map(line => JSON.parse(line) as ReadingRecord);
    const indexFact = readings.find(row => row.opId === callId + "-op-01")!, findFact = readings.find(row => row.opId === callId + "-op-02")!;
    assert.equal(indexFact.path, paths.inputs); assert.equal(indexFact.sha256, sha256(immutableIndex));
    assert.equal(indexFact.startLine, 1); assert.equal(indexFact.endLine, 20); assert.ok(indexFact.totalLines! > 20);
    assert.equal(findFact.path, target.path); assert.equal(findFact.find, "absent-neutral-marker"); assert.deepEqual(findFact.suppliedLines, []);
    assert.equal(findFact.startLine, undefined); assert.equal(findFact.endLine, undefined);
    assert.ok(current.entries.filter(entry => entry.path === target.path).every(entry => entry.delivery === "path_only"));
    assert.deepEqual(await f.store.readBytes(paths.inputs), immutableIndex); assert.equal(await f.store.readText(paths.request), immutableRequest);
    return syntheticAnswer(request);
  });
  await provider.send({ callId, stageId: STAGE, model: oldMeta.model, requestText: immutableRequest, signal: new AbortController().signal });
  assert.equal(provider.count, 1); assert.equal(await f.store.exists(paths.answer), false, "callback examination never invents a saved model answer");
  t.diagnostic(JSON.stringify({ phase: "provider-time-inventory", focused: focused.length, indexBytes: immutableIndex.length,
    actualTokens: first.limitWalk?.estimatedTokens, capacitySteps: first.limitWalk?.steps.length, modelCalls: 0, realInterpreters: 0 }));
});


import { checkToolEntries } from "../../src/lightweight/toolRequests.js";
import { toolOutputPath, writeToolOp, type ToolRoundRecord } from "../../src/lightweight/toolRounds.js";

// One official producer and a table of genuine range reads. Saved op/result and reading
// records use the public production writers; no private selector is exported or mocked.
test("M279 same-version range presentation keeps complementary originals and a real small fallback", async t => {
  const { root: originRoot, tasksRoot } = await newTask(t, { researchNote: FIXTURE + " neutral ranges", roundCap: 2 });
  const main = "working/neutral_ranges/line_mapper.py", output = "working/neutral_ranges/mapped_rows.csv";
  const source = Array.from({ length: 601 }, (_unused, n) => "# " + String(n + 1).padStart(4, "0") + " " + "s".repeat(190) + "\n").join("");
  const result = Array.from({ length: 500 }, (_unused, n) => String(n + 1).padStart(4, "0") + "," + "r".repeat(185) + "\n").join("");
  assert.ok(Buffer.byteLength(source) < 131_072); assert.ok(Buffer.byteLength(source) > 65_536);
  const programs = new FakePrograms(); programs.script = () => ({ exit: 0, stdout: FIXTURE + " only fake process\n", files: { "neutral_ranges/mapped_rows.csv": result } });
  const upstream = new ScriptedProvider(request => request.stageId === "program_execution" && !request.requestText.includes("## Tool rounds of this stage")
    ? { text: toolBlock([{ tool: "write_file", path: main, content: source }, { tool: "python", entrypoint: main }]), finishReason: "stop" }
    : syntheticAnswer(request));
  const engine = await LightweightEngine.open(originRoot, { provider: upstream, tools: new CompositeTools([reader(), programs.tools()]) });
  await engine.setStopBoundary("program_execution"); await engine.setAuto(true);
  assert.deepEqual((await engine.runAuto(100)).view.machine, { kind: "waiting_user", reason: "stop_boundary" });
  assert.equal(programs.spawnCount, 1); assert.equal(programs.running.length, 0);
  const originBefore = await snapshotTree(originRoot);
  const linked = await createLinkedRun(originRoot, { boundaryStageId: "program_execution", roundCap: 8, requestLimit: 20,
    writingReserveRequests: 0, stopAfterStageId: STAGE }, { tasksRoot }); assert.ok("taskId" in linked);
  const root = path.join(tasksRoot, linked.taskId), store = new FileRunStore(root), state = await store.readState();
  const run = linked.record.historicalExecutionEvidence!.runs.find(row => row.stageId === "program_execution")!;
  const target = run.files.find(row => row.role === "source")!, receipt = run.files.find(row => row.role === "receipt")!;
  assert.equal(target.available, true); assert.equal(receipt.available, true); assert.equal(target.sha256, sha256(source));
  const cases = [
    { name: "overlap", old: [1, 100], recent: [[1, 60], [41, 100]], oldRetained: false },
    { name: "adjacent", old: [1, 100], recent: [[1, 50], [51, 100]], oldRetained: false },
    { name: "one-line-hole", old: [1, 100], recent: [[1, 50], [52, 100]], oldRetained: true },
    { name: "latest-narrow", old: [1, 100], recent: [[1, 50]], oldRetained: true },
    { name: "latest-wide", old: [1, 50], recent: [[1, 100]], oldRetained: false },
    { name: "small-original-fallback", old: [1, 10], recent: [[1, 550]], oldRetained: true, fallback: true },
  ] as const;
  for (const [index, scenario] of cases.entries()) await t.test(scenario.name, async () => {
    const callId = "call-00000000-0000-4000-8000-" + (0x300 + index).toString(16).padStart(12, "0"), paths = toolRoundPaths(callId);
    const ranges = [scenario.old, ...scenario.recent];
    const requested = [{ tool: "read_file", path: "inherited/" + output }, { tool: "read_file", path: receipt.path },
      ...ranges.map(([startLine, endLine]) => ({ tool: "read_file", path: target.path, startLine, endLine }))];
    const entries = checkToolEntries(requested, ["read_file"]); assert.ok(entries.every(entry => entry.executable && entry.problems.length === 0));
    const saved: { path: string; text: string; start: number; end: number; opId: string }[] = [];
    for (const entry of entries) {
      const opId = callId + "-op-" + String(entry.position).padStart(2, "0"), at = "2026-10-28T00:00:00.000Z";
      const op: ToolOpRecord = { schemaVersion: 1, opId, callId, stageId: STAGE, position: entry.position, tool: "read_file", params: entry.params,
        status: "prepared", history: [{ status: "prepared", at }] };
      const response = await reader().execute({ opId, callId, stageId: STAGE, position: entry.position, tool: "read_file", params: entry.params,
        taskRoot: root, signal: new AbortController().signal });
      assert.equal(response.outcome, "completed"); assert.ok(response.output);
      const outputPath = toolOutputPath(callId, entry.position), bytes = Buffer.byteLength(response.output!);
      await store.writeText(outputPath, response.output!);
      await writeToolOp(store, op, "result_saved", at, { ...response, outputPath, outputBytes: bytes, outputSha256: sha256(response.output!) });
      if (entry.params.path === target.path) saved.push({ path: outputPath, text: response.output!, start: Number(entry.params.startLine), end: Number(entry.params.endLine), opId });
    }
    const round: ToolRoundRecord = { schemaVersion: 1, callId, stageId: STAGE, segments: [callId], at: "2026-10-28T00:00:00.000Z", blockForms: ["json"],
      entries, outsidePath: paths.outside, offeredTools: ["read_file"], notes: [] };
    await store.writeText(paths.outside, FIXTURE + " real local read results only\n"); await store.writeJson(paths.round, round);
    const context: RequestContext = { plan: { purpose: "stage" }, offeredTools: [...SOURCE_TOOL_NAMES, "python"], withheld: null,
      roundsUsed: 1, roundCap: 8, toolRounds: [callId], answerSoFar: [], continuation: null,
      declaredLimit: { modelId: "synthetic-m279-range-presentation", inputTokens: 1_000_000 } };
    const composed = await composeRequest(store, state, "call-00000000-0000-4000-8000-000000000379", "synthetic-neutral", context);
    const resident = (read: typeof saved[number]) => composed.inventory.entries.some(entry => entry.path === read.path
      && entry.delivery === "provided" && entry.note?.startsWith("bounded core review read result: "));
    const readings = (await store.readText(READING_RECORD_PATH)).trim().split("\n").map(line => JSON.parse(line) as ReadingRecord);
    for (const read of saved) {
      const row = readings.find(row => row.opId === read.opId)!;
      assert.equal(row.path, target.path); assert.equal(row.sha256, target.sha256); assert.equal(row.bytes, Buffer.byteLength(source));
      assert.equal(row.totalLines, 601); assert.equal(row.startLine, read.start); assert.equal(row.endLine, read.end);
      assert.ok(row.endLine! < row.totalLines!, "no adjacent union becomes a full-source record");
      if (resident(read)) { assert.ok(composed.text.includes(read.text)); assert.ok(composed.inventory.entries.some(entry => entry.path === read.path && entry.sha256 === sha256(read.text))); }
    }
    assert.equal(resident(saved[0]), scenario.oldRetained, "old literal range remains only when uncovered or a fitting genuine fallback");
    if (!("fallback" in scenario)) for (const read of saved.slice(1)) assert.equal(resident(read), true, "every complementary new range remains a separate literal body");
    else {
      assert.equal(resident(saved[1]), false, "the richer source range cannot join the complete output/original receipt within the unchanged pool");
      const proof = composed.inventory.entries.filter(entry => entry.note?.startsWith("bounded core review read result: "));
      assert.ok(proof.some(entry => entry.path === toolOutputPath(callId, 1)), "the complete matching output remains");
      assert.ok(proof.some(entry => entry.path === toolOutputPath(callId, 2)), "the ORIGINAL matching receipt remains");
      assert.ok(Buffer.byteLength(saved[1].text) + Buffer.byteLength(await store.readText(toolOutputPath(callId, 1))) > REVIEW_READ_RESIDENCY.totalBytes,
        "fallback is an actual fixed-budget counterexample, not a changed threshold");
    }
    t.diagnostic(JSON.stringify({ scenario: scenario.name, actualResident: saved.map(resident), properRanges: saved.map(read => [read.start, read.end]),
      coreBytes: composed.inventory.entries.filter(entry => entry.note?.startsWith("bounded core review read result: ")).reduce((sum, entry) => sum + (entry.bytes ?? 0), 0) }));
  });
  assert.deepEqual(snapshotChanges(originBefore, await snapshotTree(originRoot)), []);
});
