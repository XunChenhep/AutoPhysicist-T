// Prompt bearing of the four Source stages under the current definition with the real source tools (implementation plan
// M7 acceptance "修订规程全项 … Source 四阶段的提示承载检查"; charter 5, 7.2). The real engine and the source tools of
// M7 (an injected transport that refuses every request: nothing leaves the process) drive Reference Intake, Source
// Resolution / Source Digest, Source Formula Ledger and Literature Survey with scripted answers (constructed). Every
// actual request is checked for what M7 changed: the tools offered are exactly those the executor carries out, each
// listed with the definition's own catalogue text (tools.catalogue, from 0.3.0 on); the rules quoted with them include the
// registry v1 limit entries; the user's source file (a task source file) is given complete at level two in stages
// 01-03 and by path in stage 04; a download that cannot be obtained comes back as "not obtained" with the upload hint,
// and the stage is delivered. Set LW_PROMPT_EVIDENCE to keep every request (source-NN-<id>-<k>.md). The test reads the
// version and the catalogue from the generated definition, so its name carries no version (M9 review: it said 0.3.0 under 0.4.0).
import "../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { LIGHTWEIGHT_CHECK_REGISTRY, LIGHTWEIGHT_FLOW } from "../../src/generated/lightweightFlow.generated.js";
import { callPaths } from "../../src/lightweight/calls.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import { stageIndex, type StageId } from "../../src/lightweight/stages.js";
import { SourceTools } from "../../src/lightweight/tools/sources.js";
import { checksForTool, type ToolName } from "../../src/lightweight/toolRequests.js";
import { registrationLine } from "../../src/lightweight/userFiles.js";
import { constructedAnswer } from "./helpers/constructed.js";
import { toolBlock } from "./helpers/scriptedTools.js";
import { assertInvariants, assertRequestRecords, newTask, readJson } from "./helpers/taskFixture.js";

const SOURCE_STAGES: readonly StageId[] = ["reference_intake", "source_resolution_digest", "source_formula_ledger", "literature_survey"];
const UPLOAD_TEXT = "\\documentclass{article}\n\\begin{document}\nPrompt-bearing fixture source (M7), not research: $a = b$.\n\\end{document}\n";
const refusingFetch = (async () => { throw new Error("prompt-bearing fixture: no network"); }) as typeof fetch;

test("Source stages 01-04 under the current definition with the real source tools: offered tools, catalogue text, registry rules, task source files and a not-obtained download, in every actual request (constructed)", async t => {
  const definition = LIGHTWEIGHT_FLOW as unknown as { version: string; stageTexts: Record<string, string>; tools: { catalogue: { name: string; description: string; params: { key: string; required: boolean; description: string }[]; example: unknown }[] } };
  const fileId = `file-${randomUUID()}`;
  const upload = `uploads/${fileId}/paper.tex`;
  const line = registrationLine({ fileId, path: upload, originalName: "paper.tex", mediaType: "text/x-tex", bytes: Buffer.from(UPLOAD_TEXT), at: "2026-09-26T00:00:00.000Z" });
  const { root } = await newTask(t, { extraFiles: [{ path: upload, content: UPLOAD_TEXT }, { path: "run/files.jsonl", content: `${JSON.stringify(line)}\n` }] });
  const tools = new SourceTools({ cacheRoot: null, fetch: refusingFetch, retryDelaysMs: [] });
  const requests: { callId: string; stageId: StageId; requestText: string }[] = [];
  const provider = {
    async send(request: { callId: string; stageId: StageId; requestText: string }) {
      requests.push(request);
      const round = request.requestText.includes("## Tool rounds of this stage");
      // Stage 02 asks for a download (it cannot be obtained here) and reads the upload; the other stages deliver at once.
      if (request.stageId === "source_resolution_digest" && !round)
        return { text: toolBlock([{ tool: "acquire", url: "2512.01836" }, { tool: "read_file", path: upload, startLine: 1, endLine: 3 }]), finishReason: "stop", usage: { inputTokens: 1, outputTokens: 1 } };
      return constructedAnswer(request as never);
    },
  };
  const engine = await LightweightEngine.open(root, { provider: provider as never, tools });
  await engine.setStopBoundary("literature_survey");
  for (let step = 0; step < 6; step++) {
    const result = await engine.advance();
    assert.equal(result.rejection, undefined);
    if (result.view.position?.delivered?.includes("literature_survey")) break;
  }
  const offered = tools.tools as readonly ToolName[];
  assert.deepEqual([...offered], ["search", "acquire", "extract_source", "list_files", "read_file", "write_file"], "python is not offered before M11a");
  const evidence = process.env.LW_PROMPT_EVIDENCE;
  if (evidence) await fs.mkdir(evidence, { recursive: true });
  const counts = new Map<StageId, number>();
  for (const request of requests) {
    const number = stageIndex(request.stageId) + 1;
    const k = (counts.get(request.stageId) ?? 0) + 1;
    counts.set(request.stageId, k);
    if (evidence) await fs.writeFile(path.join(evidence, `source-${String(number).padStart(2, "0")}-${request.stageId}-${k}.md`), request.requestText);
    const text = request.requestText;
    const meta = await readJson<{ definitionVersion: string; offeredTools: string[] | null }>(root, callPaths(request.callId).meta);
    assert.equal(meta.definitionVersion, definition.version);
    assert.ok(text.startsWith(`AutoPhysicist lightweight flow ${definition.version}:`), `${request.stageId}: composed by ${definition.version}`);
    assert.ok(text.includes(definition.stageTexts[request.stageId].trimEnd()), `${request.stageId}: its stage task text`);
    // Tools offered = the tools the executor carries out, each with the definition's catalogue line; no other tool is listed.
    for (const spec of definition.tools.catalogue) {
      const listed = `- ${spec.name}: ${spec.description} Parameters: ${spec.params.map(param => `${param.key} (${param.required ? "required" : "optional"}: ${param.description})`).join("; ")}. Example: ${JSON.stringify(spec.example)}`;
      assert.equal(text.includes(listed), offered.includes(spec.name as ToolName), `${request.stageId}: ${spec.name} ${offered.includes(spec.name as ToolName) ? "is listed with its catalogue text" : "is not listed"}`);
    }
    for (const checkId of new Set(offered.flatMap(name => checksForTool(name)))) {
      const entry = LIGHTWEIGHT_CHECK_REGISTRY.entries.find(item => item.checkId === checkId)!;
      assert.ok(text.includes(entry.promptText), `${request.stageId}: rule ${checkId} quoted verbatim`);
    }
    for (const checkId of ["file-size-and-disk-protection", "download-and-unpack-safety"]) assert.ok(checksForTool("acquire").includes(checkId as never));
    // Task source files: the user's upload complete at level two in 01-03, by path in 04.
    const inputs = await readJson<{ entries: { path: string; level: number; delivery: string; role: string }[] }>(root, callPaths(request.callId).inputs);
    const entry = inputs.entries.find(item => item.path === upload)!;
    assert.ok(entry, `${request.stageId}: the upload is in the inventory`);
    if (number <= 3) {
      assert.deepEqual([entry.level, entry.role], [2, "user_file"], request.stageId);
      assert.notEqual(entry.delivery, "path_only");
      assert.ok(text.includes("Prompt-bearing fixture source (M7), not research: $a = b$."), `${request.stageId}: given complete`);
    } else assert.deepEqual([entry.level, entry.delivery], [3, "path_only"], request.stageId);
  }
  assert.deepEqual([...counts.entries()], [["reference_intake", 1], ["source_resolution_digest", 2], ["source_formula_ledger", 1], ["literature_survey", 1]]);
  // The tool round of stage 02: the download is not obtained (with the upload hint), the read is completed; both results go with the next request.
  const second = requests.filter(request => request.stageId === "source_resolution_digest")[1].requestText;
  assert.match(second, /Not obtained: arXiv 2512\.01836 \(TeX source\): /);
  assert.match(second, /The user can upload the original file to this task \(Upload Source\); it is then listed as user-provided\./);
  assert.match(second, /Supplied uploads\/file-[0-9a-f-]+\/paper\.tex, lines 1-3 of 4; each line is shown after its line number and "\|", which are not part of the file\./);
  const state = await engine.getState();
  assert.deepEqual(state.position?.delivered, [...SOURCE_STAGES]);
  assert.ok(!(await fs.readFile(path.join(root, "run/events.jsonl"), "utf8").catch(() => "")).includes("\"technical_pause\""), "nothing paused");
  await assertInvariants(root);
  await assertRequestRecords(root, requests as never);
});
