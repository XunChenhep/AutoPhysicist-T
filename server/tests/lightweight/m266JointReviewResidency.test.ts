// SYNTHETIC / NOT RESEARCH. Real producer registration, official linked-run
// inheritance, local read tools and prepared requests; no network/model/interpreter.
import "../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { callPaths } from "../../src/lightweight/calls.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import { createLinkedRun } from "../../src/lightweight/linkedRun.js";
import { INHERITANCE_RECORD_PATH, MANIFEST_PATH, type InheritanceRecord } from "../../src/lightweight/linkedRunRecords.js";
import { sha256 } from "../../src/lightweight/materials.js";
import { estimateTokens } from "../../src/lightweight/modelLimits.js";
import { READING_RECORD_PATH, type ReadingRecord } from "../../src/lightweight/provenance.js";
import { currentManuscriptOf } from "../../src/lightweight/researchRecords.js";
import { composeRequest, readRetentionReleaseWouldShrink, REVIEW_READ_RESIDENCY, SHORT_READ_RESIDENCY, type InputEntry, type RequestContext } from "../../src/lightweight/request.js";
import { stageDirectory } from "../../src/lightweight/stages.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import { toolRoundPaths, userControlAbort, type ToolOpRecord, type ToolRoundRecord } from "../../src/lightweight/toolRounds.js";
import { CompositeTools } from "../../src/lightweight/tools/composite.js";
import { SourceTools } from "../../src/lightweight/tools/sources.js";
import { filesInUse } from "../../src/lightweight/userFiles.js";
import { FakePrograms } from "./helpers/fakePrograms.js";
import { ScriptedProvider, syntheticAnswer } from "./helpers/scriptedProvider.js";
import { structuredAnswer, toolBlock } from "./helpers/scriptedTools.js";
import { assertRequestRecords, newTask, readJson, readMeta, readText, restart, snapshotChanges, snapshotTree } from "./helpers/taskFixture.js";

const STAGE = "computation_review", FIXTURE = "SYNTHETIC M266 JOINT CONTEXT / NOT RESEARCH";
// This suite exercises the shared strict packet mechanism, not lightweight20 defaults.
const STRICT_REVIEW_MATERIALS = { computation_review: {
  level2: [{ stage: "previous", parts: ["body", "files", "programs"] },
    { stage: "program_data_preparation", parts: ["body", "files", "programs"] },
    ...["programming_plan", "calculation_need_check", "data_contract", "derivation_review", "derivation_execution", "research_target_contract"].map(stage => ({ stage, parts: ["body"] }))],
  level3: [{ stage: "data_intake_validation", parts: ["body"] }],
} };
const FRAMES = ["research_target_contract", "programming_plan", "derivation_execution"] as const;
const ANCILLARY = ["data_contract", "derivation_review", "calculation_need_check", "program_data_preparation", "program_execution"] as const;
const reader = () => new SourceTools({ cacheRoot: null, fetch: async () => assert.fail("Local neutral fixture must not fetch") });
const body = (seed: string, label: string, count = 85) => `${FIXTURE} ${seed} ${label} BEGIN\n`
  + Array.from({ length: count }, (_, i) => `${label} ${seed} neutral row ${i + 1}; unperformed work stays unperformed; ${"x".repeat(110)}\n`).join("")
  + `${FIXTURE} ${seed} ${label} END\n`;

// Real local producer/registration/read paths with a small decisive bundle and a
// large unrelated mechanical directory. The scientific/identity quotas are unchanged.
async function finishingMetadataPressure(t: TestContext, seed: string, options: { paperName?: string; readsPerRound?: number; contractRows?: number; resultRows?: number; noteChars?: number; locatingManuscriptRead?: true } = {}) {
  const paperName = options.paperName ?? "neutral-paper.md", readsPerRound = options.readsPerRound ?? 20;
  const { root: originRoot, tasksRoot } = await newTask(t, { researchNote: `${FIXTURE} ${seed}\n`, roundCap: 2 });
  const originStore = new FileRunStore(originRoot), programs = new FakePrograms();
  const runner = "working/neutral_metadata_producer.py", noiseRunner = "working/neutral_archive_producer.py", output = `working/${seed}/decisive_rows.csv`;
  const result = body(seed, "DECISIVE_RECORDED_ROWS", options.resultRows ?? 22), manuscript = body(seed, "CURRENT_MANUSCRIPT", 75);
  const rangeTarget = `working/${seed}/range_probe.py`, rangeBody = body(seed, "RANGE_PROBE", 18);
  const noise = Array.from({ length: 420 }, (_, index) => `working/${seed}/unrequested_archive/segment_${String(index).padStart(4, "0")}/neutral_saved_description_${String(index).padStart(4, "0")}_not_a_review_target.txt`);
  await originStore.writeText(runner, `# ${FIXTURE}; only FakePrograms supplies this neutral process.\n${"# neutral source line; no research calculation\n".repeat(35)}`);
  await originStore.writeText(noiseRunner, `# ${FIXTURE}; unrelated archive fixture, not decisive evidence\n`);
  // Keep the decisive producer's original record inside the unchanged export
  // allowance. Unrelated archive metadata has its own authentic producer.
  programs.script = entrypoint => ({ exit: 0, stdout: `${FIXTURE} ${seed} producer closed\n`, files: entrypoint === "neutral_metadata_producer.py"
    ? { [output.slice("working/".length)]: result, [rangeTarget.slice("working/".length)]: rangeBody }
    : Object.fromEntries(noise.map((file, index) => [file.slice("working/".length), `neutral archive ${seed} ${index}\n`])),
  });
  const upstream = new ScriptedProvider(request => {
    if (["derivation_execution", "program_execution"].includes(request.stageId) && !request.requestText.includes("## Tool rounds of this stage"))
      return { text: toolBlock([{ tool: "python", entrypoint: request.stageId === "derivation_execution" ? runner : noiseRunner }]), finishReason: "stop" };
    if (request.stageId === "manuscript_draft") return { text: structuredAnswer({ body: `${FIXTURE} ${seed} draft body\n`,
      files: [{ name: paperName, content: manuscript, manuscript: true }] }), finishReason: "stop" };
    return { ...syntheticAnswer(request), text: body(seed, request.stageId, request.stageId === "research_target_contract" ? options.contractRows ?? 30 : 2) };
  });
  const producer = await LightweightEngine.open(originRoot, { provider: upstream, tools: new CompositeTools([reader(), programs.tools()]) });
  await producer.setStopBoundary("manuscript_draft"); await producer.setAuto(true);
  assert.deepEqual((await producer.runAuto(100)).view.machine, { kind: "waiting_user", reason: "stop_boundary" });
  assert.equal(programs.spawnCount, 2); assert.equal(programs.running.length, 0);
  const originBefore = await snapshotTree(originRoot), modelId = `synthetic-m357-${seed}`;
  const linked = await createLinkedRun(originRoot, { boundaryStageId: "manuscript_draft", modelId, roundCap: 2, requestLimit: 10,
    writingReserveRequests: 0, stopAfterStageId: "manuscript_review" }, { tasksRoot });
  assert.ok("taskId" in linked);
  const root = path.join(tasksRoot, linked.taskId), store = new FileRunStore(root);
  const historical = linked.record.historicalExecutionEvidence!.runs.find(run => run.stageId === "derivation_execution")!;
  const receipt = historical.files.find(file => file.role === "receipt")!, source = historical.files.find(file => file.role === "source")!;
  assert.equal(receipt.available, true); assert.equal(source.available, true); assert.equal(historical.status, "completed");
  const manuscriptTarget = `inherited/${stageDirectory("manuscript_draft")}/files/${paperName}`, contractTarget = `inherited/${stageDirectory("research_target_contract")}/body.md`;
  const resultTarget = `inherited/${output}`, partialTarget = `inherited/${rangeTarget}`;
  const targets = [manuscriptTarget, contractTarget, source.path, resultTarget, receipt.path];
  // A stable neutral note adds actual level-one pressure without containing a scientific answer.
  await store.writeText("run/current-research.md", `${FIXTURE} ${seed} retained neutral note\n${"n".repeat(options.noteChars ?? 12_000)}\n`);
  const provider = new ScriptedProvider((_request, number) => number <= 2 ? {
    text: toolBlock(Array.from({ length: readsPerRound }, (_, index) => options.locatingManuscriptRead && number === 2 && index === 5
      ? { tool: "read_file", path: manuscriptTarget, find: "CURRENT_MANUSCRIPT" }
      : number === 2 && index === readsPerRound - 1
      ? { tool: "read_file", path: partialTarget, startLine: 3, endLine: 8 }
      : { tool: "read_file", path: targets[index % targets.length] })), finishReason: "stop",
  } : syntheticAnswer(_request));
  const engine = await restart(root, { provider, tools: reader(), offeredTools: ["read_file"],
    recordsSummary: async () => `${FIXTURE} ${seed} actual local records summary; no scientific finding\n`,
    modelLimits: { limits: new Map([[modelId, { modelId, inputTokens: 96_000 }]]), problems: [] } });
  assert.deepEqual((await engine.advance()).view.machine, { kind: "waiting_user", reason: "stop_boundary" });
  assert.equal(provider.count, 3); const final = provider.requests.at(-1)!, meta = await readMeta(root, final.callId);
  assert.equal(meta.wrapUp, "rounds_exhausted"); assert.deepEqual(meta.offeredTools, []);
  const inventory = await readJson<{ entries: InputEntry[]; limitWalk: { declaredInputTokens: number; estimatedTokens: number; stillOver: boolean; steps: string[] } }>(root, callPaths(final.callId).inputs);
  const reads: { target: string; path: string; body: string; op: ToolOpRecord }[] = [];
  for (const call of provider.callIds.slice(0, 2)) for (let position = 1; position <= readsPerRound; position++) {
    const op = await readJson<ToolOpRecord>(root, toolRoundPaths(call).op(position));
    assert.equal(op.tool, "read_file"); assert.equal(op.result?.outcome, "completed");
    const text = await store.readText(op.result!.outputPath!);
    assert.equal(op.result!.outputBytes, Buffer.byteLength(text)); assert.equal(op.result!.outputSha256, sha256(text));
    reads.push({ target: String(op.params.path), path: op.result!.outputPath!, body: text, op });
  }
  assert.equal(reads.length, readsPerRound * 2); assert.equal(new Set(reads.map(read => read.path)).size, readsPerRound * 2);
  const state = await store.readState(), context: RequestContext = { plan: { purpose: "wrapup", wrapUpReason: "rounds_exhausted" }, offeredTools: [],
    withheld: { reason: "rounds_exhausted" }, roundsUsed: 2, roundCap: 2, toolRounds: provider.callIds.slice(0, 2), answerSoFar: [], continuation: null,
    records: { summaryPath: `calls/${final.callId}/records-summary.md` }, declaredLimit: { modelId, inputTokens: 96_000 } };
  const compose = (overrides: Partial<RequestContext> = {}) => composeRequest(store,
    { ...state, requestShape: "full", position: { ...state.position, stageId: "manuscript_review", delivered: [] } }, final.callId, "synthetic-m357-pressure", { ...context, ...overrides });
  t.diagnostic(JSON.stringify({ seed, estimate: inventory.limitWalk.estimatedTokens, stillOver: inventory.limitWalk.stillOver,
    suppliedReads: inventory.entries.filter(entry => entry.role === "tool_output" && entry.delivery === "provided").length,
    manuscriptDelivery: inventory.entries.find(entry => entry.path === manuscriptTarget)?.delivery,
    noiseEntries: noise.filter(file => inventory.entries.some(entry => entry.path === `inherited/${file}`)).length }));
  await assertRequestRecords(root, provider.requests); assert.deepEqual(snapshotChanges(originBefore, await snapshotTree(originRoot)), []);
  return { root, store, provider, programs, final, inventory, reads, targets, manuscriptTarget, manuscript, noise, partialTarget, context, compose };
}

// Reuse the mechanical-directory decoding pattern already exercised by
// reviewDependencyBudget.test.ts; only literal provenance rows are reconstructed.
function m357LiteralDirectoryRows(text: string): string[] {
  const dictionary = new Map<string, string>(), rows: string[] = [];
  for (const line of text.split("\n")) {
    const definition = /^(L|LP|LS|D|DP|DS)(\d+) = (".*")$/.exec(line);
    if (definition) dictionary.set(definition[1] + definition[2], JSON.parse(definition[3]) as string);
    const encoded = /^- ("(?:\\.|[^"\\])*") \| (.*?) \| (.*)$/.exec(line);
    if (encoded) {
      const fragment = (value: string) => [...value.matchAll(/"(?:\\.|[^"\\])*"|(?:LP|LS|DP|DS|L|D)\d+/g)]
        .map(match => match[0].startsWith('"') ? JSON.parse(match[0]) as string : dictionary.get(match[0]) ?? assert.fail("unknown directory dictionary key")).join("");
      rows.push(`- ${JSON.parse(encoded[1]) as string} (${fragment(encoded[2])}${fragment(encoded[3])})`);
    } else if (line.startsWith("- calls/") || line.startsWith("- inherited/")) rows.push(line);
  }
  return rows;
}
const M357_HEADER_NOTE = "Compact verified-read metadata projection; the original full projected header is not supplied in this request. No source body or reading claim is added. Original header, unchanged:\n";
const m357OriginalHeader = (op: ToolOpRecord, params = op.params) => `Entry ${op.position} (read_file): ${op.result!.outcome}. ${op.result!.summary}\n`
  + `  Request as executed: ${JSON.stringify({ tool: "read_file", ...params })}`
  + (op.result!.files?.length ? `\n  Files: ${op.result!.files.join(", ")}` : "");

for (const [seed, paperName] of [["amber_inherited", "independent-study.md"], ["cobalt_inherited", "alternate-draft.tex"]] as const)
test(`M358 ${seed}: a registered historical manuscript reaches ordinary and finishing review without changing ownership`, async t => {
  const f = await finishingMetadataPressure(t, seed, { paperName, readsPerRound: 9 });
  assert.equal(f.reads.length, 18, "ordinary coverage must remain below the dense 32-read projection threshold");
  const state = await f.store.readState(), inherited = await f.store.readJson<InheritanceRecord>(INHERITANCE_RECORD_PATH);
  const owner = inherited.inheritedStages.find(stage => stage.stageId === "manuscript_draft")!;
  assert.ok(owner.deliveredInTask); assert.notEqual(owner.deliveredInTask, path.basename(f.root));
  assert.equal((await f.store.readJson<{ currentManuscript: unknown }>("run/registry.json")).currentManuscript, null);
  assert.deepEqual(await currentManuscriptOf(f.store, state.position.delivered, state.position.inherited ?? []), { kind: "none", inheritedStage: "manuscript_draft" });
  assert.deepEqual(await currentManuscriptOf(f.store, [], state.position.inherited ?? []), { kind: "none", inheritedStage: "manuscript_draft" });
  const ordinary = () => f.compose({ plan: { purpose: "stage" }, offeredTools: ["read_file"], withheld: null, roundCap: 5 });
  const supplied = (text: string, entries: InputEntry[]) => entries.some(entry => entry.path === f.manuscriptTarget
    && entry.delivery === "provided" && entry.sha256 === sha256(f.manuscript) && text.includes(f.manuscript))
    || f.reads.some(read => read.target === f.manuscriptTarget && text.includes(read.body)
      && entries.some(entry => entry.path === read.path && entry.delivery === "provided" && entry.sha256 === sha256(read.body)));
  for (const [shape, result] of [["ordinary", await ordinary()], ["finishing", await f.compose()]] as const) {
    const manuscript = result.inventory.entries.find(entry => entry.path === f.manuscriptTarget)!;
    assert.equal(manuscript.role, "previous_stage_file", "a review target remains a historical file, not this run's manuscript");
    assert.match(result.text, /registered inherited manuscript review target; exported bytes\/SHA matched; historical, not this run's current manuscript/);
    assert.equal(result.limitWalk?.stillOver, false); assert.ok(result.limitWalk!.steps.length > 0);
    assert.ok(supplied(result.text, result.inventory.entries), `${shape} needs actual complete manuscript bytes or its authentic saved read, not a locator`);
    assert.ok(!result.text.includes("Compact verified-read metadata projection"), "eighteen reads cannot acquire the dense-history shortcut");
    assert.ok(result.inventory.entries.every(entry => !entry.note?.startsWith(M357_HEADER_NOTE)));
  }
  if (seed === "amber_inherited") {
    const deliveryPath = `inherited/${stageDirectory("manuscript_draft")}/delivery.json`;
    const originalDelivery = await f.store.readBytes(deliveryPath), originalManifest = await f.store.readBytes(MANIFEST_PATH);
    type ExportManifest = { files: { path: string; bytes: number; sha256: string }[] };
    for (const control of ["unregistered-attachment", "changed-delivery", "wrong-manuscript-sha", "ambiguous-manuscript-pin"] as const) await t.test(control, async () => {
      const manifest = JSON.parse(originalManifest.toString("utf8")) as ExportManifest;
      const delivery = JSON.parse(originalDelivery.toString("utf8")) as { manuscriptFiles: string[]; fileBlocks: { manuscript: boolean }[]; incomplete?: boolean };
      if (control === "unregistered-attachment") {
        delivery.manuscriptFiles = []; for (const block of delivery.fileBlocks) block.manuscript = false;
        const bytes = Buffer.from(JSON.stringify(delivery));
        await fs.writeFile(path.join(f.root, deliveryPath), bytes);
        const pin = manifest.files.find(file => file.path === deliveryPath)!;
        assert.ok(pin, "official export must pin the original delivery"); pin.bytes = bytes.length; pin.sha256 = sha256(bytes);
      }
      if (control === "changed-delivery") await fs.writeFile(path.join(f.root, deliveryPath), Buffer.concat([originalDelivery, Buffer.from(" \n")]));
      if (control === "wrong-manuscript-sha") manifest.files.find(file => file.path === f.manuscriptTarget)!.sha256 = "0".repeat(64);
      if (control === "ambiguous-manuscript-pin") manifest.files.push({ ...manifest.files.find(file => file.path === f.manuscriptTarget)! });
      try {
        await fs.writeFile(path.join(f.root, MANIFEST_PATH), JSON.stringify(manifest));
        const result = await ordinary(), target = result.inventory.entries.find(entry => entry.path === f.manuscriptTarget)!;
        assert.ok(!result.text.includes("registered inherited manuscript review target"), `${control} cannot acquire the verified historical manuscript association`);
        assert.equal(target.role, "previous_stage_file");
        assert.equal(target.sha256, sha256(f.manuscript), "actual bytes keep their honest identity even when registration is invalid");
        if (target.delivery === "provided") assert.ok(result.text.includes(f.manuscript));
        for (const read of f.reads.filter(read => read.target === f.manuscriptTarget)) {
          const entry = result.inventory.entries.find(item => item.path === read.path)!;
          assert.equal(entry.sha256, sha256(read.body));
          assert.ok(!entry.note?.startsWith("bounded core review read result: "), `${control} cannot promote a saved read through the invalid manuscript association`);
        }
        assert.deepEqual(await currentManuscriptOf(f.store, [], state.position.inherited ?? []), { kind: "none", inheritedStage: "manuscript_draft" });
      } finally {
        await fs.writeFile(path.join(f.root, deliveryPath), originalDelivery); await fs.writeFile(path.join(f.root, MANIFEST_PATH), originalManifest);
      }
    });
    const tiny = await f.compose({ plan: { purpose: "stage" }, offeredTools: ["read_file"], withheld: null,
      roundCap: 5, declaredLimit: { modelId: "synthetic-m358-impossible", inputTokens: 1 } });
    assert.equal(tiny.limitWalk?.stillOver, true);
    assert.equal(tiny.inventory.entries.find(entry => entry.path === f.manuscriptTarget)?.delivery, "path_only");
    assert.ok(!tiny.text.includes(f.manuscript), "a verified review target is still releasable at the actual capacity boundary");
  }
  assert.equal(f.provider.count, 3, "offline alternate shapes and invalid identities do not dispatch a new provider call");
  assert.equal(f.programs.spawnCount, 2); assert.equal(f.programs.running.length, 0);
  assert.deepEqual(REVIEW_READ_RESIDENCY, { itemBytes: 65536, totalBytes: 196608, items: 16 });
  assert.deepEqual(SHORT_READ_RESIDENCY, { itemBytes: 8192, totalBytes: 32768, items: 16 });
});

test("M358 competing frames: the ordinary walk does not discard the fitting manuscript with a larger shared-contract batch", async t => {
  const f = await finishingMetadataPressure(t, "copper_competition", { paperName: "bounded-comparison.md", readsPerRound: 9,
    contractRows: 240, resultRows: 190, noteChars: 40_000, locatingManuscriptRead: true });
  const supplied = (text: string, entries: InputEntry[]) => entries.some(entry => entry.path === f.manuscriptTarget
    && entry.delivery === "provided" && entry.sha256 === sha256(f.manuscript) && text.includes(f.manuscript))
    || f.reads.some(read => read.target === f.manuscriptTarget && read.op.params.find === undefined && text.includes(read.body)
      && entries.some(entry => entry.path === read.path && entry.delivery === "provided" && entry.sha256 === sha256(read.body)));
  assert.equal(f.reads.length, 18);
  const locating = f.reads.filter(read => read.op.params.find !== undefined);
  assert.equal(locating.length, 1); assert.equal(locating[0].target, f.manuscriptTarget);
  {
    const common: Partial<RequestContext> = { plan: { purpose: "stage" }, offeredTools: ["read_file"], withheld: null, roundCap: 5 };
    const compose = (inputTokens: number) => f.compose({ ...common, declaredLimit: { modelId: "synthetic-m358-competition-ordinary", inputTokens } });
    // This is an independently measured lower presentation, not a new reservation or
    // a promise that every target fits. It proves that retaining the original review
    // object is feasible at the tested declaration while other evidence competes.
    const allPaths = await compose(1), minimumWithManuscript = estimateTokens(allPaths.text + "\n" + f.manuscript) + 4_000;
    assert.equal(allPaths.limitWalk?.stillOver, true); assert.ok(!supplied(allPaths.text, allPaths.inventory.entries));
    const roomy = await compose(180_000), candidates = [96_000, 90_000];
    assert.ok(minimumWithManuscript <= 90_000, `both ordinary declarations must independently fit the measured ${minimumWithManuscript} presentation`);
    let clippedCompetingRead = false;
    for (const inputTokens of candidates) {
      const result = await compose(inputTokens);
      assert.equal(result.limitWalk?.stillOver, false); assert.ok(result.limitWalk!.steps.length > 0);
      assert.ok(supplied(result.text, result.inventory.entries), `ordinary ${inputTokens}: complete review object must not vanish with a shared contract batch while ${minimumWithManuscript} presentation fits; a find locator is not a complete reading`);
      for (const read of f.reads.filter(read => read.target !== f.manuscriptTarget)) {
        const before = roomy.inventory.entries.find(entry => entry.path === read.path), after = result.inventory.entries.find(entry => entry.path === read.path);
        if (before?.delivery === "provided" && after?.delivery === "path_only") clippedCompetingRead = true;
      }
      const located = result.inventory.entries.find(entry => entry.path === locating[0].path)!;
      assert.equal(located.sha256, sha256(locating[0].body));
      assert.equal(located.delivery, "path_only", "at this measured pressure a find locator cannot displace the complete review object");
      t.diagnostic(JSON.stringify({ mode: "ordinary", inputTokens, minimumWithManuscript, finalEstimate: result.limitWalk!.estimatedTokens,
        manuscript: result.inventory.entries.find(entry => entry.path === f.manuscriptTarget)?.delivery,
        providedReadBodies: result.inventory.entries.filter(entry => entry.role === "tool_output" && entry.delivery === "provided").length }));
    }
    assert.ok(clippedCompetingRead, "ordinary requests must exercise actual competition, not merely a request where everything happened to fit");
  }
  assert.equal(f.provider.count, 3); assert.equal(f.programs.spawnCount, 2); assert.equal(f.programs.running.length, 0);
  assert.deepEqual(REVIEW_READ_RESIDENCY, { itemBytes: 65536, totalBytes: 196608, items: 16 });
  assert.deepEqual(SHORT_READ_RESIDENCY, { itemBytes: 8192, totalBytes: 32768, items: 16 });
});

for (const seed of ["amber_metadata", "cobalt_locators"]) test(`M357 ${seed}: 96k finishing retains actual manuscript and decisive evidence despite forty reads and unrelated directory metadata`, async t => {
  const f = await finishingMetadataPressure(t, seed);
  assert.equal(f.inventory.limitWalk.declaredInputTokens, 96_000); assert.equal(f.inventory.limitWalk.stillOver, false);
  assert.ok(f.inventory.limitWalk.estimatedTokens <= 96_000); assert.ok(f.inventory.limitWalk.steps.length > 0, "neutral fixture must exercise actual pressure");
  for (const target of f.targets) {
    const direct = f.inventory.entries.find(entry => entry.path === target && entry.delivery === "provided"), plain = await f.store.readText(target);
    const saved = f.reads.filter(read => read.target === target).some(read => f.final.requestText.includes(read.body)
      && f.inventory.entries.some(entry => entry.path === read.path && entry.delivery === "provided" && entry.sha256 === sha256(read.body)));
    assert.ok(direct && direct.sha256 === sha256(plain) && f.final.requestText.includes(plain) || saved,
      `same final request needs actual ${target}; path-only inventories and prior worker memory are not evidence`);
  }
  assert.ok(f.final.requestText.includes(f.manuscript) || f.reads.some(read => read.target === f.manuscriptTarget
    && f.final.requestText.includes(read.body) && read.body.includes("CURRENT_MANUSCRIPT BEGIN") && read.body.includes("CURRENT_MANUSCRIPT END")),
  "complete current manuscript must actually reach the final fresh reader, verbatim or as the authentic complete numbered rendering");
  assert.match(f.final.requestText, /offers no tool that can read/);
  assert.ok(!f.final.requestText.includes("Read that inventory with the existing read_file tool when needed."), "no-tools finishing disclosure must not offer an unavailable read_file");
  for (const read of f.reads) {
    const entry = f.inventory.entries.find(entry => entry.path === read.path)!;
    assert.equal(entry.bytes, Buffer.byteLength(read.body)); assert.equal(entry.sha256, sha256(read.body));
    if (entry.delivery === "provided") assert.ok(f.final.requestText.includes(read.body));
    if (entry.note?.startsWith("identical saved read body provided at ")) {
      const original = entry.note.slice("identical saved read body provided at ".length), other = f.inventory.entries.find(item => item.path === original);
      assert.equal(entry.delivery, "path_only"); assert.equal(other?.delivery, "provided"); assert.equal(other?.sha256, entry.sha256);
    }
  }
  const range = f.reads.at(-1)!; assert.equal(range.target, f.partialTarget); assert.equal(range.op.params.startLine, 3); assert.equal(range.op.params.endLine, 8);
  assert.match(range.body, /begin lines 3-8 of/); assert.ok(!range.body.includes("RANGE_PROBE END"));
  for (const file of f.noise) { const entry = f.inventory.entries.find(item => item.path === `inherited/${file}`)!;
    assert.equal(entry.delivery, "path_only"); assert.ok(!f.final.requestText.includes(`neutral archive ${seed} ${f.noise.indexOf(file)}\n`)); }
  assert.deepEqual(REVIEW_READ_RESIDENCY, { itemBytes: 65536, totalBytes: 196608, items: 16 });
  assert.deepEqual(SHORT_READ_RESIDENCY, { itemBytes: 8192, totalBytes: 32768, items: 16 });
  assert.equal(f.programs.spawnCount, 2); assert.equal(f.provider.count, 3);
  const availability = f.final.requestText.split("## Saved read availability in this request\n")[1]?.split("\n## ")[0] ?? "";
  const rows = m357LiteralDirectoryRows(availability), rowIds = new Map<string, string[]>();
  for (const row of rows) {
    const identity = /\((R\d+); (?:original operation "[^"]+";|read_file; target )/.exec(row);
    if (identity) rowIds.set(identity[1], [...rowIds.get(identity[1]) ?? [], row]);
  }
  for (const match of f.final.requestText.matchAll(/(?:availability|metadata) (R\d+) below\./g))
    assert.equal(rowIds.get(match[1])?.length, 1, "every R reference resolves to one real saved-operation row");
  const projected = f.inventory.entries.filter(entry => entry.role === "tool_result" && entry.note?.startsWith(M357_HEADER_NOTE));
  assert.ok(projected.length > 0, "dense neutral history must exercise actual header projection");
  for (const entry of projected) {
    const read = f.reads.find(item => item.path.replace(/\.output\.txt$/, ".json") === entry.path)!;
    assert.ok(read, "a projected header must have an actual original saved read");
    const rowMarker = "\nOriginal saved-read availability row, unchanged (not supplied in this request):\n";
    const preserved = entry.note!.slice(M357_HEADER_NOTE.length), markerAt = preserved.indexOf(rowMarker);
    assert.equal(markerAt < 0 ? preserved : preserved.slice(0, markerAt), m357OriginalHeader(read.op));
    const bytes = await f.store.readBytes(entry.path);
    assert.equal(entry.delivery, "provided"); assert.equal(entry.bytes, bytes.length); assert.equal(entry.sha256, sha256(bytes));
    const row = rows.find(line => line.startsWith(`- ${read.path} (`))!;
    assert.ok(row); assert.ok(row.includes(`target ${JSON.stringify(read.target)}`));
    const bodyEntry = f.inventory.entries.find(item => item.path === read.path)!;
    assert.ok(row.includes(`this request ${bodyEntry.delivery}`));
    if (bodyEntry.delivery === "provided") {
      assert.equal(markerAt, -1); assert.ok(row.includes(`saved-body sha256 ${sha256(read.body)}`));
      assert.ok(f.final.requestText.includes(`metadata ${JSON.stringify(read.path)} below.`), "provided bodies use their literal saved path, not an absent R label");
    } else {
      assert.equal(bodyEntry.delivery, "path_only"); assert.ok(markerAt >= 0);
      const originalRow = preserved.slice(markerAt + rowMarker.length), source = f.inventory.entries.find(item => item.path === read.target && item.role !== "tool_output" && item.role !== "tool_result");
      assert.ok(originalRow.startsWith(`- ${read.path} (`)); assert.ok(originalRow.includes(`original operation ${JSON.stringify(read.op.opId)}`));
      assert.ok(originalRow.includes(`requested target ${JSON.stringify(read.target)}`));
      assert.ok(originalRow.includes(`requested range ${read.op.params.startLine === undefined && read.op.params.endLine === undefined ? "tool default (not a coverage assertion)" : JSON.stringify({ startLine: read.op.params.startLine, endLine: read.op.params.endLine })}`));
      assert.ok(originalRow.includes(`source current-inventory sha256 ${source?.sha256 ?? "unknown"}`));
      assert.ok(originalRow.includes(`saved-body sha256 ${sha256(read.body)}`)); assert.ok(originalRow.includes("original identity matched; this request path_only"));
      assert.ok(row.includes(`saved ${Buffer.byteLength(read.body)} bytes, ${(read.body.match(/\n/g) ?? []).length} lines`));
      assert.ok(!f.final.requestText.includes(originalRow), "an omitted full provenance row remains exact in inventory rather than falsely supplied on wire");
    }
  }
  if (seed === "amber_metadata") {
    const unpressured = await f.compose({ declaredLimit: undefined });
    assert.equal(unpressured.limitWalk, undefined); assert.ok(!unpressured.text.includes("Verified plain-read operation headers below"));
    assert.ok(unpressured.inventory.entries.every(entry => !entry.note?.startsWith(M357_HEADER_NOTE)));
    for (const read of f.reads) assert.ok(unpressured.text.includes(m357OriginalHeader(read.op)), "no-pressure request retains each complete original projected header verbatim");
    // The shared record audit accepts only the explicitly disclosed directory
    // projection. Malformed notes, reader-enabled requests and receipts must still
    // fail its original literal-path assertion; no extra composition is needed.
    const inputsPath = callPaths(f.final.callId).inputs, metaPath = callPaths(f.final.callId).meta;
    const originalInputs = await f.store.readBytes(inputsPath), originalMeta = await f.store.readBytes(metaPath);
    const catalogPrefix = "Unrequested finishing catalog entry: Its path and descriptor are omitted from this material directory; the path may occur elsewhere without itself supplying a file body or proving reading. Original inventory metadata only, no body or reading supplied by this directory entry: ";
    const originalDirectoryRows = new Set(m357LiteralDirectoryRows(unpressured.text));
    for (const entry of f.inventory.entries.filter(item => item.note?.startsWith(catalogPrefix)))
      assert.ok(originalDirectoryRows.has(entry.note!.slice(catalogPrefix.length)), "the complete original catalog descriptor is exact in the existing unpressured directory, not just a plausible note");
    const catalog = f.inventory.entries.find(entry => entry.note?.startsWith(catalogPrefix) && !f.final.requestText.includes(entry.path))!;
    assert.ok(catalog, "the dense fixture has a real directory-only omission");
    for (const control of ["incomplete-note", "reader-enabled", "receipt-role", "unknown-wrapup"] as const) {
      const changed = JSON.parse(originalInputs.toString("utf8")) as typeof f.inventory, meta = JSON.parse(originalMeta.toString("utf8")) as { offeredTools: string[]; wrapUp: string | null };
      const entry = changed.entries.find(item => item.path === catalog.path)!;
      if (control === "incomplete-note") entry.note = catalogPrefix + `- ${entry.path} (truncated)`;
      if (control === "reader-enabled") meta.offeredTools = ["read_file"];
      if (control === "receipt-role") entry.role = "program_receipt";
      if (control === "unknown-wrapup") meta.wrapUp = "synthetic_unknown_finishing_reason";
      try {
        await fs.writeFile(path.join(f.root, inputsPath), JSON.stringify(changed)); await fs.writeFile(path.join(f.root, metaPath), JSON.stringify(meta));
        await assert.rejects(() => assertRequestRecords(f.root, [f.final]), /a material not provided complete is named in the request/, `${control} cannot bypass the existing path assertion`);
      } finally {
        await fs.writeFile(path.join(f.root, inputsPath), originalInputs); await fs.writeFile(path.join(f.root, metaPath), originalMeta);
      }
    }
    const tiny = await f.compose({ declaredLimit: { modelId: "synthetic-m357-impossible", inputTokens: 1 } });
    assert.equal(tiny.limitWalk?.stillOver, true);
    for (const read of f.reads) { const entry = tiny.inventory.entries.find(item => item.path === read.path)!;
      assert.equal(entry.delivery, "path_only"); assert.equal(entry.sha256, sha256(read.body)); assert.ok(!tiny.text.includes(read.body)); }
    const read = f.reads[0], opPath = read.path.replace(/\.output\.txt$/, ".json"), original = await f.store.readBytes(opPath), op = JSON.parse(original.toString("utf8")) as ToolOpRecord;
    delete op.result!.outputBytes; delete op.result!.outputSha256;
    try { await fs.writeFile(path.join(f.root, opPath), JSON.stringify(op)); const unknown = await f.compose();
      const entry = unknown.inventory.entries.find(item => item.path === read.path)!; assert.equal(entry.sha256, sha256(read.body));
      assert.ok(!entry.note?.startsWith("identical saved read body provided at "));
      assert.ok(entry.note?.includes("saved output original identity: unknown"));
      assert.match(unknown.text, /saved output original identity(?::)? unknown/);
    } finally { await fs.writeFile(path.join(f.root, opPath), original); }
    // One offline recomposition exercises all excluded headers together. It does
    // not add a provider turn, another engine fixture or a new scientific output.
    const roundPath = toolRoundPaths(f.context.toolRounds[0]).round, originalRound = await f.store.readBytes(roundPath);
    const round = JSON.parse(originalRound.toString("utf8")) as ToolRoundRecord;
    const controls = ["find", "unknown-param", "defect", "foreign-call", "changed-hash", "failed-result", "adjustment"] as const;
    const originalOps = new Map<string, Buffer>(), changedOps: ToolOpRecord[] = [];
    try {
      for (const [index, control] of controls.entries()) {
        const saved = f.reads[index], file = saved.path.replace(/\.output\.txt$/, ".json"), bytes = await f.store.readBytes(file);
        originalOps.set(file, bytes); const changed = JSON.parse(bytes.toString("utf8")) as ToolOpRecord, entry = round.entries[index];
        if (control === "find" || control === "unknown-param") {
          changed.params = { ...changed.params, [control === "find" ? "find" : "futureNeutralOption"]: "neutral control remains literal" };
          entry.params = { ...changed.params };
        }
        if (control === "defect") entry.defects.push({ checkId: "tool-rule-unsatisfiable", location: "neutral retained defect", detail: "M357 synthetic local defect must remain visible" });
        if (control === "foreign-call") changed.callId = "call-00000000-0000-4000-8000-000000000099";
        if (control === "changed-hash") changed.result!.outputSha256 = "0".repeat(64);
        if (control === "failed-result") changed.result!.outcome = "failed";
        if (control === "adjustment") entry.adjustments.push({ checkId: "tool-parameter-ignored", location: "neutral retained adjustment", value: "neutral ignored value", detail: "M357 synthetic adjustment must remain visible" });
        changedOps.push(changed); await fs.writeFile(path.join(f.root, file), JSON.stringify(changed));
      }
      await fs.writeFile(path.join(f.root, roundPath), JSON.stringify(round));
      const excluded = await f.compose();
      for (const [index, changed] of changedOps.entries()) {
        const saved = f.reads[index], file = saved.path.replace(/\.output\.txt$/, ".json"), entry = excluded.inventory.entries.find(item => item.role === "tool_result" && item.path === file)!;
        assert.ok(!entry.note?.startsWith(M357_HEADER_NOTE), `${controls[index]} cannot acquire a compressed verified-read header`);
        assert.ok(excluded.text.includes(`Entry ${changed.position} (read_file): ${changed.result!.outcome}. ${changed.result!.summary}`), `${controls[index]} retains its original outcome and summary`);
        assert.ok(excluded.text.includes(`  Request as executed: ${JSON.stringify({ tool: "read_file", ...round.entries[index].params })}`), `${controls[index]} retains its exact executed params`);
        assert.ok(excluded.text.includes(`  Files: ${changed.result!.files!.join(", ")}`), `${controls[index]} retains its original files`);
        const output = excluded.inventory.entries.find(item => item.path === saved.path)!;
        assert.equal(output.bytes, Buffer.byteLength(saved.body)); assert.equal(output.sha256, sha256(saved.body));
      }
      assert.ok(excluded.text.includes("M357 synthetic local defect must remain visible"));
      assert.ok(excluded.text.includes("M357 synthetic adjustment must remain visible"));
    } finally {
      await fs.writeFile(path.join(f.root, roundPath), originalRound);
      for (const [file, bytes] of originalOps) await fs.writeFile(path.join(f.root, file), bytes);
    }
    assert.equal(f.provider.count, 3, "offline recomposition and negative identities never dispatch a new provider request");
  } else {
    const small = await f.compose({ toolRounds: f.context.toolRounds.slice(0, 1) });
    assert.ok(!small.text.includes("Verified plain-read operation headers below"));
    assert.ok(small.inventory.entries.every(entry => !entry.note?.startsWith(M357_HEADER_NOTE)));
    for (const read of f.reads.slice(0, 20)) {
      assert.ok(small.text.includes(m357OriginalHeader(read.op)), "small histories keep their original literal operation headers");
      assert.ok(small.text.split("\n").some(line => line.startsWith(`- ${read.path} (`)), "small finishing availability keeps its established literal row");
    }
  }
});

type ProducerStatus = "completed" | "failed" | "cancelled";
async function origin(t: TestContext, seed: string, status: ProducerStatus = "completed", expanded = true) {
  const { root, tasksRoot } = await newTask(t, { researchNote: `${FIXTURE}\n`, roundCap: 3 });
  const store = new FileRunStore(root), programs = new FakePrograms();
  const modules = Array.from({ length: 5 }, (_, i) => `working/${seed}/part_${i + 1}.py`);
  const result = `working/${seed}/observations.csv`, auxiliary = `working/${seed}/auxiliary.log`;
  const smallOutputs = expanded ? [`working/${seed}/ledger.json`, `working/${seed}/nominal.json`, `working/${seed}/diagnostics.csv`] : [];
  const observations = `fixture,seed,row,note\n` + Array.from({ length: 270 }, (_, i) =>
    `neutral,${seed},${i + 1},unperformed work stays unperformed ${"x".repeat(130)}\n`).join("");
  const tinyBodies = expanded ? [
    [smallOutputs[0], `${JSON.stringify({ fixture: FIXTURE, seed, entries: ["neutral-a", "neutral-b"], scientificResult: null })}\n`] as const,
    [smallOutputs[1], `${JSON.stringify({ fixture: FIXTURE, seed, status: "not-research", performed: false })}\n`] as const,
    [smallOutputs[2], `fixture,seed,check,status\nneutral,${seed},synthetic-only,unperformed\n`] as const] : [];
  const originals = new Map([...modules.map((file, i) => [file, body(seed, `MODULE_${i + 1}`, expanded ? 105 : 65)] as const),
    [result, expanded ? observations : body(seed, "OBSERVATIONS", 14)] as const, [auxiliary, body(seed, "AUXILIARY_LOG", expanded ? 270 : 420)] as const, ...tinyBodies]);
  const frames = new Map(FRAMES.map(stage => [`${stageDirectory(stage)}/body.md`, body(seed, stage)]));
  const stageBodies = new Map([...frames, ...(expanded ? ANCILLARY.map(stage => [`${stageDirectory(stage)}/body.md`, body(seed, stage, 70)] as const) : [])]);
  await store.writeText("working/neutral_producer.py", `# ${FIXTURE}; neutral fake process entrypoint\n`);
  let cancellation: AbortController | null = null;
  programs.script = entrypoint => entrypoint === "neutral_producer.py" ? {
    exit: status === "cancelled" ? "hang" : status === "failed" ? 7 : 0,
    ...(status === "cancelled" ? { act: async () => { assert.ok(cancellation); cancellation.abort(userControlAbort("pause")); } } : {}),
    stdout: body(seed, "AUXILIARY_STDOUT", 420), files: {
      ...Object.fromEntries([...originals].map(([file, value]) => [file.slice("working/".length), value])),
      "neutral_runner.py": `# ${FIXTURE}; neutral downstream entrypoint\n`,
    },
  } : { exit: 0, stdout: `${FIXTURE} neutral downstream output\n` };
  const provider = new ScriptedProvider(request => {
    if (!request.requestText.includes("## Tool rounds of this stage")) {
      if (request.stageId === "derivation_execution") return { text: toolBlock([{ tool: "python", entrypoint: "working/neutral_producer.py" }]), finishReason: "stop" };
      if (request.stageId === "program_execution") return { text: toolBlock([{ tool: "python", entrypoint: "working/neutral_runner.py" }]), finishReason: "stop" };
    }
    return { ...syntheticAnswer(request), text: stageBodies.get(`${stageDirectory(request.stageId)}/body.md`) ?? body(seed, request.stageId, 3) };
  });
  const programTools = programs.tools(), execute = programTools.execute.bind(programTools);
  if (status === "cancelled") programTools.execute = operation => {
    if (operation.params.entrypoint === "working/neutral_producer.py") {
      cancellation = new AbortController(); return execute({ ...operation, signal: cancellation.signal });
    }
    return execute(operation);
  };
  const engine = await LightweightEngine.open(root, { provider, tools: new CompositeTools([reader(), programTools]) });
  await engine.setStopBoundary("program_execution"); await engine.setAuto(true);
  const done = await engine.runAuto(100);
  assert.deepEqual(done.view.machine, { kind: "waiting_user", reason: "stop_boundary" });
  assert.equal(programs.spawnCount, 2); assert.equal(programs.running.length, 0);
  for (const file of originals.keys()) {
    const registered = (await filesInUse(store)).find(entry => entry.path === file)!;
    assert.equal(registered.origin, "program_output"); assert.equal(registered.sha256, sha256(originals.get(file)!));
    assert.equal(registered.operation?.stageId, "derivation_execution");
  }
  await assertRequestRecords(root, provider.requests);
  return { root, tasksRoot, modules, result, smallOutputs, auxiliary, originals, frames, programs };
}

async function linkedReview(t: TestContext, seed: string, status: ProducerStatus = "completed", expanded = true) {
  const p = await origin(t, seed, status, expanded), before = await snapshotTree(p.root), modelId = `synthetic-m266-${seed}`;
  const linked = await createLinkedRun(p.root, { boundaryStageId: "program_execution", modelId, roundCap: 2, requestLimit: 20, writingReserveRequests: 0,
    stopAfterStageId: STAGE }, { tasksRoot: p.tasksRoot });
  assert.ok("taskId" in linked); const root = path.join(p.tasksRoot, linked.taskId), store = new FileRunStore(root);
  const registered = linked.record.registeredFiles!.find(file => file.path === `inherited/${p.modules[0]}`)!;
  const historical = linked.record.historicalExecutionEvidence!.runs.find(run => run.execId === registered.operation!.opId)!;
  assert.equal(historical.status, status, "the official checkpoint retains the actual terminal execution status");
  const receipt = historical.files.find(file => file.role === "receipt")!, record = historical.files.find(file => file.role === "record")!;
  assert.equal(receipt.available, true); assert.equal(record.available, true);
  const downstream = linked.record.historicalExecutionEvidence!.runs.find(run => run.stageId === "program_execution")!;
  assert.equal(downstream.status, "completed");
  const downstreamReceipts = expanded ? ["receipt", "record"].map(role => downstream.files.find(file => file.role === role)!) : [];
  assert.ok(downstreamReceipts.every(file => file.available));
  // Irreducible neutral level-one pressure makes the real 250k producer walk run.
  // All required evidence bodies together remain far below the declared capacity.
  await store.writeText("run/current-research.md", `${FIXTURE} ${seed} capacity note\n${"q".repeat(expanded ? 330_000 : 500_000)}\n`);
  const frameTargets = [...p.frames.keys()].map(file => `inherited/${file}`), moduleTargets = p.modules.map(file => `inherited/${file}`);
  const outputTarget = `inherited/${p.result}`, smallOutputTargets = p.smallOutputs.map(file => `inherited/${file}`);
  const targets = [...frameTargets, receipt.path, record.path, ...downstreamReceipts.map(file => file.path), outputTarget, ...smallOutputTargets, ...moduleTargets];
  const provider = new ScriptedProvider((request, number) => {
    assert.equal(request.stageId, STAGE);
    if (number === 1) return { text: toolBlock(targets.map(path => ({ tool: "read_file", path }))), finishReason: "stop" };
    if (number === 2) return { text: toolBlock([...(expanded ? [{ tool: "read_file", path: outputTarget, startLine: 100, endLine: 150 }] : []),
      { tool: "read_file", path: `inherited/${p.auxiliary}` }]), finishReason: "stop" };
    return syntheticAnswer(request);
  });
  const engine = await restart(root, { provider, tools: reader(), offeredTools: ["read_file"], materials: STRICT_REVIEW_MATERIALS, recordsSummary: async () => `${FIXTURE} ${seed} CURRENT SUMMARY\n`,
    modelLimits: { limits: new Map([[modelId, { modelId, inputTokens: 250_000 }]]), problems: [] } });
  const done = await engine.advance();
  assert.deepEqual(done.view.machine, { kind: "waiting_user", reason: "stop_boundary" });
  assert.equal(provider.requests.length, 3); const final = provider.requests.at(-1)!;
  assert.equal((await readMeta(root, final.callId)).wrapUp, "rounds_exhausted");
  const inventory = await readJson<{ entries: InputEntry[]; limitWalk: { declaredInputTokens: number; estimatedTokens: number; steps: string[]; stillOver: boolean } }>(root, callPaths(final.callId).inputs);
  t.diagnostic(JSON.stringify({ seed, estimatedTokens: inventory.limitWalk.estimatedTokens, stillOver: inventory.limitWalk.stillOver,
    steps: inventory.limitWalk.steps.length, frameDelivery: frameTargets.map(path => ({ path, delivery: inventory.entries.find(entry => entry.path === path)?.delivery })) }));
  assert.equal(inventory.limitWalk.declaredInputTokens, 250_000); assert.equal(inventory.limitWalk.stillOver, false);
  assert.ok(inventory.limitWalk.estimatedTokens <= 250_000); assert.ok(inventory.limitWalk.steps.length > 0, "fixture must exercise actual declared pressure");
  const savedReads = new Map<string, { path: string; body: string; op: ToolOpRecord }>();
  for (const [index, target] of targets.entries()) {
    const op = await readJson<ToolOpRecord>(root, toolRoundPaths(provider.requests[0].callId).op(index + 1));
    assert.equal(op.tool, "read_file"); assert.equal(op.result?.outcome, "completed"); assert.equal(op.params.path, target);
    const returned = await readText(root, op.result!.outputPath!);
    assert.equal(op.result!.outputBytes, Buffer.byteLength(returned)); assert.equal(op.result!.outputSha256, sha256(returned));
    savedReads.set(target, { path: op.result!.outputPath!, body: returned, op });
  }
  const hasCompleteWitness = (target: string) => {
    const read = savedReads.get(target)!;
    return inventory.entries.some(entry => entry.path === read.path && entry.delivery === "provided" && entry.sha256 === sha256(read.body))
      && final.requestText.includes(read.body);
  };
  let partialRead: { path: string; body: string; op: ToolOpRecord } | null = null;
  if (expanded) {
    const partialOp = await readJson<ToolOpRecord>(root, toolRoundPaths(provider.requests[1].callId).op(1));
    assert.equal(partialOp.params.path, outputTarget); assert.equal(partialOp.result?.outcome, "completed");
    assert.equal(partialOp.params.startLine, 100); assert.equal(partialOp.params.endLine, 150);
    const partialBody = await readText(root, partialOp.result!.outputPath!);
    assert.ok(partialBody.length < savedReads.get(outputTarget)!.body.length, "a later same-target range is not the complete earlier read");
    assert.notEqual(sha256(partialBody), sha256(savedReads.get(outputTarget)!.body));
    partialRead = { path: partialOp.result!.outputPath!, body: partialBody, op: partialOp };
  }
  assert.deepEqual(REVIEW_READ_RESIDENCY, { itemBytes: 65536, totalBytes: 196608, items: 16 });
  assert.deepEqual(SHORT_READ_RESIDENCY, { itemBytes: 8192, totalBytes: 32768, items: 16 });
  assert.equal(p.programs.spawnCount, 2, "review requests never execute another program");
  await assertRequestRecords(root, provider.requests);
  assert.deepEqual(snapshotChanges(before, await snapshotTree(p.root)), [], "the origin remains untouched");
  const current = await store.readState();
  const context: RequestContext = { materialOverrides: STRICT_REVIEW_MATERIALS, plan: { purpose: "wrapup", wrapUpReason: "rounds_exhausted" }, offeredTools: [], withheld: { reason: "rounds_exhausted" },
    roundsUsed: 2, roundCap: 2, toolRounds: provider.requests.slice(0, 2).map(request => request.callId), answerSoFar: [], continuation: null,
    records: { summaryPath: `calls/${final.callId}/records-summary.md` }, declaredLimit: { modelId, inputTokens: 250_000 } };
  const compose = (overrides: Partial<RequestContext> = {}) => composeRequest(store,
    { ...current, requestShape: "paths", position: { ...current.position, stageId: STAGE, delivered: [] } }, final.callId, "synthetic-m266-control",
    { ...context, ...overrides });
  return { root, store, provider, final, inventory, savedReads, partialRead, frameTargets, moduleTargets, outputTarget, smallOutputTargets, downstreamReceipts,
    receipt, record, historical, hasCompleteWitness, context, compose };
}

async function assertJoint(f: Awaited<ReturnType<typeof linkedReview>>) {
  for (const target of [...f.frameTargets, f.outputTarget, ...f.smallOutputTargets, f.receipt.path, f.record.path, ...f.downstreamReceipts.map(file => file.path)]) {
    const plain = await f.store.readText(target), item = f.inventory.entries.find(entry => entry.path === target);
    const direct = item?.delivery === "provided" && item.sha256 === sha256(plain) && f.final.requestText.includes(plain);
    assert.ok(direct || f.hasCompleteWitness(target), `same prepared final request must contain complete ${target}; not a union of earlier contexts`);
  }
  const completeModules = f.moduleTargets.filter(f.hasCompleteWitness);
  assert.equal(completeModules.length, 5, "the same final request must include all five independent complete registered nested module reads");
  assert.equal(new Set(completeModules.map(target => sha256(f.savedReads.get(target)!.body))).size, completeModules.length);
}

for (const seed of ["amber_bundle", "cobalt_package"]) test(`M266 ${seed}: one actual 250k finishing request jointly carries frame, nested source, output and historical receipt`, async t => {
  await assertJoint(await linkedReview(t, seed));
});

for (const status of ["failed", "cancelled"] as const) test(`M266 valid ${status} producer receipt remains adverse review evidence without a new local execution`, async t => {
  const f = await linkedReview(t, `adverse_${status}`, status);
  await assertJoint(f);
  const original = JSON.parse(await f.store.readText(f.record.path)) as { status: string };
  assert.equal(original.status, status);
  for (const target of [...f.moduleTargets, f.receipt.path, f.record.path])
    assert.equal(f.inventory.entries.find(entry => entry.path === target)?.execution, undefined, "historical evidence never becomes a local execution");
});

test("M266 matched-pressure historical receipt priority requires the authentic owner, call and current exported bytes", async t => {
  const f = await linkedReview(t, "guard_slate"), inheritance = await f.store.readBytes(INHERITANCE_RECORD_PATH), record = await f.store.readBytes(f.record.path);
  await assertJoint(f);
  const pair = [f.receipt.path, f.record.path];
  assert.equal(f.historical.stageId, "derivation_execution");
  assert.ok(f.historical.callId && f.historical.execId.startsWith(`${f.historical.callId}-op-`));
  for (const [index, target] of pair.entries()) {
    const descriptor = [f.receipt, f.record][index], material = f.inventory.entries.find(entry => entry.path === target)!;
    assert.equal(material.role, index === 0 ? "program_receipt" : "other_material");
    assert.equal(material.level, 3); assert.equal(material.delivery, "path_only"); assert.equal(material.bytes, descriptor.bytes);
    assert.equal(material.execution, undefined); assert.equal(sha256(await f.store.readBytes(target)), descriptor.sha256);
    const entry = f.inventory.entries.find(entry => entry.path === f.savedReads.get(target)!.path)!;
    assert.equal(entry.delivery, "provided"); assert.ok(entry.note?.startsWith("bounded core review read result: "));
    assert.equal(entry.sha256, f.savedReads.get(target)!.op.result!.outputSha256);
    assert.equal(entry.bytes, f.savedReads.get(target)!.op.result!.outputBytes); assert.equal(entry.execution, undefined);
  }
  for (const variant of ["foreign-owner", "foreign-call", "changed-exported-record"] as const) await t.test(variant, async () => {
    const inherited: InheritanceRecord = JSON.parse(inheritance.toString("utf8"));
    const run = inherited.historicalExecutionEvidence!.runs.find(run => run.execId === f.historical.execId)!;
    if (variant === "foreign-owner") run.originTaskId = "lw-00000000-0000-4000-8000-000000000099";
    if (variant === "foreign-call") run.callId = "call-00000000-0000-4000-8000-000000000099";
    try {
      await fs.writeFile(path.join(f.root, INHERITANCE_RECORD_PATH), JSON.stringify(inherited));
      if (variant === "changed-exported-record") await fs.writeFile(path.join(f.root, f.record.path), Buffer.concat([record, Buffer.from(" \n")]));
      const changed = await f.compose();
      assert.equal(changed.limitWalk?.declaredInputTokens, 250_000);
      assert.ok(!changed.inventory.entries.some(entry => entry.path === f.receipt.path && entry.role === "program_receipt"),
        "unmatched historical ownership cannot supply the public historical receipt identity");
      for (const target of pair) {
        const read = f.savedReads.get(target)!, entry = changed.inventory.entries.find(entry => entry.path === read.path)!;
        assert.ok(!entry.note?.startsWith("bounded core review read result: "), `${variant} must lose the priority established by the authentic control`);
        assert.equal(entry.sha256, sha256(read.body)); assert.equal(entry.execution, undefined);
        if (entry.delivery === "provided") assert.ok(changed.text.includes(read.body), "ordinary short fallback must remain exact saved text");
      }
    } finally {
      await fs.writeFile(path.join(f.root, INHERITANCE_RECORD_PATH), inheritance); await fs.writeFile(path.join(f.root, f.record.path), record);
    }
  });
  assert.equal(f.provider.requests.length, 3);
});

test("M266 older full-read preference requires a unique authentic complete returned rendering", async t => {
  const f = await linkedReview(t, "proof_teal");
  await assertJoint(f);
  const full = f.savedReads.get(f.outputTarget)!, partial = f.partialRead!;
  const reading = await f.store.readBytes(READING_RECORD_PATH), source = await f.store.readBytes(f.outputTarget);
  const fullOpPath = full.path.replace(/\.output\.txt$/, ".json"), originalOp = await f.store.readBytes(fullOpPath);
  const rows = () => reading.toString("utf8").trim().split("\n").map(line => JSON.parse(line) as ReadingRecord);
  assert.equal(rows().filter(row => row.opId === full.op.opId).length, 1);
  for (const variant of ["missing-row", "duplicate-row", "foreign-row-op", "full-looking-range-row", "foreign-operation-call", "changed-current-source",
    "unknown-original-output-pin", "changed-original-output-pin"] as const) await t.test(variant, async child => {
    let records = rows(); const fullRow = records.find(row => row.opId === full.op.opId)!;
    const op = JSON.parse(originalOp.toString("utf8")) as ToolOpRecord;
    if (variant === "missing-row" || variant === "full-looking-range-row") records = records.filter(row => row.opId !== full.op.opId);
    if (variant === "duplicate-row") records.push({ ...fullRow });
    if (variant === "foreign-row-op") fullRow.opId = "call-00000000-0000-4000-8000-000000000099-op-01";
    if (variant === "full-looking-range-row") {
      const row = records.find(row => row.opId === partial.op.opId)!;
      row.startLine = 1; row.endLine = row.totalLines!;
    }
    if (variant === "foreign-operation-call") op.callId = "call-00000000-0000-4000-8000-000000000099";
    if (variant === "unknown-original-output-pin") { delete op.result!.outputBytes; delete op.result!.outputSha256; }
    if (variant === "changed-original-output-pin") op.result!.outputSha256 = "0".repeat(64);
    try {
      await fs.writeFile(path.join(f.root, READING_RECORD_PATH), records.map(row => JSON.stringify(row)).join("\n") + "\n");
      await fs.writeFile(path.join(f.root, fullOpPath), JSON.stringify(op));
      if (variant === "changed-current-source") await fs.writeFile(path.join(f.root, f.outputTarget), Buffer.concat([source, Buffer.from("neutral,changed,current,unperformed\n")]));
      const check = (changed: Awaited<ReturnType<typeof f.compose>>, control: string = variant) => {
      const entry = changed.inventory.entries.find(entry => entry.path === full.path)!;
      assert.ok(entry.delivery === "path_only" || entry.delivery === "partial", `${variant} cannot supply the old full body without its original complete proof`);
      assert.ok(!entry.note?.startsWith("bounded core review read result: "));
      assert.equal(entry.bytes, Buffer.byteLength(full.body));
      assert.equal(entry.sha256, sha256(full.body)); assert.equal(entry.execution, undefined); assert.ok(!changed.text.includes(full.body));
      const bytes = Buffer.from(full.body), ranges = entry.ranges ?? [];
      let suppliedBytes = 0, previousEnd = 0;
      const exactSlices: boolean[] = [];
      if (entry.delivery === "partial") {
        assert.ok(ranges.length > 0); assert.match(entry.note ?? "", /^historical tool output: marked mechanical excerpt, not a scientific summary/);
        assert.ok(changed.text.includes(`saved as ${full.path}; historical mechanical excerpt`));
        assert.ok(changed.text.includes("Only the marked ranges are supplied in this request; the omitted portions are not supplied."));
        for (const range of ranges) {
          assert.ok(Number.isSafeInteger(range.start) && Number.isSafeInteger(range.end));
          assert.ok(range.start >= previousEnd && range.start >= 0 && range.start < range.end && range.end <= bytes.length);
          previousEnd = range.end; suppliedBytes += range.end - range.start;
          const exact = changed.text.includes(bytes.subarray(range.start, range.end).toString("utf8"));
          exactSlices.push(exact); assert.equal(exact, true, "reported byte ranges must be exact original saved-rendering slices");
          assert.ok(changed.text.includes(`of ${full.path} (bytes ${range.start}-${range.end}) -----`)
            || changed.text.includes(`begin bytes ${range.start}-${range.end} of ${full.path} (end exclusive)`));
        }
        assert.ok(suppliedBytes > 0 && suppliedBytes < bytes.length, "partial ranges must omit actual saved bytes");
      } else assert.equal(ranges.length, 0);
      const range = changed.inventory.entries.find(entry => entry.path === partial.path)!;
      assert.equal(range.sha256, sha256(partial.body)); assert.equal(range.bytes, Buffer.byteLength(partial.body)); assert.equal(range.execution, undefined);
      if (variant !== "changed-current-source") {
        assert.equal(range.delivery, "provided"); assert.ok(changed.text.includes(partial.body));
        assert.ok(changed.text.includes('requested range {"startLine":100,"endLine":150}'));
        assert.match(changed.text, /parameters only; they do not establish actual returned source coverage/);
      }
      t.diagnostic(JSON.stringify({ proofVariant: control, delivery: entry.delivery, note: entry.note, bytes: entry.bytes, sha256: entry.sha256,
        ranges, exactSlices, omittedBytes: bytes.length - suppliedBytes, fullBodyPresent: changed.text.includes(full.body), newerRangeDelivery: range.delivery }));
      return entry;
      };
      check(await f.compose());
      if (variant === "missing-row") await child.test("existing undeclared mode supplies only an honestly marked historical excerpt", async () => {
        const count = f.provider.requests.length, ordinary = await f.compose({ declaredLimit: undefined });
        assert.equal(ordinary.limitWalk, undefined);
        assert.equal(check(ordinary, "missing-row-existing-undeclared-mode").delivery, "partial");
        assert.equal(f.provider.requests.length, count, "the mode control composes text without another provider request or engine advance");
      });
    } finally {
      await fs.writeFile(path.join(f.root, READING_RECORD_PATH), reading); await fs.writeFile(path.join(f.root, fullOpPath), originalOp);
      await fs.writeFile(path.join(f.root, f.outputTarget), source);
    }
  });
  assert.equal(f.provider.requests.length, 3);
});

test("M266 finishing read locators consolidate only unambiguous exact operation metadata", async t => {
  const f = await linkedReview(t, "rows_mauve"); await assertJoint(f);
  const limit = { modelId: "synthetic-m266-locator-control", inputTokens: 1 };
  const atPaths = () => f.compose({ declaredLimit: limit });
  const listing = (text: string, output: string) => text.split("\n").filter(line => line.startsWith(`- ${output} (`));
  const compact = await atPaths(), ids = new Set<string>();
  const saved = [...f.savedReads.values(), f.partialRead!];
  const originalOps = await Promise.all(saved.map(read => f.store.readBytes(read.path.replace(/\.output\.txt$/, ".json"))));
  const first = f.savedReads.get(f.frameTargets[0])!, range = f.partialRead!;
  assert.equal(first.op.position, range.op.position); assert.notEqual(first.op.callId, range.op.callId);
  for (const read of saved) {
    const entry = compact.inventory.entries.find(entry => entry.path === read.path)!;
    assert.equal(entry.delivery, "path_only"); assert.equal(entry.bytes, Buffer.byteLength(read.body)); assert.equal(entry.sha256, sha256(read.body));
    const rows = listing(compact.text, read.path); assert.equal(rows.length, 1, "one canonical locator retains every saved-path identity");
    const row = rows[0], match = /\((R\d+); original operation "([^"]+)";/.exec(row)!;
    assert.ok(match); assert.equal(match[2], read.op.opId); assert.ok(!ids.has(match[1])); ids.add(match[1]);
    assert.ok(compact.text.includes(`Output: not included in this request; see saved-read availability ${match[1]} below.`));
    assert.ok(row.includes(`requested target ${JSON.stringify(read.op.params.path)}`));
    assert.ok(row.includes(`saved-body sha256 ${sha256(read.body)}`)); assert.ok(row.includes("original identity matched; this request path_only"));
    assert.ok(row.includes(`saved ${Buffer.byteLength(read.body)} bytes, ${(read.body.match(/\n/g) ?? []).length} lines`));
    const reason = /provision reason (C\d+)/.exec(row)!;
    assert.ok(reason); const explanation = compact.text.split("\n").find(line => line.startsWith(`${reason[1]} = `))!;
    assert.equal(JSON.parse(explanation.slice(explanation.indexOf(" = ") + 3)),
      `the local estimate of this request exceeded the input limit declared for model ${limit.modelId} (1 tokens)`);
  }
  assert.equal(ids.size, saved.length, "op position one in two different calls remains two complete identities");
  const rangeRow = listing(compact.text, range.path)[0];
  assert.ok(rangeRow.includes('requested range {"startLine":100,"endLine":150}'));
  assert.match(compact.text, /parameters only; they do not establish actual returned source coverage/);
  for (const read of [first, range]) {
    const provided = f.inventory.entries.find(entry => entry.path === read.path)!;
    const actualRow = listing(f.final.requestText, read.path).at(-1)!;
    assert.ok(actualRow.includes(`this request ${provided.delivery}`), "a path-only control cannot overwrite the actual prepared delivery");
  }
  const ordinary = await f.compose({ plan: { purpose: "stage" }, offeredTools: ["read_file"], withheld: undefined, roundCap: 3, declaredLimit: limit });
  assert.ok(!ordinary.text.includes("Verified finishing-read locator consolidation"));
  assert.ok(!ordinary.text.includes("see saved-read availability R"));
  assert.ok(listing(ordinary.text, first.path).some(row => row.includes("; by path (")), "reader-enabled requests retain their original full locators");
  const repeated = await f.compose({ declaredLimit: limit, toolRounds: [f.provider.requests[0].callId, ...f.context.toolRounds] });
  assert.ok(listing(repeated.text, first.path).length >= 2);
  assert.ok(listing(repeated.text, first.path).every(row => !/\(R\d+; original operation /.test(row)), "duplicate saved paths cannot establish one unique canonical row");
  for (const variant of ["unknown-output-pin", "changed-output-pin", "missing-target", "foreign-target", "foreign-call", "conflicting-range", "missing-range", "duplicate-output-path", "failed-result"] as const)
    await t.test(variant, async () => {
      const read = ["conflicting-range", "missing-range", "duplicate-output-path"].includes(variant) ? range : first;
      const opPath = read.path.replace(/\.output\.txt$/, ".json"), original = await f.store.readBytes(opPath), op = JSON.parse(original.toString("utf8")) as ToolOpRecord;
      if (variant === "unknown-output-pin") { delete op.result!.outputBytes; delete op.result!.outputSha256; }
      if (variant === "changed-output-pin") op.result!.outputSha256 = "0".repeat(64);
      if (variant === "missing-target") delete op.params.path;
      if (variant === "foreign-target") op.params.path = "inherited/working/neutral-unrelated.txt";
      if (variant === "foreign-call") op.callId = "call-00000000-0000-4000-8000-000000000099";
      if (variant === "conflicting-range") op.params.startLine = 101;
      if (variant === "missing-range") delete op.params.endLine;
      if (variant === "duplicate-output-path") op.result!.outputPath = first.path;
      if (variant === "failed-result") { op.result!.outcome = "failed"; op.result!.summary = "Synthetic failure; no complete read asserted"; }
      try {
        await fs.writeFile(path.join(f.root, opPath), JSON.stringify(op));
        const changed = await atPaths(), targetPath = variant === "duplicate-output-path" ? first.path : read.path;
        const rows = listing(changed.text, targetPath);
        assert.ok(rows.some(row => row.includes("; by path (")), `${variant} keeps the original full locator`);
        assert.ok(rows.every(row => !/\(R\d+; original operation /.test(row)), `${variant} cannot omit an ambiguous or incomplete row`);
        const entry = changed.inventory.entries.find(entry => entry.path === targetPath)!;
        assert.equal(entry.delivery, "path_only"); assert.equal(entry.sha256, sha256(variant === "duplicate-output-path" ? first.body : read.body));
        if (variant === "unknown-output-pin") assert.ok(changed.text.includes("original identity unknown"));
        if (variant === "changed-output-pin") assert.ok(changed.text.includes("original identity changed"));
        if (variant === "failed-result") assert.ok(changed.text.includes("Synthetic failure; no complete read asserted"));
      } finally { await fs.writeFile(path.join(f.root, opPath), original); }
    });
  for (const [index, read] of saved.entries()) assert.deepEqual(await f.store.readBytes(read.path.replace(/\.output\.txt$/, ".json")),
    originalOps[index], "composition and reversible fixture mutations preserve original operation bytes");
  assert.equal(f.provider.requests.length, 3);
});

test("M266 real insufficient capacity and actual-rejection release have no protected minimum or fabricated bodies", async t => {
  const f = await linkedReview(t, "release_delta");
  const tiny = await f.compose({ declaredLimit: { modelId: "synthetic-m266-one-token", inputTokens: 1 } });
  assert.equal(tiny.limitWalk?.stillOver, true); assert.ok(tiny.limitWalk!.estimatedTokens > 1);
  for (const read of f.savedReads.values()) {
    assert.equal(tiny.inventory.entries.find(entry => entry.path === read.path)?.delivery, "path_only");
    assert.ok(!tiny.text.includes(read.body));
  }
  const refusal = { kind: "rejected_for_length" as const, callId: f.final.callId, httpStatus: 413 };
  assert.equal(await readRetentionReleaseWouldShrink(f.store, f.inventory.entries, "synthetic actual provider length rejection", refusal), true);
  const released = await f.compose({ plan: { ...f.context.plan, releaseReadRetention: true }, lastIncompletion: refusal, shrinkReason: "synthetic actual provider length rejection" });
  for (const read of f.savedReads.values()) {
    const entry = released.inventory.entries.find(entry => entry.path === read.path)!;
    assert.equal(entry.delivery, "path_only"); assert.equal(entry.sha256, sha256(read.body));
    assert.ok(!entry.note?.startsWith("bounded core review read result: ")); assert.ok(!released.text.includes(read.body));
  }
  for (const target of f.frameTargets) assert.equal(released.inventory.entries.find(entry => entry.path === target)?.delivery, "path_only");
  assert.match(released.text, /offers no tool that can read/); assert.equal(f.provider.requests.length, 3, "composition performs no new request or retry");
});

test("M266 joint preferences preserve inherited and saved-read identity guards and optional-summary fallback", async t => {
  // Preserve the original smaller neutral fixture and its matched 250k pressure
  // for identity controls; the larger bundle's positives are exercised above.
  const f = await linkedReview(t, "identity_ochre", "completed", false), inheritance = await f.store.readBytes(INHERITANCE_RECORD_PATH), manifest = await f.store.readBytes(MANIFEST_PATH);
  const opFiles = [...f.moduleTargets].map(target => f.savedReads.get(target)!.path.replace(/\.output\.txt$/, ".json"));
  const originalOps = await Promise.all(opFiles.map(file => f.store.readBytes(file)));
  const checkNotPromoted = async () => {
    const result = await f.compose();
    for (const target of f.moduleTargets) {
      const read = f.savedReads.get(target)!, entry = result.inventory.entries.find(entry => entry.path === read.path)!;
      assert.equal(entry.delivery, "path_only"); assert.ok(!entry.note?.startsWith("bounded core review read result: "));
      assert.equal(entry.sha256, sha256(read.body));
      assert.equal(result.inventory.entries.find(entry => entry.path === target && entry.role === "program_file")?.execution, undefined);
    }
  };
  for (const variant of ["registry-sha", "foreign-task", "foreign-op", "manifest-sha", "unknown-output-pin", "stale-output-pin"] as const) await t.test(variant, async () => {
    const inherited: InheritanceRecord = JSON.parse(inheritance.toString("utf8"));
    const exported = JSON.parse(manifest.toString("utf8")) as { files: { path: string; sha256: string }[] };
    for (const target of f.moduleTargets) {
      const file = inherited.registeredFiles!.find(file => file.path === target)!;
      if (variant === "registry-sha") file.sha256 = "0".repeat(64);
      if (variant === "foreign-task") file.registeredInTask = "lw-00000000-0000-4000-8000-000000000099";
      if (variant === "foreign-op") file.operation!.opId = `${file.operation!.callId}-op-99`;
      if (variant === "manifest-sha") exported.files.find(file => file.path === target)!.sha256 = "0".repeat(64);
    }
    try {
      await fs.writeFile(path.join(f.root, INHERITANCE_RECORD_PATH), JSON.stringify(inherited));
      await fs.writeFile(path.join(f.root, MANIFEST_PATH), JSON.stringify(exported));
      if (variant === "unknown-output-pin" || variant === "stale-output-pin") for (const [index, file] of opFiles.entries()) {
        const op = JSON.parse(originalOps[index].toString("utf8")) as ToolOpRecord;
        if (variant === "unknown-output-pin") { delete op.result!.outputSha256; delete op.result!.outputBytes; }
        else op.result!.outputSha256 = "0".repeat(64);
        await fs.writeFile(path.join(f.root, file), JSON.stringify(op));
      }
      await checkNotPromoted();
    } finally {
      await fs.writeFile(path.join(f.root, INHERITANCE_RECORD_PATH), inheritance); await fs.writeFile(path.join(f.root, MANIFEST_PATH), manifest);
      for (const [index, file] of opFiles.entries()) await fs.writeFile(path.join(f.root, file), originalOps[index]);
    }
  });
  const originalRecord = await f.store.readBytes(f.record.path);
  // Keep the original identity-control declaration; the complete valid receipt
  // pairs are independently required by the expanded 250k positives above.
  const receiptPressure = { declaredLimit: { modelId: "synthetic-m266-receipt-identity", inputTokens: 250_000 } };
  for (const variant of ["unavailable-export-still-on-disk", "foreign-receipt-owner", "foreign-receipt-call", "receipt-manifest-sha", "changed-available-record",
    "record-only-manifest-sha", "record-only-manifest-missing", "available-record-stale-reason"] as const) await t.test(variant, async () => {
    const inherited: InheritanceRecord = JSON.parse(inheritance.toString("utf8"));
    const exported = JSON.parse(manifest.toString("utf8")) as { files: { path: string; sha256: string }[] };
    const run = inherited.historicalExecutionEvidence!.runs.find(run => run.execId === f.historical.execId)!;
    if (variant === "unavailable-export-still-on-disk") for (const file of run.files.filter(file => [f.receipt.path, f.record.path].includes(file.path))) {
      file.available = false; file.reason = "Synthetic optional export not available; physical bytes do not establish availability";
    }
    if (variant === "foreign-receipt-owner") run.originTaskId = "lw-00000000-0000-4000-8000-000000000099";
    if (variant === "foreign-receipt-call") run.callId = "call-00000000-0000-4000-8000-000000000099";
    if (variant === "receipt-manifest-sha") for (const item of exported.files.filter(item => [f.receipt.path, f.record.path].includes(item.path))) item.sha256 = "0".repeat(64);
    if (variant === "record-only-manifest-sha") exported.files.find(item => item.path === f.record.path)!.sha256 = "0".repeat(64);
    if (variant === "record-only-manifest-missing") exported.files = exported.files.filter(item => item.path !== f.record.path);
    if (variant === "available-record-stale-reason") {
      const descriptor = run.files.find(file => file.path === f.record.path)!;
      assert.equal(descriptor.available, true); descriptor.reason = "Synthetic record changed after preview";
    }
    if (variant.startsWith("record-only") || variant === "available-record-stale-reason")
      assert.deepEqual(exported.files.find(item => item.path === f.receipt.path),
        (JSON.parse(manifest.toString("utf8")) as typeof exported).files.find(item => item.path === f.receipt.path), "the MD receipt's manifest pin remains independently valid");
    try {
      await fs.writeFile(path.join(f.root, INHERITANCE_RECORD_PATH), JSON.stringify(inherited));
      await fs.writeFile(path.join(f.root, MANIFEST_PATH), JSON.stringify(exported));
      if (variant === "changed-available-record") await fs.writeFile(path.join(f.root, f.record.path), Buffer.concat([originalRecord, Buffer.from(" \n")]));
      const result = await f.compose(receiptPressure);
      for (const target of [f.receipt.path, f.record.path]) {
        const read = f.savedReads.get(target)!, entry = result.inventory.entries.find(entry => entry.path === read.path)!;
        assert.equal(entry.delivery, "path_only", `${variant}: ${target}; ${entry.note ?? "no note"}; estimate ${result.limitWalk?.estimatedTokens}`);
        assert.ok(!entry.note?.startsWith("bounded core review read result: "));
        assert.equal(entry.sha256, sha256(read.body)); assert.equal(entry.execution, undefined);
      }
    } finally {
      await fs.writeFile(path.join(f.root, INHERITANCE_RECORD_PATH), inheritance); await fs.writeFile(path.join(f.root, MANIFEST_PATH), manifest);
      await fs.writeFile(path.join(f.root, f.record.path), originalRecord);
    }
  });
  const summaryFailure = await f.compose({ records: { summaryPath: null, unavailable: "synthetic optional summary failure" } });
  assert.match(summaryFailure.text, /synthetic optional summary failure/);
  assert.ok(!summaryFailure.inventory.entries.some(entry => entry.role === "records_summary" && entry.delivery === "provided"));
  assert.equal(f.provider.requests.length, 3);
});
