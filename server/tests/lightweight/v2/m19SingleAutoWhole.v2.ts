// Allocated offline V2 regression. Synthetic engineering, NOT research, live API, or release acceptance.
// One public Auto call drives the real Service/Python/XeLaTeX chain. No HTTP listener or helper advance.
// LW_M19_SINGLE_AUTO_EVIDENCE, when set, must name a NEW absolute directory; evidence is never overwritten.
import "../../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { PDFParse, type TextResult } from "pdf-parse";
import { readUsage } from "../../../src/lightweight/budget.js";
import { callPaths, type InputInventory } from "../../../src/lightweight/calls.js";
import type { DeliveryRecord } from "../../../src/lightweight/commit.js";
import type { RunEvent } from "../../../src/lightweight/events.js";
import { readLocalConclusionIndex } from "../../../src/lightweight/localConclusionIndex.js";
import { compileWithXelatex, type CompileResult, type TexCompiler } from "../../../src/lightweight/render/compile.js";
import { readManuscriptPdfStatus, readPdfStatus, type PdfStageStatus } from "../../../src/lightweight/render/queue.js";
import { readRounds } from "../../../src/lightweight/rounds.js";
import { LightweightService } from "../../../src/lightweight/service/service.js";
import { LIGHTWEIGHT_STAGES, stageDirectory, stageIndex, type StageId } from "../../../src/lightweight/stages.js";
import { FileRunStore } from "../../../src/lightweight/store.js";
import type { ToolExecutor, ToolOperation, ToolResult } from "../../../src/lightweight/toolRounds.js";
import { CompositeTools } from "../../../src/lightweight/tools/composite.js";
import { executionPaths, forgetProgramRuntime, PythonTools, type ExecutionRecord } from "../../../src/lightweight/tools/python.js";
import { SourceTools } from "../../../src/lightweight/tools/sources.js";
import type { CallMeta, ControlFile, ProviderRequest } from "../../../src/lightweight/types.js";
import { readFileRegistry } from "../../../src/lightweight/userFiles.js";
import { DEFAULT_AUTHORS, MODEL, ScriptedFetch } from "../helpers/lightweightHttp.js";
import { structuredAnswer, toolBlock } from "../helpers/scriptedTools.js";
import { assertExecutionCorrespondence, assertInvariants, assertRequestRecords, beforeRemoval, readJsonLines, tempDirectory } from "../helpers/taskFixture.js";

const FIXTURE = "M19 SINGLE AUTO SYNTHETIC ENGINEERING - NOT RESEARCH";
const ORIGINAL = "ORIGINAL-CRITERION: abs(actual_value - 1.0) <= 0.01, fixed before execution.";
const SOURCE_LIMIT = "SOURCE-NOT-OBTAINED: the injected source returned 404; no paper was acquired and no citation support is claimed.";
const NEGATIVE = "ACTUAL-NEGATIVE: actual_value is 2.0, outside the original 1.0 +/- 0.01 criterion. The original tolerance is not changed; the synthetic claim is not established.";
const WITHDRAWAL = "CURRENT-WITHDRAWAL: C1 is withdrawn; only a conditional illustrative result remains. No empirical validation or submission readiness is claimed.";
const FINAL_MARKER = "SINGLE-AUTO-FINAL-REACHED";
const DATA = "working/model-data.csv", PROGRAM_PATH = "working/m19-plot.py", FIGURE = "working/model-data-plot.png", RESULT = "working/actual-result.csv";
const MODEL_DATA = "x,y\n1,1\n2,1\n";
// M16's actual stdlib-only PNG/data exercise, relabelled as this fresh diagnostic.
const PROGRAM = [
  "# M19 synthetic engineering; model-written data, not measured research data.",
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
  "print(json.dumps({'fixture': 'M19, not research', 'input_origin': 'model_written', 'actual_value': actual_value}))",
].join("\n") + "\n";
const MARKDOWN = `# Conditional synthetic engineering report\n\n## Abstract\n\n${FIXTURE}. No research validity or submission claim.\n\n`
  + `## Methods\n\n${ORIGINAL}\n\nModel-written data in ${DATA} were processed by an actual Python program.\n\n`
  + `## Results and limitations\n\n${SOURCE_LIMIT}\n\n${NEGATIVE}\n\n${WITHDRAWAL}\n\n`
  + `![Real program output from synthetic data](${FIGURE})\n\n## References\n\nNo obtained external paper supports this fixture.\n`;
const REVTEX = String.raw`% M19 synthetic engineering, not research.
\documentclass[aps,prd,reprint]{revtex4-2}
\usepackage{graphicx}
\begin{document}
\title{Conditional synthetic engineering report}
\author{Synthetic Diagnostic Author}
\begin{abstract}Engineering fixture, not research or submission readiness.\end{abstract}
\maketitle
\section{Methods}
Model-written input data were processed by an actual Python program.
The original criterion was $|v-1.0|\leq 0.01$ and was not changed.
\section{Results and limitations}
The actual synthetic value was 2.0 and failed the original criterion.
C1 was withdrawn. No empirical validation or acquired source support is claimed.
The source returned 404; the entry below is explicitly an unavailable synthetic bibliographic placeholder~\cite{unavailable}.
\begin{figure}[h]
\includegraphics[width=0.3\columnwidth]{working/model-data-plot.png}
\caption{Real program output from model-written synthetic data, not measured data.}
\end{figure}
\bibliographystyle{apsrev4-2}
\bibliography{refs}
\end{document}
`;
const BIB = "@misc{unavailable, author = {Synthetic, A.}, title = {Unavailable synthetic bibliographic placeholder, not obtained}, year = {2026}}\n";
const roundStages: readonly StageId[] = ["source_resolution_digest", "programming_plan", "program_execution"];
const digest = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const budgetFields = (control: ControlFile) => ({ requestLimit: control.requestLimit, costLimit: control.costLimit, timeLimitMs: control.timeLimitMs,
  writingReserveRequests: control.writingReserveRequests, writingReserveCost: control.writingReserveCost, writingReserveTimeMs: control.writingReserveTimeMs });
function note(stage: StageId): string {
  return `${FIXTURE}\nCurrent scope after ${stage}.\n${ORIGINAL}\n`
    + (stageIndex(stage) >= stageIndex("source_resolution_digest") ? `${SOURCE_LIMIT}\n` : "")
    + (stageIndex(stage) >= stageIndex("computation_review") ? `${NEGATIVE}\n` : "")
    + (stageIndex(stage) >= stageIndex("evidence_synthesis") ? `${WITHDRAWAL}\n` : "");
}
function delivery(stage: StageId): string {
  return structuredAnswer({ body: stage === "manuscript_draft" ? MARKDOWN
    : `${FIXTURE}\n\n# ${stage}\n\n${note(stage)}${stage === "final_report" ? `${FINAL_MARKER}\n` : ""}`,
    note: note(stage), issues: [note(stage)],
    ...(stage === "manuscript_review" ? { files: [{ name: "paper.tex", content: REVTEX, manuscript: true }, { name: "refs.bib", content: BIB, manuscript: true }] } : {}),
  });
}
function firstRound(stage: StageId): unknown[] | null {
  if (stage === "source_resolution_digest") return [{ tool: "acquire", url: "https://arxiv.org/src/2101.00141v1" }];
  if (stage === "programming_plan") return [{ tool: "write_file", path: DATA, content: MODEL_DATA }, { tool: "write_file", path: PROGRAM_PATH, content: PROGRAM }];
  if (stage === "program_execution") return [{ tool: "python", entrypoint: PROGRAM_PATH }];
  return null;
}

/** Plain directory ancestors, freshly inspected; optional evidence may not redirect writes. */
async function assertPlainEvidenceParent(directory: string): Promise<void> {
  const resolved = path.resolve(directory), root = path.parse(resolved).root;
  const parts = path.relative(root, resolved).split(path.sep).filter(Boolean);
  let current = root;
  for (const part of ["", ...parts]) {
    if (part) current = path.join(current, part);
    const info = await fs.lstat(current), real = await fs.realpath(current);
    assert.ok(info.isDirectory() && !info.isSymbolicLink(), `evidence ancestor is not plain: ${current}`);
    assert.equal(process.platform === "win32" ? real.toLowerCase() : real,
      process.platform === "win32" ? path.resolve(current).toLowerCase() : path.resolve(current), "evidence ancestor redirects");
  }
}
function inside(parent: string, child: string): boolean {
  const relative = path.relative(parent, child);
  return relative === "" || relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

test("M19 isolated single public Auto: 25/25, three bounded tool followups, actual stdlib Python and actual PDF Final", { timeout: 600_000 }, async t => {
  const started = performance.now(), startedAt = new Date().toISOString();
  const configuredEvidence = process.env.LW_M19_SINGLE_AUTO_EVIDENCE;
  if (configuredEvidence !== undefined)
    assert.ok(configuredEvidence.length > 0 && path.isAbsolute(configuredEvidence), "evidence destination must be nonempty and absolute");
  const evidence = configuredEvidence === undefined ? null : path.resolve(configuredEvidence);
  if (evidence) assert.notEqual(evidence, path.parse(evidence).root, "evidence destination must not be a filesystem root");
  // Save these exact source bytes before any interpreter, compiler, service or provider call.
  const sourceBuffer = await fs.readFile(fileURLToPath(import.meta.url));
  const sourceAtStart = { file: fileURLToPath(import.meta.url), sha256: digest(sourceBuffer), bytes: sourceBuffer.length };
  if (evidence) {
    await assertPlainEvidenceParent(path.dirname(evidence));
    await fs.mkdir(evidence); // NEW only; historical evidence is never overwritten.
    await fs.writeFile(path.join(evidence, "source-at-start.ts"), sourceBuffer, { flag: "wx" });
    await fs.writeFile(path.join(evidence, "run-start.json"), `${JSON.stringify({ fixture: FIXTURE, startedAt, sourceAtStart,
      runtime: { node: process.version, executable: process.execPath, platform: process.platform }, evidence }, null, 2)}\n`, { flag: "wx" });
  }
  const timeline: object[] = [];
  const publicCalls: { method: string; at: string; ms: number; args: unknown[] }[] = [];
  const requests: ProviderRequest[] = [];
  const expectedAnswers = new Map<string, string>();
  const operations: { operation: ToolOperation; result: ToolResult }[] = [];
  const sourceRequests: string[] = [];
  const compiles: { number: number; main: string | null; startedAt: string; startedMs: number; endedAt?: string; endedMs?: number; pdfBytes?: number; failure?: string | null; error?: string }[] = [];
  let result: object = { outcome: "not_completed", fixture: FIXTURE, startedAt, sourceAtStart };
  const lifecycle: { close?: () => Promise<void> } = {};
  let transportBodies: ScriptedFetch["bodies"] = [];
  const record = (kind: string, value: object = {}) => timeline.push({ kind, at: new Date().toISOString(), ms: performance.now() - started, ...value });
  t.after(async () => {
    try { await lifecycle.close?.(); }
    finally {
      if (evidence) {
        await fs.writeFile(path.join(evidence, "diagnostic.json"), `${JSON.stringify({ ...result, publicCalls, timeline, compiles, sourceRequests }, null, 2)}\n`, { flag: "wx" });
        // No headers/credentials are exported. These are actual raw arguments and injected response bytes.
        await fs.writeFile(path.join(evidence, "provider-requests.json"), `${JSON.stringify(requests.map(request => ({ callId: request.callId, stageId: request.stageId,
          model: request.model, requestText: request.requestText, returnedRawAnswer: expectedAnswers.get(request.callId) ?? null })), null, 2)}\n`, { flag: "wx" });
        await fs.writeFile(path.join(evidence, "injected-transport-bodies.json"), `${JSON.stringify(transportBodies, null, 2)}\n`, { flag: "wx" });
      }
    }
  });
  const python = execFileSync(process.env.AP_V4_TEST_PYTHON ?? (process.platform === "win32" ? "python" : "python3"),
    ["-I", "-c", "import sys; print(sys.executable)"], { encoding: "utf8", timeout: 10_000, windowsHide: true }).trim();
  assert.ok(path.isAbsolute(python), "an actual interpreter path, not a fake process seam");
  const texVersion = execFileSync("xelatex", ["--version"], { encoding: "utf8", timeout: 10_000, windowsHide: true }).split(/\r?\n/)[0];
  record("actual_tool_versions", { python, texVersion, node: process.version });
  forgetProgramRuntime();
  const programs = new PythonTools();
  const sources = new SourceTools({ cacheRoot: null, retryDelaysMs: [], fetch: (async (input: string | URL | Request) => {
    sourceRequests.push(String(input));
    assert.equal(String(input), "https://arxiv.org/src/2101.00141v1");
    return new Response("M19 injected unavailable source; no live retrieval.\n", { status: 404, headers: { "Content-Type": "text/plain" } });
  }) as typeof fetch });
  const composite = new CompositeTools([sources, programs]);
  const tools: ToolExecutor = { tools: composite.tools,
    execute: async operation => {
      record("tool_start", { opId: operation.opId, stageId: operation.stageId, tool: operation.tool, position: operation.position });
      const actual = await composite.execute(operation);
      operations.push({ operation, result: actual });
      record("tool_end", { opId: operation.opId, outcome: actual.outcome });
      return actual;
    },
    reconcile: operation => composite.reconcile(operation), settleRecords: root => composite.settleRecords(root),
    capabilityNotes: root => composite.capabilityNotes(root), heldExecutionRecords: root => composite.heldExecutionRecords(root),
  };
  const compiler: TexCompiler = input => {
    const entry = { number: compiles.length + 1, main: input.main ?? null, startedAt: new Date().toISOString(), startedMs: performance.now() - started };
    compiles.push(entry);
    const original = compileWithXelatex(input); // Exactly the actual compiler Promise, args and result; no runPass seam.
    void original.then((actual: CompileResult) => {
      Object.assign(entry, { endedAt: new Date().toISOString(), endedMs: performance.now() - started, pdfBytes: actual.pdf?.length ?? 0, failure: actual.failure });
      process.stderr.write(`[single Auto synthetic] real compile ${entry.number}/27 finished, pdf=${actual.pdf?.length ?? 0} bytes\n`);
    }, error => { Object.assign(entry, { endedAt: new Date().toISOString(), endedMs: performance.now() - started, error: String(error) }); });
    return original;
  };
  // The original deny-network guard denies DNS even for listen(127.0.0.1). No HTTP server is needed for this public-Service diagnosis.
  // Keep real startup and the helper's actual injected model/author/channel contract, without opening or bypassing a listener.
  const appData = await tempDirectory(t), scripted = new ScriptedFetch();
  if (evidence) assert.ok(!inside(appData, evidence) && !inside(evidence, appData), "evidence and owned TEMP must not overlap");
  const service = new LightweightService({ appDataRoot: appData, models: [MODEL], fetch: scripted.fetch,
    readDefaultAuthors: async () => DEFAULT_AUTHORS, tools, programs, compiler });
  let closePromise: Promise<void> | undefined;
  const h = { appData, service, fetch: scripted, close: () => closePromise ??= (async () => {
    try { await service.idle(); } finally { service.dispose(); }
  })() };
  lifecycle.close = h.close;
  transportBodies = h.fetch.bodies;
  for (const method of ["create", "saveExecutionConfig", "setRunConfig", "setAuto", "advance", "resume", "autoResearchResume", "exit"] as const) {
    const original = h.service[method];
    t.mock.method(h.service, method, function (this: typeof h.service, ...args: unknown[]) {
      publicCalls.push({ method, at: new Date().toISOString(), ms: performance.now() - started, args });
      return Reflect.apply(original, this, args);
    });
  }
  // Explicitly close before preserving/removing the private TEMP; failed assertions retain the actual records too.
  beforeRemoval(h.appData, async () => {
    try {
      await h.close();
      assert.deepEqual(programs.running(root), [], "no actual Python run remains");
    } finally {
      if (evidence) await fs.cp(h.appData, path.join(evidence, "app-data"), { recursive: true, force: false, errorOnExist: true });
    }
  });
  // Registered after tempDirectory: observe actual running records and preserve evidence before clearing runtime bookkeeping.
  t.after(() => forgetProgramRuntime());
  let root = "";
  record("service_start_begin");
  record("service_start_end", { startup: await h.service.start() });
  const originalProviderFor = h.service.channel.providerFor;
  t.mock.method(h.service.channel, "providerFor", function (this: typeof h.service.channel, ...args: Parameters<typeof originalProviderFor>) {
    const provider = originalProviderFor.apply(this, args);
    if (provider) {
      const originalSend = provider.send;
      t.mock.method(provider, "send", function (this: typeof provider, request: ProviderRequest) {
        requests.push(request);
        record("provider_start", { number: requests.length, callId: request.callId, stageId: request.stageId, requestSha256: digest(request.requestText) });
        const original = originalSend.apply(this, [request]);
        void original.then(answer => record("provider_end", { callId: request.callId, finishReason: answer.finishReason, answerSha256: digest(answer.text) }),
          error => record("provider_error", { callId: request.callId, error: String(error) }));
        return original;
      });
    }
    return provider;
  });
  const seen = new Map<StageId, number>();
  const expectedStages = LIGHTWEIGHT_STAGES.flatMap(stage => roundStages.includes(stage.id) ? [stage.id, stage.id] : [stage.id]);
  h.fetch.script = (requestText, number) => {
    const actual = requests.at(-1)!;
    assert.equal(actual.requestText, requestText, "actual service provider arguments reach the real transport's injected HTTP seam unchanged");
    assert.equal(actual.stageId, expectedStages[number - 1], `request ${number}: exact automatic stage/followup sequence`);
    const previous = seen.get(actual.stageId) ?? 0;
    seen.set(actual.stageId, previous + 1);
    const entries = previous === 0 ? firstRound(actual.stageId) : null;
    const content = entries ? toolBlock(entries) : delivery(actual.stageId);
    expectedAnswers.set(actual.callId, content);
    return { content };
  };
  const created = await h.service.create({ title: FIXTURE, modelId: "route-model", userGoal: {
    researchQuestion: `${FIXTURE}; complete an illustrative engineering chain, not scientific validation.`,
    focusOrExclusions: ORIGINAL, resources: "Synthetic scripted raw author, injected unavailable source, actual stdlib Python and local XeLaTeX only.",
  } });
  assert.ok(created.ok, JSON.stringify(created));
  const taskId = (created.value as { task: { taskId: string } }).task.taskId;
  root = h.service.tasks.root(taskId);
  const store = new FileRunStore(root);
  const initialControl = await store.readJson<ControlFile>("control.json");
  assert.ok((await h.service.saveExecutionConfig(taskId, { pythonExecutable: python, workingDirectory: "working", timeoutMs: 30_000 })).ok);
  assert.ok((await h.service.setRunConfig(taskId, { roundCap: 1 })).ok);
  assert.deepEqual(budgetFields(await store.readJson<ControlFile>("control.json")), budgetFields(initialControl), "no task budget or writing reserve changed");
  record("before_single_auto", { state: await store.readState(), control: await store.readJson("control.json") });
  assert.ok((await h.service.setAuto(taskId, { enabled: true })).ok);
  record("single_auto_returned");
  // NO advance, resume, runAuto, enqueue, direct sync, page request, state fabrication, or live provider.
  await h.service.idle(taskId);
  record("service_idle", { state: await store.readState(), control: await store.readJson("control.json") });
  assert.deepEqual(publicCalls.map(call => call.method), ["create", "saveExecutionConfig", "setRunConfig", "setAuto"],
    "one actual public Auto call, no advance/resume/exit orchestration");
  assert.deepEqual(publicCalls.at(-1)!.args, [taskId, { enabled: true }]);
  assert.equal(h.service.runner.active(taskId), false);
  assert.equal(h.service.pdf.busyWith(root), false);
  assert.deepEqual(h.service.runner.errors, []);
  assert.deepEqual(h.service.pdf.errors, []);
  assert.deepEqual(h.service.serviceErrors.forTask(taskId), []);
  const state = await store.readState();
  assert.deepEqual(state.machine, { kind: "flow_complete" });
  assert.deepEqual(state.position.delivered, LIGHTWEIGHT_STAGES.map(stage => stage.id));
  assert.equal(state.openCall, null);
  assert.equal(h.fetch.count, 28);
  assert.equal(requests.length, 28);
  assert.equal(new Set(requests.map(request => request.callId)).size, 28, "no duplicated producer call id");
  assert.deepEqual(requests.map(request => request.stageId), expectedStages);
  assert.deepEqual(budgetFields(await store.readJson<ControlFile>("control.json")), budgetFields(initialControl));
  const deliveries: DeliveryRecord[] = [];
  for (const stage of LIGHTWEIGHT_STAGES) {
    const actual = await store.readJson<DeliveryRecord>(`${stageDirectory(stage.id)}/delivery.json`);
    deliveries.push(actual);
    assert.equal(actual.incomplete, false);
    const raw = await store.readText(actual.rawAnswerPaths.at(-1)!);
    assert.equal(raw, delivery(stage.id), `${stage.id}: the actual raw delivery is unchanged`);
    assert.equal((actual.pieces ?? []).map(piece => raw.slice(piece.start, piece.end)).join(""), raw, `${stage.id}: lossless engine splitting`);
  }
  const metas = await Promise.all(requests.map(request => store.readJson<CallMeta>(callPaths(request.callId).meta)));
  for (const [index, request] of requests.entries()) {
    assert.equal(metas[index].stageId, request.stageId);
    assert.equal(metas[index].status, "received");
    assert.deepEqual(metas[index].history.map(entry => entry.status), ["prepared", "sent", "received"]);
    assert.equal(await store.readText(callPaths(request.callId).answer), expectedAnswers.get(request.callId));
    assert.equal(h.fetch.bodies[index].body.messages[0].content, request.requestText);
  }
  const rounds = await readRounds(store);
  for (const stage of roundStages) {
    const stageRequests = requests.filter(request => request.stageId === stage);
    assert.equal(stageRequests.length, 2);
    assert.deepEqual(rounds.byStage[stage]?.answers.map(round => [round.callId, round.entries, round.executable, round.rejected, round.refunded]),
      [[stageRequests[0].callId, stage === "programming_plan" ? 2 : 1, stage === "programming_plan" ? 2 : 1, 0, null]]);
    const followup = metas.find(meta => meta.callId === stageRequests[1].callId)!;
    assert.equal(followup.plan?.afterToolRound, stageRequests[0].callId);
    assert.equal(followup.wrapUp, "rounds_exhausted");
    assert.deepEqual(followup.offeredTools, []);
    assert.ok(stageRequests[1].requestText.includes("The supplementary rounds of this stage are used up (1 of 1)."));
    assert.ok(stageRequests[1].requestText.includes("No tools are offered in this request."));
    for (const op of operations.filter(value => value.operation.stageId === stage))
      assert.ok(stageRequests[1].requestText.includes(op.result.summary), `${stage}: actual tool result is returned, not an invented result`);
  }
  assert.deepEqual(Object.keys(rounds.byStage).sort(), [...roundStages].sort());
  assert.deepEqual(operations.map(value => [value.operation.stageId, value.operation.tool, value.result.outcome]), [
    ["source_resolution_digest", "acquire", "not_obtained"], ["programming_plan", "write_file", "completed"],
    ["programming_plan", "write_file", "completed"], ["program_execution", "python", "completed"],
  ]);
  assert.equal(sourceRequests.length, 1);
  const registry = await readFileRegistry(store), data = registry.find(file => file.path === DATA && file.status === "in_use"), figure = registry.find(file => file.path === FIGURE && file.status === "in_use");
  assert.equal(data?.origin, "model_written");
  assert.equal(figure?.origin, "program_output");
  assert.ok(figure?.execution?.recordPath);
  const execution = await store.readJson<ExecutionRecord>(figure!.execution!.recordPath);
  assert.deepEqual([execution.status, execution.exitCode, execution.operation.stageId], ["completed", 0, "program_execution"]);
  assert.equal(execution.interpreter?.path, python);
  assert.equal(await store.readText(DATA), MODEL_DATA);
  assert.equal(await store.readText(PROGRAM_PATH), PROGRAM);
  assert.equal(await store.readText(RESULT), "actual_value\n2.0\n");
  assert.deepEqual((await store.readBytes(FIGURE)).subarray(0, 8), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  const usage = await readUsage(store);
  assert.deepEqual([usage.calls.sent, usage.tokens.callsWithUsage, usage.tokens.input, usage.tokens.output], [28, 28, 84, 140]);
  await assertInvariants(root);
  await assertRequestRecords(root, requests);
  await assertExecutionCorrespondence(root);
  for (const request of requests.filter(value => ["computation_review", "evidence_synthesis", "manuscript_draft", "manuscript_review", "journal_fit_review", "final_report"].includes(value.stageId))) {
    const inputs = await store.readJson<InputInventory>(callPaths(request.callId).inputs);
    const summary = inputs.entries.find(entry => entry.role === "records_summary");
    assert.ok(summary && summary.delivery === "provided" && summary.level === 2);
    const bytes = await store.readText(summary.path);
    assert.ok(request.requestText.includes(bytes.trimEnd()));
    assert.ok(bytes.includes(executionPaths(execution.execId).record));
    assert.ok(bytes.includes("not_obtained"));
  }
  for (const request of requests.filter(value => ["manuscript_review", "journal_fit_review", "final_report"].includes(value.stageId)))
    for (const original of [ORIGINAL, SOURCE_LIMIT, NEGATIVE, WITHDRAWAL]) assert.ok(request.requestText.includes(original), `${request.stageId}: exact honest limitation survives`);
  const events = await readJsonLines<RunEvent>(root, "run/events.jsonl");
  assert.deepEqual(events.filter(event => ["rejection", "technical_pause", "local_defect"].includes(event.kind)), [], "honest negatives create no science gate");
  assert.deepEqual(events.filter(event => event.class === "format_or_representation"), []);
  const readingStatuses: PdfStageStatus[] = [];
  for (const stage of LIGHTWEIGHT_STAGES) {
    const status = await readPdfStatus(store, stage.id);
    assert.ok(status);
    assert.equal(status.status, "available", `${stage.id}: ${status.attempts.at(-1)?.error}`);
    assert.equal(status.attempts.length, 1, `${stage.id}: no retry was needed`);
    assert.deepEqual(status.attempts[0].missingCharacters ?? [], []);
    assert.ok(status.current?.pdfPath);
    assert.equal((await store.readBytes(status.current.pdfPath)).subarray(0, 5).toString("ascii"), "%PDF-");
    readingStatuses.push(status);
  }
  const manuscriptStatuses = await Promise.all((["manuscript_draft", "manuscript_review"] as const).map(async stage => {
    const status = await readManuscriptPdfStatus(store, stage);
    assert.ok(status);
    assert.equal(status.status, "available", `${stage}: ${status.attempts.at(-1)?.error}`);
    assert.equal(status.attempts.length, 1);
    return status;
  }));
  assert.deepEqual(manuscriptStatuses.map(status => status.attempts[0].format), ["markdown", "revtex"]);
  assert.equal(compiles.length, 27, "all 25 reading PDFs plus actual Markdown and REVTeX manuscript compiles are automatic");
  assert.ok(compiles.every(compile => compile.endedAt && (compile.pdfBytes ?? 0) > 0 && compile.failure === null && !compile.error));
  const finalPdf = await store.readBytes(readingStatuses.at(-1)!.current!.pdfPath!);
  const parser = new PDFParse({ data: finalPdf });
  let finalText: TextResult;
  try { finalText = await parser.getText(); } finally { await parser.destroy(); }
  assert.ok(finalText.total > 0);
  const compact = finalText.text.replace(/\s+/g, "");
  for (const text of [FINAL_MARKER, "ACTUAL-NEGATIVE", "2.0", "SOURCE-NOT-OBTAINED", "CURRENT-WITHDRAWAL", "Final Report"])
    assert.ok(compact.includes(text.replace(/\s+/g, "")), `${text}: actual Final PDF text, not only a fake header`);
  if (evidence) await fs.writeFile(path.join(evidence, "final-reading-text.txt"), finalText.text, { flag: "wx" });
  const localIndex = await readLocalConclusionIndex(store);
  assert.equal(localIndex.unreadableLines, 0);
  assert.ok(localIndex.lines.length >= 1, "the service generated its local Final without a direct helper sync");
  assert.deepEqual(localIndex.lines.map(line => line.n), Array.from({ length: localIndex.lines.length }, (_, index) => index + 1));
  for (const historic of localIndex.lines) {
    assert.ok(["pdf", "operation"].includes(historic.trigger), "every preserved version came from the actual service lifecycle");
    assert.deepEqual(historic.frDelivery, { deliveredAt: deliveries.at(-1)!.deliveredAt, callIds: deliveries.at(-1)!.callIds,
      bodyPath: deliveries.at(-1)!.bodyPath, inherited: false });
    assert.equal(historic.sha256, digest(await store.readText(historic.path)));
    assert.match(historic.factsSha256, /^[a-f0-9]{64}$/);
  }
  const line = localIndex.lines.at(-1)!, local = await store.readText(line.path);
  assert.ok(local.includes("25 of 25 available") && local.includes("2 of 2 available"));
  assert.ok(local.includes(DATA) && local.includes(FIGURE));
  assert.match(local, /### B\.4 Execution records\s+1 execution record in run\/executions\//, "local Final points to the actual execution directory, not an invented individual row");
  for (const stage of ["source_resolution_digest", "computation_review", "evidence_synthesis", "final_report"] as const) {
    const actual = deliveries.find(value => value.stageId === stage)!;
    assert.ok(local.includes(actual.bodyPath));
    assert.ok(actual.issuesAndRevisions.path && local.includes(actual.issuesAndRevisions.path));
  }
  assert.equal(h.fetch.count, 28, "PDF and local Final added no author request");
  result = { outcome: "assertions_passed", fixture: FIXTURE, sourceAtStart, startedAt, endedAt: new Date().toISOString(), elapsedMs: performance.now() - started,
    taskId, singleAutoCalls: publicCalls.filter(call => call.method === "setAuto").length, pageRequests: 0, httpListenerStarted: false,
    delivered: state.position.delivered, scriptedProviderCalls: requests.length, sourceInjectedAttempts: sourceRequests.length,
    actualTools: operations.map(value => ({ opId: value.operation.opId, stageId: value.operation.stageId, tool: value.operation.tool, outcome: value.result.outcome })),
    realPython: python, realPythonRuns: 1, actualValue: "2.0", unchangedCriterion: ORIGINAL, realXeLaTeX: texVersion, compileCalls: 27,
    readingPdfs: 25, manuscriptPdfs: 2, finalPdfPages: finalText.total, localFinalVersions: localIndex.lines.length, localFinalHistory: localIndex.lines,
    warning: "Public Service only; no HTTP route test is claimed. Synthetic deterministic engineering only. Not model science validity, blind-author readiness, K1 performance, or complete release acceptance." };
  record("all_assertions_passed");
  t.diagnostic(`${FIXTURE}: one Auto; 25/25; 28 provider calls; 4 real tool operations; actual Python once; 27 real compiles; ${(performance.now() - started).toFixed(1)} ms`);
});


