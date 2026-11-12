// Runs one layer of the lightweight server tests, each file in its own process as `tsx --test` does,
// 12 files at a time, with the files that take longest started first and one
// explicitly listed blind OS-helper deadline fixture queued last:
//   quick (default)  the quick layer V1: server/tests/lightweight/**/*.test.ts, except the blind layer's files;
//   blind            --layer=blind: the offline tests of the blind harness (V6 harness,
//                    server/tests/lightweight/blind*.test.ts; their helpers are helpers/blindHarness.ts and
//                    helpers/blindHandback.ts). They were in the quick layer until M8.1 brought it to 116 s of
//                    its 2 min budget; as their own layer they run right after it in the server check and test
//                    scripts, so no test is dropped (post-M8 sweep).
// `node --test` sorts its files by name, so a long injection matrix whose name sorts late started late
// and ran on after the short files were done; started first, the long files overlap the rest and the
// layer ends close to the total test time divided by the concurrency (M5 recheck, finding 30). Each
// layer's list below is ordered by per-file time measured at concurrency 12; a file not in it runs after
// these, in name order, except the explicit blind deadline-sensitive tail. A listed
// file that no longer exists is an error, so the lists are kept current.
// Output is the spec reporter's, as before; the last line gives the complete layer wall time.
// Owner decision 2026-10-23: quick and blind each have 350 s. Exits nonzero when a test
// failed, cleanup was not confirmed, or the complete layer exceeded its existing time budget.
//
// Usage: node ../tools/lightweight/run-quick-layer.mjs [--layer=quick|blind] [--concurrency=N]
// Both layers use fresh private TEMP under a checked external ASCII repository-volume/OS root and
// cold-private-v1 code-transform caching by default (never proof/result caching).
// --temp-parent <absolute existing plain directory>, or AP_LW_TEST_TEMP_PARENT,
// overrides the parent with the existing layer-specific guards. --list creates nothing.
// Quick uses four current-run, real-built engineering templates by default;
// --no-shared-real-templates restores inline fixture construction for diagnosis.
// Preparation, verification, independent copying and cleanup all count in the budget.
// --phase-timing additionally emits invocation-token-bound wall-only JSON diagnostics. Off by default;
// aggregate rows contain nested phases and must not be summed. --list remains output-only.
// (server/package.json "test:lightweight" and "test:lightweight-blind"; --list prints the layer's files in
// the order they are started and runs nothing; testLayers.test.ts checks it).
import { globSync, promises as fs } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import path from "node:path";
import { Transform } from "node:stream";
import { run } from "node:test";
import { spec } from "node:test/reporters";
import { fileURLToPath } from "node:url";
import { childCodeTransformCacheEnvironment, CODE_TRANSFORM_CACHE_POLICY, codeTransformCachePolicy, cleanupLayerTemporaryDirectory, createLayerTemporaryDirectory, defaultLayerTemporaryParent, fileTimingCollector, temporaryParentOption, testLayerBudget } from "./quick-layer-runtime.mjs";
import { freshPoolChildEnvironment, quickLayerOptions } from "./quick-layer-defaults.mjs";
import { cleanupRealTemplatePool, createRealTemplatePool, createRealTemplatePhaseTimer, realTemplateInventory,
  realTemplateSourceSha256, realTemplatePhaseTimingEnvironment, realTemplatePhaseTimingOption, realTemplatePhaseTimingRow } from "./quick-layer-real-templates.mjs";

const SERVER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "server");
const LIGHTWEIGHT_TESTS = "tests/lightweight/";
const QUICK_PATTERN = "tests/lightweight/**/*.test.ts";
const BLIND_PATTERN = "tests/lightweight/blind*.test.ts";
// M12a part B2 (2026-10-02; review of part B1, finding 3): the write-by-write enumeration of the budget scenarios moved to the V2 layer
// (v2/injectionMatrixBudget2.v2.ts), so injectionMatrixBudget.test.ts keeps two cells per write point: re-measured at concurrency 12
// (110 files, the sum of the top-level test times of each file) at about 8 s, it moves from third place to beside linkedRunSources
// (about 8 s); budget.test.ts (about 6 s with the engine cases of part B2) is listed after frontend/client.test.ts (about 7 s).
// M12a part B1 (2026-10-02): injectionMatrixBudget.test.ts (the budget's write points of the engine failed and crashed, and every write of
// exit adjust_budget from a hard_budget pause of each budget item: about 24 s alone, the two recovery matrices about 21 s and 19 s) third;
// budget.test.ts (about 2 s) and the blind layer's blindBudgetOperatorEvents.test.ts (about 1 s) run after the listed files.
// M12a part A (2026-10-02): materials.test.ts (with Computation Review's level two over the program runs of two stages, about
// 10 s alone, was about 6 s) right after the two execution injection matrices (which grew to about 9.4 s and 8.6 s alone with the
// three new write points of a run: the copy of its script, the copy of its output and its receipt).
// M11a review fix, chunk 7 (2026-09-29): injectionMatrixExecutionUser.test.ts (a user's program run and the +30m extension through the
// service, failed and crashed; about 7 s alone) right after injectionMatrixExecution.test.ts. The second order of both matrices (about
// 14 s and 7 s alone, about 12 s of this layer's wall time) is in the V2 layer (v2/injectionMatrixExecution2.v2.ts), not here.
// M11a review fixes (2026-09-29): injectionMatrixRecordsSummary.test.ts (the preparation writes of a summary-carrying request, failed
// and crashed; about 7 s alone) after reviewerModel. The real-time check of the engine's wait for an aborted program run (about 30 s)
// is in the V2 layer (v2/programStopGrace.v2.ts), not here.
// M11a part C (2026-09-29): promptBearingData.test.ts (the Data & Derivation stages with the real source tools and program runs, about
// 3.5 s alone) beside promptBearingIdea; tools.m11aSources.test.ts (about 1 s) runs after the listed files. The shrink-ladder test on an
// accumulated request of about 2 MB (M10b F1) is in the V2 layer (v2/shrinkLadder.accumulation.v2.ts), not here.
// M11a part A (2026-09-29): the new files placed by their measured time alone (execution injection matrix about 8 s, the reviewer
// model's three runs about 9 s, the engine's program runs about 5.5 s, the records summary about 5 s; pythonTools, routes.executions
// and frontend/runSettings under 2 s run after the listed files). Real interpreter runs are in the V2 layer (v2/python.real.v2.ts).
// M10a gate (2026-09-28): re-measured at concurrency 12 on the M10a tree (96 files, 1350 tests; sum of per-file
// test time about 1467 s, so the wall time is near that sum over 12): every file of 5 s or more, in order of its
// measured time. edits (42 s), redo (34 s), routes.polls (20 s), tools.sources (14 s), frontend/redoEditView,
// routes.redoEdit and linkedRunSources (9-10 s each) had grown in the M10a review batches and were starting late,
// after the short files; routes.misc and routes.userTools (under 5 s) stay at the end as before.
// M12a part D (2026-10-02): promptBearingProgram.test.ts (about 5.4 s alone; promptBearingData 4.8 s, promptBearingIdea 3.6 s and
// routes.redoEdit 5.6 s measured in the same series) placed before the other two prompt-bearing groups (moved in the M12a review,
// batch 6: see below).
// Earlier placements: M10a part A and part B placed their new files by measured time; the list was re-measured
// after the blind layer split (2026-09-27, 78 files), so that no mid-size file starts in the last seconds and
// ends after all the others.
// M12a review, batch 6 (2026-10-02): promptBearingProgram.test.ts adds two linked runs (about 9 s alone, as promptBearing.test.ts
// 9.3 s): placed after promptBearing.test.ts by that measurement.
// M13a part A (2026-10-03; each file alone on the part A tree): injectionMatrixManuscript.test.ts (the current manuscript's nine write
// points failed and crashed, on a task built to Manuscript Review once: about 18 s) after linkedRun.test.ts; manuscriptRegistry.test.ts
// (seven cases on the same kind of task, built once: about 11 s; with the part A review's two checks, nine tests, about 13 s) before
// materials.test.ts.
// M13a part B, B3-B5 (2026-10-04; each file alone): manuscriptPdfQueue.test.ts (the manuscript PDF job on constructed deliveries and on
// part A's task through the service, built once: about 12.7 s) right after manuscriptRegistry.test.ts; render.pdfQueue.test.ts (with
// FP-D07's run of part A's task to the Final Report: about 9.2 s, was under 5 s) after honestAnswers.test.ts; injectionMatrixManuscript
// (with the manuscript PDF's seven write points: about 20.4 s) and exports.test.ts (with the source bundle and its command: about 5.7 s)
// stay where they were; revtexSource.test.ts (under 1 s) runs after the listed files.
// M13a part C (2026-10-04; each file alone): referenceMatch.test.ts (under 1 s) runs after the listed files; recordsSummary.test.ts (with
// its part C case: about 6.6 s) and tools.sources.test.ts (with the listing round trip: about 4.3 s) stay where they were.
// M13a part D (2026-10-04; each file alone): injectionMatrixLocalConclusion.test.ts (seven write points of each of three triggers through
// the service, failed and crashed, on copies of a flow-complete task built once: about 38 s) first; localConclusion.test.ts (engine-layer
// cases on tasks written directly, and service cases on copies of the same task: about 19 s) right after injectionMatrixManuscript.test.ts.
// render.pdfQueue.test.ts (with its part D case: about 12 s), honestAnswers.test.ts (about 13 s), routes.tasks.test.ts and exports.test.ts
// stay where they were. Part D review fix (2026-10-04): localConclusion.test.ts with its three new cases is about 33 s alone (the matrix
// about 43 s); it stays sixth, among the first twelve files, which start at once.
// M13a part E (2026-10-04; alone): frontend/currentManuscript.test.ts (UI-07 and UI-26 rendered over the part A, B and D tasks through the
// service, each built once: about 11 s) right after render.pdfQueue.test.ts.
// M13a part F (2026-10-04; alone): promptBearingManuscript.test.ts (stages 22-25 in four scenarios after one constructed run to Evidence
// Synthesis, nine requests: about 7.3 s) right after promptBearingProgram.test.ts.
// M16a K1, first shallow-TEMP observation (2026-10-04): the added M14 legacy reader/index files started
// at 127 s and took 54-56 s, extending the tail to 183 s. Start them beside the longest matrix;
// legacySourcePlanner (29 s) belongs among the mid-sized files. All tests remain in this layer.
// M16a K1 shared-template observation (2026-10-04, concurrency 12): the pool's own regression
// took 14.75 s but started at 132.68 s in the alphabetic tail. Place it beside render.pdfQueue
// (15.76 s in that same run); this changes no file set, assertion, default concurrency or budget.
// 2026-10-05 exclusive 12-worker measurement: legacySourcePlanner took 61.85 s
// after starting at 75.69 s. Start it in the first wave with reader/index; this is
// scheduling only and does not claim that ordering alone meets the 120 s gate.
// 2026-10-12 complete 12-worker measurement: the late alphabetical tail started
// scientificExecutionClosure at 164.27 s (17.45 s), scientificClosureGuidance at
// 163.75 s (12.74 s), and pythonTools at 155.21 s (10.62 s). Put these existing
// files with the mid-sized group. The file set, assertions, concurrency, TEMP,
// preparation/cleanup and 180 s enforcement are unchanged; no case is skipped.
// 2026-10-17 retained complete 12-worker measurements: six existing unlisted quick
// files took about 12-20 s but started at 168-182 s in the alphabetical tail.
// Place them with the measured mid-sized groups, preserving the old85 relative
// order and every file. This is scheduling only, not a prediction of a 300 s pass.
// A later retained complete run also ended on toolHistoryCapacity; promote that
// existing file near the short priority group without changing the old85 order.
// M272 retained full-layer timing: these six unlisted files took about 37-163 s
// after starting in the alphabetical tail. Promote them by measured duration;
// preserve the original first file and all original92 relative order. This
// scheduling update does not establish a pass of the unchanged 350 s gate.
const QUICK_LONGEST_FIRST = [
  "injectionMatrixLocalConclusion.test.ts",
  "m266JointReviewResidency.test.ts",
  "reviewJointFinalEvidence.test.ts",
  "reviewEvidenceBundle.test.ts",
  "m264NestedReadResidency.test.ts",
  "simpleChatControls.test.ts",
  "reviewContextCapacity.test.ts",
  "legacyTaskReader.test.ts", "legacyRootIndex.test.ts", "legacySourcePlanner.test.ts",
  "injectionMatrixRecovery2.test.ts", "injectionMatrixRecovery.test.ts", "linkedRun.test.ts", "injectionMatrixManuscript.test.ts", "localConclusion.test.ts", "injectionMatrixM7.test.ts", "injectionMatrixM3PathsB.test.ts",
  "shrinkLadder.test.ts", "injectionMatrixFinal.test.ts", "pauseExits.test.ts", "injectionMatrixRecords.test.ts", "edits.test.ts", "injectionMatrixTools.test.ts",
  "injectionMatrixRedo.test.ts", "injectionMatrixFinal2.test.ts", "injectionMatrixM3PathsA.test.ts", "injectionMatrixExecution.test.ts", "injectionMatrixExecutionUser.test.ts",
  "manuscriptRegistry.test.ts", "manuscriptPdfQueue.test.ts", "materials.test.ts", "honestAnswers.test.ts", "render.pdfQueue.test.ts", "m127ReviewGrounding.test.ts", "quickLayerRealTemplates.test.ts",
  "frontend/currentManuscript.test.ts", "methodEvidenceCoverage.test.ts", "m129AccuracyWorkFeasibility.test.ts", "m138ReproductionBundle.test.ts", "redo.test.ts",
  "reviewerModel.test.ts", "executionReceiptReuse.test.ts", "m125DecisionCoverage.test.ts", "m121CertificationClosure.test.ts", "injectionMatrixRecordsSummary.test.ts",
  "injectionMatrixM5Service.test.ts", "deliveryFiles.test.ts", "promptBearing.test.ts", "promptBearingProgram.test.ts", "promptBearingManuscript.test.ts",
  "scientificExecutionClosure.test.ts", "scientificClosureGuidance.test.ts", "instanceDeploy.test.ts", "frontend/usageBudget.test.ts", "pythonTools.test.ts", "executionEngine.test.ts", "recordsSummary.test.ts", "stopBoundary.test.ts",
  "injectionMatrixManual.test.ts", "splitter.test.ts",
  "injectionMatrix.test.ts", "advanceControl.test.ts", "toolRounds.test.ts", "injectionMatrixLink.test.ts", "constructedRun.test.ts",
  "routes.polls.test.ts", "routes.legacyWrites.test.ts", "transport.test.ts", "frontend/linkedRunView.test.ts", "routes.serviceControl.test.ts",
  "continueWithLimitation.test.ts", "tools.sources.test.ts", "revisionRecord.test.ts", "routes.control.test.ts", "injectionMatrixM5.test.ts",
  "frontend/dispatch.test.ts", "injectionMatrixM4.test.ts", "inFlight.test.ts", "exports.test.ts", "frontend/redoEditView.test.ts",
  "promptBearingIdea.test.ts", "promptBearingData.test.ts", "routes.redoEdit.test.ts", "flagOff.test.ts", "injectionMatrixBudget.test.ts", "linkedRunSources.test.ts", "identity.test.ts",
  "routes.tasks.test.ts", "frontend/client.test.ts", "budget.test.ts", "frontend/pageControls.test.ts", "frontend/manualAnswerBinding.test.ts", "routes.handoff.test.ts", "restart.test.ts",
  "toolHistoryCapacity.test.ts", "flowDefinition.test.ts", "routes.misc.test.ts", "routes.userTools.test.ts",
];
// M10b preparation (2026-09-28): blindCarry.test.ts (about 12.5 s alone, the longest of the layer) placed first by that measurement.
// M11a part B (2026-09-29): blindChainCarry.test.ts (the real engine and relay through three instances, about 7 s alone) second,
// blindControl.test.ts (an HTTP instance and the command line, about 10 s) and blindM11aAuditV12.test.ts (about 3 s) among the long ones.
// M12b preparation part A (2026-10-03; each file alone on the part A tree): blindToolSelftestStages.test.ts grew to about 41 s with its stage-17
// case (about 22 s more; it was not listed and started in name order) and goes first, before blindCarry.test.ts (about 31.5 s alone);
// blindChainCarryLevel4.test.ts (about 7.4 s) after blindChainCarry.test.ts (about 8.1 s); blindControlBudget.test.ts (about 3.8 s) after
// blindControl.test.ts (about 4.2 s); blindClaudeCode2286.test.ts (about 1.5 s) runs after the listed files.
const BLIND_LONGEST_FIRST = [
  // M38 exclusive full check: the new recovery matrix started in the alphabetic tail
  // and extended the complete layer to 182.5 s. In the first-only recheck the
  // no-author/reserved recovery matrices ended at 124.2/126.8 s; start all three
  // in the first wave. Preserve every test, the other relative order, concurrency
  // 12 and the existing budgets; actual complete-layer timing still decides pass.
  "blindPausedReservedTransportContinuation.test.ts",
  "blindNoAuthorTransportContinuation.test.ts", "blindReservedUnstartedContinuation.test.ts",
  "blindToolSelftestStages.test.ts", "blindCarry.test.ts", "blindChainCarry.test.ts", "blindChainCarryLevel4.test.ts", "blindControl.test.ts", "blindControlBudget.test.ts", "blindM11aAuditV12.test.ts",
  "blindHarnessHandbackReview.test.ts", "blindHarness.test.ts", "blindHarnessReview.test.ts", "blindHarnessDecisions.test.ts", "blindHarnessIntegrity.test.ts",
  "blindHarnessHandback.test.ts", "blindHarnessRecovery.test.ts", "blindHarnessRun.test.ts", "blindDeployment.test.ts", "blindHarnessBranches.test.ts",
  "blindHarnessShapes.test.ts", "blindHarnessAuthors.test.ts", "blindHarnessRecheck.test.ts",
];
// This CPU-light fixture waits for real OS/PowerShell helpers. Queue it last to
// reduce overlap with the CPU/IO-heavy opening waves, still in the SAME worker
// pool with unfinished files. No barrier, isolation, retry or grace extension;
// this scheduling choice does not prove production cleanup is safe under load.
const BLIND_DEADLINE_SENSITIVE_LAST = ["blindCodexProcess.test.ts"];
const LAYERS = {
  quick: { title: "quick layer", pattern: QUICK_PATTERN, list: "QUICK_LONGEST_FIRST", longestFirst: QUICK_LONGEST_FIRST },
  blind: { title: "blind layer", pattern: BLIND_PATTERN, list: "BLIND_LONGEST_FIRST", longestFirst: BLIND_LONGEST_FIRST },
};

const argumentsGiven = process.argv.slice(2);
// Hosted runners verify the same files and cleanup on fewer cores. The local
// engineering timing gate is only measured by the standard profile.
const hostedCorrectness = process.env.GITHUB_ACTIONS === "true" && process.env.AP_LW_HOSTED_CORRECTNESS === "true";
const option = argumentsGiven.find(argument => argument.startsWith("--concurrency="));
const concurrency = option ? Number(option.slice("--concurrency=".length)) : hostedCorrectness ? 2 : 12;
if (!Number.isSafeInteger(concurrency) || concurrency < 1) {
  console.error(`run-quick-layer: --concurrency must be a positive integer, got ${option}`);
  process.exit(2);
}
const layerOption = argumentsGiven.find(argument => argument.startsWith("--layer="));
const layerName = layerOption ? layerOption.slice("--layer=".length) : "quick";
const layer = Object.hasOwn(LAYERS, layerName) ? LAYERS[layerName] : undefined;
if (!layer) {
  console.error(`run-quick-layer: --layer must be one of ${Object.keys(LAYERS).join(", ")}, got ${layerOption}`);
  process.exit(2);
}
const { TEST_LAYER_BUDGET_MS, layerBudgetExitCode } = testLayerBudget(layerName);
const HOSTED_CORRECTNESS_BUDGET_MS = 40 * 60_000;
const budgetMs = hostedCorrectness ? HOSTED_CORRECTNESS_BUDGET_MS : TEST_LAYER_BUDGET_MS;
let sharedRealTemplates;
let temporaryParent;
let phaseTiming;
let codeTransformCache;
// Include read-only default selection and policy validation in the existing gate.
const started = Date.now();
try {
  const repositoryRoot = path.resolve(SERVER, "..");
  const defaultParent = temporaryParentOption(argumentsGiven, process.env)
    ?? await defaultLayerTemporaryParent({ repositoryRoot });
  ({ temporaryParent, sharedRealTemplates } = quickLayerOptions(argumentsGiven, layerName, process.env, defaultParent));
  codeTransformCache = codeTransformCachePolicy({ ...process.env,
    AP_LW_TEST_CODE_TRANSFORM_CACHE: process.env.AP_LW_TEST_CODE_TRANSFORM_CACHE ?? CODE_TRANSFORM_CACHE_POLICY },
  { temporaryParent, layerName, repositoryRoot });
  phaseTiming = realTemplatePhaseTimingOption(argumentsGiven);
}
catch (error) { console.error(`run-quick-layer: ${error.message}`); process.exit(2); }

process.chdir(SERVER);
const glob = pattern => globSync(pattern, { cwd: SERVER }).map(file => file.split(path.sep).join("/")).sort();
const blindFiles = new Set(glob(BLIND_PATTERN));
// The quick layer is every lightweight test file that the blind layer does not run, so each file runs in exactly one layer.
const found = layerName === "quick" ? glob(QUICK_PATTERN).filter(file => !blindFiles.has(file)) : glob(layer.pattern);
// The lists name a file by its path under tests/lightweight/ (for a file directly in it, its name).
const byName = new Map(found.map(file => [file.slice(LIGHTWEIGHT_TESTS.length), file]));
const deadlineSensitiveLast = layerName === "blind" ? BLIND_DEADLINE_SENSITIVE_LAST : [];
const overlapping = layer.longestFirst.filter(name => deadlineSensitiveLast.includes(name));
if (overlapping.length) {
  console.error(`run-quick-layer: ${layer.list} and BLIND_DEADLINE_SENSITIVE_LAST must be disjoint: ${overlapping.join(", ")}.`);
  process.exit(2);
}
const missing = [...layer.longestFirst, ...deadlineSensitiveLast].filter(name => !byName.has(name));
if (missing.length) {
  console.error(`run-quick-layer: listed in ${layer.list}${layerName === "blind" ? " or BLIND_DEADLINE_SENSITIVE_LAST" : ""} but not a file of the ${layer.title} (${layer.pattern}${layerName === "quick" ? ` without ${BLIND_PATTERN}` : ""}): ${missing.join(", ")}. Update the list in tools/lightweight/run-quick-layer.mjs.`);
  process.exit(2);
}
const first = layer.longestFirst.map(name => byName.get(name));
const last = deadlineSensitiveLast.map(name => byName.get(name));
const ordered = [...first, ...found.filter(file => !first.includes(file) && !last.includes(file)), ...last];
if (argumentsGiven.includes("--list")) {
  // The files in the order they are started, one per line, relative to server/ (nothing is run).
  process.stdout.write(`${ordered.join("\n")}\n`);
  process.exit(0);
}
const files = ordered.map(file => path.resolve(SERVER, file));

// A test context of an outer runner must not reach the files' processes (as in run-test-layers.mjs).
delete process.env.NODE_TEST_CONTEXT;
let ownedTemporary = null;
try { ownedTemporary = await createLayerTemporaryDirectory(temporaryParent); }
catch { console.error("run-quick-layer: the temporary parent could not be used as a plain directory; no tests started"); process.exit(2); }
const token = randomUUID();
const timings = fileTimingCollector(ordered, token, started);
const phaseRoot = path.resolve(SERVER, "..");
const env = freshPoolChildEnvironment(realTemplatePhaseTimingEnvironment({ ...childCodeTransformCacheEnvironment(ownedTemporary, process.env, codeTransformCache), AP_LW_TEST_FILE_TIMING_TOKEN: token,
  AP_LW_TEST_FILE_TIMING_ROOT: SERVER }, phaseTiming, token, phaseRoot));
// This invocation owns the opt-in. Nested test CLI probes inherit the private
// TEMP/cache behavior, not a switch requiring a new layer ownership decision.
// The outer npm environment is unchanged for the next top-level layer.
for (const key of Object.keys(env)) if (key.toUpperCase() === "AP_LW_TEST_CODE_TRANSFORM_CACHE") delete env[key];
for (const key of ["AP_LW_PHASE_TIMING_TOKEN", "AP_LW_PHASE_TIMING_ROOT"]) {
  delete process.env[key];
  if (phaseTiming) process.env[key] = env[key];
}
const measure = phaseTiming ? createRealTemplatePhaseTimer({ token, root: phaseRoot }) : (_phase, operation) => operation();
// A pool never leaks from an outer/direct test run; only this invocation creates its binding.
const cancellation = new AbortController();
const handlers = [];
let interruption = null;
let interruptionDeadline;
let finished;
let ownedPool = null;
let poolInventory = null;
let preparation = null;
let phase = "test stream";
const finish = () => finished ??= (async () => {
  const poolCleanupStarted = Date.now();
  const poolCleanup = await measure("pool_cleanup", () => cleanupRealTemplatePool(ownedPool, poolInventory), { aggregate: true });
  const poolCleanupMs = Date.now() - poolCleanupStarted;
  if (!poolCleanup.confirmed) {
    process.exitCode = 1;
    console.error(`run-quick-layer: owned real template pool preserved (${poolCleanup.reason}); no process was terminated by pool cleanup`);
  }
  const temporaryCleanupStarted = Date.now();
  const cleanup = await measure("temporary_cleanup", () => cleanupLayerTemporaryDirectory(ownedTemporary));
  if (!cleanup.confirmed) {
    process.exitCode = 1;
    console.error(`run-quick-layer: owned temporary directory preserved (${cleanup.reason}): ${ownedTemporary.directory}; no descendant process was terminated by temporary cleanup`);
  }
  process.stdout.write(`real template lifecycle: ${JSON.stringify({ enabled: sharedRealTemplates, preparation, cleanup: { ...poolCleanup, durationMs: poolCleanupMs },
    ...(codeTransformCache ? { codeTransformCache: { policy: codeTransformCache, scope: "owned-layer-temporary-directory" } } : {}),
    temporaryCleanup: { ...cleanup, durationMs: Date.now() - temporaryCleanupStarted } })}\n`);
  process.stdout.write(`file timings: ${JSON.stringify(timings.summary())}\n`);
  const elapsedMs = Date.now() - started;
  const seconds = elapsedMs / 1000;
  if (hostedCorrectness) {
    if (elapsedMs > budgetMs && !process.exitCode) process.exitCode = 1;
  } else {
    process.exitCode = layerBudgetExitCode(process.exitCode, elapsedMs);
  }
  const scope = hostedCorrectness ? "hosted correctness budget; local timing gate not evaluated" : "budget";
  const note = `${elapsedMs > budgetMs ? "over" : "within"} the ${budgetMs / 1000} s ${scope}`;
  process.stdout.write(`${layer.title}: ${files.length} files, concurrency ${concurrency}, wall ${seconds.toFixed(1)} s (${note}${interruption ? `; interrupted by ${interruption}` : ""})\n`);
})();
for (const signal of ["SIGINT", "SIGTERM"]) {
  const handler = () => {
    if (interruption) return;
    interruption = signal;
    process.exitCode = 1;
    cancellation.abort(new Error(`test layer interrupted by ${signal}`));
    // Only the runner's own spawn/run signals are used; unknown descendants are preserved.
    interruptionDeadline = setTimeout(() => { void finish().finally(() => { for (const [name, listener] of handlers) process.removeListener(name, listener); process.exit(1); }); }, 10_000);
    interruptionDeadline.unref();
  };
  handlers.push([signal, handler]);
  process.on(signal, handler);
}
try {
  if (sharedRealTemplates) {
    await measure("real_template_preparation", async () => {
      phase = "real template preparation";
      const preparationStarted = Date.now();
      preparation = { startMs: preparationStarted - started, endMs: null, durationMs: null, exitCode: null, signal: null, status: "starting" };
      ownedPool = await createRealTemplatePool(ownedTemporary, token);
      const sourceSha256 = await realTemplateSourceSha256(path.resolve(SERVER, ".."));
      const result = await new Promise((resolve, reject) => {
        const child = spawn(process.execPath, ["--import", "tsx", fileURLToPath(new URL("./build-real-template-pool.ts", import.meta.url)), ownedPool.directory, token, sourceSha256],
          { cwd: SERVER, env, windowsHide: true, signal: cancellation.signal, timeout: 60_000, stdio: ["ignore", "inherit", "inherit"] });
        child.once("error", reject);
        child.once("close", (code, signal) => resolve({ code, signal }));
      });
      preparation = { startMs: preparationStarted - started, endMs: Date.now() - started, durationMs: Date.now() - preparationStarted,
        exitCode: result.code, signal: result.signal, status: result.code === 0 ? "complete" : "failed" };
      if (result.code !== 0 || result.signal) throw new Error("real template preparation failed");
      poolInventory = await realTemplateInventory(ownedPool.directory);
      env.AP_LW_REAL_TEMPLATE_POOL = ownedPool.directory;
      env.AP_LW_REAL_TEMPLATE_TOKEN = token;
      env.AP_LW_REAL_TEMPLATE_MANIFEST_SHA256 = createHash("sha256").update(await fs.readFile(path.join(ownedPool.directory, "manifest.json"))).digest("hex");
    }, { aggregate: true });
  }
  phase = "test stream";
  const stream = run({ files, concurrency, env, signal: cancellation.signal,
    execArgv: ["--import", new URL("./quick-layer-file-timing.mjs", import.meta.url).href, "--import", "tsx"] });
  stream.on("test:fail", () => { process.exitCode = 1; });
  const filtered = stream.pipe(new Transform({ objectMode: true, transform(event, encoding, callback) {
    if (event.type !== "test:stdout") { callback(null, event); return; }
    const kept = event.data.message.split(/(?<=\n)/).filter(line => {
      if (timings.accept(line)) return false;
      if (phaseTiming && realTemplatePhaseTimingRow(line, token)) { process.stdout.write(line); return false; }
      return true;
    }).join("");
    if (!kept) callback();
    else callback(null, { ...event, data: { ...event.data, message: kept } });
  } }));
  const reporter = filtered.compose(spec);
  await new Promise((resolve, reject) => {
    stream.once("error", reject);
    reporter.once("error", reject);
    reporter.once("end", resolve);
    reporter.pipe(process.stdout, { end: false });
  });
} catch {
  process.exitCode = 1;
  if (preparation?.status === "starting") preparation = { ...preparation, endMs: Date.now() - started, durationMs: Date.now() - started - preparation.startMs, status: "startup_or_preparation_error" };
  console.error(`run-quick-layer: the ${phase} did not finish normally`);
}
finally {
  await finish();
  clearTimeout(interruptionDeadline);
  for (const [signal, handler] of handlers) process.removeListener(signal, handler);
}
