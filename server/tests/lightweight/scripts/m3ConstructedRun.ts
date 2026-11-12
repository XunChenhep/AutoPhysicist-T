// Stop-point evidence for engine core M3 (implementation plan M3 停点: the delivered directory tree of
// the constructed run, events counted by cause, and the state JSON of every pause and exit). Offline:
// scripted raw-text author and scripted tools, no model call, no network. Every task lives in a
// temporary directory with the prefix below and is removed at the end.
//   npx tsx tests/lightweight/scripts/m3ConstructedRun.ts <output directory>
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { discardTaskRuntime } from "../../../src/lightweight/control.js";
import { LightweightEngine, type EngineOptions } from "../../../src/lightweight/engine.js";
import { readRunRecords, type RunEvent } from "../../../src/lightweight/events.js";
import { currentBuildIdentity } from "../../../src/lightweight/identity.js";
import { FileRunStore } from "../../../src/lightweight/store.js";
import { TECHNICAL_PAUSE_EXITS, ProviderFailure, type PauseExitId, type ProviderRequest, type TechnicalPauseCause } from "../../../src/lightweight/types.js";
import { constructedAnswer } from "../helpers/constructed.js";
import { ScriptedProvider, syntheticAnswer } from "../helpers/scriptedProvider.js";
import { ScriptedTools, structuredAnswer, toolBlock } from "../helpers/scriptedTools.js";

const PREFIX = "ap-m3-evidence-";
const output = path.resolve(process.argv[2] ?? "../output/lightweight-impl/M3/evidence");
const created: string[] = [];

async function newTaskRoot(options: Parameters<typeof LightweightEngine.createTask>[1] = {}): Promise<string> {
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), PREFIX));
  created.push(parent);
  return LightweightEngine.createTask(parent, { researchNote: "Constructed run: initial research note (no scientific content).\n", ...options });
}

async function tree(root: string): Promise<string[]> {
  const lines: string[] = [];
  const visit = async (relative: string, depth: number) => {
    const entries = (await fs.readdir(path.join(root, relative), { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const child = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) { lines.push(`${"  ".repeat(depth)}${entry.name}/`); await visit(child, depth + 1); }
      else lines.push(`${"  ".repeat(depth)}${entry.name} (${(await fs.stat(path.join(root, child))).size} B)`);
    }
  };
  await visit("", 0);
  return lines;
}

async function eventsByClass(root: string): Promise<Record<string, number>> {
  const { records } = await readRunRecords<RunEvent>(new FileRunStore(root), "run/events.jsonl");
  const counts: Record<string, number> = {};
  for (const event of records) {
    const key = `${event.class}/${event.kind}${"cause" in event ? `/${event.cause}` : ""}${"checkId" in event ? `/${event.checkId}` : ""}`;
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

const write = async (relative: string, value: unknown) => {
  const target = path.join(output, relative);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`, "utf8");
};

async function constructedRun(): Promise<void> {
  const root = await newTaskRoot({ userGoal: { focusOrExclusions: "Constructed engine fixture only." } });
  const provider = new ScriptedProvider(request => constructedAnswer(request));
  const engine = await LightweightEngine.open(root, { provider });
  await engine.setAuto(true);
  const started = Date.now();
  const done = await engine.runAuto();
  const store = new FileRunStore(root);
  await write("constructed-run/README.txt", [
    "构造运行（constructed）：脚本化原文提供方（只返回原文，引擎拆分），无工具，25 阶段。工程夹具，不含科研内容，未调用任何模型。",
    `task: ${path.basename(root)}`, `machine: ${JSON.stringify(done.view.machine)}`, `provider calls: ${provider.count}`, `wall time: ${Date.now() - started} ms`, "",
  ].join("\n"));
  await write("constructed-run/tree.txt", `${(await tree(root)).join("\n")}\n`);
  await write("constructed-run/events-by-class.json", await eventsByClass(root));
  for (const file of ["run/registry.json", "run/rounds.json", "run/user-goal.md", "run/anchor-research-note.md", "run/revision-record.md", "run/revision-record-index.jsonl", "run/state.json", "control.json"])
    await write(`constructed-run/${file.replaceAll("/", "__")}`, await store.readText(file));
  await write("constructed-run/stages__08-research_target_contract__delivery.json", await store.readText("stages/08-research_target_contract/delivery.json"));
  await write("constructed-run/stages__22-manuscript_draft__delivery.json", await store.readText("stages/22-manuscript_draft/delivery.json"));
}

async function toolStage(): Promise<void> {
  const root = await newTaskRoot();
  const tools = new ScriptedTools();
  const provider = new ScriptedProvider((request: ProviderRequest) => (request.requestText.includes("## Tool rounds of this stage")
    ? { text: structuredAnswer({ body: "Tool stage body.\n", note: "Note after the tool stage.\n", issues: ["An issue.\n"], files: [{ name: "../result.csv", content: "a\n1\n" }] }), finishReason: "stop" }
    : { text: toolBlock([{ tool: "read_file", path: "sources/a.txt" }, { tool: "read_file", path: "../escape.txt" }, { name: "search", q: "x", maxResults: 500, status: "done-ish" }]), finishReason: "stop" }));
  const engine = await LightweightEngine.open(root, { provider, tools });
  await engine.advance();
  const store = new FileRunStore(root);
  await write("tool-stage/tree.txt", `${(await tree(root)).join("\n")}\n`);
  await write("tool-stage/events-by-class.json", await eventsByClass(root));
  await write("tool-stage/rounds.json", await store.readText("run/rounds.json"));
  await write("tool-stage/delivery.json", await store.readText("stages/01-reference_intake/delivery.json"));
  await write("tool-stage/second-request.md", provider.requests[1].requestText);
}

interface PauseCase { cause: TechnicalPauseCause; options: () => EngineOptions; before?: (engine: LightweightEngine, root: string) => Promise<void>; input?: Partial<Record<PauseExitId, (root: string) => Promise<Record<string, unknown>>>> }

const failFirst = (times: number, failure: () => never) => new ScriptedProvider((request, number) => (number <= times ? failure() : syntheticAnswer(request)));
const pauseCases: PauseCase[] = [
  { cause: "provider_unavailable", options: () => ({ provider: failFirst(1, () => { throw new ProviderFailure("model_unavailable", "HTTP 400: unrecognized request error", 400); }) }) },
  { cause: "call_outcome_unknown", options: () => ({ provider: failFirst(1, () => { throw new Error("socket hang up after the request was written"); }) }),
    input: { import_manual_answer: async root => ({ callId: JSON.parse(await fs.readFile(path.join(root, "run/state.json"), "utf8")).openCall.callId, text: "Imported.\n", declaredAuthorKind: "operator" }) } },
  { cause: "storage_io", options: () => { let failed = false; return { provider: new ScriptedProvider(), store: { beforeWrite: (relative: string) => { if (!failed && relative.endsWith("delivery.json")) { failed = true; throw Object.assign(new Error("disk full"), { code: "ENOSPC" }); } } } }; } },
  { cause: "incomplete_after_wrapup", options: () => ({ provider: new ScriptedProvider((request, number) => (number <= 6 ? { text: `part ${number} `, finishReason: "length" } : syntheticAnswer(request))) }) },
  { cause: "context_rejected", options: () => ({ provider: failFirst(2, () => { throw new ProviderFailure("context_rejected", "HTTP 413: request too large", 413); }), toolsAvailable: true }),
    input: { retry_with_larger_model: async () => ({ modelId: "larger-declared-model" }) } },
  { cause: "local_exception", options: () => { let thrown = 0; return { provider: new ScriptedProvider(), hooks: { beforeCommit: () => { if (thrown < 2) { thrown++; throw new TypeError(`local failure ${thrown}`); } } } }; } },
  { cause: "hard_budget", options: () => ({ provider: new ScriptedProvider() }), before: async engine => { await engine.setRequestLimit(0); }, input: { adjust_budget: async () => ({ requestLimit: 5 }) } },
  { cause: "identity_mismatch", options: () => ({ provider: new ScriptedProvider(), build: { ...currentBuildIdentity(), flowId: "another-flow" } }) },
];

async function pausesAndExits(): Promise<void> {
  const summary: Record<string, unknown> = {};
  for (const item of pauseCases) {
    const exits: Record<string, unknown> = {};
    let paused: unknown = null;
    for (const exit of TECHNICAL_PAUSE_EXITS[item.cause] as readonly PauseExitId[]) {
      const root = await newTaskRoot();
      const options = item.options();
      const engine = await LightweightEngine.open(root, options);
      await item.before?.(engine, root);
      const view = (await engine.advance()).view;
      paused ??= view.machine;
      if (view.machine.kind !== "technical_pause" || !view.machine.exits.includes(exit)) { exits[exit] = { offered: false, machine: view.machine }; continue; }
      discardTaskRuntime(root);
      const healthy = new LightweightEngine(root, { ...options, hooks: undefined, store: undefined });
      const result = await healthy.executeExit(exit, (await item.input?.[exit]?.(root)) ?? {});
      exits[exit] = { offered: true, rejection: result.rejection ?? null, machine: result.view.machine, delivered: result.view.position?.delivered ?? null };
    }
    summary[item.cause] = { paused, exits };
    await write(`pauses/${item.cause}.json`, summary[item.cause]);
  }
  await write("pauses/summary.json", summary);
}

try {
  await fs.mkdir(output, { recursive: true });
  await constructedRun();
  await toolStage();
  await pausesAndExits();
  process.stdout.write(`M3 evidence written to ${output}\n`);
} finally {
  for (const directory of created) {
    if (path.dirname(directory) === path.resolve(os.tmpdir()) && path.basename(directory).startsWith(PREFIX)) await fs.rm(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  }
}
