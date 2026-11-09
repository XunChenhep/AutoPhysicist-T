// Cross-version test, phase A (M7: 0.2.0 -> 0.3.0; README.md in this directory): creates tasks with the OLD build and
// leaves them mid-run. Run by run.mjs inside an export of the previous commit (git archive), so every module below is
// that build's own: tsx phaseA.mts <treeRoot> <tasksRoot> <label>. Engineering fixture only: synthetic text, no
// research, no model call. Kept in the repository (M7 review) so that phase A can be run again from any commit.
//   P: stages 1-9 delivered (tool rounds in 2, 5 and 9; before M7 an operation record keeps its output inside), the first
//      call of stage 10 prepared by the old build and held by the hard budget;
//   R: stages 1-8 delivered; stage 9 has one tool round, then its next request is rejected for length twice (context_rejected);
//   S: a user upload registered by the old build (run/files.jsonl as it writes it); stage 1 delivered, the first call of
//      stage 2 prepared by the old build and held by the hard budget;
//   M (M10a part B, the shape of the M9 task): stages 1-4 delivered with tool rounds in stages 1, 2 and 4, waiting at the
//      stop boundary after literature_survey (position idea_generation, nothing of stage 5 prepared).
//   N (M11a part C, the shape of the M10b task of run-02): stages 1-8 delivered with tool rounds, a request of Research
//      Contract stopped in flight (sent_after_stop) and taken up through retry_after_check, reading versions made and those
//      of stages 2-4 regenerated, waiting at the stop boundary after Research Contract (position data_need_check).
//   O (M12a part D, the shape of the M11b task of run-09): only from a build that executes programs (tools/python.ts, definition
//      0.6.0): stages 1-16 delivered, Derivation Execution and Derivation Review with program runs (records made before copies,
//      receipts or the budget existed), control.json as that build writes it, reading versions made, waiting at the stop
//      boundary after Calculation-Need Check (position programming_plan).
//   Q (M13a part F, the shape of the M12b task of run-10): only from a build that keeps execution receipts (definition 0.7.0):
//      stages 1-21 delivered, Program Data Preparation, Program Execution and Computation Review with program runs (receipts and
//      copies kept), reading versions made, waiting at the stop boundary after Evidence Synthesis (position manuscript_draft).
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

interface Machine { kind: string; cause?: string; exits?: string[] }
interface View { machine: Machine; position?: { delivered: string[] } | null; openCall?: unknown }
interface Engine {
  getState(): Promise<View>;
  advance(): Promise<{ rejection?: unknown; view: View }>;
  setRequestLimit(limit: number | null): Promise<unknown>;
  setStopBoundary(stageId: string | null): Promise<unknown>;
}
interface SentRequest { callId: string; stageId: string; requestText: string }

const [treeRoot, tasksRoot, label] = process.argv.slice(2);
if (!treeRoot || !tasksRoot || !label) throw new Error("usage: phaseA.mts <treeRoot> <tasksRoot> <label>");
const mod = async (relative: string) => import(pathToFileURL(path.join(treeRoot, relative)).href);
const { LightweightEngine } = await mod("server/src/lightweight/engine.ts");
const { ProviderFailure } = await mod("server/src/lightweight/types.ts");
const { registrationLine } = await mod("server/src/lightweight/userFiles.ts");
const { LIGHTWEIGHT_FLOW, LIGHTWEIGHT_FLOW_CONTENT_SHA256 } = await mod("server/src/generated/lightweightFlow.generated.ts");
const { constructedAnswer } = await mod("server/tests/lightweight/helpers/constructed.ts");
const { ScriptedTools, toolBlock } = await mod("server/tests/lightweight/helpers/scriptedTools.ts");
const { stageIndex } = await mod("server/src/lightweight/stages.ts");

const TOOL_STAGES = new Set([2, 5, 9]);
const readJson = async (root: string, relative: string): Promise<Record<string, unknown>> => JSON.parse(await fs.readFile(path.join(root, relative), "utf8"));

/** Old-build provider: a tool round on the first request of stages 2, 5 and 9; otherwise a constructed delivery. */
function provider(rejectAfterToolRoundAt: number | null) {
  const requests: { callId: string; stageId: string; text: string }[] = [];
  return {
    requests,
    async send(request: SentRequest) {
      requests.push({ callId: request.callId, stageId: request.stageId, text: request.requestText });
      const number = stageIndex(request.stageId) + 1;
      const hasRound = request.requestText.includes("## Tool rounds of this stage");
      const toolsOffered = /\n- read_file: /.test(request.requestText);
      if (number === rejectAfterToolRoundAt && hasRound) throw new ProviderFailure("context_rejected", "HTTP 413: request too large (cross-version fixture)", 413);
      if (TOOL_STAGES.has(number) && toolsOffered && !hasRound) return { text: toolBlock([{ tool: "read_file", path: "run/user-goal.md" }]), finishReason: "stop", usage: { inputTokens: 1, outputTokens: 1 } };
      return constructedAnswer(request);
    },
  };
}

async function summary(root: string, engine: Engine, sent: { callId: string }[]) {
  const view = await engine.getState();
  const callIds = (await fs.readdir(path.join(root, "calls"))).filter(name => name.startsWith("call-")).sort();
  const calls = [];
  for (const callId of callIds) {
    const meta = await readJson(root, `calls/${callId}/meta.json`);
    calls.push({ callId, stageId: meta.stageId, status: meta.status, definitionVersion: meta.definitionVersion, sentWith: (meta.sentWith as { definitionVersion?: string } | undefined)?.definitionVersion ?? null });
  }
  return { root, taskId: path.basename(root), machine: view.machine, delivered: view.position?.delivered ?? [], openCall: view.openCall, sentCount: sent.length, calls };
}

async function drive(engine: Engine, name: string) {
  for (let step = 0; step < 14; step++) {
    const result = await engine.advance();
    if (result.rejection) throw new Error(`${name} advance rejected: ${JSON.stringify(result.rejection)}`);
    if (result.view.machine.kind === "technical_pause") break;
  }
}

const out: { label: string; treeRoot: string; definitionVersion: string; contentSha256: string; tasks: Record<string, unknown> } = {
  label, treeRoot, definitionVersion: LIGHTWEIGHT_FLOW.version, contentSha256: LIGHTWEIGHT_FLOW_CONTENT_SHA256, tasks: {},
};
await fs.mkdir(tasksRoot, { recursive: true });
const goal = { focusOrExclusions: `Cross-version fixture ${label}: no research.` };
const note = `Cross-version fixture research note (${LIGHTWEIGHT_FLOW.version} build). Not research.\n`;

// Task P.
{
  const root: string = await LightweightEngine.createTask(tasksRoot, { researchNote: note, userGoal: goal });
  const p = provider(null);
  const engine: Engine = await LightweightEngine.open(root, { provider: p, tools: new ScriptedTools() });
  await engine.setRequestLimit(12);
  await drive(engine, "P");
  out.tasks.prepared = await summary(root, engine, p.requests);
}

// Task R.
{
  const root: string = await LightweightEngine.createTask(tasksRoot, { researchNote: note, userGoal: goal });
  const p = provider(9);
  const engine: Engine = await LightweightEngine.open(root, { provider: p, tools: new ScriptedTools() });
  await drive(engine, "R");
  out.tasks.rejected = await summary(root, engine, p.requests);
}

// Task S.
{
  const fileId = `file-${randomUUID()}`;
  const upload = `uploads/${fileId}/fixture-paper.tex`;
  const bytes = Buffer.from("\\documentclass{article}\n\\begin{document}\nCross-version fixture source: $E = mc^2$ (not research).\n\\end{document}\n", "utf8");
  const line = registrationLine({ fileId, path: upload, originalName: "fixture-paper.tex", mediaType: "text/x-tex", bytes, at: new Date().toISOString(), note: "Cross-version fixture upload (old build)." });
  const root: string = await LightweightEngine.createTask(tasksRoot, { researchNote: note, userGoal: goal,
    extraFiles: [{ path: upload, content: bytes }, { path: "run/files.jsonl", content: `${JSON.stringify(line)}\n` }] });
  const p = provider(null);
  const engine: Engine = await LightweightEngine.open(root, { provider: p, tools: new ScriptedTools() });
  await engine.setRequestLimit(1);
  await drive(engine, "S");
  out.tasks.sourceFiles = { ...(await summary(root, engine, p.requests)), upload, uploadSha256: line.sha256 };
}

// Task M (the M9 shape): Source 1-4 with tool rounds in 1, 2 and 4, then the stop boundary before idea_generation.
{
  const root: string = await LightweightEngine.createTask(tasksRoot, { researchNote: "", userGoal: goal });
  const requests: { callId: string; stageId: string; text: string }[] = [];
  const m9 = {
    requests,
    async send(request: SentRequest) {
      requests.push({ callId: request.callId, stageId: request.stageId, text: request.requestText });
      const number = stageIndex(request.stageId) + 1;
      if ([1, 2, 4].includes(number) && /\n- read_file: /.test(request.requestText) && !request.requestText.includes("## Tool rounds of this stage"))
        return { text: toolBlock([{ tool: "read_file", path: "run/user-goal.md" }]), finishReason: "stop", usage: { inputTokens: 1, outputTokens: 1 } };
      return constructedAnswer(request);
    },
  };
  const engine: Engine = await LightweightEngine.open(root, { provider: m9, tools: new ScriptedTools() });
  await engine.setStopBoundary("literature_survey");
  for (let step = 0; step < 8 && !(await engine.getState()).position?.delivered.includes("literature_survey"); step++) {
    const result = await engine.advance();
    if (result.rejection) throw new Error(`M advance rejected: ${JSON.stringify(result.rejection)}`);
  }
  out.tasks.m9Shape = await summary(root, engine, m9.requests);
}

// Task N (M11a part C, definition 0.6.0; the shape of the M10b task of run-02): Source 1-4 and Idea 5-8 delivered with tool rounds
// in stages 1, 2, 4, 6, 7 and 8; the second request of Research Contract stopped by the user while in flight (sent_after_stop, no
// answer), then resumed (call_outcome_unknown) and taken up through the exit retry_after_check, a new call of the stage answering;
// waiting at the stop boundary after Research Contract (position data_need_check). The reading versions of every delivered stage
// are made by this build's PDF queue with its fake compiler, and those of stages 2-4 regenerated once. Phase B copies the task
// into another tasks root (as a carry does) and continues it under the new build into Data-Need Check.
{
  const root: string = await LightweightEngine.createTask(tasksRoot, { researchNote: "", userGoal: goal });
  const requests: { callId: string; stageId: string; text: string }[] = [];
  const rounds: Record<number, number> = { 1: 1, 2: 1, 4: 1, 6: 2, 7: 1, 8: 1 };
  let hung: SentRequest | null = null;
  let signalHung!: () => void;
  const hungNow = new Promise<void>(resolve => { signalHung = resolve; });
  const run02 = {
    requests,
    async send(request: SentRequest & { signal?: AbortSignal }) {
      requests.push({ callId: request.callId, stageId: request.stageId, text: request.requestText });
      const number = stageIndex(request.stageId) + 1;
      const done = (request.requestText.match(/^### Tool round \d+ \(answer of call/gm) ?? []).length;
      // The request after Research Contract's tool round is left in flight until the user stops it (M10b req-0011).
      if (number === 8 && done === 1 && !hung) {
        hung = request;
        signalHung();
        return new Promise((_resolve, reject) => { request.signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted by the stop"), { name: "AbortError" })), { once: true }); });
      }
      if (/\n- read_file: /.test(request.requestText) && done < (rounds[number] ?? 0))
        return { text: toolBlock([{ tool: "read_file", path: "run/user-goal.md" }]), finishReason: "stop", usage: { inputTokens: 1, outputTokens: 1 } };
      return constructedAnswer(request);
    },
  };
  const engine: Engine & { stop(): Promise<unknown>; resume(): Promise<{ view: View }>; executeExit(exit: string): Promise<{ rejection?: unknown; view: View }> } =
    await LightweightEngine.open(root, { provider: run02, tools: new ScriptedTools(), stopGraceMs: 10 });
  await engine.setStopBoundary("research_target_contract");
  for (let step = 0; step < 40 && !hung; step++) {
    const operation = engine.advance();
    const first = await Promise.race([operation.then(result => ({ result })), hungNow.then(() => "hung" as const)]);
    if (first === "hung") { await engine.stop(); await operation; break; }
    if (first.result.rejection) throw new Error(`N advance rejected: ${JSON.stringify(first.result.rejection)}`);
  }
  if (!hung) throw new Error("N: the request of Research Contract to stop was never sent");
  const closedCall = (hung as SentRequest).callId;
  const resumed = await engine.resume();
  if (resumed.view.machine.kind !== "technical_pause" || resumed.view.machine.cause !== "call_outcome_unknown") throw new Error(`N: resume did not pause as call_outcome_unknown: ${JSON.stringify(resumed.view.machine)}`);
  const exited = await engine.executeExit("retry_after_check");
  if (exited.rejection) throw new Error(`N: exit refused: ${JSON.stringify(exited.rejection)}`);
  for (let step = 0; step < 8 && !(await engine.getState()).position?.delivered.includes("research_target_contract"); step++) {
    const result = await engine.advance();
    if (result.rejection) throw new Error(`N advance rejected: ${JSON.stringify(result.rejection)}`);
  }
  // Reading versions by this build's queue (fake compiler), then those of stages 2-4 made again (M10b F8, regenerate).
  const { PdfQueue } = await mod("server/src/lightweight/render/queue.ts");
  const { FakeCompiler } = await mod("server/tests/lightweight/helpers/lightweightHttp.ts");
  const queue = new PdfQueue({ compiler: new FakeCompiler().compile });
  await queue.enqueueDelivered(root);
  await queue.idle();
  for (const stageId of ["source_resolution_digest", "source_formula_ledger", "literature_survey"]) queue.enqueue(root, stageId, "regenerate");
  await queue.idle();
  queue.dispose();
  const presentations: Record<string, number> = {};
  for (const stageId of (await engine.getState()).position?.delivered ?? []) {
    const status = await readJson(root, `presentations/${String(stageIndex(stageId) + 1).padStart(2, "0")}-${stageId}/status.json`).catch(() => null) as { attempts?: unknown[] } | null;
    presentations[stageId] = status?.attempts?.length ?? 0;
  }
  out.tasks.m10bShape = { ...(await summary(root, engine, run02.requests)), closedCall, presentations };
}

// Task O (M12a part D; the shape of the M11b task of run-09 that M12b carries): only a build with program execution (M11a, definition
// 0.6.0) can make it; an older build records that it was not made. Stages 1-16 delivered by this build; Derivation Execution runs two
// programs (one script rewritten after its run) and Derivation Review one, through the build's own program execution over fake
// processes, with write_file and the source tools (a transport that refuses every request); the records summary of that build;
// waiting at the stop boundary after Calculation-Need Check. Reading versions made by this build's PDF queue (fake compiler).
// Phase B copies it into another tasks root and continues it through Evidence Synthesis under the new build (check (i)).
const programExecution = await fs.access(path.join(treeRoot, "server/src/lightweight/tools/python.ts")).then(() => true, () => false);
if (!programExecution) out.tasks.run09Shape = { notMade: `the build of ${label} has no program execution (tools/python.ts), so the shape of run-09 cannot be made` } as never;
else {
  const { FakePrograms } = await mod("server/tests/lightweight/helpers/fakePrograms.ts");
  const { CompositeTools } = await mod("server/src/lightweight/tools/composite.ts");
  const { SourceTools } = await mod("server/src/lightweight/tools/sources.ts");
  const { generateRecordsSummary } = await mod("server/src/lightweight/recordsSummary.ts");
  const { forgetProgramRuntime } = await mod("server/src/lightweight/tools/python.ts");
  forgetProgramRuntime?.();
  const root: string = await LightweightEngine.createTask(tasksRoot, { researchNote: "", userGoal: goal });
  const programs = new FakePrograms();
  programs.script = (entrypoint: string) => (entrypoint.endsWith("limit.py") ? { stdout: "limit holds\n", stderr: "a warning\n", files: { "limit.csv": "n,value\n1,0.5\n" }, exit: 0 }
    : entrypoint.endsWith("series.py") ? { stdout: "series, first version\n", files: { "series.csv": "k,v\nseries,1\n" }, exit: 0 }
      : { stdout: "checked\n", files: { "check.csv": "k,v\ncheck,1\n" }, exit: 0 });
  const refusing = (async () => { throw new Error("cross-version fixture: no network"); }) as typeof fetch;
  const tools = new CompositeTools([new SourceTools({ cacheRoot: null, fetch: refusing, retryDelaysMs: [] }), programs.tools()]);
  const rounds: Record<string, unknown[]> = {
    derivation_execution: [{ tool: "write_file", path: "working/limit.py", content: "print('limit')\n" }, { tool: "python", entrypoint: "working/limit.py" },
      { tool: "write_file", path: "working/series.py", content: "print('series, first version')\n" }, { tool: "python", entrypoint: "working/series.py" },
      { tool: "write_file", path: "working/series.py", content: "print('series, second version')\n" }],
    derivation_review: [{ tool: "write_file", path: "working/check.py", content: "print('check')\n" }, { tool: "python", entrypoint: "working/check.py" }],
  };
  const requests: { callId: string; stageId: string; text: string }[] = [];
  const run09 = {
    requests,
    async send(request: SentRequest) {
      requests.push({ callId: request.callId, stageId: request.stageId, text: request.requestText });
      const round = rounds[request.stageId];
      if (round && /\n- python: /.test(request.requestText) && !request.requestText.includes("## Tool rounds of this stage"))
        return { text: toolBlock(round), finishReason: "stop", usage: { inputTokens: 1, outputTokens: 1 } };
      return constructedAnswer(request);
    },
  };
  const engine: Engine = await LightweightEngine.open(root, { provider: run09, tools, recordsSummary: generateRecordsSummary });
  await engine.setStopBoundary("calculation_need_check");
  for (let step = 0; step < 24 && !(await engine.getState()).position?.delivered.includes("calculation_need_check"); step++) {
    const result = await engine.advance();
    if (result.rejection) throw new Error(`O advance rejected: ${JSON.stringify(result.rejection)}`);
    if (result.view.machine.kind === "technical_pause") throw new Error(`O paused: ${JSON.stringify(result.view.machine)}`);
  }
  const { PdfQueue } = await mod("server/src/lightweight/render/queue.ts");
  const { FakeCompiler } = await mod("server/tests/lightweight/helpers/lightweightHttp.ts");
  const queue = new PdfQueue({ compiler: new FakeCompiler().compile });
  await queue.enqueueDelivered(root);
  await queue.idle();
  queue.dispose();
  const executions = [];
  for (const execId of (await fs.readdir(path.join(root, "run/executions")).catch(() => [] as string[])).sort()) {
    const record = await readJson(root, `run/executions/${execId}/record.json`);
    executions.push({ execId, stageId: (record.operation as { stageId?: string }).stageId, entrypoint: record.entrypoint, status: record.status,
      hasCopy: record.entrypointCopy !== undefined, hasReceipt: record.receipt !== undefined });
  }
  const control = await readJson(root, "control.json");
  out.tasks.run09Shape = { ...(await summary(root, engine, run09.requests)), executions, controlKeys: Object.keys(control).sort() };
}

// Task Q (M13a part F; the shape of the M12b task of run-10 that M13b carries): only a build that keeps execution receipts (M12a, definition
// 0.7.0) can make it; an older build records that it was not made. Stages 1-21 delivered by this build; Program Data Preparation, Program
// Execution and Computation Review run programs through the build's own program execution over fake processes (receipts and copies kept),
// with write_file and the source tools (a transport that refuses every request); the records summary of that build; waiting at the stop
// boundary after Evidence Synthesis (position manuscript_draft). Reading versions made by this build's PDF queue (fake compiler). Phase B
// copies it into another tasks root and continues it through the Final Report under the new build (check (j)).
const [major, minor] = String(LIGHTWEIGHT_FLOW.version).split(".").map(Number);
if (!programExecution || (major === 0 && minor < 7))
  out.tasks.run10Shape = { notMade: `the build of ${label} (definition ${LIGHTWEIGHT_FLOW.version}) keeps no execution receipts, so the shape of run-10 cannot be made` } as never;
else {
  const { FakePrograms } = await mod("server/tests/lightweight/helpers/fakePrograms.ts");
  const { CompositeTools } = await mod("server/src/lightweight/tools/composite.ts");
  const { SourceTools } = await mod("server/src/lightweight/tools/sources.ts");
  const { generateRecordsSummary } = await mod("server/src/lightweight/recordsSummary.ts");
  const { forgetProgramRuntime } = await mod("server/src/lightweight/tools/python.ts");
  forgetProgramRuntime?.();
  const root: string = await LightweightEngine.createTask(tasksRoot, { researchNote: "", userGoal: goal });
  const programs = new FakePrograms();
  programs.script = (entrypoint: string) => (entrypoint.endsWith("prep.py") ? { stdout: "prepared\n", files: { "prep.csv": "k,v\nprep,1\n" }, exit: 0 }
    : { stdout: "main ran\n", stderr: "a warning\n", files: { "result.csv": "k,v\nmain,1\n" }, exit: 0 });
  const refusing = (async () => { throw new Error("cross-version fixture: no network"); }) as typeof fetch;
  const tools = new CompositeTools([new SourceTools({ cacheRoot: null, fetch: refusing, retryDelaysMs: [] }), programs.tools()]);
  const rounds: Record<string, unknown[]> = {
    program_data_preparation: [{ tool: "write_file", path: "working/prep.py", content: "print('prep')\n" }, { tool: "python", entrypoint: "working/prep.py" }],
    program_execution: [{ tool: "write_file", path: "working/main.py", content: "print('main')\n" }, { tool: "python", entrypoint: "working/main.py" }],
    computation_review: [{ tool: "python", entrypoint: "working/main.py" }],
  };
  const requests: { callId: string; stageId: string; text: string }[] = [];
  const run10 = {
    requests,
    async send(request: SentRequest) {
      requests.push({ callId: request.callId, stageId: request.stageId, text: request.requestText });
      const round = rounds[request.stageId];
      if (round && /\n- python: /.test(request.requestText) && !request.requestText.includes("## Tool rounds of this stage"))
        return { text: toolBlock(round), finishReason: "stop", usage: { inputTokens: 1, outputTokens: 1 } };
      return constructedAnswer(request);
    },
  };
  const engine: Engine = await LightweightEngine.open(root, { provider: run10, tools, recordsSummary: generateRecordsSummary });
  await engine.setStopBoundary("evidence_synthesis");
  for (let step = 0; step < 40 && !(await engine.getState()).position?.delivered.includes("evidence_synthesis"); step++) {
    const result = await engine.advance();
    if (result.rejection) throw new Error(`Q advance rejected: ${JSON.stringify(result.rejection)}`);
    if (result.view.machine.kind === "technical_pause") throw new Error(`Q paused: ${JSON.stringify(result.view.machine)}`);
  }
  const { PdfQueue } = await mod("server/src/lightweight/render/queue.ts");
  const { FakeCompiler } = await mod("server/tests/lightweight/helpers/lightweightHttp.ts");
  const queue = new PdfQueue({ compiler: new FakeCompiler().compile });
  await queue.enqueueDelivered(root);
  await queue.idle();
  queue.dispose();
  const executions = [];
  for (const execId of (await fs.readdir(path.join(root, "run/executions")).catch(() => [] as string[])).sort()) {
    const record = await readJson(root, `run/executions/${execId}/record.json`);
    executions.push({ execId, stageId: (record.operation as { stageId?: string }).stageId, entrypoint: record.entrypoint, status: record.status, hasReceipt: typeof record.receipt === "string" });
  }
  const presentations: Record<string, string | null> = {};
  for (const stageId of (await engine.getState()).position?.delivered ?? []) {
    const status = await readJson(root, `presentations/${String(stageIndex(stageId) + 1).padStart(2, "0")}-${stageId}/status.json`).catch(() => null) as { attempts?: { renderer?: string }[] } | null;
    presentations[stageId] = status?.attempts?.at(-1)?.renderer ?? null;
  }
  out.tasks.run10Shape = { ...(await summary(root, engine, run10.requests)), executions, presentations };
}

const target = path.join(tasksRoot, `phaseA-${label}.json`);
await fs.writeFile(target, `${JSON.stringify(out, null, 2)}\n`);
console.log(JSON.stringify(out, (key, value) => (key === "calls" ? `${value.length} calls` : value), 2));
