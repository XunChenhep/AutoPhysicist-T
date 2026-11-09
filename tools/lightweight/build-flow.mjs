// Builds the lightweight flow definition into the backend module and the prompt export.
// The server cannot read shared/*.json directly (server/tsconfig.json rootDir=src), and the
// release fingerprint does not cover .md files, so every text the engine may send is compiled
// into server/src/generated/lightweightFlow.generated.ts, which the fingerprint does cover.
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const FLOW_SOURCE_DIRECTORY = "shared/lightweight-flow";
export const FLOW_OUTPUTS = Object.freeze({
  module: "server/src/generated/lightweightFlow.generated.ts",
  prompts: "docs/lightweight/flow-prompts.txt",
});
const DEFINITION_SCHEMA = "autophysicist-lightweight-flow-definition-v0";
const REGISTRY_SCHEMA = "autophysicist-lightweight-check-registry-v1";
const SEPARATOR_KEYS = ["researchNote", "issuesAndRevisions", "toolRequests", "fileStart", "fileEnd", "manuscriptFile"];
const REGISTRY_FIELDS = ["checkId", "preventsFailure", "firstEvidence", "promptText", "consequence", "entryKind"];
const CONSEQUENCES = ["reject_operation", "record_limitation_continue"];
const ENTRY_KINDS = ["reject", "rewrite", "localDefect", "limit"];
const lf = text => text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
const sha256 = text => createHash("sha256").update(text, "utf8").digest("hex");
const nonEmpty = value => typeof value === "string" && value.trim().length > 0;

function fail(message) { throw new Error(`Invalid lightweight flow definition: ${message}`); }

async function readText(root, relative) { return lf(await fs.readFile(path.join(root, relative), "utf8")); }

async function readMarkdownDirectory(root, relative) {
  let names;
  try { names = await fs.readdir(path.join(root, relative)); }
  catch (error) { if (error.code === "ENOENT") return []; throw error; }
  return names.filter(name => name !== "README.md").sort();
}

function validateDefinition(definition, navigator) {
  if (!definition || typeof definition !== "object" || Array.isArray(definition)) fail("definition.json must be an object");
  if (definition.schemaVersion !== DEFINITION_SCHEMA) fail(`schemaVersion must be ${DEFINITION_SCHEMA}`);
  if (!nonEmpty(definition.flowId)) fail("flowId is required");
  if (typeof definition.version !== "string" || !/^\d+\.\d+\.\d+$/.test(definition.version)) fail("version must be MAJOR.MINOR.PATCH");
  const ids = navigator.map(stage => stage.id);
  if (!Array.isArray(definition.stages) || definition.stages.length !== ids.length || definition.stages.some((id, index) => id !== ids[index]))
    fail("stages must list the 25 navigator stage ids of workflow-definition.json in navigator order");
  const separators = definition.separators;
  if (!separators || typeof separators !== "object" || Array.isArray(separators)) fail("separators must be an object");
  const keys = Object.keys(separators).sort();
  if (keys.join(",") !== [...SEPARATOR_KEYS].sort().join(",")) fail(`separators must have exactly ${SEPARATOR_KEYS.join(", ")}`);
  for (const key of SEPARATOR_KEYS) if (!nonEmpty(separators[key]) || separators[key].includes("\n")) fail(`separator ${key} must be one non-empty line`);
  if (!definition.runtimeDefaults || typeof definition.runtimeDefaults !== "object" || Array.isArray(definition.runtimeDefaults)) fail("runtimeDefaults must be an object");
  validateRuntimeDefaults(definition.runtimeDefaults, definition.stages);
  validateTools(definition.tools);
  validateSourceToolDefaults(definition);
}

/**
 * The source tools' runtime defaults (M7 review: they were constants of server/src/lightweight/tools/spacing.ts,
 * while the tool list told the model "10 when omitted" from here). The search default must lie within the
 * allowed range of maxResults and be the number its description states, which goes verbatim into every
 * request that offers search (charter 5: the capability statement matches the actual capability).
 */
function validateSourceToolDefaults(definition) {
  const { searchResults } = definition.runtimeDefaults.sourceTools;
  const bound = definition.tools.limits["search.maxResults"];
  if (searchResults < bound.min || searchResults > bound.max) fail(`runtimeDefaults.sourceTools.searchResults must lie within tools.limits.search.maxResults (${bound.min}..${bound.max})`);
  const param = definition.tools.catalogue.find(spec => spec.name === "search").params.find(item => item.key === "maxResults");
  if (!param || !new RegExp(`(?:^|[^0-9])${searchResults} when omitted`).test(param.description))
    fail(`the description of the search parameter maxResults must state the default runtimeDefaults.sourceTools.searchResults ("${searchResults} when omitted"), which the executor uses`);
}

/**
 * The tool catalogue and the allowed ranges of numeric tool parameters (M7, definition 0.3.0; before, they
 * were constants of server/src/lightweight/toolRequests.ts). The engine executes these tools and reads
 * their parameters by these kinds and rules; flowDefinition.test.ts keeps the lists below equal to the
 * engine's (toolRequests.ts TOOL_NAMES, PARAM_KINDS, PATH_RULES, LIMIT_NAMES).
 */
export const TOOL_DEFINITION_RULES = Object.freeze({
  toolNames: ["search", "acquire", "extract_source", "list_files", "read_file", "write_file", "python"],
  paramKinds: ["text", "literal", "path", "url", "arxiv", "integer", "enum", "strings", "plain_name"],
  pathRules: ["file", "directory", "working", "python"],
  limitNames: ["search.maxResults", "search.page", "read_file.startLine", "read_file.endLine", "python.timeoutMs", "python.args"],
});
const PARAM_FIELDS = ["key", "aliases", "required", "kind", "values", "limit", "pathRule", "description"];

function validateTools(tools) {
  const { toolNames, paramKinds, pathRules, limitNames } = TOOL_DEFINITION_RULES;
  if (!isObject(tools) || Object.keys(tools).sort().join(",") !== "catalogue,limits") fail("tools must be an object with exactly catalogue and limits");
  const limits = tools.limits;
  if (!isObject(limits) || Object.keys(limits).sort().join(",") !== [...limitNames].sort().join(",")) fail(`tools.limits must have exactly ${limitNames.join(", ")}`);
  for (const name of limitNames) {
    const bound = limits[name];
    if (!isObject(bound) || Object.keys(bound).sort().join(",") !== "max,min" || !Number.isSafeInteger(bound.min) || !Number.isSafeInteger(bound.max) || bound.min > bound.max)
      fail(`tools.limits.${name} must be {"min": integer, "max": integer} with min <= max`);
  }
  const catalogue = tools.catalogue;
  if (!Array.isArray(catalogue) || catalogue.map(spec => spec?.name).join(",") !== toolNames.join(","))
    fail(`tools.catalogue must describe the tools ${toolNames.join(", ")}, in this order`);
  for (const spec of catalogue) {
    const where = `tools.catalogue ${spec.name}`;
    if (Object.keys(spec).sort().join(",") !== "description,example,name,params") fail(`${where} must have exactly name, description, params and example`);
    if (!nonEmpty(spec.description)) fail(`${where} description must be non-empty text`);
    if (!Array.isArray(spec.params)) fail(`${where} params must be a list`);
    const names = new Set(["tool"]);
    for (const [index, param] of spec.params.entries()) {
      const at = `${where} params[${index}]`;
      if (!isObject(param) || Object.keys(param).some(key => !PARAM_FIELDS.includes(key))) fail(`${at} may have only ${PARAM_FIELDS.join(", ")}`);
      if (typeof param.key !== "string" || !/^[A-Za-z][A-Za-z0-9_]*$/.test(param.key)) fail(`${at} key must be a plain name`);
      if (!Array.isArray(param.aliases) || param.aliases.some(alias => !nonEmpty(alias))) fail(`${at} aliases must list non-empty names`);
      for (const name of [param.key, ...param.aliases]) { if (names.has(name)) fail(`${at} repeats the name ${name} of this tool`); names.add(name); }
      if (typeof param.required !== "boolean") fail(`${at} required must be true or false`);
      if (!paramKinds.includes(param.kind)) fail(`${at} kind must be one of ${paramKinds.join(", ")}`);
      if ((param.kind === "enum") !== (param.values !== undefined) || (param.values !== undefined && (!Array.isArray(param.values) || !param.values.length || param.values.some(value => !nonEmpty(value)))))
        fail(`${at} values: a non-empty list of names for an enum, and only for an enum`);
      if ((param.kind === "integer" || param.kind === "strings") !== (param.limit !== undefined) || (param.limit !== undefined && !limitNames.includes(param.limit)))
        fail(`${at} limit: one of ${limitNames.join(", ")} for an integer or a strings parameter, and only for them`);
      if ((param.kind === "path") !== (param.pathRule !== undefined) || (param.pathRule !== undefined && !pathRules.includes(param.pathRule)))
        fail(`${at} pathRule: one of ${pathRules.join(", ")} for a path parameter, and only for it`);
      if (!nonEmpty(param.description)) fail(`${at} description must be non-empty text`);
    }
    if (!isObject(spec.example) || spec.example.tool !== spec.name || Object.keys(spec.example).some(key => key !== "tool" && !spec.params.some(param => param.key === key)))
      fail(`${where} example must name the tool and use only its documented parameter keys`);
  }
}

/** One tool as a request lists it when it is offered (the same wording as toolRequests.ts toolCapabilityLists). */
export function toolListLine(spec) {
  const params = spec.params.map(param => `${param.key} (${param.required ? "required" : "optional"}: ${param.description})`).join("; ");
  return `- ${spec.name}: ${spec.description} Parameters: ${params}. Example: ${JSON.stringify(spec.example)}`;
}

const RUNTIME_DEFAULT_KEYS = ["continuationLimit", "technicalRetryDelaysMs", "callTimeoutMs", "maxOutputTokens", "roundCap", "shrinkLadder", "stopGraceMs", "auto", "defaultSubmissionPotential", "sourceTools", "python", "budget"];
const SOURCE_TOOL_DEFAULT_KEYS = ["searchResults", "retryDelaysMs", "maxRetryAfterMs"];
/** M11a: the program time limit and output limit a task uses when its execution configuration names none (runtime-defaults.md). */
const PYTHON_DEFAULT_KEYS = ["timeoutMs", "outputBytes"];
/**
 * M12a part B (decision D19): a new task's budget (docs/lightweight/runtime-defaults.md): the hard budgets and the writing reserve of
 * each budget item, null for none, and the stages that release the reserve, in navigator order. Only the writing stages (manuscript
 * drafting, review and the Final Report, charter 9.2) release it.
 */
const BUDGET_DEFAULT_KEYS = ["requestLimit", "costLimit", "timeLimitMs", "writingReserve", "reserveReleaseStages"];
const WRITING_RESERVE_KEYS = ["requests", "cost", "timeMs"];
const WRITING_STAGES = ["manuscript_draft", "manuscript_review", "journal_fit_review", "final_report"];
const REQUEST_SHAPES = ["full", "reduced", "paths"];
const count = value => Number.isSafeInteger(value) && value >= 0;
const amount = value => typeof value === "number" && Number.isFinite(value) && value >= 0;

/** Runtime defaults (docs/lightweight/runtime-defaults.md): the engine reads them from the generated module only. stages: the navigator order. */
function validateRuntimeDefaults(defaults, stages) {
  const keys = Object.keys(defaults).sort();
  if (keys.join(",") !== [...RUNTIME_DEFAULT_KEYS].sort().join(",")) fail(`runtimeDefaults must have exactly ${RUNTIME_DEFAULT_KEYS.join(", ")}`);
  for (const key of ["continuationLimit", "callTimeoutMs", "roundCap", "stopGraceMs"]) if (!count(defaults[key])) fail(`runtimeDefaults.${key} must be a non-negative integer`);
  if (defaults.callTimeoutMs === 0) fail("runtimeDefaults.callTimeoutMs must be positive");
  if (!Array.isArray(defaults.technicalRetryDelaysMs) || !defaults.technicalRetryDelaysMs.every(count)) fail("runtimeDefaults.technicalRetryDelaysMs must list non-negative integers");
  if (defaults.maxOutputTokens !== null && !(count(defaults.maxOutputTokens) && defaults.maxOutputTokens > 0)) fail("runtimeDefaults.maxOutputTokens must be null (not sent) or a positive integer");
  const ladder = defaults.shrinkLadder;
  if (!Array.isArray(ladder) || ladder[0] !== "full" || ladder.some(shape => !REQUEST_SHAPES.includes(shape)) || new Set(ladder).size !== ladder.length)
    fail(`runtimeDefaults.shrinkLadder must start with full and list distinct shapes of ${REQUEST_SHAPES.join(", ")}`);
  if (typeof defaults.auto !== "boolean") fail("runtimeDefaults.auto must be boolean");
  if (!nonEmpty(defaults.defaultSubmissionPotential)) fail("runtimeDefaults.defaultSubmissionPotential must be non-empty text");
  // M7 review: the source tools' defaults (docs/lightweight/runtime-defaults.md section 1).
  const tools = defaults.sourceTools;
  if (!isObject(tools) || Object.keys(tools).sort().join(",") !== [...SOURCE_TOOL_DEFAULT_KEYS].sort().join(",")) fail(`runtimeDefaults.sourceTools must have exactly ${SOURCE_TOOL_DEFAULT_KEYS.join(", ")}`);
  if (!count(tools.searchResults) || tools.searchResults === 0) fail("runtimeDefaults.sourceTools.searchResults must be a positive integer");
  if (!Array.isArray(tools.retryDelaysMs) || !tools.retryDelaysMs.every(count)) fail("runtimeDefaults.sourceTools.retryDelaysMs must list non-negative integers (the waits before each further attempt)");
  if (!count(tools.maxRetryAfterMs)) fail("runtimeDefaults.sourceTools.maxRetryAfterMs must be a non-negative integer");
  // M11a: program execution (tools/python.ts); the time limit lies within the python.timeoutMs range the tool accepts.
  const python = defaults.python;
  if (!isObject(python) || Object.keys(python).sort().join(",") !== [...PYTHON_DEFAULT_KEYS].sort().join(",")) fail(`runtimeDefaults.python must have exactly ${PYTHON_DEFAULT_KEYS.join(", ")}`);
  if (!count(python.timeoutMs) || python.timeoutMs < 1000 || python.timeoutMs > 86_400_000) fail("runtimeDefaults.python.timeoutMs must be an integer number of milliseconds from 1000 to 86400000");
  if (!count(python.outputBytes) || python.outputBytes < 1024 || python.outputBytes > 64 * 1024 * 1024) fail("runtimeDefaults.python.outputBytes must be an integer number of bytes from 1024 to 67108864");
  // M12a part B (decision D19): the budget of a new task and the stages that release the writing reserve.
  const budget = defaults.budget;
  if (!isObject(budget) || Object.keys(budget).sort().join(",") !== [...BUDGET_DEFAULT_KEYS].sort().join(",")) fail(`runtimeDefaults.budget must have exactly ${BUDGET_DEFAULT_KEYS.join(", ")}`);
  if (budget.requestLimit !== null && !count(budget.requestLimit)) fail("runtimeDefaults.budget.requestLimit must be null (no hard request budget) or a non-negative integer");
  if (budget.costLimit !== null && !amount(budget.costLimit)) fail("runtimeDefaults.budget.costLimit must be null (no cost budget) or a non-negative number");
  if (budget.timeLimitMs !== null && !count(budget.timeLimitMs)) fail("runtimeDefaults.budget.timeLimitMs must be null (no time budget) or a non-negative integer number of milliseconds");
  const reserve = budget.writingReserve;
  if (!isObject(reserve) || Object.keys(reserve).sort().join(",") !== [...WRITING_RESERVE_KEYS].sort().join(",")) fail(`runtimeDefaults.budget.writingReserve must have exactly ${WRITING_RESERVE_KEYS.join(", ")}`);
  if (reserve.requests !== null && !count(reserve.requests)) fail("runtimeDefaults.budget.writingReserve.requests must be null (no reserve) or a non-negative integer");
  if (reserve.cost !== null && !amount(reserve.cost)) fail("runtimeDefaults.budget.writingReserve.cost must be null (no reserve) or a non-negative number");
  if (reserve.timeMs !== null && !count(reserve.timeMs)) fail("runtimeDefaults.budget.writingReserve.timeMs must be null (no reserve) or a non-negative integer number of milliseconds");
  const release = budget.reserveReleaseStages;
  const positions = Array.isArray(release) ? release.map(stageId => stages.indexOf(stageId)) : [];
  if (!Array.isArray(release) || !release.length || release.some(stageId => !WRITING_STAGES.includes(stageId))
    || positions.some((position, index) => position < 0 || (index > 0 && position <= positions[index - 1])))
    fail(`runtimeDefaults.budget.reserveReleaseStages must list writing stages (${WRITING_STAGES.join(", ")}) in navigator order, each once`);
}

function validateRegistry(registry) {
  if (!registry || registry.schemaVersion !== REGISTRY_SCHEMA || !Array.isArray(registry.entries) || registry.entries.length === 0)
    fail(`check-registry.json must have schemaVersion ${REGISTRY_SCHEMA} and at least one entry`);
  const seen = new Set();
  for (const [index, entry] of registry.entries.entries()) {
    const where = `check-registry entry ${index + 1}`;
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) fail(`${where} must be an object`);
    const keys = Object.keys(entry).sort();
    if (keys.join(",") !== [...REGISTRY_FIELDS].sort().join(",")) fail(`${where} must have exactly the fields ${REGISTRY_FIELDS.join(", ")}`);
    for (const field of REGISTRY_FIELDS) if (!nonEmpty(entry[field])) fail(`${where} field ${field} must be non-empty text`);
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(entry.checkId)) fail(`${where} checkId must be lower-case words joined by hyphens`);
    if (seen.has(entry.checkId)) fail(`${where} repeats checkId ${entry.checkId}`);
    seen.add(entry.checkId);
    if (!CONSEQUENCES.includes(entry.consequence)) fail(`${where} consequence must be one of ${CONSEQUENCES.join(", ")}`);
    if (!ENTRY_KINDS.includes(entry.entryKind)) fail(`${where} entryKind must be one of ${ENTRY_KINDS.join(", ")}`);
    if ((entry.entryKind === "reject") !== (entry.consequence === "reject_operation"))
      fail(`${where} a reject entry rejects the operation; rewrite, localDefect and limit entries record a limitation and continue`);
  }
  if (registry.entries[0].checkId !== "duplicate-advance") fail("the first registry entry must be duplicate-advance");
}

const isObject = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);

/** materials.ts MATERIAL_PARTS: stage body/files, complete program runs, and M85 compact registered execution outputs. */
const MATERIAL_PARTS = ["body", "files", "programs", "outputs"];
const SOURCE_KEYS = new Set(["stage", "manuscript", "sources", "parts", "provide", "shrinkTo"]);

/** A line range {"lines": [first, last]}; the same rule and wording as server/src/lightweight/materials.ts parseRange. */
function lineRangeProblem(value, where, problems) {
  const lines = isObject(value) ? value.lines : undefined;
  if (!isObject(value) || Object.keys(value).some(key => key !== "lines") || !Array.isArray(lines) || lines.length !== 2
    || !lines.every(line => Number.isSafeInteger(line) && line >= 1) || lines[0] > lines[1]) {
    problems.push(`${where} must be {"lines": [first, last]} with 1 <= first <= last`);
    return true;
  }
  return false;
}

/**
 * The problems of one material source: the same rules and wording as materials.ts parseSource, so
 * that a spec the engine would refuse at run time (a local exception) is refused when the definition
 * is built or checked. materials.test.ts and flowDefinition.test.ts keep the two in step.
 */
/** Selections of task source files (materials.ts TASK_SOURCE_SELECTIONS). */
const TASK_SOURCE_SELECTIONS = ["task", "user", "bibliography", "data"];

function materialSourceProblems(value, stageId, stages, level, where, problems) {
  if (!isObject(value)) { problems.push(`${where} must be an object`); return; }
  for (const key of Object.keys(value)) if (!SOURCE_KEYS.has(key)) problems.push(`${where} has an unknown key ${JSON.stringify(key)}`);
  let manuscript = false;
  let taskSources = false;
  if (value.sources !== undefined) {
    if (value.stage !== undefined || value.manuscript !== undefined) problems.push(`${where} names task sources together with a stage or the manuscript`);
    if (!TASK_SOURCE_SELECTIONS.includes(value.sources)) problems.push(`${where} sources must be one of ${TASK_SOURCE_SELECTIONS.map(item => `"${item}"`).join(", ")}`);
    else taskSources = true;
  } else if (value.manuscript !== undefined) {
    if (value.stage !== undefined) problems.push(`${where} names both a stage and the manuscript`);
    if (value.manuscript !== "current") problems.push(`${where} manuscript must be "current"`);
    else manuscript = true;
  } else if (value.stage === "previous") {
    // the previous delivered stage
  } else if (typeof value.stage === "string" && stages.includes(value.stage)) {
    if (stages.indexOf(value.stage) >= stages.indexOf(stageId)) problems.push(`${where} names ${value.stage}, which is not an earlier stage than ${stageId}`);
  } else problems.push(`${where} needs "stage": "previous" or an earlier navigator stage id, "manuscript": "current" or "sources": "task", "user", "bibliography" or "data" (received ${JSON.stringify(value.stage)})`);
  if (value.parts !== undefined) {
    if (!Array.isArray(value.parts) || value.parts.length === 0 || value.parts.some(part => !MATERIAL_PARTS.includes(part)))
      problems.push(`${where} parts must be a non-empty list of ${MATERIAL_PARTS.join(", ")}`);
    if (manuscript) problems.push(`${where} parts does not apply to the manuscript (its files are given)`);
    if (taskSources) problems.push(`${where} parts does not apply to task sources (the registered files are given)`);
  }
  if (level === 2) {
    if (value.provide !== undefined || value.shrinkTo !== undefined) problems.push(`${where} is level two, which always goes complete (charter 5): provide and shrinkTo apply to level three only`);
    return;
  }
  let provide = "full";
  if (value.provide === "full" || value.provide === "path") provide = value.provide;
  else if (value.provide === "lead") {
    // Flow 1.5.0 (M287 part B, F6): materials.ts parseSource, the same rule and words (parts as the engine reads them: a valid
    // list without repeats, else the default body and files).
    const parts = Array.isArray(value.parts) && value.parts.length > 0 && value.parts.every(part => MATERIAL_PARTS.includes(part)) ? [...new Set(value.parts)] : ["body", "files"];
    if (manuscript || taskSources || parts.length !== 1 || parts[0] !== "body") problems.push(`${where} provide "lead" applies only to a stage body named alone (parts ["body"])`);
    else provide = "lead";
  } else if (value.provide !== undefined && !lineRangeProblem(value.provide, `${where} provide`, problems)) provide = "range";
  if (value.shrinkTo !== undefined) {
    lineRangeProblem(value.shrinkTo, `${where} shrinkTo`, problems);
    if (provide !== "full") problems.push(`${where} shrinkTo applies only when provide is "full"`);
  }
}

/**
 * commonBlocks and materials (docs/lightweight/file-handoff.md section 17): navigator stage ids, names
 * of common texts, no block listed twice, only level2 and level3 lists, and every material source by
 * the rules the engine applies (materialSourceProblems); all source problems are reported at once.
 */
function validateWiring(definition, commonTexts) {
  const wiring = definition.commonBlocks;
  if (wiring !== undefined) {
    if (!isObject(wiring) || Object.keys(wiring).some(key => key !== "stages" && key !== "wrapUpRequests")) fail("commonBlocks must be an object with stages and wrapUpRequests");
    const names = (value, where) => {
      if (!Array.isArray(value) || value.some(name => typeof name !== "string" || !Object.hasOwn(commonTexts, name))) fail(`${where} must list names of common texts (common/<name>.md)`);
      if (new Set(value).size !== value.length) fail(`${where} lists a block twice`);
    };
    if (wiring.stages !== undefined) {
      if (!isObject(wiring.stages)) fail("commonBlocks.stages must be an object keyed by navigator stage id");
      for (const [stageId, value] of Object.entries(wiring.stages)) {
        if (!definition.stages.includes(stageId)) fail(`commonBlocks.stages.${stageId} is not a navigator stage`);
        names(value, `commonBlocks.stages.${stageId}`);
      }
    }
    if (wiring.wrapUpRequests !== undefined) names(wiring.wrapUpRequests, "commonBlocks.wrapUpRequests");
  }
  const materials = definition.materials;
  if (materials === undefined) return;
  if (!isObject(materials)) fail("materials must be an object keyed by navigator stage id");
  const problems = [];
  for (const [stageId, spec] of Object.entries(materials)) {
    if (!definition.stages.includes(stageId)) fail(`materials.${stageId} is not a navigator stage`);
    if (!isObject(spec) || Object.keys(spec).some(key => key !== "level2" && key !== "level3") || Object.values(spec).some(value => !Array.isArray(value)))
      fail(`materials.${stageId} must have only the lists level2 and level3`);
    for (const level of [2, 3])
      for (const [index, source] of (spec[`level${level}`] ?? []).entries())
        materialSourceProblems(source, stageId, definition.stages, level, `materials.${stageId}.level${level}[${index}]`, problems);
  }
  if (problems.length) fail(`material sources: ${problems.join("; ")}`);
}

/** One material source in words, for the prompt export. */
function describeSource(source, level) {
  if (!isObject(source)) return JSON.stringify(source);
  const origin = source.sources === "user" ? "files the user added (user-provided files in use)"
    : source.sources === "bibliography" ? "task source files named .bib or .bbl that the stage starts from (in use; added or asked for by the user, or registered by an earlier stage's tool request)"
    : source.sources === "data" ? "task files whose names mark them as data files (.csv, .tsv, .dat, .json, .jsonl, .ndjson, .xy, .xyz, .table, .tbl; any origin, in use; added or asked for by the user, or registered by a tool request or program run of an earlier stage), each by path, size and labelled head and tail lines"
    : source.sources !== undefined ? "task source files (user-provided, retrieved and extracted files in use)"
    : source.manuscript !== undefined ? "current manuscript (its files, each in the version the user saved last)" : source.stage === "previous" ? "previous stage" : source.stage;
  const parts = source.manuscript !== undefined || source.sources !== undefined ? "" : ` (${(source.parts ?? ["body", "files"]).join(", ")})`;
  if (level === 2) return `${origin}${parts}`;
  const provide = source.provide ?? "full";
  if (provide === "path") return `${origin}${parts}: by path`;
  // Flow 1.5.0 (F6): "lead" is described once in the composition text (materials.ts LEAD_EXCERPT).
  const given = isObject(provide) ? `lines ${provide.lines?.join("-")}` : provide === "lead" ? "lead" : "full";
  const shrunk = source.shrinkTo ? `lines ${source.shrinkTo.lines?.join("-")}` : "by path";
  return `${origin}${parts}: ${given}; on the shrink ladder ${shrunk}`;
}

/** Reads and validates shared/lightweight-flow/ and returns the rendered outputs. */
export async function buildLightweightFlow(root) {
  const workflow = JSON.parse(await readText(root, "workflow-definition.json"));
  const navigator = workflow.navigatorStages.map(stage => ({ id: stage.id, label: stage.label, phase: stage.phase }));
  const phases = new Map(workflow.navigatorPhases.map(phase => [phase.id, phase.label]));
  const definition = JSON.parse(await readText(root, `${FLOW_SOURCE_DIRECTORY}/definition.json`));
  validateDefinition(definition, navigator);
  const checkRegistry = JSON.parse(await readText(root, `${FLOW_SOURCE_DIRECTORY}/check-registry.json`));
  validateRegistry(checkRegistry);

  const stageTexts = {};
  for (const name of await readMarkdownDirectory(root, `${FLOW_SOURCE_DIRECTORY}/stages`)) {
    const match = /^(\d{2})-([a-z_]+)\.md$/.exec(name);
    const index = match ? definition.stages.indexOf(match[2]) : -1;
    if (!match || index < 0 || Number(match[1]) !== index + 1) fail(`stage text ${name} must be named NN-<stageId>.md with the stage's navigator number`);
    stageTexts[match[2]] = await readText(root, `${FLOW_SOURCE_DIRECTORY}/stages/${name}`);
  }
  const commonTexts = {};
  for (const name of await readMarkdownDirectory(root, `${FLOW_SOURCE_DIRECTORY}/common`)) {
    const match = /^([a-z0-9]+(?:-[a-z0-9]+)*)\.md$/.exec(name);
    if (!match) fail(`common text ${name} must be named <lower-case-name>.md`);
    commonTexts[match[1]] = await readText(root, `${FLOW_SOURCE_DIRECTORY}/common/${name}`);
  }

  validateWiring(definition, commonTexts);

  const flow = { ...definition, stageTexts, commonTexts };
  const contentSha256 = sha256(JSON.stringify({ definition, stageTexts, commonTexts, checkRegistry }));
  const header = "// Generated by tools/lightweight/build-flow.mjs from shared/lightweight-flow/. Do not edit.\n";
  const module = `${header}export const LIGHTWEIGHT_FLOW = ${JSON.stringify(flow, null, 2)} as const;\n\n`
    + `export const LIGHTWEIGHT_CHECK_REGISTRY = ${JSON.stringify(checkRegistry, null, 2)} as const;\n\n`
    + `export const LIGHTWEIGHT_FLOW_CONTENT_SHA256 = ${JSON.stringify(contentSha256)};\n`;

  const lines = [
    "AutoPhysicist lightweight flow: prompt export",
    "Generated by tools/lightweight/build-flow.mjs from shared/lightweight-flow/. Do not edit.",
    "",
    `flowId: ${definition.flowId}`,
    `version: ${definition.version}`,
    `contentSha256: ${contentSha256}`,
    "",
    "== Separators (each on its own line; used for routing only) ==",
    ...SEPARATOR_KEYS.map(key => `${key}: ${definition.separators[key]}`),
    "",
    `== Stages (${navigator.length}) ==`,
  ];
  for (const [index, stage] of navigator.entries()) {
    lines.push(`${String(index + 1).padStart(2, "0")} ${stage.id}: ${stage.label} [${phases.get(stage.phase) ?? stage.phase}]`);
    const text = stageTexts[stage.id];
    lines.push(text === undefined ? `   (no stage task text in definition ${definition.version})` : text.replace(/\n+$/, "").split("\n").map(line => `   ${line}`.trimEnd()).join("\n"));
  }
  lines.push("", "== Request composition per stage (definition.json commonBlocks and materials) ==",
    "Common blocks follow the stage task text in the order listed; format is followed by the separator glossary (delivery-format),",
    "capabilities carries the tool statement (tools-offered or tools-not-offered), and format, capabilities and budget are sent even",
    "where a stage does not list them. Level one goes in every request: the user goal record, the anchor research note (after Research",
    "Contract, when the user gave no research question), the current research note and the revision record. Level two goes complete",
    "(data files and logs as labelled head and tail, binary files as labelled hex); it goes by path only at the paths shape, and only",
    "when the request offers a tool that reads task files, and so do the saved outputs of the stage's tool rounds. Level three goes as",
    "listed; every other delivered file, and every file of the task's file registry in use (user-provided, retrieved, extracted,",
    "model-written), goes by path. The part programs of a stage source gives the program runs the model requested in that stage's",
    "delivered calls that started a process, each item naming its run: the script each ran (the file while it holds the bytes the run",
    "started from, else the copy kept when the run started, run/executions/<execId>/source/; a run recorded before copies were kept",
    "says so); its standard output and, when not empty, its standard error (as logs); its execution receipt (receipt.md, complete:",
    "what the run produced and where each copy is; for a run recorded before receipts, its record by path); and every file it wrote and",
    "registered, whatever its type (text and data files as labelled head and tail, complete when they cover the file; binary files by",
    "path, size and labelled hex): the file while it holds the bytes the run left, else the copy kept when the run ended",
    "(run/executions/<execId>/outputs/), labelled with the run, or, with neither, named in the receipt's heading. A file it wrote that",
    "is not registered is listed by path with why. A path is given once per level: a script that runs of another part of the level also",
    "ran is given once, its label naming each part's runs; a script given earlier in the level as a file a run registered is given",
    "instead as the script, its label naming the run that ran it; a file that a run of a later part registered under a path the level",
    "already gives as a script is not given again, and that run's receipt names it. A stage a linked run inherited",
    "gives none of its runs (execution records are not inherited); the label of its body names the task where they are recorded.",
    "Registered source-language program files are provided complete rather than as head/tail output excerpts; this describes",
    "their bytes, not proof that an imported module was executed. In a request offering a reading tool, compatible complete",
    "material with exactly the same bytes may be rendered once per level. Each other path retains its identity, provenance",
    "and a same-content reference in the listing and input inventory; it remains path-only, not another full delivery or an",
    "independent reading. Use references only if the complete request is smaller in bytes and its token estimate does not grow;",
    "without a reading tool retain every originally complete identity.",
    // M13a part F (decisions D2-D5, D7; design R4): the current manuscript as researchRecords.ts currentManuscriptOf decides it.
    "The source current manuscript gives the files of the manuscript the last delivery of this run registered among Manuscript Draft,",
    "Manuscript Review and Journal-Fit Review: the manuscript files that delivery gave, or, for Manuscript Draft without any, its stage",
    "body (Manuscript Review and Journal-Fit Review register only manuscript files; a file given with the ordinary file separator, and",
    "the Final Report's files, are never the manuscript). It is decided by registration, never by a file's name. Each file goes in the",
    "version the user saved last: an edit in the application, or a change outside it registered when a request is prepared; an edit",
    "of a file of an earlier, replaced manuscript does not bring that manuscript back. Each file's label names the stage that",
    "registered it, when, and the user's version; a delivery recorded as incomplete and a file block not terminated are noted there.",
    "A manuscript a linked run inherited is not the current manuscript, so a stage after it gets none until a stage of the run",
    "registers one. When the delivery record that would decide it cannot be read (after continue_with_limitation), the request says",
    "that the current manuscript cannot be determined and names the bodies and files of this run's manuscript stages. When a request",
    "that offers a tool reading task files is over the input limit declared for the model, level two goes by path one item at a time",
    "in order of mechanical role until it fits: records summaries and auxiliary logs first; source, error logs, execution receipts",
    "and stage-body criteria later; the direct previous-stage body and current manuscript remain last. Within a role group use",
    "the rendered space that can actually be released, with stable material-spec order for ties. Nothing becomes permanently resident.",
    // Flow 1.5.0 (M287 part B, F2): the figures that change with every request of a stage are stated last (requestLayout 2).
    "Every request ends with the section This request (request-status): the call, and for a continuation the call it continues; the",
    "supplementary rounds used in this stage; the remaining budget and the writing reserve as judged for this request (the tool",
    "statement and the budget block say they are there; the heading of the tool rounds carries no count). In the stages that carry a",
    "records summary, the summary generated for the request follows that section, still a level-two material whose place level two",
    "names. What precedes the tool rounds is thus the same for the requests of a stage unless what it states changed (a material, a",
    "file the user changed, or how the last request of the stage ended).",
    // Flow 1.5.0 (M287 part B, F4): the source files under sources/ go grouped by directory in the listing (request.ts sourceGroupedDirectory).
    "In the list of materials not provided complete, the files this task's tools retrieved or extracted into a directory of sources/,",
    "listed by path at level three and named by no tool request of the stage, go grouped by directory after the other lines",
    "(materials-sources-grouped): a directory of several files has one line with the label of each file retrieved into it and how many",
    "files of text were extracted from which file, then one line per file with its full path, type and size; a file alone in its",
    "directory keeps one line with its label, a search address given as its decoded query. The line each had without the grouping is",
    "the note of its entry in the request's inputs.json (named with the call of the section This request, not by its call id),",
    "readable with read_file where it is offered (a wrap-up says it cannot read them). Used only when the whole request is smaller in",
    "bytes and its token estimate does not grow.",
    // Flow 1.5.0 (M287 part B, F6): a level-three stage body named alone can go as its lead (materials.ts leadExcerpt).
    "A level-three stage body named alone (parts body) given as its lead (provide lead) shows the body from its first line up to,",
    "not including, its second top-level \"## \" heading outside fenced code, at most 80 lines (materials.ts LEAD_EXCERPT), labelled",
    "like a declared line range; the list of materials not provided complete names the rest of it, which is read with read_file. The",
    "body goes complete when its second such heading does not start within those lines, or when the request offers no tool that reads",
    "task files (a wrap-up); on the shrink ladder it goes by path, as a full body does. The cut follows the body's own headings and",
    "code fences, never a keyword or a byte count.",
    `Shrink ladder (runtimeDefaults.shrinkLadder): ${definition.runtimeDefaults.shrinkLadder.join(" -> ")}. After a length rejection the next shape that would change`,
    `the request is sent; a shape that changes nothing is skipped, and with none left the rejection pauses as context_rejected.${definition.runtimeDefaults.shrinkLadder.includes("paths") ? "" : " The paths shape is reached only through the exit materials_as_paths_and_retry."}`);
  const wiring = definition.commonBlocks ?? {};
  for (const [index, stage] of navigator.entries()) {
    lines.push(`${String(index + 1).padStart(2, "0")} ${stage.id}`);
    const blocks = wiring.stages?.[stage.id];
    lines.push(`   common blocks: ${blocks?.length ? blocks.join(", ") : "(none listed)"}`);
    if (wiring.wrapUpRequests?.length) lines.push(`   wrap-up requests add: wrap-up, ${wiring.wrapUpRequests.join(", ")}`);
    const spec = definition.materials?.[stage.id];
    lines.push(`   level two: ${spec?.level2 === undefined ? "(not in the definition) previous stage (body, files)" : spec.level2.length ? spec.level2.map(source => describeSource(source, 2)).join("; ") : "none"}`);
    lines.push(`   level three: ${spec?.level3?.length ? spec.level3.map(source => describeSource(source, 3)).join("; ") : "none named"}; other delivered files and registered task files by path`);
  }
  lines.push("", "== Tools (definition.json tools: each tool as a request lists it when offered; python is offered from M11a) ==");
  for (const spec of definition.tools.catalogue) lines.push(toolListLine(spec));
  lines.push(`Allowed ranges of numeric parameters (a value outside is set to the nearest allowed value; tool-parameter-clamped): ${Object.entries(definition.tools.limits).map(([name, bound]) => `${name} ${bound.min}..${bound.max}`).join("; ")}.`);
  const sourceTools = definition.runtimeDefaults.sourceTools;
  lines.push(`Source tool defaults (runtimeDefaults.sourceTools): search results when maxResults is omitted ${sourceTools.searchResults} (the number the description of maxResults states);`
    + ` waits before a further attempt after HTTP 429, 502, 503, 504 or a failed connection ${sourceTools.retryDelaysMs.join(" ms, ")} ms; the longest Retry-After waited for ${sourceTools.maxRetryAfterMs} ms.`);
  // M12a part B (decision D19): the budget a new task starts with and the stages that release the writing reserve (the requests state them).
  const budget = definition.runtimeDefaults.budget;
  const set = (value, unit = "") => (value === null ? "not set" : `${value}${unit}`);
  lines.push(`Budget of a new task (runtimeDefaults.budget): hard budget requests ${set(budget.requestLimit)}, cost ${set(budget.costLimit)}, time ${set(budget.timeLimitMs, " ms")};`
    + ` writing reserve requests ${set(budget.writingReserve.requests)}, cost ${set(budget.writingReserve.cost)}, time ${set(budget.writingReserve.timeMs, " ms")}.`
    + ` Each reserve is divided equally among ${budget.reserveReleaseStages.join(", ")} (requests and milliseconds as whole numbers, the remainder to the later stages);`
    + " the part of a stage is no longer kept once that stage begins, and it is never a limit on that stage.");
  lines.push("", "== Common texts ==");
  const commonNames = Object.keys(commonTexts);
  if (commonNames.length === 0) lines.push(`(no common text in definition ${definition.version})`);
  for (const name of commonNames) lines.push(`-- ${name} --`, commonTexts[name].replace(/\n+$/, ""));
  lines.push("", "== Check registry: text shown when a check applies ==");
  for (const entry of checkRegistry.entries) lines.push(`${entry.checkId} (${entry.entryKind}; ${entry.consequence}): ${entry.promptText}`);
  const prompts = `${lines.join("\n")}\n`;
  return { contentSha256, version: definition.version, outputs: { [FLOW_OUTPUTS.module]: module, [FLOW_OUTPUTS.prompts]: prompts } };
}

/** Returns the output paths whose content differs from a fresh build (line endings ignored). */
export async function staleFlowOutputs(root) {
  const { outputs } = await buildLightweightFlow(root);
  const stale = [];
  for (const [name, expected] of Object.entries(outputs)) {
    let actual;
    try { actual = lf(await fs.readFile(path.join(root, name), "utf8")); }
    catch (error) { if (error.code !== "ENOENT") throw error; }
    if (actual !== expected) stale.push(name);
  }
  return stale;
}

export async function writeFlowOutputs(root) {
  const built = await buildLightweightFlow(root);
  for (const [name, text] of Object.entries(built.outputs)) {
    const target = path.join(root, name);
    await fs.mkdir(path.dirname(target), { recursive: true });
    let existing;
    try { existing = await fs.readFile(target, "utf8"); } catch (error) { if (error.code !== "ENOENT") throw error; }
    if (existing !== text) await fs.writeFile(target, text, "utf8");
  }
  return built;
}

async function main() {
  const args = process.argv.slice(2);
  const rootIndex = args.indexOf("--root");
  if (args.some((arg, index) => !["--check", "--root"].includes(arg) && args[index - 1] !== "--root")) throw new Error("Usage: build-flow.mjs [--check] [--root <project>]");
  const root = rootIndex >= 0 ? path.resolve(args[rootIndex + 1] ?? "") : fileURLToPath(new URL("../..", import.meta.url));
  if (rootIndex >= 0 && (!args[rootIndex + 1] || args[rootIndex + 1].startsWith("--"))) throw new Error("--root requires a project directory.");
  if (args.includes("--check")) {
    const stale = await staleFlowOutputs(root);
    if (stale.length) throw new Error(`Lightweight flow outputs are missing or stale: ${stale.join(", ")}. Run node tools/lightweight/build-flow.mjs.`);
    const { version, contentSha256 } = await buildLightweightFlow(root);
    process.stdout.write(`Lightweight flow ${version} outputs are current (content ${contentSha256.slice(0, 12)}).\n`);
    return;
  }
  const { version, contentSha256 } = await writeFlowOutputs(root);
  process.stdout.write(`Lightweight flow ${version} written (content ${contentSha256.slice(0, 12)}).\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { process.stderr.write(`${error.message}\n`); process.exitCode = 1; });
}
