import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { fileURLToPath, pathToFileURL } from "node:url";

export const CAPABILITY_PATH = "shared/release-capabilities.json";
export const REQUIRED_CAPABILITY_IDS = Object.freeze([
  "project_lifecycle", "upload_and_arxiv_source", "authors", "recoverable_archive", "model_registry_fixed_policy",
  "provider_raw_first", "turn_auto_pause_resume", "bounded_literature_retrieval", "execution_configuration_approval",
  "all_stage_artifacts_exports", "browser_identity_source_closure",
]);
export const INTENTIONAL_DIFFERENCE_IDS = Object.freeze(["forward_only_difference", "accepted_source_freeze_difference"]);
export const LIMITATION_IDS = Object.freeze(["general_numerical_acquisition_limit", "journal_readiness_limit", "provider_compatibility_and_host_safety_limit"]);
const fixedCapacity = Object.freeze({ id: "autophysicist-deepseek-v4-fixed-v1", contextTokens: 1_000_000,
  maxOutputTokens: 384_000, safetyTokens: 32_000, inputTokens: 584_000, responseBytes: 8 * 1024 * 1024, httpJsonBytes: 64 * 1024 * 1024 });
const fixedBudget = Object.freeze({ stageRequests: 8, taskRequests: 100, scientificRepairs: 1, formatRepairs: 1,
  transportRetries: 2, artifactAccess: 2, continuations: 1, stageMs: 172_800_000, taskMs: 1_209_600_000,
  requestMs: 86_400_000, retryBackoffMs: 1000 });
const stageIds = Object.freeze(["reference_intake", "source_resolution_digest", "source_formula_ledger", "literature_survey",
  "idea_generation", "novelty_context_check", "idea_confirmation", "research_target_contract", "data_need_check", "data_contract",
  "data_auto_acquisition", "data_intake_validation", "derivation_plan", "derivation_execution", "derivation_review", "calculation_need_check",
  "programming_plan", "program_data_preparation", "program_execution", "computation_review", "evidence_synthesis", "manuscript_draft",
  "manuscript_review", "journal_fit_review", "final_report"]);
const aliases = { idea_generation: "idea_board", idea_confirmation: "idea_selection", research_target_contract: "research_contract_bundle" };
const record = value => value !== null && typeof value === "object" && !Array.isArray(value);
const nonempty = value => typeof value === "string" && value.trim().length > 0;
const json = text => JSON.parse(text.replace(/^\uFEFF/, ""));
const failure = message => { throw new Error(`Release capability contract: ${message}`); };

export function portableCapabilityPath(name) {
  if (!nonempty(name) || name.length > 240 || !/^[A-Za-z0-9_./-]+$/.test(name)
    || name.startsWith("/") || name.split("/").some(part => !part || part === "." || part === "..")
    || /^(?:app-data|output|node_modules|data|\.git|\.runtime)(?:\/|$)/.test(name)) failure(`nonportable or private input path: ${name}`);
  return name;
}
function references(capability) {
  return ["sources", "routes", "ui", "evidence"].flatMap(key => capability[key] ?? []);
}
export function requiredCapabilitySourceFiles(contract) {
  return [...new Set([CAPABILITY_PATH, contract.workflowPath, contract.capacityPath, "tools/check-release-capabilities.mjs",
    ...contract.capabilities.flatMap(item => references(item).map(reference => reference.path))])].sort();
}
export function validateReleaseCapabilityContract(contract, workflow, actualCapacity) {
  const keys = ["schemaVersion", "claim", "allFunctionalityComplete", "scientificReadinessEstablished", "behavioralVerification",
    "workflowPath", "capacityPath", "matrixPath", "fixedModelPolicy", "fixedManualBudget", "stages", "capabilities"];
  if (!record(contract) || Object.keys(contract).length !== keys.length || Object.keys(contract).some(key => !keys.includes(key))
    || contract.schemaVersion !== "autophysicist-v4-release-capabilities-v1" || contract.claim !== "engineering_contract_only"
    || contract.allFunctionalityComplete !== false || contract.scientificReadinessEstablished !== false
    || contract.behavioralVerification !== "not_run_by_static_checker") failure("static mapping cannot claim all functionality, behavior or scientific readiness has passed.");
  if (contract.workflowPath !== "workflow-definition.json" || contract.capacityPath !== "shared/model-capacity.mjs"
    || contract.matrixPath !== "docs/v4-release-capability-matrix.md") failure("canonical portable contract input paths changed.");
  if (!isDeepStrictEqual(contract.fixedModelPolicy, fixedCapacity) || !isDeepStrictEqual(actualCapacity, fixedCapacity)) failure("fixed model capacity/transport budget mismatch.");
  if (!isDeepStrictEqual(contract.fixedManualBudget, fixedBudget) || !isDeepStrictEqual(workflow?.forwardWorkflow?.manualValidationLimits, fixedBudget)) failure("fixed manual request/stage/task budget mismatch.");
  const expectedStages = stageIds.map(stageId => ({ stageId, artifactKinds: [aliases[stageId] ?? stageId] }));
  const actualStages = workflow?.forwardWorkflow?.stages?.map(stage => ({ stageId: stage.id, artifactKinds: stage.requiredArtifactKinds }));
  if (!isDeepStrictEqual(contract.stages, expectedStages) || !isDeepStrictEqual(actualStages, expectedStages)
    || !isDeepStrictEqual(workflow?.forwardWorkflow?.stageProtocols?.find(item => item.id === "manual-research-v1")?.stageIds, stageIds))
    failure("all 25 ordered stages and exact core artifact aliases must remain mapped.");
  if (workflow.forwardWorkflow.forbidUpstreamRoutes !== true || workflow.forwardWorkflow.acceptedArtifacts !== "immutable_append_only"
    || workflow.forwardWorkflow.finalReport?.publicationReady !== false) failure("forward-only, immutable-source or non-publication boundary changed.");
  if (!Array.isArray(contract.capabilities)) failure("capability rows are required.");
  const expected = [...REQUIRED_CAPABILITY_IDS, ...INTENTIONAL_DIFFERENCE_IDS, ...LIMITATION_IDS].sort();
  if (!isDeepStrictEqual(contract.capabilities.map(item => item?.id).sort(), expected)) failure("a required operation, intentional difference or explicit limitation was omitted or invented.");
  for (const item of contract.capabilities) {
    const classification = REQUIRED_CAPABILITY_IDS.includes(item.id) ? "required" : INTENTIONAL_DIFFERENCE_IDS.includes(item.id) ? "intentional_difference" : "limitation";
    const allowedKeys = ["id", "classification", "scope", "sources", "routes", "ui", "regressions", "evidence", "completionCondition", "acceptanceProcedure"];
    if (!record(item) || item.classification !== classification || !nonempty(item.scope) || Object.keys(item).some(key => !allowedKeys.includes(key)))
      failure(`${item.id}: invalid classification or unsupported completion/pass claim.`);
    if (classification === "limitation") {
      if (!nonempty(item.completionCondition) || !Array.isArray(item.evidence) || !item.evidence.length
        || ["sources", "routes", "ui", "regressions"].some(key => item[key] !== undefined)) failure(`${item.id}: a limitation must stay explicit, not become a completed operation.`);
    } else {
      for (const key of ["sources", "routes", "ui", "regressions"]) if (!Array.isArray(item[key]) || !item[key].length) failure(`${item.id}: missing ${key} mapping.`);
      if (item.evidence !== undefined || item.completionCondition !== undefined) failure(`${item.id}: operation and limitation fields cannot be mixed.`);
    }
    for (const reference of references(item)) {
      if (!record(reference) || Object.keys(reference).sort().join() !== "anchor,path" || typeof reference.anchor !== "string") failure(`${item.id}: invalid source reference.`);
      portableCapabilityPath(reference.path);
      if (!reference.anchor && !reference.path.endsWith(".json")) failure(`${item.id}: source references need a nonempty structural anchor.`);
    }
    for (const regression of item.regressions ?? []) {
      if (!record(regression) || Object.keys(regression).sort().join() !== "path,testName" || !nonempty(regression.testName)
        || !/^(?:server|tools)\/tests\/.+\.test\.(?:ts|mjs)$/.test(regression.path)) failure(`${item.id}: name an actual regression, not a prose claim of behavior.`);
      portableCapabilityPath(regression.path);
    }
  }
  return contract;
}

/** Read-only: validates coverage and release inclusion, not behavior; never starts servers, tests, browsers or research. */
export async function checkReleaseCapabilities(projectRoot, { releaseSourceNames } = {}) {
  const root = path.resolve(projectRoot), cache = new Map();
  async function read(name) {
    portableCapabilityPath(name);
    if (!cache.has(name)) {
      let current = root;
      for (const part of name.split("/")) {
        current = path.join(current, part);
        const stat = await fs.lstat(current).catch(error => { if (error.code === "ENOENT") failure(`missing mapped file: ${name}`); throw error; });
        if (stat.isSymbolicLink()) failure(`mapped files cannot traverse symlinks: ${name}`);
      }
      const stat = await fs.lstat(current);
      if (!stat.isFile() || stat.size > 8 * 1024 * 1024) failure(`mapped file is not a bounded regular file: ${name}`);
      cache.set(name, await fs.readFile(current, "utf8"));
    }
    return cache.get(name);
  }
  const contract = json(await read(CAPABILITY_PATH));
  // Read only canonical input paths before validating untrusted metadata.
  const workflow = json(await read("workflow-definition.json")), code = await read("shared/model-capacity.mjs");
  const codeHash = createHash("sha256").update(code).digest("hex");
  const policy = await import(`${pathToFileURL(path.join(root, "shared/model-capacity.mjs")).href}?capabilities=${codeHash}`);
  const actualCapacity = { ...policy.MODEL_CAPACITY_POLICY, inputTokens: policy.MODEL_CAPACITY_INPUT_TOKENS,
    responseBytes: policy.MODEL_CAPACITY_RESPONSE_BYTES, httpJsonBytes: policy.MODEL_CAPACITY_HTTP_JSON_BYTES };
  validateReleaseCapabilityContract(contract, workflow, actualCapacity);
  const matrix = await read(contract.matrixPath);
  for (const item of contract.capabilities) {
    if (!matrix.includes(`\`${item.id}\``)) failure(`matrix omits ${item.id}.`);
    for (const reference of references(item)) if (!(await read(reference.path)).includes(reference.anchor)) failure(`${item.id}: stale source/route/UI anchor in ${reference.path}: ${reference.anchor}`);
    for (const regression of item.regressions ?? []) {
      const text = await read(regression.path);
      // A literal test declaration must exist. This proves traceability only, not whether its assertions pass or are sufficient.
      const declarations = [...text.matchAll(/\btest\s*\(\s*(["'])([^\r\n]*?)\1\s*,/g)].map(match => match[2]);
      if (!declarations.includes(regression.testName)) failure(`${item.id}: missing actual regression declaration in ${regression.path}: ${regression.testName}`);
    }
  }
  let names = releaseSourceNames;
  if (names === undefined) {
    const exporter = await import("./release-contract.mjs");
    if (typeof exporter.listReleaseSourceNames !== "function") failure("release exporter must expose listReleaseSourceNames; no guessed inclusion policy is used.");
    names = await exporter.listReleaseSourceNames(root);
  }
  if (!Array.isArray(names) || names.some(name => typeof name !== "string")) failure("a real release source inventory is required.");
  const inventory = new Set(names), sources = requiredCapabilitySourceFiles(contract);
  for (const name of sources) {
    await read(name);
    if (!inventory.has(name)) failure(`mapped production source is excluded from release inventory: ${name}`);
  }
  return { schemaVersion: "autophysicist-v4-release-capability-check-v1", status: "static_contract_verified",
    requiredCapabilities: REQUIRED_CAPABILITY_IDS.length, intentionalDifferences: INTENTIONAL_DIFFERENCE_IDS.length,
    limitations: LIMITATION_IDS.length, stageCount: stageIds.length, mappedProductionFiles: sources.length,
    regressionFiles: new Set(contract.capabilities.flatMap(item => (item.regressions ?? []).map(reference => reference.path))).size,
    behavioralTestsRun: false, browserRun: false, scientificReadinessEstablished: false,
    notice: "Portable source/route/UI/regression coverage and fixed contracts verified only. Run the referenced regressions, clean build and isolated browser acceptance separately; scientific limitations remain open." };
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 2 || args[0] !== "--root" || !args[1] || args[1].startsWith("--"))) failure("usage: node tools/check-release-capabilities.mjs [--root PATH]");
  const result = await checkReleaseCapabilities(args[1] ?? fileURLToPath(new URL("..", import.meta.url)));
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(error => { process.stderr.write(`${error.message}\n`); process.exitCode = 1; });
