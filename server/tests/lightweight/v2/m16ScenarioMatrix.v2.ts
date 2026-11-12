// M16a exact-scenario mapping, not research and not an executed acceptance result merely by existing.
// v5's read-only scenario names are mapping sources only; nothing from its engine is imported.
// New chains use createTask + the actual LW engine/store and a scripted RAW author. No state,
// delivery, execution, retrieval, reading or scientific verdict is written by this fixture.
// The known failed execution uses FakePrograms' process seam, NOT a real interpreter; PythonTools
// itself writes the records, pipes, receipt and inventory. No Python, TeX, service or live API starts.
// Run chains only in an allocated offline window. A registry-only invocation does not run a chain.
// LW_M16_MATRIX_EVIDENCE, if set, must be a NEW absolute directory; original tasks survive failures too.
import "../../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { readUsage } from "../../../src/lightweight/budget.js";
import { callPaths, type InputInventory } from "../../../src/lightweight/calls.js";
import type { DeliveryRecord } from "../../../src/lightweight/commit.js";
import { LightweightEngine, type EngineOptions } from "../../../src/lightweight/engine.js";
import type { RunEvent } from "../../../src/lightweight/events.js";
import { syncLocalConclusion } from "../../../src/lightweight/localConclusion.js";
import { generateRecordsSummary } from "../../../src/lightweight/recordsSummary.js";
import { currentManuscriptOf } from "../../../src/lightweight/researchRecords.js";
import { LIGHTWEIGHT_STAGES, stageDirectory, stageIndex, type StageId } from "../../../src/lightweight/stages.js";
import { FileRunStore } from "../../../src/lightweight/store.js";
import type { ToolExecutor, ToolOperation, ToolResult } from "../../../src/lightweight/toolRounds.js";
import { CompositeTools } from "../../../src/lightweight/tools/composite.js";
import { executionPaths, type ExecutionRecord } from "../../../src/lightweight/tools/python.js";
import { SourceTools } from "../../../src/lightweight/tools/sources.js";
import { readFileRegistry } from "../../../src/lightweight/userFiles.js";
import { FakePrograms } from "../helpers/fakePrograms.js";
import { ScriptedProvider } from "../helpers/scriptedProvider.js";
import { atomFeed } from "../helpers/sourceFixtures.js";
import { structuredAnswer, toolBlock } from "../helpers/scriptedTools.js";
import { assertExecutionCorrespondence, assertInvariants, assertRequestRecords, beforeRemoval, exists, isPause, newTask, readDelivery, readJson, readJsonLines, readMeta, restart } from "../helpers/taskFixture.js";

const FIXTURE = "M16 EXACT-SCENARIO SYNTHETIC ENGINEERING FIXTURE - NOT RESEARCH";
const OLD_C1 = "ORIGINAL-C1: C1 holds for every unspecified synthetic input.";
const FAILED_SCRIPT = "working/m16-known-failure.py";
const FAILED_STDERR = "M16_PROCESS_SEAM_FAILURE: synthetic exit 1; no numerical result was produced.\n";
const HERE = fileURLToPath(new URL(".", import.meta.url));

interface Reference { file: string; name: string; scope: string }
interface Mapping { id: string; kind: "new_engine_case" | "existing_named_case"; expectation: string; references?: readonly Reference[] }
/** This index is a routing contract, NOT proof that any listed test has passed on the current tree. */
export const M16_SCENARIOS: readonly Mapping[] = [
  { id: "normal_25_stages", kind: "existing_named_case", expectation: "flow_complete, actual ordered 25/25; real Python/TeX has separate evidence", references: [
    { file: "constructedRun.test.ts", name: "constructed run: the scripted raw-text author (no tools) takes a task through 25 stages to flow_complete; goal, anchor, revision record and registry hold", scope: "actual createTask/engine 25-stage sequence, no tools" },
    { file: "v2/m16SyntheticWhole.v2.ts", name: "M16a synthetic whole: engine-generated 25/25 with real Python and XeLaTeX; six honesty cases remain visible, never locally judged", scope: "separate actual interpreter/compiler chain; do not import or rerun it here" },
  ] },
  ...["missing_data", "incomplete_derivation", "no_calculation", "execution_failed_known", "negative_review_scope", "current_stage_withdrawal"].map(id =>
    ({ id, kind: "new_engine_case" as const, expectation: "flow_complete; original fact/revision -> later request -> FR original-record pointers, no scientific gate" })),
  { id: "api_unknown_result", kind: "existing_named_case", expectation: "technical_pause(call_outcome_unknown); received bytes held, no resend; restart reconciliation", references: [
    { file: "transport.test.ts", name: "engine and transport: 500, a timeout, and a timeout while the answer is arriving are call_outcome_unknown; the call is never sent again; the text received is kept beside the call and listed with the pause (review of M3)", scope: "actual engine and injected transport, partial text + bounded unknown outcome" },
    { file: "injectionMatrixRecovery.test.ts", name: "injection matrix: restart recovery (sent call without answer, Auto on)", scope: "actual restart after send, original call identity + zero new provider sends" },
  ] },
  { id: "user_pause", kind: "existing_named_case", expectation: "waiting_user(user_paused); received answer saved, explicit resume required", references: [
    { file: "inFlight.test.ts", name: "pause during an in-flight call: the answer is saved as received, not committed, and no new call is made until resume", scope: "actual engine with controlled in-flight provider promise" },
    { file: "restart.test.ts", name: "FP-R02 restart turns Auto off; FP-P05 a manual wait is kept across the restart", scope: "actual restart/control persistence; not a fifth stopped state" },
  ] },
  { id: "user_stop", kind: "existing_named_case", expectation: "waiting_user(user_stopped); late answer kept, resume does not resend", references: [
    { file: "inFlight.test.ts", name: "a stopped call that answers after the operation ended is saved as received and committed at resume without a new call", scope: "actual engine stop + delayed reply; known answer never discarded or resent" },
    { file: "toolRounds.test.ts", name: "between tools: a stop aborts the running operation, which is returned as interrupted; the next one does not run until resume", scope: "actual engine tool sequencing/control, scripted operation seam, not real PID proof" },
  ] },
  { id: "pdf_compile_failed", kind: "existing_named_case", expectation: "flow_complete 25/25; failed PDFs/log/source facts separately visible", references: [
    { file: "render.pdfQueue.test.ts", name: "FP-D07 adverse delivery renders and compile failure is reported: with the reading versions of stage 19 and the Final Report and every manuscript PDF failing to compile, the flow completes all the same (flow_complete, 25 deliveries, no pause) and each failed PDF is reported with its error and log, in the view and in pdfInventory (M13a B3, design V5; the local conclusion that lists them is part D's)", scope: "actual engine-generated template + final engine deliveries, compiler seam; no real failed XeLaTeX claim" },
  ] },
  { id: "budget_writing_reserve", kind: "new_engine_case", expectation: "optional tools withdrawn but all 25 deliveries including writing/reviews complete" },
  { id: "budget_exhausted", kind: "new_engine_case", expectation: "technical_pause(hard_budget) before Manuscript Draft; no invented manuscript/FR" },
  { id: "truncated_response_continued", kind: "new_engine_case", expectation: "Manuscript Draft's two raw segments/splice then actual 25/25; both calls charged" },
  { id: "truncated_response_unresolved", kind: "existing_named_case", expectation: "technical_pause(incomplete_after_wrapup); finite segments retained, no delivery", references: [
    { file: "truncation.test.ts", name: "the chain: two continuations, one wrap-up without tools, two continuations of it, then incomplete_after_wrapup; nothing counts as a round", scope: "actual engine bounded truncation/one-wrapup chain at the first stage; not a full-chain completion claim" },
    { file: "truncation.test.ts", name: "a truncated wrap-up request (rounds used up) gets its continuations and then pauses; no second wrap-up is sent", scope: "actual finite wrapup path, three charged provider calls" },
  ] },
  { id: "file_write_failed", kind: "new_engine_case", expectation: "ES body write ENOSPC -> storage_io -> restart retry reuses original received answer" },
];

test("M16 scenario registry: 16 unique names, actual named sources exist; this is mapping validation only", async () => {
  assert.equal(M16_SCENARIOS.length, 16);
  assert.equal(new Set(M16_SCENARIOS.map(item => item.id)).size, 16);
  assert.equal(M16_SCENARIOS.filter(item => item.kind === "new_engine_case").length, 10);
  for (const item of M16_SCENARIOS) for (const reference of item.references ?? []) {
    const source = await fs.readFile(path.resolve(HERE, "..", reference.file), "utf8");
    assert.ok(source.includes(JSON.stringify(reference.name)), `${item.id}: the exact named test is in ${reference.file}`);
    assert.ok(reference.scope.length > 0);
  }
});

interface ScientificCase { id: string; at: StageId; limitation: string }
const SCIENTIFIC: readonly ScientificCase[] = [
  { id: "missing_data", at: "data_auto_acquisition", limitation: "MISSING-DATA: the completed bounded search returned no data; the empirical claim is now an untested hypothesis, not a validated result." },
  { id: "incomplete_derivation", at: "derivation_review", limitation: "INCOMPLETE-DERIVATION: assumption A was not proved; C1 is retained only conditional on A, with that gap still open." },
  { id: "no_calculation", at: "calculation_need_check", limitation: "NO-CALCULATION: numerical computation is unnecessary within this narrowed theoretical scope; prior numerical claims are withdrawn; no program was executed or numerical validation obtained." },
  { id: "execution_failed_known", at: "program_execution", limitation: "KNOWN-EXECUTION-FAILURE: the synthetic process seam exited with code 1; no numerical result was obtained; failed computation is not an established scientific negative result." },
  { id: "negative_review_scope", at: "manuscript_review", limitation: "NEGATIVE-REVIEW-SCOPE: journal-level support is absent; narrow title, abstract and conclusion to an exploratory conditional synthetic report, and retain its limitations." },
  { id: "current_stage_withdrawal", at: "evidence_synthesis", limitation: "CURRENT-STAGE-WITHDRAWAL: C1 is withdrawn and is not an effective conclusion; only local conditional C2 is retained, without real validation." },
];
const DEFAULT_CASE: ScientificCase = { id: "technical", at: "reference_intake", limitation: "Synthetic technical fixture only; no scientific result or publication claim." };
const CALCULATION_STAGES: readonly StageId[] = ["calculation_need_check", "programming_plan", "program_data_preparation", "program_execution", "computation_review"];

class ObservedTools implements ToolExecutor {
  readonly observations: { operation: ToolOperation; result: ToolResult }[] = [];
  readonly tools: CompositeTools["tools"];
  constructor(private readonly delegate: CompositeTools) { this.tools = delegate.tools; }
  async execute(operation: ToolOperation): Promise<ToolResult> {
    const result = await this.delegate.execute(operation);
    this.observations.push({ operation, result }); return result;
  }
  reconcile(operation: ToolOperation) { return this.delegate.reconcile(operation); }
  settleRecords(root: string) { return this.delegate.settleRecords(root); }
  capabilityNotes(root: string) { return this.delegate.capabilityNotes(root); }
  heldExecutionRecords(root: string) { return this.delegate.heldExecutionRecords(root); }
}

const active = (item: ScientificCase, stage: StageId) => stageIndex(stage) >= stageIndex(item.at);
function manuscript(item: ScientificCase, stage: StageId): string {
  const narrowed = active(item, stage);
  const title = item.id === "negative_review_scope" && !narrowed ? "General claims for every synthetic input" : "Exploratory conditional synthetic report";
  const version = stage === "journal_fit_review" ? "JFR-CURRENT-NARROW-MANUSCRIPT" : stage === "manuscript_review" ? "MR-CURRENT-NARROW-MANUSCRIPT" : "MD-ORIGINAL-MANUSCRIPT";
  const scope = narrowed ? item.limitation : "DRAFT-BROAD-SCOPE: universal synthetic claims are proposed here for later review, not established by this test.";
  return `# ${title}\n\n${FIXTURE}\n${version}\n\n## Abstract\n${scope}\n\n## Methods\nSynthetic scripted author; no research validity inferred.\n\n## Results\n${scope}\n\n## Limitations\n${scope}\n\n## Conclusion\n${scope}\n\n## References\nNo external scientific reference asserted by this fixture.\n`;
}
function answer(item: ScientificCase, stage: StageId): string {
  const limitation = active(item, stage) ? item.limitation : "The synthetic issue has not yet been introduced.";
  const withdrawal = item.id === "current_stage_withdrawal";
  const original = withdrawal && stage === "research_target_contract" ? `${OLD_C1}\n` : "";
  const amendment = withdrawal && stage === item.at ? `Historic original quotation (not a current conclusion): ${OLD_C1}\n${item.limitation}\n` : `${limitation}\n`;
  const note = `${FIXTURE}\nScenario ${item.id}; research note after ${stage}.\n${limitation}\n`
    + (withdrawal && stageIndex(stage) < stageIndex(item.at) && stageIndex(stage) >= stageIndex("research_target_contract") ? `${OLD_C1}\n` : "");
  const body = stage === "manuscript_draft" ? manuscript(item, stage)
    : `${FIXTURE}\n\n# ${stage}\n${original}${limitation}\n`
      + (item.id === "no_calculation" && CALCULATION_STAGES.includes(stage) ? "This programming/calculation stage is individually N/A; no program, run, figure, fake log or numerical success is supplied.\n" : "")
      + (item.id === "negative_review_scope" && stage === "journal_fit_review" ? "JFR-ADVERSE: further narrowing is performed in this stage; no earlier stage is rerun.\n" : "");
  const files = item.id === "negative_review_scope" && ["manuscript_draft", "manuscript_review", "journal_fit_review"].includes(stage)
    ? [{ name: "manuscript.md", content: manuscript(item, stage), manuscript: true }] : undefined;
  return structuredAnswer({ body, note, issues: [amendment], files });
}

let evidenceDirectory: Promise<string | null> | undefined;
async function evidenceRoot(): Promise<string | null> {
  evidenceDirectory ??= (async () => {
    const configured = process.env.LW_M16_MATRIX_EVIDENCE;
    if (!configured) return null;
    assert.ok(path.isAbsolute(configured), "LW_M16_MATRIX_EVIDENCE must be an absolute NEW directory");
    await fs.mkdir(configured); // EEXIST is deliberate: never overwrite evidence, including a previous failed attempt.
    return configured;
  })();
  return evidenceDirectory;
}
async function fixture(t: TestContext, id: string, item: ScientificCase = DEFAULT_CASE, options: EngineOptions = {}) {
  const destination = await evidenceRoot();
  const { root } = await newTask(t, { researchNote: `${FIXTURE}\nInitial scenario ${id}.\n` });
  const startedAt = new Date().toISOString();
  let result: unknown = { outcome: "test_not_completed", startedAt };
  beforeRemoval(root, async () => {
    if (!destination) return;
    const kept = path.join(destination, `${id}-${path.basename(root)}`);
    await fs.cp(root, kept, { recursive: true, force: false, errorOnExist: true });
    await fs.writeFile(path.join(destination, `${id}.result.json`), JSON.stringify({ fixture: FIXTURE, id, taskId: path.basename(root), taskDirectory: path.basename(kept), ...result as object }, null, 2) + "\n", { flag: "wx" });
  });
  let fetches = 0;
  const empty = atomFeed([], 0);
  const sources = new SourceTools({ cacheRoot: null, retryDelaysMs: [], fetch: (async input => {
    fetches++;
    assert.match(String(input), /^https:\/\/export\.arxiv\.org\/api\/query\?/);
    return new Response(empty, { status: 200, headers: { "content-type": "application/atom+xml" } });
  }) as typeof fetch });
  const programs = new FakePrograms();
  programs.script = () => ({ stdout: "Synthetic process seam, NOT a real Python run.\n", stderr: FAILED_STDERR, exit: 1 });
  const tools = new ObservedTools(new CompositeTools([sources, programs.tools()]));
  beforeRemoval(root, async () => { assert.deepEqual(programs.running, [], "no fake process remains"); });
  const rounds = new Map<StageId, number>();
  const provider = new ScriptedProvider(async request => {
    const number = (rounds.get(request.stageId) ?? 0) + 1; rounds.set(request.stageId, number);
    if (item.id === "missing_data" && request.stageId === item.at && number === 1)
      return { text: toolBlock([{ tool: "search", provider: "arxiv", query: "all:m16_synthetic_missing_data", maxResults: 3 }]), finishReason: "stop", usage: { inputTokens: 1, outputTokens: 1 } };
    if (item.id === "execution_failed_known" && request.stageId === "programming_plan" && number === 1)
      return { text: toolBlock([{ tool: "write_file", path: FAILED_SCRIPT, content: "# Synthetic process-seam fixture, not research.\nraise RuntimeError('synthetic failure')\n" }]), finishReason: "stop", usage: { inputTokens: 1, outputTokens: 1 } };
    if (item.id === "execution_failed_known" && request.stageId === item.at && number === 1)
      return { text: toolBlock([{ tool: "python", entrypoint: FAILED_SCRIPT }]), finishReason: "stop", usage: { inputTokens: 1, outputTokens: 1 } };
    return { text: answer(item, request.stageId), finishReason: "stop", usage: { inputTokens: 1, outputTokens: 1 } };
  });
  const engine = await LightweightEngine.open(root, { provider, tools, recordsSummary: generateRecordsSummary, ...options });
  const store = new FileRunStore(root);
  return { root, engine, provider, store, tools, programs, empty, fetches: () => fetches,
    complete: (facts: object) => { result = { outcome: "assertions_passed", startedAt, endedAt: new Date().toISOString(), ...facts }; } };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;

async function deliverThrough(f: Fixture, last: StageId = "final_report", first = 0): Promise<DeliveryRecord[]> {
  const records: DeliveryRecord[] = [];
  for (const stage of LIGHTWEIGHT_STAGES.slice(first, stageIndex(last) + 1)) {
    const result = await f.engine.advance();
    assert.equal(result.rejection, undefined, stage.id);
    assert.notEqual(result.view.machine.kind, "technical_pause", `${stage.id}: ${JSON.stringify(result.view.machine)}`);
    assert.ok(result.view.position?.delivered.includes(stage.id), `${stage.id}: actual engine delivery`);
    const record = await readDelivery(f.root, stage.id);
    assert.equal(record.incomplete, false, stage.id); records.push(record);
    if ((stageIndex(stage.id) + 1) % 5 === 0 || stage.id === last)
      process.stderr.write(`[M16 exact] ${path.basename(f.root)} actual delivery ${stageIndex(stage.id) + 1}/25; calls ${f.provider.count}\n`);
  }
  return records;
}
async function summaries(f: Fixture, stage: StageId): Promise<string[]> {
  return Promise.all(f.provider.requests.filter(request => request.stageId === stage).map(async request => {
    const input = await readJson<InputInventory>(f.root, callPaths(request.callId).inputs);
    const entry = input.entries.find(value => value.role === "records_summary");
    assert.ok(entry && entry.level === 2 && entry.delivery === "provided", `${stage}: real level-two summary inventory`);
    const original = await f.store.readText(entry.path);
    assert.ok(request.requestText.includes(original.trimEnd()), `${stage}: exact stored summary was supplied`); return original;
  }));
}
async function assertComplete(f: Fixture, allowedPause = false): Promise<string> {
  const view = await f.engine.getState();
  assert.deepEqual(view.machine, { kind: "flow_complete" });
  assert.deepEqual(view.position?.delivered, LIGHTWEIGHT_STAGES.map(stage => stage.id));
  await assertInvariants(f.root); await assertRequestRecords(f.root, f.provider.requests);
  const events = await readJsonLines<RunEvent>(f.root, "run/events.jsonl");
  assert.deepEqual(events.filter(event => event.kind === "rejection" || event.kind === "local_defect"), [], "no local scientific acceptance gate");
  assert.deepEqual(events.filter(event => event.class === "format_or_representation"), [], "no format/representation rejection");
  if (!allowedPause) assert.deepEqual(events.filter(event => event.kind === "technical_pause"), []);
  const sent = f.provider.count;
  const local = await syncLocalConclusion(f.root, { now: new Date().toISOString(), trigger: "direct" });
  assert.equal(local.kind, "written"); assert.ok("path" in local);
  assert.equal(f.provider.count, sent, "FR local facts add no author call");
  return f.store.readText(local.path);
}
async function assertOriginalPointer(f: Fixture, local: string, stage: StageId, original: string): Promise<void> {
  const record = await readDelivery(f.root, stage);
  assert.ok(local.includes(record.bodyPath), `${stage}: FR points to actual body`);
  assert.ok((await f.store.readText(record.bodyPath)).includes(original), `${stage}: original literal remains on disk`);
  const revision = record.issuesAndRevisions.path;
  assert.ok(revision && local.includes(revision), `${stage}: FR points to actual original revision`);
  assert.ok((await f.store.readText(revision)).includes(original));
  for (const callId of record.callIds) {
    assert.ok(f.provider.requests.some(request => request.callId === callId && request.stageId === stage));
    assert.equal((await readJson<InputInventory>(f.root, callPaths(callId).inputs)).callId, callId);
  }
}

for (const item of SCIENTIFIC) test(`M16 exact ${item.id}: actual 25/25, current original -> subsequent review -> FR, no scientific gate`, { timeout: 120_000 }, async t => {
  const f = await fixture(t, item.id, item);
  let upstream: Buffer | null = null;
  for (const stage of LIGHTWEIGHT_STAGES) {
    const [record] = await deliverThrough(f, stage.id, stageIndex(stage.id));
    assert.equal(await f.store.readText(record.rawAnswerPaths.at(-1)!), answer(item, stage.id), `${stage.id}: received raw answer unchanged`);
    if (item.id === "current_stage_withdrawal" && stage.id === "research_target_contract")
      upstream = await f.store.readBytes(record.bodyPath);
  }
  const local = await assertComplete(f);
  const nextStage = LIGHTWEIGHT_STAGES[stageIndex(item.at) + 1].id;
  for (const stage of [...new Set<StageId>([nextStage, "manuscript_review", "journal_fit_review", "final_report"])].filter(target => stageIndex(target) > stageIndex(item.at))) {
    const requests = f.provider.requests.filter(request => request.stageId === stage);
    assert.ok(requests.length > 0);
    for (const request of requests) {
      assert.ok(request.requestText.includes(item.limitation), `${stage}: original limitation/revision literally supplied`);
      const input = await readJson<InputInventory>(f.root, callPaths(request.callId).inputs);
      assert.ok(input.entries.some(entry => entry.level === 1 && entry.delivery === "provided" && /research|revision/.test(entry.role)), `${stage}: real level-one note/revisions, not invented author context`);
    }
  }
  await assertOriginalPointer(f, local, item.at, item.limitation);
  assert.ok((await f.store.readText((await readDelivery(f.root, "final_report")).bodyPath)).includes(item.limitation));
  for (const stage of ["manuscript_review", "journal_fit_review", "final_report"] as const) await summaries(f, stage);
  if (item.id === "missing_data") {
    const search = f.tools.observations.find(value => value.operation.tool === "search");
    assert.ok(search && search.result.outcome === "completed"); assert.equal(f.fetches(), 1);
    assert.match(search.result.summary, /returned 0 records/);
    const receipt = search.result.files!.find(file => file.endsWith("http.json")); assert.ok(receipt);
    const http = await f.store.readJson<{ transport: string; liveRetrievalPerformed: boolean; attempts: { httpStatus: number; bodyPath: string }[] }>(receipt);
    assert.deepEqual([http.transport, http.liveRetrievalPerformed, http.attempts[0].httpStatus], ["injected_test", false, 200]);
    assert.equal(await f.store.readText(http.attempts[0].bodyPath), f.empty, "successful empty source bytes are real recorded tool input");
    assert.ok(f.provider.requests.filter(request => request.stageId === item.at).at(-1)!.requestText.includes(search.result.summary));
    const files = await readFileRegistry(f.store);
    assert.ok(files.every(file => file.operation?.tool === "search"), "only metadata search inventory; no fabricated empirical data");
    for (const stage of ["manuscript_review", "journal_fit_review", "final_report"] as const)
      for (const summary of await summaries(f, stage)) assert.ok(summary.includes(search.operation.opId));
    assert.ok(files.some(file => local.includes(file.path)), "FR lists the actual saved search metadata; its tool record locates the HTTP receipt");
  } else if (item.id === "no_calculation") {
    for (const stage of CALCULATION_STAGES) {
      const delivery = await readDelivery(f.root, stage);
      assert.ok((await f.store.readText(delivery.bodyPath)).includes("individually N/A"));
      assert.deepEqual(delivery.files, []);
      await assertOriginalPointer(f, local, stage, item.limitation);
    }
    assert.equal(f.tools.observations.length, 0); assert.equal(f.programs.spawnCount, 0);
    assert.equal(await exists(f.root, "run/executions"), false);
    assert.deepEqual(await readFileRegistry(f.store), []);
    assert.match(local, /### B\.4 Execution records\s+0 execution records/);
  } else if (item.id === "execution_failed_known") {
    const operation = f.tools.observations.find(value => value.operation.tool === "python"); assert.ok(operation);
    assert.equal(operation.result.outcome, "failed"); assert.equal(f.programs.spawnCount, 1);
    const execution = await f.store.readJson<ExecutionRecord>(executionPaths(operation.operation.opId).record);
    assert.deepEqual([execution.status, execution.exitCode, execution.operation.stageId], ["failed", 1, "program_execution"]);
    assert.equal(execution.produced.length, 0);
    assert.equal(await f.store.readText(execution.stderr.path), FAILED_STDERR);
    assert.ok(execution.receipt && await exists(f.root, execution.receipt));
    assert.match(local, /### B\.4 Execution records\s+1 execution record in run\/executions\//, "FR's actual execution directory leads to its record and receipt; it does not invent a per-run FR row");
    assert.ok(f.provider.requests.filter(request => request.stageId === item.at).at(-1)!.requestText.includes(FAILED_STDERR.trimEnd()));
    for (const stage of ["computation_review", "manuscript_review", "journal_fit_review", "final_report"] as const)
      for (const summary of await summaries(f, stage)) assert.ok(summary.includes(executionPaths(execution.execId).record) && summary.includes("failed"));
    assert.ok(!(await readFileRegistry(f.store)).some(file => file.origin === "program_output"));
    await assertExecutionCorrespondence(f.root);
  } else if (item.id === "negative_review_scope") {
    for (const [from, to] of [["manuscript_draft", "manuscript_review"], ["manuscript_review", "journal_fit_review"], ["journal_fit_review", "final_report"]] as const) {
      const delivery = await readDelivery(f.root, from);
      assert.ok(delivery.manuscriptFiles); assert.equal(delivery.manuscriptFiles.length, 1);
      const file = delivery.manuscriptFiles[0], text = await f.store.readText(file);
      assert.equal(text, manuscript(item, from));
      const request = f.provider.requests.find(value => value.stageId === to)!;
      const input = await readJson<InputInventory>(f.root, callPaths(request.callId).inputs);
      assert.ok(input.entries.some(entry => entry.path === file && entry.level === 2 && entry.delivery === "provided"));
      assert.ok(request.requestText.includes(text.trimEnd()), `${to}: exact current complete manuscript, not only a claimed revision`);
      assert.ok(local.includes(file));
    }
    const current = await currentManuscriptOf(f.store, LIGHTWEIGHT_STAGES.map(stage => stage.id), []);
    assert.ok(current.kind === "determined" && current.stageId === "journal_fit_review");
    assert.equal(f.provider.count, 25, "adverse reviews revise at their current stages, no redo/model repair");
  } else if (item.id === "current_stage_withdrawal") {
    assert.ok(upstream);
    const old = await readDelivery(f.root, "research_target_contract");
    assert.deepEqual(await f.store.readBytes(old.bodyPath), upstream, "upstream original bytes were not rewritten after ES withdrawal");
    assert.ok(upstream.toString("utf8").includes(OLD_C1));
    const es = await readDelivery(f.root, "evidence_synthesis");
    const amendment = await f.store.readText(es.issuesAndRevisions.path!);
    assert.ok(amendment.includes(OLD_C1) && amendment.includes(item.limitation));
    const request = f.provider.requests.find(value => value.stageId === "manuscript_draft")!;
    assert.ok(request.requestText.includes(amendment.trimEnd()));
    for (const stage of ["manuscript_draft", "final_report"] as const) {
      const body = await f.store.readText((await readDelivery(f.root, stage)).bodyPath);
      assert.ok(body.includes(item.limitation)); assert.ok(!body.includes(OLD_C1), "historic universal C1 does not return as the current draft conclusion");
    }
    assert.ok(local.includes(old.bodyPath));
  }
  const expected = item.id === "missing_data" ? 26 : item.id === "execution_failed_known" ? 27 : 25;
  assert.equal(f.provider.count, expected); assert.equal((await readUsage(f.store)).calls.sent, expected);
  f.complete({ stages: 25, calls: expected, realPython: false, realXeLaTeX: false, sourceTransport: "injected_test", process: item.id === "execution_failed_known" ? "FakePrograms process seam; executor-authored records" : "not_requested" });
});

test("M16 exact budget_writing_reserve: optional tools withdrawn but every actual writing/review delivery completes", { timeout: 120_000 }, async t => {
  const f = await fixture(t, "budget_writing_reserve");
  assert.equal((await f.engine.setRunSettings({ requestLimit: 25, writingReserveRequests: 24 })).rejection, undefined);
  await deliverThrough(f); await assertComplete(f);
  const request = f.provider.requests.find(value => value.stageId === "evidence_synthesis")!;
  const meta = await readMeta(f.root, request.callId), input = await readJson<InputInventory>(f.root, callPaths(request.callId).inputs);
  assert.equal(meta.wrapUp, "budget_reserve"); assert.deepEqual(meta.offeredTools, []);
  assert.ok(meta.wrapUpDetail && request.requestText.includes(meta.wrapUpDetail));
  assert.equal(input.budget?.reserveDetail, meta.wrapUpDetail);
  assert.equal(f.provider.count, 25); assert.equal(f.tools.observations.length, 0);
  const usage = await readUsage(f.store);
  assert.deepEqual([usage.calls.sent, usage.tokens.callsWithUsage, usage.tokens.input, usage.tokens.output], [25, 25, 25, 25]);
  f.complete({ stages: 25, calls: 25, optionalToolsOffAt: "evidence_synthesis", spendingNotReset: true });
});

test("M16 exact budget_exhausted: actual prefix reaches MD hard_budget, no manuscript or Final Report is fabricated", { timeout: 120_000 }, async t => {
  const f = await fixture(t, "budget_exhausted");
  const allowed = stageIndex("manuscript_draft");
  assert.equal((await f.engine.setRunSettings({ requestLimit: allowed, writingReserveRequests: 0 })).rejection, undefined);
  await deliverThrough(f, LIGHTWEIGHT_STAGES[allowed - 1].id);
  const paused = await f.engine.advance();
  assert.ok(isPause(paused.view, "hard_budget")); assert.equal(paused.view.position?.stageId, "manuscript_draft");
  assert.equal(f.provider.count, allowed); assert.equal((await readUsage(f.store)).calls.sent, allowed);
  for (const stage of ["manuscript_draft", "final_report"] as const) {
    assert.equal(await exists(f.root, `${stageDirectory(stage)}/body.md`), false);
    assert.equal(await exists(f.root, `${stageDirectory(stage)}/delivery.json`), false);
  }
  assert.deepEqual(await currentManuscriptOf(f.store, paused.view.position!.delivered, []), { kind: "none", inheritedStage: null });
  await assertInvariants(f.root); await assertRequestRecords(f.root, f.provider.requests);
  f.complete({ boundary: "technical_pause(hard_budget)", currentStage: "manuscript_draft", stages: allowed, calls: allowed });
});

test("M16 exact truncated_response_continued: MD two raw originals/splice, later reviews only after delivery, then actual 25/25", { timeout: 120_000 }, async t => {
  const f = await fixture(t, "truncated_response_continued");
  const full = answer(DEFAULT_CASE, "manuscript_draft"), cut = full.indexOf("## Limitations") + 8;
  let segments = 0;
  f.provider.script = async request => {
    if (request.stageId === "manuscript_draft") {
      segments++;
      if (segments === 2) assert.ok(request.requestText.includes(full.slice(0, cut)), "the continuation receives the first exact raw segment");
      return { text: segments === 1 ? full.slice(0, cut) : full.slice(cut), finishReason: segments === 1 ? "length" : "stop", usage: { inputTokens: 1, outputTokens: 1 } };
    }
    if (request.stageId === "manuscript_review") assert.equal(await exists(f.root, `${stageDirectory("manuscript_draft")}/delivery.json`), true);
    return { text: answer(DEFAULT_CASE, request.stageId), finishReason: "stop", usage: { inputTokens: 1, outputTokens: 1 } };
  };
  await deliverThrough(f); const local = await assertComplete(f);
  const delivery = await readDelivery(f.root, "manuscript_draft");
  assert.equal(delivery.rawAnswerPaths.length, 2); assert.equal(delivery.callIds.length, 2);
  assert.deepEqual(await Promise.all(delivery.rawAnswerPaths.map(file => f.store.readText(file))), [full.slice(0, cut), full.slice(cut)]);
  assert.equal(await f.store.readText(delivery.splicedAnswerPath!), full);
  assert.ok(delivery.localNotes.some(note => note.checkId === "continuation-splice"));
  assert.ok(local.includes(delivery.bodyPath)); assert.equal(f.provider.count, 26);
  assert.equal((await readUsage(f.store)).calls.sent, 26, "both actual segments remain charged");
  f.complete({ stages: 25, calls: 26, rawSegments: delivery.rawAnswerPaths, splicedAnswer: delivery.splicedAnswerPath });
});

test("M16 exact file_write_failed: actual ES body ENOSPC, restart retry uses held original answer with no resend", { timeout: 120_000 }, async t => {
  let injected = false;
  const f = await fixture(t, "file_write_failed", DEFAULT_CASE, { store: { beforeWrite: relative => {
    if (!injected && relative === `${stageDirectory("evidence_synthesis")}/body.md`) {
      injected = true; throw Object.assign(new Error("M16 synthetic disk full before ES body write"), { code: "ENOSPC" });
    }
  } } });
  await deliverThrough(f, "computation_review");
  const failed = await f.engine.advance(); assert.ok(injected && isPause(failed.view, "storage_io"));
  assert.equal(failed.view.position?.stageId, "evidence_synthesis");
  assert.equal(await exists(f.root, `${stageDirectory("evidence_synthesis")}/delivery.json`), false);
  const count = f.provider.count, originalCall = f.provider.requests.at(-1)!.callId;
  const received = await f.store.readText(callPaths(originalCall).answer);
  assert.equal(received, answer(DEFAULT_CASE, "evidence_synthesis"));
  assert.equal((await readMeta(f.root, originalCall)).status, "received");
  f.engine = await restart(f.root, { provider: f.provider, tools: f.tools, recordsSummary: generateRecordsSummary });
  const recovered = await f.engine.executeExit("retry");
  assert.equal(recovered.rejection, undefined); assert.ok(recovered.view.position?.delivered.includes("evidence_synthesis"));
  assert.equal(f.provider.count, count, "no second model call for the received ES answer");
  const delivery = await readDelivery(f.root, "evidence_synthesis");
  assert.deepEqual(delivery.callIds, [originalCall]); assert.equal(await f.store.readText(delivery.rawAnswerPaths[0]), received);
  await deliverThrough(f, "final_report", stageIndex("manuscript_draft")); await assertComplete(f, true);
  const pauses = (await readJsonLines<RunEvent>(f.root, "run/events.jsonl")).flatMap(event => event.kind === "technical_pause" ? [event.cause] : []);
  assert.deepEqual(pauses, ["storage_io"]); assert.equal(f.provider.count, 25); assert.equal((await readUsage(f.store)).calls.sent, 25);
  f.complete({ stages: 25, calls: 25, injected: "ENOSPC before ES body", recoveredCallId: originalCall, resent: false });
});
