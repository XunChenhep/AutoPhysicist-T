// Real engine/request/materials and PythonTools receipts over FakePrograms only.
// The source definition is supplied through the existing materials seam so this
// test also checks an ungenerated definition edit. No interpreter or model runs.
import "../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { callPaths, type InputInventory } from "../../src/lightweight/calls.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import { materialDefinitionProblems, type MaterialOverrides } from "../../src/lightweight/materials.js";
import { LIGHTWEIGHT_STAGES, stageDirectory, stageIndex } from "../../src/lightweight/stages.js";
import { CompositeTools } from "../../src/lightweight/tools/composite.js";
import { executionPaths, forgetProgramRuntime, type ExecutionRecord } from "../../src/lightweight/tools/python.js";
import { SourceTools } from "../../src/lightweight/tools/sources.js";
import { FakePrograms } from "./helpers/fakePrograms.js";
import { ScriptedProvider, syntheticAnswer } from "./helpers/scriptedProvider.js";
import { structuredAnswer, toolBlock } from "./helpers/scriptedTools.js";
import { assertExecutionCorrespondence, assertInvariants, assertRequestRecords, newTask, readDelivery, readJson, readText } from "./helpers/taskFixture.js";

const REPOSITORY = fileURLToPath(new URL("../../../", import.meta.url));
const FIXTURE = "SYNTHETIC EXECUTION RECEIPT REUSE FIXTURE - NOT RESEARCH";
const SCRIPT = `# ${FIXTURE}\nprint('synthetic fixture; no calculation')\n`;
const INPUT = `${JSON.stringify({ fixture: FIXTURE, input: "not scientific data" })}\n`;
const ENTRYPOINT = "working/receipt-reuse.py";
const INPUT_PATH = "working/receipt-reuse-input.json";
const IDENTITY_PATH = "working/receipt-reuse-identity.json";
const ARGS = ["--input", "receipt-reuse-input.json", "--purpose", "bounded-pilot"];
const hash = (text: string) => createHash("sha256").update(text).digest("hex");

test("PE can locate and explicitly read PDP receipt identities without another Python run; completed and failed facts retain their original stage (SYNTHETIC / NOT RESEARCH)", async t => {
  const definition = JSON.parse(await fs.readFile(path.join(REPOSITORY, "shared/lightweight-flow/definition.json"), "utf8")) as {
    version: string; materials: MaterialOverrides;
  };
  assert.equal(definition.version, "1.5.9");
  assert.deepEqual(materialDefinitionProblems(definition.materials), []);
  const specification = definition.materials.program_execution as {
    level2: unknown[]; level3: { stage?: string; parts?: string[]; provide?: string }[];
  };
  assert.deepEqual(specification.level2, [{ stage: "previous" }], "the previous body and files stay level two");
  assert.deepEqual(specification.level3.filter(item => item.stage === "program_data_preparation"),
    [{ stage: "program_data_preparation", parts: ["programs"], provide: "path" }], "run evidence is a directory, not forced full output");

  for (const exitCode of [0, 2] as const) await t.test(`recorded ${exitCode === 0 ? "completion" : "failure"} is reused as evidence, never scientific acceptance`, async subtest => {
    forgetProgramRuntime();
    const { root } = await newTask(subtest, { researchNote: `${FIXTURE}\nNo research was performed.\n` });
    await fs.mkdir(path.join(root, "working"), { recursive: true });
    await fs.writeFile(path.join(root, ENTRYPOINT), SCRIPT);
    await fs.writeFile(path.join(root, INPUT_PATH), INPUT);
    const identity = `${JSON.stringify({ fixture: FIXTURE, codeSha256: hash(SCRIPT), inputSha256: hash(INPUT),
      parameters: ARGS, environment: "FakePrograms process seam; no interpreter launched", claimsValidated: false })}\n`;
    const programs = new FakePrograms();
    programs.script = () => ({ stdout: `${FIXTURE}\nRecorded fake output only.\n`,
      stderr: exitCode ? `${FIXTURE}\nRecorded fake failure.\n` : "", exit: exitCode,
      files: { "receipt-reuse-identity.json": identity } });
    const tools = new CompositeTools([new SourceTools({ cacheRoot: null,
      fetch: async () => { assert.fail(`${FIXTURE}: network must not be called`); } }), programs.tools()]);
    let receipt = "";
    const provider = new ScriptedProvider(async request => {
      const hasRound = request.requestText.includes("## Tool rounds of this stage");
      if (request.stageId === "program_data_preparation") {
        if (!hasRound) return { text: toolBlock([{ tool: "python", entrypoint: ENTRYPOINT, args: ARGS }], `${FIXTURE}\n`), finishReason: "stop" };
        return { text: structuredAnswer({ body: `${FIXTURE}\nThe fake process ${exitCode ? "failed" : "completed"}; no scientific claim was validated.\n`,
          files: [{ name: "receipt-reuse.py", content: SCRIPT }] }), finishReason: "stop" };
      }
      if (request.stageId === "program_execution") {
        const recorded = run;
        assert.ok(recorded?.receipt);
        if (!hasRound) {
          const inventory = await readJson<InputInventory>(root, callPaths(request.callId).inputs);
          const entry = (relative: string) => {
            const matches = inventory.entries.filter(item => item.path === relative);
            assert.equal(matches.length, 1, `${relative}: one directory entry`);
            return matches[0];
          };
          for (const [relative, role] of [[ENTRYPOINT, "program_source"], [recorded.stdout.path, "program_log"],
            [recorded.receipt, "program_receipt"], [IDENTITY_PATH, "program_file"]] as const) {
            const item = entry(relative);
            assert.deepEqual([item.level, item.role, item.delivery, item.execution], [3, role, "path_only", recorded.execId]);
            assert.ok(request.requestText.includes(relative), "the actual request names the evidence path");
          }
          assert.deepEqual([entry(`${stageDirectory("program_data_preparation")}/body.md`).level,
            entry(`${stageDirectory("program_data_preparation")}/body.md`).delivery], [2, "provided"]);
          assert.deepEqual([entry(`${stageDirectory("program_data_preparation")}/files/receipt-reuse.py`).level,
            entry(`${stageDirectory("program_data_preparation")}/files/receipt-reuse.py`).delivery], [2, "provided"]);
          assert.ok(request.requestText.includes(`record ${executionPaths(recorded.execId).record}`));
          assert.ok(request.requestText.includes(`${recorded.status}, exit code ${exitCode}`), "directory labels preserve the actual outcome");
          assert.ok(!request.requestText.includes(receipt), "the directory does not silently inline the complete receipt");
          assert.ok(!request.requestText.includes(identity), "registered raw output stays by path");
          return { text: toolBlock([{ tool: "read_file", path: recorded.receipt }, { tool: "read_file", path: IDENTITY_PATH }],
            `${FIXTURE}\nRead existing evidence; do not request another program execution.\n`), finishReason: "stop" };
        }
        assert.ok(request.requestText.includes(hash(SCRIPT)), "the explicit receipt read supplies the code identity");
        assert.ok(request.requestText.includes(hash(INPUT)), "the recorded output read supplies the input identity");
        assert.ok(request.requestText.includes(`Status: ${recorded.status}, exit code ${exitCode}`));
        assert.ok(request.requestText.includes("FakePrograms process seam; no interpreter launched"));
        return { text: `${FIXTURE}\nExisting PDP evidence was read without another execution. The original fake ${recorded.status} outcome remains unchanged; no research result is inferred.\n`, finishReason: "stop" };
      }
      return syntheticAnswer(request);
    });
    const engine = await LightweightEngine.open(root, { provider, tools, materials: definition.materials });
    for (const stage of LIGHTWEIGHT_STAGES.slice(0, stageIndex("program_data_preparation") + 1)) {
      assert.equal((await engine.advance()).rejection, undefined);
      assert.equal((await engine.getState()).position?.delivered.at(-1), stage.id);
    }
    assert.equal(programs.spawnCount, 1, "only the explicitly requested preparation process started");
    const executionNames = await fs.readdir(path.join(root, "run/executions"));
    assert.equal(executionNames.length, 1);
    const run = await readJson<ExecutionRecord>(root, executionPaths(executionNames[0]).record);
    assert.equal(run.operation.stageId, "program_data_preparation");
    assert.equal(run.status, exitCode ? "failed" : "completed");
    assert.equal(run.exitCode, exitCode);
    assert.deepEqual(run.args, ARGS);
    assert.equal(run.entrypointSha256, hash(SCRIPT));
    assert.ok(run.entrypointCopy && run.receipt && run.environment.localDirectories);
    receipt = await readText(root, run.receipt);
    const stablePaths = [executionPaths(run.execId).record, run.receipt, run.entrypointCopy.path,
      run.stdout.path, run.stderr.path, ENTRYPOINT, INPUT_PATH,
      ...run.produced.flatMap(file => [file.path, ...(file.keptAt ? [file.keptAt] : [])])];
    const before = new Map(await Promise.all(stablePaths.map(async relative => [relative, await fs.readFile(path.join(root, relative))] as const)));
    const pdpDelivery = await readText(root, `${stageDirectory("program_data_preparation")}/delivery.json`);
    assert.equal((await engine.advance()).rejection, undefined);
    assert.equal((await engine.getState()).position?.delivered.at(-1), "program_execution");
    assert.equal(provider.requests.filter(request => request.stageId === "program_execution").length, 2,
      "one directory request and one continuation after explicit local reads; no implicit reproduction request");
    assert.equal(programs.spawnCount, 1, "locating and reading receipts never reruns Python");
    assert.deepEqual(await fs.readdir(path.join(root, "run/executions")), executionNames);
    for (const [relative, bytes] of before) assert.deepEqual(await fs.readFile(path.join(root, relative)), bytes, `${relative}: original bytes stay unchanged`);
    assert.equal(await readText(root, `${stageDirectory("program_data_preparation")}/delivery.json`), pdpDelivery);
    assert.deepEqual(await readJson<ExecutionRecord>(root, executionPaths(run.execId).record), run,
      "reuse neither moves the producing stage nor promotes a failed execution");
    assert.match(await readText(root, (await readDelivery(root, "program_execution")).bodyPath), /no research result is inferred/);
    assert.equal(programs.running.length, 0);
    await assertExecutionCorrespondence(root);
    await assertInvariants(root);
    await assertRequestRecords(root, provider.requests);
  });
});
