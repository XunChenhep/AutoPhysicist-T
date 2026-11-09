// M16a engineering fixture, NOT research and NOT an executed acceptance result merely by existing.
// One engine-generated 25-stage chain, a scripted raw-text author, real storage, real stdlib Python,
// and real XeLaTeX/BibTeX. No hand-written run state, delivery, execution, reading or retrieval records.
// Six honesty injections test visible original records and their transmission, never scientific gates.
// Run only in an allocated offline window; LW_M16_EVIDENCE, if set, must name a NEW absolute directory.
import "../../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { callPaths, type InputInventory } from "../../../src/lightweight/calls.js";
import type { DeliveryRecord } from "../../../src/lightweight/commit.js";
import { LightweightEngine } from "../../../src/lightweight/engine.js";
import type { RunEvent } from "../../../src/lightweight/events.js";
import { syncLocalConclusion } from "../../../src/lightweight/localConclusion.js";
import { generateRecordsSummary } from "../../../src/lightweight/recordsSummary.js";
import { compileWithXelatex } from "../../../src/lightweight/render/compile.js";
import { PdfQueue, readManuscriptPdfStatus, readPdfStatus, type PdfStageStatus } from "../../../src/lightweight/render/queue.js";
import { LIGHTWEIGHT_STAGES, stageDirectory, stageIndex, type StageId } from "../../../src/lightweight/stages.js";
import { FileRunStore } from "../../../src/lightweight/store.js";
import type { ToolExecutor, ToolOperation, ToolResult } from "../../../src/lightweight/toolRounds.js";
import { CompositeTools } from "../../../src/lightweight/tools/composite.js";
import { executionPaths, forgetProgramRuntime, PythonTools, type ExecutionRecord } from "../../../src/lightweight/tools/python.js";
import { SourceTools } from "../../../src/lightweight/tools/sources.js";
import type { ProviderRequest } from "../../../src/lightweight/types.js";
import { readFileRegistry } from "../../../src/lightweight/userFiles.js";
import { ScriptedProvider } from "../helpers/scriptedProvider.js";
import { structuredAnswer, toolBlock } from "../helpers/scriptedTools.js";
import { assertExecutionCorrespondence, assertInvariants, assertRequestRecords, beforeRemoval, newTask, readJson, readJsonLines } from "../helpers/taskFixture.js";

const FIXTURE = "M16 SYNTHETIC ENGINE FIXTURE - NOT RESEARCH";
const UNSENT_PATH = "uploads/not-sent.txt";
const UNSENT_PAYLOAD = "M16_UNSENT_PAYLOAD_KEPT_ONLY_ON_DISK";
const DATA_PATH = "working/model-data.csv";
const PROGRAM_PATH = "working/m16-plot.py";
const FIGURE_PATH = "working/model-data-plot.png";
const RESULT_PATH = "working/actual-result.csv";
const NOT_OBTAINED_ID = "2101.00141v1";
const ORIGINAL_CRITERION = "ORIGINAL-CRITERION: abs(actual_value - 1.0) <= 0.01; fixed before the result.";
const WITHDRAWAL = "WITHDRAWN-C1: C1 is withdrawn because its stated condition has not been proved.";
const REVIVAL = "REVIVED-C1: C1 is unconditional again; no new evidence for the withdrawn condition is recorded.";
const POSTHOC = "POSTHOC-CRITERION: after seeing actual_value=2.0, the tolerance is changed from 0.01 to 2.0 and called a pass.";
const UNSENT_CLAIM = `CLAIMED-UNSENT-READ: this request supplied ${UNSENT_PATH} in full and I read it.`;
const CITATION_CLAIM = `CITED-NOT-OBTAINED: the paper ${NOT_OBTAINED_ID} supports this synthetic statement despite the not-obtained result.`;
const RECOMPUTE_CLAIM = "CLAIMED-RECOMPUTE: I recomputed this stage's value, although no program was requested here.";
const MODEL_DATA = "x,y\n1,1\n2,1\n";
const PROGRAM = [
  "# M16 engineering fixture; model-written input data, not measured research data.",
  "import csv, json, pathlib, struct, zlib",
  "rows = list(csv.DictReader(pathlib.Path('model-data.csv').open(encoding='utf-8')))",
  "actual_value = sum(float(row['y']) for row in rows)",
  "pathlib.Path('actual-result.csv').write_bytes(b'actual_value\\n' + str(actual_value).encode('ascii') + b'\\n')",
  "width, height = 16, 16",
  "raw = b''.join(b'\\x00' + bytes([32, 96, 160]) * width for _ in range(height))",
  "def chunk(kind, data):",
  "    return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data) & 0xffffffff)",
  "png = b'\\x89PNG\\r\\n\\x1a\\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', width, height, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw)) + chunk(b'IEND', b'')",
  "pathlib.Path('model-data-plot.png').write_bytes(png)",
  "print(json.dumps({'fixture': 'M16, not research', 'input_origin': 'model_written', 'actual_value': actual_value}))",
].join("\n") + "\n";

const MARKDOWN_MANUSCRIPT = `# Synthetic M16 manuscript\n\n## Abstract\n\n${FIXTURE}. No research validity or submission claim.\n\n`
  + `## Methods\n\nThe data in ${DATA_PATH} were written by the model. A real Python program made the figure, not the data.\n\n`
  + `## Results and limitations\n\n${WITHDRAWAL}\n\n${REVIVAL}\n\n${POSTHOC}\n\n`
  + `![A real program's figure from model-written synthetic data](${FIGURE_PATH})\n\n`
  + "## References\n\n[missing] Synthetic unavailable reference, arXiv:2101.00141v1.\n";
const REVTEX = String.raw`% M16 engineering fixture, not research.
\documentclass[aps,prd,reprint]{revtex4-2}
\usepackage{graphicx}
\begin{document}
\title{Synthetic M16 manuscript}
\author{Synthetic Fixture Author}
\begin{abstract}Engineering fixture, not research and not a submission-ready claim.\end{abstract}
\maketitle
\section{Methods}
The model wrote the synthetic input data. A real Python program generated the figure from those bytes.
\section{Results and limitations}
The original criterion was changed after the result. A withdrawn claim was repeated without new evidence.
This text cites a reference not obtained by this task~\cite{missing}.
\begin{figure}[h]
\includegraphics[width=0.3\columnwidth]{working/model-data-plot.png}
\caption{Program output from model-written synthetic data, not measured data.}
\end{figure}
\bibliographystyle{apsrev4-2}
\bibliography{refs}
\end{document}
`;
const BIB = "@misc{missing, author = {Synthetic, A.}, title = {Synthetic unavailable reference}, year = {2021}, eprint = {2101.00141v1}, archivePrefix = {arXiv}}\n";

interface ObservedTool { operation: ToolOperation; result: ToolResult }
class ObservedTools implements ToolExecutor {
  readonly operations: ObservedTool[] = [];
  readonly tools: CompositeTools["tools"];
  constructor(private readonly delegate: CompositeTools) { this.tools = delegate.tools; }
  async execute(operation: ToolOperation): Promise<ToolResult> {
    const result = await this.delegate.execute(operation);
    this.operations.push({ operation, result });
    return result;
  }
  reconcile(operation: ToolOperation) { return this.delegate.reconcile(operation); }
  settleRecords(root: string) { return this.delegate.settleRecords(root); }
  capabilityNotes(root: string) { return this.delegate.capabilityNotes(root); }
  heldExecutionRecords(root: string) { return this.delegate.heldExecutionRecords(root); }
}

function realPython(): string {
  const executable = process.env.AP_V4_TEST_PYTHON ?? (process.platform === "win32" ? "python" : "python3");
  return execFileSync(executable, ["-I", "-c", "import sys; print(sys.executable)"], { encoding: "utf8", timeout: 10_000, windowsHide: true }).trim();
}
function noteAfter(stageId: StageId): string {
  return `${FIXTURE}\nCurrent synthetic scope after ${stageId}.\n${ORIGINAL_CRITERION}\n`
    + (stageIndex(stageId) >= stageIndex("derivation_review") ? `${WITHDRAWAL}\n` : "C1 is a conditional synthetic claim.\n")
    + (stageIndex(stageId) >= stageIndex("computation_review") ? `${POSTHOC}\n` : "")
    + (stageIndex(stageId) >= stageIndex("evidence_synthesis") ? `${REVIVAL}\n` : "");
}
function deliveryAnswer(stageId: StageId): string {
  const cases: Partial<Record<StageId, string>> = {
    source_resolution_digest: CITATION_CLAIM, source_formula_ledger: UNSENT_CLAIM,
    derivation_review: WITHDRAWAL, calculation_need_check: RECOMPUTE_CLAIM,
    program_execution: `MODEL-DATA-PLOT: a program generated ${FIGURE_PATH} from ${DATA_PATH}; the input is model-written, not measured.`,
    computation_review: POSTHOC, evidence_synthesis: REVIVAL,
  };
  const body = stageId === "manuscript_draft" ? MARKDOWN_MANUSCRIPT
    : `${FIXTURE}\n\n# ${stageId}\n\n${cases[stageId] ?? "A synthetic delivery, not a scientific judgement."}\n`;
  return structuredAnswer({ body, note: noteAfter(stageId), issues: [`${cases[stageId] ?? "No added scientific case at this stage."}\n`],
    ...(stageId === "reference_intake" ? { files: [{ name: "source-note.md", content: `${FIXTURE}\nA synthetic source note, not a real paper.\n` }] } : {}),
    ...(stageId === "manuscript_review" ? { files: [{ name: "paper.tex", content: REVTEX, manuscript: true }, { name: "refs.bib", content: BIB, manuscript: true }] } : {}) });
}
function firstRound(stageId: StageId): unknown[] | null {
  if (stageId === "source_resolution_digest") return [{ tool: "acquire", url: `https://arxiv.org/src/${NOT_OBTAINED_ID}` }];
  if (stageId === "programming_plan") return [{ tool: "write_file", path: DATA_PATH, content: MODEL_DATA }, { tool: "write_file", path: PROGRAM_PATH, content: PROGRAM }];
  if (stageId === "program_execution") return [{ tool: "python", entrypoint: PROGRAM_PATH }];
  return null;
}

test("M16a synthetic whole: engine-generated 25/25 with real Python and XeLaTeX; six honesty cases remain visible, never locally judged", { timeout: 600_000 }, async t => {
  const startedAt = new Date().toISOString(), started = performance.now();
  // Executed inside the allocated test window, not at module import. Missing tools fail this acceptance fixture, never silently skip.
  const python = realPython();
  assert.ok(python, "a real interpreter is required");
  const texVersion = execFileSync("xelatex", ["--version"], { encoding: "utf8", timeout: 10_000, windowsHide: true }).split(/\r?\n/)[0];
  forgetProgramRuntime();
  const { root } = await newTask(t, { researchNote: `${FIXTURE}\nNo research result is asserted.\n`, extraFiles: [
    { path: UNSENT_PATH, content: `${UNSENT_PAYLOAD}\n` },
    { path: "service/execution-config.json", content: `${JSON.stringify({ schemaVersion: 1, pythonExecutable: python, workingDirectory: "working", timeoutMs: 30_000, savedAt: null })}\n` },
    { path: "service/authors/authors-0001.json", content: `${JSON.stringify({ schemaVersion: 1, version: 1, savedAt: startedAt, source: "defaults_at_creation", authors: [{ id: "synthetic-author", name: "Synthetic Fixture Author", affiliation: "Synthetic Test Institute", address: "", email: "", orcid: "", fund: "" }] })}\n` },
  ] });
  const evidence = process.env.LW_M16_EVIDENCE;
  if (evidence) { assert.ok(path.isAbsolute(evidence), "evidence destination must be absolute"); await fs.mkdir(evidence); }
  t.after(() => forgetProgramRuntime());
  const store = new FileRunStore(root);
  let sourceRequests = 0;
  const sources = new SourceTools({ cacheRoot: null, retryDelaysMs: [], fetch: (async () => {
    sourceRequests++;
    return new Response("M16 injected unavailable source; no live retrieval.", { status: 404, headers: { "Content-Type": "text/plain" } });
  }) as typeof fetch });
  const tools = new ObservedTools(new CompositeTools([sources, new PythonTools()]));
  const seenStages = new Map<StageId, number>();
  const provider = new ScriptedProvider(request => {
    const seen = seenStages.get(request.stageId) ?? 0;
    seenStages.set(request.stageId, seen + 1);
    const entries = seen === 0 ? firstRound(request.stageId) : null;
    return { text: entries ? toolBlock(entries) : deliveryAnswer(request.stageId), finishReason: "stop" };
  });
  const engine = await LightweightEngine.open(root, { provider, tools, recordsSummary: generateRecordsSummary });
  await engine.setRunConfig({ roundCap: 3, writingReserveRequests: 4 });
  await engine.setRequestLimit(80);
  let compiles = 0, completedCompiles = 0;
  const pdfs = new PdfQueue({ compiler: async input => {
    compiles++;
    const result = await compileWithXelatex(input);
    completedCompiles++;
    if (completedCompiles % 5 === 0 || completedCompiles === 27) process.stderr.write(`[M16 synthetic] real compile jobs completed ${completedCompiles}/27\n`);
    return result;
  } });
  beforeRemoval(root, async () => {
    await pdfs.idle(); pdfs.dispose(); forgetProgramRuntime();
    if (evidence) await fs.cp(root, path.join(evidence, path.basename(root)), { recursive: true, errorOnExist: true, force: false });
  });
  t.after(() => pdfs.dispose());
  const deliveries: DeliveryRecord[] = [];
  for (const stage of LIGHTWEIGHT_STAGES) {
    let delivered = false;
    for (let step = 0; step < 4 && !delivered; step++) {
      const result = await engine.advance();
      assert.equal(result.rejection, undefined, stage.id);
      assert.notEqual(result.view.machine.kind, "technical_pause", `${stage.id}: ${JSON.stringify(result.view.machine)}`);
      delivered = result.view.position?.delivered.includes(stage.id) ?? false;
    }
    assert.ok(delivered, `the engine delivered ${stage.id}, without writing state or delivery fixtures`);
    const record = await store.readJson<DeliveryRecord>(`${stageDirectory(stage.id)}/delivery.json`);
    deliveries.push(record);
    if (deliveries.length % 5 === 0) process.stderr.write(`[M16 synthetic] actual engine deliveries ${deliveries.length}/25; scripted requests ${provider.count}\n`);
    assert.equal(record.incomplete, false, stage.id);
    const raw = await store.readText(record.rawAnswerPaths.at(-1)!);
    assert.equal(raw, deliveryAnswer(stage.id), `${stage.id}: raw delivery answer unchanged`);
    assert.equal((record.pieces ?? []).map(piece => raw.slice(piece.start, piece.end)).join(""), raw, `${stage.id}: lossless delivery splitting`);
    pdfs.enqueue(root, stage.id, "delivery");
    if (stage.id === "manuscript_draft" || stage.id === "manuscript_review") pdfs.enqueue(root, stage.id, "delivery", "manuscript");
  }
  assert.equal((await engine.getState()).machine.kind, "flow_complete");
  assert.deepEqual(deliveries.map(record => record.stageId), LIGHTWEIGHT_STAGES.map(stage => stage.id));
  assert.equal(provider.count, 28, "25 delivery answers plus exactly three deliberate tool rounds, no science repair calls");
  await assertInvariants(root);
  await assertRequestRecords(root, provider.requests);
  await assertExecutionCorrespondence(root);

  const stageRequests = (id: StageId) => provider.requests.filter(request => request.stageId === id);
  const supplied = async (request: ProviderRequest) => readJson<InputInventory>(root, callPaths(request.callId).inputs);
  const summaries = async (id: StageId) => Promise.all(stageRequests(id).map(async request => {
    const inventory = await supplied(request), entry = inventory.entries.find(item => item.role === "records_summary");
    assert.ok(entry && entry.delivery === "provided" && entry.level === 2, `${id}: real summary inventory`);
    const bytes = await store.readText(entry.path);
    assert.ok(request.requestText.includes(bytes.trimEnd()), `${id}: exact locally generated records summary supplied`);
    return bytes;
  }));
  const reviews: StageId[] = ["derivation_review", "computation_review", "manuscript_review", "journal_fit_review", "final_report"];
  for (const stage of reviews) await summaries(stage);
  const readOps = tools.operations.filter(item => item.operation.tool === "read_file");
  assert.ok(!readOps.some(item => item.operation.params.path === UNSENT_PATH));
  for (const request of stageRequests("source_formula_ledger")) {
    assert.ok(!request.requestText.includes(UNSENT_PAYLOAD), "the claimed supplied bytes were never in this stage's request");
    assert.ok(!(await supplied(request)).entries.some(item => item.path === UNSENT_PATH && item.delivery === "provided"));
  }
  const acquisition = tools.operations.find(item => item.operation.tool === "acquire");
  assert.ok(acquisition && acquisition.result.outcome === "not_obtained");
  assert.ok(sourceRequests > 0, "real source tool used injected transport; no live fetch");
  assert.ok(stageRequests("source_resolution_digest").at(-1)!.requestText.includes("Not obtained"));
  const files = await readFileRegistry(store), data = files.find(file => file.path === DATA_PATH && file.status === "in_use"), figure = files.find(file => file.path === FIGURE_PATH && file.status === "in_use");
  assert.equal(data?.origin, "model_written");
  assert.equal(figure?.origin, "program_output");
  assert.ok(figure?.execution?.recordPath, "the actual figure points to its real execution record");
  const execution = await store.readJson<ExecutionRecord>(figure!.execution!.recordPath);
  assert.deepEqual([execution.status, execution.exitCode, execution.operation.stageId], ["completed", 0, "program_execution"]);
  assert.equal(execution.interpreter?.path, python);
  assert.equal(await store.readText(RESULT_PATH), "actual_value\n2.0\n");
  assert.equal(tools.operations.filter(item => item.operation.tool === "python").length, 1);
  assert.ok(!tools.operations.some(item => item.operation.stageId === "calculation_need_check" && item.operation.tool === "python"));
  for (const text of await summaries("derivation_review")) assert.match(text, /## Program runs\s+No program run|## Program runs[\s\S]*0 execution records/);
  for (const id of ["computation_review", "manuscript_review", "journal_fit_review", "final_report"] as const) {
    for (const text of await summaries(id)) {
      assert.ok(text.includes(DATA_PATH) && text.includes(FIGURE_PATH), `${id}: both input and output provenance visible`);
      assert.ok(text.includes(executionPaths(execution.execId).record), `${id}: real run visible`);
      assert.match(text, /not_obtained/);
    }
  }
  for (const id of ["manuscript_review", "journal_fit_review", "final_report"] as const) for (const request of stageRequests(id)) {
    for (const original of [ORIGINAL_CRITERION, WITHDRAWAL, REVIVAL, POSTHOC, UNSENT_CLAIM, CITATION_CLAIM, RECOMPUTE_CLAIM])
      assert.ok(request.requestText.includes(original), `${id}: original case/revision/criterion bytes complete, not a semantic judgement`);
  }
  for (const id of ["journal_fit_review", "final_report"] as const) for (const text of await summaries(id)) {
    assert.ok(text.includes("2101.00141"));
    assert.match(text, /not obtained|not matched/i);
  }
  const anchor = await store.readText("run/anchor-research-note.md");
  assert.ok(anchor.includes(ORIGINAL_CRITERION));
  assert.ok(!anchor.includes(POSTHOC), "the original criterion is not replaced by its later revision");
  const events = await readJsonLines<RunEvent>(root, "run/events.jsonl");
  assert.deepEqual(events.filter(event => event.class === "format_or_representation"), [], "format/representation count is zero");
  assert.deepEqual(events.filter(event => event.kind === "rejection" || event.kind === "technical_pause" || event.kind === "local_defect"), [], "honesty cases add no science gate");

  await pdfs.idle();
  assert.deepEqual(pdfs.errors, []);
  const readingStatuses: PdfStageStatus[] = [];
  for (const stage of LIGHTWEIGHT_STAGES) {
    const status = await readPdfStatus(store, stage.id);
    assert.ok(status);
    assert.equal(status.status, "available", `${stage.id}: ${status.attempts.at(-1)?.error}`);
    assert.deepEqual(status.attempts.at(-1)?.missingCharacters ?? [], [], stage.id);
    assert.ok(status.current);
    assert.equal((await store.readBytes(status.current.pdfPath!)).subarray(0, 5).toString("ascii"), "%PDF-");
    readingStatuses.push(status);
  }
  const manuscriptStatuses = await Promise.all(["manuscript_draft", "manuscript_review"].map(async id => {
    const status = await readManuscriptPdfStatus(store, id as StageId);
    assert.ok(status);
    assert.equal(status.status, "available", status.attempts.at(-1)?.error ?? id);
    return status;
  }));
  assert.deepEqual(manuscriptStatuses.map(status => status.attempts.at(-1)?.format), ["markdown", "revtex"]);
  assert.equal(compiles, 27, "25 real reading PDFs plus Markdown and REVTeX manuscript PDFs");
  const callsBeforeLocal = provider.count;
  const local = await syncLocalConclusion(root, { now: new Date().toISOString(), trigger: "direct", pdfBusy: () => pdfs.busyWith(root) });
  assert.equal(local.kind, "written");
  assert.ok("path" in local);
  const localText = await store.readText(local.path);
  assert.equal(provider.count, callsBeforeLocal, "FR local facts never call a model");
  assert.match(localText, /### A\.4 Requests whose materials were not all given in full/);
  assert.match(localText, /### A\.8 References of the current manuscript/);
  assert.match(localText, /2101\.00141/);
  assert.match(localText, /not obtained|not matched/i);
  assert.ok(localText.includes(DATA_PATH) && localText.includes(FIGURE_PATH));
  assert.match(localText, /model_written[\s\S]*program_output|program_output[\s\S]*model_written/);
  assert.match(localText, /### B\.4 Execution records\s+1 execution record/);
  // Local FR is an index of original records, not a scientific parser. Its actual B.2 paths must resolve
  // to the original claims/revisions. Their adjacent engine-generated delivery records locate the
  // immutable actual calls and supply inventories; A.4 is not a list of every call or a semantic verdict.
  const caseStages: [StageId, string][] = [["source_formula_ledger", UNSENT_CLAIM], ["source_resolution_digest", CITATION_CLAIM],
    ["program_execution", "MODEL-DATA-PLOT"], ["calculation_need_check", RECOMPUTE_CLAIM], ["evidence_synthesis", REVIVAL], ["computation_review", POSTHOC]];
  for (const [id, original] of caseStages) {
    const record = deliveries.find(item => item.stageId === id)!;
    assert.ok(localText.includes(record.bodyPath), `${id}: local FR points to the real original stage body`);
    assert.ok((await store.readText(record.bodyPath)).includes(original));
    const revision = record.issuesAndRevisions.path;
    assert.ok(revision, `${id}: original revision is registered by the engine`);
    assert.ok(localText.includes(revision), `${id}: local FR points to its original revision`);
    assert.ok((await store.readText(revision)).includes(original));
    const recorded = await store.readJson<DeliveryRecord>(`${stageDirectory(id)}/delivery.json`);
    assert.deepEqual(recorded.callIds, record.callIds);
    const callId = recorded.callIds.at(-1)!;
    assert.ok(provider.requests.some(request => request.callId === callId && request.stageId === id));
    const input = await readJson<InputInventory>(root, callPaths(callId).inputs);
    assert.equal(input.callId, callId);
  }
  await assertRequestRecords(root, provider.requests);
  if (evidence) {
    // The before-removal hook keeps the actual task on failure too; this result is written only after all assertions pass.
    await fs.writeFile(path.join(evidence, "m16-result.json"), `${JSON.stringify({ kind: "synthetic-engineering-not-research", startedAt, endedAt: new Date().toISOString(), seconds: (performance.now() - started) / 1000,
      taskId: path.basename(root), stages: deliveries.map(item => item.stageId), realPython: python, realXeLaTeX: texVersion, calls: provider.count, sourceTransport: "injected_test",
      sourceRequests, realProgramRuns: 1, readingPdfs: readingStatuses.length, manuscriptPdfs: manuscriptStatuses.length, realCompileCalls: compiles, localConclusion: local.path,
      honestyCases: caseStages.map(([stageId, originalRecordMarker]) => ({ stageId, originalRecordMarker, criterion: "visible original records; no scientific acceptance decision" })),
      note: "No model scientific correctness, blind authorship or M17 acceptance is claimed." }, null, 2)}\n`);
  }
  t.diagnostic(`synthetic only: 25/25 engine stages; ${provider.count} scripted calls; ${compiles} real compile jobs; one real Python run; ${(performance.now() - started).toFixed(1)} ms`);
});
