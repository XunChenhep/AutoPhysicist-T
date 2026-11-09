import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const definitionPath = path.join(root, "workflow-definition.json");
const definition = JSON.parse(fs.readFileSync(definitionPath, "utf8"));

if (definition.schemaVersion !== "autophysicist-workflow-definition-v1") {
  throw new Error("Unsupported workflow-definition.json schema.");
}

const requireUniqueNonEmpty = (values, label) => {
  if (values.some((value) => typeof value !== "string" || !value.trim())) {
    throw new Error(`${label} contains an empty or non-string value.`);
  }
  if (new Set(values).size !== values.length) {
    throw new Error(`${label} contains duplicate values.`);
  }
};

requireUniqueNonEmpty(definition.navigatorPhases.map((phase) => phase.id), "navigator phase ids");
requireUniqueNonEmpty(definition.navigatorStages.map((stage) => stage.id), "navigator stage ids");
requireUniqueNonEmpty(definition.runtimeStageOrder, "runtime stage order");
requireUniqueNonEmpty(
  definition.manuscriptReviewRepairTargetStageIds,
  "Manuscript Review repair target stage ids",
);
const phaseIds = new Set(definition.navigatorPhases.map((phase) => phase.id));
const navigatorStageIds = new Set(definition.navigatorStages.map((stage) => stage.id));
for (const stage of definition.navigatorStages) {
  if (!phaseIds.has(stage.phase)) {
    throw new Error(`Navigator stage ${stage.id} references unknown phase ${stage.phase}.`);
  }
  if (!stage.label?.trim()) {
    throw new Error(`Navigator stage ${stage.id} has no label.`);
  }
}
for (const stageId of definition.manuscriptReviewRepairTargetStageIds) {
  if (!navigatorStageIds.has(stageId)) {
    throw new Error(`Manuscript Review repair target ${stageId} is not a current navigator stage.`);
  }
}
const runtimeStageIds = new Set(definition.runtimeStageOrder);
for (const milestone of definition.milestones) {
  for (const stage of milestone.stages) {
    if (!runtimeStageIds.has(stage)) {
      throw new Error(`Milestone ${milestone.id} references unknown runtime stage ${stage}.`);
    }
  }
}

// Independent v4 simulation contract; the inherited v3 registries retain their meanings.
function validateForwardWorkflow(definition) {
  const forward = definition.forwardWorkflow;
  const fail = (message) => { throw new Error(`Invalid forwardWorkflow: ${message}`); };
  if (!forward || forward.schemaVersion !== "autophysicist-v4-forward-definition-v1") fail("schemaVersion");
  const declaredKeys = (value, allowed, label) => {
    if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some(key => !allowed.includes(key))) fail(`${label} has undeclared fields`);
  };
  declaredKeys(forward, ["schemaVersion", "status", "mockOnly", "runtimeAdoption", "workflowVersion", "artifactProtocolVersion", "budgetVersion", "stageProtocols", "scientificSchemaCoverage", "forbidUpstreamRoutes", "acceptance", "acceptedArtifacts", "subjectOrder", "budgetScope", "limits", "manualValidationLimits", "dispositions", "scientificOutcomes", "operationalOutcomes", "allowedForwardSkips", "finalReport", "stages"], "definition");
  if (forward.status !== "simulation_contract_only" || forward.mockOnly !== true || forward.runtimeAdoption !== "pending") fail("simulation/pending boundary");
  for (const key of ["workflowVersion", "artifactProtocolVersion", "budgetVersion", "scientificSchemaCoverage"]) {
    if (typeof forward[key] !== "string" || !forward[key].trim()) fail(key);
  }
  if (forward.artifactProtocolVersion !== "autophysicist-v4-stage-result-v1") fail("artifact protocol");
  if (forward.forbidUpstreamRoutes !== true || forward.acceptance !== "atomic_predeclared_json_authority" || forward.acceptedArtifacts !== "immutable_append_only") fail("authority boundary");
  const equal = (actual, expected, label) => {
    if (JSON.stringify(actual) !== JSON.stringify(expected)) fail(label);
  };
  equal(forward.stageProtocols, [{
    id: "source-literature-offline-v1", version: "1",
    stageIds: definition.navigatorStages.slice(0, 4).map(stage => stage.id),
    stopBeforeStageId: definition.navigatorStages[4].id,
    localStageIds: ["reference_intake"], simulationOnly: true,
  }, {
    id: "user-provided-source-v1", version: "1",
    stageIds: definition.navigatorStages.slice(0, 4).map(stage => stage.id),
    stopBeforeStageId: definition.navigatorStages[4].id,
    localStageIds: ["reference_intake"], simulationOnly: true,
  }, {
    id: "manual-research-v1", version: "1",
    stageIds: definition.navigatorStages.map(stage => stage.id),
    stopBeforeStageId: null,
    localStageIds: ["reference_intake"], simulationOnly: true,
  }], "declared bounded offline source protocol");
  equal(forward.subjectOrder, ["research_target", "candidate_board", "source_scope"], "subject precedence");
  equal(forward.budgetScope, ["sessionId", "subject", "stageId", "budgetVersion"], "stable budget scope");
  const expectedLimits = { stageRequests: 8, taskRequests: 100, scientificRepairs: 1, formatRepairs: 1, transportRetries: 2, artifactAccess: 2, continuations: 1, stageMs: 1800000, taskMs: 28800000, requestMs: 300000, retryBackoffMs: 1000 };
  if (!forward.limits || Object.keys(forward.limits).length !== Object.keys(expectedLimits).length) fail("limit keys");
  for (const [key, value] of Object.entries(expectedLimits)) {
    if (forward.limits[key] !== value) fail(`bounded default ${key}`);
  }
  equal(forward.manualValidationLimits, { ...expectedLimits, stageMs: 172800000, taskMs: 1209600000, requestMs: 86400000 }, "creation-time manual handoff limits, not HTTP timeouts");
  equal(forward.dispositions, ["advance", "retry_current", "no_calculation_required", "close_evidence_insufficient", "close_invalid_premise", "finish_manuscript_candidate"], "dispositions");
  equal(forward.scientificOutcomes, ["manuscript_candidate", "evidence_insufficient", "invalid_premise"], "scientific outcomes");
  equal(forward.operationalOutcomes, ["technical_stop", "cancelled"], "operational outcomes");
  equal(forward.allowedForwardSkips, [{ stageId: "calculation_need_check", disposition: "no_calculation_required", nextStageId: "evidence_synthesis", skippedStageIds: ["programming_plan", "program_data_preparation", "program_execution", "computation_review"] }], "only predeclared forward skip");
  equal(forward.finalReport, { scientificAuthor: "simulated_api", fallback: "engine_owned_mechanical_record_only", fallbackRequiresAnotherModelCall: false, publicationReady: false }, "final report authority");
  if (!Array.isArray(forward.stages) || forward.stages.length !== 25) fail("25 scientific stages");
  equal(forward.stages.map(stage => stage.id), definition.navigatorStages.map(stage => stage.id), "navigator scientific stage order");
  const kinds = new Set();
  for (const stage of forward.stages) {
    declaredKeys(stage, ["id", "requiredArtifactKinds", "acceptance", "internalSteps", "internalStepsHaveSeparateBudgets"], "stage");
    if (!Array.isArray(stage.requiredArtifactKinds) || stage.requiredArtifactKinds.length !== 1 || typeof stage.requiredArtifactKinds[0] !== "string" || !stage.requiredArtifactKinds[0].trim()) fail(`predeclared authority ${stage.id}`);
    if (kinds.has(stage.requiredArtifactKinds[0])) fail("duplicate authority kind");
    kinds.add(stage.requiredArtifactKinds[0]);
    if (stage.acceptance !== "atomic_json" || stage.internalStepsHaveSeparateBudgets !== false) fail(`atomic acceptance ${stage.id}`);
    equal(stage.internalSteps, stage.id === "research_target_contract" ? ["target", "targetNovelty", "claimEvidenceContract"] : [], `internal steps ${stage.id}`);
    const expectedKind = { idea_generation: "idea_board", idea_confirmation: "idea_selection", research_target_contract: "research_contract_bundle" }[stage.id] ?? stage.id;
    equal(stage.requiredArtifactKinds, [expectedKind], `authority kind ${stage.id}`);
  }
}
validateForwardWorkflow(definition);

const stageByPhase = new Map(
  definition.navigatorPhases.map((phase) => [
    phase.id,
    definition.navigatorStages.filter((stage) => stage.phase === phase.id),
  ]),
);

const readmeChain = [
  "<!-- AUTOPHYSICIST_WORKFLOW_START -->",
  "```text",
  ...definition.navigatorStages.map((stage, index) => `${index === 0 ? "" : "-> "}${stage.label}`),
  "```",
  "<!-- AUTOPHYSICIST_WORKFLOW_END -->",
].join("\n");

const overviewPhases = [
  "<!-- AUTOPHYSICIST_WORKFLOW_PHASES_START -->",
  ...definition.navigatorPhases.flatMap((phase) => [
    `### ${phase.label}`,
    "",
    stageByPhase.get(phase.id).map((stage) => stage.label).join(" -> "),
    "",
  ]),
  "<!-- AUTOPHYSICIST_WORKFLOW_PHASES_END -->",
].join("\n");

const targets = [
  {
    filePath: path.join(root, "README.md"),
    start: "<!-- AUTOPHYSICIST_WORKFLOW_START -->",
    end: "<!-- AUTOPHYSICIST_WORKFLOW_END -->",
    replacement: readmeChain,
  },
  {
    filePath: path.join(root, "docs", "autophysicist-architecture-overview.md"),
    start: "<!-- AUTOPHYSICIST_WORKFLOW_PHASES_START -->",
    end: "<!-- AUTOPHYSICIST_WORKFLOW_PHASES_END -->",
    replacement: overviewPhases,
  },
];

let stale = false;
for (const target of targets) {
  const source = fs.readFileSync(target.filePath, "utf8");
  const startIndex = source.indexOf(target.start);
  const endIndex = source.indexOf(target.end, startIndex);
  if (startIndex < 0 || endIndex < 0) {
    throw new Error(`Workflow documentation markers are missing in ${target.filePath}.`);
  }
  const next = `${source.slice(0, startIndex)}${target.replacement}${source.slice(endIndex + target.end.length)}`;
  if (next === source) continue;
  stale = true;
  if (!process.argv.includes("--check")) {
    fs.writeFileSync(target.filePath, next, "utf8");
  }
}

const generatedDefinitionPath = path.join(
  root,
  "server",
  "src",
  "generated",
  "workflowDefinition.generated.ts",
);
const generatedDefinitionSource = [
  "// Generated by tools/sync-workflow-docs.mjs from workflow-definition.json.",
  "// Do not edit this file directly.",
  `export const WORKFLOW_DEFINITION = ${JSON.stringify(definition, null, 2)} as const;`,
  "",
  "export type ResearchWorkflowStageId = typeof WORKFLOW_DEFINITION.runtimeStageOrder[number];",
  "export type WorkflowNavigatorStageId = typeof WORKFLOW_DEFINITION.navigatorStages[number][\"id\"];",
  "export type ManuscriptReviewRepairTargetStageId = typeof WORKFLOW_DEFINITION.manuscriptReviewRepairTargetStageIds[number];",
  "export type V4ForwardStageId = typeof WORKFLOW_DEFINITION.forwardWorkflow.stages[number][\"id\"];",
  "export type V4ForwardArtifactKind = typeof WORKFLOW_DEFINITION.forwardWorkflow.stages[number][\"requiredArtifactKinds\"][number];",
  "export type V4ForwardDisposition = typeof WORKFLOW_DEFINITION.forwardWorkflow.dispositions[number];",
  "",
].join("\n");
const currentGeneratedDefinition = fs.existsSync(generatedDefinitionPath)
  ? fs.readFileSync(generatedDefinitionPath, "utf8")
  : "";
if (currentGeneratedDefinition !== generatedDefinitionSource) {
  stale = true;
  if (!process.argv.includes("--check")) {
    fs.mkdirSync(path.dirname(generatedDefinitionPath), { recursive: true });
    fs.writeFileSync(generatedDefinitionPath, generatedDefinitionSource, "utf8");
  }
}

if (process.argv.includes("--check") && stale) {
  throw new Error("Workflow documentation is stale. Run npm run sync:workflow-docs.");
}

if (!process.argv.includes("--check")) {
  console.log("Workflow documentation synchronized from workflow-definition.json.");
}
