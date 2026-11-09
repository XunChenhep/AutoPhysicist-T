// Flow definition skeleton, generated module, stages.ts, the tool catalogue (M7, 0.3.0) and the check registry v1.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { LIGHTWEIGHT_CHECK_REGISTRY, LIGHTWEIGHT_FLOW, LIGHTWEIGHT_FLOW_CONTENT_SHA256 } from "../../src/generated/lightweightFlow.generated.js";
import { writeRegistry, type DeliveryRecord } from "../../src/lightweight/commit.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import { buildStamp, currentBuildIdentity } from "../../src/lightweight/identity.js";
import { materialDefinitionProblems, sha256 } from "../../src/lightweight/materials.js";
import { composeRequest, type RequestContext } from "../../src/lightweight/request.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import { LIGHTWEIGHT_PHASES, LIGHTWEIGHT_STAGES, stageDirectory } from "../../src/lightweight/stages.js";
import { checksForTool, DEFAULT_TOOL_LIMITS, LIMIT_NAMES, PARAM_KINDS, PATH_RULES, TOOL_CATALOGUE, TOOL_NAMES, toolCapabilityLists } from "../../src/lightweight/toolRequests.js";
import { LOCAL_CONCLUSION_SECTIONS, LOCAL_CONCLUSION_TITLE } from "../../src/lightweight/localConclusion.js";
import { FORMAT_MANUSCRIPT, LOCAL_PART, MANUSCRIPT_STAGE_IDS, MANUSCRIPT_STAGE_SENTENCES, REPLACED_SENTENCES } from "./helpers/manuscriptStageTexts.js";
import { ScriptedProvider, SYNTHETIC } from "./helpers/scriptedProvider.js";
import { newTask, readDelivery, readState, readText, tempDirectory } from "./helpers/taskFixture.js";

const REPOSITORY = fileURLToPath(new URL("../../../", import.meta.url));
const read = (relative: string) => fs.readFile(path.join(REPOSITORY, relative), "utf8");

test("paper-only routing uses existing bounded work, preserves missing evidence and does not ask the operator to supply a branch", async () => {
  const common = LIGHTWEIGHT_FLOW.commonTexts;
  const stages = LIGHTWEIGHT_FLOW.stageTexts;
  const exported = (await read("docs/lightweight/flow-prompts.txt")).replace(/\n {3}/g, "\n");
  for (const [relative, text] of [
    ["common/capabilities.md", common.capabilities], ["common/revisions.md", common.revisions], ["common/honesty.md", common.honesty],
    ["stages/01-reference_intake.md", stages.reference_intake], ["stages/08-research_target_contract.md", stages.research_target_contract],
    ["stages/11-data_auto_acquisition.md", stages.data_auto_acquisition], ["stages/16-calculation_need_check.md", stages.calculation_need_check],
  ] as const) {
    assert.equal(text, (await read(`shared/lightweight-flow/${relative}`)).replace(/\r\n?/g, "\n"));
    // Capabilities contains a runtime tool-statement placeholder in the compiled export.
    if (!relative.includes("capabilities")) assert.ok(exported.includes(text.trimEnd()), relative);
    assert.doesNotMatch(text, /2605\.31532|E1 implementation|Califano|Ciambella|M169|M170/, "no article answer or engineering run identifier in the policy");
  }
  assert.match(common.revisions, /main flow does not go back/);
  assert.match(common.budget, /same budget/);
  assert.match(common.honesty, /not obtained/);
  assert.match(stages.calculation_need_check, /not executed|not carried out|not done/);
  assert.doesNotMatch(stages.data_auto_acquisition, /user (?:can|could|should) (?:supply|upload)|ask the user/i);
  assert.doesNotMatch(stages.reference_intake, /originals the user could supply/);
  assert.equal(LIGHTWEIGHT_STAGES.length, 25, "no new routing stage or changed scientific admission gate");
});

test("fixed user conditions and closest-prior implication remain generic source-complete guidance, not a new scientific gate", async () => {
  const exported = (await read("docs/lightweight/flow-prompts.txt")).replace(/\n {3}/g, "\n");
  const revisions = LIGHTWEIGHT_FLOW.commonTexts.revisions;
  const contract = LIGHTWEIGHT_FLOW.stageTexts.research_target_contract;
  const review = LIGHTWEIGHT_FLOW.stageTexts.derivation_review;
  for (const [relative, text] of [
    ["common/revisions.md", revisions],
    ["stages/08-research_target_contract.md", contract],
    ["stages/15-derivation_review.md", review],
  ] as const) {
    assert.equal(text, (await read(`shared/lightweight-flow/${relative}`)).replace(/\r\n?/g, "\n"));
    assert.ok(exported.includes(text.trimEnd()), `${relative}: complete generated prose is exported`);
    assert.doesNotMatch(text, /Gregory|Delbourgo|M163|1,001|10\^-6|MPa/, "no article-specific comparator, formula or numerical criterion");
  }
  for (const phrase of ["cannot silently replace them", "do not invent the missing criteria", "Proposing a change is not permission to apply it"])
    assert.ok(revisions.includes(phrase), phrase);
  for (const phrase of ["their supplied source and their scope", "an earlier checkpoint does not itself carry a later contract", "only by path", "without inventing a prior approval"])
    assert.ok(contract.includes(phrase), phrase);
  assert.ok(contract.includes("a complete delivery when it says so"), "missing scientific evidence is still an honest plan, not a new technical forward condition");
  for (const phrase of ["already implies the conclusion and its claimed useful consequence", "ordinary composition", "Missing coverage is not proof of non-implication", "does not authorize drifting those conditions"])
    assert.ok(review.includes(phrase), phrase);
  assert.equal(LIGHTWEIGHT_STAGES.length, 25, "the repair adds no stage");
});

function runBuildFlow(args: string[]) {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  return spawnSync(process.execPath, [path.join(REPOSITORY, "tools/lightweight/build-flow.mjs"), ...args], { encoding: "utf8", env, windowsHide: true });
}

test("stages.ts exposes exactly the 25 navigator stages and 5 phases of the frozen workflow definition", async () => {
  const frozen = JSON.parse((await read("workflow-definition.json")).replace(/^\uFEFF/, "")) as {
    navigatorStages: { id: string; label: string; phase: string }[]; navigatorPhases: { id: string; label: string }[];
  };
  assert.equal(LIGHTWEIGHT_STAGES.length, 25);
  assert.deepEqual(LIGHTWEIGHT_STAGES.map(stage => ({ ...stage })), frozen.navigatorStages.map(({ id, label, phase }) => ({ id, label, phase })));
  assert.deepEqual(LIGHTWEIGHT_PHASES.map(phase => ({ ...phase })), frozen.navigatorPhases.map(({ id, label }) => ({ id, label })));
  for (const stage of LIGHTWEIGHT_STAGES) assert.deepEqual(Object.keys(stage).sort(), ["id", "label", "phase"]);
  assert.equal(stageDirectory("reference_intake"), "stages/01-reference_intake");
  assert.equal(stageDirectory("final_report"), "stages/25-final_report");
});

const DEFINITION_FIELDS: Record<string, readonly string[]> = { navigatorStages: ["id", "label", "phase"], navigatorPhases: ["id", "label"] };

/**
 * Walks the syntax tree of stages.ts. WORKFLOW_DEFINITION may appear only (a) in its import, without
 * an alias; (b) in a type query WORKFLOW_DEFINITION.<collection>[number]["<field>"]; (c) as
 * WORKFLOW_DEFINITION.<collection>.map(<one plain parameter> => ...), where every use of the
 * parameter is <parameter>.<field>. Destructuring, spreading, aliasing, passing it on, computed access
 * and any other collection or field are violations.
 */
function definitionAccessViolations(source: string): string[] {
  const file = ts.createSourceFile("stages.ts", source, ts.ScriptTarget.Latest, true);
  const violations: string[] = [];
  const where = (node: ts.Node) => `${node.getText(file).slice(0, 80)} (line ${file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1})`;
  const checkMapCallback = (call: ts.CallExpression, fields: readonly string[]) => {
    const callback = call.arguments[0];
    if (call.arguments.length !== 1 || !callback || !(ts.isArrowFunction(callback) || ts.isFunctionExpression(callback)) || callback.parameters.length !== 1
      || !ts.isIdentifier(callback.parameters[0].name)) { violations.push(`map callback must take one plain parameter: ${where(call)}`); return; }
    const parameter = callback.parameters[0].name.text;
    const visitBody = (node: ts.Node) => {
      if (ts.isIdentifier(node) && node.text === parameter && node !== callback.parameters[0].name) {
        const parent = node.parent;
        if (!ts.isPropertyAccessExpression(parent) || parent.expression !== node || !fields.includes(parent.name.text)) violations.push(`${parameter} is used other than as ${parameter}.<${fields.join("|")}>: ${where(parent)}`);
      }
      ts.forEachChild(node, visitBody);
    };
    visitBody(callback.body);
  };
  const check = (node: ts.Identifier) => {
    const parent = node.parent;
    if (ts.isImportSpecifier(parent)) { if (parent.propertyName) violations.push(`aliased import: ${where(parent)}`); return; }
    if (ts.isQualifiedName(parent) && parent.left === node) {
      const fields = DEFINITION_FIELDS[parent.right.text];
      const query = parent.parent, inner = query.parent, outer = inner?.parent;
      const field = outer && ts.isIndexedAccessTypeNode(outer) && ts.isLiteralTypeNode(outer.indexType) && ts.isStringLiteral(outer.indexType.literal) ? outer.indexType.literal.text : null;
      if (!fields || !ts.isTypeQueryNode(query) || !ts.isIndexedAccessTypeNode(inner) || inner.indexType.kind !== ts.SyntaxKind.NumberKeyword || !field || !fields.includes(field))
        violations.push(`type access: ${where(outer ?? parent)}`);
      return;
    }
    if (ts.isPropertyAccessExpression(parent) && parent.expression === node) {
      const fields = DEFINITION_FIELDS[parent.name.text];
      const mapAccess = parent.parent;
      if (!fields) { violations.push(`field ${parent.name.text}: ${where(parent)}`); return; }
      if (!ts.isPropertyAccessExpression(mapAccess) || mapAccess.name.text !== "map" || !ts.isCallExpression(mapAccess.parent) || mapAccess.parent.expression !== mapAccess) {
        violations.push(`${parent.name.text} is read other than through .map(...): ${where(mapAccess)}`);
        return;
      }
      checkMapCallback(mapAccess.parent, fields);
      return;
    }
    violations.push(`WORKFLOW_DEFINITION used as ${ts.SyntaxKind[parent.kind]}: ${where(parent)}`);
  };
  const visit = (node: ts.Node) => {
    if (ts.isIdentifier(node) && node.text === "WORKFLOW_DEFINITION") check(node);
    ts.forEachChild(node, visit);
  };
  visit(file);
  return violations;
}

test("stages.ts reads only navigatorStages and navigatorPhases, and only their id, label and phase (syntax tree)", async () => {
  const source = await read("server/src/lightweight/stages.ts");
  assert.deepEqual(definitionAccessViolations(source), []);
  assert.ok(source.includes("WORKFLOW_DEFINITION.navigatorStages.map(") && source.includes("WORKFLOW_DEFINITION.navigatorPhases.map("), "the walk saw the real reads");
});

test("the stages.ts access check rejects destructuring, aliasing, spreading, computed access and other fields (self-test)", () => {
  const header = `import { WORKFLOW_DEFINITION } from "../generated/workflowDefinition.generated.js";\n`;
  assert.deepEqual(definitionAccessViolations(`${header}export type S = typeof WORKFLOW_DEFINITION.navigatorStages[number]["id"];
export const A = WORKFLOW_DEFINITION.navigatorStages.map(stage => ({ id: stage.id, label: stage.label, phase: stage.phase }));
export const B = WORKFLOW_DEFINITION.navigatorPhases.map(phase => ({ id: phase.id, label: phase.label }));`), []);
  const violating = [
    `const { navigatorStages, forwardWorkflow } = WORKFLOW_DEFINITION;`,
    `export const C = WORKFLOW_DEFINITION.navigatorPhases.map(({ id, caption }) => id + caption);`,
    `export const C = WORKFLOW_DEFINITION.navigatorPhases.map(p => p.caption);`,
    `export const C = WORKFLOW_DEFINITION.navigatorStages.map(stage => stage);`,
    `export const C = Object.keys(WORKFLOW_DEFINITION);`,
    `export const C = { ...WORKFLOW_DEFINITION }.runtimeStageOrder;`,
    `export const C = WORKFLOW_DEFINITION["forwardWorkflow"];`,
    `export const C = WORKFLOW_DEFINITION.forwardWorkflow;`,
    `export const C = WORKFLOW_DEFINITION.navigatorStages.filter(stage => stage.id);`,
    `const alias = WORKFLOW_DEFINITION; export const C = alias.navigatorStages;`,
    `export type P = typeof WORKFLOW_DEFINITION.navigatorStages[number]["prompt"];`,
    `export type P = typeof WORKFLOW_DEFINITION.navigatorPhases[number]["caption"];`,
  ];
  for (const body of violating) assert.ok(definitionAccessViolations(`${header}${body}`).length > 0, body);
  assert.ok(definitionAccessViolations(`import { WORKFLOW_DEFINITION as W } from "../generated/workflowDefinition.generated.js";`).length > 0, "aliased import");
});

test("the generated flow module carries the definition's version: flow id, stage identity, separators and a content hash", async () => {
  assert.equal(LIGHTWEIGHT_FLOW.flowId, "autophysicist-lightweight");
  assert.match(LIGHTWEIGHT_FLOW.version, /^\d+\.\d+\.\d+$/);
  assert.equal(LIGHTWEIGHT_FLOW.version, (JSON.parse(await read("shared/lightweight-flow/definition.json")) as { version: string }).version);
  assert.deepEqual([...LIGHTWEIGHT_FLOW.stages], LIGHTWEIGHT_STAGES.map(stage => stage.id));
  assert.deepEqual({ ...LIGHTWEIGHT_FLOW.separators }, {
    researchNote: "=== AP:RESEARCH-NOTE ===", issuesAndRevisions: "=== AP:ISSUES-AND-REVISIONS ===", toolRequests: "=== AP:TOOL-REQUESTS ===",
    fileStart: "=== AP:FILE <name> ===", fileEnd: "=== AP:END-FILE ===", manuscriptFile: "=== AP:MANUSCRIPT-FILE <name> ===",
  });
  assert.match(LIGHTWEIGHT_FLOW_CONTENT_SHA256, /^[0-9a-f]{64}$/);
  const build = currentBuildIdentity();
  assert.equal(build.definitionVersion, LIGHTWEIGHT_FLOW.version);
  assert.equal(build.definitionContentSha256, LIGHTWEIGHT_FLOW_CONTENT_SHA256);
  assert.match(build.releaseFingerprint, /^[0-9a-f]{64}$/);
  const prompts = await read("docs/lightweight/flow-prompts.txt");
  assert.ok(prompts.includes(`contentSha256: ${LIGHTWEIGHT_FLOW_CONTENT_SHA256}`));
  assert.ok(!prompts.includes("\r"), "the prompt export is LF");
});

test("build-flow --check passes on the repository and fails when an output is stale", async t => {
  const current = runBuildFlow(["--check"]);
  assert.equal(current.status, 0, current.stderr);
  const root = await tempDirectory(t);
  for (const file of ["workflow-definition.json", "server/src/generated/lightweightFlow.generated.ts", "docs/lightweight/flow-prompts.txt"]) {
    await fs.mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await fs.copyFile(path.join(REPOSITORY, file), path.join(root, file));
  }
  await fs.cp(path.join(REPOSITORY, "shared/lightweight-flow"), path.join(root, "shared/lightweight-flow"), { recursive: true });
  assert.equal(runBuildFlow(["--check", "--root", root]).status, 0);
  const definitionPath = path.join(root, "shared/lightweight-flow/definition.json");
  const definition = JSON.parse(await fs.readFile(definitionPath, "utf8"));
  await fs.writeFile(definitionPath, JSON.stringify({ ...definition, version: "0.0.9" }, null, 2));
  const stale = runBuildFlow(["--check", "--root", root]);
  assert.equal(stale.status, 1);
  assert.match(stale.stderr, /missing or stale: .*lightweightFlow\.generated\.ts/);
  await fs.writeFile(path.join(root, "shared/lightweight-flow/stages/01-reference_intake.md"), "Stage text added without regenerating.\n");
  assert.equal(runBuildFlow(["--check", "--root", root]).status, 1);
  assert.equal(runBuildFlow(["--root", root]).status, 0);
  assert.equal(runBuildFlow(["--check", "--root", root]).status, 0);
  assert.match(await fs.readFile(path.join(root, "server/src/generated/lightweightFlow.generated.ts"), "utf8"), /"version": "0\.0\.9"/);
  const valid = JSON.parse(await fs.readFile(definitionPath, "utf8"));
  await fs.writeFile(definitionPath, JSON.stringify({ ...valid, runtimeDefaults: { ...valid.runtimeDefaults, roundCap: -1 } }, null, 2));
  const invalidDefaults = runBuildFlow(["--check", "--root", root]);
  assert.equal(invalidDefaults.status, 1, "runtime defaults are validated");
  assert.match(invalidDefaults.stderr, /roundCap/);
  // M7 review: the search default is the number the tool list states, within the allowed range of maxResults.
  for (const [searchResults, message] of [[20, /the description of the search parameter maxResults must state the default runtimeDefaults\.sourceTools\.searchResults \("20 when omitted"\)/],
    [60, /runtimeDefaults\.sourceTools\.searchResults must lie within tools\.limits\.search\.maxResults \(1\.\.50\)/]] as const) {
    await fs.writeFile(definitionPath, JSON.stringify({ ...valid, runtimeDefaults: { ...valid.runtimeDefaults, sourceTools: { ...valid.runtimeDefaults.sourceTools, searchResults } } }, null, 2));
    const drifted = runBuildFlow(["--check", "--root", root]);
    assert.equal(drifted.status, 1, `a search default of ${searchResults} is refused`);
    assert.match(drifted.stderr, message);
  }
  await fs.writeFile(definitionPath, JSON.stringify({ ...valid, runtimeDefaults: { ...valid.runtimeDefaults, sourceTools: { ...valid.runtimeDefaults.sourceTools, maxRetryAfterMs: -1 } } }, null, 2));
  assert.match(runBuildFlow(["--check", "--root", root]).stderr, /runtimeDefaults\.sourceTools\.maxRetryAfterMs must be a non-negative integer/);
  // M12a part B (decision D19): the budget of a new task and the stages that release the writing reserve: writing stages, in navigator order.
  const budget = valid.runtimeDefaults.budget;
  for (const [change, message] of [
    [{ costLimit: -1 }, /runtimeDefaults\.budget\.costLimit must be null \(no cost budget\) or a non-negative number/],
    [{ timeLimitMs: 1.5 }, /runtimeDefaults\.budget\.timeLimitMs must be null/],
    [{ requestLimit: "10" }, /runtimeDefaults\.budget\.requestLimit must be null/],
    [{ writingReserve: { requests: null, cost: null } }, /runtimeDefaults\.budget\.writingReserve must have exactly requests, cost, timeMs/],
    [{ writingReserve: { requests: -2, cost: null, timeMs: null } }, /runtimeDefaults\.budget\.writingReserve\.requests must be null/],
    [{ reserveReleaseStages: ["final_report", "manuscript_draft"] }, /reserveReleaseStages must list writing stages .* in navigator order, each once/],
    [{ reserveReleaseStages: ["evidence_synthesis", "final_report"] }, /reserveReleaseStages must list writing stages/],
    [{ reserveReleaseStages: [] }, /reserveReleaseStages must list writing stages/],
    [{ reserveReleaseStages: ["manuscript_draft", "manuscript_draft"] }, /reserveReleaseStages must list writing stages/],
    [{ unknownKey: 1 }, /runtimeDefaults\.budget must have exactly requestLimit, costLimit, timeLimitMs, writingReserve, reserveReleaseStages/],
  ] as const) {
    await fs.writeFile(definitionPath, JSON.stringify({ ...valid, runtimeDefaults: { ...valid.runtimeDefaults, budget: { ...budget, ...change } } }, null, 2));
    const refused = runBuildFlow(["--check", "--root", root]);
    assert.equal(refused.status, 1, `the budget defaults ${JSON.stringify(change)} are refused`);
    assert.match(refused.stderr, message);
  }
  await fs.writeFile(definitionPath, JSON.stringify({ ...valid, runtimeDefaults: { ...valid.runtimeDefaults, budget: { ...budget, costLimit: 2.5, reserveReleaseStages: ["manuscript_review", "final_report"] } } }, null, 2));
  const accepted = runBuildFlow(["--check", "--root", root]);
  assert.equal(accepted.status, 1);
  assert.match(accepted.stderr, /missing or stale/, "a valid budget passes the validation and is only reported as a stale output");
  await fs.writeFile(definitionPath, JSON.stringify({ ...valid, commonBlocks: { stages: { reference_intake: ["no-such-block"] }, wrapUpRequests: [] } }, null, 2));
  const unknownBlock = runBuildFlow(["--check", "--root", root]);
  assert.equal(unknownBlock.status, 1, "commonBlocks names only common texts");
  assert.match(unknownBlock.stderr, /commonBlocks\.stages\.reference_intake must list names of common texts/);
  await fs.writeFile(definitionPath, JSON.stringify({ ...valid, materials: { not_a_stage: { level2: [] } } }, null, 2));
  const unknownStage = runBuildFlow(["--check", "--root", root]);
  assert.equal(unknownStage.status, 1, "materials are keyed by navigator stage id");
  assert.match(unknownStage.stderr, /materials\.not_a_stage is not a navigator stage/);
  await fs.writeFile(definitionPath, JSON.stringify(valid, null, 2));
  await fs.writeFile(path.join(root, "shared/lightweight-flow/stages/07-reference_intake.md"), "Wrong number.\n");
  const invalid = runBuildFlow(["--check", "--root", root]);
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /NN-<stageId>\.md/);
});

test("the flow definition carries the runtime defaults of runtime-defaults.md (continuations 2, retries 30 s/2 min/5 min, call timeout 30 min, no max_tokens, round cap 5, ladder full -> reduced -> paths, Auto off, independent addition and honest draft with contribution and submission potential assessed separately; source tools: 10 search results, backoff 5 s/20 s, Retry-After up to 60 s; M11a program runs: time limit 1 h, output limit 1 MiB; M12a budget: none set, the reserve released at Manuscript Draft, Manuscript Review, Journal-Fit Review and the Final Report)", () => {
  assert.deepEqual(JSON.parse(JSON.stringify(LIGHTWEIGHT_FLOW.runtimeDefaults)), {
    continuationLimit: 2, technicalRetryDelaysMs: [30_000, 120_000, 300_000], callTimeoutMs: 1_800_000, maxOutputTokens: null, roundCap: 5,
    shrinkLadder: ["full", "reduced", "paths"], stopGraceMs: 1_000, auto: false, defaultSubmissionPotential: "seek an independent scientific addition with journal-submission potential; complete an honest, reviewable draft; actual contribution and suitability remain to be assessed; explicit reproduction or verification aims take precedence",
    sourceTools: { searchResults: 10, retryDelaysMs: [5_000, 20_000], maxRetryAfterMs: 60_000 },
    python: { timeoutMs: 3_600_000, outputBytes: 1_048_576 },
    // M12a part B (decision D19; implementation plan M12a item 2 "预算（默认关闭）").
    budget: { requestLimit: null, costLimit: null, timeLimitMs: null, writingReserve: { requests: null, cost: null, timeMs: null },
      reserveReleaseStages: ["manuscript_draft", "manuscript_review", "journal_fit_review", "final_report"] },
  });
});

test("build-flow refuses every material source the engine would refuse, with the engine's wording, all at once (M4 review: a spec used to pass --check and fail only when its stage ran)", async t => {
  const root = await tempDirectory(t);
  await fs.copyFile(path.join(REPOSITORY, "workflow-definition.json"), path.join(root, "workflow-definition.json"));
  await fs.cp(path.join(REPOSITORY, "shared/lightweight-flow"), path.join(root, "shared/lightweight-flow"), { recursive: true });
  const definitionPath = path.join(root, "shared/lightweight-flow/definition.json");
  const definition = JSON.parse(await fs.readFile(definitionPath, "utf8"));
  const bad = {
    derivation_plan: {
      level2: [{ stage: "final_report" }, { stage: "previous", provide: "path" }, { manuscript: "draft" }, { stage: "previous", parts: [] }, { manuscript: "current", parts: ["body"] }, { sources: "everything" },
        // M11a review fix, batch 2: the part names include programs (a misspelt one is refused with the list).
        { stage: "previous", parts: ["body", "program"] }],
      level3: [{ stage: "reference_intake", provide: { lines: [5, 2] } }, { stage: "reference_intake", provide: "path", shrinkTo: { lines: [1, 2] } }, { stage: "nowhere" },
        { stage: "reference_intake", extra: 1 }, { stage: "previous", provide: "bogus" }, { stage: "reference_intake", shrinkTo: { lines: [0, 2] } },
        // Flow 1.5.0 (F6): "lead" only for a stage body named alone, never with shrinkTo.
        { stage: "reference_intake", provide: "lead" }, { stage: "reference_intake", parts: ["body", "files"], provide: "lead" }, { sources: "task", provide: "lead" },
        { manuscript: "current", provide: "lead" }, { stage: "reference_intake", parts: ["body"], provide: "lead", shrinkTo: { lines: [1, 2] } }, { stage: "reference_intake", parts: [7], provide: "lead" }],
    },
  };
  const engineProblems = materialDefinitionProblems(bad);
  assert.ok(engineProblems.length >= 10, engineProblems.join(" | "));
  await fs.writeFile(definitionPath, JSON.stringify({ ...definition, materials: { ...definition.materials, ...bad } }, null, 2));
  for (const args of [["--check", "--root", root], ["--root", root]]) {
    const result = runBuildFlow(args);
    assert.equal(result.status, 1, `build-flow ${args.join(" ")} refuses the definition`);
    for (const problem of engineProblems) assert.ok(result.stderr.includes(problem), `build-flow reports, as the engine does: ${problem}\n${result.stderr}`);
  }
  assert.equal(await fs.stat(path.join(root, "server/src/generated/lightweightFlow.generated.ts")).then(() => true, () => false), false, "nothing was generated from the refused definition");
});

test("check registry v1: required fields, allowed consequences and entry kinds, duplicate-advance first", () => {
  const entries = LIGHTWEIGHT_CHECK_REGISTRY.entries;
  assert.equal(LIGHTWEIGHT_CHECK_REGISTRY.schemaVersion, "autophysicist-lightweight-check-registry-v1");
  assert.equal(entries[0].checkId, "duplicate-advance");
  assert.equal(entries[0].entryKind, "reject");
  for (const entry of entries) {
    assert.deepEqual(Object.keys(entry).sort(), ["checkId", "consequence", "entryKind", "firstEvidence", "preventsFailure", "promptText"]);
    assert.ok(["reject_operation", "record_limitation_continue"].includes(entry.consequence));
    assert.ok(["reject", "rewrite", "localDefect", "limit"].includes(entry.entryKind));
    assert.equal(entry.consequence === "reject_operation", entry.entryKind === "reject", `${entry.checkId}: only a reject entry rejects the operation`);
    for (const field of ["preventsFailure", "firstEvidence", "promptText"] as const) assert.ok(entry[field].trim().length > 20, `${entry.checkId}.${field}`);
    assert.ok(!/pause/i.test(entry.consequence), "no registry entry pauses the run");
  }
});

/**
 * The only throw statements engine.ts may contain besides rethrowing a caught error. Operation
 * parameters are rejected through the registry (operation-input-invalid), never by a throw.
 */
const ENGINE_THROW_WHITELIST: Record<string, string> = {
  "A lightweight task id must be lw-<uuid>.": "createTask caller contract: a task id is only passed by tools and tests",
  "A round cap must be a non-negative integer.": "createTask caller contract: the run configuration of a new task comes from the service (M5), not from the model",
  "The task directory already exists; refusing to overwrite an existing task.": "createTask caller contract: a new task never replaces a directory",
  "Unexpected call status ${meta.status}.": "internal invariant: call records are validated on read",
  "No saved answer is available to register as an incomplete delivery.": "internal invariant inside an exit; becomes local_exception after one retry",
  "A tool round cannot be delivered.": "internal invariant: deliver() is reached with a delivery, or with forceDelivery for an incomplete delivery",
  "A model id must be non-empty text or null.": "createTask caller contract (M5): the service passes a checked model selection",
  "Extra task files go under service/ or uploads/, or are run/files.jsonl.": "createTask caller contract (M5): the service writes its own records only in its own places",
  "An auxiliary technical answer cannot enter a scientific delivery chain.": "internal rescue-role invariant: auxiliary calls remain outside stage delivery; the existing local-exception boundary catches it",
  "An auxiliary technical answer cannot be continued as scientific material.": "internal rescue-role invariant: a scientific continuation cannot splice an auxiliary answer; the existing local-exception boundary catches it",
};

// These explicit persistent-record integrity guards are handled as storage_io by the existing
// engine boundary. No arbitrary StorageIoError constructor, write rejection or dynamic error is allowed.
const ENGINE_READ_INTEGRITY_GUARDS = [
  JSON.stringify(["toolRoundPaths(meta.callId).round", "The saved tool round belongs to a different stage; its identity cannot be repaired."]),
  JSON.stringify(["kept", "The preserved corrupt round's byte binding changed."]),
  JSON.stringify(["archives[original.kind]", "The preserved derived-file byte binding changed."]),
  JSON.stringify(["rescueAttemptPaths(attempt.stageId,attempt.attempt).record", "The transport recovery call binding changed."]),
];

/** Only the existing policy-read rejection, retained unchanged until damage is established. */
function isPreservedPolicyReadError(node: ts.ThrowStatement, file: ts.SourceFile): boolean {
  const compact = (value: ts.Node) => value.getText(file).replace(/\s+/g, "");
  const guard = node.parent, block = guard.parent;
  if (compact(node) !== "throwsupported.error;" || !ts.isIfStatement(guard) || guard.thenStatement !== node
    || guard.elseStatement || compact(guard.expression) !== "damage&&supported.error" || !ts.isBlock(block)) return false;
  let owner: ts.Node | undefined = block;
  while (owner && !ts.isMethodDeclaration(owner)) owner = owner.parent;
  if (!owner || !ts.isMethodDeclaration(owner) || owner.name.getText(file) !== "afterReceipt") return false;
  const index = block.statements.indexOf(guard);
  return index >= 2
    && compact(block.statements[index - 2]) === "constsupported=awaitreadRescuePolicy(this.store).then(policy=>({policy,error:null}),error=>({policy:null,error}));"
    && compact(block.statements[index - 1]) === "constdamage=(supported.policy?.schemaVersion??0)>=2||(supported.error&&!round)?awaitthis.expandedCheckpointDamage(meta,round):null;";
}

test("engine.ts throws only whitelisted invariant or caller-contract errors; no operation rejects by throwing (syntax tree)", async () => {
  const source = await read("server/src/lightweight/engine.ts");
  const file = ts.createSourceFile("engine.ts", source, ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const readGuards: string[] = [];
  let policyReadRethrows = 0;
  const unexpected: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isThrowStatement(node)) {
      const thrown = node.expression;
      if (ts.isIdentifier(thrown)) { /* rethrow of a caught error */ }
      else if (isPreservedPolicyReadError(node, file)) policyReadRethrows++;
      else if (ts.isNewExpression(thrown) && ts.isIdentifier(thrown.expression) && thrown.expression.text === "Error" && thrown.arguments?.[0]
        && (ts.isStringLiteral(thrown.arguments[0]) || ts.isNoSubstitutionTemplateLiteral(thrown.arguments[0]) || ts.isTemplateExpression(thrown.arguments[0]))) {
        const argument = thrown.arguments[0];
        found.push(ts.isStringLiteral(argument) || ts.isNoSubstitutionTemplateLiteral(argument) ? argument.text : argument.getText(file).slice(1, -1));
      } else if (ts.isNewExpression(thrown) && ts.isIdentifier(thrown.expression) && thrown.expression.text === "StorageIoError"
        && thrown.arguments?.length === 3 && ts.isStringLiteral(thrown.arguments[0]) && thrown.arguments[0].text === "read"
        && ts.isNewExpression(thrown.arguments[2]) && ts.isIdentifier(thrown.arguments[2].expression) && thrown.arguments[2].expression.text === "Error"
        && thrown.arguments[2].arguments?.length === 1 && ts.isStringLiteral(thrown.arguments[2].arguments[0])) {
        const key = JSON.stringify([thrown.arguments[1].getText(file).replace(/\s+/g, ""), thrown.arguments[2].arguments[0].text]);
        if (ENGINE_READ_INTEGRITY_GUARDS.includes(key)) readGuards.push(key);
        else unexpected.push(node.getText(file));
      } else unexpected.push(node.getText(file));
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  assert.deepEqual(unexpected, [], "only approved literal invariant errors, exact read-integrity guards, or a source-bound rethrow");
  assert.deepEqual([...new Set(found)].sort(), Object.keys(ENGINE_THROW_WHITELIST).sort());
  assert.deepEqual(readGuards.sort(), [...ENGINE_READ_INTEGRITY_GUARDS].sort());
  assert.equal(policyReadRethrows, 1, "only the original guarded policy-read rejection is rethrown through a property");
  assert.ok(!/\bnew TypeError\(/.test(source), "no TypeError: parameter problems are registry rejections");
});

test("the policy-read rethrow exception refuses different sources, guards, members, methods and intervening mutations", () => {
  const supported = "const supported = await readRescuePolicy(this.store).then(policy => ({ policy, error: null }), error => ({ policy: null, error }));";
  const damage = "const damage = (supported.policy?.schemaVersion ?? 0) >= 2 || (supported.error && !round) ? await this.expandedCheckpointDamage(meta, round) : null;";
  const guarded = "if (damage && supported.error) throw supported.error;";
  const matches = (body: string, method = "afterReceipt") => {
    const file = ts.createSourceFile("fixture.ts", `class Engine { async ${method}() { ${body} } }`, ts.ScriptTarget.Latest, true);
    const accepted: boolean[] = [];
    const visit = (node: ts.Node) => { if (ts.isThrowStatement(node)) accepted.push(isPreservedPolicyReadError(node, file)); ts.forEachChild(node, visit); };
    visit(file);
    return accepted;
  };
  assert.deepEqual(matches(`${supported}${damage}${guarded}`), [true]);
  for (const body of [
    `${supported.replace("readRescuePolicy", "readOtherRecord")}${damage}${guarded}`,
    `${supported}${damage}${guarded.replace("damage && ", "")}`,
    `${supported}${damage}${guarded.replace("throw supported.error", "throw supported.policy")}`,
    `${supported}${damage.replace(">= 2", ">= 1")}${guarded}`,
    `${supported}${damage}supported.error = new Error("replacement");${guarded}`,
  ]) assert.deepEqual(matches(body), [false]);
  assert.deepEqual(matches(`${supported}${damage}${guarded}`, "anotherMethod"), [false]);
});

const ENTRY_POINTS: Record<string, { kind: string; argument: number }> = {
  rejectOperation: { kind: "reject", argument: 1 }, localDefect: { kind: "localDefect", argument: 1 }, rewriteContent: { kind: "rewrite", argument: 0 },
  // M7: a registered safety limit of a tool shaped an operation's result (tools/sources.ts).
  limitApplied: { kind: "limit", argument: 0 },
  // M5: an HTTP operation on a legacy task (nothing written; the legacy read-only guard).
  rejectUnloggedOperation: { kind: "reject", argument: 0 },
};
/** The only entry-point calls whose checkId is not a literal: they pass on problems and adjustments built in toolRequests.ts, whose checkIds are literals checked below. */
const DYNAMIC_ENTRY_POINTS = ["engine.ts rejectOperation problem.checkId", "engine.ts rewriteContent adjustment.checkId"];
/** Where toolRequests.ts builds a registered problem, adjustment or defect, and the entry kind each list feeds. */
const TOOL_LISTS: Record<string, string> = { problems: "reject", adjustments: "rewrite", defects: "localDefect" };

/**
 * Walks the syntax tree of every engine source: each call of an entry point names a registered check
 * of its own kind, and each problem, adjustment or defect that toolRequests.ts builds names one
 * literally (checkToolPath returns rejections). Every registry entry has at least one such point.
 */
async function registryPoints(): Promise<{ points: { id: string; kind: string; where: string }[]; dynamic: string[]; unclassified: string[] }> {
  const points: { id: string; kind: string; where: string }[] = [];
  const dynamic: string[] = [];
  const unclassified: string[] = [];
  // Every engine source, subdirectories included (M5: service/, render/, legacy/).
  const names = (await fs.readdir(path.join(REPOSITORY, "server/src/lightweight"), { recursive: true })).map(item => String(item).replaceAll("\\", "/")).filter(item => item.endsWith(".ts"));
  for (const name of names) {
    const file = ts.createSourceFile(name, await read(`server/src/lightweight/${name}`), ts.ScriptTarget.Latest, true);
    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && ENTRY_POINTS[node.expression.text] && name !== "checkRegistry.ts") {
        const { kind, argument } = ENTRY_POINTS[node.expression.text];
        const value = node.arguments[argument];
        if (value && ts.isStringLiteral(value)) points.push({ id: value.text, kind, where: `${name} ${node.expression.text}` });
        else dynamic.push(`${name} ${node.expression.text} ${value?.getText(file)}`);
      }
      if (name === "toolRequests.ts" && ts.isPropertyAssignment(node) && node.name.getText(file) === "checkId" && ts.isStringLiteral(node.initializer)) {
        let kind: string | null = null;
        for (let parent: ts.Node | undefined = node.parent; parent && !kind; parent = parent.parent) {
          if (ts.isCallExpression(parent) && ts.isPropertyAccessExpression(parent.expression) && parent.expression.name.text === "push") {
            const list = parent.expression.expression.getText(file).split(".").at(-1)!;
            kind = TOOL_LISTS[list] ?? null;
          }
          if (ts.isFunctionDeclaration(parent) && parent.name?.text === "checkToolPath") kind = "reject";
        }
        if (kind) points.push({ id: node.initializer.text, kind, where: `${name} ${kind} list` });
        else unclassified.push(node.getText(file));
      }
      ts.forEachChild(node, visit);
    };
    visit(file);
  }
  return { points, dynamic, unclassified };
}

test("registry entry points and the registry agree in both directions (reject, rewrite, localDefect and limit points; syntax tree)", async () => {
  const { points, dynamic, unclassified } = await registryPoints();
  assert.deepEqual(unclassified, [], "every checkId literal in toolRequests.ts feeds a problems, adjustments or defects list, or is a checkToolPath rejection");
  assert.deepEqual(dynamic.map(item => item.split(" ").slice(0, 3).join(" ")).sort(), [...DYNAMIC_ENTRY_POINTS].sort(), "no other entry-point call passes a computed checkId");
  const entries = new Map(LIGHTWEIGHT_CHECK_REGISTRY.entries.map(entry => [entry.checkId as string, entry.entryKind as string]));
  for (const point of points) {
    assert.ok(entries.has(point.id), `${point.where}: ${point.id} is registered`);
    assert.equal(point.kind, entries.get(point.id), `${point.where}: ${point.id} is used through the entry point of its kind`);
  }
  for (const [checkId, kind] of entries) assert.ok(points.some(point => point.id === checkId && point.kind === kind), `registry entry ${checkId} (${kind}) has a code point`);
  const registryDoc = await read("docs/lightweight/check-registry.md");
  for (const entry of LIGHTWEIGHT_CHECK_REGISTRY.entries) assert.ok(registryDoc.includes(`\`${entry.checkId}\``), `check-registry.md lists ${entry.checkId} (document sync)`);
});

test("M7 registry v1: the plan's entries are registered (path out of bounds and writes outside working/ including inherited/, unexecutable parameters, file size and disk protection, download and unpacking safety, legacy 409, duplicate advance) with their promptText", () => {
  const byId = new Map(LIGHTWEIGHT_CHECK_REGISTRY.entries.map(entry => [entry.checkId as string, entry]));
  for (const [checkId, kind] of [["tool-path-outside-task", "reject"], ["tool-parameter-unexecutable", "reject"], ["operation-input-invalid", "reject"], ["file-size-and-disk-protection", "limit"],
    ["download-and-unpack-safety", "limit"], ["legacy-task-read-only", "reject"], ["duplicate-advance", "reject"]] as const) {
    assert.equal(byId.get(checkId)?.entryKind, kind, checkId);
  }
  assert.match(byId.get("tool-path-outside-task")!.preventsFailure, /inherited\//, "writes into inherited/ are named among the writes outside working/ that the entry prevents");
  assert.match(byId.get("tool-path-outside-task")!.promptText, /write_file writes only beneath working\//);
  // Every rewrite and local-defect item stays registered (M3 onward).
  for (const checkId of ["tool-block-lenient-reading", "tool-parameter-clamped", "tool-parameter-alias", "tool-parameter-ignored", "file-name-normalization", "continuation-splice", "line-ending-normalization", "tool-rule-unsatisfiable", "task-id-directory-mismatch"])
    assert.ok(byId.has(checkId), checkId);
  // M11a: python-output-limit (the program time and output limits; tools/python.ts).
  assert.equal(byId.get("python-output-limit")?.entryKind, "limit");
  // M11a, definition 0.6.0 (M10b F7): inspire-citation-by-record (the INSPIRE citation search by record number; tools/sources.ts).
  assert.equal(byId.get("inspire-citation-by-record")?.entryKind, "rewrite");
  assert.equal(LIGHTWEIGHT_CHECK_REGISTRY.entries.length, 20);
});

test("M7 registry v1: check-registry.md quotes every promptText verbatim in its generated section (document sync)", async () => {
  const registryDoc = await read("docs/lightweight/check-registry.md");
  for (const entry of LIGHTWEIGHT_CHECK_REGISTRY.entries) assert.ok(registryDoc.includes(`- \`${entry.checkId}\`：${entry.promptText}\n`), entry.checkId);
});

test("M7 registry v1: the promptText of every rule that applies to an offered tool appears verbatim in the capability text; the limit entries apply to the tools that download or unpack", () => {
  const { rulePrompts } = toolCapabilityLists(TOOL_NAMES);
  for (const name of TOOL_NAMES) for (const checkId of checksForTool(name)) {
    const entry = LIGHTWEIGHT_CHECK_REGISTRY.entries.find(item => item.checkId === checkId)!;
    assert.ok(rulePrompts.includes(entry.promptText), `${name}: ${checkId}`);
    assert.ok(toolCapabilityLists([name]).rulePrompts.includes(entry.promptText), `${name} alone quotes ${checkId}`);
  }
  for (const name of ["search", "acquire", "extract_source"] as const) for (const checkId of ["file-size-and-disk-protection", "download-and-unpack-safety"] as const)
    assert.ok(checksForTool(name).includes(checkId), `${name}: ${checkId}`);
  for (const name of ["list_files", "read_file", "write_file", "python"] as const) assert.ok(!checksForTool(name).includes("download-and-unpack-safety"), name);
  // M11a: the program limits apply to python only.
  for (const name of TOOL_NAMES) assert.equal(checksForTool(name).includes("python-output-limit"), name === "python", name);
  // M11a, definition 0.6.0: the INSPIRE citation rewrite applies to search only.
  for (const name of TOOL_NAMES) assert.equal(checksForTool(name).includes("inspire-citation-by-record"), name === "search", name);
  // Every limit entry is quoted with at least one tool (it is discoverable in a request that can trigger it).
  for (const entry of LIGHTWEIGHT_CHECK_REGISTRY.entries.filter(item => item.entryKind === "limit"))
    assert.ok(TOOL_NAMES.some(name => checksForTool(name).includes(entry.checkId)), entry.checkId);
});

test("M7 (0.3.0): the tool catalogue and the allowed ranges come from the flow definition; build-flow checks them with the engine's own lists and exports each tool as a request lists it", async () => {
  const { TOOL_DEFINITION_RULES, toolListLine } = await import(`${new URL("../../../tools/lightweight/build-flow.mjs", import.meta.url).href}`) as {
    TOOL_DEFINITION_RULES: { toolNames: string[]; paramKinds: string[]; pathRules: string[]; limitNames: string[] }; toolListLine: (spec: unknown) => string };
  assert.deepEqual(TOOL_DEFINITION_RULES.toolNames, [...TOOL_NAMES]);
  assert.deepEqual(TOOL_DEFINITION_RULES.paramKinds, [...PARAM_KINDS]);
  assert.deepEqual(TOOL_DEFINITION_RULES.pathRules, [...PATH_RULES]);
  assert.deepEqual(TOOL_DEFINITION_RULES.limitNames, [...LIMIT_NAMES]);
  const definition = JSON.parse(await read("shared/lightweight-flow/definition.json")) as { tools: { catalogue: unknown[]; limits: unknown } };
  assert.deepEqual(JSON.parse(JSON.stringify(TOOL_CATALOGUE)), definition.tools.catalogue, "the engine's catalogue is the definition's");
  assert.deepEqual(JSON.parse(JSON.stringify(DEFAULT_TOOL_LIMITS)), definition.tools.limits, "the engine's default ranges are the definition's");
  const prompts = await read("docs/lightweight/flow-prompts.txt");
  const { toolList } = toolCapabilityLists(TOOL_NAMES);
  for (const [index, line] of toolList.split("\n").entries()) {
    assert.equal(line, toolListLine(definition.tools.catalogue[index]), "build-flow renders a tool as the request does");
    assert.ok(prompts.includes(`${line}\n`), `the prompt export shows ${line.slice(0, 40)}`);
  }
});

test("M7 (0.3.0): build-flow refuses a tool catalogue the engine could not execute, and every problem names where it is", async t => {
  const root = await tempDirectory(t);
  await fs.copyFile(path.join(REPOSITORY, "workflow-definition.json"), path.join(root, "workflow-definition.json"));
  await fs.cp(path.join(REPOSITORY, "shared/lightweight-flow"), path.join(root, "shared/lightweight-flow"), { recursive: true });
  const definitionPath = path.join(root, "shared/lightweight-flow/definition.json");
  const definition = JSON.parse(await fs.readFile(definitionPath, "utf8"));
  type EditableTools = { catalogue: { params: { kind?: string; limit?: string; pathRule?: string; aliases: string[] }[]; example: Record<string, unknown> }[]; limits: Record<string, { min: number; max: number }> };
  const cases: [string, (tools: EditableTools) => void, RegExp][] = [
    ["a tool missing", tools => { tools.catalogue.pop(); }, /tools\.catalogue must describe the tools/],
    ["an unknown kind", tools => { tools.catalogue[0].params[0].kind = "number"; }, /params\[0\] kind must be one of/],
    ["a limit on a text parameter", tools => { tools.catalogue[0].params[0].limit = "search.maxResults"; }, /params\[0\] limit/],
    ["a path parameter without its rule", tools => { delete tools.catalogue[4].params[0].pathRule; }, /params\[0\] pathRule/],
    ["an alias repeated", tools => { tools.catalogue[4].params[1].aliases.push("file"); }, /repeats the name file/],
    ["an inconsistent default range", tools => { tools.limits["search.maxResults"] = { min: 5, max: 1 }; }, /tools\.limits\.search\.maxResults/],
    ["an example with an undocumented key", tools => { tools.catalogue[1].example.colour = "red"; }, /example must name the tool/],
  ];
  for (const [name, change, expected] of cases) {
    const copy = structuredClone(definition);
    change(copy.tools);
    await fs.writeFile(definitionPath, JSON.stringify(copy, null, 2));
    const result = runBuildFlow(["--check", "--root", root]);
    assert.equal(result.status, 1, name);
    assert.match(result.stderr, expected, name);
  }
});

test("M12a part D, updated M282: the export lists lightweight Computation Review, unchanged Evidence Synthesis, and the original program-run provenance descriptors", async () => {
  // Content only since M13a part F (as M12a part D's W2): the version (0.8.0) is pinned by the M13a item below.
  const prompts = await read("docs/lightweight/flow-prompts.txt");
  assert.match(prompts, /^20 computation_review\n {3}common blocks: honesty, science-floor, revisions, format, capabilities, budget\n[^\n]*\n {3}level two: previous stage \(body\); programming_plan \(body\); data_contract \(body\); research_target_contract \(body\)$/m);
  assert.match(prompts, /^ {3}level three: previous stage \(files, programs\): by path; program_data_preparation \(body, files, programs\): by path; calculation_need_check \(body\): by path; derivation_review \(body\): by path; derivation_execution \(body\): by path; data_intake_validation \(body\): by path; other delivered files and registered task files by path$/m);
  assert.match(prompts, /^21 evidence_synthesis\n[^\n]*\n[^\n]*\n {3}level two: computation_review \(body, files\); derivation_review \(body\); novelty_context_check \(body\); research_target_contract \(body\)$/m);
  const paragraph = prompts.slice(prompts.indexOf("The part programs of a stage source"), prompts.indexOf("Shrink ladder (runtimeDefaults.shrinkLadder)")).replace(/\n/g, " ");
  for (const phrase of ["each item naming its run", "run/executions/<execId>/source/", "a run recorded before copies were kept says so", "its standard output and, when not empty, its standard error (as logs)",
    "its execution receipt (receipt.md, complete:", "for a run recorded before receipts, its record by path", "every file it wrote and registered, whatever its type",
    "text and data files as labelled head and tail, complete when they cover the file", "binary files by path, size and labelled hex", "(run/executions/<execId>/outputs/)",
    "A file it wrote that is not registered is listed by path with why.",
    // M12a review (findings 20; 4, 19): a script given once per level names every run; an inherited stage gives none of its runs.
    // Review fix batch 10: only what the code does (a file a later part's run registered under a path given as a script is named in its receipt).
    "a script that runs of another part of the level also ran is given once, its label naming each part's runs",
    "a script given earlier in the level as a file a run registered is given instead as the script, its label naming the run that ran it",
    "a file that a run of a later part registered under a path the level already gives as a script is not given again, and that run's receipt names it.", "A stage a linked run inherited gives none of its runs (execution records are not inherited); the label of its body names the task where they are recorded."])
    assert.ok(paragraph.includes(phrase), `the export describes: ${phrase}`);
  assert.ok(!paragraph.includes("its other files go by path"), "the description before M12a (other files by path) is gone");
  assert.ok(!paragraph.includes("whose label names every such run"), "review fix batch 10: the sentence that overclaimed is gone");
  // The stage texts of 17-21 name the capability as running Python programs (R18); no stage text keeps the older words.
  for (const stageId of ["programming_plan", "program_data_preparation", "program_execution", "computation_review", "evidence_synthesis"] as const)
    assert.match((LIGHTWEIGHT_FLOW.stageTexts as Record<string, string>)[stageId], /running Python programs (is|are) (not )?offered/, stageId);
  for (const [stageId, text] of Object.entries(LIGHTWEIGHT_FLOW.stageTexts as Record<string, string>)) assert.doesNotMatch(text, /running programs/, stageId);
});

test("M13a part F (definition 0.8.0; decisions D27, D28): the manuscript stages' texts state the registration rules, the current manuscript and its label, the manuscript PDF and the local part of the Final Report word for word; the export lists their level two and describes the current manuscript as the engine decides it; 25:7 names the sections of the local part; no text asks the author to add an arXiv identifier or a DOI for the matching; the check registry names final/ and the manuscript PDF attempts", async () => {
  assert.equal(LIGHTWEIGHT_FLOW.version, "1.5.9");
  const prompts = await read("docs/lightweight/flow-prompts.txt");
  assert.match(prompts, /^version: 1\.5\.9$/m);
  const stageTexts = LIGHTWEIGHT_FLOW.stageTexts as Record<string, string>;
  const commonTexts = LIGHTWEIGHT_FLOW.commonTexts as Record<string, string>;
  // The sentences of stages 22-25, each verbatim in its stage text and in the export (the export indents each line by three spaces).
  for (const [stageId, sentences] of Object.entries(MANUSCRIPT_STAGE_SENTENCES))
    for (const sentence of sentences) {
      assert.ok(stageTexts[stageId].includes(sentence), `${stageId}: ${sentence.slice(0, 80)}`);
      assert.ok(prompts.replace(/\n {3}/g, "\n").includes(sentence), `the export shows ${stageId}: ${sentence.slice(0, 60)}`);
    }
  for (const sentence of REPLACED_SENTENCES) for (const [stageId, text] of Object.entries(stageTexts)) assert.ok(!text.includes(sentence), `${stageId} no longer says: ${sentence.slice(0, 60)}`);
  assert.ok(commonTexts.format.includes(FORMAT_MANUSCRIPT), "format.md: a manuscript may be Markdown or REVTeX with BibTeX");
  // Decision D28: the format block's sentence on the reading PDF is not written back (P7), and the manuscript-file separator is as in 0.7.0.
  assert.doesNotMatch(commonTexts.format, /reading (version|PDF)/i);
  assert.equal(LIGHTWEIGHT_FLOW.separators.manuscriptFile, "=== AP:MANUSCRIPT-FILE <name> ===");
  // Level two of stages 22-25 in the export (the materials are as in 0.7.0; decision D28: Manuscript Draft gets no current manuscript).
  assert.match(prompts, /^22 manuscript_draft\n[^\n]*\n[^\n]*\n {3}level two: evidence_synthesis \(body, files\); research_target_contract \(body\)$/m);
  for (const [number, stageId, previous] of [[23, "manuscript_review", "manuscript_draft"], [24, "journal_fit_review", "manuscript_review"], [25, "final_report", "journal_fit_review"]] as const)
    assert.match(prompts, new RegExp(`^${number} ${stageId}\\n[^\\n]*\\n[^\\n]*\\n {3}level two: current manuscript \\(its files, each in the version the user saved last\\); ${previous} \\(body, files\\); evidence_synthesis \\(body\\); research_target_contract \\(body\\)$`, "m"), stageId);
  // The export's description of the source current manuscript: the body as the manuscript, the user's version, an inherited manuscript.
  const composition = prompts.slice(prompts.indexOf("== Request composition per stage"), prompts.indexOf("Shrink ladder (runtimeDefaults.shrinkLadder)")).replace(/\n/g, " ");
  for (const phrase of ["The source current manuscript gives the files of the manuscript the last delivery of this run registered among Manuscript Draft, Manuscript Review and Journal-Fit Review",
    "or, for Manuscript Draft without any, its stage body", "Manuscript Review and Journal-Fit Review register only manuscript files", "a file given with the ordinary file separator, and the Final Report's files, are never the manuscript",
    "It is decided by registration, never by a file's name.", "Each file goes in the version the user saved last: an edit in the application, or a change outside it registered when a request is prepared",
    "an edit of a file of an earlier, replaced manuscript does not bring that manuscript back", "A manuscript a linked run inherited is not the current manuscript",
    "the request says that the current manuscript cannot be determined", "records summaries and auxiliary logs first; source, error logs, execution receipts",
    "and stage-body criteria later; the direct previous-stage body and current manuscript remain last"])
    assert.ok(composition.includes(phrase), `the export describes: ${phrase}`);
  // 25:7 names the sections of the local part as localConclusion.ts writes them (part D; decision D24 (b) for the last review stage's own delivery).
  const sentence = LOCAL_PART.toLowerCase();
  assert.ok(LOCAL_CONCLUSION_TITLE.includes("generated locally") && sentence.includes("marked as locally generated"));
  for (const [heading, words] of [[LOCAL_CONCLUSION_SECTIONS.flow, "whether the flow completed"], [LOCAL_CONCLUSION_SECTIONS.pauses, "technical pauses"],
    [LOCAL_CONCLUSION_SECTIONS.incomplete, "incomplete deliveries"], [LOCAL_CONCLUSION_SECTIONS.files, "undelivered files"], [LOCAL_CONCLUSION_SECTIONS.models, "the models and review modes actually used"],
    [LOCAL_CONCLUSION_SECTIONS.afterReview, "registered after the last delivered review stage"], [LOCAL_CONCLUSION_SECTIONS.audit, "audit details"],
    [LOCAL_CONCLUSION_SECTIONS.index, "a file index"], [LOCAL_CONCLUSION_SECTIONS.checklist, "a pre-submission checklist"]] as const) {
    assert.ok(sentence.includes(words), `25:7 names ${heading}`);
    const nouns = heading.replace(/^## (\d|Appendix [ABC]) /, "").toLowerCase().replace(/ \(manual\)$/, "").split(/\s+/).filter(word => word.length > 3 && !["visible", "application", "truncation", "last", "available", "used"].includes(word));
    for (const noun of nouns) assert.ok(sentence.includes(noun.replace(/s$/, "")) || sentence.includes(noun), `25:7 has "${noun}" of ${heading}`);
  }
  assert.ok(sentence.includes("including that stage's own delivery"), "the last review stage's own delivery is in the list (decision D24 (b))");
  // No text asks the author to add an identifier for the matching (the matching is a pointer only; referenceMatch.ts).
  for (const stageId of MANUSCRIPT_STAGE_IDS) assert.doesNotMatch(stageTexts[stageId], /arXiv|\bDOIs?\b|identifier/i, stageId);
  for (const [name, text] of [...Object.entries(stageTexts), ...Object.entries(commonTexts)])
    assert.doesNotMatch(text, /\b(?:add|write|give|include|supply|put|cite)\b[^.]*\b(?:arXiv (?:identifier|number|id)s?|DOIs?)\b/i, `${name} asks for no identifier`);
  // The check registry (the coordinator's ruling on part D, N21): the files the file tools leave out, named in the capability text.
  const toolPath = LIGHTWEIGHT_CHECK_REGISTRY.entries.find(entry => entry.checkId === "tool-path-outside-task")!;
  assert.ok(toolPath.promptText.includes("the task's service records (service/), the local part of the Final Report (final/), the manuscript PDF attempts (presentations/<stage>/manuscript/) and the engine's lock and temporary files are not task files"));
  assert.ok(toolCapabilityLists(["read_file"]).rulePrompts.includes(toolPath.promptText));
  assert.equal(LIGHTWEIGHT_CHECK_REGISTRY.entries.length, 20, "no registry entry added (charter 7.2; revision procedure item 6)");
});

const COMPARISON_STAGES = ["derivation_plan", "derivation_execution", "derivation_review", "calculation_need_check"] as const;

test("generic contribution guidance separates validity from added value and plans decisive evidence without a new result gate", async () => {
  const exported = (await read("docs/lightweight/flow-prompts.txt")).replace(/\n {3}/g, "\n");
  const increment = LIGHTWEIGHT_FLOW.commonTexts.increment;
  assert.equal(increment, (await read("shared/lightweight-flow/common/increment.md")).replace(/\r\n?/g, "\n"));
  assert.ok(exported.includes(increment.trimEnd()), "the complete generic block is exported");
  assert.match(increment, /pursue an independent scientific addition with plausible submission value while completing a coherent, honest, reviewable manuscript/);
  assert.match(increment, /Rank candidates first by the useful new answer/);
  assert.match(increment, /an unresolved claim to originality or an unconfirmed publication level does not block ordinary stage delivery or flow completion/);
  assert.match(increment, /the most direct and strongest existing result or method/);
  assert.match(increment, /the work continues either way/);
  const budget = LIGHTWEIGHT_FLOW.commonTexts.budget;
  assert.equal(budget, (await read("shared/lightweight-flow/common/budget.md")).replace(/\r\n?/g, "\n"));
  assert.ok(exported.includes(budget.trimEnd()), "the complete revised budget guidance is exported");
  assert.match(budget, /preserving the resources needed to complete, review and present a coherent manuscript in a usable form/);
  assert.match(budget, /an unconfirmed journal level does not justify repeated supplements or block an honest delivery/);
  assert.match(budget, /without omitting necessary recovery or a claim-deciding control/);
  assert.match(budget, /the next request offers no tools if the hard budget still permits a request/);
  assert.doesNotMatch(budget, /then on work that raises the submission potential, and only then on presentation and typesetting/);
  for (const phrase of ["Keep the validity of a result, its useful addition over the closest work and the evidence for that addition separate",
    "A new derivation is not necessarily a new contribution", "missing evidence is not a refutation"])
    assert.ok(increment.includes(phrase), phrase);
  const obligations = {
    research_target_contract: ["information supplied or observed, quantities allowed to vary and validity domain",
      "smallest proof, witness, counterexample or controlled comparison", "A supporting example is not a proof over the whole stated class",
      "Assign that decisive step and its independent check to suitable existing stages"],
    derivation_review: ["central conclusion and minimum evidence planned in Research Contract",
      "reconstruct the decisive argument or witness and check the cases its quantifiers cover",
      "A verified result can still be an attributed application"],
  } as const;
  for (const [stageId, phrases] of Object.entries(obligations)) {
    const text = LIGHTWEIGHT_FLOW.stageTexts[stageId as keyof typeof obligations];
    assert.ok(exported.includes(text.trimEnd()), `${stageId}: complete guidance is exported`);
    for (const phrase of phrases) assert.ok(text.includes(phrase), `${stageId}: ${phrase}`);
    assert.ok(text.includes("The suggested headings and the separator lines are optional"), `${stageId}: no required answer schema`);
  }
});

test("derivation prompts carry generic prior-result and benchmark-applicability obligations, without turning missing evidence into a verdict", async () => {
  const exported = (await read("docs/lightweight/flow-prompts.txt")).replace(/\n {3}/g, "\n");
  const obligations = {
    derivation_plan: ["map its assumptions, observables, unknowns and validity domain", "concrete reduction, additional argument or counterexample",
      "Merely finding no identically worded proposition is not a novelty test", "smallest check that could disprove that connection",
      "Preserve the fixed benchmark and acceptance criteria", "Without these, plan from the upstream deliveries", "research involves no analytical derivation"],
    derivation_execution: ["actual reduction, additional proof or counterexample", "an attributed application, a proved addition and a still unresolved comparison",
      "New to this derivation is not necessarily new to the literature", "continuous-history distinction does not by itself establish sampled or noisy discrimination",
      "without inventing an inapplicability or novelty finding", "Leave old results and fixed evaluation criteria unchanged", "Plan found no derivation"],
    derivation_review: ["Independently check both", "A path, previous summary or author's statement", "is not your own source reading or independent verification",
      "otherwise keep that part explicitly unresolved", "without treating correctness as originality or inventing a scientific verdict",
      "the earlier derivation files stay as they are", "Without these, review by hand", "there was no derivation to review"],
    calculation_need_check: ["present closest-result and theory-to-benchmark conclusions", "actual evidence supporting each conclusion, including adverse findings",
      "what evidence is still needed for a specific operational rule", "Do not silently alter the benchmark, thresholds or previous results",
      "do not call an unexecuted comparison a negative performance result", "without an automatic retry or upstream rewrite",
      "Without these, decide from the upstream deliveries", "If no calculation is needed"],
  } as const;
  for (const [index, stageId] of COMPARISON_STAGES.entries()) {
    const source = (await read(`shared/lightweight-flow/stages/${13 + index}-${stageId}.md`)).replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
    const text = LIGHTWEIGHT_FLOW.stageTexts[stageId];
    assert.equal(text, source, `${stageId}: generated text is the complete source, not a summary`);
    assert.ok(exported.includes(text.trimEnd()), `${stageId}: complete prompt is exported`);
    for (const term of ["parameter domain", "preparation information", "initial acquisition", "permitted input/control or experimental-protocol class, where applicable", "observation scheme"])
      assert.ok(text.includes(term), `${stageId}: benchmark information protocol includes ${term}`);
    for (const phrase of obligations[stageId]) assert.ok(text.includes(phrase), `${stageId}: ${phrase}`);
    assert.ok(text.includes("The suggested headings and the separator lines are optional"), "these are author instructions, not a required result schema");
  }
});

test("four actual synthetic derivation requests preserve adverse author conclusions and distinguish full provision from paths without rewriting the contract", async t => {
  // A constructed prefix is not twelve model calls, inherited science or a scientific acceptance.
  // Only the four calls below use the local scripted provider; there are no tools, Native or remote requests.
  const marker = `${SYNTHETIC}\nSYNTHETIC PRIOR-COMPARISON FIXTURE - NOT SCIENTIFIC EVIDENCE\n`;
  const { root } = await newTask(t, { researchNote: marker, modelId: "synthetic-prior-comparison-author" });
  const store = new FileRunStore(root), initial = await readState(root), prefix = LIGHTWEIGHT_STAGES.slice(0, 12);
  for (const [index, stage] of prefix.entries()) {
    const bodyPath = `${stageDirectory(stage.id)}/body.md`, body = `${marker}Constructed upstream ${stage.id}; original criterion unchanged.\n`;
    await store.writeText(bodyPath, body);
    const record: DeliveryRecord = {
      schemaVersion: 1, stageId: stage.id, stageNumber: index + 1, callIds: [], stageCallIds: [], rawAnswerPaths: [], bodyPath,
      researchNote: { givenSeparately: false, path: "run/current-research.md" }, issuesAndRevisions: { givenSeparately: false, path: null },
      files: [], fileSha256: { [bodyPath]: sha256(body) }, fileBlocks: [], manuscriptFiles: [], incomplete: false, author: null,
      model: { id: "constructed-prefix-not-a-model-call" }, localNotes: [], pdf: { status: "pending" }, deliveredAt: initial.updatedAt,
      ...buildStamp(currentBuildIdentity()),
    };
    await store.writeJson(`${stageDirectory(stage.id)}/delivery.json`, record);
  }
  const delivered = prefix.map(stage => stage.id);
  await writeRegistry(store, delivered, "derivation_plan");
  await store.writeState({ ...initial, position: { stageId: "derivation_plan", delivered }, machine: { kind: "waiting_user", reason: "between_stages" } });
  const contractPath = `${stageDirectory("research_target_contract")}/body.md`, originalContract = await store.readBytes(contractPath);
  const adverse = {
    derivation_plan: `${marker}SYNTHETIC-PLAN-UNRESOLVED: required source passage is unavailable; comparison remains unperformed.\n`,
    derivation_execution: `${marker}SYNTHETIC-EXAMPLE-EXCLUDED: the illustrative example is outside this fixture benchmark; no operational benefit is established.\n`,
    derivation_review: `${marker}SYNTHETIC-REVIEW-UNASSESSED: the prior source was not read; correctness and originality are not certified.\n`,
    calculation_need_check: `${marker}SYNTHETIC-RULE-MISSING: the operational rule and its evidence remain open; an unexecuted comparison is not a negative performance result.\n`,
  } as const;
  const provider = new ScriptedProvider(request => {
    assert.ok(COMPARISON_STAGES.some(stageId => stageId === request.stageId), "only these four synthetic stages are sent");
    const stageId = request.stageId as typeof COMPARISON_STAGES[number];
    assert.ok(request.requestText.includes(LIGHTWEIGHT_FLOW.stageTexts[stageId]), `${stageId}: the actual request carries the entire current prompt`);
    return { text: adverse[stageId], finishReason: "stop", usage: { inputTokens: 1, outputTokens: 1 } };
  });
  const engine = await LightweightEngine.open(root, { provider, offeredTools: [] });
  assert.equal((await engine.setStopBoundary("derivation_execution")).rejection, undefined);
  for (let index = 0; index < 2; index++) assert.equal((await engine.advance()).rejection, undefined);
  const state = await readState(root);
  assert.equal(state.position.stageId, "derivation_review");
  const previousBody = `${stageDirectory("derivation_execution")}/body.md`, originalBody = await store.readBytes(previousBody);
  assert.equal(originalBody.toString("utf8"), adverse.derivation_execution);
  const stateBeforeComposition = await store.readBytes("run/state.json");
  const context: RequestContext = { plan: { purpose: "stage" }, offeredTools: [], withheld: { reason: "no_tools_configured" },
    roundsUsed: 0, roundCap: 8, answerSoFar: [], continuation: null, toolRounds: [], declaredLimit: { modelId: "synthetic-one-token", inputTokens: 1 } };
  const callId = "call-00000000-0000-4000-8000-000000000155";
  const noReader = await composeRequest(store, { ...state, requestShape: "paths" }, callId, LIGHTWEIGHT_FLOW.version, context);
  const withReader = await composeRequest(store, { ...state, requestShape: "paths" }, callId, LIGHTWEIGHT_FLOW.version,
    { ...context, offeredTools: ["read_file"], withheld: null });
  for (const [request, provision] of [[noReader, "provided"], [withReader, "path_only"]] as const) {
    const entries = request.inventory.entries.filter(entry => entry.path === previousBody);
    assert.equal(entries.length, 1);
    assert.deepEqual([entries[0].level, entries[0].delivery, entries[0].bytes, entries[0].sha256], [2, provision, originalBody.length, sha256(originalBody)]);
    assert.ok(request.text.includes(LIGHTWEIGHT_FLOW.stageTexts.derivation_review));
    assert.equal(request.limitWalk?.stillOver, true, "a declared estimate does not invent a scientific verdict or refuse this request");
    assert.ok(request.text.includes(previousBody));
  }
  assert.ok(noReader.text.includes(adverse.derivation_execution), "without a reader the exact adverse previous-stage body remains complete");
  assert.ok(!withReader.text.includes(adverse.derivation_execution), "a path-only entry is not source reading or a complete body");
  assert.deepEqual(await store.readBytes("run/state.json"), stateBeforeComposition, "composition neither retries nor changes the position");
  assert.deepEqual(await store.readBytes(previousBody), originalBody);
  assert.equal((await engine.setStopBoundary("calculation_need_check")).rejection, undefined);
  for (let index = 0; index < 2; index++) assert.equal((await engine.advance()).rejection, undefined);
  assert.deepEqual(provider.requests.map(request => request.stageId), [...COMPARISON_STAGES], "no extra request is demanded by missing or adverse scientific content");
  for (const stageId of COMPARISON_STAGES) {
    const record = await readDelivery(root, stageId);
    assert.equal(await readText(root, record.bodyPath), adverse[stageId], `${stageId}: authored adverse body remains verbatim`);
    assert.equal(record.fileSha256?.[record.bodyPath], sha256(adverse[stageId]));
    assert.equal(record.incomplete, false, "ordinary unresolved science is not a technical incomplete-delivery gate");
  }
  assert.deepEqual(await store.readBytes(contractPath), originalContract, "neither instructions nor adverse conclusions rewrite the frozen upstream criterion");
  const final = await readState(root);
  assert.equal(final.position.stageId, "programming_plan");
  assert.deepEqual(final.machine, { kind: "waiting_user", reason: "stop_boundary" });
  assert.equal(final.openCall, null);
});
